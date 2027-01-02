'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');

function finiteNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function normalizedMs(value) {
  return Math.max(0, Math.round(finiteNumber(value, 0)));
}

function mediaPartDurationMs(part = {}) {
  const declared = part.durationMs != null
    ? finiteNumber(part.durationMs, 0)
    : finiteNumber(part.duration, 0) * 1000;
  const available = part.availableDurationMs ?? part.playableDurationMs;
  if (available != null && Number.isFinite(Number(available))) {
    const availableMs = Math.max(0, Number(available));
    return Math.round(declared > 0 ? Math.min(declared, availableMs) : availableMs);
  }
  return Math.round(Math.max(0, declared));
}

function resolveMediaTimestamp(parts, positionMs, { endPaddingMs = 1 } = {}) {
  if (!Array.isArray(parts) || !parts.length) throw new Error('媒体时间映射缺少分段。');
  const durations = parts.map((part) => mediaPartDurationMs(part));
  const totalDurationMs = durations.reduce((sum, duration) => sum + duration, 0);
  const numericPosition = Number(positionMs);
  const unclampedPositionMs = Number.isFinite(numericPosition)
    ? Math.round(numericPosition)
    : (numericPosition === Infinity ? totalDurationMs : 0);
  const requestedPositionMs = Math.min(Math.max(0, unclampedPositionMs), totalDurationMs);
  const padding = Math.max(0, Math.round(finiteNumber(endPaddingMs, 1)));
  let partOffsetMs = 0;
  let lastPlayableIndex = 0;
  for (let index = 0; index < durations.length; index += 1) {
    if (durations[index] > 0) lastPlayableIndex = index;
  }
  for (let partIndex = 0; partIndex < parts.length; partIndex += 1) {
    const partDurationMs = durations[partIndex];
    const partEndMs = partOffsetMs + partDurationMs;
    const isLast = partIndex === lastPlayableIndex;
    if (partDurationMs > 0 && (requestedPositionMs < partEndMs || isLast)) {
      const availableEndMs = Math.max(0, partDurationMs - Math.min(padding, partDurationMs));
      const partPositionMs = Math.min(
        availableEndMs,
        Math.max(0, requestedPositionMs - partOffsetMs),
      );
      const resolvedPositionMs = partOffsetMs + partPositionMs;
      return {
        part: parts[partIndex],
        partIndex,
        partOffsetMs,
        partDurationMs,
        partPositionMs,
        positionMs: resolvedPositionMs,
        requestedPositionMs,
        totalDurationMs,
        clamped: resolvedPositionMs !== unclampedPositionMs,
      };
    }
    partOffsetMs = partEndMs;
  }
  const partIndex = Math.min(lastPlayableIndex, parts.length - 1);
  partOffsetMs = durations.slice(0, partIndex).reduce((sum, duration) => sum + duration, 0);
  return {
    part: parts[partIndex],
    partIndex,
    partOffsetMs,
    partDurationMs: durations[partIndex],
    partPositionMs: 0,
    positionMs: partOffsetMs,
    requestedPositionMs,
    totalDurationMs,
    clamped: partOffsetMs !== unclampedPositionMs,
  };
}

function isLoopbackHttp(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(url.hostname);
  } catch {
    return false;
  }
}

function safeComponent(value, fallback) {
  const original = String(value || fallback);
  const safe = original.replace(/[^0-9a-zA-Z_-]/g, '_').slice(0, 64) || fallback;
  const digest = crypto.createHash('sha256').update(original).digest('hex').slice(0, 10);
  return `${safe}-${digest}`;
}

function cancellationError(message) {
  const error = new Error(message);
  error.code = 'TASK_CANCELLED';
  return error;
}

function ffmpegCancelledError(message = '时间点预览已取消。') {
  const error = new Error(message);
  error.code = 'AI_CANCELLED';
  error.name = 'AbortError';
  return error;
}

class SerialQueue {
  constructor() {
    this.tail = Promise.resolve();
  }

  run(task, { signal = null, cancelMessage = '操作已取消。' } = {}) {
    const execution = this.tail.then(async () => {
      if (signal?.aborted) throw cancellationError(cancelMessage);
      return task();
    });
    this.tail = execution.then(() => undefined, () => undefined);
    if (!signal) return execution;
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        callback(value);
      };
      const onAbort = () => finish(reject, cancellationError(cancelMessage));
      signal.addEventListener('abort', onAbort, { once: true });
      execution.then(
        (value) => finish(resolve, value),
        (error) => finish(reject, error),
      );
      if (signal.aborted) onAbort();
    });
  }

  idle() {
    return this.tail;
  }
}

class TimelineFrameService {
  constructor({
    dataDir,
    ffmpegPath,
    spawnImpl = spawn,
    timeoutMs = 20000,
    width = 256,
    jpegQuality = 3,
    maxDiskEntriesPerTrack = 64,
    maxMemoryEntries = 96,
    cachePrecisionMs = 1000,
    seekPrerollMs = 2000,
    endPaddingMs = 1,
    killGraceMs = 2000,
    queue = new SerialQueue(),
  }) {
    if (!dataDir) throw new Error('时间点预览服务缺少数据目录。');
    if (!ffmpegPath) throw new Error('时间点预览服务缺少 FFmpeg 路径。');
    this.root = path.join(path.resolve(dataDir), 'timeline-previews');
    this.ffmpegPath = ffmpegPath;
    this.spawnImpl = spawnImpl;
    this.timeoutMs = Math.max(1000, finiteNumber(timeoutMs, 20000));
    this.width = Math.max(2, Math.min(320, Math.round(finiteNumber(width, 256))));
    this.jpegQuality = Math.max(2, Math.min(31, Math.round(finiteNumber(jpegQuality, 3))));
    this.maxDiskEntriesPerTrack = Math.max(1, Math.min(64, Math.floor(finiteNumber(maxDiskEntriesPerTrack, 64))));
    this.maxMemoryEntries = Math.max(0, Math.min(96, Math.floor(finiteNumber(maxMemoryEntries, 96))));
    this.cachePrecisionMs = Math.max(0, Math.round(finiteNumber(cachePrecisionMs, 1000)));
    this.seekPrerollMs = Math.max(0, Math.round(finiteNumber(seekPrerollMs, 2000)));
    this.endPaddingMs = Math.max(0, Math.round(finiteNumber(endPaddingMs, 1)));
    this.killGraceMs = Math.max(10, Math.round(finiteNumber(killGraceMs, 2000)));
    this.queue = queue;
    this.memory = new Map();
    this.inflight = new Map();
    this.requests = new Map();
    this.latest = new Map();
    this.diskCounts = new Map();
    this.maxLatestEntries = 64;
    this.disposed = false;
    this.initPromise = null;
    this.lastDiskTouchMs = 0;
  }

  async init() {
    if (!this.initPromise) {
      this.initPromise = fsp.mkdir(this.root, { recursive: true }).catch((error) => {
        this.initPromise = null;
        throw error;
      });
    }
    await this.initPromise;
  }

  validateInput(input, { checkExists = true } = {}) {
    const value = String(input || '');
    if (/^https?:\/\//i.test(value)) {
      if (!isLoopbackHttp(value)) throw new Error('时间点预览只允许读取本机媒体地址。');
      return value;
    }
    if (value.startsWith('file://')) throw new Error('时间点预览输入不接受文件 URL。');
    const resolved = path.resolve(value);
    if (checkExists && !fs.existsSync(resolved)) throw new Error('当前时间点没有可供预览的本地媒体。');
    return resolved;
  }

  buildArgs({ input, partPositionMs, outputPath }) {
    const targetMs = normalizedMs(partPositionMs);
    const inputSeekMs = Math.max(0, targetMs - this.seekPrerollMs);
    const outputSeekMs = Math.max(0, targetMs - inputSeekMs);
    const loopback = isLoopbackHttp(input);
    return [
      '-hide_banner',
      '-threads', '1',
      '-filter_threads', '1',
      '-loglevel', 'error',
      '-nostdin',
      '-y',
      ...(loopback ? [
        '-seekable', '1',
        '-multiple_requests', '1',
        '-rw_timeout', String(Math.round(this.timeoutMs * 1000)),
      ] : []),
      '-ss', (inputSeekMs / 1000).toFixed(3),
      '-accurate_seek',
      '-i', input,
      '-ss', (outputSeekMs / 1000).toFixed(3),
      '-map', '0:v:0',
      '-an',
      '-sn',
      '-dn',
      '-frames:v', '1',
      '-vf', `scale=${this.width}:-2`,
      '-c:v', 'mjpeg',
      '-threads', '1',
      '-q:v', String(this.jpegQuality),
      '-f', 'image2',
      '-update', '1',
      outputPath,
    ];
  }

  async getPreview(options = {}) {
    const request = this._request(options);
    const scope = request.requestScope;
    const previous = this.requests.get(scope);
    const sameFrame = previous?.cacheKey === request.cacheKey && !previous.controller.signal.aborted;
    const controller = sameFrame ? previous.controller : new AbortController();
    if (previous && !sameFrame) previous.controller.abort();
    const active = {
      cacheKey: request.cacheKey,
      sequence: (previous?.sequence || 0) + 1,
      controller,
    };
    this.requests.set(scope, active);
    return this._awaitRequest(request, scope, active);
  }

  getFrame(options = {}) {
    return this.getPreview(options);
  }

  getLatest({ lectureId = '', trackId = 'default', view = null, requestScope = null } = {}) {
    return this.latest.get(this._scope({ lectureId, trackId, view, requestScope })) || null;
  }

  getStats() {
    return {
      memoryEntries: this.memory.size,
      inflightEntries: this.inflight.size,
      trackedRequests: this.requests.size,
    };
  }

  async dispose() {
    this.disposed = true;
    for (const request of this.requests.values()) request.controller.abort();
    this.requests.clear();
    this.latest.clear();
    this.memory.clear();
    this.diskCounts.clear();
    await this.queue.idle().catch(() => {});
  }

  async _awaitRequest(request, scope, active) {
    try {
      const frame = await this._frame(request, active.controller.signal);
      if (!this._isCurrent(scope, active)) return this._stale(request, active.sequence);
      const result = {
        ...request.metadata,
        ...frame,
        requestId: request.requestId ?? active.sequence,
        sequence: active.sequence,
        stale: false,
      };
      this.latest.delete(scope);
      this.latest.set(scope, result);
      while (this.latest.size > this.maxLatestEntries) {
        this.latest.delete(this.latest.keys().next().value);
      }
      return result;
    } catch (error) {
      if (!this._isCurrent(scope, active) || active.controller.signal.aborted) {
        return this._stale(request, active.sequence);
      }
      throw error;
    }
  }

  _isCurrent(scope, active) {
    return !this.disposed && this.requests.get(scope) === active && !active.controller.signal.aborted;
  }

  _stale(request, sequence) {
    return {
      ...request.metadata,
      requestId: request.requestId ?? sequence,
      sequence,
      dataUrl: null,
      filePath: null,
      size: 0,
      format: 'jpeg',
      cached: 'stale',
      stale: true,
    };
  }

  _scope({ lectureId, trackId, view = null, requestScope = null }) {
    return String(requestScope || `${String(lectureId || '')}\u0000${String(trackId || 'default')}\u0000${view == null ? '' : String(view)}`);
  }

  _request(options) {
    if (this.disposed) throw new Error('时间点预览服务已关闭。');
    const lectureId = String(options.lectureId || options.newId || '');
    if (!lectureId) throw new Error('时间点预览缺少录播 NewID。');
    const rawPositionMs = Number(options.positionMs) === Infinity ? Number.MAX_SAFE_INTEGER : normalizedMs(options.positionMs);
    const bucketPositionMs = this.cachePrecisionMs > 0
      ? Math.round(rawPositionMs / this.cachePrecisionMs) * this.cachePrecisionMs
      : rawPositionMs;
    let mapped;
    let selectedPart = null;
    if (Array.isArray(options.parts) && options.parts.length) {
      mapped = resolveMediaTimestamp(options.parts, bucketPositionMs, { endPaddingMs: this.endPaddingMs });
      selectedPart = mapped.part;
    } else {
      const partIndex = Math.max(0, Math.floor(finiteNumber(options.partIndex, 0)));
      const partDurationMs = normalizedMs(options.partDurationMs ?? options.durationMs);
      const availableEndMs = Math.max(0, partDurationMs - Math.min(this.endPaddingMs, partDurationMs));
      const requestedPartPositionMs = normalizedMs(options.partPositionMs ?? bucketPositionMs);
      const partPositionMs = partDurationMs > 0
        ? Math.min(requestedPartPositionMs, availableEndMs)
        : requestedPartPositionMs;
      mapped = {
        partIndex,
        partDurationMs,
        partPositionMs,
        partOffsetMs: normalizedMs(options.partOffsetMs),
        positionMs: normalizedMs(options.globalPositionMs ?? bucketPositionMs),
        requestedPositionMs: bucketPositionMs,
        totalDurationMs: partDurationMs,
      };
    }
    const mediaInput = this.validateInput(
      options.input || selectedPart?.url || selectedPart?.filePath || selectedPart?.path,
      { checkExists: false },
    );
    const trackId = String(options.trackId || options.assetKey || selectedPart?.trackId || selectedPart?.trackName || 'default');
    const assetKey = String(options.assetKey || trackId || 'default');
    const view = options.view == null ? null : String(options.view);
    const sourceIdentity = String(options.sourceKey || options.assetKey || selectedPart?.sourceKey || selectedPart?.src || selectedPart?.remoteUrl || mediaInput);
    const hash = crypto.createHash('sha256').update(JSON.stringify({
      version: 1,
      lectureId,
      trackId,
      assetKey,
      view,
      sourceIdentity,
      partIndex: mapped.partIndex,
      partPositionMs: mapped.partPositionMs,
      width: this.width,
      jpegQuality: this.jpegQuality,
      seekPrerollMs: this.seekPrerollMs,
      endPaddingMs: this.endPaddingMs,
    })).digest('hex');
    const directory = path.join(this.root, safeComponent(lectureId, 'lecture'), safeComponent(trackId, 'track'));
    const filePath = path.join(directory, `frame-${hash}.jpg`);
    return {
      cacheKey: hash,
      directory,
      filePath,
      mediaInput,
      partPositionMs: mapped.partPositionMs,
      requestId: options.requestId,
      requestScope: this._scope({
        lectureId,
        trackId,
        view,
        requestScope: options.requestScope || (options.background ? 'background' : null),
      }),
      metadata: {
        lectureId,
        trackId,
        assetKey,
        view,
        sourceKey: sourceIdentity,
        positionMs: mapped.positionMs,
        requestedPositionMs: rawPositionMs,
        partIndex: mapped.partIndex,
        partOffsetMs: mapped.partOffsetMs,
        partDurationMs: mapped.partDurationMs,
        partPositionMs: mapped.partPositionMs,
        totalDurationMs: mapped.totalDurationMs,
        thumbnailWidth: this.width,
      },
    };
  }

  async _frame(request, signal) {
    if (signal.aborted) throw cancellationError('时间点预览已取消。');
    const memory = this._memoryHit(request.cacheKey);
    if (memory) return memory;
    const inflightKey = request.cacheKey;
    const existing = this.inflight.get(inflightKey);
    if (existing && !existing.signal.aborted) return existing.promise;
    const record = { signal, promise: null };
    record.promise = this._loadOrExtract(request, signal).finally(() => {
      if (this.inflight.get(inflightKey) === record) this.inflight.delete(inflightKey);
    });
    this.inflight.set(inflightKey, record);
    return record.promise;
  }

  _memoryHit(cacheKey) {
    const cached = this.memory.get(cacheKey);
    if (!cached) return null;
    this.memory.delete(cacheKey);
    this.memory.set(cacheKey, cached);
    return { ...cached, cached: 'memory' };
  }

  _storeMemory(cacheKey, data) {
    if (this.maxMemoryEntries <= 0) return;
    this.memory.delete(cacheKey);
    this.memory.set(cacheKey, {
      dataUrl: data.dataUrl,
      size: data.size,
      filePath: null,
      format: 'jpeg',
    });
    while (this.memory.size > this.maxMemoryEntries) {
      this.memory.delete(this.memory.keys().next().value);
    }
  }

  async _loadOrExtract(request, signal) {
    if (!isLoopbackHttp(request.mediaInput)) {
      try {
        await fsp.access(request.mediaInput);
      } catch {
        throw new Error('当前时间点没有可供预览的本地媒体。');
      }
    }
    await this.init();
    if (signal.aborted) throw cancellationError('时间点预览已取消。');
    try {
      const data = await fsp.readFile(request.filePath);
      if (!data.length) throw new Error('empty preview');
      await this._touchDisk(request.filePath);
      const dataUrl = `data:image/jpeg;base64,${data.toString('base64')}`;
      this._storeMemory(request.cacheKey, { dataUrl, size: data.length });
      return {
        dataUrl,
        filePath: request.filePath,
        size: data.length,
        format: 'jpeg',
        cached: 'disk',
      };
    } catch (error) {
      if (error.code !== 'ENOENT' && error.message !== 'empty preview') throw error;
    }
    return this.queue.run(() => this._extract(request, signal), {
      signal,
      cancelMessage: '时间点预览已取消。',
    });
  }

  async _extract(request, signal) {
    await fsp.mkdir(request.directory, { recursive: true });
    if (signal.aborted) throw cancellationError('时间点预览已取消。');
    const temporaryPath = request.filePath.replace(/\.jpg$/, `.${process.pid}.${crypto.randomBytes(5).toString('hex')}.tmp.jpg`);
    try {
      await this._runFfmpeg(request, temporaryPath, signal);
      if (signal.aborted) throw cancellationError('时间点预览已取消。');
      const data = await fsp.readFile(temporaryPath);
      if (!data.length) throw new Error('FFmpeg 没有生成有效的时间点预览。');
      const existed = await fsp.access(request.filePath).then(() => true, () => false);
      await fsp.rename(temporaryPath, request.filePath);
      await this._touchDisk(request.filePath);
      const knownCount = this.diskCounts.get(request.directory);
      if (knownCount === undefined) {
        await this._pruneDisk(request.directory);
      } else {
        const nextCount = existed ? knownCount : knownCount + 1;
        this.diskCounts.set(request.directory, nextCount);
        if (nextCount > this.maxDiskEntriesPerTrack) {
          await this._pruneDisk(request.directory);
        }
      }
      const dataUrl = `data:image/jpeg;base64,${data.toString('base64')}`;
      this._storeMemory(request.cacheKey, { dataUrl, size: data.length });
      return {
        dataUrl,
        filePath: request.filePath,
        size: data.length,
        format: 'jpeg',
        cached: 'none',
      };
    } finally {
      await fsp.rm(temporaryPath, { force: true }).catch(() => {});
    }
  }

  async _touchDisk(filePath) {
    this.lastDiskTouchMs = Math.max(Date.now(), this.lastDiskTouchMs + 1);
    const touched = new Date(this.lastDiskTouchMs);
    await fsp.utimes(filePath, touched, touched).catch(() => {});
  }

  async _pruneDisk(directory) {
    let entries;
    try {
      entries = await fsp.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') {
        this.diskCounts.set(directory, 0);
        return;
      }
      throw error;
    }
    const matching = entries.filter((entry) => entry.isFile() && /^frame-[a-f0-9]{64}\.jpg$/.test(entry.name));
    if (matching.length <= this.maxDiskEntriesPerTrack) {
      this.diskCounts.set(directory, matching.length);
      return;
    }
    const frames = [];
    for (const entry of matching) {
      const filePath = path.join(directory, entry.name);
      try {
        const stat = await fsp.stat(filePath);
        frames.push({ filePath, name: entry.name, lastUsedMs: stat.mtimeMs });
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    frames.sort((a, b) => a.lastUsedMs - b.lastUsedMs || a.name.localeCompare(b.name));
    const excess = frames.length - this.maxDiskEntriesPerTrack;
    let remaining = frames.length;
    for (let index = 0; index < excess; index += 1) {
      await fsp.rm(frames[index].filePath, { force: true }).catch(() => {});
      remaining -= 1;
    }
    this.diskCounts.set(directory, Math.max(0, remaining));
  }

  _runFfmpeg(request, outputPath, signal) {
    const args = this.buildArgs({ input: request.mediaInput, partPositionMs: request.partPositionMs, outputPath });
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(ffmpegCancelledError('时间点预览已取消。'));
        return;
      }
      let child;
      try {
        child = this.spawnImpl(this.ffmpegPath, args, {
          windowsHide: true,
          stdio: ['ignore', 'ignore', 'pipe'],
        });
      } catch (error) {
        reject(new Error(`无法启动 FFmpeg 时间点预览：${error.message}`));
        return;
      }
      let stderr = '';
      let settled = false;
      let exited = false;
      let stopError = null;
      let killTimer = null;
      let forceSettleTimer = null;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(killTimer);
        clearTimeout(forceSettleTimer);
        signal.removeEventListener('abort', onAbort);
        if (error) reject(error);
        else resolve();
      };
      const handleChildExit = () => {
        exited = true;
        if (stopError && !settled) finish(stopError);
      };
      child.once('exit', handleChildExit);
      const stop = (error) => {
        if (settled || stopError) return;
        stopError = error;
        clearTimeout(timer);
        if (exited) {
          finish(stopError);
          return;
        }
        try { child.kill('SIGTERM'); } catch { /* ignore */ }
        killTimer = setTimeout(() => {
          if (settled) return;
          try { child.kill('SIGKILL'); } catch { /* ignore */ }
          forceSettleTimer = setTimeout(() => finish(stopError), 250);
          if (typeof forceSettleTimer.unref === 'function') forceSettleTimer.unref();
        }, this.killGraceMs);
        if (typeof killTimer.unref === 'function') killTimer.unref();
      };
      const onAbort = () => stop(ffmpegCancelledError('时间点预览已取消。'));
      const timer = setTimeout(() => stop(new Error('时间点预览超时，请稍后重试。')), this.timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
      signal.addEventListener('abort', onAbort, { once: true });
      child.stderr?.on('data', (chunk) => {
        stderr = `${stderr}${chunk.toString('utf8')}`.slice(-4000);
      });
      child.once('error', (error) => finish(stopError || new Error(`无法启动 FFmpeg 时间点预览：${error.message}`)));
      child.once('close', (code) => {
        exited = true;
        if (settled) return;
        if (stopError) {
          finish(stopError);
          return;
        }
        if (code !== 0) {
          const detail = stderr.trim().split(/\r?\n/).pop() || `退出码 ${code}`;
          finish(new Error(`FFmpeg 时间点预览失败：${detail}`));
          return;
        }
        try {
          const stat = fs.statSync(outputPath);
          if (!stat.isFile() || stat.size <= 0) throw new Error('empty preview');
          finish();
        } catch {
          finish(new Error('FFmpeg 没有生成有效的时间点预览文件。'));
        }
      });
      if (signal.aborted) onAbort();
    });
  }
}

function createSerialQueue() {
  return new SerialQueue();
}

module.exports = {
  TimelineFrameService,
  SerialQueue,
  createSerialQueue,
  resolveMediaTimestamp,
};
