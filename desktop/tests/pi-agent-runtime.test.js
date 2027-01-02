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

test('AgentSession bounds plain-text retries on turn 1, nudges in native mode first, and never loops infinitely', async () => {
  // 1. Model recovers on retry 1 in native mode without downgrading to jsonMode
  let callsA = 0;
  const eventsA = [];
  const gatewayA = {
    async chat(_cfg, options) {
      callsA += 1;
      if (callsA === 1) return { text: '好的，我准备开始分析' };
      assert.equal(options.json, false, 'plain-text recovery must stay in native mode');
      if (callsA === 2) {
        assert.match(options.messages.at(-1).content, /调用可用工具/);
        return { toolCalls: [call(7, 'c1')] };
      }
      return { text: '14' };
    },
  };
  const sessionA = new AgentSession({ gateway: gatewayA, tools: [double], onEvent: (ev) => eventsA.push(ev) });
  const outA = await sessionA.run('go');
  assert.equal(outA.text, '14');
  assert.equal(outA.results[0].result, 14);
  assert.equal(sessionA.state.jsonMode, false);
  assert.deepEqual(eventsA.filter((e) => e.type === 'plain_text_retry').map((e) => e.attempt), [1]);

  // 2. Model always replies plain text: bounded to 2 retries (3 total calls), never infinite recursion
  let callsB = 0;
  const eventsB = [];
  const gatewayB = {
    async chat() {
      callsB += 1;
      return { text: '我只输出纯文本' };
    },
  };
  const sessionB = new AgentSession({ gateway: gatewayB, tools: [double], onEvent: (ev) => eventsB.push(ev) });
  const outB = await sessionB.run('go');
  assert.equal(outB.text, '我只输出纯文本');
  assert.equal(callsB, 3);
  assert.deepEqual(eventsB.filter((e) => e.type === 'plain_text_retry').map((e) => e.attempt), [1, 2]);
  assert.equal(sessionB.state.jsonMode, true);
});

test('AgentSession does not misclassify context overflow, auth, or billing errors as jsonMode fallback', async () => {
  const nonFallbackCases = [
    Object.assign(new Error("This model's maximum context length is 128000 tokens"), { httpStatus: 400 }),
    Object.assign(new Error('Prompt is too long: token limit exceeded'), { httpStatus: 422 }),
    Object.assign(new Error('Invalid API key provided'), { httpStatus: 400 }),
    Object.assign(new Error('Unauthorized access'), { httpStatus: 401 }),
    Object.assign(new Error('Forbidden resource'), { httpStatus: 403 }),
    Object.assign(new Error('Insufficient balance for request'), { httpStatus: 400 }),
  ];
  for (const err of nonFallbackCases) {
    let calls = 0;
    const events = [];
    const session = new AgentSession({
      gateway: { async chat() { calls += 1; throw err; } },
      tools: [double],
      onEvent: (ev) => events.push(ev),
    });
    await assert.rejects(session.run('go'), (caught) => caught === err);
    assert.equal(calls, 1, `should not retry in jsonMode for: ${err.message}`);
    assert.equal(session.state.jsonMode, false, `jsonMode must stay false for: ${err.message}`);
    assert.equal(events.filter((e) => e.type === 'mode_fallback').length, 0);
  }

  // Genuine tool-unsupported error DOES fall back to jsonMode
  let fallbackCalls = 0;
  const sessionOk = new AgentSession({
    gateway: {
      async chat(_cfg, options) {
        fallbackCalls += 1;
        if (fallbackCalls === 1) throw Object.assign(new Error('Model does not support tools'), { httpStatus: 400 });
        assert.equal(options.json, true);
        return { text: '{"final":"ok"}' };
      },
    },
    tools: [double],
  });
  const out = await sessionOk.run('go');
  assert.equal(out.text, 'ok');
  assert.equal(sessionOk.state.jsonMode, true);
  assert.equal(fallbackCalls, 2);
});

test('compactMessagesForWire compacts older visual/capture/search/notes tool results while keeping recent ones full', () => {
  const longCaption = '黑板详细推导步骤：设矩阵 A 为 n 阶实对称矩阵，特征值为 λ_i。'.repeat(25);
  const longNote = '老师强调期末必考：全概率公式需要先验证划分互斥且完备。'.repeat(20);
  const longSearchText = '条件概率与贝叶斯公式的典型应用题讲解。'.repeat(15);
  const messages = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'go' },
    {
      role: 'assistant',
      content: '',
      tool_calls: [
        { id: 'old_vis', type: 'function', function: { name: 'inspect_visual_frame', arguments: '{"id":"L1:P01"}' } },
        { id: 'old_cap', type: 'function', function: { name: 'capture_video_frame', arguments: '{"lectureId":"L1","track":"ppt","timeSec":10}' } },
        { id: 'old_search', type: 'function', function: { name: 'search_bundle_transcripts', arguments: '{"query":"概率"}' } },
        { id: 'old_notes', type: 'function', function: { name: 'read_student_notes', arguments: '{}' } },
      ],
    },
    { role: 'tool', tool_call_id: 'old_vis', content: JSON.stringify({ id: 'L1:P01', caption: longCaption }) },
    { role: 'tool', tool_call_id: 'old_cap', content: JSON.stringify({ id: 'L1:P02', source: 'ppt', startMs: 10000, reused: false, caption: longCaption }) },
    {
      role: 'tool',
      tool_call_id: 'old_search',
      content: JSON.stringify({
        items: Array.from({ length: 8 }, (_, i) => ({ id: `L1:T00${i + 1}`, source: 'transcript', lectureId: '1', startMs: i * 5000, text: longSearchText })),
        total: 8,
        next: null,
      }),
    },
    {
      role: 'tool',
      tool_call_id: 'old_notes',
      content: JSON.stringify({
        items: Array.from({ length: 5 }, (_, i) => ({ id: `L1:N0${i + 1}`, source: 'note', lectureId: '1', startMs: i * 3000, text: longNote })),
        total: 5,
        next: null,
      }),
    },
    // Most recent assistant turn (lastAssistantIdx): its tool results MUST stay verbatim
    {
      role: 'assistant',
      content: '',
      tool_calls: [
        { id: 'new_vis', type: 'function', function: { name: 'inspect_visual_frame', arguments: '{"id":"L1:B01"}' } },
        { id: 'new_notes', type: 'function', function: { name: 'read_student_notes', arguments: '{"offset":5}' } },
      ],
    },
    { role: 'tool', tool_call_id: 'new_vis', content: JSON.stringify({ id: 'L1:B01', caption: longCaption }) },
    {
      role: 'tool',
      tool_call_id: 'new_notes',
      content: JSON.stringify({
        items: [{ id: 'L1:N06', source: 'note', lectureId: '1', startMs: 9000, text: longNote }],
        total: 6,
        next: null,
      }),
    },
  ];

  const compacted = compactMessagesForWire(messages, { thresholdChars: 1000 });
  const oldVis = JSON.parse(compacted[3].content);
  assert.equal(oldVis.id, 'L1:P01');
  assert.match(oldVis.caption, /已压缩，原文共/);
  assert.ok(oldVis.caption.length < longCaption.length / 2);

  const oldCap = JSON.parse(compacted[4].content);
  assert.equal(oldCap.id, 'L1:P02');
  assert.equal(oldCap.source, 'ppt');
  assert.equal(oldCap.startMs, 10000);
  assert.match(oldCap.caption, /已压缩，原文共/);

  const oldSearch = JSON.parse(compacted[5].content);
  assert.equal(oldSearch.count, 8);
  assert.match(oldSearch.lines, /L1:T001 \[0:00\]/);
  assert.ok(compacted[5].content.length < messages[5].content.length * 0.6);

  const oldNotes = JSON.parse(compacted[6].content);
  assert.equal(oldNotes.count, 5);
  assert.match(oldNotes.lines, /L1:N01 \[0:00\]/);
  assert.ok(compacted[6].content.length < messages[6].content.length * 0.6);

  // Recent entries after lastAssistantIdx remain completely full
  assert.equal(compacted[8].content, messages[8].content);
  assert.equal(compacted[9].content, messages[9].content);

  // Original messages untouched
  assert.equal(JSON.parse(messages[3].content).caption, longCaption);
});

test('executeNext checkpoints succeeded sibling calls in a concurrent batch before rethrowing a fatal error', async t => {
  const checkpointDir = await temp(t);
  const executed = [];
  let failSecond = true;
  const concurrentTool = {
    name: 'fetch_item',
    description: 'Concurrent fetch',
    concurrent: true,
    execute: async ({ n }) => {
      executed.push(n);
      if (n === 2 && failSecond) {
        failSecond = false;
        throw Object.assign(new Error('rate limited on item 2'), { httpStatus: 429 });
      }
      return { n, ok: true };
    },
  };
  let turn = 0;
  const gateway = {
    async chat(_cfg, { messages }) {
      turn += 1;
      if (turn === 1 && !messages.some((m) => m.role === 'tool')) {
        return {
          toolCalls: [
            { id: 'c1', type: 'function', function: { name: 'fetch_item', arguments: '{"n":1}' } },
            { id: 'c2', type: 'function', function: { name: 'fetch_item', arguments: '{"n":2}' } },
            { id: 'c3', type: 'function', function: { name: 'fetch_item', arguments: '{"n":3}' } },
          ],
        };
      }
      return { text: 'all-done' };
    },
  };
  const opts = { checkpointDir, sessionId: 'concurrent-partial', gateway, tools: [concurrentTool] };
  const s1 = new AgentSession(opts);
  await assert.rejects(s1.run('go'), /rate limited on item 2/);
  // c1 and c3 must already be recorded and checkpointed; only c2 remains pending
  assert.deepEqual(s1.state.results.map((r) => r.result.n), [1, 3]);
  assert.deepEqual(s1.state.pending.map((p) => p.id), ['c2']);

  // Resuming runs ONLY c2 without re-executing c1 or c3
  const s2 = new AgentSession(opts);
  const out = await s2.run('go', { resume: true });
  assert.equal(out.text, 'all-done');
  assert.deepEqual(out.results.map((r) => r.result.n), [1, 3, 2]);
  assert.deepEqual(executed, [1, 2, 3, 2]);
});

test('AgentSession.run validates checkpoint JSON and rejects corrupt or malformed checkpoints with CHECKPOINT_CORRUPT', async t => {
  const checkpointDir = await temp(t);
  const corruptPayloads = [
    '{not valid json',
    '',
    JSON.stringify({ messages: 'not-an-array', results: [], pending: [], turns: 0, toolCalls: 0, tokens: 0 }),
    JSON.stringify({ messages: [], results: [], pending: [], turns: 0, toolCalls: 0, tokens: 0 }),
    JSON.stringify({ messages: [{ role: 'system', content: 'sys' }], results: [], pending: [], turns: 'nan', toolCalls: 0, tokens: 0 }),
  ];
  for (let i = 0; i < corruptPayloads.length; i += 1) {
    const events = [];
    const session = new AgentSession({
      checkpointDir,
      sessionId: `corrupt-${i}`,
      gateway: { async chat() { return { text: 'ok' }; } },
      tools: [double],
      onEvent: (ev) => events.push(ev),
    });
    await fs.writeFile(session.file, corruptPayloads[i], 'utf8');
    await assert.rejects(
      session.run('go', { resume: true }),
      (err) => err.code === 'CHECKPOINT_CORRUPT' && /断点文件已损坏/.test(err.message),
    );
    assert.ok(events.some((e) => e.type === 'checkpoint_corrupt'), 'expected checkpoint_corrupt event');
  }
});
