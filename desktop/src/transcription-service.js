'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { ffprobeDuration } = require('./download-manager');
const { SenseVoiceSidecar, unpackedPath } = require('./sensevoice-sidecar');
const { TinyAsrSidecar } = require('./tinyasr-sidecar');
const { providerError } = require('./model-providers');
const { mediaInputArguments } = require('./online-study-input');

function cleanText(value) {
  return String(value ?? '').replace(/\r\n/g, '\n').trim();
}

function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(value), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporary, filePath);
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }); } catch { /* ignore */ }
    throw error;
  }
}

function isLoopbackHttpUrl(value) {
  try {
    const parsed = new URL(String(value || ''));
    return parsed.protocol === 'http:' && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(parsed.hostname);
  } catch {
    return false;
  }
}

function isVirtualOrConcatInput(value) {
  return /\.ffconcat$/i.test(String(value || '')) || isLoopbackHttpUrl(value);
}

function isStreamExpiredError(error) {
  return /\b(?:404|403|410)\b|not found|forbidden|gone|expired/i.test(String(error?.message || ''));
}

function selectOverlappingCloudSegments(cloudSegments, batchStartMs, batchEndMs, paddingMs = 15000) {
  if (!Array.isArray(cloudSegments) || !cloudSegments.length) return [];
  const windowStart = Math.max(0, (Number(batchStartMs) || 0) - paddingMs);
  const windowEnd = (Number(batchEndMs) || 0) + paddingMs;
  const selected = [];
  for (const segment of cloudSegments) {
    const hasStart = segment?.startMs != null || segment?.start != null;
    const hasEnd = segment?.endMs != null || segment?.end != null;
    if (!hasStart && !hasEnd) {
      selected.push(segment);
      continue;
    }
    const segStart = Number(segment.startMs ?? (segment.start != null ? Number(segment.start) * 1000 : NaN));
    const segEnd = Number(segment.endMs ?? (segment.end != null ? Number(segment.end) * 1000 : segStart));
    if (!Number.isFinite(segStart) || !Number.isFinite(segEnd)) {
      selected.push(segment);
      continue;
    }
    if (segEnd >= windowStart && segStart <= windowEnd) {
      selected.push(segment);
    }
  }
  return selected;
}

const CLOUD_AUDIO_FORMATS = {
  wav: { ext: '.wav', args: ['-c:a', 'pcm_s16le'] },
  ogg: { ext: '.ogg', args: ['-c:a', 'libopus', '-b:a', '24k', '-application', 'voip'] },
  mp3: { ext: '.mp3', args: ['-c:a', 'libmp3lame', '-b:a', '32k'] },
};

function normalizeCloudAudioFormat(value) {
  const format = cleanText(value || 'wav').toLowerCase();
  return CLOUD_AUDIO_FORMATS[format] ? format : 'wav';
}

function extractJsonObject(raw) {
  const input = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '');
  try { return JSON.parse(input); } catch { /* try object boundaries */ }
  const start = input.indexOf('{');
  const end = input.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(input.slice(start, end + 1)); } catch { return null; }
  }
  return null;
}

function formatTimestamp(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}` : `${minutes}:${String(rest).padStart(2, '0')}`;
}

const SENSEVOICE_TOKEN_RE = /<\|[^|>]+\|>/g;
const PUNCTUATION_ONLY_RE = /^[\s\p{P}\p{S}]+$/u;

function cleanTranscriptSegmentText(value) {
  return cleanText(String(value ?? '').replace(SENSEVOICE_TOKEN_RE, ' ').replace(/[ \t]+/g, ' '));
}

function normalizeTranscript({ segments = [], engine = 'unknown', model = '', timePrecision = 'segment', complete = true, reason = '', threads = null } = {}) {
  const normalized = segments.map((segment) => ({
    startMs: Math.max(0, Math.round(Number(segment.startMs ?? Number(segment.start) * 1000) || 0)),
    endMs: Math.max(0, Math.round(Number(segment.endMs ?? Number(segment.end) * 1000) || 0)),
    text: cleanTranscriptSegmentText(segment.text),
  })).filter((segment) => segment.text && !PUNCTUATION_ONLY_RE.test(segment.text))
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)
    .map((segment, index) => {
      const endMs = Math.max(segment.startMs, segment.endMs);
      return {
        ...segment,
        endMs,
        id: `T${String(index + 1).padStart(3, '0')}`,
        start: segment.startMs / 1000,
        end: endMs / 1000,
      };
    });
  const text = normalized.map((segment) => `[${segment.id} ${formatTimestamp(segment.start)}] ${segment.text}`).join('\n');
  return {
    schemaVersion: 1,
    used: normalized.length > 0,
    complete: Boolean(complete),
    engine,
    model,
    timePrecision: timePrecision === 'chunk' ? 'chunk' : 'segment',
    threads: Number.isFinite(Number(threads)) && Number(threads) > 0 ? Number(threads) : null,
    reason: cleanText(reason),
    text,
    segments: normalized,
    chunks: normalized,
  };
}

function speechIntervalsFromSilence(events, durationMs) {
  const total = Math.max(0, Math.round(Number(durationMs) || 0));
  if (!total) return [];
  const sorted = (events || []).map((event) => ({
    startMs: Math.max(0, Math.min(total, Math.round(event.startMs))),
    endMs: Math.max(0, Math.min(total, Math.round(event.endMs))),
  })).filter((event) => event.endMs > event.startMs).sort((a, b) => a.startMs - b.startMs);
  const intervals = [];
  let cursor = 0;
  for (const silence of sorted) {
    if (silence.startMs > cursor) intervals.push({ startMs: cursor, endMs: silence.startMs });
    cursor = Math.max(cursor, silence.endMs);
  }
  if (cursor < total) intervals.push({ startMs: cursor, endMs: total });
  return intervals.filter((interval) => interval.endMs - interval.startMs >= 150);
}

function groupSpeechIntervals(intervals, maxDurationMs = 110000, maxGapMs = 4000) {
  const groups = [];
  let current = null;
  const flush = () => {
    if (current && current.endMs > current.startMs) groups.push(current);
    current = null;
  };
  const addWindow = (startMs, endMs) => {
    if (endMs <= startMs) return;
    if (current && startMs - current.endMs <= maxGapMs && endMs - current.startMs <= maxDurationMs) {
      current.endMs = endMs;
    } else {
      flush();
      current = { startMs, endMs };
    }
  };
  for (const interval of intervals || []) {
    let start = Math.max(0, Number(interval.startMs) || 0);
    const end = Math.max(start, Number(interval.endMs) || 0);
    while (end - start > maxDurationMs) {
      addWindow(start, start + maxDurationMs);
      flush();
      start += maxDurationMs;
    }
    addWindow(start, end);
  }
  flush();
  return groups;
}

function safeRmSync(target, options = {}) {
  if (!target) return;
  try {
    fs.rmSync(target, { force: true, maxRetries: 6, retryDelay: 50, ...options });
  } catch {
    // Best-effort cleanup; avoid masking cancellation/primary errors on transient Windows locks.
  }
}

function inspectWavHeader(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const stat = fs.fstatSync(fd);
    const totalSize = stat.size;
    if (totalSize <= 44) return null;
    const readExact = (offset, length) => {
      const target = Buffer.allocUnsafe(Math.max(0, length));
      if (length <= 0) return target;
      let filled = 0;
      while (filled < length) {
        const bytesRead = fs.readSync(fd, target, filled, length - filled, offset + filled);
        if (bytesRead <= 0) break;
        filled += bytesRead;
      }
      return filled === length ? target : target.subarray(0, filled);
    };
    const riff = readExact(0, 12);
    if (riff.length < 12 || riff.toString('ascii', 0, 4) !== 'RIFF' || riff.toString('ascii', 8, 12) !== 'WAVE') {
      return null;
    }
    let sampleRate = 0;
    let channels = 0;
    let bitsPerSample = 0;
    let hasFmt = false;
    let dataOffset = -1;
    let dataLength = 0;
    for (let offset = 12; offset + 8 <= totalSize;) {
      const header = readExact(offset, 8);
      if (header.length < 8) break;
      const chunk = header.toString('ascii', 0, 4);
      const size = header.readUInt32LE(4);
      const body = offset + 8;
      if (chunk === 'fmt ') {
        if (size < 16 || body + size > totalSize) return null;
        const fmt = readExact(body, 16);
        const format = fmt.readUInt16LE(0);
        channels = fmt.readUInt16LE(2);
        sampleRate = fmt.readUInt32LE(4);
        bitsPerSample = fmt.readUInt16LE(14);
        if (format !== 1) return null;
        hasFmt = true;
      } else if (chunk === 'data') {
        if (body + size > totalSize || size <= 0) return null;
        dataOffset = body;
        dataLength = size;
        break;
      } else if (body + size > totalSize) {
        break;
      }
      offset = body + size + (size % 2);
    }
    if (!hasFmt || channels !== 1 || bitsPerSample !== 16 || sampleRate <= 0 || dataOffset < 0 || dataLength <= 0) {
      return null;
    }
    return { sampleRate, channels, bitsPerSample, dataOffset, dataLength, fileSize: totalSize };
  } catch {
    return null;
  } finally {
    if (fd != null) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
  }
}

function runProcess(binary, args, { signal = null, timeoutMs = 3600000, stallTimeoutMs = null, onStdout = null } = {}) {
  return new Promise((resolve, reject) => {
    const hasProgressFlag = Array.isArray(args) && args.includes('-progress');
    const effectiveStallMs = stallTimeoutMs != null
      ? (Number.isFinite(Number(stallTimeoutMs)) && Number(stallTimeoutMs) > 0 ? Number(stallTimeoutMs) : 0)
      : (hasProgressFlag ? 120000 : 0);
    const pipeStdout = Boolean(onStdout || (effectiveStallMs > 0 && hasProgressFlag));
    const child = spawn(binary, args, {
      windowsHide: true,
      stdio: ['ignore', pipeStdout ? 'pipe' : 'ignore', 'pipe'],
    });
    let stderr = '';
    let settled = false;
    let exited = false;
    let stallTimer = null;
    child.once('close', () => { exited = true; });
    child.once('exit', () => { exited = true; });
    const clearStallTimer = () => {
      if (stallTimer) {
        clearTimeout(stallTimer);
        stallTimer = null;
      }
    };
    const finish = (error, { waitForExit = false } = {}) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearStallTimer();
      signal?.removeEventListener('abort', onAbort);
      const settle = () => {
        if (error) reject(error);
        else resolve({ stderr });
      };
      if (!waitForExit || exited) {
        settle();
        return;
      }
      let exitHandled = false;
      const done = () => {
        if (exitHandled) return;
        exitHandled = true;
        clearTimeout(killTimer);
        settle();
      };
      const killTimer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
        done();
      }, 2000);
      if (typeof killTimer.unref === 'function') killTimer.unref();
      child.once('close', done);
      child.once('exit', done);
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
    };
    const resetStallTimer = () => {
      if (!(effectiveStallMs > 0) || settled) return;
      clearStallTimer();
      stallTimer = setTimeout(() => {
        finish(providerError('媒体处理长时间无进展，已中止。', 'FFMPEG_STALL_TIMEOUT'), { waitForExit: true });
      }, effectiveStallMs);
      if (typeof stallTimer.unref === 'function') stallTimer.unref();
    };
    const timer = setTimeout(() => {
      finish(providerError('媒体处理超时。', 'MEDIA_PROCESS_TIMEOUT'), { waitForExit: true });
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    const onAbort = () => {
      finish(providerError('已取消媒体处理。', 'AI_CANCELLED'), { waitForExit: true });
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    resetStallTimer();
    if (child.stdout) {
      child.stdout.on('data', (chunk) => {
        resetStallTimer();
        if (onStdout) {
          try { onStdout(chunk.toString('utf8')); } catch { /* ignore */ }
        }
      });
    }
    child.stderr.on('data', (chunk) => {
      resetStallTimer();
      stderr = `${stderr}${chunk.toString('utf8')}`.slice(-200000);
    });
    child.once('error', (error) => finish(new Error(`无法启动媒体处理工具：${error.message}`)));
    child.once('close', (code) => {
      if (code === 0) finish();
      else finish(new Error(`媒体处理失败（${code}）：${stderr.trim().split(/\r?\n/).pop() || '未知错误'}`));
    });
  });
}

class TranscriptionService {
  constructor({
    dataDir,
    ffmpegPath,
    ffprobePath = null,
    gateway,
    senseVoice = null,
    tinyAsr = null,
    whisperCli = '',
    whisperModel = '',
  } = {}) {
    if (!dataDir || !ffmpegPath || !gateway) throw new Error('转写服务缺少必要配置。');
    this.dataDir = path.resolve(dataDir);
    this.ffmpegPath = ffmpegPath;
    this.ffprobePath = ffprobePath;
    this.gateway = gateway;
    this.senseVoice = senseVoice;
    this.tinyAsr = tinyAsr;
    this.whisperCli = whisperCli;
    this.whisperModel = whisperModel;
  }

  _senseVoiceSidecar(config) {
    if (this.senseVoice) return this.senseVoice;
    const root = config.modelRoot || process.env.BUCT_SENSEVOICE_MODEL_DIR || path.join(this.dataDir, 'models', 'sensevoice-small-int8');
    const modelPath = config.modelPath || path.join(root, 'model.int8.onnx');
    const tokensPath = config.tokensPath || path.join(root, 'tokens.txt');
    const vadPath = config.vadPath || process.env.BUCT_SILERO_VAD_PATH || path.join(this.dataDir, 'models', 'silero-vad', 'silero_vad.onnx');
    if (![modelPath, tokensPath, vadPath].every((target) => fs.existsSync(target))) return null;
    return new SenseVoiceSidecar({ modelPath, tokensPath, vadPath, numThreads: config.numThreads });
  }

  _tinyAsrSidecar(config) {
    if (this.tinyAsr) return this.tinyAsr;
    const root = config.modelRoot || process.env.BUCT_TINYASR_MODEL_DIR || path.join(this.dataDir, 'models', 'tinyasr-zh');
    const modelPath = config.modelPath || path.join(root, 'zh.tzf');
    const vadPath = config.vadPath || process.env.BUCT_TINYASR_VAD_PATH || path.join(root, 'silero_vad.onnx');
    const runtimeDir = unpackedPath(path.join(__dirname, '..', 'vendor', 'tinyasr'));
    if (![modelPath, vadPath, path.join(runtimeDir, 'tinyasr-relaxed.wasm'), path.join(runtimeDir, 'tinyasr-mt-relaxed.wasm')].every((target) => fs.existsSync(target))) return null;
    return new TinyAsrSidecar({ modelPath, vadPath, numThreads: config.numThreads || 2 });
  }

  _cacheDir(workDir, config) {
    const aligned = String(config.provider).endsWith('-aligned');
    const identity = [
      config.provider, config.baseUrl || '', config.model || '',
      aligned ? config.alignmentProvider || '' : '',
      aligned ? config.alignmentBaseUrl || '' : '',
      aligned ? config.alignmentModel || '' : '',
      config.asrVersion || '1',
    ].join('|');
    const hash = crypto.createHash('sha256').update(identity).digest('hex').slice(0, 12);
    const target = path.join(workDir, 'transcription', `${config.provider}-${hash}`);
    fs.mkdirSync(target, { recursive: true });
    return target;
  }

  _legacyCacheDirs(workDir, config) {
    if (String(config.provider).endsWith('-aligned')) return [];
    const root = path.join(workDir, 'transcription');
    if (!fs.existsSync(root)) return [];
    return fs.readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith(`${config.provider}-`))
      .slice(0, 16)
      .map((entry) => path.join(root, entry.name));
  }

  _readCached(cacheDir, force) {
    const target = path.join(cacheDir, 'transcript.json');
    if (force || !fs.existsSync(target)) return null;
    try {
      const cached = JSON.parse(fs.readFileSync(target, 'utf8'));
      return cached?.used && cached?.complete ? cached : null;
    } catch {
      return null;
    }
  }

  _writeChunkCache(cacheDir, index, result) {
    const target = path.join(cacheDir, `chunk-${String(index).padStart(4, '0')}.json`);
    writeJsonAtomic(target, result);
  }

  _readChunkCache(cacheDir, index, force) {
    const target = path.join(cacheDir, `chunk-${String(index).padStart(4, '0')}.json`);
    if (force || !fs.existsSync(target)) return null;
    try { return JSON.parse(fs.readFileSync(target, 'utf8')); } catch { return null; }
  }

  _sharedAudioPath(cacheDir) {
    return path.join(path.dirname(path.dirname(cacheDir)), 'shared-audio', 'pcm16-16k-mono.wav');
  }

  _isCachedWavComplete(target, durationMs = 0) {
    const metaPath = `${target}.meta.json`;
    if (!fs.existsSync(target) || !fs.existsSync(metaPath)) return false;
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      const header = inspectWavHeader(target);
      if (!header) return false;
      const recordedBytes = Number(meta?.bytes);
      if (!Number.isFinite(recordedBytes) || recordedBytes <= 44 || header.fileSize !== recordedBytes) return false;
      const expectedDurationMs = durationMs > 0 ? durationMs : (Number(meta?.durationMs) || 0);
      if (expectedDurationMs > 0) {
        const bytesPerSecond = header.sampleRate * header.channels * (header.bitsPerSample / 8);
        const expectedMinBytes = Math.floor((expectedDurationMs / 1000) * bytesPerSecond * 0.9);
        if (header.dataLength < expectedMinBytes) return false;
      }
      const expectedDataFloor = Math.max(0, recordedBytes - header.dataOffset - 1024);
      if (header.dataLength < expectedDataFloor) return false;
      return true;
    } catch {
      return false;
    }
  }

  async _extractWholeWav(inputPath, target, signal, { durationMs = 0, onProgress = null, stallTimeoutMs = null } = {}) {
    if (this._isCachedWavComplete(target, durationMs)) return target;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const partial = `${target}.${process.pid}.part.wav`;
    const metaPath = `${target}.meta.json`;
    let stdoutBuffer = '';
    let lastRatio = -1;
    const handleStdout = (chunk) => {
      if (!onProgress || !(durationMs > 0)) return;
      stdoutBuffer += chunk;
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() || '';
      for (const line of lines) {
        const match = /^out_time_(?:us|ms)=(\d+)$/.exec(line.trim());
        if (!match) continue;
        const outTimeUs = Number(match[1]);
        if (!Number.isFinite(outTimeUs) || outTimeUs < 0) continue;
        const ratio = Math.min(0.99, (outTimeUs / 1000) / durationMs);
        if (ratio - lastRatio >= 0.02) {
          lastRatio = ratio;
          onProgress({
            phase: 'audio',
            progress: 0.12 + 0.04 * ratio,
            message: `正在提取课程音频 ${Math.round(ratio * 100)}%…`,
          });
        }
      }
    };
    try {
      await runProcess(this.ffmpegPath, [
        '-hide_banner', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1',
        '-threads', '1', '-filter_threads', '1', '-y', ...mediaInputArguments(inputPath),
        '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', partial,
      ], { signal, stallTimeoutMs, onStdout: onProgress ? handleStdout : null });
      const header = inspectWavHeader(partial);
      if (!header || header.fileSize <= 44) throw providerError('音频提取结果为空。', 'ASR_INPUT_EMPTY');
      fs.renameSync(partial, target);
      const actualDurationMs = Math.round((header.dataLength / (header.sampleRate * header.channels * (header.bitsPerSample / 8))) * 1000);
      writeJsonAtomic(metaPath, {
        bytes: header.fileSize,
        durationMs: actualDurationMs || durationMs,
        sourcePath: String(inputPath || ''),
      });
      return target;
    } catch (error) {
      safeRmSync(partial);
      throw error;
    }
  }

  async _speechIntervals(inputPath, durationMs, signal) {
    const { stderr } = await runProcess(this.ffmpegPath, [
      '-hide_banner', '-nostats', '-threads', '1', '-filter_threads', '1', ...mediaInputArguments(inputPath),
      '-af', 'silencedetect=noise=-35dB:d=0.6', '-vn', '-f', 'null', '-',
    ], { signal });
    const events = [];
    let pending = null;
    for (const line of stderr.split(/\r?\n/)) {
      const start = /silence_start:\s*([0-9.]+)/.exec(line);
      const end = /silence_end:\s*([0-9.]+)/.exec(line);
      if (start) pending = Number(start[1]) * 1000;
      if (end && pending != null) {
        events.push({ startMs: pending, endMs: Number(end[1]) * 1000 });
        pending = null;
      }
    }
    if (pending != null && pending < durationMs) events.push({ startMs: pending, endMs: durationMs });
    const intervals = speechIntervalsFromSilence(events, durationMs);
    return intervals.length ? intervals : [{ startMs: 0, endMs: durationMs }];
  }

  async _extractCloudChunks(inputPath, cacheDir, durationMs, signal, { cloudAudioFormat = 'wav', onProgress = null } = {}) {
    const sharedAudio = this._sharedAudioPath(cacheDir);
    if (isVirtualOrConcatInput(inputPath) && !fs.existsSync(sharedAudio)) {
      await this._extractWholeWav(inputPath, sharedAudio, signal, { durationMs, onProgress });
    }
    const sourcePath = fs.existsSync(sharedAudio) ? sharedAudio : inputPath;
    const intervals = await this._speechIntervals(sourcePath, durationMs, signal);
    const groups = groupSpeechIntervals(intervals, 110000, 4000);
    const audioDir = path.join(cacheDir, 'audio');
    fs.mkdirSync(audioDir, { recursive: true });
    let activeFormat = normalizeCloudAudioFormat(cloudAudioFormat);
    const seekAfterInput = isVirtualOrConcatInput(sourcePath);
    const encodeChunk = async (group, index, format) => {
      const spec = CLOUD_AUDIO_FORMATS[format];
      const target = path.join(audioDir, `chunk-${String(index).padStart(4, '0')}${spec.ext}`);
      if (fs.existsSync(target) && fs.statSync(target).size > 0) return target;
      const partial = `${target}.${process.pid}.part${spec.ext}`;
      const seekArgs = ['-ss', (group.startMs / 1000).toFixed(3), '-t', ((group.endMs - group.startMs) / 1000).toFixed(3)];
      const inputArgs = seekAfterInput
        ? [...mediaInputArguments(sourcePath), ...seekArgs]
        : [...seekArgs, ...mediaInputArguments(sourcePath)];
      try {
        await runProcess(this.ffmpegPath, [
          '-hide_banner', '-loglevel', 'error', '-threads', '1', '-filter_threads', '1', '-y',
          ...inputArgs, '-vn', '-ac', '1', '-ar', '16000', ...spec.args, partial,
        ], { signal });
        if (!fs.existsSync(partial) || fs.statSync(partial).size === 0) {
          throw providerError('音频分块提取结果为空。', 'ASR_INPUT_EMPTY');
        }
        fs.renameSync(partial, target);
        return target;
      } catch (error) {
        fs.rmSync(partial, { force: true });
        throw error;
      }
    };
    const chunks = [];
    for (let index = 0; index < groups.length; index += 1) {
      const group = groups[index];
      const wavFallback = path.join(audioDir, `chunk-${String(index).padStart(4, '0')}.wav`);
      let target;
      if (activeFormat !== 'wav' && fs.existsSync(wavFallback) && fs.statSync(wavFallback).size > 0) {
        target = wavFallback;
      } else {
        try {
          target = await encodeChunk(group, index, activeFormat);
        } catch (error) {
          if (signal?.aborted || error.code === 'AI_CANCELLED' || activeFormat === 'wav') throw error;
          activeFormat = 'wav';
          target = await encodeChunk(group, index, 'wav');
        }
      }
      chunks.push({ ...group, path: target });
      onProgress?.({
        phase: 'audio',
        progress: 0.14 + 0.02 * ((index + 1) / Math.max(1, groups.length)),
        message: `正在切分课堂音频 ${index + 1}/${groups.length}…`,
        chunkIndex: index + 1,
        totalChunks: groups.length,
      });
    }
    return chunks;
  }

  async _transcribeLocal(inputPath, cacheDir, config, signal, onProgress, durationMs = 0) {
    const tiny = config.localEngine === 'tinyasr';
    const sidecar = tiny ? this._tinyAsrSidecar(config) : this._senseVoiceSidecar(config);
    if (!sidecar) throw providerError(`本地 ${tiny ? 'TinyASR' : 'SenseVoice'} 模型尚未安装，请在 AI 设置中下载模型。`, 'ASR_MODEL_MISSING');
    const wavPath = await this._extractWholeWav(inputPath, this._sharedAudioPath(cacheDir), signal, { durationMs, onProgress });
    const checkpointPath = tiny ? null : path.join(cacheDir, 'sensevoice-checkpoint.jsonl');
    const raw = await sidecar.transcribe(wavPath, {
      signal,
      ...(checkpointPath ? { checkpointPath } : {}),
      onProgress: (event) => onProgress?.({ phase: 'audio', progress: 0.16 + 0.24 * (Number(event.progress) || 0), message: `本地 ${tiny ? 'TinyASR' : 'SenseVoice'} 转写中，已处理 ${event.segmentCount || 0} ${tiny ? '字' : '句'}…` }),
    });
    return normalizeTranscript({
      segments: raw.segments,
      engine: tiny ? 'tinyasr-zh' : 'sensevoice-small',
      model: config.model || (tiny ? 'tinyasr-zh' : 'sensevoice-small-int8'),
      timePrecision: 'segment',
      threads: raw.threads,
    });
  }

  async _transcribeSenseVoice(inputPath, cacheDir, config, signal, onProgress, durationMs = 0) {
    return this._transcribeLocal(inputPath, cacheDir, { ...config, localEngine: 'sensevoice' }, signal, onProgress, durationMs);
  }

  async _transcribeTinyAsr(inputPath, cacheDir, config, signal, onProgress, durationMs = 0) {
    return this._transcribeLocal(inputPath, cacheDir, { ...config, localEngine: 'tinyasr' }, signal, onProgress, durationMs);
  }

  async _transcribeWhisper(inputPath, cacheDir, signal, onProgress, durationMs = 0) {
    if (!this.whisperCli || !fs.existsSync(this.whisperCli) || !this.whisperModel || !fs.existsSync(this.whisperModel)) {
      throw providerError('本地 whisper.cpp 工具或模型尚未配置。', 'ASR_MODEL_MISSING');
    }
    const wavPath = await this._extractWholeWav(inputPath, this._sharedAudioPath(cacheDir), signal, { durationMs, onProgress });
    const outBase = path.join(cacheDir, 'whisper-result');
    onProgress?.({ phase: 'audio', progress: 0.2, message: '正在用本地 Whisper 转写课堂音频…' });
    await runProcess(this.whisperCli, ['-m', this.whisperModel, '-f', wavPath, '-l', 'zh', '-t', '1', '-oj', '-of', outBase], { signal });
    const parsed = JSON.parse(fs.readFileSync(`${outBase}.json`, 'utf8'));
    const segments = (Array.isArray(parsed.transcription) ? parsed.transcription : []).map((segment) => ({
      startMs: Number(segment.offsets?.from) || 0,
      endMs: Number(segment.offsets?.to) || 0,
      text: cleanText(segment.text),
    }));
    return normalizeTranscript({ segments, engine: 'whisper.cpp', model: path.basename(this.whisperModel), timePrecision: 'segment' });
  }

  async _transcribeCloud(inputPath, cacheDir, config, durationMs, signal, onProgress, force) {
    const chunks = await this._extractCloudChunks(inputPath, cacheDir, durationMs, signal, {
      cloudAudioFormat: config.cloudAudioFormat,
      onProgress,
    });
    const segments = [];
    let complete = true;
    let reason = '';
    for (let index = 0; index < chunks.length; index += 1) {
      if (signal?.aborted) throw providerError('已取消语音转写。', 'AI_CANCELLED');
      const chunk = chunks[index];
      let result = this._readChunkCache(cacheDir, index, force);
      if (!result) {
        onProgress?.({ phase: 'audio', progress: 0.16 + 0.24 * index / Math.max(1, chunks.length), message: `正在转写音频 ${index + 1}/${chunks.length}…` });
        try {
          result = await this.gateway.transcribe(config, {
            filePath: chunk.path,
            signal,
            language: config.language,
            prompt: config.prompt,
            responseFormat: config.responseFormat,
          });
          this._writeChunkCache(cacheDir, index, result);
        } catch (error) {
          if (signal?.aborted || error.code === 'AI_CANCELLED') throw error;
          complete = false;
          reason = `第 ${index + 1} 块转写失败：${error.message}`;
          break;
        }
      }
      if (Array.isArray(result.segments) && result.segments.length) {
        for (const segment of result.segments) {
          const startMs = Number(segment.startMs ?? Number(segment.start) * 1000) || 0;
          const endMs = Number(segment.endMs ?? Number(segment.end) * 1000) || startMs;
          segments.push({ startMs: chunk.startMs + startMs, endMs: chunk.startMs + endMs, text: segment.text });
        }
      } else {
        segments.push({
          startMs: chunk.startMs,
          endMs: result.durationMs ? chunk.startMs + result.durationMs : chunk.endMs,
          text: result.text,
        });
      }
    }
    return normalizeTranscript({
      segments,
      engine: config.provider,
      model: config.model || 'deepseek-asr',
      timePrecision: 'chunk',
      complete,
      reason,
    });
  }

  _localInputFingerprint(inputPath, durationMs, config) {
    if (config?.inputFingerprint) return String(config.inputFingerprint);
    if (!isLoopbackHttpUrl(inputPath) && fs.existsSync(inputPath)) {
      try {
        const stat = fs.statSync(inputPath);
        return `${path.resolve(inputPath)}|${stat.size}|${stat.mtimeMs}|${Math.round(Number(durationMs) || 0)}`;
      } catch { /* fall through */ }
    }
    return `${String(inputPath || '')}|${Math.round(Number(durationMs) || 0)}`;
  }

  async _transcribeDeepSeekAligned(inputPath, cacheDir, config, durationMs, signal, onProgress, force, workDir = null) {
    const effectiveWorkDir = workDir || path.dirname(path.dirname(cacheDir));
    const isTiny = config.provider === 'tinyasr-aligned';
    const localModel = config.model || (isTiny ? 'tinyasr-zh' : 'sensevoice-small-int8');
    const localTranscriptPath = path.join(effectiveWorkDir, 'local-transcript.json');
    const inputFingerprint = this._localInputFingerprint(inputPath, durationMs, config);

    let local = null;
    if (!force && fs.existsSync(localTranscriptPath)) {
      try {
        const saved = JSON.parse(fs.readFileSync(localTranscriptPath, 'utf8'));
        if (
          saved
          && saved.inputFingerprint === inputFingerprint
          && saved.model === localModel
          && Array.isArray(saved.segments)
          && saved.segments.length > 0
        ) {
          local = normalizeTranscript({
            segments: saved.segments,
            engine: saved.engine || (isTiny ? 'tinyasr-zh' : 'sensevoice-small'),
            model: saved.model,
            timePrecision: saved.timePrecision || 'segment',
            complete: saved.complete !== false,
            threads: saved.threads,
          });
        }
      } catch {
        local = null;
      }
    }
    if (!local) {
      onProgress?.({ phase: 'audio', progress: 0.16, message: `正在用本地 ${isTiny ? 'TinyASR' : 'SenseVoice'} 建立课程时间轴…` });
      local = await (isTiny
        ? this._transcribeTinyAsr(inputPath, cacheDir, config, signal, onProgress, durationMs)
        : this._transcribeSenseVoice(inputPath, cacheDir, config, signal, onProgress, durationMs));
      if (local?.used && Array.isArray(local.segments) && local.segments.length > 0) {
        try {
          writeJsonAtomic(localTranscriptPath, {
            inputFingerprint,
            model: localModel,
            engine: local.engine,
            timePrecision: local.timePrecision,
            complete: local.complete,
            threads: local.threads,
            segments: local.segments,
            chunks: local.chunks || local.segments,
          });
        } catch { /* best-effort checkpoint */ }
      }
    }

    const cloudProvider = cleanText(config.cloudProvider) || 'deepseek';
    const cloudConfig = {
      ...config,
      provider: cloudProvider,
      baseUrl: cleanText(config.cloudBaseUrl) || (cloudProvider === 'deepseek' ? 'https://api.deepseek.com' : config.baseUrl),
      model: config.cloudModel !== undefined ? cleanText(config.cloudModel) : (cloudProvider === 'deepseek' ? '' : cleanText(config.model)),
      capability: 'asr',
    };
    const cloud = await this._transcribeCloud(inputPath, cacheDir, cloudConfig, durationMs, signal, onProgress, force);
    if (cloud.complete === false) {
      return normalizeTranscript({
        segments: local.used ? local.segments : cloud.segments,
        engine: local.used ? local.engine : cloud.engine,
        model: local.used ? local.model : cloud.model,
        timePrecision: local.used ? 'segment' : 'chunk',
        complete: false,
        reason: [cloud.reason, '云端转写未完整完成，已跳过校订并保留本地转写。'].filter(Boolean).join('；'),
      });
    }
    if (!local.used || !cloud.used) {
      return normalizeTranscript({
        segments: local.used ? local.segments : cloud.segments,
        engine: local.used ? local.engine : cloud.engine,
        model: local.used ? local.model : cloud.model,
        timePrecision: local.used ? 'segment' : 'chunk',
        complete: local.complete && cloud.complete,
        reason: [cloud.reason, local.reason, '云端校订没有可用文本，已保留原始转写。'].filter(Boolean).join('；'),
      });
    }
    const fallback = (reason) => normalizeTranscript({
      segments: local.segments,
      engine: local.engine,
      model: local.model,
      timePrecision: 'segment',
      complete: local.complete && cloud.complete,
      reason: `云端校订未完成，已保留本地转写：${reason}`,
    });
    const batchSize = 24;
    const alignProvider = cleanText(config.alignmentProvider) || 'deepseek';
    const alignBaseUrl = cleanText(config.alignmentBaseUrl) || config.baseUrl;
    const alignModel = cleanText(config.alignmentModel) || 'deepseek-flash';
    const alignmentCachePath = path.join(cacheDir, 'alignment-batches.json');
    const alignmentFingerprint = crypto.createHash('sha256').update(JSON.stringify({
      version: 'align-v2',
      batchSize,
      alignProvider,
      alignBaseUrl,
      alignModel,
      local: local.segments.map((item) => [item.id, item.startMs, item.endMs, item.text]),
      cloud: cloud.segments.map((item) => [item.id, item.startMs, item.endMs, item.text]),
    })).digest('hex');
    let cachedBatches = {};
    if (!force && fs.existsSync(alignmentCachePath)) {
      try {
        const saved = JSON.parse(fs.readFileSync(alignmentCachePath, 'utf8'));
        if (saved?.fingerprint === alignmentFingerprint && saved.batches && typeof saved.batches === 'object') {
          cachedBatches = saved.batches;
        }
      } catch {
        cachedBatches = {};
      }
    }
    const persistAlignment = () => {
      try {
        writeJsonAtomic(alignmentCachePath, { fingerprint: alignmentFingerprint, batches: cachedBatches });
      } catch { /* best-effort checkpoint */ }
    };
    const aligned = new Map();
    const fallbackIds = new Set();
    for (let start = 0; start < local.segments.length; start += batchSize) {
      if (signal?.aborted) throw providerError('已取消语音转写。', 'AI_CANCELLED');
      const batch = local.segments.slice(start, start + batchSize);
      const batchIndex = Math.floor(start / batchSize);
      const batchKey = String(batchIndex);
      if (Array.isArray(cachedBatches[batchKey])) {
        for (const item of cachedBatches[batchKey]) aligned.set(String(item.id), cleanText(item.text));
        continue;
      }
      const batchStartMs = batch[0]?.startMs ?? 0;
      const batchEndMs = batch[batch.length - 1]?.endMs ?? batchStartMs;
      const referenceSegments = selectOverlappingCloudSegments(cloud.segments, batchStartMs, batchEndMs, 15000);
      const referenceText = referenceSegments.length
        ? referenceSegments.map((item) => `${item.id}: ${item.text}`).join('\n')
        : (cloud.segments.length ? '（该时间窗无云端参考）' : '');
      onProgress?.({
        phase: 'audio',
        progress: 0.38 + 0.04 * start / Math.max(1, local.segments.length),
        message: `正在校订课堂文字 ${batchIndex + 1}/${Math.ceil(local.segments.length / batchSize)}…`,
      });
      try {
        const response = await this.gateway.chat({
          provider: alignProvider,
          baseUrl: alignBaseUrl,
          model: alignModel,
          capability: 'asr',
        }, {
          messages: [
            { role: 'system', content: '你是课堂转写校订器。输入包含同一课程的两份转写：带真实句段 ID 和时间的本地转写，以及更准确的云端转写。你的唯一任务是按本地 ID 校订文字，不得增删 ID、合并句段、改变顺序或补充未出现的知识。保留教师原意，修正常见术语、数字和中英文混写，去除无意义语气词。只输出 JSON：{"segments":[{"id":"T001","text":"校订后的原句"}]}' },
            { role: 'user', content: `本地句段：\n${batch.map((item) => `${item.id}: ${item.text}`).join('\n')}\n\n云端参考：\n${referenceText}` },
          ],
          maxTokens: 8192,
          phase: 'alignment',
          nodeId: batch.length ? `${batch[0].id}-${batch[batch.length - 1].id}` : '',
          temperature: 0.1,
          json: true,
          signal,
          timeoutMs: 180000,
        });
        const parsed = extractJsonObject(response.text);
        if (!Array.isArray(parsed?.segments)) {
          for (const item of batch) fallbackIds.add(item.id);
          continue;
        }
        const batchById = new Map(batch.map((item) => [item.id, item]));
        if (parsed.segments.some((item) => !batchById.has(String(item.id)))) {
          for (const item of batch) fallbackIds.add(item.id);
          continue;
        }
        const validEntries = [];
        const seenIds = new Set();
        let hasRejected = false;
        for (const item of parsed.segments) {
          const id = String(item.id);
          const text = cleanText(item.text);
          const orig = batchById.get(id);
          const ratio = text ? text.length / Math.max(1, orig.text.length) : 0;
          seenIds.add(id);
          if (!text || ratio < 0.35 || ratio > 3) {
            hasRejected = true;
            fallbackIds.add(id);
            continue;
          }
          validEntries.push({ id, text });
          aligned.set(id, text);
        }
        for (const orig of batch) {
          if (!seenIds.has(orig.id)) {
            hasRejected = true;
            fallbackIds.add(orig.id);
          }
        }
        if (!hasRejected && validEntries.length === batch.length) {
          cachedBatches[batchKey] = validEntries;
          persistAlignment();
        }
      } catch (error) {
        if (signal?.aborted || error.code === 'AI_CANCELLED') throw error;
        if ([401, 403].includes(error.httpStatus)) return fallback(error.message);
        for (const item of batch) fallbackIds.add(item.id);
      }
    }
    const segments = local.segments.map((segment) => {
      const corrected = aligned.get(segment.id);
      const ratio = corrected ? corrected.length / Math.max(1, segment.text.length) : 0;
      if (!corrected || ratio < 0.35 || ratio > 3) {
        fallbackIds.add(segment.id);
        return segment;
      }
      return { ...segment, text: corrected };
    });
    return normalizeTranscript({
      segments,
      engine: `${cloudProvider}+${isTiny ? 'tinyasr' : 'sensevoice'}-aligned`,
      model: `${local.model}+${alignModel}`,
      timePrecision: 'segment',
      complete: local.complete && cloud.complete,
      reason: fallbackIds.size ? `${fallbackIds.size} 个句段校订不可靠，已保留本地原文。` : '',
    });
  }

  async transcribe({
    inputPath,
    workDir,
    config,
    duration = 0,
    signal = null,
    onProgress = null,
    force = false,
    keepSharedAudio = false,
    onStreamExpired = null,
    cacheFree = false,
    keepChunksOnError = true,
    inputFingerprint = '',
  } = {}) {
    if (!inputPath || (!fs.existsSync(inputPath) && !isLoopbackHttpUrl(inputPath))) {
      throw providerError('找不到待转写的媒体文件。', 'ASR_INPUT_MISSING');
    }
    const normalized = {
      provider: cleanText(config?.provider || 'sensevoice'),
      baseUrl: cleanText(config?.baseUrl),
      model: cleanText(config?.model),
      capability: 'asr',
      modelPath: config?.modelPath,
      tokensPath: config?.tokensPath,
      vadPath: config?.vadPath,
      numThreads: config?.numThreads,
      alignmentProvider: config?.alignmentProvider,
      alignmentBaseUrl: config?.alignmentBaseUrl,
      alignmentModel: config?.alignmentModel,
      cloudProvider: config?.cloudProvider,
      cloudBaseUrl: config?.cloudBaseUrl,
      cloudModel: config?.cloudModel,
      cloudAudioFormat: config?.cloudAudioFormat,
      language: config?.language,
      prompt: config?.prompt,
      responseFormat: config?.responseFormat,
      keepSharedAudio: Boolean(keepSharedAudio || config?.keepSharedAudio),
      inputFingerprint: inputFingerprint || config?.inputFingerprint || '',
    };
    if (normalized.provider === 'none') return normalizeTranscript({ segments: [], engine: 'none', complete: true, reason: '未启用语音转写。' });
    const cacheDir = this._cacheDir(workDir, normalized);
    let cached = this._readCached(cacheDir, force);
    for (const legacyDir of cached ? [] : this._legacyCacheDirs(workDir, normalized)) {
      if (path.resolve(legacyDir) === path.resolve(cacheDir)) continue;
      cached = this._readCached(legacyDir, force);
      const expectedEngine = { tinyasr: 'tinyasr-zh', sensevoice: 'sensevoice-small' }[normalized.provider] || normalized.provider;
      if (cached?.engine !== expectedEngine || (normalized.model && cached.model && cached.model !== normalized.model)) {
        cached = null;
        continue;
      }
      if (cached) {
        writeJsonAtomic(path.join(cacheDir, 'transcript.json'), cached);
        break;
      }
    }
    if (cached) {
      onProgress?.({ phase: 'audio', progress: 0.4, message: '已复用上次的语音转写。' });
      return cached;
    }
    let currentInputPath = inputPath;
    let streamRetried = false;
    let result = null;
    let completed = false;
    let cancelled = false;
    try {
      for (;;) {
        let durationMs = Math.max(0, Number(duration) * 1000 || 0);
        if (!durationMs) {
          const probed = await ffprobeDuration(currentInputPath, this.ffprobePath);
          durationMs = Math.max(0, Number(probed) * 1000 || 0);
        }
        try {
          if (normalized.provider === 'sensevoice') {
            result = await this._transcribeSenseVoice(currentInputPath, cacheDir, normalized, signal, onProgress, durationMs);
          } else if (normalized.provider === 'tinyasr') {
            result = await this._transcribeTinyAsr(currentInputPath, cacheDir, normalized, signal, onProgress, durationMs);
          } else if (['deepseek-aligned', 'tinyasr-aligned'].includes(normalized.provider)) {
            if (!durationMs) throw providerError('无法确定音频时长，不能安全分块转写。', 'ASR_DURATION_UNKNOWN');
            result = await this._transcribeDeepSeekAligned(currentInputPath, cacheDir, normalized, durationMs, signal, onProgress, force, workDir);
          } else if (normalized.provider === 'whisper.cpp') {
            result = await this._transcribeWhisper(currentInputPath, cacheDir, signal, onProgress, durationMs);
          } else {
            if (!durationMs) throw providerError('无法确定音频时长，不能安全分块转写。', 'ASR_DURATION_UNKNOWN');
            result = await this._transcribeCloud(currentInputPath, cacheDir, normalized, durationMs, signal, onProgress, force);
          }
          break;
        } catch (error) {
          if (signal?.aborted || error.code === 'AI_CANCELLED' || streamRetried || typeof onStreamExpired !== 'function' || !isStreamExpiredError(error)) {
            throw error;
          }
          streamRetried = true;
          const refreshed = await onStreamExpired({ inputPath: currentInputPath, error });
          const nextPath = typeof refreshed === 'string' ? refreshed : refreshed?.inputPath;
          if (nextPath) currentInputPath = nextPath;
          else if (!refreshed) throw error;
        }
      }
      if (result.complete && result.used) writeJsonAtomic(path.join(cacheDir, 'transcript.json'), result);
      completed = Boolean(result.complete);
      return result;
    } catch (error) {
      if (signal?.aborted || error?.code === 'AI_CANCELLED') cancelled = true;
      throw error;
    } finally {
      const shouldKeepOnError = keepChunksOnError !== false && config?.keepChunksOnError !== false;
      const shouldCleanup = completed || cancelled || !shouldKeepOnError;
      if (shouldCleanup) {
        for (const name of ['audio', 'sensevoice-input.wav', 'tinyasr-input.wav', 'whisper-input.wav', 'sensevoice-checkpoint.jsonl']) {
          safeRmSync(path.join(cacheDir, name), { recursive: true });
        }
        if (completed) {
          safeRmSync(path.join(cacheDir, 'alignment-batches.json'), { recursive: true });
          safeRmSync(path.join(workDir, 'local-transcript.json'), { recursive: true });
        }
        if (!normalized.keepSharedAudio) {
          safeRmSync(path.dirname(this._sharedAudioPath(cacheDir)), { recursive: true });
        }
      }
    }
  }
}

module.exports = {
  TranscriptionService,
  normalizeTranscript,
  speechIntervalsFromSilence,
  groupSpeechIntervals,
  formatTimestamp,
  runProcess,
  selectOverlappingCloudSegments,
  isLoopbackHttpUrl,
  inspectWavHeader,
};
