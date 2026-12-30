'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const { AgentSession, compactMessagesForWire } = require('../src/pi-agent-runtime');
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
  assert.equal(requests[2].messages[2].tool_calls.length, 1);
  assert.equal(requests[2].messages[2].tool_calls[0].id, 'c1');
  assert.equal(requests[2].messages[4].tool_calls.length, 1);
  assert.equal(requests[2].messages[4].tool_calls[0].id, 'c2');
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

test('nudges the model to continue calling tools when a terminal tool has not yet completed', async () => {
  let step = 0;
  const gateway = {
    async chat(_config, { messages }) {
      step += 1;
      if (step === 1) return { toolCalls: [call(4, 'c1')] };
      if (step === 2) return { text: '正在继续整理中…' };
      assert.equal(messages.at(-1).role, 'user');
      return { toolCalls: [{ id: 'c2', type: 'function', function: { name: 'finish', arguments: '{"ok":true}' } }] };
    },
  };
  const finish = { name: 'finish', description: 'Done', terminal: true, execute: args => args };
  const session = new AgentSession({ gateway, tools: [double, finish] });
  const output = await session.run('go');
  assert.equal(step, 3);
  assert.equal(output.results.at(-1).name, 'finish');
  assert.deepEqual(output.results.at(-1).result, { ok: true });
});

test('runs consecutive concurrent read-only tool calls in parallel while preserving result order', async () => {
  let active = 0;
  let peak = 0;
  const slowRead = {
    name: 'slow_read',
    description: 'Concurrent read-only tool',
    concurrent: true,
    execute: async ({ n, delay }) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, delay));
      active -= 1;
      return { n };
    },
  };
  let turn = 0;
  const gateway = {
    async chat() {
      turn += 1;
      if (turn === 1) {
        return {
          toolCalls: [
            { id: 'c1', type: 'function', function: { name: 'slow_read', arguments: JSON.stringify({ n: 1, delay: 40 }) } },
            { id: 'c2', type: 'function', function: { name: 'slow_read', arguments: JSON.stringify({ n: 2, delay: 10 }) } },
            { id: 'c3', type: 'function', function: { name: 'slow_read', arguments: JSON.stringify({ n: 3, delay: 25 }) } },
          ],
        };
      }
      return { text: 'done' };
    },
  };
  const session = new AgentSession({ gateway, tools: [slowRead] });
  const output = await session.run('go');
  assert.ok(peak >= 2, `expected parallel execution (peak >= 2), got peak=${peak}`);
  assert.deepEqual(output.results.map((r) => r.result.n), [1, 2, 3]);
});

test('compactMessagesForWire shrinks transcript/visual JSON and older section bodies without mutating state.messages', () => {
  const bigItems = Array.from({ length: 60 }, (_, i) => ({
    id: `L1:T${String(i + 1).padStart(3, '0')}`,
    startMs: i * 10000,
    text: `第${i + 1}句量子力学讲解内容`,
  }));
  const longBody = '量子力学章节正文内容。'.repeat(120);
  const messages = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'go' },
    {
      role: 'assistant',
      content: '',
      tool_calls: [
        { id: 'tc_tr', type: 'function', function: { name: 'read_transcript_slice', arguments: '{"lectureId":"L1"}' } },
        { id: 'tc_vis', type: 'function', function: { name: 'list_visual_evidence', arguments: '{}' } },
      ],
    },
    {
      role: 'tool',
      tool_call_id: 'tc_tr',
      content: JSON.stringify({ lectureId: 'abc', ref: 'L1', items: bigItems, total: 60, next: null }),
    },
    {
      role: 'tool',
      tool_call_id: 'tc_vis',
      content: JSON.stringify({
        items: Array.from({ length: 20 }, (_, i) => ({
          id: `L1:P${String(i + 1).padStart(2, '0')}`,
          source: 'ppt',
          lectureId: 'abc1234567890',
          startMs: i * 60000,
          caption: '',
        })),
        total: 20,
        next: null,
      }),
    },
    {
      role: 'assistant',
      content: '',
      tool_calls: [
        {
          id: 'tc_sec1',
          type: 'function',
          function: {
            name: 'write_knowledge_section',
            arguments: JSON.stringify({ title: '第一章', body: longBody, evidence: ['L1:T001'] }),
          },
        },
      ],
    },
    { role: 'tool', tool_call_id: 'tc_sec1', content: '{"saved":true,"title":"第一章"}' },
    {
      role: 'assistant',
      content: '',
      tool_calls: [
        {
          id: 'tc_sec2',
          type: 'function',
          function: {
            name: 'write_knowledge_section',
            arguments: JSON.stringify({ title: '第二章', body: longBody, evidence: ['L1:T002'] }),
          },
        },
      ],
    },
    { role: 'tool', tool_call_id: 'tc_sec2', content: '{"saved":true,"title":"第二章"}' },
  ];

  // Below threshold: returns exact same reference untouched
  assert.equal(compactMessagesForWire(messages, { thresholdChars: 999999 }), messages);

  // Above threshold: compacts transcript/visual JSON and older write_knowledge_section body, keeps latest verbatim
  const beforeLen = JSON.stringify(messages).length;
  const compacted = compactMessagesForWire(messages, { thresholdChars: 1000 });
  const afterLen = JSON.stringify(compacted).length;
  assert.ok(afterLen < beforeLen * 0.65, `expected >35% wire reduction: ${beforeLen} -> ${afterLen}`);

  const trWire = JSON.parse(compacted[3].content);
  assert.equal(trWire.count, 60);
  assert.match(trWire.lines, /L1:T001 \[0:00\] 第1句量子力学讲解内容/);

  const visWire = JSON.parse(compacted[4].content);
  assert.equal(visWire.count, 20);
  assert.match(visWire.lines, /L1:P01 ppt \[0:00\]/);

  // Older section body replaced while title & evidence kept; most recent assistant turn stays verbatim
  const sec1Args = JSON.parse(compacted[5].tool_calls[0].function.arguments);
  assert.equal(sec1Args.title, '第一章');
  assert.deepEqual(sec1Args.evidence, ['L1:T001']);
  assert.match(sec1Args.body, /已保存章节正文/);

  const sec2Args = JSON.parse(compacted[7].tool_calls[0].function.arguments);
  assert.equal(sec2Args.body, longBody, 'most recent assistant turn should remain verbatim');

  // Original state.messages is NEVER mutated
  assert.equal(JSON.parse(messages[3].content).items.length, 60);
  assert.equal(JSON.parse(messages[5].tool_calls[0].function.arguments).body, longBody);
});

test('tool.formatToolMessage compacts message sent to LLM while preserving full result in state.results', async () => {
  const seenToolMessages = [];
  const emittedResults = [];
  const writerTool = {
    name: 'save_doc',
    description: 'Save large doc',
    execute: ({ text }) => ({ savedDoc: { text, len: text.length } }),
    formatToolMessage: (res) => ({ saved: true, len: res.savedDoc.len }),
  };
  let turn = 0;
  const gateway = {
    async chat(_cfg, { messages }) {
      turn += 1;
      if (turn === 1) {
        return { toolCalls: [{ id: 'c1', type: 'function', function: { name: 'save_doc', arguments: JSON.stringify({ text: 'A'.repeat(2000) }) } }] };
      }
      seenToolMessages.push(...messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content)));
      return { text: 'done' };
    },
  };
  const session = new AgentSession({
    gateway,
    tools: [writerTool],
    onEvent: (ev) => {
      if (ev.type === 'tool_result') emittedResults.push(ev.result);
    },
  });
  const out = await session.run('go');
  assert.deepEqual(seenToolMessages, [{ saved: true, len: 2000 }]);
  assert.equal(out.results[0].result.savedDoc.text.length, 2000);
  assert.equal(emittedResults[0].savedDoc.text.length, 2000);
});

test('AgentSession defaults maxOutputTokens to 16384 and recovers from AI_OUTPUT_TRUNCATED via escalation and split hint', async () => {
  const seenMaxTokens = [];
  const seenHints = [];
  const events = [];
  let attempt = 0;
  const gateway = {
    async chat(_cfg, options) {
      attempt += 1;
      seenMaxTokens.push(options.maxTokens);
      const lastMsg = options.messages.at(-1);
      if (lastMsg?.role === 'user' && /被截断/.test(lastMsg.content)) seenHints.push(lastMsg.content);
      if (attempt <= 2) {
        const err = new Error('output truncated');
        err.code = 'AI_OUTPUT_TRUNCATED';
        throw err;
      }
      return { text: 'recovered' };
    },
  };
  const session = new AgentSession({
    gateway,
    tools: [double],
    tokenBudget: 200000,
    onEvent: (ev) => events.push(ev),
  });
  const out = await session.run('go');
  assert.equal(out.text, 'recovered');
  assert.equal(seenMaxTokens[0], 16384);
  assert.equal(seenMaxTokens[1], 32768);
  assert.equal(seenMaxTokens[2], 32768);
  assert.equal(seenHints.length, 1);
  assert.equal(events.filter((e) => e.type === 'truncation_retry').length, 2);
});

test('AgentSession retries mid-session AI_EMPTY_RESPONSE in native tool mode without downgrading to jsonMode', async () => {
  let calls = 0;
  const seenJsonFlags = [];
  const gateway = {
    async chat(_cfg, options) {
      calls += 1;
      seenJsonFlags.push(Boolean(options.json));
      if (calls === 1) return { toolCalls: [call(5, 'c1')] };
      if (calls === 2) {
        const err = new Error('empty');
        err.code = 'AI_EMPTY_RESPONSE';
        throw err;
      }
      return { text: 'done-native' };
    },
  };
  const session = new AgentSession({ gateway, tools: [double] });
  const out = await session.run('go');
  assert.equal(out.text, 'done-native');
  assert.equal(session.state.jsonMode, false);
  assert.deepEqual(seenJsonFlags, [false, false, false]);
});
