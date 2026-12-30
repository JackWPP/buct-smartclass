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

class AgentSession {
  constructor({
    gateway = new ModelGateway(), config = {}, systemPrompt = '', tools = [], onEvent,
    maxTurns = 24, maxToolCalls = 64, tokenBudget = 120000, abortSignal,
    checkpointDir, sessionId = 'default', workspaceRoot,
  } = {}) {
    for (const value of [maxTurns, maxToolCalls, tokenBudget]) {
      if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Invalid agent limit');
    }
    this.gateway = gateway;
    this.config = config;
    this.limits = { maxTurns, maxToolCalls, tokenBudget };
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
      pending: [], jsonMode: false, results: [], done: false,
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

  async request(signal) {
    const state = this.state;
    const native = this.tools.size && !state.jsonMode;
    const messages = state.jsonMode ? jsonMessages(state.messages, this.definitions) : state.messages;
    const options = { messages, signal, temperature: 0, phase: 'pi-agent', json: state.jsonMode };
    if (native) options.tools = this.definitions;
    const remaining = this.limits.tokenBudget - state.tokens;
    const estimate = Math.ceil(JSON.stringify([messages, options.tools]).length / 3);
    if (estimate >= remaining) throw new Error('tokenBudget exceeded');
    options.maxTokens = Math.min(6000, remaining - estimate);
    let reply;
    try {
      reply = await this.gateway.chat(this.config, options);
    } catch (error) {
      signal?.throwIfAborted();
      if (!native || !([400, 404, 422, 501].includes(error.httpStatus)
        || error.code === 'AI_EMPTY_RESPONSE' || /unsupported.*tools?|function calling.*unsupported/i.test(error.message))) throw error;
      state.jsonMode = true;
      return this.request(signal);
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
    if (!calls.length && native && (plan.length || !state.results.length)) state.jsonMode = true;
    if (!calls.length && native && !plan.length && !state.results.length && parsed.text === content) {
      return this.request(signal);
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
    const { id, function: fn } = state.pending[0];
    this.emit('tool_call', { id, name: fn.name, arguments: fn.arguments });
    signal?.throwIfAborted();
    let result;
    try {
      const tool = this.tools.get(fn.name);
      if (!tool) throw new Error('Unknown tool');
      const args = JSON.parse(fn.arguments);
      if (!args || Array.isArray(args) || typeof args !== 'object') throw new Error('Expected object arguments');
      result = await tool.execute(args, { signal, readFile: this.readFile, callId: id, results: state.results });
    } catch (error) {
      if (signal?.aborted || error.name === 'AbortError' || error.code === 'AI_CANCELLED' || error.httpStatus === 429) throw error;
      result = { error: error.message };
    }
    const content = JSON.stringify(result ?? null);
    state.messages.push({ role: 'tool', tool_call_id: id, content });
    state.results.push({ name: fn.name, result });
    state.pending.shift();
    state.toolCalls++;
    if (this.tools.get(fn.name)?.terminal && !result?.error) {
      state.pending = [];
      state.done = true;
    }
    await this.checkpoint();
    this.emit('tool_result', { id, name: fn.name, result });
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
        if (saved) this.state = JSON.parse(saved);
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
        state.pending = message.tool_calls || [];
        state.done = !state.pending.length;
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

module.exports = { AgentSession, fingerprint, writeAtomic };
