'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { USER_AGENT, openStream, rawRequest } = require('./core');
const { resolveMediaPlan } = require('./media-plan');
const { parseRangeHeader, baseHeaders } = require('./media-server');
const { FetchScheduler, TaskCancelledError } = require('./fetch-scheduler');
const { MediaChunkStore, chunkGeometry } = require('./media-chunk-store');
const {
  locateMp4Moov,
  buildVirtualAudioMp4Plan,
  createAudioRangeFetcher,
} = require('./mp4-audio-extractor');
const {
  combineViewManifests,
  locatePart,
  publicTrack,
} = require('./multi-view-stream');

const DEFAULT_SESSION_TTL_MS = 6 * 60 * 60 * 1000;
const CANCELLED_CODES = new Set(['TASK_CANCELLED', 'AI_CANCELLED']);
const SIGNED_URL_CODES = new Set([401, 403, 404, 410]);

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function sleep(ms, signal) {
  if (!ms) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new TaskCancelledError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new TaskCancelledError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function mediaError(message, code, cause = null) {
  const error = new Error(message);
  error.code = code;
  if (cause) error.cause = cause;
  return error;
}

function normalizeMode(mode) {
  const value = mode || 'auto';
  if (!['auto', 'VGA', 'all'].includes(value)) throw new Error('无效的播放轨道。');
  return value;
}

function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Stable asset identity. Signed query strings, CDN hostnames and route-specific
 * wrapping are deliberately excluded: the same lecture can be fetched directly
 * or through WebVPN and still share cached chunks.
 */
function buildAssetKey(lectureId, mode, ordered) {
  const identity = {
    version: 2,
    lectureId: String(lectureId),
    mode: normalizeMode(mode),
    parts: (ordered || []).map((entry, index) => ({
      index,
      segmentIndex: Number(entry.segment?.index) || index + 1,
      segmentId: cleanText(entry.segment?.segId),
      segmentDuration: Number(entry.segment?.duration) || 0,
      trackName: cleanText(entry.track?.name),
      src: cleanText(entry.track?.src),
      size: Number(entry.track?.size) || 0,
      startTime: Number(entry.track?.startTime) || 0,
      width: Number(entry.track?.width) || 0,
      height: Number(entry.track?.height) || 0,
    })),
  };
  return sha256(JSON.stringify(identity)).slice(0, 40);
}

function assetPartsFromResolved(resolved) {
  const ordered = Array.isArray(resolved?.ordered) ? resolved.ordered : [];
  if (!ordered.length) throw new Error('这条录播没有可流式播放的分段。');
  return ordered.map((entry, index) => {
    const size = Number(entry.track?.size) || 0;
    if (size <= 0) {
      throw mediaError(`第 ${index + 1} 段无法确定文件大小，暂不能建立可靠的分块缓存。`, 'MEDIA_SIZE_UNKNOWN');
    }
    return {
      index,
      segmentIndex: Number(entry.segment?.index) || index + 1,
      segmentId: cleanText(entry.segment?.segId),
      trackName: cleanText(entry.track?.name),
      src: cleanText(entry.track?.src),
      size,
      duration: Number(entry.segment?.duration) || 0,
      startTime: Number(entry.track?.startTime) || 0,
      width: Number(entry.track?.width) || 0,
      height: Number(entry.track?.height) || 0,
    };
  });
}

function normalizedPartIndex(asset, rawIndex) {
  const index = Number(rawIndex);
  if (!Number.isInteger(index) || index < 0 || index >= (asset.parts || []).length) {
    throw new Error('媒体分段不存在。');
  }
  return index;
}

class UnifiedMediaCacheService extends EventEmitter {
  constructor({
    cacheRoot,
    repository,
    createClient,
    resolvePlan = resolveMediaPlan,
    chunkSize = 2 * 1024 * 1024,
    concurrency = 4,
    maxConcurrency = 6,
    backgroundConcurrency = 3,
    getFillConcurrency = null,
    lookaheadChunks = 6,
    getLookaheadChunks = null,
    sessionTtlMs = DEFAULT_SESSION_TTL_MS,
    maxSessions = 16,
    onTransportFailure = null,
  } = {}) {
    super();
    if (!cacheRoot) throw new Error('统一媒体服务缺少缓存目录。');
    if (!repository) throw new Error('统一媒体服务缺少内容仓库。');
    if (typeof createClient !== 'function') throw new Error('统一媒体服务缺少客户端工厂。');
    this.cacheRoot = path.resolve(cacheRoot);
    this.repository = repository;
    this.createClient = createClient;
    this.resolvePlan = resolvePlan;
    this.chunkSize = Math.max(64 * 1024, Number(chunkSize) || 2 * 1024 * 1024);
    this.lookaheadChunks = Math.max(1, Number(lookaheadChunks) || 6);
    this.getLookaheadChunks = getLookaheadChunks;
    this.sessionTtlMs = Math.max(60 * 1000, Number(sessionTtlMs) || DEFAULT_SESSION_TTL_MS);
    this.maxSessions = Math.max(1, Number(maxSessions) || 16);
    this.onTransportFailure = typeof onTransportFailure === 'function' ? onTransportFailure : null;
    this.concurrency = Math.max(1, Number(concurrency) || 4);
    this.maxConcurrency = Math.max(this.concurrency, Number(maxConcurrency) || 6);
    this.backgroundConcurrency = Math.max(1, Number(backgroundConcurrency) || 3);
    this.getFillConcurrency = getFillConcurrency;
    this.store = null;
    this.scheduler = null;
    this.sources = new Map();
    this.tokens = new Map();
    this.resolvedPlans = new Map();
    this.viewSessions = new Map();
    this.refreshing = new Map();
    this.sequential = new Map();
    this.chunkWaiters = new Map();
    this.rangeUnsupported = new Set();
    this.activeRequests = new Map();
    this.pinnedTokens = new Set();
    this.pausedConsumers = new Map();
    this._assetLoads = new Map();
    this.releasedAssets = new Set();
    this.audioPlans = new Map();
    this.audioPlanPromises = new Map();
    this.maxAudioPlans = 32;
    this.directHeadCache = new Map();
    this.directHeadCacheBytes = 0;
    this.maxDirectHeadPerPart = 3 * 1024 * 1024;
    this.maxDirectHeadTotal = 18 * 1024 * 1024;
    this.brokenMultiRangeOrigins = new Set();
    this.stats = {
      audioStreamRequests: 0,
      directStreamRequests: 0,
      directStreamBytes: 0,
      bytesTransferred: 0,
      sourceBytes: 0,
      audioFallbackCount: 0,
    };
    this.mediaServer = null;
    this.disposed = false;
  }

  async init() {
    if (this.disposed) throw new Error('媒体服务已关闭。');
    this.store = new MediaChunkStore({
      root: this.cacheRoot,
      repository: this.repository,
      chunkSize: this.chunkSize,
    });
    await this.store.init();
    this.store.on('chunk', (record) => {
      if (record && record.assetKey) this.releasedAssets.delete(record.assetKey);
      this._settleChunkWaiters(record);
      this.emit('chunk', record);
    });
    this.scheduler = new FetchScheduler({
      concurrency: this.concurrency,
      maxConcurrency: this.maxConcurrency,
      backgroundConcurrency: this.backgroundConcurrency,
      getFillConcurrency: () => this.activeRequests.size ? this.getFillConcurrency?.() : undefined,
      fetch: (task) => this._fetchTask(task),
    });
    return this;
  }

  _requireReady() {
    if (!this.store || !this.scheduler) throw new Error('媒体服务尚未初始化。');
  }

  setMediaServer(server) {
    this.mediaServer = server || null;
    if (this.mediaServer && typeof this.mediaServer.setMediaEngine === 'function') {
      this.mediaServer.setMediaEngine(this);
    }
  }

  _chunkKey(assetKey, partIndex, chunkIndex) {
    return `${assetKey}:${partIndex}:${chunkIndex}`;
  }

  async _asset(assetKey) {
    const key = String(assetKey || '');
    const inflight = this._assetLoads.get(key);
    if (inflight) return inflight;
    const loading = Promise.resolve(this.repository.getMediaAsset(key))
      .then((asset) => {
        if (!asset) throw mediaError('媒体资源不存在或已被清理。', 'MEDIA_NOT_FOUND');
        if (!Array.isArray(asset.parts)) asset.parts = [];
        return asset;
      })
      .finally(() => {
        if (this._assetLoads.get(key) === loading) this._assetLoads.delete(key);
      });
    this._assetLoads.set(key, loading);
    return loading;
  }

  async getAssetInfo(assetKey) {
    return this._asset(assetKey);
  }

  async getCompletedBytes(assetKey) {
    const rows = await this.repository.listCompletedChunks(String(assetKey || ''));
    return (rows || []).reduce((sum, row) => sum + (Number(row.bytes) || 0), 0);
  }

  async findExisting({ lectureId, mode = 'auto' }) {
    const normalizedMode = normalizeMode(mode);
    const assets = await this.repository.listMediaAssets();
    const candidates = (assets || [])
      .filter((asset) => String(asset.lectureId || asset.newId) === String(lectureId)
        && (asset.mode || 'auto') === normalizedMode
        && asset.state !== 'removed')
      .sort((a, b) => {
        const aScore = (a.state === 'complete' ? 2 : 1) + (a.pinned ? 2 : 0) + (a.exportedPath ? 1 : 0);
        const bScore = (b.state === 'complete' ? 2 : 1) + (b.pinned ? 2 : 0) + (b.exportedPath ? 1 : 0);
        if (aScore !== bScore) return bScore - aScore;
        return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
      });
    return candidates[0] || null;
  }

  async _resolveAsset(lectureId, mode) {
    const client = await Promise.resolve(this.createClient());
    if (client && typeof client.syncClock === 'function') await client.syncClock();
    const resolved = await this.resolvePlan(client, String(lectureId), normalizeMode(mode));
    const parts = assetPartsFromResolved(resolved);
    const assetKey = buildAssetKey(lectureId, mode, resolved.ordered);
    const source = {
      assetKey,
      lectureId: String(lectureId),
      mode: normalizeMode(mode),
      title: String(resolved.title || '录播'),
      duration: Number(resolved.duration) || parts.reduce((sum, part) => sum + part.duration, 0),
      resolvedAt: Date.now(),
      client,
      parts: parts.map((part, index) => ({
        ...part,
        remoteUrl: String(resolved.ordered[index].track?.url || ''),
      })),
    };
    this.resolvedPlans.set(assetKey, resolved);
    return { assetKey, parts, source, resolved };
  }

  async prepare({ lectureId, mode = 'auto' }) {
    this._requireReady();
    if (!lectureId) throw new Error('缺少录播 NewID。');
    const resolved = await this._resolveAsset(lectureId, mode);
    let asset = await this.repository.getMediaAsset(resolved.assetKey);
    const now = new Date().toISOString();
    if (!asset) {
      asset = {
        assetKey: resolved.assetKey,
        lectureId: String(lectureId),
        mode: normalizeMode(mode),
        title: resolved.source.title,
        duration: resolved.source.duration,
        parts: resolved.parts,
        totalBytes: resolved.parts.reduce((sum, part) => sum + part.size, 0),
        contentDigest: null,
        state: 'ready',
        pinned: false,
        exportedPath: null,
        createdAt: now,
        updatedAt: now,
      };
      await this.repository.upsertMediaAsset(asset);
    }
    this.sources.set(asset.assetKey, resolved.source);
    return this._manifest(asset, resolved.source);
  }

  async open({ lectureId, mode = 'auto' }) {
    this._requireReady();
    const existing = await this.findExisting({ lectureId, mode });
    if (existing) {
      const source = this.sources.get(existing.assetKey) || null;
      return this._manifest(existing, source);
    }
    return this.prepare({ lectureId, mode });
  }

  async openAsset(assetKey) {
    this._requireReady();
    const asset = await this._asset(assetKey);
    return this._manifest(asset, this.sources.get(asset.assetKey) || null);
  }

  _manifest(asset, source = null) {
    this._cleanupTokens();
    const token = crypto.randomBytes(24).toString('hex');
    const expiresAt = Date.now() + this.sessionTtlMs;
    this.tokens.set(token, { assetKey: asset.assetKey, expiresAt });
    this._evictExcessSessions();
    const makeUrl = (pathname) => (this.mediaServer && typeof this.mediaServer.urlFor === 'function'
      ? this.mediaServer.urlFor(pathname)
      : pathname);
    const makeDirectUrl = (partIndex) => (this.mediaServer && typeof this.mediaServer.directStreamUrl === 'function'
      ? this.mediaServer.directStreamUrl(token, partIndex)
      : makeUrl(`/stream-direct/${token}/${partIndex}`));
    const makeAudioUrl = (partIndex) => (this.mediaServer && typeof this.mediaServer.audioStreamUrl === 'function'
      ? this.mediaServer.audioStreamUrl(token, partIndex)
      : makeUrl(`/stream-audio/${token}/${partIndex}`));
    return {
      assetKey: asset.assetKey,
      streamId: token,
      newId: String(asset.lectureId || asset.newId || source?.lectureId || ''),
      mode: asset.mode || source?.mode || 'auto',
      state: asset.state || 'ready',
      offlineReady: asset.state === 'complete' || Boolean(asset.exportedPath),
      title: source?.title || asset.title || '录播',
      duration: Number(source?.duration) || Number(asset.duration) || 0,
      expiresAt,
      parts: (asset.parts || []).map((part) => ({
        index: part.index,
        duration: part.duration,
        trackName: part.trackName,
        size: part.size,
        width: part.width || null,
        height: part.height || null,
        url: makeUrl(`/stream/${token}/${part.index}`),
        directUrl: makeDirectUrl(part.index),
        audioUrl: makeAudioUrl(part.index),
        remote: false,
      })),
    };
  }

  _evictExcessSessions() {
    while (this.tokens.size > this.maxSessions) {
      let evicted = false;
      for (const candidate of this.tokens.keys()) {
        if (!this.pinnedTokens.has(candidate)) {
          this.tokens.delete(candidate);
          evicted = true;
          break;
        }
      }
      if (!evicted) break;
    }
  }

  _cleanupTokens() {
    const now = Date.now();
    for (const [token, value] of this.tokens) {
      if (!this.pinnedTokens.has(token) && value.expiresAt <= now) {
        this.tokens.delete(token);
      }
    }
  }

  pinSession(token) {
    const id = String(token || '');
    if (!id) return false;
    const entry = this.tokens.get(id) || this.viewSessions.get(id);
    if (!entry) return false;
    this.pinnedTokens.add(id);
    entry.expiresAt = Math.max(entry.expiresAt || 0, Date.now() + this.sessionTtlMs);
    return true;
  }

  unpinSession(token) {
    const id = String(token || '');
    this.pinnedTokens.delete(id);
    return this.tokens.has(id) || this.viewSessions.has(id);
  }

  closeSession(token) {
    const id = String(token || '');
    if (!id) return false;
    const hadPinned = this.pinnedTokens.delete(id);
    const hadToken = this.tokens.delete(id);
    const hadView = this.viewSessions.delete(id);
    return hadPinned || hadToken || hadView;
  }

  renewSession(token, ttlMs = this.sessionTtlMs) {
    const id = String(token || '');
    const entry = this.tokens.get(id) || this.viewSessions.get(id);
    if (!entry) return null;
    const duration = Math.max(60 * 1000, Number(ttlMs) || this.sessionTtlMs);
    entry.expiresAt = Date.now() + duration;
    return { token: id, expiresAt: entry.expiresAt };
  }

  async refresh(assetKey) {
    const id = String(assetKey || '');
    if (this.refreshing.has(id)) return this.refreshing.get(id);
    const running = (async () => {
      const asset = await this._asset(id);
      const resolved = await this._resolveAsset(asset.lectureId, asset.mode || 'auto');
      if (resolved.assetKey !== id) {
        throw mediaError('这条录播的媒体内容已经变化，请重新打开播放。', 'MEDIA_SOURCE_CHANGED');
      }
      const before = asset.parts || [];
      if (before.length !== resolved.parts.length
        || before.some((part, index) => Number(part.size) !== Number(resolved.parts[index].size))) {
        throw mediaError('这条录播的分段大小已经变化，已保留旧缓存，请重新打开播放。', 'MEDIA_SOURCE_CHANGED');
      }
      this.sources.set(id, resolved.source);
      this.rangeUnsupported.delete(id);
      this._clearAudioPlans(id);
      await this.repository.setMediaAssetState(id, asset.state || 'ready', {
        title: resolved.source.title,
        duration: resolved.source.duration,
        updatedAt: new Date().toISOString(),
      });
      this.emit('refreshed', { assetKey: id, lectureId: asset.lectureId });
      return resolved.source;
    })();
    this.refreshing.set(id, running);
    try {
      return await running;
    } finally {
      this.refreshing.delete(id);
    }
  }

  async refreshStream(streamId) {
    const id = String(streamId || '');
    const token = this.tokens.get(id);
    if (!token) throw new Error('播放会话已失效，请重新点击播放。');
    await this.refresh(token.assetKey);
    const asset = await this._asset(token.assetKey);
    return this._manifest(asset, this.sources.get(token.assetKey) || null);
  }

  _cleanupViewSessions() {
    const now = Date.now();
    for (const [id, session] of this.viewSessions) {
      if (!this.pinnedTokens.has(id) && session.expiresAt <= now) this.viewSessions.delete(id);
    }
  }

  _viewSession(viewId) {
    this._cleanupViewSessions();
    const session = this.viewSessions.get(String(viewId || ''));
    if (!session) throw new Error('双视角播放会话已失效，请重新打开。');
    return session;
  }

  _storeViewSession(session) {
    this._cleanupViewSessions();
    this.viewSessions.set(session.viewSessionId, session);
    while (this.viewSessions.size > this.maxSessions) {
      let evicted = false;
      for (const candidate of this.viewSessions.keys()) {
        if (!this.pinnedTokens.has(candidate)) {
          this.viewSessions.delete(candidate);
          evicted = true;
          break;
        }
      }
      if (!evicted) break;
    }
  }

  async _viewEntry(id, manifest) {
    if (!this.resolvedPlans.has(manifest.assetKey)) await this.refresh(manifest.assetKey);
    return {
      id,
      assetKey: manifest.assetKey,
      resolved: this.resolvedPlans.get(manifest.assetKey) || null,
    };
  }

  async openViews({ lectureId } = {}) {
    this._requireReady();
    if (!lectureId) throw new Error('缺少录播 NewID。');
    const autoManifest = await this.open({ lectureId, mode: 'auto' });
    const vgaManifest = await this.open({ lectureId, mode: 'VGA' });
    const candidates = [
      await this._viewEntry('auto', autoManifest),
      await this._viewEntry('VGA', vgaManifest),
    ];
    const viewSessionId = crypto.randomBytes(24).toString('hex');
    const combined = combineViewManifests({ viewSessionId, autoManifest, vgaManifest });
    const included = new Set(combined.tracks.map((track) => track.id));
    const session = {
      viewSessionId,
      lectureId: String(lectureId),
      createdAt: Date.now(),
      expiresAt: Date.now() + this.sessionTtlMs,
      entries: candidates.filter((entry) => included.has(entry.id)),
      manifest: structuredClone(combined),
    };
    this._storeViewSession(session);
    return structuredClone(combined);
  }

  async refreshViews(viewId) {
    this._requireReady();
    const session = this._viewSession(viewId);
    let autoManifest = null;
    let vgaManifest = null;
    for (const entry of session.entries) {
      await this.refresh(entry.assetKey);
      entry.resolved = this.resolvedPlans.get(entry.assetKey) || entry.resolved;
      const manifest = await this.openAsset(entry.assetKey);
      if (entry.id === 'VGA') vgaManifest = manifest;
      else autoManifest = manifest;
    }
    const combined = combineViewManifests({
      viewSessionId: session.viewSessionId,
      autoManifest,
      vgaManifest,
    });
    session.expiresAt = Date.now() + this.sessionTtlMs;
    session.manifest = structuredClone(combined);
    return structuredClone(combined);
  }

  getViewSession(viewId) {
    return structuredClone(this._viewSession(viewId).manifest);
  }

  async getAnalysisTrack(viewId, trackId = 'VGA') {
    const session = this._viewSession(viewId);
    const requested = String(trackId || 'VGA');
    let track = session.manifest.tracks.find((item) => item.id === requested) || null;
    if (!track && requested === 'VGA' && session.manifest.tracks.length === 1) {
      track = session.manifest.tracks[0];
    }
    if (!track) throw new Error('所选分析轨道不可用。');
    const asset = await this._asset(track.assetKey);
    return { track: structuredClone(track), asset };
  }

  async openAnalysis({ lectureId, trackId = 'VGA', positionMs = 0 } = {}) {
    const views = await this.openViews({ lectureId });
    const selected = await this.getAnalysisTrack(views.viewSessionId, trackId);
    const manifest = await this.openAsset(selected.asset.assetKey);
    const track = publicTrack(selected.track.id, manifest);
    const located = locatePart(manifest.parts, positionMs);
    const multiPart = manifest.parts.length > 1;
    return {
      manifest,
      viewSessionId: views.viewSessionId,
      trackId: track.id,
      track,
      asset: selected.asset,
      source: {
        filePath: located.part.url,
        duration: Number(manifest.duration) || located.totalMs / 1000,
        title: manifest.title,
        assetKey: selected.asset.assetKey,
        state: selected.asset.state,
        trackId: track.id,
      },
      inputFingerprint: `engine:${selected.asset.assetKey}:${selected.asset.contentDigest || 'streaming'}`,
      multiPart,
      partIndex: located.partIndex,
      positionMs: located.positionMs,
      offsetMs: located.offsetMs,
      ...(multiPart ? { parts: located.parts } : {}),
    };
  }

  async _ensureSource(assetKey) {
    const existing = this.sources.get(assetKey);
    if (existing) return existing;
    return this.refresh(assetKey);
  }

  async _attachAbort(assetKey, partIndex, chunkIndex, signal) {
    if (!signal) return;
    if (signal.aborted) throw new TaskCancelledError();
  }

  async _fetchTask(task) {
    const { assetKey, partIndex, chunkIndex, signal = null, asset: preloadedAsset = null } = task;
    if (signal?.aborted) throw new TaskCancelledError();
    const asset = preloadedAsset || await this._asset(assetKey);
    const part = asset.parts[partIndex];
    if (!part) throw new Error('媒体分段不存在。');
    const geometry = chunkGeometry(part.size, this.chunkSize, chunkIndex);
    if (await this.store.hasChunk(assetKey, partIndex, chunkIndex, geometry.bytes)) {
      return { bytes: geometry.bytes, cached: true };
    }
    let lastError = null;
    let routeRecovered = false;
    for (let round = 0; round < 2; round += 1) {
      let refreshed = false;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        if (signal?.aborted) throw new TaskCancelledError();
        try {
          return await this._fetchChunkAttempt({ asset, assetKey, partIndex, chunkIndex, geometry, refreshed, signal });
        } catch (error) {
          if (error.code === 'MEDIA_SIGNED_URL_EXPIRED' && !refreshed) {
            refreshed = true;
            await this.refresh(assetKey);
            continue;
          }
          if (CANCELLED_CODES.has(error.code) || error.code === 'MEDIA_SOURCE_CHANGED' || error.code === 'MEDIA_SIZE_UNKNOWN') {
            throw error;
          }
          lastError = error;
          if (attempt < 3) {
            await sleep(Math.min(800 * (2 ** (attempt - 1)), 2400), signal);
          }
        }
      }
      if (!routeRecovered && this.onTransportFailure && round === 0) {
        routeRecovered = true;
        let recovered = false;
        try {
          recovered = await this.onTransportFailure({ assetKey, error: lastError });
        } catch {
          recovered = false;
        }
        if (recovered) {
          await this.refresh(assetKey);
          continue;
        }
      }
      break;
    }
    throw lastError || new Error('媒体分块获取失败。');
  }

  async _fetchChunkAttempt({ asset, assetKey, partIndex, chunkIndex, geometry, refreshed, signal }) {
    const source = await this._ensureSource(assetKey);
    const part = source.parts[partIndex];
    if (!part || !part.remoteUrl) throw mediaError('媒体地址尚未解析，请稍后重试。', 'MEDIA_SOURCE_MISSING');
    if (signal?.aborted) throw new TaskCancelledError();
    const headers = {
      'User-Agent': USER_AGENT,
      Referer: `${source.client?.baseUrl || ''}/`,
      Accept: '*/*',
      Connection: 'keep-alive',
      Range: `bytes=${geometry.start}-${geometry.end}`,
    };
    let request = null;
    const { response } = await openStream(part.remoteUrl, {
      method: 'GET',
      headers,
      keepAlive: true,
      timeout: source.client?.timeout || 30000,
      webvpn: source.client?.webvpn || null,
      getRoute: source.client?.getRoute,
      onRequest: (upstreamRequest) => {
        request = upstreamRequest;
        const abort = () => {
          try { upstreamRequest.destroy(new TaskCancelledError()); } catch { /* ignore */ }
        };
        if (signal) {
          if (signal.aborted) abort();
          else signal.addEventListener('abort', abort, { once: true });
        }
      },
    });
    const status = response.statusCode || 0;
    if (status === 200) {
      // The origin ignored Range. Use this single response as a sequential
      // filler instead of throwing away the prefix or issuing one full GET per seek.
      await this._awaitSequentialFill({
        assetKey,
        partIndex,
        chunkIndex,
        response,
        size: part.size,
        signal,
      });
      if (!(await this.store.hasChunk(assetKey, partIndex, chunkIndex, geometry.bytes))) {
        throw mediaError('顺序取流结束后目标分块仍不完整。', 'MEDIA_SEQUENTIAL_INCOMPLETE');
      }
      return { bytes: geometry.bytes, sequential: true };
    }
    if (SIGNED_URL_CODES.has(status) || status === 416) {
      response.resume();
      if (refreshed) throw mediaError(`视频服务器拒绝访问（HTTP ${status}）。`, 'MEDIA_SIGNED_URL_EXPIRED');
      throw mediaError(`视频链接可能已过期（HTTP ${status}）。`, 'MEDIA_SIGNED_URL_EXPIRED');
    }
    if (status !== 206) {
      response.resume();
      const error = mediaError(`视频服务器返回 HTTP ${status}。`, status >= 500 ? 'MEDIA_UPSTREAM_TEMPORARY' : 'MEDIA_HTTP_ERROR');
      error.httpStatus = status;
      throw error;
    }
    const contentRange = String(response.headers['content-range'] || '');
    const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(contentRange.trim());
    if (!match) {
      response.resume();
      throw mediaError('视频服务器返回了无法识别的 Content-Range。', 'MEDIA_BAD_RANGE');
    }
    const rangeStart = Number(match[1]);
    const total = match[3] === '*' ? 0 : Number(match[3]);
    if (rangeStart !== geometry.start) {
      response.resume();
      throw mediaError('视频服务器返回的分块起始位置不一致，将自动重试。', 'MEDIA_BAD_RANGE');
    }
    if (total && total !== Number(part.size)) {
      response.resume();
      throw mediaError('这条录播的分段大小已经变化，请重新打开播放。', 'MEDIA_SOURCE_CHANGED');
    }
    const buffers = [];
    let received = 0;
    try {
      for await (const incoming of response) {
        if (signal?.aborted) throw new TaskCancelledError();
        if (received + incoming.length > geometry.bytes) {
          throw mediaError('视频服务器返回了超出请求范围的数据。', 'MEDIA_BAD_RANGE');
        }
        buffers.push(incoming);
        received += incoming.length;
      }
    } catch (error) {
      if (request && !request.destroyed) request.destroy();
      if (CANCELLED_CODES.has(error.code)) throw error;
      throw mediaError(`媒体分块传输中断：${error.message}`, 'MEDIA_STREAM_INTERRUPTED', error);
    }
    if (received !== geometry.bytes) {
      throw mediaError(`媒体分块不完整：${received}/${geometry.bytes}，将自动续传。`, 'MEDIA_CHUNK_INCOMPLETE');
    }
    await this.store.writeChunk({
      assetKey,
      partIndex,
      chunkIndex,
      buffer: Buffer.concat(buffers),
    });
    return { bytes: received };
  }

  async _awaitSequentialFill({ assetKey, partIndex, chunkIndex, response, size, signal }) {
    const mapKey = `${assetKey}:${partIndex}`;
    this.rangeUnsupported.add(assetKey);
    let filler = this.sequential.get(mapKey);
    if (!filler) {
      let resolveFiller;
      let rejectFiller;
      const promise = new Promise((resolve, reject) => {
        resolveFiller = resolve;
        rejectFiller = reject;
      });
      promise.catch(() => {});
      filler = { promise, controller: new AbortController(), started: true };
      this.sequential.set(mapKey, filler);
      filler.promise.then(() => {
        if (this.sequential.get(mapKey) === filler) this.sequential.delete(mapKey);
      }).catch(() => {
        if (this.sequential.get(mapKey) === filler) this.sequential.delete(mapKey);
      });
      this._runSequentialFill({ assetKey, partIndex, response, size, filler })
        .then(resolveFiller)
        .catch((error) => {
          filler.controller.abort();
          this._rejectChunkWaiters(assetKey, partIndex, error);
          rejectFiller(error);
        });
    } else {
      // Another consumer already owns the one full GET response.
      try { response.resume(); } catch { /* ignore */ }
    }
    if (signal?.aborted) throw new TaskCancelledError();
    return this._awaitChunkFile(assetKey, partIndex, chunkIndex, signal);
  }

  async _awaitChunkFile(assetKey, partIndex, chunkIndex, signal) {
    if (chunkIndex != null) {
      const exists = await this.store.statChunk(assetKey, partIndex, chunkIndex).catch(() => null);
      if (exists && exists.size > 0) return;
    }
    if (signal?.aborted) throw new TaskCancelledError();
    await new Promise((resolve, reject) => {
      const key = `${assetKey}:${partIndex}`;
      let set = this.chunkWaiters.get(key);
      if (!set) {
        set = new Set();
        this.chunkWaiters.set(key, set);
      }
      const entry = { resolve, reject, chunkIndex, signal };
      set.add(entry);
      const cleanup = () => {
        set.delete(entry);
        if (!set.size) this.chunkWaiters.delete(key);
        signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        cleanup();
        reject(new TaskCancelledError());
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      entry.cleanup = cleanup;
    });
  }

  _settleChunkWaiters(record) {
    const { assetKey, partIndex, chunkIndex } = record;
    const key = `${assetKey}:${partIndex}`;
    const set = this.chunkWaiters.get(key);
    if (!set) return;
    for (const entry of [...set]) {
      if (entry.chunkIndex == null || entry.chunkIndex === chunkIndex) {
        entry.cleanup();
        entry.resolve(record);
      }
    }
  }

  _rejectChunkWaiters(assetKey, partIndex, error) {
    const key = `${assetKey}:${partIndex}`;
    const set = this.chunkWaiters.get(key);
    if (!set) return;
    for (const entry of [...set]) {
      entry.cleanup();
      entry.reject(error);
    }
  }

  async _runSequentialFill({ assetKey, partIndex, response, size, filler }) {
    const geometryFor = (index) => chunkGeometry(size, this.chunkSize, index);
    const chunkCount = geometryFor(0).chunkCount;
    let chunkIndex = 0;
    let targetBytes = geometryFor(0).bytes;
    let parts = [];
    let buffered = 0;
    const completeCurrent = async () => {
      const combined = Buffer.concat(parts);
      const exact = combined.subarray(0, targetBytes);
      const remainder = combined.subarray(targetBytes);
      if (!(await this.store.hasChunk(assetKey, partIndex, chunkIndex, targetBytes))) {
        await this.store.writeChunk({
          assetKey,
          partIndex,
          chunkIndex,
          buffer: Buffer.from(exact),
        });
      }
      chunkIndex += 1;
      parts = remainder.length ? [Buffer.from(remainder)] : [];
      buffered = remainder.length;
      if (chunkIndex < chunkCount) targetBytes = geometryFor(chunkIndex).bytes;
    };
    try {
      for await (const incoming of response) {
        if (filler.controller.signal.aborted) throw new TaskCancelledError();
        let cursor = incoming;
        while (cursor.length > 0 && chunkIndex < chunkCount) {
          const need = targetBytes - buffered;
          if (cursor.length >= need) {
            parts.push(Buffer.from(cursor.subarray(0, need)));
            cursor = cursor.subarray(need);
            buffered += need;
            await completeCurrent();
          } else {
            parts.push(Buffer.from(cursor));
            buffered += cursor.length;
            cursor = Buffer.alloc(0);
          }
        }
        if (chunkIndex >= chunkCount) {
          // The manifest size is authoritative. Extra bytes indicate a changed source.
          if (cursor.length > 0) throw mediaError('视频实际大小超过清单记录。', 'MEDIA_SOURCE_CHANGED');
          break;
        }
      }
      if (chunkIndex < chunkCount) {
        throw mediaError(`顺序取流中断：只完成 ${chunkIndex}/${chunkCount} 个分块。`, 'MEDIA_SEQUENTIAL_INCOMPLETE');
      }
      if (chunkIndex === chunkCount && buffered > 0) {
        throw mediaError('视频实际大小与清单不一致。', 'MEDIA_SOURCE_CHANGED');
      }
    } catch (error) {
      if (CANCELLED_CODES.has(error.code)) throw error;
      throw error;
    }
  }

  async _ensureChunk(assetKey, partIndex, chunkIndex, {
    priority = 0,
    demand = true,
    signal = null,
    asset: preloadedAsset = null,
  } = {}) {
    const asset = preloadedAsset || await this._asset(assetKey);
    const part = asset.parts[partIndex];
    if (!part) throw new Error('媒体分段不存在。');
    const geometry = chunkGeometry(part.size, this.chunkSize, chunkIndex);
    const existing = await this.store.readChunk(assetKey, partIndex, chunkIndex);
    if (existing && existing.length === geometry.bytes) return existing;
    const filler = this.sequential.get(`${assetKey}:${partIndex}`);
    if (filler) {
      await this._awaitChunkFile(assetKey, partIndex, chunkIndex, signal);
      const buffer = await this.store.readChunk(assetKey, partIndex, chunkIndex);
      if (!buffer) throw mediaError('分块已提交但文件不可读。', 'MEDIA_CHUNK_MISSING');
      return buffer;
    }
    const key = this._chunkKey(assetKey, partIndex, chunkIndex);
    if (signal?.aborted) throw new TaskCancelledError();
    if (!demand) {
      // Keep the promise referenced for explicit save/fill callers, who will
      // collect the returned task handles below.
      this.scheduler.prefetch(key, {
        assetKey,
        priority,
        run: () => this._fetchTask({ assetKey, partIndex, chunkIndex, asset }),
      });
      return null;
    }
    const waiter = this.scheduler.scheduleDemand(key, {
      assetKey,
      priority,
      run: () => this._fetchTask({ assetKey, partIndex, chunkIndex, asset }),
    });
    const onAbort = () => waiter.cancel();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      await waiter.promise;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
    const buffer = await this.store.readChunk(assetKey, partIndex, chunkIndex);
    if (!buffer) throw mediaError('分块写入后不可读，请检查磁盘。', 'MEDIA_CHUNK_MISSING');
    return buffer;
  }

  async _prefetchWindow(assetKey, partIndex, chunkCount, currentChunk, partSize = null, asset = null) {
    if (this.rangeUnsupported.has(assetKey) || this.sequential.has(`${assetKey}:${partIndex}`)) return;
    const lookahead = this.getLookaheadChunks?.(this.lookaheadChunks) ?? this.lookaheadChunks;
    const to = Math.min(chunkCount - 1, currentChunk + lookahead);
    const keep = [];
    for (let index = currentChunk; index <= to; index += 1) {
      keep.push(this._chunkKey(assetKey, partIndex, index));
    }
    this.scheduler.setFocus(assetKey, keep);
    let resolvedSize = partSize;
    let resolvedAsset = asset;
    for (let index = currentChunk + 1; index <= to; index += 1) {
      const key = this._chunkKey(assetKey, partIndex, index);
      if (resolvedSize == null) {
        resolvedAsset = resolvedAsset || await this._asset(assetKey);
        resolvedSize = resolvedAsset.parts[partIndex].size;
      }
      const geometry = chunkGeometry(resolvedSize, this.chunkSize, index);
      // Promote an existing download chunk when it enters the playback window.
      if (!this.scheduler.tasks.has(key) && await this.store.hasChunk(assetKey, partIndex, index, geometry.bytes)) continue;
      this.scheduler.prefetch(key, {
        assetKey,
        priority: 1,
        run: () => this._fetchTask({ assetKey, partIndex, chunkIndex: index, asset: resolvedAsset }),
      });
    }
  }

  async _writeBuffer(res, buffer) {
    if (res.destroyed || res.writableEnded) return false;
    if (res.write(buffer)) return true;
    await new Promise((resolve, reject) => {
      const cleanup = () => {
        res.off('drain', onDrain);
        res.off('close', onClose);
      };
      const onDrain = () => {
        cleanup();
        resolve();
      };
      const onClose = () => {
        cleanup();
        reject(new TaskCancelledError('客户端已断开。'));
      };
      res.once('drain', onDrain);
      res.once('close', onClose);
    });
    return !res.destroyed;
  }

  async handleRequest(req, res, parsed) {
    this._requireReady();
    const match = /^\/stream\/([a-f0-9]{32,64})\/(\d+)$/.exec(parsed.pathname);
    const tokenId = match ? match[1] : '';
    const token = match ? this.tokens.get(tokenId) : null;
    const assetKey = token?.assetKey;
    const expired = token && !this.pinnedTokens.has(tokenId) && token.expiresAt <= Date.now();
    if (!token || !assetKey || expired) {
      if (expired) this.tokens.delete(tokenId);
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Stream session not found or expired');
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD, OPTIONS' });
      res.end();
      return;
    }
    if (this.activeRequests.get(assetKey) > 0) this.activeRequests.set(assetKey, this.activeRequests.get(assetKey) + 1);
    else this.activeRequests.set(assetKey, 1);
    this.stats.directStreamRequests += 1;
    try {
      const asset = await this._asset(assetKey);
      const partIndex = normalizedPartIndex(asset, match[2]);
      const part = asset.parts[partIndex];
      const size = Number(part.size) || 0;
      const range = parseRangeHeader(req.headers.range, size);
      if (!size || range.invalid) {
        res.writeHead(416, baseHeaders(0, { 'Content-Range': `bytes */${size}` }));
        res.end();
        return;
      }
      const headers = baseHeaders(range.end - range.start + 1, {
        'Content-Type': 'video/mp4',
        ...(range.partial ? { 'Content-Range': `bytes ${range.start}-${range.end}/${size}` } : {}),
      });
      if (req.method === 'HEAD') {
        res.writeHead(range.partial ? 206 : 200, headers);
        res.end();
        return;
      }
      const abort = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) abort.abort();
      });
      const firstChunk = Math.floor(range.start / this.chunkSize);
      const lastChunk = Math.floor(range.end / this.chunkSize);
      const geometry = chunkGeometry(size, this.chunkSize, firstChunk);
      let firstBuffer;
      try {
        firstBuffer = await this._ensureChunk(assetKey, partIndex, firstChunk, {
          priority: 0,
          demand: true,
          signal: abort.signal,
          asset,
        });
      } catch (error) {
        if (abort.signal.aborted || CANCELLED_CODES.has(error.code)) {
          if (!res.headersSent) res.destroy();
          return;
        }
        if (!res.headersSent) {
          const status = error.code === 'MEDIA_SIGNED_URL_EXPIRED' ? 401 : 502;
          res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end(error.message || '媒体取流失败。');
        }
        return;
      }
      if (res.destroyed) return;
      res.writeHead(range.partial ? 206 : 200, headers);
      // Only start look-ahead after the first chunk has proven that Range
      // works. Advertising several speculative Range requests to a server
      // that ignores Range would otherwise launch multiple full-file GETs.
      const firstStart = firstChunk * this.chunkSize;
      const initialFrom = range.start - firstStart;
      const initialTo = Math.min(range.end, firstStart + this.chunkSize - 1) - firstStart + 1;
      const [firstWritten] = await Promise.all([
        this._writeBuffer(res, firstBuffer.subarray(initialFrom, initialTo)),
        this._prefetchWindow(assetKey, partIndex, geometry.chunkCount, firstChunk, size, asset),
      ]);
      if (!firstWritten) return;
      for (let chunkIndex = firstChunk + 1; chunkIndex <= lastChunk; chunkIndex += 1) {
        if (abort.signal.aborted) return;
        let buffer;
        try {
          buffer = await this._ensureChunk(assetKey, partIndex, chunkIndex, {
            priority: 0,
            demand: true,
            signal: abort.signal,
            asset,
          });
        } catch (error) {
          if (!abort.signal.aborted) res.destroy();
          return;
        }
        const chunkStart = chunkIndex * this.chunkSize;
        const from = Math.max(range.start, chunkStart) - chunkStart;
        const to = Math.min(range.end, chunkStart + this.chunkSize - 1) - chunkStart + 1;
        const [written] = await Promise.all([
          this._writeBuffer(res, buffer.subarray(from, to)),
          this._prefetchWindow(assetKey, partIndex, geometry.chunkCount, chunkIndex, size, asset),
        ]);
        if (!written) return;
      }
      if (!res.writableEnded) res.end();
    } catch (error) {
      if (!res.headersSent) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(error.message || '媒体资源不存在。');
      } else if (!res.writableEnded) {
        res.destroy();
      }
    } finally {
      const active = (this.activeRequests.get(assetKey) || 1) - 1;
      if (active > 0) this.activeRequests.set(assetKey, active);
      else this.activeRequests.delete(assetKey);
    }
  }

  async handleDirectStream(req, res, tokenId, rawPartIndex) {
    this._requireReady();
    const id = String(tokenId || '');
    const token = this.tokens.get(id);
    const assetKey = token?.assetKey;
    const expired = token && !this.pinnedTokens.has(id) && token.expiresAt <= Date.now();
    if (!token || !assetKey || expired) {
      if (expired) this.tokens.delete(id);
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Stream session not found or expired');
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD, OPTIONS' });
      res.end();
      return;
    }
    if (this.activeRequests.get(assetKey) > 0) this.activeRequests.set(assetKey, this.activeRequests.get(assetKey) + 1);
    else this.activeRequests.set(assetKey, 1);
    this.stats.directStreamRequests += 1;
    try {
      const asset = await this._asset(assetKey);
      const partIndex = normalizedPartIndex(asset, rawPartIndex);
      const part = asset.parts[partIndex];
      const size = Number(part.size) || 0;
      const range = parseRangeHeader(req.headers.range, size);
      if (!size || range.invalid) {
        res.writeHead(416, baseHeaders(0, { 'Content-Range': `bytes */${size}` }));
        res.end();
        return;
      }
      const expectedLength = range.end - range.start + 1;
      const responseHeaders = baseHeaders(expectedLength, {
        'Content-Type': 'video/mp4',
        ...(range.partial ? { 'Content-Range': `bytes ${range.start}-${range.end}/${size}` } : {}),
      });
      if (req.method === 'HEAD') {
        res.writeHead(range.partial ? 206 : 200, responseHeaders);
        res.end();
        return;
      }
      const abort = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) abort.abort();
      };
      res.on('close', onClose);
      const headKey = `${assetKey}:${partIndex}`;
      const cachedHead = this.directHeadCache.get(headKey);
      let effectiveStart = range.start;
      let headersWritten = false;
      try {
        if (cachedHead && range.start < cachedHead.length) {
          const sliceEnd = Math.min(cachedHead.length - 1, range.end);
          const prefix = cachedHead.subarray(range.start, sliceEnd + 1);
          res.writeHead(range.partial ? 206 : 200, responseHeaders);
          headersWritten = true;
          if (!(await this._writeBuffer(res, prefix))) {
            return;
          }
          effectiveStart = sliceEnd + 1;
          if (effectiveStart > range.end) {
            if (!res.writableEnded) res.end();
            return;
          }
          if (abort.signal.aborted || res.destroyed) return;
        }
        let lastError = null;
        let routeRecovered = false;
        let streamed = headersWritten;
        const collectHead = !cachedHead && range.start === 0 && !headersWritten;
        const headChunks = collectHead ? [] : null;
        let headBytes = 0;
        const commitHead = () => {
          if (!collectHead || !headChunks || headBytes < 65536) return;
          const buf = Buffer.concat(headChunks, headBytes);
          const prev = this.directHeadCache.get(headKey);
          if (prev) this.directHeadCacheBytes -= prev.length;
          this.directHeadCache.delete(headKey);
          this.directHeadCache.set(headKey, buf);
          this.directHeadCacheBytes += buf.length;
          while (this.directHeadCacheBytes > this.maxDirectHeadTotal && this.directHeadCache.size > 1) {
            const oldestKey = this.directHeadCache.keys().next().value;
            const oldestVal = this.directHeadCache.get(oldestKey);
            this.directHeadCache.delete(oldestKey);
            this.directHeadCacheBytes -= oldestVal?.length || 0;
          }
        };
        for (let round = 0; round < 2 && (!streamed || headersWritten); round += 1) {
          let refreshed = false;
          for (let attempt = 1; attempt <= 2; attempt += 1) {
            if (abort.signal.aborted) return;
            let request = null;
            try {
              const source = await this._ensureSource(assetKey);
              const sourcePart = source.parts[partIndex];
              if (!sourcePart || !sourcePart.remoteUrl) {
                throw mediaError('媒体地址尚未解析，请稍后重试。', 'MEDIA_SOURCE_MISSING');
              }
              const wantPartial = range.partial || effectiveStart > 0;
              const headers = {
                'User-Agent': USER_AGENT,
                Referer: `${source.client?.baseUrl || ''}/`,
                Accept: '*/*',
                Connection: 'keep-alive',
                ...(wantPartial ? { Range: `bytes=${effectiveStart}-${range.end}` } : {}),
              };
              const { response } = await openStream(sourcePart.remoteUrl, {
                method: 'GET',
                headers,
                keepAlive: true,
                timeout: source.client?.timeout || 30000,
                webvpn: source.client?.webvpn || null,
                getRoute: source.client?.getRoute,
                onRequest: (upstreamRequest) => {
                  request = upstreamRequest;
                  const onAbort = () => {
                    try { upstreamRequest.destroy(new TaskCancelledError()); } catch { /* ignore */ }
                  };
                  if (abort.signal.aborted) onAbort();
                  else abort.signal.addEventListener('abort', onAbort, { once: true });
                },
              });
              const status = response.statusCode || 0;
              if (SIGNED_URL_CODES.has(status) || status === 416) {
                response.resume();
                if (!refreshed) {
                  refreshed = true;
                  await this.refresh(assetKey);
                  continue;
                }
                throw mediaError(`视频服务器拒绝访问（HTTP ${status}）。`, 'MEDIA_SIGNED_URL_EXPIRED');
              }
              if (status !== 200 && status !== 206) {
                response.resume();
                const error = mediaError(`视频服务器返回 HTTP ${status}。`, status >= 500 ? 'MEDIA_UPSTREAM_TEMPORARY' : 'MEDIA_HTTP_ERROR');
                error.httpStatus = status;
                throw error;
              }
              let skipBytes = 0;
              let remainingBytes = range.end - effectiveStart + 1;
              if (status === 200 && wantPartial) {
                skipBytes = effectiveStart;
              } else if (status === 206) {
                const contentRange = String(response.headers['content-range'] || '');
                const crMatch = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(contentRange.trim());
                if (crMatch) {
                  const crStart = Number(crMatch[1]);
                  if (crStart !== effectiveStart) {
                    response.resume();
                    throw mediaError('视频服务器返回的分段起始位置不一致。', 'MEDIA_BAD_RANGE');
                  }
                }
              }
              if (res.destroyed || abort.signal.aborted) {
                if (request && !request.destroyed) request.destroy();
                return;
              }
              if (!headersWritten) {
                res.writeHead(range.partial ? 206 : 200, responseHeaders);
                headersWritten = true;
              }
              streamed = true;
              try {
                for await (const incoming of response) {
                  if (abort.signal.aborted || res.destroyed) {
                    if (request && !request.destroyed) request.destroy();
                    commitHead();
                    return;
                  }
                  let chunk = incoming;
                  if (skipBytes > 0) {
                    if (chunk.length <= skipBytes) {
                      skipBytes -= chunk.length;
                      continue;
                    }
                    chunk = chunk.subarray(skipBytes);
                    skipBytes = 0;
                  }
                  if (chunk.length > remainingBytes) {
                    chunk = chunk.subarray(0, remainingBytes);
                  }
                  if (chunk.length > 0) {
                    if (collectHead && headBytes < this.maxDirectHeadPerPart) {
                      const room = this.maxDirectHeadPerPart - headBytes;
                      const toSave = chunk.length <= room ? chunk : chunk.subarray(0, room);
                      headChunks.push(Buffer.from(toSave));
                      headBytes += toSave.length;
                      if (headBytes >= this.maxDirectHeadPerPart) commitHead();
                    }
                    if (!(await this._writeBuffer(res, chunk))) {
                      if (request && !request.destroyed) request.destroy();
                      commitHead();
                      return;
                    }
                    this.stats.bytesTransferred += chunk.length;
                    this.stats.directStreamBytes += chunk.length;
                    remainingBytes -= chunk.length;
                  }
                  if (remainingBytes <= 0) {
                    if (status === 200 && wantPartial) {
                      if (request && !request.destroyed) request.destroy();
                      break;
                    }
                  }
                }
                commitHead();
              } catch (streamError) {
                commitHead();
                if (request && !request.destroyed) request.destroy();
                if (!abort.signal.aborted && !res.writableEnded) res.destroy();
                return;
              }
              if (!res.writableEnded) res.end();
              return;
            } catch (error) {
              if (request && !request.destroyed) request.destroy();
              if (streamed || abort.signal.aborted || CANCELLED_CODES.has(error.code)) {
                if (!res.writableEnded && !res.destroyed) res.destroy();
                return;
              }
              lastError = error;
              if (error.code === 'MEDIA_SOURCE_CHANGED' || error.code === 'MEDIA_SIZE_UNKNOWN') {
                break;
              }
              if (attempt < 2) {
                await sleep(300, abort.signal).catch(() => {});
              }
            }
          }
          if (headersWritten) break;
          if (!streamed && !routeRecovered && this.onTransportFailure && round === 0) {
            routeRecovered = true;
            let recovered = false;
            try {
              recovered = await this.onTransportFailure({ assetKey, error: lastError });
            } catch {
              recovered = false;
            }
            if (recovered) {
              await this.refresh(assetKey);
              continue;
            }
          }
          break;
        }
        if (!streamed && !res.headersSent) {
          const status = lastError?.code === 'MEDIA_SIGNED_URL_EXPIRED' ? 401 : 502;
          res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end(lastError?.message || '媒体直连取流失败。');
        }
      } finally {
        res.off('close', onClose);
      }
    } catch (error) {
      if (!res.headersSent) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(error.message || '媒体资源不存在。');
      } else if (!res.writableEnded) {
        res.destroy();
      }
    } finally {
      const active = (this.activeRequests.get(assetKey) || 1) - 1;
      if (active > 0) this.activeRequests.set(assetKey, active);
      else this.activeRequests.delete(assetKey);
    }
  }

  _clearAudioPlans(assetKey) {
    const prefix = `${String(assetKey || '')}:`;
    for (const key of [...this.audioPlans.keys()]) {
      if (key.startsWith(prefix)) this.audioPlans.delete(key);
    }
    for (const key of [...this.audioPlanPromises.keys()]) {
      if (key.startsWith(prefix)) this.audioPlanPromises.delete(key);
    }
  }

  _cacheAudioPlan(key, plan) {
    this.audioPlans.delete(key);
    this.audioPlans.set(key, plan);
    while (this.audioPlans.size > this.maxAudioPlans) {
      const oldest = this.audioPlans.keys().next().value;
      this.audioPlans.delete(oldest);
    }
  }

  async _fetchUpstreamRangeForAudio(assetKey, partIndex, rangeHeader, { signal = null, maxBytes = 16 * 1024 * 1024 } = {}) {
    let lastError = null;
    let routeRecovered = false;
    for (let round = 0; round < 2; round += 1) {
      let refreshed = false;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        if (signal?.aborted) throw new TaskCancelledError();
        let activeReq = null;
        let onAbort = null;
        try {
          const source = await this._ensureSource(assetKey);
          const sourcePart = source.parts[partIndex];
          if (!sourcePart || !sourcePart.remoteUrl) {
            throw mediaError('媒体地址尚未解析，请稍后重试。', 'MEDIA_SOURCE_MISSING');
          }
          const response = await rawRequest(sourcePart.remoteUrl, {
            method: 'GET',
            keepAlive: true,
            maxBytes,
            timeout: source.client?.timeout || 30000,
            webvpn: source.client?.webvpn || null,
            getRoute: source.client?.getRoute,
            headers: {
              'User-Agent': USER_AGENT,
              Referer: `${source.client?.baseUrl || ''}/`,
              Accept: '*/*',
              Connection: 'keep-alive',
              Range: rangeHeader,
            },
            onRequest: (upstreamRequest) => {
              activeReq = upstreamRequest;
              onAbort = () => {
                try { upstreamRequest.destroy(new TaskCancelledError()); } catch { /* ignore */ }
              };
              if (signal) {
                if (signal.aborted) onAbort();
                else signal.addEventListener('abort', onAbort, { once: true });
              }
            },
          });
          if (signal && onAbort) signal.removeEventListener('abort', onAbort);
          const status = response.statusCode || 0;
          if (status === 416 && String(rangeHeader || '').includes(',')) {
            return {
              status,
              headers: response.headers || {},
              body: Buffer.alloc(0),
            };
          }
          if (SIGNED_URL_CODES.has(status) || status === 416) {
            if (!refreshed) {
              refreshed = true;
              await this.refresh(assetKey);
              continue;
            }
            throw mediaError(`视频服务器拒绝访问（HTTP ${status}）。`, 'MEDIA_SIGNED_URL_EXPIRED');
          }
          if (status !== 200 && status !== 206) {
            const error = mediaError(`视频服务器返回 HTTP ${status}。`, status >= 500 ? 'MEDIA_UPSTREAM_TEMPORARY' : 'MEDIA_HTTP_ERROR');
            error.httpStatus = status;
            throw error;
          }
          const bodyLen = Buffer.isBuffer(response.body) ? response.body.length : 0;
          this.stats.bytesTransferred += bodyLen;
          return {
            status,
            headers: response.headers || {},
            body: response.body,
          };
        } catch (error) {
          if (signal && onAbort) signal.removeEventListener('abort', onAbort);
          if (activeReq && !activeReq.destroyed && signal?.aborted) {
            try { activeReq.destroy(); } catch { /* ignore */ }
          }
          if (signal?.aborted || CANCELLED_CODES.has(error?.code) || error?.name === 'AbortError') {
            throw new TaskCancelledError();
          }
          lastError = error;
          if (error.code === 'MEDIA_SOURCE_CHANGED' || error.code === 'MEDIA_SIZE_UNKNOWN' || error.code === 'MEDIA_SIGNED_URL_EXPIRED') {
            break;
          }
          if (attempt < 2) {
            await sleep(250, signal).catch(() => {});
          }
        }
      }
      if (!routeRecovered && this.onTransportFailure && round === 0) {
        routeRecovered = true;
        let recovered = false;
        try {
          recovered = await this.onTransportFailure({ assetKey, error: lastError });
        } catch {
          recovered = false;
        }
        if (recovered) {
          await this.refresh(assetKey);
          continue;
        }
      }
      break;
    }
    throw lastError || mediaError('音频分片取流失败。', 'MEDIA_AUDIO_FETCH_FAILED');
  }

  async _getOrBuildAudioPlan(assetKey, partIndex, part, signal) {
    const planKey = `${assetKey}:${partIndex}`;
    const cached = this.audioPlans.get(planKey);
    if (cached) {
      this.audioPlans.delete(planKey);
      this.audioPlans.set(planKey, cached);
      return cached;
    }
    const existingPromise = this.audioPlanPromises.get(planKey);
    if (existingPromise) {
      return existingPromise;
    }
    const buildPromise = (async () => {
      const fetchRange = (start, end, opts = {}) => this._fetchUpstreamRangeForAudio(
        assetKey,
        partIndex,
        `bytes=${start}-${end}`,
        { signal: opts.signal || signal, maxBytes: 40 * 1024 * 1024 },
      );
      const located = await locateMp4Moov(fetchRange, part.size, { signal });
      if (signal?.aborted) throw new TaskCancelledError();
      const plan = located
        ? buildVirtualAudioMp4Plan({ ftyp: located.ftyp, moov: located.moov, fileSize: part.size })
        : { ok: false, reason: 'moov_not_found' };
      this._cacheAudioPlan(planKey, plan);
      if (plan.ok) {
        this.stats.sourceBytes += Number(part.size) || 0;
      }
      return plan;
    })();
    this.audioPlanPromises.set(planKey, buildPromise);
    try {
      return await buildPromise;
    } finally {
      if (this.audioPlanPromises.get(planKey) === buildPromise) {
        this.audioPlanPromises.delete(planKey);
      }
    }
  }

  async handleAudioStream(req, res, tokenId, rawPartIndex) {
    this._requireReady();
    const id = String(tokenId || '');
    const token = this.tokens.get(id);
    const assetKey = token?.assetKey;
    const expired = token && !this.pinnedTokens.has(id) && token.expiresAt <= Date.now();
    if (!token || !assetKey || expired) {
      if (expired) this.tokens.delete(id);
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Stream session not found or expired');
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD, OPTIONS' });
      res.end();
      return;
    }
    this.stats.audioStreamRequests += 1;
    if (this.activeRequests.get(assetKey) > 0) this.activeRequests.set(assetKey, this.activeRequests.get(assetKey) + 1);
    else this.activeRequests.set(assetKey, 1);
    let delegateToDirect = false;
    try {
      const asset = await this._asset(assetKey);
      const partIndex = normalizedPartIndex(asset, rawPartIndex);
      const part = asset.parts[partIndex];
      const size = Number(part.size) || 0;
      if (!size) {
        res.writeHead(416, baseHeaders(0, { 'Content-Range': 'bytes */0' }));
        res.end();
        return;
      }
      const abort = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) abort.abort();
      };
      res.on('close', onClose);
      try {
        let plan = null;
        try {
          plan = await this._getOrBuildAudioPlan(assetKey, partIndex, part, abort.signal);
        } catch (error) {
          if (abort.signal.aborted || CANCELLED_CODES.has(error?.code) || error?.name === 'AbortError') {
            if (!res.headersSent) res.destroy();
            return;
          }
          if (error?.code === 'MEDIA_SIGNED_URL_EXPIRED') {
            if (!res.headersSent) {
              res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
              res.end(error.message || '音频取流鉴权失败。');
            }
            return;
          }
          plan = { ok: false, reason: 'probe_failed' };
        }
        if (abort.signal.aborted || res.destroyed) return;
        if (!plan || !plan.ok) {
          this.stats.audioFallbackCount += 1;
          delegateToDirect = true;
        } else {
          const range = parseRangeHeader(req.headers.range, plan.virtualSize);
          if (range.invalid) {
            res.writeHead(416, baseHeaders(0, { 'Content-Range': `bytes */${plan.virtualSize}` }));
            res.end();
            return;
          }
          const expectedLength = range.end - range.start + 1;
          const responseHeaders = baseHeaders(expectedLength, {
            'Content-Type': 'audio/mp4',
            ...(range.partial ? { 'Content-Range': `bytes ${range.start}-${range.end}/${plan.virtualSize}` } : {}),
          });
          if (req.method === 'HEAD') {
            res.writeHead(range.partial ? 206 : 200, responseHeaders);
            res.end();
            return;
          }
          const fetchRange = (start, end, opts = {}) => this._fetchUpstreamRangeForAudio(
            assetKey,
            partIndex,
            `bytes=${start}-${end}`,
            { signal: opts.signal || abort.signal, maxBytes: 8 * 1024 * 1024 },
          );
          const sourceOrigin = (() => {
            try {
              const url = this.sources.get(assetKey)?.parts?.[partIndex]?.remoteUrl;
              return url ? new URL(url).origin : '';
            } catch {
              return '';
            }
          })();
          const allowMultiRange = !sourceOrigin || !this.brokenMultiRangeOrigins.has(sourceOrigin);
          const fetchMultiRange = allowMultiRange
            ? (ranges, opts = {}) => this._fetchUpstreamRangeForAudio(
              assetKey,
              partIndex,
              `bytes=${ranges.map((r) => `${r.start}-${r.end}`).join(',')}`,
              { signal: opts.signal || abort.signal, maxBytes: 16 * 1024 * 1024 },
            )
            : null;
          const fetcher = createAudioRangeFetcher({
            fetchRange,
            fetchMultiRange,
            plan,
            concurrency: 6,
            prefetchSpans: 16,
            signal: abort.signal,
          });
          res.writeHead(range.partial ? 206 : 200, responseHeaders);
          try {
            for await (const chunk of fetcher.streamRange(range.start, range.end, { signal: abort.signal })) {
              if (abort.signal.aborted || res.destroyed) return;
              if (!(await this._writeBuffer(res, chunk))) return;
            }
            if (allowMultiRange && sourceOrigin && !fetcher.isMultiRangeEnabled()) {
              this.brokenMultiRangeOrigins.add(sourceOrigin);
            }
          } catch (streamError) {
            if (allowMultiRange && sourceOrigin && !fetcher.isMultiRangeEnabled()) {
              this.brokenMultiRangeOrigins.add(sourceOrigin);
            }
            if (!abort.signal.aborted && !res.writableEnded) res.destroy();
            return;
          }
          if (!res.writableEnded) res.end();
        }
      } finally {
        res.off('close', onClose);
      }
    } catch (error) {
      if (!res.headersSent) {
        const status = error?.code === 'MEDIA_SIGNED_URL_EXPIRED' ? 401 : 404;
        res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(error.message || '媒体资源不存在。');
      } else if (!res.writableEnded) {
        res.destroy();
      }
    } finally {
      const active = (this.activeRequests.get(assetKey) || 1) - 1;
      if (active > 0) this.activeRequests.set(assetKey, active);
      else this.activeRequests.delete(assetKey);
    }
    if (delegateToDirect) {
      return this.handleDirectStream(req, res, tokenId, rawPartIndex);
    }
  }

  async fill(assetKey, { priority = 2, signal = null } = {}) {
    this._requireReady();
    const buildAbortError = () => {
      const error = mediaError('媒体缓存已取消。', 'AI_CANCELLED');
      error.name = 'AbortError';
      return error;
    };
    const onAbort = () => {
      this.scheduler?.cancelQueuedAsset?.(assetKey);
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
        throw buildAbortError();
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      signal?.throwIfAborted();
      const asset = await this._asset(assetKey);
      if (!asset.parts.length) throw new Error('媒体资源没有分段。');
      signal?.throwIfAborted();
      await this._ensureSource(assetKey);
      signal?.throwIfAborted();
      const candidates = [];
      for (const part of asset.parts) {
        const geometry = chunkGeometry(part.size, this.chunkSize, 0);
        for (let chunkIndex = 0; chunkIndex < geometry.chunkCount; chunkIndex += 1) {
          const chunk = chunkGeometry(part.size, this.chunkSize, chunkIndex);
          candidates.push({ partIndex: part.index, chunkIndex, bytes: chunk.bytes });
        }
      }
      const missing = [];
      const CHECK_BATCH = 32;
      for (let offset = 0; offset < candidates.length; offset += CHECK_BATCH) {
        signal?.throwIfAborted();
        const slice = candidates.slice(offset, offset + CHECK_BATCH);
        const exists = await Promise.all(
          slice.map((item) => this.store.hasChunk(assetKey, item.partIndex, item.chunkIndex, item.bytes)),
        );
        for (let i = 0; i < slice.length; i += 1) {
          if (!exists[i]) missing.push({ partIndex: slice[i].partIndex, chunkIndex: slice[i].chunkIndex });
        }
      }
      if (missing.length) {
        signal?.throwIfAborted();
        // Probe with one chunk first. For a range-capable origin the remaining
        // chunks can then be fetched concurrently; for a 200-only origin the
        // probe has started the single sequential filler and the rest are just
        // waiters on that response.
        const first = missing.shift();
        await this._ensureChunk(assetKey, first.partIndex, first.chunkIndex, { priority, demand: true, signal, asset });
        signal?.throwIfAborted();
        if (this.rangeUnsupported.has(assetKey) || [...this.sequential.keys()].some((key) => key.startsWith(`${assetKey}:`))) {
          for (const item of missing) {
            signal?.throwIfAborted();
            await this._ensureChunk(assetKey, item.partIndex, item.chunkIndex, { priority, demand: true, signal, asset });
          }
        } else {
          await Promise.all(missing.map((item) => {
            signal?.throwIfAborted();
            return this._ensureChunk(assetKey, item.partIndex, item.chunkIndex, {
              priority,
              demand: true,
              signal,
              asset,
            });
          }));
        }
      }
      signal?.throwIfAborted();
      const rows = await this.repository.listCompletedChunks(assetKey);
      const digest = this._contentDigest(asset, rows);
      await this.repository.setMediaAssetState(assetKey, 'complete', {
        contentDigest: digest,
        updatedAt: new Date().toISOString(),
      });
      return {
        assetKey,
        contentDigest: digest,
        totalBytes: asset.totalBytes || asset.parts.reduce((sum, part) => sum + part.size, 0),
      };
    } catch (error) {
      if (signal?.aborted) {
        this.scheduler?.cancelQueuedAsset?.(assetKey);
        throw buildAbortError();
      }
      throw error;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  _contentDigest(asset, rows) {
    const byKey = new Map((rows || []).map((row) => [`${row.partIndex}:${row.chunkIndex}`, row.sha256]));
    const lines = [];
    for (const part of asset.parts) {
      const count = chunkGeometry(part.size, this.chunkSize, 0).chunkCount;
      for (let index = 0; index < count; index += 1) {
        const digest = byKey.get(`${part.index}:${index}`);
        if (!digest) throw mediaError('媒体缓存尚未完整，不能生成内容摘要。', 'MEDIA_FILL_INCOMPLETE');
        lines.push(`${part.index}:${index}:${digest}`);
      }
    }
    return sha256(lines.join('\n'));
  }

  async _exportParts(assetKey, parts, outputPath, { overwrite = false } = {}) {
    const destination = path.resolve(String(outputPath || ''));
    if (!outputPath) throw new Error('缺少导出路径。');
    if (!overwrite && fs.existsSync(destination)) throw new Error('目标视频文件已经存在。');
    await fsp.mkdir(path.dirname(destination), { recursive: true });
    const partPath = `${destination}.part`;
    await fsp.rm(partPath, { force: true });
    let handle = null;
    let bytes = 0;
    let writePosition = 0;
    try {
      handle = await fsp.open(partPath, 'w', 0o600);
      for (const part of parts) {
        const count = chunkGeometry(part.size, this.chunkSize, 0).chunkCount;
        for (let chunkIndex = 0; chunkIndex < count; chunkIndex += 1) {
          const buffer = await this.store.readChunk(assetKey, part.index, chunkIndex);
          if (!buffer) throw mediaError(`分块文件丢失：${part.index}/${chunkIndex}`, 'MEDIA_CHUNK_MISSING');
          let offset = 0;
          while (offset < buffer.length) {
            const { bytesWritten } = await handle.write(buffer, offset, buffer.length - offset, writePosition);
            if (!bytesWritten) throw mediaError('导出写入没有取得进展。', 'MEDIA_EXPORT_WRITE');
            offset += bytesWritten;
            writePosition += bytesWritten;
          }
          bytes += buffer.length;
        }
      }
      const expected = parts.reduce((sum, part) => sum + Number(part.size || 0), 0);
      if (bytes !== expected) throw mediaError(`导出大小不一致：${bytes}/${expected}`, 'MEDIA_EXPORT_SIZE');
      await handle.sync();
      await handle.close();
      handle = null;
      if (fs.existsSync(destination)) await fsp.rm(destination, { force: true });
      await fsp.rename(partPath, destination);
    } catch (error) {
      if (handle) {
        try { await handle.close(); } catch { /* ignore */ }
      }
      await fsp.rm(partPath, { force: true }).catch(() => {});
      throw error;
    }
    return { path: destination, bytes };
  }

  async exportAsset(assetKey, outputPath, { overwrite = false } = {}) {
    this._requireReady();
    await this.fill(assetKey, { priority: 1 });
    const asset = await this._asset(assetKey);
    if (!overwrite && fs.existsSync(path.resolve(String(outputPath || '')))) throw new Error('目标视频文件已经存在。');
    const result = await this._exportParts(assetKey, asset.parts, outputPath, { overwrite });
    await this.repository.setMediaAssetState(assetKey, 'complete', {
      exportedPath: result.path,
      updatedAt: new Date().toISOString(),
    });
    return result;
  }

  async exportPart(assetKey, partIndex, outputPath, { overwrite = false } = {}) {
    this._requireReady();
    const asset = await this._asset(assetKey);
    const index = normalizedPartIndex(asset, partIndex);
    return this._exportParts(assetKey, [asset.parts[index]], outputPath, { overwrite });
  }

  async removeAsset(assetKey) {
    this._requireReady();
    const asset = await this._asset(assetKey);
    if (asset.pinned) throw new Error('已固定的缓存不能自动删除，请先取消固定。');
    if ((this.activeRequests.get(assetKey) || 0) > 0 || this.scheduler.isActiveAsset(assetKey)
      || [...this.sequential.keys()].some((key) => key.startsWith(`${assetKey}:`))) {
      throw new Error('媒体正在播放或缓存，暂时不能删除。');
    }
    await this.store.removeAsset(assetKey);
    await this.repository.removeMediaAsset(assetKey);
    this.releasedAssets.delete(assetKey);
    this.sources.delete(assetKey);
    this.rangeUnsupported.delete(assetKey);
    this._clearAudioPlans(assetKey);
    return true;
  }

  _effectiveRetention(asset) {
    if (asset?.retention && ['ephemeral', 'pinned', 'exported'].includes(asset.retention)) {
      return asset.retention;
    }
    if (asset?.pinned) return 'pinned';
    if (asset?.exportedPath) return 'exported';
    return 'ephemeral';
  }

  async setRetention(assetKey, retention) {
    this._requireReady();
    const key = String(assetKey || '');
    const level = String(retention || '');
    if (!['ephemeral', 'pinned', 'exported'].includes(level)) {
      throw new Error(`无效的缓存保留策略：${level}`);
    }
    const asset = await this._asset(key);
    const pinned = level === 'pinned';
    if (typeof this.repository.updateMediaAssetRetention === 'function') {
      return this.repository.updateMediaAssetRetention(key, level, {
        pinned,
        updatedAt: new Date().toISOString(),
      });
    }
    return this.repository.setMediaAssetState(key, asset.state || 'ready', {
      pinned,
      retention: level,
      updatedAt: new Date().toISOString(),
    });
  }

  async markExported(assetKey, exportedPath, { releaseChunks = false } = {}) {
    this._requireReady();
    const key = String(assetKey || '');
    if (!exportedPath) throw new Error('缺少导出文件路径。');
    const resolvedPath = path.resolve(String(exportedPath));
    const asset = await this._asset(key);
    const updatedAt = new Date().toISOString();
    const updated = typeof this.repository.updateMediaAssetRetention === 'function'
      ? await this.repository.updateMediaAssetRetention(key, 'exported', {
        pinned: false,
        exportedPath: resolvedPath,
        updatedAt,
      })
      : await this.repository.setMediaAssetState(key, asset.state || 'complete', {
        pinned: false,
        retention: 'exported',
        exportedPath: resolvedPath,
        updatedAt,
      });
    if (releaseChunks) {
      if ((this.activeRequests.get(key) || 0) > 0 || this.scheduler.isActiveAsset(key)
        || [...this.sequential.keys()].some((mapKey) => mapKey.startsWith(`${key}:`))) {
        throw new Error('媒体正在播放或缓存，暂时不能释放分块。');
      }
      await this.store.removeAsset(key);
      this.releasedAssets.add(key);
    }
    return updated;
  }

  async _assetByteMetrics(asset, retention = this._effectiveRetention(asset)) {
    const key = asset.assetKey;
    if (this.releasedAssets.has(key)) {
      return { bytes: 0, chunkCount: 0 };
    }
    if (typeof this.repository.listCompletedChunks === 'function') {
      const rows = await this.repository.listCompletedChunks(key);
      if (!Array.isArray(rows) || rows.length === 0) {
        return { bytes: 0, chunkCount: 0 };
      }
      if (retention === 'exported') {
        try {
          await fsp.access(this.store.assetDir(key));
        } catch (error) {
          if (error && error.code === 'ENOENT') {
            this.releasedAssets.add(key);
            return { bytes: 0, chunkCount: 0 };
          }
          throw error;
        }
      }
      let bytes = 0;
      for (let i = 0; i < rows.length; i += 1) bytes += Number(rows[i].bytes) || 0;
      return { bytes, chunkCount: rows.length };
    }
    return { bytes: await this.store.assetBytes(key), chunkCount: 0 };
  }

  async getStorageSummary() {
    this._requireReady();
    const assets = (await this.repository.listMediaAssets() || [])
      .filter((asset) => asset && asset.state !== 'removed');
    let totalBytes = 0;
    let pinnedCount = 0;
    let exportedCount = 0;
    let ephemeralCount = 0;
    let chunkCount = 0;
    for (const asset of assets) {
      const retention = this._effectiveRetention(asset);
      if (retention === 'pinned') pinnedCount += 1;
      else if (retention === 'exported') exportedCount += 1;
      else ephemeralCount += 1;
      const metrics = await this._assetByteMetrics(asset, retention);
      totalBytes += metrics.bytes;
      chunkCount += metrics.chunkCount;
    }
    return {
      cacheDir: this.cacheRoot,
      totalBytes,
      assetCount: assets.length,
      pinnedCount,
      exportedCount,
      ephemeralCount,
      chunkCount,
    };
  }

  async evict({ maxBytes }) {
    this._requireReady();
    const limit = Math.max(0, Number(maxBytes) || 0);
    const assets = (await this.repository.listMediaAssets())
      .filter((asset) => {
        const retention = this._effectiveRetention(asset);
        return !asset.pinned && !asset.exportedPath && retention === 'ephemeral';
      })
      .sort((a, b) => String(a.updatedAt || '').localeCompare(String(b.updatedAt || '')));
    const removed = [];
    const bytesByKey = new Map();
    let total = 0;
    for (const asset of assets) {
      const { bytes } = await this._assetByteMetrics(asset, 'ephemeral');
      bytesByKey.set(asset.assetKey, bytes);
      total += bytes;
    }
    for (const asset of assets) {
      if (total <= limit) break;
      if ((this.activeRequests.get(asset.assetKey) || 0) > 0 || this.scheduler.isActiveAsset(asset.assetKey)
        || [...this.sequential.keys()].some((key) => key.startsWith(`${asset.assetKey}:`))) continue;
      const bytes = bytesByKey.get(asset.assetKey) || 0;
      try {
        await this.removeAsset(asset.assetKey);
        total -= bytes;
        removed.push({ assetKey: asset.assetKey, bytes });
      } catch {
        // A concurrent playback may have started; keep it and try the next asset.
      }
    }
    return { removed, totalBytes: total };
  }

  pauseConsumer(assetKey, consumerId = 'default') {
    this._requireReady();
    const key = String(assetKey || '');
    const cid = String(consumerId || 'default');
    let consumers = this.pausedConsumers.get(key);
    if (!consumers) {
      consumers = new Set();
      this.pausedConsumers.set(key, consumers);
    }
    consumers.add(cid);
    const result = this.pauseAsset(key);
    return { paused: true, consumerCount: consumers.size, ...result };
  }

  resumeConsumer(assetKey, consumerId = 'default') {
    this._requireReady();
    const key = String(assetKey || '');
    const cid = String(consumerId || 'default');
    const consumers = this.pausedConsumers.get(key);
    if (!consumers) return { paused: false, consumerCount: 0 };
    consumers.delete(cid);
    const remaining = consumers.size;
    if (remaining === 0) this.pausedConsumers.delete(key);
    return { paused: remaining > 0, consumerCount: remaining };
  }

  pauseAsset(assetKey) {
    this._requireReady();
    const key = String(assetKey || '');
    const queued = this.scheduler.cancelQueuedAsset(key);
    let fillers = 0;
    for (const [mapKey, filler] of [...this.sequential.entries()]) {
      if (!mapKey.startsWith(`${key}:`)) continue;
      filler.controller.abort();
      this._rejectChunkWaiters(key, Number(mapKey.slice(key.length + 1)), new TaskCancelledError('缓存任务已暂停。'));
      this.sequential.delete(mapKey);
      fillers += 1;
    }
    return { queued, fillers };
  }

  async idle() {
    this._requireReady();
    for (let guard = 0; guard < 100; guard += 1) {
      await this.scheduler.idle();
      const fillers = [...this.sequential.values()].map((filler) => filler.promise);
      if (!fillers.length) return;
      await Promise.allSettled(fillers);
    }
  }

  dispose() {
    this.disposed = true;
    if (this.scheduler) this.scheduler.dispose();
    for (const [key, set] of this.chunkWaiters) {
      for (const entry of [...set]) {
        entry.cleanup();
        entry.reject(new TaskCancelledError('媒体服务已关闭。'));
      }
      this.chunkWaiters.delete(key);
    }
    for (const filler of this.sequential.values()) filler.controller.abort();
    this.sequential.clear();
    this.tokens.clear();
    this.pinnedTokens.clear();
    this.pausedConsumers.clear();
    this._assetLoads.clear();
    this.releasedAssets.clear();
    this.sources.clear();
    this.resolvedPlans.clear();
    this.viewSessions.clear();
    this.audioPlans.clear();
    this.audioPlanPromises.clear();
    this.directHeadCache.clear();
    this.directHeadCacheBytes = 0;
  }
}

module.exports = {
  UnifiedMediaCacheService,
  buildAssetKey,
  assetPartsFromResolved,
  chunkGeometry,
};
