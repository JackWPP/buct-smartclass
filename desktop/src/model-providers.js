'use strict';

const fs = require('node:fs');
const path = require('node:path');

const PROVIDERS = new Set(['magpie', 'deepseek', 'openai-compatible']);
const DEFAULT_BASE_URLS = {
  magpie: 'http://127.0.0.1:3425/v1',
  deepseek: 'https://api.deepseek.com',
  'openai-compatible': 'http://127.0.0.1:11434/v1',
};
const DASHSCOPE_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
const DASHSCOPE_ASR_MODELS = Object.freeze([
  { id: 'paraformer-v2', label: 'DashScope Paraformer v2', baseUrl: DASHSCOPE_BASE_URL },
  { id: 'sensevoice-v1', label: 'DashScope SenseVoice v1', baseUrl: DASHSCOPE_BASE_URL },
  { id: 'qwen-audio-asr', label: 'DashScope Qwen Audio ASR', baseUrl: DASHSCOPE_BASE_URL },
]);
const DASHSCOPE_ASR_MODEL_IDS = new Set(DASHSCOPE_ASR_MODELS.map((item) => item.id));

function isDashScopeAsrModel(model) {
  const id = cleanText(model).toLowerCase();
  if (!id) return false;
  return DASHSCOPE_ASR_MODEL_IDS.has(id) || DASHSCOPE_ASR_MODEL_IDS.has(id.replace(/^bailian\//, ''));
}

function getDashScopeAsrPreset(model) {
  const id = cleanText(model).toLowerCase().replace(/^bailian\//, '');
  return DASHSCOPE_ASR_MODELS.find((item) => item.id === id) || null;
}

function retryDelayMs(attempt, retryAfterHeader = null) {
  const retryAfter = retryAfterHeader == null ? NaN : Number(retryAfterHeader);
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.min(60000, Math.round(retryAfter * 1000));
  }
  const base = Math.min(30000, 600 * (2 ** attempt));
  const jitter = 0.75 + Math.random() * 0.5;
  return Math.round(base * jitter);
}

function isMaxTokensRejectedError(error) {
  if (error?.httpStatus !== 400) return false;
  const text = `${error.responseText || ''} ${error.message || ''}`;
  return /max_tokens|max_completion_tokens|max output tokens|output.?tokens.*(?:limit|large|exceed|range)|invalid.*max.?tokens/i.test(text);
}

function audioMimeType(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (ext === '.ogg') return 'audio/ogg';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.m4a') return 'audio/mp4';
  if (ext === '.flac') return 'audio/flac';
  if (ext === '.webm') return 'audio/webm';
  return 'audio/wav';
}

function cleanText(value) {
  return String(value ?? '').replace(/\r\n/g, '\n').trim();
}

function truncate(value, max = 500) {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function providerError(message, code, details = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, details);
  return error;
}

function normalizeProvider(value) {
  const provider = cleanText(value || 'magpie').toLowerCase();
  if (provider === 'openai' || provider === 'openai_compatible' || provider === 'custom') return 'openai-compatible';
  if (!PROVIDERS.has(provider)) throw providerError('不支持的模型提供方。', 'AI_PROVIDER_INVALID');
  return provider;
}

function validateBaseUrl(value, provider = 'magpie') {
  const fallback = DEFAULT_BASE_URLS[normalizeProvider(provider)];
  let parsed;
  try {
    parsed = new URL(cleanText(value) || fallback);
  } catch {
    throw providerError('模型服务地址格式无效。', 'AI_ENDPOINT_INVALID');
  }
  if (!['https:', 'http:'].includes(parsed.protocol)) {
    throw providerError('模型服务地址只支持 http:// 或 https://。', 'AI_ENDPOINT_INVALID');
  }
  if (parsed.username || parsed.password) throw providerError('请在 API Key 输入框中保存凭据，不要写入服务地址。', 'AI_ENDPOINT_INVALID');
  if (parsed.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsed.hostname)) {
    throw providerError('非本机模型服务必须使用 https://。', 'AI_ENDPOINT_INSECURE');
  }
  return parsed.toString().replace(/\/+$/, '');
}

function normalizeProviderConfig(config = {}, capability = 'text') {
  const provider = normalizeProvider(config.provider);
  return {
    provider,
    baseUrl: validateBaseUrl(config.baseUrl, provider),
    model: cleanText(config.model).slice(0, 200),
    capability: config.capability || capability,
  };
}

function endpointFor(config, kind) {
  const base = config.baseUrl;
  if (kind === 'asr' && config.provider === 'deepseek') return `${base}/v1/tools/asr`;
  if (kind === 'asr') return `${base}/audio/transcriptions`;
  if (kind === 'models') return `${base}/models`;
  return `${base}/chat/completions`;
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(providerError('已取消 AI 任务。', 'AI_CANCELLED'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(providerError('已取消 AI 任务。', 'AI_CANCELLED'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function parseModelList(payload) {
  const models = Array.isArray(payload?.data) ? payload.data : (Array.isArray(payload?.models) ? payload.models : []);
  return models.map((model) => {
    const input = model?.modalities?.input;
    return {
      id: cleanText(model?.id),
      displayName: cleanText(model?.display_name || model?.magpie_label || model?.id),
      ownedBy: cleanText(model?.owned_by),
      input: Array.isArray(input) ? input.map(String) : [],
      contextLength: Number(model?.context_length || model?.context_window || model?.max_input_tokens) || null,
      maxOutputTokens: Number(model?.max_output_tokens) || null,
      nativeEndpoints: Array.isArray(model?.native_endpoints) ? model.native_endpoints.map(String) : [],
    };
  }).filter((model) => model.id);
}

function modelSupports(model, modality) {
  if (!model || !Array.isArray(model.input) || !model.input.length) return null;
  return model.input.includes(modality);
}

class ModelGateway {
  constructor({ getApiKey = () => '', fetchImpl = fetch, retryLimit = 4, onUsage = null } = {}) {
    this.getApiKey = getApiKey;
    this.fetchImpl = fetchImpl;
    this.retryLimit = retryLimit === undefined || retryLimit === null ? 4 : Math.max(0, Number(retryLimit) || 0);
    this.onUsage = typeof onUsage === 'function' ? onUsage : null;
  }

  _key(config) {
    return cleanText(this.getApiKey(config.provider, config));
  }

  async _fetchOnce(url, config, { method = 'POST', headers = {}, body = null, signal = null, timeoutMs = 180000 } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('timeout')), Math.max(5000, Number(timeoutMs) || 180000));
    const onAbort = () => controller.abort(new Error('cancelled'));
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      const auth = this._key(config);
      return await this.fetchImpl(url, {
        method,
        headers: { Accept: 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}), ...headers },
        body,
        signal: controller.signal,
      });
    } catch (error) {
      if (signal?.aborted) throw providerError('已取消 AI 任务。', 'AI_CANCELLED', { cause: error });
      if (error?.name === 'AbortError' || error?.name === 'TimeoutError' || controller.signal.aborted) {
        throw providerError('访问模型服务超时，请检查网络和服务状态。', 'AI_TIMEOUT', { cause: error });
      }
      throw providerError(`无法连接模型服务：${error.message}`, 'AI_NETWORK', { cause: error });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  async _request(url, config, options = {}) {
    let lastError = null;
    for (let attempt = 0; attempt <= this.retryLimit; attempt += 1) {
      if (options.signal?.aborted) throw providerError('已取消 AI 任务。', 'AI_CANCELLED');
      let response;
      try {
        response = await this._fetchOnce(url, config, options);
      } catch (error) {
        if (options.signal?.aborted || error.code === 'AI_CANCELLED') throw error;
        const transient = error.code === 'AI_NETWORK' || error.code === 'AI_TIMEOUT';
        if (!transient || attempt >= this.retryLimit) throw error;
        lastError = error;
        await sleep(retryDelayMs(attempt), options.signal);
        continue;
      }
      const text = await response.text();
      if (response.ok) {
        let payload;
        try { payload = text ? JSON.parse(text) : {}; } catch { payload = { text }; }
        return { payload, response, rawText: text };
      }
      const retryable = [408, 409, 429, 500, 502, 503, 504].includes(response.status);
      const error = providerError(`模型服务返回 HTTP ${response.status}：${truncate(text, 500)}`, 'AI_HTTP_ERROR', {
        httpStatus: response.status,
        responseText: truncate(text, 2000),
      });
      if (!retryable || attempt >= this.retryLimit) throw error;
      lastError = error;
      await sleep(retryDelayMs(attempt, response.headers.get('retry-after')), options.signal);
    }
    throw lastError || providerError('模型请求失败。', 'AI_REQUEST_FAILED');
  }

  async listModels(rawConfig, { signal = null, timeoutMs = 30000 } = {}) {
    const config = normalizeProviderConfig(rawConfig);
    const { payload } = await this._request(endpointFor(config, 'models'), config, { method: 'GET', signal, timeoutMs });
    return parseModelList(payload);
  }

  async chat(rawConfig, {
    messages,
    tools,
    maxTokens = 3000,
    temperature = 0.2,
    json = false,
    signal = null,
    timeoutMs = 180000,
    phase = '',
    nodeId = '',
    parentNodeId = '',
    attempt = 1,
  }) {
    const startedAt = Date.now();
    const config = normalizeProviderConfig(rawConfig);
    if (!config.model) throw providerError('请填写用于生成内容的模型。', 'AI_MODEL_REQUIRED');
    if (!Array.isArray(messages) || !messages.length) throw providerError('模型请求缺少消息内容。', 'AI_MESSAGES_REQUIRED');
    let effectiveMaxTokens = Math.max(1, Math.round(maxTokens));
    let clampedMaxTokens = false;
    let usedJsonMode = Boolean(json);
    const makeBody = (withJson, tokenLimit) => JSON.stringify({
      model: config.model,
      messages,
      ...(tools?.length ? { tools } : {}),
      temperature,
      max_tokens: Math.max(1, Math.round(tokenLimit)),
      ...(withJson ? { response_format: { type: 'json_object' } } : {}),
    });
    let result;
    for (;;) {
      try {
        result = await this._request(endpointFor(config, 'chat'), config, {
          headers: { 'Content-Type': 'application/json' },
          body: makeBody(usedJsonMode, effectiveMaxTokens),
          signal,
          timeoutMs,
        });
        break;
      } catch (error) {
        if (error.httpStatus === 400 && !clampedMaxTokens && effectiveMaxTokens > 8192 && isMaxTokensRejectedError(error)) {
          clampedMaxTokens = true;
          effectiveMaxTokens = effectiveMaxTokens > 16384 ? 16384 : 8192;
          continue;
        }
        if (error.httpStatus === 400 && usedJsonMode) {
          usedJsonMode = false;
          continue;
        }
        throw error;
      }
    }
    const choice = result.payload?.choices?.[0];
    const content = choice?.message?.content;
    let text = '';
    if (typeof content === 'string') text = content;
    else if (Array.isArray(content)) text = content.map((part) => (typeof part === 'string' ? part : part?.text || '')).join('');
    text = cleanText(text);
    const finishReason = cleanText(choice?.finish_reason || result.payload?.stop_reason);
    try {
      this.onUsage?.({
        provider: config.provider,
        capability: config.capability,
        phase: cleanText(phase),
        nodeId: cleanText(nodeId),
        parentNodeId: cleanText(parentNodeId),
        attempt: Math.max(1, Number(attempt) || 1),
        model: config.model,
        maxTokens: effectiveMaxTokens,
        elapsedMs: Date.now() - startedAt,
        finishReason: finishReason || 'unknown',
        usage: result.payload?.usage || null,
        jsonMode: usedJsonMode,
      });
    } catch {}
    if (['length', 'max_tokens'].includes(finishReason.toLowerCase())) {
      throw providerError('模型输出达到长度上限，结果已截断；请减少单块内容或增大输出限制。', 'AI_OUTPUT_TRUNCATED', { finishReason });
    }
    const toolCalls = tools?.length && choice?.message?.tool_calls;
    if (!text && !toolCalls?.length) throw providerError('模型没有返回可用的文本内容。', 'AI_EMPTY_RESPONSE');
    return {
      text, usage: result.payload?.usage || null, finishReason, jsonMode: usedJsonMode, model: config.model,
      ...(toolCalls?.length ? { toolCalls } : {}),
    };
  }

  async transcribe(rawConfig, {
    filePath,
    signal = null,
    timeoutMs = 180000,
    language = '',
    prompt = '',
    responseFormat = 'verbose_json',
  } = {}) {
    const config = normalizeProviderConfig(rawConfig, 'asr');
    if (!filePath || !fs.existsSync(filePath)) throw providerError('找不到待转写的音频文件。', 'ASR_INPUT_MISSING');
    if (config.provider !== 'deepseek' && !config.model) {
      throw providerError('请填写语音转写模型。', 'AI_MODEL_REQUIRED');
    }
    const audioBytes = fs.readFileSync(filePath);
    const mimeType = audioMimeType(filePath);
    const fileName = path.basename(filePath);
    const requestedFormat = cleanText(responseFormat || 'verbose_json') || 'verbose_json';
    const buildForm = (fmt) => {
      const form = new FormData();
      form.append('file', new Blob([audioBytes], { type: mimeType }), fileName);
      if (config.provider !== 'deepseek') {
        form.append('model', config.model);
        if (cleanText(language)) form.append('language', cleanText(language));
        if (cleanText(prompt)) form.append('prompt', cleanText(prompt));
        form.append('response_format', fmt);
        if (fmt === 'verbose_json') form.append('timestamp_granularities[]', 'segment');
      }
      return form;
    };
    let response;
    let activeFormat = requestedFormat;
    try {
      response = await this._request(endpointFor(config, 'asr'), config, {
        body: buildForm(activeFormat),
        signal,
        timeoutMs,
      });
    } catch (error) {
      if (config.provider === 'deepseek' || error.httpStatus !== 400 || activeFormat !== 'verbose_json') {
        throw error;
      }
      activeFormat = 'json';
      response = await this._request(endpointFor(config, 'asr'), config, {
        body: buildForm(activeFormat),
        signal,
        timeoutMs,
      });
    }
    const { payload, rawText } = response;
    const text = cleanText(payload?.text || payload?.transcript || (typeof rawText === 'string' && !rawText.trimStart().startsWith('{') ? rawText : ''));
    return {
      text,
      durationMs: Number(payload?.duration_ms) || (Number(payload?.duration) > 0 ? Math.round(Number(payload.duration) * 1000) : null),
      requestId: cleanText(payload?.request_id) || null,
      segments: Array.isArray(payload?.segments) ? payload.segments : [],
    };
  }
}

module.exports = {
  DEFAULT_BASE_URLS,
  DASHSCOPE_BASE_URL,
  DASHSCOPE_ASR_MODELS,
  isDashScopeAsrModel,
  getDashScopeAsrPreset,
  retryDelayMs,
  ModelGateway,
  normalizeProvider,
  normalizeProviderConfig,
  validateBaseUrl,
  endpointFor,
  parseModelList,
  modelSupports,
  providerError,
  truncate,
};
