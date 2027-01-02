'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { ModelGateway } = require('./model-providers');

function fingerprint(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

async function writeAtomic(file, data) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(tmp, data, { mode: 0o600, flag: 'wx' });
    await fs.rename(tmp, file);
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

// Plugins are trusted application code. Only this capability accepts model-supplied paths.
function workspaceReader(root) {
  return async (relativePath) => {
    if (!root || !relativePath || path.isAbsolute(relativePath) || /[:\0]/.test(relativePath)) {
      throw new Error('Invalid workspace path');
    }
    const base = await fs.realpath(root);
    const candidate = path.resolve(base, relativePath);
    const lexical = path.relative(base, candidate);
    if (lexical.split(path.sep).includes('..') || path.isAbsolute(lexical)) throw new Error('Outside workspace');
    const file = await fs.realpath(candidate);
    const relative = path.relative(base, file);
    if (!relative || relative.split(path.sep).some(part => part === '..' || /^(?:\.smartclass|\.env(?:\..*)?)$/i.test(part))
      || path.isAbsolute(relative)) throw new Error('Outside workspace');
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error('Expected a small workspace file');
    return fs.readFile(file, 'utf8');
  };
}

function jsonReply(text) {
  let data;
  try {
    data = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/gi, ''));
  } catch {
    return { calls: [], text };
  }
  const calls = Array.isArray(data) ? data : data?.tool_calls ?? data?.plan ?? (data?.tool ? [data] : []);
  return { calls: Array.isArray(calls) ? calls : [], text: typeof data?.final === 'string' ? data.final : text };
}

function jsonMessages(messages, definitions) {
  const instructions = 'Return JSON {"plan":[{"name":"tool_name","arguments":{}}]} or {"final":"answer"}. Tools: ';
  return messages.map(message => {
    if (message.role === 'system') return { role: 'system', content: message.content + '\n' + instructions + JSON.stringify(definitions) };
    if (message.tool_calls) return { role: 'assistant', content: JSON.stringify({ tool_calls: message.tool_calls }) };
    if (message.role === 'tool') return { role: 'user', content: JSON.stringify({ resultFor: message.tool_call_id, result: message.content }) };
    return message;
  });
}

function formatCompactTime(ms) {
  const sec = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const NON_FALLBACK_ERROR_RE = /context[_ ]?length|too many tokens|maximum context|token limit|prompt is too long|invalid.*api.?key|authentication|unauthorized|forbidden|insufficient|quota|billing|balance|rate.?limit|too many requests/i;
const TOOL_UNSUPPORTED_RE = /unsupported.*tools?|function calling.*unsupported|tool[_ ]?choice|does not support tools?|not support function|tools?.*not supported/i;

function shouldFallbackToJsonMode(error) {
  if (!error) return false;
  if (error.httpStatus === 401 || error.httpStatus === 403 || error.httpStatus === 429) return false;
  const detail = `${error.message || ''} ${error.responseText || ''}`;
  if (NON_FALLBACK_ERROR_RE.test(detail)) return false;
  if (error.code === 'AI_EMPTY_RESPONSE') return true;
  if (TOOL_UNSUPPORTED_RE.test(detail)) return true;
  return [400, 404, 422, 501].includes(error.httpStatus);
}

function isValidCheckpointState(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  if (!Array.isArray(parsed.messages) || !parsed.messages.length) return false;
  if (!parsed.messages.every((m) => m && typeof m === 'object' && typeof m.role === 'string')) return false;
  if (!Array.isArray(parsed.results)) return false;
  if (!Array.isArray(parsed.pending)) return false;
  for (const field of ['turns', 'toolCalls', 'tokens']) {
    if (typeof parsed[field] !== 'number' || !Number.isFinite(parsed[field]) || parsed[field] < 0) return false;
  }
  return true;
}

function compactMessagesForWire(messages, { thresholdChars = 16000 } = {}) {
  if (!Array.isArray(messages) || !messages.length || !(thresholdChars > 0)) return messages;
  let totalChars = 0;
  for (const msg of messages) {
    totalChars += typeof msg.content === 'string' ? msg.content.length : JSON.stringify(msg.content ?? '').length;
    if (msg.tool_calls) totalChars += JSON.stringify(msg.tool_calls).length;
  }
  if (totalChars <= thresholdChars) return messages;

  const toolCallNames = new Map();
  let lastAssistantIdx = -1;
  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];
    if (msg.role === 'assistant') {
      lastAssistantIdx = i;
      if (Array.isArray(msg.tool_calls)) {
        for (const call of msg.tool_calls) {
          if (call?.id && call?.function?.name) toolCallNames.set(call.id, call.function.name);
        }
      }
    }
  }

  return messages.map((msg, idx) => {
    if (msg.role === 'assistant' && Array.isArray(msg.tool_calls) && idx < lastAssistantIdx) {
      let changed = false;
      const compactedCalls = msg.tool_calls.map((call) => {
        if (call?.function?.name !== 'write_knowledge_section' || typeof call.function.arguments !== 'string') return call;
        try {
          const parsed = JSON.parse(call.function.arguments);
          if (typeof parsed?.body === 'string' && parsed.body.length > 240) {
            changed = true;
            return {
              ...call,
              function: {
                ...call.function,
                arguments: JSON.stringify({
                  ...parsed,
                  body: `[已保存章节正文，共 ${parsed.body.length} 字]`,
                }),
              },
            };
          }
        } catch {
          // Leave malformed arguments untouched
        }
        return call;
      });
      return changed ? { ...msg, tool_calls: compactedCalls } : msg;
    }

    if (msg.role === 'tool' && typeof msg.content === 'string') {
      const toolName = toolCallNames.get(msg.tool_call_id);
      if (toolName === 'read_transcript_slice' && msg.content.length > 1000) {
        try {
          const data = JSON.parse(msg.content);
          if (Array.isArray(data?.items) && data.items.length > 0) {
            const lines = data.items.map((item) => {
              const suffix = item.nextCharOffset != null ? ` (nextCharOffset=${item.nextCharOffset})` : '';
              return `${item.id} [${formatCompactTime(item.startMs)}] ${item.text}${suffix}`;
            }).join('\n');
            return {
              ...msg,
              content: JSON.stringify({
                lectureId: data.lectureId,
                ref: data.ref,
                count: data.items.length,
                total: data.total,
                next: data.next,
                lines,
              }),
            };
          }
        } catch {
          // Leave non-JSON tool output untouched
        }
      } else if (toolName === 'list_visual_evidence' && msg.content.length > 800) {
        try {
          const data = JSON.parse(msg.content);
          if (Array.isArray(data?.items) && data.items.length > 0) {
            const lines = data.items.map((item) => {
              const cap = item.caption ? ` ${item.caption}` : '';
              return `${item.id} ${item.source} [${formatCompactTime(item.startMs)}]${cap}`;
            }).join('\n');
            return {
              ...msg,
              content: JSON.stringify({
                count: data.items.length,
                total: data.total,
                next: data.next,
                lines,
              }),
            };
          }
        } catch {
          // Leave non-JSON tool output untouched
        }
      } else if (idx < lastAssistantIdx && toolName === 'inspect_visual_frame' && msg.content.length > 400) {
        try {
          const data = JSON.parse(msg.content);
          if (typeof data?.caption === 'string' && data.caption.length > 240) {
            return {
              ...msg,
              content: JSON.stringify({
                id: data.id,
                caption: `${data.caption.slice(0, 220)}… [已压缩，原文共 ${data.caption.length} 字]`,
              }),
            };
          }
        } catch {
          // Leave non-JSON tool output untouched
        }
      } else if (idx < lastAssistantIdx && toolName === 'capture_video_frame' && msg.content.length > 400) {
        try {
          const data = JSON.parse(msg.content);
          if (typeof data?.caption === 'string' && data.caption.length > 240) {
            return {
              ...msg,
              content: JSON.stringify({
                id: data.id,
                source: data.source,
                startMs: data.startMs,
                reused: data.reused,
                caption: `${data.caption.slice(0, 220)}… [已压缩，原文共 ${data.caption.length} 字]`,
                ...(data.visionSkipped ? { visionSkipped: data.visionSkipped, note: data.note } : {}),
              }),
            };
          }
        } catch {
          // Leave non-JSON tool output untouched
        }
      } else if (idx < lastAssistantIdx && toolName === 'search_bundle_transcripts' && msg.content.length > 600) {
        try {
          const data = JSON.parse(msg.content);
          if (Array.isArray(data?.items) && data.items.length > 0) {
            const lines = data.items.map((item) => {
              const raw = String(item.text || '');
              const snippet = raw.length > 120 ? `${raw.slice(0, 120)}…` : raw;
              return `${item.id} [${formatCompactTime(item.startMs)}] ${snippet}`;
            }).join('\n');
            return {
              ...msg,
              content: JSON.stringify({
                count: data.items.length,
                total: data.total,
                next: data.next,
                lines,
              }),
            };
          }
        } catch {
          // Leave non-JSON tool output untouched
        }
      } else if (idx < lastAssistantIdx && toolName === 'read_student_notes' && msg.content.length > 600) {
        try {
          const data = JSON.parse(msg.content);
          if (Array.isArray(data?.items) && data.items.length > 0) {
            const lines = data.items.map((item) => {
              const raw = String(item.text || '');
              const snippet = raw.length > 160 ? `${raw.slice(0, 160)}…` : raw;
              const suffix = item.nextCharOffset != null ? ` (nextCharOffset=${item.nextCharOffset})` : '';
              return `${item.id} [${formatCompactTime(item.startMs)}] ${snippet}${suffix}`;
            }).join('\n');
            return {
              ...msg,
              content: JSON.stringify({
                count: data.items.length,
                total: data.total,
                next: data.next,
                lines,
              }),
            };
          }
        } catch {
          // Leave non-JSON tool output untouched
        }
      }
    }

    return msg;
  });
}

class AgentSession {
  constructor({
    gateway = new ModelGateway(), config = {}, systemPrompt = '', tools = [], onEvent,
    maxTurns = 24, maxToolCalls = 64, tokenBudget = 120000, maxOutputTokens = 16384, abortSignal,
    checkpointDir, sessionId = 'default', workspaceRoot,
    compactThresholdChars = 16000,
  } = {}) {
    for (const value of [maxTurns, maxToolCalls, tokenBudget]) {
      if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Invalid agent limit');
    }
    this.gateway = gateway;
    this.config = config;
    this.limits = { maxTurns, maxToolCalls, tokenBudget };
    this.maxOutputTokens = Number.isSafeInteger(maxOutputTokens) && maxOutputTokens > 0 ? maxOutputTokens : 16384;
    this.compactThresholdChars = Number.isFinite(compactThresholdChars) ? Math.max(0, compactThresholdChars) : 16000;
    this.signal = abortSignal;
    this.onEvent = onEvent;
    this.readFile = workspaceReader(workspaceRoot);
    this.tools = new Map();
    for (const tool of tools) {
      if (!/^[\w-]+$/.test(tool.name) || typeof tool.execute !== 'function' || this.tools.has(tool.name)) {
        throw new Error('Invalid or duplicate tool');
      }
      this.tools.set(tool.name, tool);
    }
    this.definitions = tools.map(({ name, description, parameters }) => ({
      type: 'function', function: { name, description, parameters: parameters || { type: 'object', properties: {} } },
    }));
    this.file = checkpointDir && path.join(checkpointDir, fingerprint(sessionId) + '.json');
    this.state = {
      messages: [{ role: 'system', content: systemPrompt }], turns: 0, toolCalls: 0, tokens: 0,
      pending: [], jsonMode: false, results: [], done: false, nudges: 0,
    };
  }

  emit(type, fields = {}) {
    this.onEvent?.({ type, turn: this.state.turns, ...fields });
  }

  async checkpoint() {
    if (!this.file) return;
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await writeAtomic(this.file, JSON.stringify(this.state));
    this.emit('checkpoint', { file: this.file });
  }

  async request(signal, { maxTokensOverride = null, truncationRetries = 0, emptyRetries = 0, plainTextRetries = 0, extraUserHint = null } = {}) {
    const state = this.state;
    const native = this.tools.size && !state.jsonMode;
    const wireMessages = compactMessagesForWire(state.messages, { thresholdChars: this.compactThresholdChars });
    const baseMessages = extraUserHint
      ? [...wireMessages, { role: 'user', content: extraUserHint }]
      : wireMessages;
    const messages = state.jsonMode ? jsonMessages(baseMessages, this.definitions) : baseMessages;
    const options = { messages, signal, temperature: 0, phase: 'pi-agent', json: state.jsonMode };
    if (native) options.tools = this.definitions;
    const remaining = this.limits.tokenBudget - state.tokens;
    const estimate = Math.ceil(JSON.stringify([messages, options.tools]).length / 3);
    if (estimate >= remaining) throw new Error('tokenBudget exceeded');
    const desiredMaxTokens = maxTokensOverride || this.maxOutputTokens;
    options.maxTokens = Math.min(desiredMaxTokens, remaining - estimate);
    let reply;
    try {
      reply = await this.gateway.chat(this.config, options);
    } catch (error) {
      signal?.throwIfAborted();
      if (error.code === 'AI_OUTPUT_TRUNCATED' && truncationRetries < 2) {
        const escalatedCap = Math.min(32768, remaining - estimate);
        if (truncationRetries === 0 && options.maxTokens < escalatedCap) {
          this.emit('truncation_retry', { attempt: 1, maxTokens: escalatedCap, withHint: false });
          return this.request(signal, { maxTokensOverride: escalatedCap, truncationRetries: 1, emptyRetries, plainTextRetries, extraUserHint });
        }
        const hint = '上一轮输出因超过单次长度上限被截断。请显著缩短本轮单次输出长度：每次只提交 1 个 write_knowledge_section，或将较长内容拆分后分轮调用工具提交。';
        this.emit('truncation_retry', { attempt: truncationRetries + 1, maxTokens: escalatedCap, withHint: true });
        return this.request(signal, {
          maxTokensOverride: Math.max(options.maxTokens, escalatedCap),
          truncationRetries: 2,
          emptyRetries,
          plainTextRetries,
          extraUserHint: hint,
        });
      }
      if (error.code === 'AI_EMPTY_RESPONSE' && native && (state.turns > 0 || state.results.length > 0)) {
        if (emptyRetries < 2) {
          this.emit('empty_retry', { attempt: emptyRetries + 1 });
          return this.request(signal, {
            maxTokensOverride,
            truncationRetries,
            emptyRetries: emptyRetries + 1,
            plainTextRetries,
            extraUserHint: emptyRetries === 0
              ? extraUserHint
              : '上一轮返回了空响应，请继续调用工具完成剩余步骤；若章节已写完，请直接调用终结工具提交最终文档。',
          });
        }
        throw error;
      }
      if (!native || !shouldFallbackToJsonMode(error)) throw error;
      this.emit('mode_fallback', { mode: 'json', code: error.code || null, httpStatus: error.httpStatus || null, message: error.message });
      state.jsonMode = true;
      return this.request(signal, { plainTextRetries });
    }
    signal?.throwIfAborted();
    const message = reply.choices?.[0]?.message ?? reply;
    const content = String(message.text ?? message.content ?? '').trim();
    const calls = message.toolCalls ?? message.tool_calls ?? [];
    const usage = reply.usage?.total_tokens;
    state.tokens += Number(usage) || estimate + Math.ceil((content.length + JSON.stringify(calls).length) / 3);
    if (state.tokens > this.limits.tokenBudget) throw new Error('tokenBudget exceeded');
    const parsed = jsonReply(content);
    const plan = calls.length ? calls : parsed.calls;
    if (!calls.length && native && plan.length) state.jsonMode = true;
    if (!calls.length && native && !plan.length && !state.results.length && parsed.text === content) {
      if (plainTextRetries < 2 && state.turns + 1 < this.limits.maxTurns) {
        this.emit('plain_text_retry', { attempt: plainTextRetries + 1, turn: state.turns });
        state.turns++;
        if (plainTextRetries === 0) {
          return this.request(signal, {
            plainTextRetries: 1,
            extraUserHint: '请直接调用可用工具完成任务，不要仅输出纯文本说明。',
          });
        }
        this.emit('mode_fallback', {
          mode: 'json',
          code: 'PLAIN_TEXT_FALLBACK',
          httpStatus: null,
          message: 'Native tool mode returned plain text without tool calls',
        });
        state.jsonMode = true;
        return this.request(signal, {
          plainTextRetries: 2,
          extraUserHint: '请按 JSON 工具计划格式调用工具，不要仅输出纯文本。',
        });
      }
    }
    const pending = plan.map((call, i) => {
      const fn = call.function || call;
      return {
        id: call.id || 'call_' + (state.turns + 1) + '_' + i, type: 'function',
        function: { name: fn.name || fn.tool, arguments: typeof fn.arguments === 'string'
          ? fn.arguments : JSON.stringify(fn.arguments ?? fn.args ?? {}) },
      };
    });
    return { role: 'assistant', content: pending.length ? content : parsed.text, ...(pending.length && { tool_calls: pending }) };
  }

  async executeNext(signal) {
    const state = this.state;
    if (state.toolCalls >= this.limits.maxToolCalls) throw new Error('maxToolCalls exceeded');
    const firstTool = this.tools.get(state.pending[0]?.function?.name);
    let batchCount = 1;
    if (firstTool?.concurrent && state.pending.length > 1) {
      const maxBatch = Math.min(4, state.pending.length, this.limits.maxToolCalls - state.toolCalls);
      while (batchCount < maxBatch) {
        const nextTool = this.tools.get(state.pending[batchCount]?.function?.name);
        if (!nextTool?.concurrent || nextTool.terminal) break;
        batchCount += 1;
      }
    }
    const batch = state.pending.slice(0, batchCount);
    for (const entry of batch) {
      this.emit('tool_call', { id: entry.id, name: entry.function.name, arguments: entry.function.arguments });
    }
    signal?.throwIfAborted();
    const settled = await Promise.allSettled(batch.map(async (entry) => {
      const { id, function: fn } = entry;
      try {
        const tool = this.tools.get(fn.name);
        if (!tool) throw new Error('Unknown tool');
        const args = JSON.parse(fn.arguments);
        if (!args || Array.isArray(args) || typeof args !== 'object') throw new Error('Expected object arguments');
        const result = await tool.execute(args, { signal, readFile: this.readFile, callId: id, results: state.results });
        return { entry, result, fatal: null };
      } catch (error) {
        if (signal?.aborted || error.name === 'AbortError' || error.code === 'AI_CANCELLED' || error.httpStatus === 429) {
          return { entry, result: null, fatal: error };
        }
        return { entry, result: { error: error.message }, fatal: null };
      }
    }));
    const outcomes = settled.map((item, idx) => (
      item.status === 'fulfilled'
        ? item.value
        : { entry: batch[idx], result: null, fatal: item.reason }
    ));
    const succeeded = [];
    const completedEntries = new Set();
    let fatalError = null;
    for (const outcome of outcomes) {
      if (outcome.fatal) {
        if (!fatalError) fatalError = outcome.fatal;
        continue;
      }
      const { entry, result } = outcome;
      const { id, function: fn } = entry;
      const tool = this.tools.get(fn.name);
      const formatted = (!result?.error && typeof tool?.formatToolMessage === 'function')
        ? tool.formatToolMessage(result)
        : result;
      const content = typeof formatted === 'string' ? formatted : JSON.stringify(formatted ?? null);
      state.messages.push({ role: 'tool', tool_call_id: id, content });
      state.results.push({ name: fn.name, result });
      state.toolCalls++;
      completedEntries.add(entry);
      succeeded.push(outcome);
      if (tool?.terminal && !result?.error) {
        state.pending = [];
        state.done = true;
      }
    }
    if (!state.done && completedEntries.size > 0) {
      state.pending = state.pending.filter((entry) => !completedEntries.has(entry));
    }
    if (succeeded.length > 0) {
      await this.checkpoint();
      for (const { entry, result } of succeeded) {
        this.emit('tool_result', { id: entry.id, name: entry.function.name, result });
      }
    }
    if (fatalError) throw fatalError;
  }

  async run(prompt, { resume = false, signal = this.signal } = {}) {
    if (this.running) throw new Error('Session already running');
    this.running = true;
    try {
      signal?.throwIfAborted();
      if (resume && this.file) {
        const saved = await fs.readFile(this.file, 'utf8').catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
        if (saved !== undefined) {
          let parsed;
          try {
            parsed = JSON.parse(saved);
          } catch {
            parsed = null;
          }
          if (!isValidCheckpointState(parsed)) {
            this.emit('checkpoint_corrupt', { file: this.file });
            throw Object.assign(new Error('断点文件已损坏，无法恢复。'), { code: 'CHECKPOINT_CORRUPT' });
          }
          this.state = parsed;
        }
      }
      const state = this.state;
      if (state.messages.length === 1 || (!resume && state.done)) {
        state.done = false;
        state.messages.push({ role: 'user', content: String(prompt) });
      }
      while (!state.done) {
        signal?.throwIfAborted();
        if (state.pending.length) {
          await this.executeNext(signal);
          continue;
        }
        if (state.turns >= this.limits.maxTurns) throw new Error('maxTurns exceeded');
        this.emit('turn_start', { turn: state.turns + 1 });
        const message = await this.request(signal);
        state.turns++;
        state.messages.push(message);
        // Copy tool_calls so executeNext() shifting state.pending never mutates message history.
        state.pending = [...(message.tool_calls || [])];
        const hasTerminal = [...this.tools.values()].some(tool => tool.terminal);
        if (!state.pending.length && hasTerminal && (state.nudges || 0) < 2 && state.turns < this.limits.maxTurns) {
          state.nudges = (state.nudges || 0) + 1;
          state.messages.push({
            role: 'user',
            content: '请直接调用工具继续完成任务，不要只回复进度文字；写完章节后请调用终结工具提交最终文档。',
          });
          state.done = false;
        } else {
          state.done = !state.pending.length;
        }
        await this.checkpoint();
        this.emit('assistant_message', { message });
      }
      signal?.throwIfAborted();
      const output = { text: state.messages.at(-1).content, turns: state.turns, results: state.results, tokens: state.tokens };
      this.emit('complete', output);
      return output;
    } catch (error) {
      this.emit('error', { message: error.message, code: error.code });
      throw error;
    } finally {
      this.running = false;
    }
  }
}

module.exports = { AgentSession, fingerprint, writeAtomic, compactMessagesForWire };
