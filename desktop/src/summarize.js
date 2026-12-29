'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { ffprobeDuration } = require('./download-manager');

const DEFAULT_SETTINGS = {
  baseUrl: 'http://127.0.0.1:3425/v1',
  chatModel: 'auto/qwen4-max',
  transcribeModel: '',
  maxFrames: 24,
  frameIntervalSec: 0,
  timeoutMs: 180000,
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

function validateBaseUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value || '').trim());
  } catch {
    throw new Error('LLM 服务地址格式无效，例如 http://127.0.0.1:3425/v1。');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('LLM 服务地址只支持 http:// 或 https://。');
  }
  if (parsed.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsed.hostname)) {
    throw new Error('非本机的 LLM 服务必须使用 https://，避免摘要内容和密钥明文传输。');
  }
  return parsed.toString().replace(/\/+$/, '');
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

async function runFfmpeg(ffmpegPath, args, signal, timeoutMs = 10 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      finish(new Error('处理视频超时。'));
    }, timeoutMs);
    const onAbort = () => {
      try { child.kill(); } catch { /* ignore */ }
      finish(new Error('已取消生成摘要。'));
    };
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolve();
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    child.stderr.on('data', (chunk) => {
      stderr = `${stderr}${chunk.toString('utf8')}`.slice(-6000);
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

class SummaryService {
  constructor({
    dataDir,
    ffmpegPath,
    ffprobePath = null,
    getApiKey = () => '',
    setApiKey = () => {},
  }) {
    if (!dataDir) throw new Error('SummaryService 缺少 dataDir。');
    if (!ffmpegPath) throw new Error('SummaryService 缺少 ffmpegPath。');
    this.dataDir = path.resolve(dataDir);
    this.ffmpegPath = ffmpegPath;
    this.ffprobePath = ffprobePath;
    this.getApiKey = getApiKey;
    this.setApiKey = setApiKey;
    this.settingsPath = path.join(this.dataDir, 'summary-settings.json');
    this.cachePath = path.join(this.dataDir, 'summaries.json');
    this.workRoot = path.join(this.dataDir, 'summary-work');
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.workRoot, { recursive: true });
    this.settings = this._loadSettings();
    this.cache = this._loadCache();
    this.jobs = new Map();
  }

  _loadSettings() {
    try {
      if (fs.existsSync(this.settingsPath)) {
        const raw = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8'));
        return { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
      }
    } catch {
      // ignore
    }
    return { ...DEFAULT_SETTINGS };
  }

  _saveSettings() {
    fs.writeFileSync(this.settingsPath, JSON.stringify(this.settings, null, 2), 'utf8');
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
    fs.writeFileSync(this.cachePath, JSON.stringify(this.cache, null, 2), 'utf8');
  }

  getSettings() {
    return {
      ...this.settings,
      hasApiKey: Boolean(cleanText(this.getApiKey())),
    };
  }

  saveSettings(patch = {}) {
    const next = { ...this.settings };
    if (patch.baseUrl !== undefined) next.baseUrl = validateBaseUrl(patch.baseUrl);
    if (patch.chatModel !== undefined) {
      const model = cleanText(patch.chatModel);
      if (!model) throw new Error('请填写用于生成摘要的模型。');
      next.chatModel = model.slice(0, 160);
    }
    if (patch.transcribeModel !== undefined) next.transcribeModel = cleanText(patch.transcribeModel).slice(0, 160);
    if (patch.maxFrames !== undefined) next.maxFrames = Math.max(6, Math.min(48, Math.round(Number(patch.maxFrames) || DEFAULT_SETTINGS.maxFrames)));
    if (patch.frameIntervalSec !== undefined) {
      const interval = Number(patch.frameIntervalSec);
      next.frameIntervalSec = Number.isFinite(interval) && interval > 0 ? Math.max(5, Math.min(1800, interval)) : 0;
    }
    if (patch.timeoutMs !== undefined) next.timeoutMs = Math.max(30000, Math.min(600000, Math.round(Number(patch.timeoutMs) || DEFAULT_SETTINGS.timeoutMs)));
    if (patch.apiKey !== undefined) {
      const key = String(patch.apiKey || '').trim();
      this.setApiKey(key);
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

  async listModels() {
    const response = await this._fetch('models', { method: 'GET' });
    const text = await response.text();
    if (!response.ok) throw new Error(`读取模型列表失败（HTTP ${response.status}）：${truncate(text, 300)}`);
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error('LLM 服务返回的模型列表不是有效 JSON。');
    }
    const models = Array.isArray(payload.data) ? payload.data : (Array.isArray(payload.models) ? payload.models : []);
    return models.map((model) => {
      const input = model.modalities && model.modalities.input;
      return {
        id: String(model.id || ''),
        displayName: String(model.display_name || model.magpie_label || model.id || ''),
        ownedBy: String(model.owned_by || ''),
        input: Array.isArray(input) ? input.map(String) : [],
        contextLength: Number(model.context_length || model.context_window) || null,
      };
    }).filter((model) => model.id);
  }

  async _chat(messages, { maxTokens = 2000, signal = null, temperature = 0.2 } = {}) {
    const response = await this._fetch('chat/completions', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.settings.chatModel,
        messages,
        temperature,
        max_tokens: maxTokens,
      }),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`LLM 请求失败（HTTP ${response.status}）：${truncate(text, 500)}`);
    }
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error('LLM 服务返回内容不是有效 JSON。');
    }
    const message = payload?.choices?.[0]?.message;
    const content = message?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content.map((part) => (typeof part === 'string' ? part : part?.text || '')).join('').trim();
    }
    throw new Error('LLM 返回中没有可用的文本内容。');
  }

  _workDirFor(newId) {
    const safeId = String(newId || 'summary').replace(/[^0-9a-zA-Z_-]/g, '_').slice(0, 80) || 'summary';
    const dir = path.join(this.workRoot, `${safeId}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  async _extractFrames(inputPath, workDir, duration, signal, onProgress) {
    const framesDir = path.join(workDir, 'frames');
    fs.mkdirSync(framesDir, { recursive: true });
    const maxFrames = Math.max(6, Math.min(48, Number(this.settings.maxFrames) || 24));
    let interval = Number(this.settings.frameIntervalSec) || 0;
    if (!interval) {
      const effectiveDuration = duration > 0 ? duration : 600;
      const desired = Math.min(maxFrames, Math.max(4, Math.ceil(effectiveDuration / 120)));
      interval = Math.max(1, effectiveDuration / desired);
    }
    const fps = interval <= 1 ? 1 : `1/${interval.toFixed(4)}`;
    onProgress?.({ phase: 'frames', progress: 0.12, message: '正在抽取课堂关键画面…' });
    await runFfmpeg(this.ffmpegPath, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', inputPath,
      '-vf', `fps=${fps},scale=1280:-2`,
      '-q:v', '4',
      '-frames:v', String(maxFrames),
      path.join(framesDir, 'frame-%03d.jpg'),
    ], signal);
    const files = fs.readdirSync(framesDir).filter((name) => /^frame-\d+\.jpg$/i.test(name)).sort();
    const frames = files.map((name, index) => ({
      path: path.join(framesDir, name),
      time: index * interval,
    }));
    return { frames, interval };
  }

  async _extractAudioChunks(inputPath, workDir, signal) {
    const audioDir = path.join(workDir, 'audio');
    fs.mkdirSync(audioDir, { recursive: true });
    await runFfmpeg(this.ffmpegPath, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', inputPath,
      '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '48k',
      '-f', 'segment', '-segment_time', '1200', '-reset_timestamps', '1',
      path.join(audioDir, 'chunk-%03d.mp3'),
    ], signal);
    return fs.readdirSync(audioDir)
      .filter((name) => /^chunk-\d+\.mp3$/i.test(name))
      .sort()
      .map((name, index) => ({ path: path.join(audioDir, name), offset: index * 1200 }));
  }

  async _transcribe(inputPath, workDir, signal, onProgress) {
    const model = cleanText(this.settings.transcribeModel);
    if (!model) return { text: '', used: false, reason: '未配置语音转写模型，已仅使用画面关键帧分析。' };
    onProgress?.({ phase: 'audio', progress: 0.16, message: '正在提取课堂音频…' });
    let chunks;
    try {
      chunks = await this._extractAudioChunks(inputPath, workDir, signal);
    } catch (error) {
      return { text: '', used: false, reason: `音频提取失败：${error.message}` };
    }
    if (!chunks.length) return { text: '', used: false, reason: '没有从视频中提取到音频。' };
    const parts = [];
    try {
      for (let i = 0; i < chunks.length; i += 1) {
        if (signal?.aborted) throw new Error('已取消生成摘要。');
        const chunk = chunks[i];
        onProgress?.({
          phase: 'audio',
          progress: 0.16 + 0.24 * (i / Math.max(1, chunks.length)),
          message: `正在转写音频 ${i + 1}/${chunks.length}…`,
        });
        const form = new FormData();
        form.append('file', new Blob([fs.readFileSync(chunk.path)], { type: 'audio/mpeg' }), path.basename(chunk.path));
        form.append('model', model);
        form.append('response_format', 'json');
        const response = await this._fetch('audio/transcriptions', {
          method: 'POST',
          signal,
          body: form,
        });
        const text = await response.text();
        if (!response.ok) {
          return {
            text: parts.join('\n'),
            used: parts.length > 0,
            reason: `语音转写不可用（HTTP ${response.status}）：${truncate(text, 220)}`,
          };
        }
        let payload;
        try { payload = JSON.parse(text); } catch { payload = { text }; }
        const content = cleanText(payload.text || payload.transcript || '');
        if (content) parts.push(`[${formatTimestamp(chunk.offset)} 起]\n${content}`);
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      return { text: parts.join('\n'), used: parts.length > 0, reason: `语音转写中断：${error.message}` };
    }
    return {
      text: parts.join('\n\n'),
      used: parts.length > 0,
      reason: parts.length ? '' : '语音转写返回为空。',
    };
  }

  async _describeFrames(frames, context, signal, onProgress) {
    if (!frames.length) return [];
    const notes = [];
    const batchSize = 6;
    const batches = [];
    for (let i = 0; i < frames.length; i += batchSize) batches.push(frames.slice(i, i + batchSize));
    for (let index = 0; index < batches.length; index += 1) {
      if (signal?.aborted) throw new Error('已取消生成摘要。');
      const batch = batches[index];
      onProgress?.({
        phase: 'vision',
        progress: 0.4 + 0.42 * (index / Math.max(1, batches.length)),
        message: `正在理解课堂画面 ${index + 1}/${batches.length}…`,
      });
      const imageParts = batch.map((frame) => ({
        type: 'image_url',
        image_url: { url: `data:image/jpeg;base64,${fs.readFileSync(frame.path).toString('base64')}` },
      }));
      const timeList = batch.map((frame) => formatTimestamp(frame.time)).join('、');
      const response = await this._chat([
        {
          role: 'system',
          content: '你是一名严谨的课堂视频分析助手。只依据截图内容，不得编造画面之外的讲解。优先抄录 PPT、黑板、代码或公式中的可见文字，再总结该时段的主题。使用简体中文，按时间点分条输出。',
        },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: [
                `课程：${context.title || '未命名课程'}`,
                `本批截图时间点（按顺序）：${timeList}`,
                '请逐帧说明可见内容，并提炼本批截图出现的核心概念、公式、术语、例题或作业要求。若截图几乎无信息，请直说。',
              ].join('\n'),
            },
            ...imageParts,
          ],
        },
      ], { maxTokens: 1300, signal, temperature: 0.1 });
      notes.push(`【画面 ${formatTimestamp(batch[0].time)} - ${formatTimestamp(batch[batch.length - 1].time)}】\n${cleanText(response)}`);
    }
    return notes;
  }

  async _synthesize({ notes, transcript, context, duration, signal, onProgress }) {
    onProgress?.({ phase: 'synthesize', progress: 0.86, message: '正在生成结构化复习摘要…' });
    const system = [
      '你是严谨的课程复习助手。请仅根据提供的画面笔记和语音转写生成中文摘要，不要编造未出现的内容。',
      '输出必须是单个 JSON 对象，不要 Markdown 代码块，不要额外解释。字段如下：',
      '{"overview":"3-5句课程概览","keyPoints":["关键知识点"],"sections":[{"start":"mm:ss","end":"mm:ss","title":"片段标题","summary":"该片段讲解内容"}],"terms":[{"term":"术语","explanation":"简明解释"}],"questions":["可用于自测的问题"],"limitations":"信息缺口或不确定之处"}',
      '时间点只能使用输入中明确出现的画面时间或转写章节时间；无法确定时留空字符串。',
    ].join('\n');
    const user = [
      `课程标题：${context.title || '未命名课程'}`,
      `所属课程：${context.courseName || '未知'}；教师：${context.teacher || '未知'}`,
      `视频时长：${formatTimestamp(duration)}`,
      '',
      '【画面关键帧笔记】',
      notes.length ? notes.join('\n\n') : '（没有可用的画面笔记）',
      '',
      '【语音转写】',
      transcript.used ? transcript.text : `（不可用：${transcript.reason || '未配置转写'}）`,
    ].join('\n');
    const raw = await this._chat([
      { role: 'system', content: system },
      { role: 'user', content: user },
    ], { maxTokens: 3200, signal, temperature: 0.15 });
    const parsed = extractJsonObject(raw);
    const summary = normalizeSummary(parsed || {}, raw);
    if (!parsed) {
      summary.limitations = `${summary.limitations ? `${summary.limitations} ` : ''}模型未返回结构化 JSON，已保留原始文本摘要。`;
    }
    return summary;
  }

  getCached(newId) {
    const key = String(newId || '');
    const entry = this.cache[key];
    if (!entry || !entry.result) return null;
    return {
      ...entry.result,
      meta: {
        ...(entry.result.meta || {}),
        cached: true,
        createdAt: entry.createdAt || entry.result.meta?.createdAt || null,
      },
    };
  }

  clearCache(newId = null) {
    if (newId) delete this.cache[String(newId)];
    else this.cache = {};
    this._saveCache();
    return true;
  }

  async generate({
    newId,
    filePath,
    title = '未命名课程',
    courseName = '',
    teacher = '',
    duration = 0,
    force = false,
    signal = null,
    onProgress = null,
  }) {
    const id = String(newId || '');
    if (!id) throw new Error('缺少录播 NewID。');
    if (!filePath || !fs.existsSync(filePath)) throw new Error('找不到本地视频文件，无法生成摘要。');
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size <= 0) throw new Error('本地视频文件为空，无法生成摘要。');
    const signature = `${path.resolve(filePath)}|${stat.size}|${Math.round(stat.mtimeMs)}`;
    const cached = this.cache[id];
    if (!force && cached && cached.signature === signature && cached.result) {
      onProgress?.({ phase: 'cached', progress: 1, message: '已使用本地摘要缓存。' });
      return {
        ...cached.result,
        meta: { ...(cached.result.meta || {}), cached: true, createdAt: cached.createdAt },
      };
    }
    if (this.jobs.has(id)) throw new Error('这条录播正在生成摘要，请稍候。');
    const job = { controller: new AbortController(), startedAt: Date.now() };
    this.jobs.set(id, job);
    const abort = () => job.controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    const workDir = this._workDirFor(id);
    const progress = (patch) => onProgress?.({ newId: id, status: 'running', ...patch });
    try {
      progress({ phase: 'prepare', progress: 0.02, message: '正在读取本地视频信息…' });
      let effectiveDuration = Number(duration) || 0;
      try {
        const probed = await ffprobeDuration(filePath, this.ffprobePath);
        if (probed) effectiveDuration = probed;
      } catch {
        // 保留前端传入的时长
      }
      if (!effectiveDuration) effectiveDuration = 600;

      progress({ phase: 'frames', progress: 0.08, message: '正在准备课堂关键帧…' });
      const { frames, interval } = await this._extractFrames(filePath, workDir, effectiveDuration, job.controller.signal, progress);
      if (!frames.length) throw new Error('未能从视频中抽取关键画面，请确认文件可被 FFmpeg 解码。');

      const transcript = await this._transcribe(filePath, workDir, job.controller.signal, progress);
      const notes = await this._describeFrames(frames, { title, courseName, teacher }, job.controller.signal, progress);
      const summary = await this._synthesize({
        notes,
        transcript,
        context: { title, courseName, teacher },
        duration: effectiveDuration,
        signal: job.controller.signal,
        onProgress: progress,
      });
      const result = {
        ...summary,
        meta: {
          model: this.settings.chatModel,
          baseUrl: this.settings.baseUrl,
          duration: effectiveDuration,
          frameCount: frames.length,
          frameIntervalSec: Math.round(interval * 100) / 100,
          transcriptUsed: transcript.used,
          transcriptNote: transcript.reason || '',
          generatedAt: new Date().toISOString(),
          cached: false,
        },
      };
      this.cache[id] = {
        signature,
        filePath: path.resolve(filePath),
        createdAt: new Date().toISOString(),
        result,
      };
      this._saveCache();
      progress({ phase: 'complete', progress: 1, message: '摘要生成完成。' });
      return result;
    } finally {
      signal?.removeEventListener('abort', abort);
      this.jobs.delete(id);
      try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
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
  validateBaseUrl,
  extractJsonObject,
  normalizeSummary,
  formatTimestamp,
};
