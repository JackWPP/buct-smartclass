'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { resolveBinary } = require('./download-manager');
const { fingerprint, writeAtomic } = require('./pi-agent-runtime');
const { readOnlineTimeline } = require('./online-study-input');

const runFile = promisify(execFile);
const imageTypes = { '.png': 'image/png', '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
const prefixes = { ppt: 'P', blackboard: 'B', student_screenshot: 'S', transcript: 'T', note: 'N' };
const DEFAULT_ONLINE_MAX_FRAMES = 16;
const DEFAULT_CONCURRENCY = 4;

function evidenceId(index, source, ordinal) {
  return 'L' + index + ':' + prefixes[source] + String(ordinal).padStart(source === 'transcript' ? 3 : 2, '0');
}

function timestamp(item) {
  return Math.max(0, Number(item.positionMs ?? item.startMs ?? (item.time ?? item.start ?? 0) * 1000) || 0);
}

function isLoopbackHttp(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'http:' && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}

function sanitizeErrorDiagnostic(error, context = {}) {
  const rawMessage = String(error?.message || error || '未知错误')
    .replace(/([?&](?:token|key|sig|signature|auth|ticket|password|secret|access_token)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 300);
  const code = String(error?.code || error?.name || 'FRAME_SAMPLE_ERROR');
  return {
    ...context,
    code,
    message: rawMessage || '未知错误',
  };
}

async function localFile(file) {
  if (!file || typeof file !== 'string' || /^(?:[a-z]+:\/\/|[\\/]{2})/i.test(file)) return false;
  const stat = await fs.lstat(file).catch(() => null);
  return stat?.isFile() && stat;
}

async function readManifest(dir) {
  if (!dir) return [];
  try {
    const manifest = JSON.parse(await fs.readFile(path.join(dir, 'frames.json'), 'utf8'));
    const root = await fs.realpath(dir);
    const frames = [];
    for (const frame of manifest.frames || []) {
      if (typeof frame?.path !== 'string') continue;
      const candidate = path.resolve(dir, frame.path);
      const relative = path.relative(dir, candidate);
      if (relative.startsWith('..') || path.isAbsolute(relative)) continue;
      const file = await fs.realpath(candidate).catch(() => null);
      if (!file) continue;
      const actual = path.relative(root, file);
      if (!actual.startsWith('..') && !path.isAbsolute(actual)) frames.push({ ...frame, path: file });
    }
    return frames;
  } catch {
    return [];
  }
}

function buildSampleTimestamps(durationSec, maxFrames) {
  const dur = Number(durationSec) || 0;
  const cap = Math.max(0, Math.floor(Number(maxFrames) || 0));
  if (!(dur > 0) || !cap) return [];
  if (cap === 1) return [Number(Math.max(0, Math.min(dur * 0.5, dur - 0.5)).toFixed(3))];
  const startPad = dur > 60 ? Math.min(20, dur * 0.03) : Math.min(0.5, dur * 0.05);
  const endPad = dur > 60 ? Math.min(25, dur * 0.04) : Math.min(0.5, dur * 0.1);
  const start = Math.max(0, Math.min(startPad, dur * 0.25));
  const end = Math.max(start, dur - endPad);
  const count = Math.max(1, Math.min(cap, dur >= 10 ? cap : Math.max(1, Math.floor(dur))));
  if (count === 1) return [Number(((start + end) / 2).toFixed(3))];
  const times = [];
  for (let i = 0; i < count; i += 1) {
    const t = Number((start + ((end - start) * i) / (count - 1)).toFixed(3));
    if (!times.length || t > times[times.length - 1]) times.push(t);
  }
  return times;
}

function mapTimestampToPart(parts, timeSec) {
  let offsetSec = 0;
  let lastValid = parts[parts.length - 1];
  let lastOffset = 0;
  for (const part of parts) {
    const dur = Math.max(0, Number(part.duration) || 0);
    if (dur > 0) {
      lastValid = part;
      lastOffset = offsetSec;
      if (timeSec < offsetSec + dur) {
        const localSec = Math.max(0, Math.min(Math.max(0, dur - 0.25), timeSec - offsetSec));
        return { url: part.url, localSec, globalSec: timeSec };
      }
    }
    offsetSec += dur;
  }
  const lastDur = Math.max(0, Number(lastValid.duration) || 0);
  const localSec = lastDur > 0
    ? Math.max(0, Math.min(Math.max(0, lastDur - 0.25), timeSec - lastOffset))
    : Math.max(0, timeSec - lastOffset);
  return { url: lastValid.url, localSec, globalSec: timeSec };
}

function compareThumb16(a, b, diffPixelThreshold = 14) {
  if (!a || !b || a.length !== b.length || (a.length !== 256 && a.length !== 768)) return null;
  const channels = a.length === 768 ? 3 : 1;
  let sumDiff = 0;
  let changedCells = 0;
  for (let i = 0; i < a.length; i += channels) {
    let maxCh = 0;
    for (let c = 0; c < channels; c += 1) {
      const d = Math.abs(a[i + c] - b[i + c]);
      sumDiff += d;
      if (d > maxCh) maxCh = d;
    }
    if (maxCh > diffPixelThreshold) changedCells += 1;
  }
  return { mad: sumDiff / a.length, changedCells };
}

async function runPool(items, concurrency, worker, signal) {
  const limit = Math.max(1, Math.min(items.length || 1, Math.floor(concurrency) || 1));
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: limit }, async () => {
    while (cursor < items.length) {
      signal?.throwIfAborted();
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

async function extractThumb16(filePath, { ffmpegPath, signal }) {
  try {
    const { stdout } = await runFile(ffmpegPath, [
      '-nostdin', '-hide_banner', '-nostats', '-loglevel', 'error',
      '-protocol_whitelist', 'file',
      '-i', path.resolve(filePath),
      '-vf', 'scale=16:16,format=rgb24',
      '-frames:v', '1',
      '-f', 'rawvideo',
      'pipe:1',
    ], {
      signal,
      windowsHide: true,
      timeout: 15000,
      maxBuffer: 64 * 1024,
      encoding: 'buffer',
    });
    return Buffer.isBuffer(stdout) && stdout.length === 768 ? stdout : null;
  } catch (error) {
    signal?.throwIfAborted();
    if (error.name === 'AbortError') throw error;
    return null;
  }
}

async function filterNearDuplicateFrames(frames, {
  ffmpegPath,
  signal,
  madThreshold = 3.5,
  diffPixelThreshold = 14,
  maxChangedCells = 6,
  deleteDiscarded = false,
  concurrency = DEFAULT_CONCURRENCY,
} = {}) {
  if (!Array.isArray(frames) || frames.length <= 1 || !ffmpegPath) {
    return { kept: Array.isArray(frames) ? [...frames] : [], dropped: [] };
  }
  const thumbs = await runPool(
    frames,
    concurrency,
    (frame) => extractThumb16(frame.path, { ffmpegPath, signal }),
    signal,
  );
  const kept = [];
  const keptThumbs = [];
  const dropped = [];
  for (let i = 0; i < frames.length; i += 1) {
    const frame = frames[i];
    const thumb = thumbs[i];
    let duplicate = false;
    if (thumb) {
      for (const prev of keptThumbs) {
        if (!prev) continue;
        const cmp = compareThumb16(thumb, prev, diffPixelThreshold);
        if (cmp && cmp.mad < madThreshold && cmp.changedCells <= maxChangedCells) {
          duplicate = true;
          break;
        }
      }
    }
    if (duplicate) {
      dropped.push(frame);
      if (deleteDiscarded && frame?.path) {
        await fs.unlink(frame.path).catch(() => {});
      }
    } else {
      kept.push(frame);
      keptThumbs.push(thumb);
    }
  }
  return { kept, dropped };
}

async function resolveOnlineTimeline(input, fallbackDuration) {
  if (input && typeof input === 'object' && Array.isArray(input.parts) && input.parts.length) {
    const parts = [];
    for (const part of input.parts) {
      const url = part?.directUrl || part?.url;
      if (!isLoopbackHttp(url)) return null;
      const dur = Number(part.duration ?? part.declaredDuration) || 0;
      parts.push({ url, duration: dur });
    }
    const sumDur = parts.reduce((sum, p) => sum + p.duration, 0);
    const ownDuration = sumDur > 0 ? sumDur : (Number(input.duration) || 0);
    const totalDuration = ownDuration > 0 ? ownDuration : Math.max(0, Number(fallbackDuration) || 0);
    if (parts.length === 1 && !(parts[0].duration > 0)) parts[0].duration = totalDuration;
    return {
      parts,
      totalDuration,
      cacheKey: String(input.inputFingerprint || input.cacheKey || ''),
    };
  }
  const file = typeof input === 'string' ? input : (input?.filePath || input?.path || '');
  if (typeof file !== 'string' || !file) return null;
  if (isLoopbackHttp(file)) {
    const totalDuration = Math.max(0, Number(input?.duration) || Number(fallbackDuration) || 0);
    return {
      parts: [{ url: file, duration: totalDuration }],
      totalDuration,
      cacheKey: String((typeof input === 'object' && (input?.inputFingerprint || input?.cacheKey)) || ''),
    };
  }
  if (/\.ffconcat$/i.test(file) && await localFile(file)) {
    try {
      const parsed = readOnlineTimeline(file);
      const parts = parsed.map((p) => ({ url: p.url, duration: Number(p.declaredDuration) || 0 }));
      const sumDur = parts.reduce((sum, p) => sum + p.duration, 0);
      const ownDuration = sumDur > 0 ? sumDur : (Number(input?.duration) || 0);
      const totalDuration = ownDuration > 0 ? ownDuration : Math.max(0, Number(fallbackDuration) || 0);
      return {
        parts,
        totalDuration,
        cacheKey: String((typeof input === 'object' && (input?.inputFingerprint || input?.cacheKey)) || path.resolve(file)),
      };
    } catch {
      return null;
    }
  }
  return null;
}

async function sampleOnlineFrames(online, track, {
  cacheDir,
  ffmpegPath,
  signal,
  maxFrames,
  onlineMaxFrames = DEFAULT_ONLINE_MAX_FRAMES,
  concurrency = DEFAULT_CONCURRENCY,
  madThreshold,
  diffPixelThreshold,
  maxChangedCells,
  lectureId,
  onSampled,
  onWarning,
  warnings,
}) {
  const effectiveMax = Math.max(1, Math.min(Number(maxFrames) || onlineMaxFrames, Number(onlineMaxFrames) || DEFAULT_ONLINE_MAX_FRAMES));
  const totalDuration = online.totalDuration || 2700;
  const cacheIdentity = online.cacheKey || (lectureId ? `lecture:${lectureId}` : online.parts.map((p) => p.url).join('|'));
  const key = fingerprint(['online-range-v1', cacheIdentity, track, effectiveMax, Math.round(totalDuration)]);
  const revision = fingerprint(['online-range-v1', cacheIdentity, track, effectiveMax, Math.round(totalDuration)]);
  const dir = path.join(cacheDir, key);
  const cached = await readManifest(dir);
  if (cached.length && cached.every((frame) => frame.revision === revision)) {
    onSampled?.({
      lectureId, track, mode: 'cache', sampledCount: cached.length, keptCount: cached.length, droppedDuplicates: 0, elapsedMs: 0,
    });
    return cached;
  }
  if (!ffmpegPath) return cached;
  const timestamps = buildSampleTimestamps(totalDuration, effectiveMax);
  if (!timestamps.length) return [];
  await fs.mkdir(dir, { recursive: true });
  const t0 = Date.now();
  const extracted = await runPool(
    timestamps,
    concurrency,
    async (timeSec, idx) => {
      const target = mapTimestampToPart(online.parts, timeSec);
      const outPath = path.join(dir, `${String(idx + 1).padStart(3, '0')}.jpg`);
      try {
        await runFile(ffmpegPath, [
          '-nostdin', '-hide_banner', '-nostats', '-loglevel', 'error', '-y',
          '-protocol_whitelist', 'http,tcp',
          '-rw_timeout', '20000000',
          '-noaccurate_seek',
          '-ss', target.localSec.toFixed(3),
          '-i', target.url,
          '-an', '-sn', '-dn',
          '-frames:v', '1',
          '-vf', 'scale=1280:-2',
          '-q:v', '3',
          outPath,
        ], { signal, windowsHide: true, timeout: 45000, maxBuffer: 2 * 1024 * 1024 });
        const stat = await fs.stat(outPath).catch(() => null);
        if (!stat || !stat.isFile() || stat.size === 0) {
          await fs.unlink(outPath).catch(() => {});
          return null;
        }
        return { path: outPath, time: target.globalSec, revision };
      } catch (error) {
        signal?.throwIfAborted();
        if (error.name === 'AbortError') throw error;
        await fs.unlink(outPath).catch(() => {});
        const warning = sanitizeErrorDiagnostic(error, {
          stage: 'sampleOnlineFrames',
          lectureId: lectureId || null,
          track: track || null,
          mode: 'online-range',
          timeSec,
        });
        if (Array.isArray(warnings)) warnings.push(warning);
        try { onWarning?.(warning); } catch { /* ignore hook errors */ }
        return null;
      }
    },
    signal,
  );
  const rawFrames = extracted.filter(Boolean).sort((a, b) => a.time - b.time);
  const { kept, dropped } = await filterNearDuplicateFrames(rawFrames, {
    ffmpegPath,
    signal,
    madThreshold,
    diffPixelThreshold,
    maxChangedCells,
    deleteDiscarded: true,
    concurrency,
  });
  const elapsedMs = Date.now() - t0;
  if (kept.length) {
    await writeAtomic(path.join(dir, 'frames.json'), JSON.stringify({ frames: kept }));
  }
  onSampled?.({
    lectureId,
    track,
    mode: 'online-range',
    requestedCount: timestamps.length,
    sampledCount: rawFrames.length,
    keptCount: kept.length,
    droppedDuplicates: dropped.length,
    elapsedMs,
  });
  return kept;
}

async function sampleFrames(input, track, {
  cacheDir,
  ffmpegPath,
  signal,
  maxFrames = 24,
  onlineMaxFrames = DEFAULT_ONLINE_MAX_FRAMES,
  duration,
  concurrency = DEFAULT_CONCURRENCY,
  madThreshold,
  diffPixelThreshold,
  maxChangedCells,
  lectureId,
  onSampled,
  onWarning,
  warnings,
} = {}) {
  if (!cacheDir || !input) return [];
  const online = await resolveOnlineTimeline(input, duration);
  if (online) {
    return sampleOnlineFrames(online, track, {
      cacheDir,
      ffmpegPath,
      signal,
      maxFrames,
      onlineMaxFrames,
      concurrency,
      madThreshold,
      diffPixelThreshold,
      maxChangedCells,
      lectureId,
      onSampled,
      onWarning,
      warnings,
    });
  }
  const file = typeof input === 'string' ? input : input?.filePath || input?.path;
  if (typeof file !== 'string' || !/\.(mp4|mkv|mov|webm|ts|m4v)$/i.test(file)
    || /^(?:[a-z]+:\/\/|[\\/]{2})/i.test(file)) return [];
  const stat = await localFile(file);
  const interval = Math.max(1, Math.ceil((Number(duration) || 5400) / maxFrames));
  const key = fingerprint([path.resolve(file), track, interval, maxFrames]);
  const dir = path.join(cacheDir, key);
  const cached = await readManifest(dir);
  if (!stat || !ffmpegPath) return cached;
  const revision = fingerprint([stat.size, stat.mtimeMs]);
  if (cached.length && cached.every(frame => frame.revision === revision)) {
    onSampled?.({
      lectureId, track, mode: 'cache', sampledCount: cached.length, keptCount: cached.length, droppedDuplicates: 0, elapsedMs: 0,
    });
    return cached;
  }
  await fs.mkdir(dir, { recursive: true });
  const filter = track === 'VGA'
    ? "select='isnan(prev_selected_t)+gte(t-prev_selected_t," + interval + ")+gt(scene,0.24)*gte(t-prev_selected_t,10)'"
    : "select='isnan(prev_selected_t)+gte(t-prev_selected_t," + interval + ")'";
  const t0 = Date.now();
  try {
    const { stderr } = await runFile(ffmpegPath, [
      '-nostdin', '-hide_banner', '-nostats', '-y', '-protocol_whitelist', 'file',
      '-i', path.resolve(file), '-an', '-vf', filter + ',scale=1280:-2,showinfo',
      '-fps_mode', 'vfr', '-frames:v', String(maxFrames), '-q:v', '3', path.join(dir, '%03d.jpg'),
    ], { signal, windowsHide: true, timeout: 600000, maxBuffer: 4 * 1024 * 1024 });
    const times = [...stderr.matchAll(/pts_time:([\d.]+)/g)].map(match => Number(match[1]));
    const names = (await fs.readdir(dir)).filter(name => /^\d+\.jpg$/.test(name)).sort();
    const rawFrames = names.slice(0, times.length).map((name, i) => ({ path: path.join(dir, name), time: times[i], revision }));
    const { kept, dropped } = await filterNearDuplicateFrames(rawFrames, {
      ffmpegPath,
      signal,
      madThreshold,
      diffPixelThreshold,
      maxChangedCells,
      deleteDiscarded: true,
      concurrency,
    });
    await writeAtomic(path.join(dir, 'frames.json'), JSON.stringify({ frames: kept }));
    onSampled?.({
      lectureId,
      track,
      mode: 'local',
      sampledCount: rawFrames.length,
      keptCount: kept.length,
      droppedDuplicates: dropped.length,
      elapsedMs: Date.now() - t0,
    });
    return kept;
  } catch (error) {
    signal?.throwIfAborted();
    if (error.name === 'AbortError') throw error;
    const warning = sanitizeErrorDiagnostic(error, {
      stage: 'sampleFrames',
      lectureId: lectureId || null,
      track: track || null,
      mode: 'local',
    });
    if (Array.isArray(warnings)) warnings.push(warning);
    try { onWarning?.(warning); } catch { /* ignore hook errors */ }
    return [];
  }
}

async function collectVisualEvidence(lectures, {
  repository,
  cacheDir,
  ffmpegPath = resolveBinary('ffmpeg'),
  signal,
  maxFrames = 24,
  onlineMaxFrames = DEFAULT_ONLINE_MAX_FRAMES,
  concurrency = DEFAULT_CONCURRENCY,
  madThreshold,
  diffPixelThreshold,
  maxChangedCells,
  onSampled,
  onWarning,
  warnings,
} = {}) {
  const evidence = [];
  for (const [index, lecture] of lectures.entries()) {
    signal?.throwIfAborted();
    const lectureId = String(lecture.NewID ?? lecture.lectureId ?? lecture.id);
    const result = lecture.result || lecture;
    const tracks = lecture.tracks || {};
    const metadata = new Map((result.evidence || []).map(item => [item.id, item]));
    const frames = await readManifest(lecture.workDir);
    const saved = Object.entries(lecture.evidenceFiles || {}).map(([id, file]) => ({
      ...metadata.get(id), id, ...(typeof file === 'string' ? { path: file } : file),
    }));
    const screenshots = lecture.screenshots ?? await repository?.listScreenshots(lectureId) ?? [];
    const sources = {
      ppt: [...(lecture.ppt || [])],
      blackboard: [...(lecture.blackboard || [])],
      student_screenshot: screenshots,
    };
    for (const frame of [...frames, ...saved]) {
      const track = frame.track || frame.trackId || metadata.get(frame.id)?.trackId || result.meta?.trackId;
      const source = /^(Video1|blackboard)$/i.test(track) || frame.source === 'blackboard' ? 'blackboard' : 'ppt';
      sources[source].push({ ...metadata.get(frame.id), ...frame });
    }

    for (const [source, items] of Object.entries(sources)) {
      const seen = new Set();
      const selected = [];
      const add = async item => {
        signal?.throwIfAborted();
        const file = typeof item === 'string' ? item : item.filePath || item.path;
        const mime = imageTypes[path.extname(file || '').toLowerCase()];
        const stat = mime && await localFile(file);
        if (!stat || stat.size > 16 * 1024 * 1024) return;
        const bytes = await fs.readFile(file).catch(error => {
          if (!['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) throw error;
        });
        if (!bytes?.length) return;
        const digest = fingerprint(bytes.toString('base64'));
        if (seen.has(digest)) return;
        seen.add(digest);
        selected.push({
          source, lectureId, startMs: timestamp(item), caption: item.caption || item.label || '',
          filePath: path.resolve(file), mime, digest,
        });
      };
      for (const item of items) await add(item);
      if (!selected.length && source !== 'student_screenshot') {
        const track = source === 'ppt' ? 'VGA' : 'Video1';
        const input = tracks[track] || lecture[track];
        const extracted = await sampleFrames(input, track, {
          cacheDir,
          ffmpegPath,
          signal,
          maxFrames,
          onlineMaxFrames,
          concurrency,
          madThreshold,
          diffPixelThreshold,
          maxChangedCells,
          lectureId,
          onSampled,
          onWarning,
          warnings,
          duration: result.meta?.duration || tracks[track]?.duration || lecture.duration || lecture.Duration,
        });
        for (const frame of extracted) await add(frame);
      }
      selected.sort((a, b) => a.startMs - b.startMs);
      selected.forEach((item, i) => evidence.push({ ...item, id: evidenceId(index + 1, source, i + 1) }));
    }
  }
  return evidence;
}

async function isPlayableTrackInput(input) {
  if (!input) return false;
  if (await resolveOnlineTimeline(input)) return true;
  const file = typeof input === 'string' ? input : (input?.filePath || input?.path || '');
  if (typeof file !== 'string' || !/\.(mp4|mkv|mov|webm|ts|m4v)$/i.test(file)
    || /^(?:[a-z]+:\/\/|[\\/]{2})/i.test(file)) {
    return false;
  }
  return Boolean(await localFile(file));
}

function assertLoopbackOrLocalInput(input) {
  if (typeof input === 'string') {
    if (/^[a-z]+:\/\//i.test(input) && !isLoopbackHttp(input)) {
      throw new Error('Only loopback HTTP URLs are allowed for remote frame capture');
    }
    return;
  }
  if (input && typeof input === 'object') {
    if (Array.isArray(input.parts) && input.parts.length) {
      for (const part of input.parts) {
        const url = part?.directUrl || part?.url;
        if (!isLoopbackHttp(url)) {
          throw new Error('Only loopback HTTP URLs are allowed for remote frame capture');
        }
      }
      return;
    }
    const file = input.filePath || input.path || '';
    if (typeof file === 'string' && /^[a-z]+:\/\//i.test(file) && !isLoopbackHttp(file)) {
      throw new Error('Only loopback HTTP URLs are allowed for remote frame capture');
    }
  }
}

async function captureSingleFrame(input, track, timeSec, {
  cacheDir,
  ffmpegPath = resolveBinary('ffmpeg'),
  signal,
  duration,
} = {}) {
  signal?.throwIfAborted();
  if (!cacheDir) throw new Error('Missing cacheDir for frame capture');
  if (!input) throw new Error('Missing video input for frame capture');
  const rawSec = Number(timeSec);
  if (!Number.isFinite(rawSec) || rawSec < 0) {
    throw new Error('Invalid timeSec: must be a non-negative finite number');
  }
  assertLoopbackOrLocalInput(input);

  const normalizedTrack = /^(VGA|ppt)$/i.test(String(track || '')) ? 'VGA' : 'Video1';
  const source = normalizedTrack === 'VGA' ? 'ppt' : 'blackboard';

  const online = await resolveOnlineTimeline(input, duration);
  let targetUrlOrFile;
  let localSeekSec;
  let effectiveSec;
  let isOnline = false;
  let inputKey;

  if (online) {
    isOnline = true;
    effectiveSec = online.totalDuration > 0 ? Math.min(rawSec, online.totalDuration) : rawSec;
    const target = mapTimestampToPart(online.parts, effectiveSec);
    if (!isLoopbackHttp(target.url)) {
      throw new Error('Only loopback HTTP URLs are allowed for remote frame capture');
    }
    targetUrlOrFile = target.url;
    localSeekSec = target.localSec;
    inputKey = online.cacheKey || online.parts.map((p) => p.url).join('|');
  } else {
    const file = typeof input === 'string' ? input : (input?.filePath || input?.path || '');
    if (typeof file !== 'string' || !file || /^(?:[a-z]+:\/\/|[\\/]{2})/i.test(file)) {
      throw new Error('Unsupported video input: only local video files or loopback HTTP streams are allowed');
    }
    if (!/\.(mp4|mkv|mov|webm|ts|m4v)$/i.test(file)) {
      throw new Error('Unsupported video file format for frame capture');
    }
    const stat = await localFile(file);
    if (!stat) throw new Error('Video file not found for frame capture');
    const maxDur = Number(duration) || Number(input?.duration) || 0;
    effectiveSec = maxDur > 0 ? Math.min(rawSec, Math.max(0, maxDur - 0.25)) : rawSec;
    targetUrlOrFile = path.resolve(file);
    localSeekSec = effectiveSec;
    inputKey = [targetUrlOrFile, stat.size, stat.mtimeMs];
  }

  const roundedSec = Math.round(effectiveSec);
  const key = fingerprint(['single-frame-v1', inputKey, normalizedTrack, roundedSec]);
  const singleDir = path.join(cacheDir, 'single');
  const outPath = path.join(singleDir, `${key}.jpg`);
  const startMs = Math.round(effectiveSec * 1000);

  const cachedStat = await localFile(outPath);
  if (cachedStat && cachedStat.size > 0) {
    const cachedBytes = await fs.readFile(outPath);
    if (cachedBytes.length > 0) {
      return {
        filePath: path.resolve(outPath),
        mime: 'image/jpeg',
        startMs,
        digest: fingerprint(cachedBytes.toString('base64')),
        source,
      };
    }
  }

  if (!ffmpegPath) throw new Error('FFmpeg binary is not available for frame capture');
  await fs.mkdir(singleDir, { recursive: true });
  const tmpPath = path.join(singleDir, `${key}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp.jpg`);
  const args = [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
    ...(isOnline
      ? ['-protocol_whitelist', 'http,tcp', '-rw_timeout', '20000000']
      : ['-protocol_whitelist', 'file']),
    '-noaccurate_seek',
    '-ss', localSeekSec.toFixed(3),
    '-i', targetUrlOrFile,
    '-an', '-sn', '-dn',
    '-frames:v', '1',
    '-vf', 'scale=1280:-2',
    '-q:v', '3',
    tmpPath,
  ];

  try {
    await runFile(ffmpegPath, args, {
      signal,
      windowsHide: true,
      timeout: 45000,
      maxBuffer: 2 * 1024 * 1024,
    });
    const stat = await fs.stat(tmpPath).catch(() => null);
    if (!stat || !stat.isFile() || stat.size === 0) {
      throw new Error('FFmpeg produced an empty frame');
    }
    await fs.rename(tmpPath, outPath);
    const bytes = await fs.readFile(outPath);
    return {
      filePath: path.resolve(outPath),
      mime: 'image/jpeg',
      startMs,
      digest: fingerprint(bytes.toString('base64')),
      source,
    };
  } catch (error) {
    await fs.unlink(tmpPath).catch(() => {});
    signal?.throwIfAborted();
    throw error;
  }
}

module.exports = {
  collectVisualEvidence,
  sampleFrames,
  captureSingleFrame,
  isPlayableTrackInput,
  filterNearDuplicateFrames,
  compareThumb16,
  compareLuma16: compareThumb16,
  buildSampleTimestamps,
  isLoopbackHttp,
  evidenceId,
  timestamp,
};
