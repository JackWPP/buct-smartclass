'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { ffprobeDuration } = require('./download-manager');
const { mediaInputArguments, readOnlineTimeline } = require('./online-study-input');
const { resolveMediaTimestamp } = require('./timeline-frame-service');
const { ModelGateway, validateBaseUrl, normalizeProvider, DEFAULT_BASE_URLS } = require('./model-providers');
const { TranscriptionService, isLoopbackHttpUrl } = require('./transcription-service');
const { resolveSenseVoiceThreads } = require('./sensevoice-sidecar');
const {
  normalizeStudySummary,
  validateStudyEvidence,
  createTranscriptChunks,
  buildStudyMapInput,
  mergeStudyMaps,
  buildMindmap,
} = require('./study-document');

const DEFAULT_STUDY_MODEL = 'bailian/deepseek-v4.1-flash-1214';
const STUDY_BUDGETS = { map: 16384, reduce: 16384, final: 32768, vision: 8192, qa: 8192 };
const MODEL_METRICS_MAX_BYTES = 8 * 1024 * 1024;
const PROCESS_KILL_GRACE_MS = 2000;

function createCancelledError(message = '已取消生成摘要。') {
  return Object.assign(new Error(message), { code: 'AI_CANCELLED', name: 'AbortError' });
}

function unknownDurationError() {
  return Object.assign(
    new Error('无法获取录播时长，请检查媒体文件或网络连接后重试。'),
    { code: 'MEDIA_DURATION_UNKNOWN', retryable: true },
  );
}

function parseIsoTimestampMs(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function deriveDurationFromTranscript(transcript) {
  if (!transcript || typeof transcript !== 'object') return 0;
  const items = [
    ...(Array.isArray(transcript.segments) ? transcript.segments : []),
    ...(Array.isArray(transcript.chunks) ? transcript.chunks : []),
  ];
  let maxEndSec = 0;
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const endSec = Number(item.end) > 0
      ? Number(item.end)
      : (Number(item.endMs) > 0 ? Number(item.endMs) / 1000 : 0);
    const startSec = Number(item.start) > 0
      ? Number(item.start)
      : (Number(item.startMs) > 0 ? Number(item.startMs) / 1000 : 0);
    maxEndSec = Math.max(maxEndSec, endSec, startSec);
  }
  return maxEndSec > 0 ? Math.ceil(maxEndSec) + 2 : 0;
}

const DEFAULT_SETTINGS = {
  baseUrl: 'http://127.0.0.1:3425/v1',
  chatModel: DEFAULT_STUDY_MODEL,
  transcribeModel: '',
  textProvider: 'magpie',
  textBaseUrl: 'http://127.0.0.1:3425/v1',
  textModel: DEFAULT_STUDY_MODEL,
  visionProvider: 'magpie',
  visionBaseUrl: 'http://127.0.0.1:3425/v1',
  visionModel: DEFAULT_STUDY_MODEL,
  visionEnabled: true,
  sceneDetect: true,
  asrProvider: 'sensevoice',
  asrBaseUrl: 'https://api.deepseek.com',
  asrModel: 'sensevoice-small-int8',
  maxFrames: 36,
  frameIntervalSec: 0,
  timeoutMs: 180000,
  promptVersion: 'study-v1',
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cleanText(value) {
  return String(value ?? '').replace(/\r\n/g, '\n').trim();
}

function truncate(value, max = 4000) {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function evidenceIdsForAnswer(value, allowed) {
  return [...new Set((Array.isArray(value) ? value : []).map(String))].filter((id) => allowed.has(id)).slice(0, 8);
}

function formatTimestamp(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

function extractJsonObject(raw) {
  let text = String(raw || '').trim();
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  try {
    const value = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    // fall through
  }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const value = JSON.parse(text.slice(start, end + 1));
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch {
      // fall through
    }
  }
  return null;
}

function normalizeSummary(raw, fallbackText = '') {
  const source = raw && typeof raw === 'object' ? raw : {};
  const stringList = (value, max = 12) => (Array.isArray(value) ? value : [])
    .map((item) => cleanText(item))
    .filter(Boolean)
    .slice(0, max);
  const sections = (Array.isArray(source.sections) ? source.sections : [])
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      start: cleanText(item.start),
      end: cleanText(item.end),
      title: cleanText(item.title) || '课堂片段',
      summary: cleanText(item.summary),
      evidence: stringList(item.evidence, 8),
    }))
    .filter((item) => item.summary)
    .slice(0, 16);
  const terms = (Array.isArray(source.terms) ? source.terms : [])
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      term: cleanText(item.term),
      explanation: cleanText(item.explanation),
    }))
    .filter((item) => item.term && item.explanation)
    .slice(0, 24);
  return {
    overview: cleanText(source.overview) || cleanText(fallbackText).slice(0, 1200) || '模型未返回摘要概览。',
    keyPoints: stringList(source.keyPoints, 16),
    sections,
    terms,
    questions: stringList(source.questions, 12),
    limitations: cleanText(source.limitations) || '',
  };
}

function parseTimestamp(value) {
  const parts = String(value ?? '').trim().split(':').map(Number);
  if (!parts.length || parts.some((part) => !Number.isFinite(part))) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function validateSummaryEvidence(summary, evidence, duration) {
  const items = Array.isArray(evidence) ? evidence : [];
  const byId = new Map(items.map((item) => [String(item.id), item]));
  const safeDuration = Math.max(0, Number(duration) || 0);
  const sections = [];
  for (const section of Array.isArray(summary?.sections) ? summary.sections : []) {
    const ids = [...new Set((section.evidence || []).map(String))].filter((id) => byId.has(id));
    let start = null;
    let end = null;
    if (ids.length) {
      for (const id of ids) {
        const item = byId.get(id);
        const itemStart = Math.max(0, Number(item.time) || 0);
        const itemEnd = Math.max(itemStart, Number(item.end ?? itemStart) || itemStart);
        start = start == null ? itemStart : Math.min(start, itemStart);
        end = end == null ? itemEnd : Math.max(end, itemEnd);
      }
    } else {
      start = parseTimestamp(section.start);
      end = parseTimestamp(section.end);
      if (start != null && end == null) end = start;
    }
    if (start == null) continue;
    if (safeDuration > 0) {
      start = Math.min(start, safeDuration);
      end = Math.min(end == null ? start : end, safeDuration);
    }
    if (end < start) end = start;
    sections.push({
      ...section,
      start: formatTimestamp(start),
      end: formatTimestamp(end),
      evidence: ids,
    });
  }
  sections.sort((a, b) => (parseTimestamp(a.start) || 0) - (parseTimestamp(b.start) || 0));
  return {
    ...summary,
    sections,
    evidence: items.map((item) => ({
      id: String(item.id),
      kind: item.kind,
      time: Number(item.time) || 0,
      end: Number(item.end ?? item.time) || 0,
      label: cleanText(item.label || ''),
    })),
  };
}

async function runFfmpeg(ffmpegPath, args, signal, timeoutMs = 10 * 60 * 1000) {
  if (signal?.aborted) throw createCancelledError('已取消生成摘要。');
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(ffmpegPath, ['-threads', '1', '-filter_threads', '1', ...args], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (error) {
      reject(new Error(`无法启动 ffmpeg：${error.message}`));
      return;
    }
    let stderr = '';
    let settled = false;
    let exited = false;
    child.once('exit', () => { exited = true; });
    child.once('close', () => { exited = true; });
    const finish = (error, { waitForExit = false } = {}) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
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
      }, PROCESS_KILL_GRACE_MS);
      if (typeof killTimer.unref === 'function') killTimer.unref();
      child.once('exit', done);
      child.once('close', done);
      try {
        child.kill('SIGTERM');
      } catch {
        done();
      }
    };
    const timer = setTimeout(() => {
      finish(new Error('处理视频超时。'), { waitForExit: true });
    }, timeoutMs);
    const onAbort = () => {
      finish(createCancelledError('已取消生成摘要。'), { waitForExit: true });
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    child.stderr?.on('data', (chunk) => {
      stderr = `${stderr}${chunk.toString('utf8')}`.slice(-200000);
    });
    child.on('error', (error) => finish(new Error(`无法启动 ffmpeg：${error.message}`)));
    child.on('close', (code) => {
      if (code !== 0) {
        const detail = stderr.trim().split(/\r?\n/).pop() || `退出码 ${code}`;
        finish(new Error(`ffmpeg 处理视频失败：${detail}`));
      } else {
        finish();
      }
    });
  });
}

async function runWhisperCli(cliPath, args, signal, timeoutMs = 60 * 60 * 1000) {
  if (signal?.aborted) throw createCancelledError('已取消生成摘要。');
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(cliPath, ['-t', '1', ...args], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (error) {
      reject(new Error(`无法启动本地语音识别：${error.message}`));
      return;
    }
    let stderr = '';
    let settled = false;
    let exited = false;
    child.once('exit', () => { exited = true; });
    child.once('close', () => { exited = true; });
    const finish = (error, { waitForExit = false } = {}) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      const settle = () => {
        if (error) reject(error);
        else resolve();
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
      }, PROCESS_KILL_GRACE_MS);
      if (typeof killTimer.unref === 'function') killTimer.unref();
      child.once('exit', done);
      child.once('close', done);
      try {
        child.kill('SIGTERM');
      } catch {
        done();
      }
    };
    const onAbort = () => {
      finish(createCancelledError('已取消生成摘要。'), { waitForExit: true });
    };
    const timer = setTimeout(() => {
      finish(new Error('本地语音识别超时。'), { waitForExit: true });
    }, timeoutMs);
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    child.stderr?.on('data', (chunk) => {
      stderr = `${stderr}${chunk.toString('utf8')}`.slice(-4000);
    });
    child.on('error', (error) => finish(new Error(`无法启动本地语音识别：${error.message}`)));
    child.on('close', (code) => {
      if (code !== 0) {
        const detail = stderr.trim().split(/\r?\n/).pop() || `退出码 ${code}`;
        finish(new Error(`本地语音识别失败：${detail}`));
      } else {
        finish();
      }
    });
  });
}

function recoverableAiOutput(error) {
  return ['AI_OUTPUT_TRUNCATED', 'AI_OUTPUT_INVALID'].includes(error?.code);
}

function fallbackStudyChunk(chunk, reason) {
  const groups = [];
  const groupSize = Math.max(1, Math.ceil(chunk.segments.length / 3));
  for (let index = 0; index < chunk.segments.length; index += groupSize) groups.push(chunk.segments.slice(index, index + groupSize));
  return {
    overview: chunk.segments[0]?.text.slice(0, 240) || '本块保留原始转写。',
    keyPointItems: chunk.segments.slice(0, 6).map((segment) => ({ text: truncate(segment.text, 180), evidence: [segment.id] })),
    sections: groups.map((segments) => ({
      title: `原始转写 ${formatTimestamp(segments[0].start)}–${formatTimestamp(segments[segments.length - 1].end)}`,
      summary: segments.map((segment) => segment.text).join('\n'),
      evidence: segments.map((segment) => segment.id),
    })),
    terms: [], questionItems: [], limitations: reason,
    degraded: true,
    degradedNodes: 1,
    fallbackKind: 'raw-transcript',
  };
}

function writeJsonAtomic(filePath, value, pretty = false) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(value, null, pretty ? 2 : 0), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporary, filePath);
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }); } catch { /* ignore */ }
    throw error;
  }
}

function compactStudyMerge(maps) {
  const merged = mergeStudyMaps(maps);
  const sections = [...merged.sections].sort((a, b) => Number(a.startMs || 0) - Number(b.startMs || 0));
  const groupSize = Math.max(1, Math.ceil(sections.length / 8));
  const grouped = [];
  for (let index = 0; index < sections.length; index += groupSize) {
    const group = sections.slice(index, index + groupSize);
    const first = group[0];
    const last = group[group.length - 1];
    grouped.push({
      title: first.title,
      summary: group.map((section) => section.summary).filter(Boolean).join('\n\n'),
      evidence: [...new Set(group.flatMap((section) => section.evidence || []))],
      start: first.start,
      end: last.end,
      startMs: first.startMs,
      endMs: last.endMs,
      verified: group.every((section) => section.verified !== false),
    });
  }
  const dedupe = (items, key) => {
    const result = new Map();
    for (const item of items) {
      const id = String(item[key] || '').trim();
      if (!id) continue;
      const previous = result.get(id);
      result.set(id, previous ? { ...previous, evidence: [...new Set([...previous.evidence, ...item.evidence])] } : item);
    }
    return [...result.values()];
  };
  merged.sections = grouped;
  merged.keyPointItems = dedupe(merged.keyPointItems, 'text').slice(0, 12);
  merged.keyPoints = merged.keyPointItems.map((item) => item.text);
  merged.questionItems = dedupe(merged.questionItems, 'question').slice(0, 6);
  if (!merged.questionItems.length) {
    merged.questionItems = merged.keyPointItems.slice(0, 6).map((item, index) => ({
      question: `请复述第 ${index + 1} 个知识要点及其课程依据。`,
      answer: item.text,
      evidence: item.evidence,
    }));
  }
  merged.questions = merged.questionItems.map((item) => item.question);
  merged.terms = dedupe(merged.terms, 'term').slice(0, 16);
  merged.overview = maps.length === 1
    ? maps[0].overview || '本课程已整理为带原文依据的复习笔记。'
    : `本课程按 ${grouped.length} 个复习章节整理，覆盖 ${sections.length} 个已核验的转写或画面片段。请结合章节与原文复习。`;
  merged.limitations = [...new Set([
    ...maps.map((item) => item.limitations).filter(Boolean),
    '内容较多，已按时间合并相关片段。',
  ])].join('；');
  merged.degraded = true;
  merged.fallbackKind = 'reduce-fallback';
  return merged;
}

class SummaryService {
  constructor({
    dataDir,
    settingsDir = dataDir,
    ffmpegPath,
    ffprobePath = null,
    getApiKey = () => '',
    setApiKey = () => {},
    repository = null,
    localAsrCli = '',
    localAsrModel = '',
    frameExtractor = null,
    probeDuration = ffprobeDuration,
  }) {
    if (!dataDir) throw new Error('SummaryService 缺少 dataDir。');
    if (!ffmpegPath) throw new Error('SummaryService 缺少 ffmpegPath。');
    this.dataDir = path.resolve(dataDir);
    this.ffmpegPath = ffmpegPath;
    this.ffprobePath = ffprobePath;
    this.getApiKey = getApiKey;
    this.setApiKey = setApiKey;
    this.repository = repository;
    this.localAsrCli = String(localAsrCli || '');
    this.localAsrModel = String(localAsrModel || '');
    this.frameExtractor = frameExtractor;
    this.probeDuration = probeDuration;
    this.settingsPath = path.join(settingsDir, 'summary-settings.json');
    this.cachePath = path.join(this.dataDir, 'summaries.json');
    this.workRoot = path.join(this.dataDir, 'summary-work');
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.workRoot, { recursive: true });
    this.settings = this._loadSettings();
    this.cache = this._loadCache();
    this.jobs = new Map();
    this._usageStorage = new AsyncLocalStorage();
    this.usageContext = null;
    this.gateway = new ModelGateway({
      getApiKey: (_provider, config) => this.getApiKey(config.capability || 'text'),
      onUsage: (record) => this._recordModelUsage(record),
    });
    this.transcription = new TranscriptionService({
      dataDir: this.dataDir,
      ffmpegPath: this.ffmpegPath,
      ffprobePath: this.ffprobePath,
      gateway: this.gateway,
      whisperCli: this.localAsrCli,
      whisperModel: this.localAsrModel,
    });
  }

  _recordModelUsage(record) {
    const context = this._usageStorage.getStore() || this.usageContext;
    if (!context) return;
    const usage = record.usage || {};
    const entry = {
      runId: context.runId,
      timestamp: new Date().toISOString(),
      phase: record.phase || record.capability || 'other',
      nodeId: record.nodeId || '',
      parentNodeId: record.parentNodeId || '',
      attempt: Math.max(1, Number(record.attempt) || 1),
      provider: record.provider,
      model: record.model,
      maxTokens: record.maxTokens,
      elapsedMs: Number(record.elapsedMs) || 0,
      finishReason: record.finishReason,
      promptTokens: Number(usage.prompt_tokens) || 0,
      completionTokens: Number(usage.completion_tokens) || 0,
      reasoningTokens: usage.completion_tokens_details?.reasoning_tokens == null ? null : Number(usage.completion_tokens_details.reasoning_tokens) || 0,
      answerTokens: usage.completion_tokens_details?.reasoning_tokens == null ? null : Math.max(0, (Number(usage.completion_tokens) || 0) - (Number(usage.completion_tokens_details.reasoning_tokens) || 0)),
      totalTokens: Number(usage.total_tokens) || 0,
      jsonMode: Boolean(record.jsonMode),
    };
    try {
      const target = context.filePath;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      try {
        const stat = fs.statSync(target);
        if (stat.size >= MODEL_METRICS_MAX_BYTES) {
          const rotated = `${target}.1`;
          try { fs.rmSync(rotated, { force: true }); } catch { /* ignore */ }
          fs.renameSync(target, rotated);
        }
      } catch (err) {
        if (err?.code !== 'ENOENT') { /* best-effort rotation */ }
      }
      fs.appendFileSync(target, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch {}
  }

  _loadSettings() {
    try {
      if (fs.existsSync(this.settingsPath)) {
        const raw = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8'));
        const source = raw && typeof raw === 'object' ? raw : {};
        const merged = { ...DEFAULT_SETTINGS, ...source };
        if (!source.textBaseUrl) merged.textBaseUrl = merged.baseUrl;
        if (!source.textModel) merged.textModel = merged.chatModel;
        if (!source.visionBaseUrl) merged.visionBaseUrl = merged.baseUrl;
        if (!source.visionModel) merged.visionModel = merged.chatModel;
        for (const key of ['chatModel', 'textModel', 'visionModel']) {
          if (['auto/qwen4-max', 'bailian/qwen4-max'].includes(merged[key])) merged[key] = DEFAULT_STUDY_MODEL;
        }
        if (!source.asrProvider) {
          const legacyModel = cleanText(merged.transcribeModel);
          if (!legacyModel) merged.asrProvider = 'none';
          else if (['local', 'whisper', 'whisper.cpp', '本地'].includes(legacyModel.toLowerCase())) merged.asrProvider = 'whisper.cpp';
          else {
            merged.asrProvider = 'openai-compatible';
            merged.asrBaseUrl = merged.baseUrl;
            merged.asrModel = legacyModel;
          }
        }
        return merged;
      }
    } catch {
      // ignore
    }
    return { ...DEFAULT_SETTINGS };
  }

  _saveSettings() {
    writeJsonAtomic(this.settingsPath, this.settings, true);
  }

  _loadCache() {
    try {
      if (fs.existsSync(this.cachePath)) {
        const raw = JSON.parse(fs.readFileSync(this.cachePath, 'utf8'));
        return raw && typeof raw === 'object' ? raw : {};
      }
    } catch {
      // ignore
    }
    return {};
  }

  _saveCache() {
    writeJsonAtomic(this.cachePath, this.cache, true);
  }

  getSettings() {
    return {
      ...this.settings,
      hasApiKey: ['text', 'vision', 'asr'].some((role) => Boolean(cleanText(this.getApiKey(role)))),
      hasTextApiKey: Boolean(cleanText(this.getApiKey('text'))),
      hasVisionApiKey: Boolean(cleanText(this.getApiKey('vision'))),
      hasAsrApiKey: Boolean(cleanText(this.getApiKey('asr'))),
    };
  }

  _providerConfig(role = 'text') {
    if (role === 'asr') {
      return {
        provider: this.settings.asrProvider || 'none',
        baseUrl: this.settings.asrBaseUrl,
        model: this.settings.asrModel,
        capability: 'asr',
        alignmentProvider: this.settings.textProvider,
        alignmentBaseUrl: this.settings.textBaseUrl,
        alignmentModel: this.settings.textModel,
      };
    }
    const prefix = role === 'vision' ? 'vision' : 'text';
    return {
      provider: this.settings[`${prefix}Provider`],
      baseUrl: this.settings[`${prefix}BaseUrl`],
      model: this.settings[`${prefix}Model`],
      capability: prefix,
    };
  }

  _configFingerprint() {
    return JSON.stringify({
      text: this._providerConfig('text'),
      vision: this._providerConfig('vision'),
      asr: this._providerConfig('asr'),
      visionEnabled: this.settings.visionEnabled,
      sceneDetect: this.settings.sceneDetect,
      maxFrames: this.settings.maxFrames,
      frameIntervalSec: this.settings.frameIntervalSec,
      promptVersion: this.settings.promptVersion,
      framePipeline: 'segmented-frames-v1',
      studyPipeline: 'map-reduce-v5.1',
      studyPrompt: this._studyPromptFingerprint(),
    });
  }

  saveSettings(patch = {}) {
    const next = { ...this.settings };
    if (patch.baseUrl !== undefined) {
      next.baseUrl = validateBaseUrl(patch.baseUrl);
      next.textBaseUrl = next.baseUrl;
      next.visionBaseUrl = next.baseUrl;
    }
    if (patch.chatModel !== undefined) {
      const model = cleanText(patch.chatModel);
      if (!model) throw new Error('请填写用于生成摘要的模型。');
      next.chatModel = model.slice(0, 160);
      next.textModel = next.chatModel;
      next.visionModel = next.chatModel;
    }
    for (const role of ['text', 'vision']) {
      const prefix = role;
      if (patch[`${prefix}Provider`] !== undefined) {
        next[`${prefix}Provider`] = normalizeProvider(patch[`${prefix}Provider`]);
        if (patch[`${prefix}BaseUrl`] === undefined) next[`${prefix}BaseUrl`] = DEFAULT_BASE_URLS[next[`${prefix}Provider`]];
      }
      if (patch[`${prefix}BaseUrl`] !== undefined) {
        next[`${prefix}BaseUrl`] = validateBaseUrl(patch[`${prefix}BaseUrl`], next[`${prefix}Provider`]);
      }
      if (patch[`${prefix}Model`] !== undefined) {
        const model = cleanText(patch[`${prefix}Model`]);
        if (!model && (role === 'text' || (patch.visionEnabled ?? next.visionEnabled))) throw new Error(role === 'text' ? '请填写文本总结模型。' : '请填写视觉理解模型。');
        next[`${prefix}Model`] = model.slice(0, 200);
      }
      if (patch[`${prefix}ApiKey`] !== undefined) this.setApiKey(String(patch[`${prefix}ApiKey`] || '').trim(), role);
    }
    if (patch.visionEnabled !== undefined) next.visionEnabled = Boolean(patch.visionEnabled);
    if (patch.sceneDetect !== undefined) next.sceneDetect = Boolean(patch.sceneDetect);
    if (patch.asrProvider !== undefined) {
      const provider = cleanText(patch.asrProvider);
      if (!['sensevoice', 'tinyasr', 'whisper.cpp', 'deepseek', 'deepseek-aligned', 'tinyasr-aligned', 'magpie', 'openai-compatible', 'none'].includes(provider)) throw new Error('不支持的语音转写提供方。');
      next.asrProvider = provider;
      if (patch.asrBaseUrl === undefined && ['deepseek', 'deepseek-aligned', 'tinyasr-aligned', 'magpie', 'openai-compatible'].includes(provider)) next.asrBaseUrl = DEFAULT_BASE_URLS[provider === 'deepseek-aligned' ? 'deepseek' : provider];
      if (provider === 'sensevoice') next.asrModel = 'sensevoice-small-int8';
      if (['tinyasr', 'tinyasr-aligned'].includes(provider)) next.asrModel = 'tinyasr-zh';
      if (provider === 'deepseek-aligned') next.asrModel = 'sensevoice-small-int8';
    }
    if (patch.asrBaseUrl !== undefined && ['deepseek', 'deepseek-aligned', 'tinyasr-aligned', 'magpie', 'openai-compatible'].includes(next.asrProvider)) {
      next.asrBaseUrl = validateBaseUrl(patch.asrBaseUrl, next.asrProvider === 'deepseek-aligned' ? 'deepseek' : next.asrProvider);
    }
    if (patch.asrModel !== undefined) next.asrModel = cleanText(patch.asrModel).slice(0, 200);
    if (patch.asrApiKey !== undefined) this.setApiKey(String(patch.asrApiKey || '').trim(), 'asr');
    if (patch.transcribeModel !== undefined) {
      const model = cleanText(patch.transcribeModel).slice(0, 160);
      next.transcribeModel = model;
      if (!model) {
        next.asrProvider = 'sensevoice';
        next.asrModel = 'sensevoice-small-int8';
      } else if (['local', 'whisper', 'whisper.cpp', '本地'].includes(model.toLowerCase())) {
        next.asrProvider = 'whisper.cpp';
      } else {
        next.asrProvider = 'openai-compatible';
        next.asrBaseUrl = next.baseUrl;
        next.asrModel = model;
      }
    }
    if (patch.maxFrames !== undefined) next.maxFrames = Math.max(6, Math.min(240, Math.round(Number(patch.maxFrames) || DEFAULT_SETTINGS.maxFrames)));
    if (patch.frameIntervalSec !== undefined) {
      const interval = Number(patch.frameIntervalSec);
      next.frameIntervalSec = Number.isFinite(interval) && interval > 0 ? Math.max(5, Math.min(1800, interval)) : 0;
    }
    if (patch.timeoutMs !== undefined) next.timeoutMs = Math.max(30000, Math.min(600000, Math.round(Number(patch.timeoutMs) || DEFAULT_SETTINGS.timeoutMs)));
    if (patch.apiKey !== undefined) {
      const key = String(patch.apiKey || '').trim();
      for (const role of ['text', 'vision', 'asr']) this.setApiKey(key, role);
    }
    this.settings = next;
    this._saveSettings();
    return this.getSettings();
  }

  _url(relativePath) {
    return `${validateBaseUrl(this.settings.baseUrl)}/${String(relativePath).replace(/^\/+/, '')}`;
  }

  _headers(extra = {}) {
    const headers = { Accept: 'application/json', ...extra };
    const key = cleanText(this.getApiKey());
    if (key) headers.Authorization = `Bearer ${key}`;
    return headers;
  }

  async _fetch(relativePath, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.max(5000, Number(this.settings.timeoutMs) || DEFAULT_SETTINGS.timeoutMs));
    const externalSignal = options.signal;
    const onAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) controller.abort();
      else externalSignal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      return await fetch(this._url(relativePath), {
        ...options,
        signal: controller.signal,
        headers: this._headers(options.headers || {}),
      });
    } catch (error) {
      if (externalSignal?.aborted) throw new Error('已取消生成摘要。');
      if (error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
        throw new Error('访问 LLM 服务超时，请检查服务是否运行或稍后重试。');
      }
      throw new Error(`无法连接 LLM 服务（${this.settings.baseUrl}）：${error.message}`);
    } finally {
      clearTimeout(timeout);
      externalSignal?.removeEventListener('abort', onAbort);
    }
  }

  async listModels(role = 'text') {
    return this.gateway.listModels(this._providerConfig(role), { timeoutMs: Math.min(30000, this.settings.timeoutMs) });
  }

  async testProvider(role = 'text') {
    const config = this._providerConfig(role);
    if (role === 'asr') {
      if (config.provider === 'none') return { ok: true, message: '当前未启用语音转写。' };
      if (['sensevoice', 'tinyasr', 'whisper.cpp'].includes(config.provider)) {
        const available = config.provider === 'sensevoice'
          ? Boolean(this.transcription._senseVoiceSidecar(config))
          : config.provider === 'tinyasr'
            ? Boolean(this.transcription._tinyAsrSidecar(config))
            : Boolean(this.localAsrCli && fs.existsSync(this.localAsrCli) && this.localAsrModel && fs.existsSync(this.localAsrModel));
        if (!available) throw new Error('本地识别模型尚未安装或配置完整。');
        if (!['sensevoice', 'tinyasr'].includes(config.provider)) {
          return { ok: true, message: '本地语音识别工具与模型已就绪。' };
        }
        const source = cleanText(process.env.BUCT_ASR_TEST_AUDIO);
        if (!source) return { ok: true, message: '本地语音识别工具与模型已就绪。' };
        if (!path.isAbsolute(source) || path.extname(source).toLowerCase() !== '.wav') {
          throw new Error('本地 ASR 验收音频必须是绝对路径的 WAV 文件。');
        }
        const inputSize = fs.statSync(source).size;
        if (inputSize <= 44 || inputSize > 20 * 1024 * 1024) {
          throw new Error('本地 ASR 验收音频必须是非空且不超过 20 MiB 的 WAV 文件。');
        }
        const workDir = fs.mkdtempSync(path.join(this.dataDir, 'asr-check-'));
        const target = path.join(workDir, 'check-input.wav');
        try {
          await runFfmpeg(this.ffmpegPath, [
            '-hide_banner', '-loglevel', 'error', '-y', '-ss', '8', '-t', '5',
            '-i', source, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', target,
          ], null, 30000);
          const result = await this.transcription.transcribe({
            inputPath: target, workDir, config, duration: 5, force: true,
          });
          if (!result.complete || !result.used) throw new Error('本地语音识别未能完整识别验收音频。');
          const expectedThreads = config.provider === 'tinyasr'
            ? (Number(config.numThreads) || 2)
            : resolveSenseVoiceThreads(config.numThreads);
          if (result.threads !== expectedThreads) {
            throw new Error(`本地语音识别线程数不符合要求：预期 ${expectedThreads}，实际 ${result.threads ?? '未知'}。`);
          }
          return {
            ok: true,
            message: `本地 ${config.provider === 'tinyasr' ? 'TinyASR' : 'SenseVoice'} 真实音频识别通过。`,
            engine: result.engine,
            timePrecision: result.timePrecision,
            threads: result.threads,
            segmentCount: result.segments.length,
          };
        } finally {
          fs.rmSync(workDir, { recursive: true, force: true });
        }
      }
      if (['deepseek-aligned', 'tinyasr-aligned'].includes(config.provider)) {
        const localReady = config.provider === 'tinyasr-aligned'
          ? this.transcription._tinyAsrSidecar(config)
          : this.transcription._senseVoiceSidecar(config);
        if (!localReady) throw new Error(`该模式还需要本地 ${config.provider === 'tinyasr-aligned' ? 'TinyASR' : 'SenseVoice'} 时间轴，请先下载本地模型。`);
      }
      const target = path.join(this.dataDir, 'asr-connection-test.wav');
      await runFfmpeg(this.ffmpegPath, [
        '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono',
        '-t', '0.5', '-c:a', 'pcm_s16le', target,
      ], null, 30000);
      try {
        const remoteConfig = ['deepseek-aligned', 'tinyasr-aligned'].includes(config.provider) ? { ...config, provider: 'deepseek', model: '' } : config;
        const result = await this.gateway.transcribe(remoteConfig, { filePath: target, timeoutMs: 30000 });
        return { ok: true, message: `语音转写服务连接成功${result.text ? '，已返回测试文本。' : '。'}` };
      } catch (error) {
        if (error.code === 'ASR_EMPTY_RESPONSE') return { ok: true, message: '语音转写服务连接成功；静音测试没有文本，属于预期结果。' };
        throw error;
      } finally {
        fs.rmSync(target, { force: true });
      }
    }
    let content = '请只回复 OK。';
    if (role === 'vision') {
      const target = path.join(this.dataDir, 'vision-connection-test.jpg');
      try {
        await runFfmpeg(this.ffmpegPath, [
          '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x2255cc:s=128x128:d=1',
          '-frames:v', '1', '-q:v', '2', target,
        ], null, 30000);
        content = [
          { type: 'text', text: '请只回复 OK。' },
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${fs.readFileSync(target).toString('base64')}` } },
        ];
      } finally {
        fs.rmSync(target, { force: true });
      }
    }
    const result = await this.gateway.chat(config, {
      messages: [{ role: 'user', content }], maxTokens: 256, temperature: 0, timeoutMs: 60000,
    });
    return { ok: true, message: `模型连接成功（${result.model}）。` };
  }

  async answerQuestion(options = {}) {
    const entry = this.getExportEntry(options.newId);
    const store = entry?.result?.meta?.metricsRunId && entry.workDir
      ? { runId: entry.result.meta.metricsRunId, filePath: path.join(entry.workDir, 'model-metrics.jsonl') }
      : null;
    if (!store) return this._answerQuestion(options);
    return this._usageStorage.run(store, () => this._answerQuestion(options));
  }

  async _answerQuestion({ newId, question, signal = null } = {}) {
    const id = String(newId || '');
    const query = cleanText(question);
    if (!query || query.length > 1000) throw new Error('请输入 1–1000 字的课程问题。');
    const entry = this.getExportEntry(id);
    let segments = Array.isArray(entry?.result?.transcript?.segments) && entry.result.transcript.segments.length
      ? entry.result.transcript.segments
      : (Array.isArray(entry?.result?.transcript?.chunks) && entry.result.transcript.chunks.length
        ? entry.result.transcript.chunks
        : null);
    if (!segments?.length) {
      const aiState = await this.repository?.getAiState?.(`summary:${id}`).catch(() => null);
      const repoTranscript = aiState?.data?.transcript;
      segments = Array.isArray(repoTranscript?.segments) && repoTranscript.segments.length
        ? repoTranscript.segments
        : (Array.isArray(repoTranscript?.chunks) && repoTranscript.chunks.length
          ? repoTranscript.chunks
          : []);
    }
    if (!segments.length) throw new Error('这节课还没有可检索的逐字稿，请先生成转写和复习文档。');
    const normalized = query.toLowerCase();
    const tokens = new Map();
    for (const text of normalized.match(/[a-z0-9_+-]{2,}/g) || []) tokens.set(text, Math.max(3, text.length));
    const stopWords = new Set(['什么', '怎么', '哪些', '为何', '为什么', '如何', '是否', '可以', '一下', '请问', '回答', '讲解', '课堂', '课程', '老师', '我们', '这个', '哪个', '对于', '就是', '如果', '因为', '所以', '进行', '属于', '要求', '规定', '需要', '应该', '这样', '那样', '得到', '问题', '内容']);
    const chineseQuery = normalized.replace(/[^\u4e00-\u9fff]/g, '')
      .replace(/(?:包括|包含)?(?:哪些|什么|有没有|是什么|怎么样|如何|吗|呢)+$/g, '');
    for (let length = Math.min(8, chineseQuery.length); length >= 3; length -= 1) {
      for (let start = 0; start + length <= chineseQuery.length; start += 1) {
        const text = chineseQuery.slice(start, start + length);
        if (!stopWords.has(text)) tokens.set(text, Math.max(tokens.get(text) || 0, length * length));
      }
    }
    const aliases = {
      积极要件: ['成立要件', '构成要件', '成立条件', '构成条件'],
      消极要件: ['成立要件', '不得留置', '成立条件'],
      实行: ['实现'],
      构成: ['成立'],
      要件: ['条件'],
    };
    if (segments.some((segment) => segment.text.includes('留置权'))) {
      aliases.积极要件.push('合法占有');
    }
    for (const [text, weight] of [...tokens]) {
      for (const [phrase, alternatives] of Object.entries(aliases)) {
        if (!text.includes(phrase)) continue;
        for (const alternative of alternatives) {
          const alias = text.replace(phrase, alternative);
          tokens.set(alias, Math.max(tokens.get(alias) || 0, Math.ceil(weight * 0.8)));
        }
      }
    }
    const weightedTokens = [...tokens].map(([text, weight]) => ({ text, weight }))
      .sort((a, b) => b.weight - a.weight || a.text.length - b.text.length).slice(0, 32);
    const ranked = segments.map((segment, index) => {
      const body = segment.text.toLowerCase();
      let score = 0;
      for (const token of weightedTokens) if (body.includes(token.text)) score += token.weight;
      if (body.includes(normalized)) score += 24;
      if (/(?:概述|几个问题|本讲结构)/.test(body) && /(?:第[一二三四五六七八九十]+[个章节部分]|一是|二是)/.test(body)) score *= 0.2;
      return { segment, index, score };
    }).filter((item) => item.score > 0).sort((a, b) => b.score - a.score || a.index - b.index).slice(0, 5);
    if (!ranked.length) throw new Error('没有在本课逐字稿中找到相关依据，请换一种问法或核对课程原文。');
    const selected = new Map();
    for (const item of ranked) {
      for (let index = Math.max(0, item.index - 1); index <= Math.min(segments.length - 1, item.index + 1); index += 1) {
        selected.set(index, segments[index]);
      }
    }
    const context = [...selected.values()];
    const allowed = new Set(context.map((item) => item.id));
    let result;
    try {
      result = await this.gateway.chat(this._providerConfig('text'), {
        messages: [
          { role: 'system', content: '你是课程原文问答助手。只依据给定片段回答，不知道就说不知道。输出 JSON：{"answer":"简明中文回答","evidence":["T001"]}。证据只能使用输入片段中实际支持答案的编号。' },
          { role: 'user', content: `问题：${query}\n\n课程片段：\n${context.map((item) => `${item.id} ${item.text}`).join('\n')}` },
        ],
        maxTokens: STUDY_BUDGETS.qa, temperature: 0.1, json: true, signal, phase: 'qa', nodeId: id, timeoutMs: this.settings.timeoutMs,
      });
    } catch (error) {
      if (!recoverableAiOutput(error)) throw error;
      result = null;
    }
    const parsed = result ? extractJsonObject(result.text) : null;
    const evidence = parsed ? evidenceIdsForAnswer(parsed.evidence, allowed) : [];
    if (!parsed?.answer || !evidence.length) {
      const sources = ranked.map((item) => item.segment);
      return {
        answer: `依据课程原文：\n${truncate(sources.map((item) => `${item.id} ${item.text}`).join('\n'), 1600)}`,
        evidence: sources.map((item) => item.id),
        sources,
        extractive: true,
      };
    }
    return { answer: cleanText(parsed.answer), evidence, sources: context.filter((item) => evidence.includes(item.id)) };
  }

  async _chat(messages, { maxTokens = 2000, signal = null, temperature = 0.2, role = 'vision', json = false, phase = '', nodeId = '', parentNodeId = '', attempt = 1 } = {}) {
    const result = await this.gateway.chat(this._providerConfig(role), {
      messages,
      maxTokens,
      temperature,
      json,
      signal,
      phase,
      nodeId,
      parentNodeId,
      attempt,
      timeoutMs: this.settings.timeoutMs,
    });
    return result.text;
  }

  _workDirFor(newId) {
    const safeId = String(newId || 'summary').replace(/[^0-9a-zA-Z_-]/g, '_').slice(0, 80) || 'summary';
    const key = typeof newId === 'object' && newId?.key ? newId.key : safeId;
    const dir = path.join(this.workRoot, key);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  async _extractOnlineFrames(inputPath, workDir, duration, signal, onProgress, { force = false } = {}) {
    const declared = isLoopbackHttpUrl(inputPath)
      ? [{ index: 0, url: String(inputPath), declaredDuration: Math.max(0, Number(duration) || 0) }]
      : readOnlineTimeline(inputPath);
    const parts = [];
    for (const part of declared) {
      let partDuration = part.declaredDuration;
      try {
        const probed = await this.probeDuration(part.url, this.ffprobePath);
        if (probed > 0) partDuration = probed;
      } catch {
        // The playlist duration is the fallback when a probe is unavailable.
      }
      parts.push({ ...part, duration: partDuration });
    }
    const timelineKey = crypto.createHash('sha256').update(JSON.stringify(parts.map((part) => ({
      index: part.index, duration: part.duration,
    })))).digest('hex');
    const totalMs = parts.reduce((sum, part) => sum + part.duration * 1000, 0);
    if (!totalMs) throw new Error('在线媒体没有可分析的有效时长。');
    const maxFrames = Math.max(6, Math.min(240, Number(this.settings.maxFrames) || 36));
    const configuredInterval = Number(this.settings.frameIntervalSec) || 0;
    const desired = configuredInterval > 0
      ? Math.min(maxFrames, Math.max(1, Math.ceil(totalMs / (configuredInterval * 1000))))
      : Math.min(maxFrames, Math.max(4, Math.ceil(totalMs / 120000)));
    const interval = totalMs / desired / 1000;
    const framesDir = path.join(workDir, 'frames');
    fs.mkdirSync(framesDir, { recursive: true });
    const manifestPath = path.join(workDir, 'frames.json');
    if (!force && fs.existsSync(manifestPath)) {
      try {
        const cached = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (cached.strategy === 'segmented-v1' && cached.timelineKey === timelineKey
          && cached.maxFrames === maxFrames && cached.configuredInterval === configuredInterval
          && Array.isArray(cached.frames) && cached.frames.length
          && cached.frames.every((frame) => fs.existsSync(frame.path))) {
          onProgress?.({ phase: 'frames', progress: 0.12, message: '已复用按分段抽取的课堂画面。' });
          return { frames: cached.frames, interval: Number(cached.interval) || interval, duration: totalMs / 1000 };
        }
      } catch {
        // Invalid or older cache formats are rebuilt from the media timeline.
      }
    }
    if (force) fs.rmSync(framesDir, { recursive: true, force: true });
    fs.mkdirSync(framesDir, { recursive: true });
    for (const name of fs.readdirSync(framesDir)) {
      if (/^frame-\d+\.jpg$/i.test(name)) fs.rmSync(path.join(framesDir, name), { force: true });
    }
    const partialPath = path.join(workDir, 'frames-partial.json');
    let partial = { timelineKey, frames: [] };
    if (!force && fs.existsSync(partialPath)) {
      try {
        const cached = JSON.parse(fs.readFileSync(partialPath, 'utf8'));
        if (cached.timelineKey === timelineKey && Array.isArray(cached.frames)) partial = cached;
      } catch {
        partial = { timelineKey, frames: [] };
      }
    }
    const samples = [];
    for (let index = 0; index < desired; index += 1) {
      const positionMs = Math.min(totalMs - 1, Math.round((index + 0.5) * totalMs / desired));
      const mapped = resolveMediaTimestamp(parts, positionMs);
      const outputPath = path.join(framesDir, `sample-${String(index).padStart(3, '0')}.jpg`);
      samples.push({ positionMs, mapped, outputPath });
    }
    const completed = [];
    for (let index = 0; index < samples.length; index += 1) {
      if (signal?.aborted) throw new Error('已取消生成摘要。');
      const { positionMs, mapped, outputPath } = samples[index];
      const previous = partial.frames[index];
      let saved = null;
      if (previous && previous.positionMs === positionMs && previous.path === outputPath && fs.existsSync(outputPath)) {
        const digest = crypto.createHash('sha256').update(fs.readFileSync(outputPath)).digest('hex');
        if (digest === previous.sha256) saved = previous;
      }
      if (!saved) {
        const localMs = Math.max(0, mapped.partPositionMs);
        const inputSeekMs = Math.max(0, localMs - 2000);
        onProgress?.({
          phase: 'frames',
          progress: 0.08 + 0.1 * index / samples.length,
          message: `正在提取关键画面 ${index + 1}/${samples.length}（第 ${mapped.partIndex + 1} 段）…`,
        });
        const extract = this.frameExtractor || runFfmpeg;
        await extract(this.ffmpegPath, [
          '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
          '-seekable', '1', '-multiple_requests', '1', '-rw_timeout', '30000000',
          '-ss', (inputSeekMs / 1000).toFixed(3), '-accurate_seek',
          '-i', mapped.part.url,
          '-ss', ((localMs - inputSeekMs) / 1000).toFixed(3),
          '-map', '0:v:0', '-an', '-sn', '-dn',
          '-vf', 'scale=1280:-2', '-frames:v', '1', '-q:v', '4', outputPath,
        ], signal, 60000);
        const data = fs.readFileSync(outputPath);
        if (!data.length) throw new Error(`第 ${index + 1} 张课堂画面为空。`);
        saved = {
          path: outputPath,
          time: positionMs / 1000,
          partIndex: mapped.partIndex,
          partPositionMs: mapped.partPositionMs,
          positionMs,
          sha256: crypto.createHash('sha256').update(data).digest('hex'),
        };
        partial.frames[index] = saved;
        writeJsonAtomic(partialPath, partial);
      }
      completed.push(saved);
    }
    const seen = new Set();
    const frames = [];
    for (const frame of completed) {
      if (seen.has(frame.sha256)) continue;
      seen.add(frame.sha256);
      frames.push({
        path: frame.path,
        time: frame.time,
        partIndex: frame.partIndex,
        partPositionMs: frame.partPositionMs,
        id: `F${String(frames.length + 1).padStart(3, '0')}`,
      });
    }
    for (let index = 0; index < frames.length; index += 1) {
      frames[index].end = index + 1 < frames.length ? frames[index + 1].time : totalMs / 1000;
    }
    writeJsonAtomic(manifestPath, {
      strategy: 'segmented-v1', timelineKey, maxFrames, configuredInterval,
      duration: totalMs / 1000, interval, sampledFrameCount: samples.length, frames,
    });
    fs.rmSync(partialPath, { force: true });
    onProgress?.({
      phase: 'frames', progress: 0.12,
      message: `已取得 ${frames.length} 张不同画面，覆盖 ${parts.length} 个分段。`,
    });
    return { frames, interval, duration: totalMs / 1000 };
  }

  async _extractFrames(inputPath, workDir, duration, signal, onProgress, { force = false } = {}) {
    if (/\.ffconcat$/i.test(String(inputPath || '')) || isLoopbackHttpUrl(inputPath)) {
      return this._extractOnlineFrames(inputPath, workDir, duration, signal, onProgress, { force });
    }
    const framesDir = path.join(workDir, 'frames');
    fs.mkdirSync(framesDir, { recursive: true });
    const maxFrames = Math.max(6, Math.min(240, Number(this.settings.maxFrames) || 36));
    const configuredInterval = Number(this.settings.frameIntervalSec) || 0;
    const sceneDetect = this.settings.sceneDetect !== false;
    const manifestPath = path.join(workDir, 'frames.json');
    if (!force && fs.existsSync(manifestPath)) {
      try {
        const existing = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (existing.maxFrames === maxFrames && existing.configuredInterval === configuredInterval
          && existing.sceneDetect === sceneDetect
          && Number(existing.duration) === Number(duration)
          && Array.isArray(existing.frames)
          && existing.frames.length
          && existing.frames.every((frame) => fs.existsSync(frame.path))) {
          onProgress?.({ phase: 'frames', progress: 0.12, message: '已复用上次抽取的关键画面。' });
          return {
            frames: existing.frames.map((frame, index) => ({
              ...frame,
              id: frame.id || `F${String(index + 1).padStart(3, '0')}`,
              end: frame.end ?? Math.min(Number(duration) || 0, (index + 1) * (Number(existing.interval) || 1)),
            })),
            interval: Number(existing.interval) || 1,
          };
        }
      } catch {
        // A corrupt manifest falls through to a fresh extraction.
      }
    }
    let interval = Number(this.settings.frameIntervalSec) || 0;
    if (!interval) {
      const effectiveDuration = duration > 0 ? duration : 600;
      const desired = Math.min(maxFrames, Math.max(4, Math.ceil(effectiveDuration / 120)));
      interval = Math.max(1, effectiveDuration / desired);
    }
    const fps = interval <= 1 ? 1 : `1/${interval.toFixed(4)}`;
    onProgress?.({ phase: 'frames', progress: 0.12, message: sceneDetect ? '正在按场景变化抽取并去除重复画面…' : '正在抽取课堂关键画面…' });
    fs.rmSync(framesDir, { recursive: true, force: true });
    fs.mkdirSync(framesDir, { recursive: true });
    let stderr = '';
    const extract = async (filter) => {
      const output = await runFfmpeg(this.ffmpegPath, [
        '-hide_banner', '-loglevel', 'info', '-nostats', '-y',
        ...mediaInputArguments(inputPath),
        '-vf', filter,
        '-q:v', '4',
        '-frames:v', String(maxFrames),
        path.join(framesDir, 'frame-%03d.jpg'),
      ], signal);
      stderr = output.stderr || '';
      return fs.readdirSync(framesDir).filter((name) => /^frame-\d+\.jpg$/i.test(name)).sort();
    };
    let files = [];
    if (sceneDetect) {
      try {
        files = await extract("select='gt(scene,0.16)',mpdecimate=hi=64*12:lo=64*5:frac=0.33,scale=1280:-2,showinfo");
      } catch (error) {
        if (signal?.aborted) throw error;
      }
      if (files.length < 2) {
        fs.rmSync(framesDir, { recursive: true, force: true });
        fs.mkdirSync(framesDir, { recursive: true });
        files = [];
      }
    }
    if (!sceneDetect || files.length < 2) files = await extract(`fps=${fps},scale=1280:-2,showinfo`);
    const ptsTimes = [...stderr.matchAll(/pts_time:([0-9.]+)/g)].map((match) => Number(match[1])).filter(Number.isFinite);
    const frames = files.map((name, index) => {
      const time = Number.isFinite(ptsTimes[index]) ? ptsTimes[index] : index * interval;
      const nextTime = Number.isFinite(ptsTimes[index + 1]) ? ptsTimes[index + 1] : Math.min(duration || time + interval, time + interval);
      return {
        path: path.join(framesDir, name),
        id: `F${String(index + 1).padStart(3, '0')}`,
        time,
        end: Math.max(time, Math.min(Number(duration) || nextTime, nextTime)),
      };
    });
    try {
      writeJsonAtomic(manifestPath, {
        maxFrames,
        configuredInterval,
        sceneDetect,
        duration,
        interval,
        frames,
      });
    } catch {
      // Caching is best-effort; extraction already succeeded.
    }
    return { frames, interval };
  }

  async _extractAudioChunks(inputPath, workDir, signal) {
    const audioDir = path.join(workDir, 'audio');
    fs.mkdirSync(audioDir, { recursive: true });
    await runFfmpeg(this.ffmpegPath, [
      '-hide_banner', '-loglevel', 'error', '-y',
      ...mediaInputArguments(inputPath),
      '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '48k',
      '-f', 'segment', '-segment_time', '1200', '-reset_timestamps', '1',
      path.join(audioDir, 'chunk-%03d.mp3'),
    ], signal);
    return fs.readdirSync(audioDir)
      .filter((name) => /^chunk-\d+\.mp3$/i.test(name))
      .sort()
      .map((name, index) => ({ path: path.join(audioDir, name), offset: index * 1200 }));
  }

  async _transcribeLocal(inputPath, workDir, signal, onProgress, { force = false } = {}) {
    const modelLabel = 'local:whisper.cpp';
    const cachePath = path.join(workDir, 'transcript.json');
    if (!force && fs.existsSync(cachePath)) {
      try {
        const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
        if (cached?.model === modelLabel && cached.used) return cached;
      } catch {
        // regenerate
      }
    }
    if (!this.localAsrCli || !fs.existsSync(this.localAsrCli) || !this.localAsrModel || !fs.existsSync(this.localAsrModel)) {
      return {
        text: '',
        used: false,
        reason: '未安装本地 Whisper 可执行文件或模型；可在设置中改用已配置的远程转写模型。',
      };
    }
    onProgress?.({ phase: 'audio', progress: 0.16, message: '正在用本地 Whisper 转写课堂音频…' });
    const audioDir = path.join(workDir, 'audio-wav');
    fs.rmSync(audioDir, { recursive: true, force: true });
    fs.mkdirSync(audioDir, { recursive: true });
    try {
      await runFfmpeg(this.ffmpegPath, [
        '-hide_banner', '-loglevel', 'error', '-y',
        ...mediaInputArguments(inputPath),
        '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le',
        '-f', 'segment', '-segment_time', '1200', '-reset_timestamps', '1',
        path.join(audioDir, 'chunk-%03d.wav'),
      ], signal);
    } catch (error) {
      return { text: '', used: false, reason: `音频提取失败：${error.message}` };
    }
    const files = fs.readdirSync(audioDir).filter((name) => /^chunk-\d+\.wav$/i.test(name)).sort();
    if (!files.length) return { text: '', used: false, reason: '没有从视频中提取到音频。' };
    const parts = [];
    const transcriptChunks = [];
    let failedReason = '';
    for (let index = 0; index < files.length; index += 1) {
      if (signal?.aborted) throw new Error('已取消生成摘要。');
      const wavPath = path.join(audioDir, files[index]);
      const outBase = path.join(workDir, `whisper-${String(index).padStart(3, '0')}`);
      onProgress?.({
        phase: 'audio',
        progress: 0.16 + 0.24 * (index / Math.max(1, files.length)),
        message: `本地转写 ${index + 1}/${files.length}…`,
      });
      try {
        await runWhisperCli(this.localAsrCli, [
          '-m', this.localAsrModel,
          '-f', wavPath,
          '-l', 'zh',
          '-t', '1',
          '-oj',
          '-of', outBase,
        ], signal);
        const parsed = JSON.parse(fs.readFileSync(`${outBase}.json`, 'utf8'));
        const segments = Array.isArray(parsed.transcription) ? parsed.transcription : [];
        const offsetMs = index * 1200 * 1000;
        const text = cleanText(segments.map((item) => cleanText(item.text)).join(' '));
        if (text) {
          parts.push(`[${formatTimestamp(index * 1200)} 起]\n${text}`);
          transcriptChunks.push({
            id: `T${String(transcriptChunks.length + 1).padStart(3, '0')}`,
            start: index * 1200,
            end: (index + 1) * 1200,
            text,
            segments: segments.slice(0, 200).map((segment) => ({
              start: (offsetMs + (Number(segment.offsets?.from) || 0)) / 1000,
              end: (offsetMs + (Number(segment.offsets?.to) || 0)) / 1000,
              text: cleanText(segment.text),
            })),
          });
        }
      } catch (error) {
        if (signal?.aborted) throw error;
        failedReason = error.message;
        break;
      }
    }
    if (failedReason && !parts.length) return { text: '', used: false, reason: failedReason };
    const result = {
      text: parts.join('\n\n'),
      used: parts.length > 0,
      reason: failedReason || (parts.length ? '' : '本地转写没有返回文本。'),
      model: modelLabel,
      chunks: transcriptChunks,
    };
    if (!failedReason && result.used) {
      writeJsonAtomic(cachePath, result);
      fs.rmSync(audioDir, { recursive: true, force: true });
    }
    return result;
  }

  async _transcribe(inputPath, workDir, signal, onProgress, { force = false, duration = 0, onStreamExpired = null, cacheFree = false } = {}) {
    try {
      return await this.transcription.transcribe({
        inputPath,
        workDir,
        config: this._providerConfig('asr'),
        duration,
        signal,
        onProgress,
        force,
        onStreamExpired,
        cacheFree,
      });
    } catch (error) {
      if (signal?.aborted || error.code === 'AI_CANCELLED') throw error;
      return {
        text: '', used: false, complete: false, reason: error.message,
        model: this.settings.asrModel, segments: [], chunks: [], timePrecision: 'chunk',
      };
    }
  }

  async _describeFrames(frames, context, signal, onProgress, workDir, { force = false } = {}) {
    if (!frames.length) return [];
    const batches = [];
    for (let index = 0; index < frames.length; index += 4) batches.push(frames.slice(index, index + 4));
    const cachePath = path.join(workDir, 'vision-notes.json');
    const vision = this._providerConfig('vision');
    const cacheKey = `vision-v2|${vision.provider}|${vision.baseUrl}|${vision.model}|${frames.map((frame) => `${frame.id}:${frame.time}:${frame.path}`).join('|')}`;
    let cachedNotes = [];
    let partialNotes = {};
    if (!force && fs.existsSync(cachePath)) {
      try {
        const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
        if (cached?.cacheKey === cacheKey && Array.isArray(cached.notes)) {
          cachedNotes = cached.notes;
          partialNotes = cached.partialNotes && typeof cached.partialNotes === 'object' ? cached.partialNotes : {};
        }
      } catch {
        cachedNotes = [];
        partialNotes = {};
      }
    }
    const persist = () => {
      try {
        writeJsonAtomic(cachePath, { cacheKey, notes: cachedNotes, partialNotes });
      } catch {
        // Stage cache is best-effort.
      }
    };
    const describe = async (batch, retry = false) => {
      if (signal?.aborted) throw new Error('已取消生成摘要。');
      const completed = batch.map((frame) => partialNotes[frame.id]).filter(Boolean);
      if (completed.length === batch.length) return completed;
      const remaining = batch.filter((frame) => !partialNotes[frame.id]);
      if (remaining.length !== batch.length) {
        for (const frame of remaining) await describe([frame]);
        return batch.map((frame) => partialNotes[frame.id]);
      }
      const imageParts = batch.map((frame) => ({
        type: 'image_url',
        image_url: { url: `data:image/jpeg;base64,${fs.readFileSync(frame.path).toString('base64')}` },
      }));
      const timeList = batch.map((frame) => `${frame.id} @ ${formatTimestamp(frame.time)}`).join('、');
      try {
        const response = await this._chat([
          {
            role: 'system',
            content: '你是一名严谨的课堂视频分析助手。只依据截图内容，不得编造画面之外的讲解。优先抄录课件标题、定义、公式、例题和作业要求，再概括画面主题。使用简体中文。',
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: [
                  `课程：${context.title || '未命名课程'}`,
                  `截图证据编号与时间点：${timeList}`,
                  '每帧用证据编号开头，不超过160个汉字；保留有助于复习的可见文字，不描述无关装饰，不输出分析过程。信息不足就如实说明。',
                ].join('\n'),
              },
              ...imageParts,
            ],
          },
        ], { maxTokens: retry ? STUDY_BUDGETS.vision : Math.max(4096, batch.length * 2048), signal, temperature: 0.1, phase: 'vision', nodeId: batch.map((frame) => frame.id).join('-'), attempt: retry ? 2 : 1 });
        if (batch.length === 1) {
          const frame = batch[0];
          partialNotes[frame.id] = `【画面 ${formatTimestamp(frame.time)}｜证据 ${frame.id}】\n${cleanText(response)}`;
          persist();
          return [partialNotes[frame.id]];
        }
        return [`【画面 ${formatTimestamp(batch[0].time)} - ${formatTimestamp(batch[batch.length - 1].time)}｜证据 ${batch[0].id}-${batch[batch.length - 1].id}】\n${cleanText(response)}`];
      } catch (error) {
        if (!recoverableAiOutput(error)) throw error;
        if (batch.length === 1 && !retry) return describe(batch, true);
        if (batch.length === 1) throw error;
        const middle = Math.ceil(batch.length / 2);
        const left = await describe(batch.slice(0, middle));
        const right = await describe(batch.slice(middle));
        return [...left, ...right];
      }
    };
    for (let index = 0; index < batches.length; index += 1) {
      if (cachedNotes[index]) continue;
      if (signal?.aborted) throw new Error('已取消生成摘要。');
      onProgress?.({
        phase: 'vision',
        progress: 0.4 + 0.42 * (index / Math.max(1, batches.length)),
        message: `正在理解课堂画面 ${index + 1}/${batches.length}…`,
      });
      const parts = await describe(batches[index]);
      const batch = batches[index];
      const alreadyWrapped = parts.length > 0 && parts.every((part) => String(part).startsWith('【画面 '));
      cachedNotes[index] = alreadyWrapped
        ? parts.join('\n\n')
        : `【画面 ${formatTimestamp(batch[0].time)} - ${formatTimestamp(batch[batch.length - 1].time)}｜证据 ${batch[0].id}-${batch[batch.length - 1].id}】\n${parts.join('\n\n')}`;
      persist();
    }
    if (batches.every((_batch, index) => cachedNotes[index])) {
      onProgress?.({ phase: 'vision', progress: 0.82, message: '课堂画面笔记已保存，可断点复用。' });
    }
    return cachedNotes.slice(0, batches.length);
  }

  async _chatJson(messages, options = {}) {
    const request = async (input, attempt = options.attempt || 1) => this._chat(input, { ...options, role: 'text', json: true, attempt });
    const raw = await request(messages);
    const parsed = extractJsonObject(raw);
    if (parsed) return { parsed, raw };
    const repaired = await request([
      { role: 'system', content: '你是 JSON 修复器。只返回一个合法 JSON 对象，不要输出解释。保留原文事实和证据编号。' },
      { role: 'user', content: `${options.schema || this._studyPrompt(false)}\n允许的证据编号：${(options.evidenceIds || []).slice(0, 80).join('、') || '（无）'}\n请把以下内容修复为符合上述 Schema 的 JSON 对象，保留原文事实，只能使用允许的证据编号：\n${truncate(raw, 16000)}` },
    ], 2);
    const repairedParsed = extractJsonObject(repaired);
    if (!repairedParsed) {
      const error = new Error('模型连续两次未返回有效的结构化学习文档。');
      error.code = 'AI_OUTPUT_INVALID';
      throw error;
    }
    return { parsed: repairedParsed, raw: repaired };
  }

  _studyPromptFingerprint() {
    return crypto.createHash('sha256').update(`${this._studyPrompt(false)}\n${this._studyPrompt(true)}`).digest('hex').slice(0, 16);
  }

  _studyPrompt(final = false) {
    return [
      '你是严谨的课程复习助手，只能依据提供的转写和画面笔记，不得补充外部知识。',
      '转写中的 T 编号和画面中的 F 编号是证据；所有知识点、章节、术语和自测题必须引用至少一个真实编号。',
      '输出单个 JSON 对象，字段为 overview、keyPointItems、sections、terms、questionItems、limitations。',
      '结构示例：{"overview":"","keyPointItems":[{"text":"要点","evidence":["T001"]}],"sections":[{"title":"章节","summary":"讲解内容","evidence":["T001"]}],"terms":[{"term":"术语","explanation":"解释","evidence":["T001"]}],"questionItems":[{"question":"问题","answer":"答案","evidence":["T001"]}],"limitations":"信息缺口"}',
      '不要输出 start/end 时间，程序会依据证据计算。保留定义、公式、推理步骤、典型例题和易错点，去除寒暄与重复。',
      final ? '请全局归并去重，按真实知识推进组织章节，不为了凑数拆分或合并主题。overview 说明课程主线；章节保留重要定义、条件、法条/公式、例子和易错点。不同录播分段即使内容重复，也保留各自的时间证据。自测题覆盖关键难点并附答案与证据，数量由内容需要决定。' : '只整理本块内容，不要概括未提供的其他片段。根据实际知识推进决定章节数量，保留定义、适用条件、法条/公式、推理步骤、例题和易错点。优先形成对复习有帮助的要点与自测，不要机械压缩成固定数量。',
    ].join('\n');
  }

  async _mapStudyChunk(chunk, notes, evidence, context, signal, workDir, index, { force = false, transcriptFingerprint = '' } = {}) {
    const cachePath = path.join(workDir, 'study-map.json');
    let cached = [];
    const textConfig = this._providerConfig('text');
    const notesFingerprint = crypto.createHash('sha256').update(JSON.stringify(notes || [])).digest('hex').slice(0, 16);
    const transcriptKey = transcriptFingerprint || crypto.createHash('sha256').update(JSON.stringify([chunk.id, chunk.startMs, chunk.endMs, chunk.text])).digest('hex');
    const cacheKey = `map-reduce-v5|${this._studyPromptFingerprint()}|${transcriptKey}|${this.settings.promptVersion}|${textConfig.provider}|${textConfig.baseUrl}|${textConfig.model}|${notesFingerprint}`;
    if (!force && fs.existsSync(cachePath)) {
      try {
        const data = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
        if (data.cacheKey === cacheKey && Array.isArray(data.maps)) cached = data.maps;
      } catch { cached = []; }
    }
    if (cached[index]?.sections?.length) return cached[index];
    const mapInput = buildStudyMapInput({ chunk, notes, evidence, context });
    let parsed;
    try {
      ({ parsed } = await this._chatJson([
        { role: 'system', content: this._studyPrompt(false) },
        { role: 'user', content: JSON.stringify(mapInput) },
      ], { maxTokens: STUDY_BUDGETS.map, temperature: 0.1, signal, phase: 'map', nodeId: chunk.id, evidenceIds: mapInput.evidence.map((item) => item.id) }));
    } catch (error) {
      if (!recoverableAiOutput(error)) throw error;
      parsed = fallbackStudyChunk(chunk, '本块模型输出截断，已保留原始转写，未完成二次概括。');
    }
    const normalized = normalizeStudySummary(parsed);
    let validated = validateStudyEvidence(normalized, evidence, 0, { strict: true });
    if (!validated.sections.length) {
      const fallback = fallbackStudyChunk(chunk, '模型没有提供带有效证据的章节，已保留原始转写。');
      validated = validateStudyEvidence(normalizeStudySummary({
        ...fallback,
        overview: validated.overview || fallback.overview,
        keyPointItems: validated.keyPointItems.length ? validated.keyPointItems : fallback.keyPointItems,
        questionItems: validated.questionItems,
        terms: validated.terms,
        limitations: [validated.limitations, fallback.limitations].filter(Boolean).join('；'),
      }), evidence, 0, { strict: true });
    }
    delete validated.evidence;
    cached[index] = validated;
    writeJsonAtomic(cachePath, { cacheKey, maps: cached });
    return validated;
  }

  async _reduceStudyGroup(maps, context, signal, { final = false, workDir = null, force = false, retry = false, allowSplit = true, fromSplit = false, parentNodeId = '' } = {}) {
    const cacheKey = crypto.createHash('sha256').update(JSON.stringify({
      version: 'reduce-v2', final, config: this._providerConfig('text'),
      prompt: this._studyPrompt(final), budgets: STUDY_BUDGETS, maps,
    })).digest('hex');
    const nodeId = `R${cacheKey.slice(0, 12)}`;
    const cachePath = workDir ? path.join(workDir, 'study-reduce', `${nodeId}.json`) : null;
    const merged = mergeStudyMaps(maps);
    if (cachePath && !force && fs.existsSync(cachePath)) {
      try {
        const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
        if (cached.cacheKey === cacheKey && cached.result) {
          if (!cached.result.degraded) return cached.result;
          if (!retry) {
            if (!merged.degraded && cached.retryCount !== 1) {
              return this._reduceStudyGroup(maps, context, signal, { final, workDir, force: false, retry: true, allowSplit, parentNodeId });
            }
            return cached.result;
          }
        }
      } catch {}
    }
    const save = (result) => {
      if (cachePath) {
        fs.mkdirSync(path.dirname(cachePath), { recursive: true });
        writeJsonAtomic(cachePath, { cacheKey, nodeId, parentNodeId, retryCount: retry ? 1 : 0, result });
      }
      return result;
    };
    if (fromSplit && maps.length === 1) return save(normalizeStudySummary(maps[0]));
    try {
      const { parsed } = await this._chatJson([
        { role: 'system', content: this._studyPrompt(final) },
        { role: 'user', content: JSON.stringify({
          task: final ? 'final-reduce' : 'reduce',
          course: { title: context.title || '', courseName: context.courseName || '', teacher: context.teacher || '' },
          courseOutline: context.outline || [],
          input: {
            overview: merged.overview,
            keyPointItems: merged.keyPointItems,
            sections: merged.sections,
            terms: merged.terms,
            questionItems: merged.questionItems,
          },
        }) },
      ], { maxTokens: retry ? (final ? 65536 : 32768) : (final ? STUDY_BUDGETS.final : STUDY_BUDGETS.reduce), temperature: 0.1, signal, phase: final ? 'reduce-final' : 'reduce', nodeId, parentNodeId, attempt: retry ? 2 : 1, schema: this._studyPrompt(final), evidenceIds: [...new Set(maps.flatMap((map) => [map.sections, map.keyPointItems, map.questionItems, map.terms].flatMap((items) => (items || []).flatMap((item) => item.evidence || []))))] });
      return save(normalizeStudySummary({
        ...parsed,
        degraded: merged.degraded,
        degradedNodes: merged.degradedNodes,
        fallbackKind: merged.fallbackKind,
        recoveredFromTruncation: retry || merged.recoveredFromTruncation,
      }, final ? '' : merged.overview));
    } catch (error) {
      if (!recoverableAiOutput(error)) throw error;
      if (retry && allowSplit && maps.length >= 2 && maps.length <= 4) {
        const middle = Math.ceil(maps.length / 2);
        const children = [];
        for (const group of [maps.slice(0, middle), maps.slice(middle)]) {
          children.push(await this._reduceStudyGroup(group, context, signal, {
            final: false, workDir, force: false, retry: false, allowSplit: false, fromSplit: true, parentNodeId: nodeId,
          }));
        }
        const recovered = mergeStudyMaps(children);
        recovered.recoveredFromTruncation = true;
        return save(recovered);
      }
      const partial = compactStudyMerge(maps);
      partial.overview = maps.map((item) => item.overview).find((text) => text && !text.startsWith('模型未返回'))
        || `本课程按 ${maps.length} 组转写与画面笔记整理，详见各时间段章节。`;
      partial.limitations = [...new Set([
        ...maps.map((item) => item.limitations).filter(Boolean),
        '整课归并输出被截断，已保留经证据校验的分块内容。',
      ])].join('；');
      return save(partial);
    }
  }

  async _synthesizeStudy({ notes, transcript, context, duration, signal, onProgress, evidence = [], workDir, force = false }) {
    const chunks = createTranscriptChunks(transcript.segments || transcript.chunks || []);
    if (!chunks.length) throw new Error('语音转写没有可用于总结的内容。');
    const outline = chunks.map((chunk) => ({ id: chunk.id, startMs: chunk.startMs, endMs: chunk.endMs, preview: chunk.segments[0]?.text.slice(0, 80) || '' }));
    context = { ...context, outline };
    const transcriptFingerprint = crypto.createHash('sha256').update(JSON.stringify(chunks.map((chunk) => [chunk.id, chunk.startMs, chunk.endMs, chunk.text]))).digest('hex');
    const maps = [];
    for (let index = 0; index < chunks.length; index += 1) {
      if (signal?.aborted) throw new Error('已取消生成摘要。');
      onProgress?.({ phase: 'synthesize', progress: 0.82 + 0.1 * index / chunks.length, message: `正在提炼知识块 ${index + 1}/${chunks.length}…` });
      maps.push(await this._mapStudyChunk(chunks[index], notes, evidence, context, signal, workDir, index, { force, transcriptFingerprint }));
    }
    let level = maps;
    while (level.length > 2) {
      const next = [];
      for (let index = 0; index < level.length; index += 4) {
        const group = level.slice(index, index + 4);
        onProgress?.({ phase: 'synthesize', progress: 0.93, message: `正在归并课程笔记 ${next.length + 1}/${Math.ceil(level.length / 4)}…` });
        next.push(await this._reduceStudyGroup(group, context, signal, { final: false, workDir, force }));
      }
      level = next;
    }
    onProgress?.({ phase: 'synthesize', progress: 0.96, message: '正在生成完整复习文档与自测题…' });
    const reduced = await this._reduceStudyGroup(level, context, signal, { final: true, workDir, force });
    let result = validateStudyEvidence(reduced, evidence, duration, { strict: true });
    if (!result.sections.length) {
      const fallbackMaps = validateStudyEvidence(mergeStudyMaps(maps), evidence, duration, { strict: true });
      result = { ...fallbackMaps, overview: result.overview || fallbackMaps.overview, limitations: result.limitations || fallbackMaps.limitations };
    }
    if (!result.sections.length) {
      result.sections = chunks.map((chunk, index) => {
        const point = maps[index]?.keyPointItems?.[0]?.text || chunk.segments[0].text.slice(0, 180);
        const ids = chunk.segments.slice(0, 2).map((segment) => segment.id);
        return { title: `课堂片段 ${index + 1}`, summary: point, evidence: ids };
      });
      result.degraded = true;
      result.fallbackKind = 'time-fallback';
      result.degradedNodes = Math.max(result.degradedNodes || 0, chunks.length);
      result = validateStudyEvidence(result, evidence, duration, { strict: true });
    }
    const limitations = [result.limitations, ...maps.map((item) => item.limitations), transcript.complete === false ? transcript.reason : '', this.settings.visionEnabled ? '' : '未启用画面理解，本结果主要依据语音转写。']
      .map((item) => String(item || '').replace(/[。；;]+$/g, '')).filter(Boolean).join('；');
    result.limitations = limitations;
    result.mindmap = buildMindmap(result, context.title || '课程复习');
    return result;
  }

  async _synthesizeVisualGroups({ notes, context, signal, onProgress, evidence, workDir, force = false }) {
    const config = this._providerConfig('text');
    const cacheKey = crypto.createHash('sha256').update(JSON.stringify({
      version: 'visual-groups-v1', config, promptVersion: this.settings.promptVersion, notes,
    })).digest('hex');
    const cachePath = workDir ? path.join(workDir, 'visual-groups.json') : null;
    let cached = [];
    if (!force && cachePath && fs.existsSync(cachePath)) {
      try {
        const saved = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
        if (saved.cacheKey === cacheKey && Array.isArray(saved.maps)) cached = saved.maps;
      } catch {
        cached = [];
      }
    }
    const groups = [];
    for (let index = 0; index < notes.length; index += 2) groups.push(notes.slice(index, index + 2));
    const maps = [];
    for (let index = 0; index < groups.length; index += 1) {
      const group = groups[index];
      const ids = [...new Set(group.join('\n').match(/F\d{3,}/g) || [])];
      if (cached[index]?.ids?.join('|') === ids.join('|') && cached[index].result) {
        maps.push(cached[index].result);
        continue;
      }
      const groupEvidence = evidence.filter((item) => ids.includes(item.id));
      onProgress?.({ phase: 'synthesize', progress: 0.86 + 0.06 * index / groups.length, message: `正在分组整理画面笔记 ${index + 1}/${groups.length}…` });
      if (!groupEvidence.length) throw new Error('画面分组缺少可验证的时间证据。');
      let validated;
      try {
        const { parsed } = await this._chatJson([
          { role: 'system', content: this._studyPrompt(false) },
          { role: 'user', content: [
            `课程：${context.title || '未命名课程'}`,
            `本组最多3个章节、5个知识点、2道自测题，只能使用以下证据：${ids.join('、')}`,
            group.join('\n\n'),
          ].join('\n\n') },
        ], { maxTokens: STUDY_BUDGETS.map, temperature: 0.1, signal, phase: 'map' });
        validated = validateStudyEvidence(normalizeStudySummary(parsed), groupEvidence, 0, { strict: true });
      } catch (error) {
        if (!recoverableAiOutput(error)) throw error;
        const first = groupEvidence[0];
        const last = groupEvidence[groupEvidence.length - 1];
        validated = validateStudyEvidence({
          overview: '',
          keyPointItems: [], terms: [], questionItems: [],
          sections: [{
            title: `画面笔记 ${formatTimestamp(first.time)}–${formatTimestamp(last.end)}`,
            summary: group.join('\n\n'), evidence: ids,
          }],
          limitations: '本组保留原始画面笔记，未完成二次概括。',
          degraded: true,
          degradedNodes: 1,
          fallbackKind: 'raw-frames',
        }, groupEvidence, 0, { strict: true });
      }
      if (!validated.sections.length) throw new Error('画面分组没有形成有效的课程章节。');
      delete validated.evidence;
      maps.push(validated);
      cached[index] = { ids, result: validated };
      if (cachePath) {
        try { writeJsonAtomic(cachePath, { cacheKey, maps: cached }); } catch { /* Cache is best-effort. */ }
      }
    }
    try {
      let level = maps;
      while (level.length > 2) {
        const next = [];
        for (let index = 0; index < level.length; index += 2) {
          onProgress?.({ phase: 'synthesize', progress: 0.93, message: '正在归并分组复习笔记…' });
          next.push(await this._reduceStudyGroup(level.slice(index, index + 2), context, signal, { final: false, workDir, force }));
        }
        level = next;
      }
      onProgress?.({ phase: 'synthesize', progress: 0.97, message: '正在合并课程复习文档…' });
      return await this._reduceStudyGroup(level, context, signal, { final: true, workDir, force });
    } catch (error) {
      if (!recoverableAiOutput(error)) throw error;
      const partial = compactStudyMerge(maps);
      partial.overview = maps.map((item) => item.overview).find((text) => text && !text.startsWith('模型未返回'))
        || `本课程按 ${maps.length} 组真实画面笔记整理，详细定义、公式与讲解见各时间段章节。`;
      partial.limitations = [...new Set([
        ...maps.map((item) => item.limitations).filter(Boolean),
        '整课归并输出被截断，已保留经证据校验的分组结果。',
      ])].join('；');
      return partial;
    }
  }

  async _synthesize({ notes, transcript, context, duration, signal, onProgress, evidence = [], workDir = null, force = false }) {
    onProgress?.({ phase: 'synthesize', progress: 0.86, message: '正在生成结构化复习摘要…' });
    const evidenceLines = evidence.map((item) => `${item.id} [${formatTimestamp(item.time)} - ${formatTimestamp(item.end)}] ${item.label || ''}`.trim());
    const system = this._studyPrompt(true);
    const user = [
      `课程标题：${context.title || '未命名课程'}`,
      `所属课程：${context.courseName || '未知'}；教师：${context.teacher || '未知'}`,
      `视频时长：${formatTimestamp(duration)}`,
      '',
      '【画面关键帧笔记】',
      notes.length ? notes.join('\n\n') : '（没有可用的画面笔记）',
      '',
      '【可引用证据】',
      evidenceLines.length ? evidenceLines.join('\n') : '（没有可用证据）',
      '',
      '【语音转写】',
      transcript.used ? transcript.text : `（不可用：${transcript.reason || '未配置转写'}）`,
    ].join('\n');
    let raw;
    try {
      raw = await this._chat([
        { role: 'system', content: system },
        { role: 'user', content: user },
      ], { maxTokens: 5200, signal, temperature: 0.15, role: 'text', json: true });
    } catch (error) {
      if (!recoverableAiOutput(error) || notes.length < 2) throw error;
      onProgress?.({ phase: 'synthesize', progress: 0.86, message: '整课内容较长，正在分组归并复习笔记…' });
      const reduced = await this._synthesizeVisualGroups({ notes, context, signal, onProgress, evidence, workDir, force });
      const validated = validateStudyEvidence(reduced, evidence, duration, { strict: true });
      validated.mindmap = buildMindmap(validated, context.title || '课程复习');
      return validated;
    }
    const parsed = extractJsonObject(raw);
    const summary = normalizeStudySummary(parsed || {}, raw);
    if (!parsed) {
      summary.limitations = `${summary.limitations ? `${summary.limitations} ` : ''}模型未返回结构化 JSON，已保留原始文本概览。`;
    }
    const validated = validateStudyEvidence(summary, evidence, duration, { strict: true });
    validated.mindmap = buildMindmap(validated, context.title || '课程复习');
    return validated;
  }

  getExportEntry(newId) {
    const entry = this.cache[String(newId || '')];
    return entry ? { ...entry, result: this.getCached(newId) } : null;
  }

  async importCampusResult(newId, result, evidenceFiles = {}, importId = '', options = {}) {
    const id = String(newId);
    const previous = this.cache[id] || null;
    const existingAiState = await this.repository?.getAiState?.(`summary:${id}`).catch(() => null);
    const incomingMs = parseIsoTimestampMs(result?.meta?.generatedAt);
    const prevCacheMs = parseIsoTimestampMs(previous?.result?.meta?.generatedAt);
    const prevRepoMs = parseIsoTimestampMs(existingAiState?.data?.meta?.generatedAt);
    const existingMs = prevCacheMs != null && prevRepoMs != null
      ? Math.max(prevCacheMs, prevRepoMs)
      : (prevCacheMs ?? prevRepoMs);
    if (!options?.force && incomingMs != null && existingMs != null && incomingMs < existingMs) {
      return { imported: false, skipped: true, reason: 'stale' };
    }

    let mergedResult = result && typeof result === 'object'
      ? { ...result, meta: { ...(result.meta || {}) } }
      : result;
    if (mergedResult && typeof mergedResult === 'object' && !mergedResult.transcript?.used) {
      const existingTranscript = (previous?.result?.transcript?.used && previous.result.transcript.complete === true)
        ? previous.result.transcript
        : ((existingAiState?.data?.transcript?.used && existingAiState.data.transcript.complete === true)
          ? existingAiState.data.transcript
          : null);
      if (existingTranscript) {
        mergedResult = {
          ...mergedResult,
          transcript: existingTranscript,
          meta: {
            ...(mergedResult.meta || {}),
            preservedLocalTranscript: true,
          },
        };
      }
    }

    const workDir = path.join(this.workRoot, 'campus-' + crypto.createHash('sha256').update(String(importId)).update(id).digest('hex'));
    await fsp.mkdir(workDir, { recursive: true, mode: 0o700 });
    const files = {};
    try {
      for (const [evidenceId, file] of Object.entries(evidenceFiles || {})) {
        if (!/^[\w-]{1,64}$/.test(evidenceId)) continue;
        const target = path.join(workDir, evidenceId + path.extname(file));
        await fsp.copyFile(file, target);
        files[evidenceId] = target;
      }
      const signature = `remote:${importId}`;
      const configFingerprint = cleanText(mergedResult?.meta?.configFingerprint) || signature;
      const aiStateFingerprint = `${signature}|${configFingerprint}`;
      await this.repository?.putAiState?.({
        key: `summary:${id}`,
        kind: 'study-summary',
        subjectId: id,
        fingerprint: aiStateFingerprint,
        data: mergedResult,
      });
      this.cache[id] = {
        signature,
        configFingerprint,
        workDir,
        evidenceFiles: files,
        createdAt: mergedResult?.meta?.createdAt || mergedResult?.meta?.generatedAt || new Date().toISOString(),
        result: mergedResult,
      };
      this._saveCache();
      if (previous?.workDir && previous.workDir !== workDir) {
        this._removeWorkDirIfSafe(previous.workDir);
      }
      return { imported: true, skipped: false, result: mergedResult };
    } catch (error) {
      if (previous?.workDir !== workDir) {
        this._removeWorkDirIfSafe(workDir);
      }
      throw error;
    }
  }

  getCached(newId) {
    const key = String(newId || '');
    const entry = this.cache[key];
    if (!entry || !entry.result) return null;
    const result = { ...entry.result };
    if (!result.mindmap && result.sections?.length) {
      result.mindmap = buildMindmap(result, result.title || '课程复习');
      entry.result.mindmap = result.mindmap;
      this._saveCache();
      this.repository?.putAiState?.({
        key: `summary:${key}`,
        kind: 'study-summary',
        subjectId: key,
        fingerprint: `${entry.signature || ''}|${entry.configFingerprint || ''}`,
        data: entry.result,
      }).catch(() => null);
    }
    return {
      ...result,
      meta: {
        ...(entry.result.meta || {}),
        cached: true,
        createdAt: entry.createdAt || entry.result.meta?.createdAt || null,
      },
    };
  }

  getEvidencePath(newId, evidenceId) {
    const entry = this.cache[String(newId || '')];
    const filePath = entry?.evidenceFiles?.[String(evidenceId || '')];
    if (!filePath || !fs.existsSync(filePath)) return null;
    const relative = path.relative(this.workRoot, filePath);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
    return filePath;
  }

  clearCache(newId = null) {
    const keys = newId ? [String(newId)] : Object.keys(this.cache);
    for (const key of keys) {
      const entry = this.cache[key];
      const workDir = entry?.workDir;
      if (workDir) {
        const relative = path.relative(this.workRoot, workDir);
        if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
          try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* ignore */ }
        }
      }
      delete this.cache[key];
      if (this.repository?.deleteAiState) {
        Promise.resolve(this.repository.deleteAiState(`summary:${key}`)).catch(() => null);
      } else if (this.repository?.putAiState) {
        Promise.resolve(this.repository.putAiState({
          key: `summary:${key}`,
          kind: 'study-summary',
          subjectId: key,
          fingerprint: null,
          data: null,
        })).catch(() => null);
      }
    }
    this._saveCache();
    return true;
  }

  _removeWorkDirIfSafe(target) {
    if (!target) return;
    const relative = path.relative(this.workRoot, target);
    if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
      try { fs.rmSync(target, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }

  _cleanupOrphanedWorkDirs(prefix, keepDirs = new Set()) {
    try {
      const normalizedKeep = new Set([...keepDirs].filter(Boolean).map((dir) => path.resolve(dir)));
      for (const entry of fs.readdirSync(this.workRoot, { withFileTypes: true })) {
        if (!entry.isDirectory() || !entry.name.startsWith(`${prefix}-`)) continue;
        const candidate = path.resolve(this.workRoot, entry.name);
        if (normalizedKeep.has(candidate)) continue;
        this._removeWorkDirIfSafe(candidate);
      }
    } catch { /* best-effort orphan cleanup */ }
  }

  _resolveSignatureAndWorkKey(newId, filePath, inputFingerprint = '') {
    const id = String(newId || '');
    if (!id) throw new Error('缺少录播 NewID。');
    const isLocalHttp = isLoopbackHttpUrl(filePath);
    const isVirtualMedia = isLocalHttp || /\.ffconcat$/i.test(String(filePath || ''));
    if (!filePath || (!isLocalHttp && !fs.existsSync(filePath))) throw new Error('找不到本地视频文件，无法生成摘要。');
    let signature;
    if (isVirtualMedia) {
      if (!inputFingerprint) throw new Error('媒体输入缺少内容指纹，无法建立可靠的摘要缓存。');
      signature = String(inputFingerprint);
    } else {
      const stat = fs.statSync(filePath);
      if (!stat.isFile() || stat.size <= 0) throw new Error('本地视频文件为空，无法生成摘要。');
      signature = `${path.resolve(filePath)}|${stat.size}|${Math.round(stat.mtimeMs)}`;
    }
    const safeId = String(id).replace(/[^0-9a-zA-Z_-]/g, '_').slice(0, 60) || 'summary';
    const baseWorkKey = `${safeId}-${crypto.createHash('sha256').update(signature).digest('hex').slice(0, 16)}`;
    return { id, isLocalHttp, isVirtualMedia, signature, safeId, baseWorkKey };
  }

  async transcribeOnly({
    newId,
    filePath,
    title = '',
    courseName = '',
    teacher = '',
    duration = 0,
    inputFingerprint = '',
    force = false,
    signal = null,
    onProgress = null,
    onStreamExpired = null,
    cacheFree = false,
  } = {}) {
    const { id, baseWorkKey } = this._resolveSignatureAndWorkKey(newId, filePath, inputFingerprint);
    const workDir = this._workDirFor(baseWorkKey);
    let effectiveDuration = Number(duration) || 0;
    if (!effectiveDuration) {
      try {
        const probed = await this.probeDuration(filePath, this.ffprobePath);
        if (probed) effectiveDuration = probed;
      } catch {
        // fallback to 0; TranscriptionService will probe if needed
      }
    }
    const progress = (patch) => {
      onProgress?.({ newId: id, status: 'running', ...patch });
    };
    const result = await this.transcription.transcribe({
      inputPath: filePath,
      workDir,
      config: this._providerConfig('asr'),
      duration: effectiveDuration,
      signal,
      onProgress: progress,
      force: Boolean(force),
      onStreamExpired,
      cacheFree: Boolean(cacheFree),
    });
    if (result?.used && result?.complete && this.repository?.putAiState) {
      const existing = await this.repository.getAiState?.(`summary:${id}`).catch(() => null);
      const existingData = existing?.data && typeof existing.data === 'object' ? existing.data : {};
      const existingMeta = existingData.meta && typeof existingData.meta === 'object' ? existingData.meta : {};
      const merged = {
        ...existingData,
        transcript: result,
        meta: {
          ...existingMeta,
          ...(effectiveDuration > 0 ? { duration: effectiveDuration } : {}),
          ...(title ? { title } : {}),
          ...(courseName ? { courseName } : {}),
          ...(teacher ? { teacher } : {}),
          transcriptUpdatedAt: new Date().toISOString(),
        },
      };
      await this.repository.putAiState({
        key: `summary:${id}`,
        kind: existing?.kind || 'transcript',
        subjectId: id,
        fingerprint: existing?.fingerprint || inputFingerprint || null,
        data: merged,
      }).catch(() => null);
    }
    return result;
  }

  async generate({
    newId,
    filePath,
    audioFilePath = null,
    audioInputFingerprint = '',
    title = '未命名课程',
    courseName = '',
    teacher = '',
    duration = 0,
    inputFingerprint = '',
    durationReliable = false,
    trackId = 'default',
    force = false,
    signal = null,
    onProgress = null,
    onStreamExpired = null,
    cacheFree = false,
  }) {
    const { id, isLocalHttp, isVirtualMedia, signature, safeId, baseWorkKey } = this._resolveSignatureAndWorkKey(newId, filePath, inputFingerprint);
    const configFingerprint = this._configFingerprint();
    const cached = this.cache[id];
    if (!force && cached && cached.signature === signature && cached.configFingerprint === configFingerprint && cached.result && !cached.result.meta?.degraded) {
      onProgress?.({ phase: 'cached', progress: 1, message: '已使用本地摘要缓存。' });
      return this.getCached(id);
    }
    if (this.jobs.has(id)) throw new Error('这条录播正在生成摘要，请稍候。');
    const workKey = `${baseWorkKey}${force ? `-${Date.now()}` : ''}`;
    const workDir = this._workDirFor(workKey);
    const job = { controller: new AbortController(), startedAt: Date.now(), phaseEvents: [], workDir };
    this.jobs.set(id, job);
    const abort = () => job.controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    const runId = crypto.randomUUID();
    const usageStore = { runId, filePath: path.join(workDir, 'model-metrics.jsonl') };
    const progress = (patch) => {
      const phase = patch.phase || 'other';
      if (job.phaseEvents.at(-1)?.phase !== phase) job.phaseEvents.push({ phase, at: Date.now(), progress: Number(patch.progress) || 0 });
      onProgress?.({ newId: id, status: 'running', metricsRunId: runId, ...patch });
    };
    return this._usageStorage.run(usageStore, async () => {
      let persistedJob = null;
      if (this.repository) {
        persistedJob = await this.repository.createAiJob({
          kind: 'summary',
          subjectId: id,
          stage: 'prepare',
          state: 'running',
          inputFingerprint: signature,
          configFingerprint,
          payload: { filePath: isVirtualMedia ? filePath : path.resolve(filePath), workDir },
        }).catch(() => null);
      }
      const updateJob = async (patch) => {
        if (!persistedJob) return;
        persistedJob = await this.repository.updateAiJob(persistedJob.id, patch).catch(() => persistedJob);
      };
      try {
        progress({ phase: 'prepare', progress: 0.02, message: '正在读取本地视频信息…' });
        let effectiveDuration = Number(duration) || 0;
        if (!durationReliable || !effectiveDuration) {
          try {
            const probed = await this.probeDuration(filePath, this.ffprobePath);
            if (Number(probed) > 0) effectiveDuration = Number(probed);
          } catch {
            // 保留前端传入的时长
          }
        }
        if (!effectiveDuration) {
          const cachedDuration = deriveDurationFromTranscript(cached?.result?.transcript);
          if (cachedDuration > 0) {
            effectiveDuration = cachedDuration;
          } else {
            const existingState = await this.repository?.getAiState?.(`summary:${id}`).catch(() => null);
            const repoDuration = deriveDurationFromTranscript(existingState?.data?.transcript);
            if (repoDuration > 0) effectiveDuration = repoDuration;
          }
        }

        let frames = [];
        let interval = 0;
        let transcript = null;
        const shouldExtractFrames = this.settings.visionEnabled !== false || this.settings.asrProvider === 'none';
        const transcriptWorkDir = (!force && audioInputFingerprint && audioInputFingerprint !== signature)
          ? this._workDirFor(`${safeId}-${crypto.createHash('sha256').update(String(audioInputFingerprint)).digest('hex').slice(0, 16)}`)
          : workDir;

        const runExtractFrames = async () => {
          progress({ phase: 'frames', progress: 0.08, message: '正在准备课堂关键帧…' });
          const extracted = await this._extractFrames(filePath, workDir, effectiveDuration, job.controller.signal, progress, { force });
          frames = extracted.frames || [];
          interval = Number(extracted.interval) || 0;
          if (Number(extracted.duration) > 0) effectiveDuration = Number(extracted.duration);
          if (!frames.length) throw new Error('未能从视频中抽取关键画面，请确认文件可被 FFmpeg 解码。');
          await updateJob({ stage: 'frames', progress: 0.12 });
        };

        const runTranscribeStage = async () => {
          transcript = await this._transcribe(
            audioFilePath || filePath,
            transcriptWorkDir,
            job.controller.signal,
            progress,
            { force, duration: effectiveDuration, onStreamExpired, cacheFree },
          );
          if (!effectiveDuration) {
            const derived = deriveDurationFromTranscript(transcript);
            if (derived > 0) effectiveDuration = derived;
          }
          await updateJob({ stage: 'transcript', progress: transcript.used ? 0.4 : 0.24 });
        };

        if (effectiveDuration > 0 || isVirtualMedia) {
          if (shouldExtractFrames) await runExtractFrames();
          await runTranscribeStage();
        } else if (this.settings.asrProvider !== 'none') {
          await runTranscribeStage();
          if (!(effectiveDuration > 0)) throw unknownDurationError();
          if (shouldExtractFrames) await runExtractFrames();
        } else {
          throw unknownDurationError();
        }

        if (!(effectiveDuration > 0)) throw unknownDurationError();

        if (!frames.length && !transcript.used) {
          throw new Error(transcript.reason ? `未能获取语音转写内容：${transcript.reason}` : '未启用画面理解且未能获取语音转写内容。');
        }
        const incompleteTranscript = Boolean(transcript.used && transcript.complete === false);
        let notes = [];
        let visionNote = '';
        let visionFailed = false;
        if (this.settings.visionEnabled) {
          try {
            notes = await this._describeFrames(
              frames,
              { title, courseName, teacher },
              job.controller.signal,
              progress,
              workDir,
              { force },
            );
          } catch (error) {
            if (!transcript.used || job.controller.signal.aborted) throw error;
            visionFailed = true;
            visionNote = `画面理解不可用，已仅使用语音转写：${error.message}`;
          }
        } else {
          visionNote = '未启用画面理解，本结果主要依据语音转写。';
        }
        await updateJob({ stage: 'vision', progress: 0.82 });
        const evidence = [
          ...frames.map((frame) => ({
            id: frame.id,
            kind: 'frame',
            time: Number(frame.time) || 0,
            end: Number(frame.end ?? frame.time) || Number(frame.time) || 0,
            startMs: Math.max(0, Number(frame.time) * 1000 || 0),
            endMs: Math.max(0, Number(frame.end ?? frame.time) * 1000 || 0),
            label: '关键画面',
          })),
          ...(Array.isArray(transcript.segments) ? transcript.segments : (Array.isArray(transcript.chunks) ? transcript.chunks : [])).map((chunk) => ({
            id: chunk.id,
            kind: 'transcript',
            time: Number(chunk.start) || 0,
            end: Math.min(effectiveDuration, Number(chunk.end) || Number(chunk.start) || 0),
            startMs: Math.max(0, Number(chunk.startMs ?? Number(chunk.start) * 1000) || 0),
            endMs: Math.max(0, Number(chunk.endMs ?? Number(chunk.end) * 1000) || 0),
            label: truncate(chunk.text, 80),
            text: chunk.text,
          })),
        ];
        const summaryInput = {
          notes,
          transcript,
          context: { title, courseName, teacher },
          duration: effectiveDuration,
          signal: job.controller.signal,
          onProgress: progress,
          evidence,
          workDir,
          force,
        };
        const summary = transcript.used
          ? await this._synthesizeStudy({ ...summaryInput, workDir, force })
          : await this._synthesize(summaryInput);
        const result = {
          ...summary,
          transcript,
          meta: {
            model: this.settings.textModel,
            visionModel: this.settings.visionEnabled ? this.settings.visionModel : '',
            asrModel: transcript.model || this.settings.asrModel,
            baseUrl: this.settings.textBaseUrl,
            duration: effectiveDuration,
            frameCount: frames.length,
            frameIntervalSec: Math.round(interval * 100) / 100,
            transcriptUsed: transcript.used,
            transcriptNote: [transcript.reason || '', visionNote].filter(Boolean).join('；'),
            transcriptTimePrecision: transcript.timePrecision || 'chunk',
            studyPipeline: transcript.used ? 'map-reduce-v5.1' : 'visual-v2',
            metricsRunId: runId,
            degraded: Boolean(summary.degraded || incompleteTranscript || visionFailed),
            incompleteTranscript,
            visionFailed,
            degradedNodes: Number(summary.degradedNodes) || 0,
            recoveredFromTruncation: Boolean(summary.recoveredFromTruncation),
            fallbackKind: summary.fallbackKind || '',
            elapsedMs: Math.max(0, Date.now() - job.startedAt),
            stageTimings: job.phaseEvents.map((event, index) => ({
              ...event,
              elapsedMs: Math.max(0, (job.phaseEvents[index + 1]?.at || Date.now()) - event.at),
            })),
            tokenBudgets: { ...STUDY_BUDGETS },
            frameStrategy: (isLocalHttp || /\.ffconcat$/i.test(filePath)) ? 'segmented-v1' : 'scene-v1',
            trackId: String(trackId || 'default'),
            mediaInput: isLocalHttp || /\.ffconcat$/i.test(filePath) ? 'online' : 'local',
            promptVersion: this.settings.promptVersion,
            evidenceCount: evidence.length,
            generatedAt: new Date().toISOString(),
            cached: false,
          },
        };
        const previousEntry = this.cache[id];
        this.cache[id] = {
          signature,
          configFingerprint,
          filePath: isVirtualMedia ? filePath : path.resolve(filePath),
          workDir,
          evidenceFiles: Object.fromEntries(frames.map((frame) => [frame.id, frame.path])),
          createdAt: new Date().toISOString(),
          result,
        };
        this._saveCache();
        await this.repository?.putAiState?.({
          key: `summary:${id}`,
          kind: 'study-summary',
          subjectId: id,
          fingerprint: `${signature}|${configFingerprint}`,
          data: result,
        }).catch(() => null);
        if (previousEntry?.workDir && previousEntry.workDir !== workDir) {
          this._removeWorkDirIfSafe(previousEntry.workDir);
        }
        const activeDirs = new Set([...this.jobs.values()].map((item) => item.workDir));
        activeDirs.add(workDir);
        for (const item of Object.values(this.cache)) if (item?.workDir) activeDirs.add(item.workDir);
        this._cleanupOrphanedWorkDirs(baseWorkKey, activeDirs);
        await updateJob({ stage: 'complete', state: 'complete', progress: 1 });
        progress({ phase: 'complete', progress: 1, message: '摘要生成完成。' });
        return result;
      } catch (error) {
        if (force && this.cache[id]?.workDir !== workDir) {
          this._removeWorkDirIfSafe(workDir);
        }
        await updateJob({
          stage: 'error',
          state: error?.code === 'AI_CANCELLED' || /取消/.test(String(error.message || '')) ? 'cancelled' : 'failed',
          error: error.message || String(error),
        });
        throw error;
      } finally {
        signal?.removeEventListener('abort', abort);
        this.jobs.delete(id);
      }
    });
  }

  cancel(newId) {
    const job = this.jobs.get(String(newId || ''));
    if (!job) return false;
    job.controller.abort();
    return true;
  }
}

module.exports = {
  SummaryService,
  DEFAULT_SETTINGS,
  MODEL_METRICS_MAX_BYTES,
  validateBaseUrl,
  extractJsonObject,
  normalizeSummary,
  formatTimestamp,
  parseTimestamp,
  validateSummaryEvidence,
  runFfmpeg,
  runWhisperCli,
  writeJsonAtomic,
};
