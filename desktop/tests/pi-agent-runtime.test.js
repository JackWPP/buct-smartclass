'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const { AgentSession } = require('../src/pi-agent-runtime');
const { ModelGateway } = require('../src/model-providers');

async function temp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pi-agent-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

function call(value, id = 'c1') {
  return { id, type: 'function', function: { name: 'double', arguments: JSON.stringify({ value }) } };
}

const double = { name: 'double', description: 'Double', execute: ({ value }) => value * 2 };

test('ModelGateway forwards native tools, including empty text, and maintains multi-turn history', async t => {
  const events = [];
  const requests = [];
  const gateway = new ModelGateway({
    getApiKey: () => 'mock',
    fetchImpl: async (url, init) => {
      const payload = JSON.parse(init.body);
      requests.push(payload);
      const n = requests.length;
      const message = n < 3 ? { content: null, tool_calls: [call(n, 'c' + n)] } : { content: 'done' };
      return Response.json({ choices: [{ message }], usage: { total_tokens: 100 } });
    },
  });
  const session = new AgentSession({
    gateway, config: { model: 'mock' }, systemPrompt: 'test', tools: [double], checkpointDir: await temp(t),
    onEvent: event => events.push(event.type),
  });
  const output = await session.run('go');
  assert.equal(output.text, 'done');
  assert.equal(output.tokens, 300);
  assert.deepEqual(output.results.map(item => item.result), [2, 4]);
  assert.equal(requests[0].tools[0].function.name, 'double');
  assert.deepEqual(requests[2].messages.map(item => item.role), ['system', 'user', 'assistant', 'tool', 'assistant', 'tool']);
  assert.equal(requests[2].messages.at(-1).tool_call_id, 'c2');
  assert.deepEqual([...new Set(events)].sort(), ['assistant_message', 'checkpoint', 'complete', 'tool_call', 'tool_result', 'turn_start']);
  assert.equal(events.filter(event => event === 'checkpoint').length, 5);
});

test('JSON plan fallback for rejected native schemas, malformed arguments and unknown tools', async () => {
  let attempt = 0;
  const gateway = { async chat(config, options) {
    if (!attempt++) throw Object.assign(new Error('invalid parameter'), { httpStatus: 400 });
    assert.equal(options.tools, undefined);
    assert.match(options.messages[0].content, /double/);
    if (attempt === 2) return { text: JSON.stringify({ plan: [
      { name: 'double', arguments: '{' }, { name: 'unknown' }, { name: 'double', args: { value: 8 } },
    ] }) };
    assert.equal(options.messages.some(item => item.role === 'tool' || item.tool_calls), false);
    return { text: '{"final":"16"}' };
  } };
  const { results, text } = await new AgentSession({ gateway, tools: [double] }).run('go');
  assert.equal(text, '16');
  assert.ok(results[0].result.error);
  assert.match(results[1].result.error, /Unknown tool/);
  assert.equal(results[2].result, 16);
});

test('resumes the outstanding call in a batch after a rate limit, without replaying completed calls', async t => {
  const checkpointDir = await temp(t);
  const executed = [];
  let first = true;
  const tools = [{ name: 'double', execute({ value }) {
    if (value === 3 && first) {
      first = false;
      throw Object.assign(new Error('retry'), { httpStatus: 429 });
    }
    executed.push(value);
    return value * 2;
  } }];
  const gateway = { chat: async (_, { messages }) => messages.length === 2
    ? { toolCalls: [call(2), call(3, 'c2')] } : { text: 'ok' } };
  const options = { checkpointDir, sessionId: '../test', gateway, tools };
  await assert.rejects(new AgentSession(options).run('go'), /retry/);
  const resume = () => new AgentSession(options).run('go', { resume: true });
  assert.equal((await resume()).text, 'ok');
  assert.equal((await resume()).results.length, 2);
  assert.deepEqual(executed, [2, 3]);
  assert.equal((await fs.readdir(checkpointDir)).length, 1);
});

test('aborts before a call or between tools and emits an error', async () => {
  const controller = new AbortController();
  const events = [];
  let count = 0;
  const session = new AgentSession({
    gateway: { chat: async () => ({ toolCalls: [call(1), call(2, 'next')] }) },
    tools: [{ name: 'double', execute() { count++; controller.abort(); return 2; } }],
    abortSignal: controller.signal, onEvent: event => events.push(event.type),
  });
  await assert.rejects(session.run('go'), { name: 'AbortError' });
  await assert.rejects(session.run('go'), { name: 'AbortError' });
  assert.equal(count, 1);
  assert.equal(events.at(-1), 'error');
});

test('enforces all budgets before additional work', async () => {
  const gateway = { chat: async () => ({ toolCalls: [call(1)] }) };
  for (const key of ['maxTurns', 'maxToolCalls', 'tokenBudget']) {
    const session = new AgentSession({ gateway, tools: [double], [key]: 1 });
    await assert.rejects(session.run('go'), new RegExp(key));
    assert.ok(session.state.results.length <= 1);
  }
});

test('file capability confines reads to regular workspace files, including through links', async t => {
  const dir = await temp(t);
  const root = path.join(dir, 'root');
  await fs.mkdir(root);
  await fs.writeFile(path.join(dir, 'outside'), 'external');
  await fs.writeFile(path.join(root, 'inside'), 'ok');
  await fs.symlink(dir, path.join(root, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  const session = new AgentSession({ workspaceRoot: root });
  assert.equal(await session.readFile('inside'), 'ok');
  for (const name of ['../outside', 'link/outside', path.join(dir, 'outside'), 'inside:other']) {
    await assert.rejects(session.readFile(name));
  }
  assert.equal((await fs.readFile(path.join(dir, 'outside'), 'utf8')), 'external');
});
