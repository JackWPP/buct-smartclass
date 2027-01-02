'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SummaryService, MODEL_METRICS_MAX_BYTES, writeJsonAtomic } = require('../src/summarize');
const { validateStudyEvidence, buildStudyMapInput } = require('../src/study-document');
const { ModelGateway } = require('../src/model-providers');

test('truncated transcript map and reduce preserve real text, evidence and cached work', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-text-truncation-'));
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake' });
  let calls = 0;
  service._chatJson = async () => {
    calls += 1;
    const error = new Error('truncated');
    error.code = 'AI_OUTPUT_TRUNCATED';
    throw error;
  };
  const segment = { id: 'T001', start: 0, end: 30, startMs: 0, endMs: 30000, text: '债权人已经合法占有债务人的动产。' };
  const chunk = { startMs: 0, endMs: 30000, text: segment.text, segments: [segment] };
  const evidence = [{ id: 'T001', kind: 'transcript', time: 0, end: 30, startMs: 0, endMs: 30000 }];
  try {
    const first = await service._mapStudyChunk(chunk, [], evidence, { title: '担保物权' }, null, root, 0);
    assert.equal(calls, 1);
    assert.equal(first.sections.length, 1);
    assert.equal(first.sections[0].summary, segment.text);
    assert.deepEqual(first.sections[0].evidence, ['T001']);
    const cached = await service._mapStudyChunk(chunk, [], evidence, { title: '担保物权' }, null, root, 0);
    assert.equal(calls, 1);
    assert.equal(cached.sections[0].summary, segment.text);
    const reduced = await service._reduceStudyGroup([first], { title: '担保物权' }, null, { final: true });
    const validated = validateStudyEvidence(reduced, evidence, 30, { strict: true });
    assert.equal(validated.sections.length, 1);
    assert.equal(validated.sections[0].verified, true);
    assert.match(validated.overview, /合法占有/);
    assert.match(validated.limitations, /截断/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('large map-reduce fallback after truncation stays bounded to eight time-ordered sections', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-compact-study-'));
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake' });
  let called = false;
  service._chatJson = async () => { called = true; const error = new Error('truncated'); error.code = 'AI_OUTPUT_TRUNCATED'; throw error; };
  const maps = Array.from({ length: 18 }, (_, index) => ({
    overview: `片段${index}`,
    keyPointItems: [{ text: `要点${index}`, evidence: ['T001'] }],
    sections: [{
      title: `片段${index}`, summary: `原文${index}`, evidence: ['T001'],
      startMs: index * 1000, endMs: (index + 1) * 1000,
      start: String(index), end: String(index + 1), verified: true,
    }],
    terms: [], questionItems: [],
  }));
  try {
    const result = await service._reduceStudyGroup(maps, { title: '长课' }, null, { final: true });
    assert.equal(called, true);
    assert.equal(result.degraded, true);
    assert.ok(result.sections.length > 0 && result.sections.length <= 8);
    assert.equal(result.sections[0].start, '0');
    assert.equal(result.sections[result.sections.length - 1].end, '18');
    assert.equal(result.keyPointItems.length, 12);
    assert.equal(result.questionItems.length, 6);
    assert.ok(result.questionItems.every((item) => item.answer && item.evidence.includes('T001')));
    assert.ok(result.sections.every((section) => section.evidence.includes('T001')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('course QA falls back to actual transcript and source ids when citations are invalid', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-qa-fallback-'));
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake' });
  const segment = { id: 'T001', startMs: 0, endMs: 10000, text: '债权人已经合法占有债务人的动产，这是积极要件之一。' };
  service.getExportEntry = () => ({ result: { transcript: { segments: [segment] } } });
  service.gateway.chat = async () => ({ text: '{"answer":"答案","evidence":["T999"]}' });
  try {
    const result = await service.answerQuestion({ newId: 'course', question: '积极要件' });
    assert.equal(result.extractive, true);
    assert.match(result.answer, /合法占有/);
    assert.deepEqual(result.evidence, ['T001']);
    assert.equal(result.sources[0].id, 'T001');
    assert.ok(!result.answer.includes('T999'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('course QA retrieval favors exact concepts over a table of contents', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-qa-retrieval-'));
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake' });
  service.getExportEntry = () => ({ result: { transcript: { segments: [
    { id: 'T001', startMs: 0, endMs: 10000, text: '留置权的成立要件包括哪些？本讲结构包括概述、成立要件、效力、实现和消灭。' },
    { id: 'T004', startMs: 30000, endMs: 40000, text: '第一个概述，第二个成立要件，第三效力，第四实现，最后一个消灭。' },
    { id: 'T002', startMs: 10000, endMs: 20000, text: '罗马法上的恶意抗辩。' },
    { id: 'T003', startMs: 20000, endMs: 30000, text: '债权人已经合法占有债务人的动产，这是积极要件之一。' },
  ] } } });
  service.gateway.chat = async () => ({ text: '{"answer":"积极要件包括合法占有。","evidence":["T003"]}' });
  try {
    const result = await service.answerQuestion({ newId: 'course', question: '积极要件有哪些？' });
    assert.equal(result.evidence[0], 'T003');
    assert.equal(result.sources[0].id, 'T003');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('study cache is bound to the whole transcript, including unchanged chunks', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-study-transcript-cache-'));
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake' });
  let mapCalls = 0;
  let reduceCalls = 0;
  service._chatJson = async (messages) => {
    const system = messages[0].content;
    const body = messages[1].content;
    if (system.includes('只整理本块内容')) {
      mapCalls += 1;
      const input = JSON.parse(body);
      const segment = input.transcript?.at(-1);
      const id = segment?.id || 'T001';
      const value = segment?.text || '课堂要点';
      return { parsed: {
        overview: value,
        keyPointItems: [{ text: value, evidence: [id] }],
        sections: [{ title: value, summary: value, evidence: [id] }],
        questionItems: [{ question: '请复述本段要点。', answer: value, evidence: [id] }],
      } };
    }
    reduceCalls += 1;
    return { parsed: { overview: '归并笔记', keyPointItems: [], sections: [], questionItems: [] } };
  };
  const run = (lastText) => {
    const segments = [
      { id: 'T001', startMs: 0, endMs: 1000, start: 0, end: 1, text: '第一块保持不变' },
      { id: 'T002', startMs: 480000, endMs: 481000, start: 480, end: 481, text: lastText },
    ];
    const evidence = segments.map((item) => ({ ...item, kind: 'transcript', time: item.start, end: item.end }));
    return service._synthesizeStudy({
      notes: [], transcript: { used: true, complete: true, segments },
      context: { title: '缓存测试' }, duration: 481, signal: null,
      onProgress: () => {}, evidence, workDir: root, force: false,
    });
  };
  try {
    const first = await run('第二块原文');
    assert.equal(mapCalls, 2);
    assert.equal(first.sections.length, 2);
    const second = await run('第二块已经替换');
    assert.equal(mapCalls, 4);
    assert.equal(reduceCalls, 2);
    assert.equal(second.sections[0].summary, '第一块保持不变');
    assert.equal(second.sections[1].summary, '第二块已经替换');
    assert.equal(second.sections[1].startMs, 480000);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('map results without valid section evidence fall back to source and invalid cache entries retry', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-map-evidence-fallback-'));
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake' });
  const segment = { id: 'T001', start: 0, end: 10, startMs: 0, endMs: 10000, text: '债权人合法占有债务人的动产。' };
  const chunk = { id: 'C001', startMs: 0, endMs: 10000, text: segment.text, segments: [segment] };
  const evidence = [{ id: 'T001', kind: 'transcript', startMs: 0, endMs: 10000, time: 0, end: 10 }];
  let calls = 0;
  service._chatJson = async () => {
    calls += 1;
    return { parsed: { overview: '模型概括', keyPointItems: [], sections: [{ title: '无效章节', summary: '没有真实依据', evidence: ['T999'] }], questionItems: [] } };
  };
  try {
    const first = await service._mapStudyChunk(chunk, [], evidence, { title: '课程' }, null, root, 0);
    assert.match(first.sections[0].summary, /合法占有/);
    assert.match(first.limitations, /有效证据/);
    await service._mapStudyChunk(chunk, [], evidence, { title: '课程' }, null, root, 0);
    assert.equal(calls, 1);
    const cachePath = path.join(root, 'study-map.json');
    const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    cached.maps[0].sections = [];
    fs.writeFileSync(cachePath, JSON.stringify(cached));
    await service._mapStudyChunk(chunk, [], evidence, { title: '课程' }, null, root, 0);
    assert.equal(calls, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('map prompts do not duplicate transcript or include unrelated visual notes', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-map-input-budget-'));
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake' });
  const segment = { id: 'T001', start: 0, end: 10, startMs: 0, endMs: 10000, text: '唯一课堂原句' };
  const chunk = { id: 'C001', startMs: 0, endMs: 10000, text: `[T001 0:00] ${segment.text}`, segments: [segment] };
  const evidence = [
    { id: 'T001', kind: 'transcript', startMs: 0, endMs: 10000, time: 0, end: 10, text: segment.text },
    { id: 'F001', kind: 'frame', startMs: 0, endMs: 10000, time: 0, end: 10, label: '对应画面' },
    { id: 'F099', kind: 'frame', startMs: 900000, endMs: 901000, time: 900, end: 901, label: '无关画面' },
  ];
  let prompt = '';
  service._chatJson = async (messages, options) => {
    prompt = messages[1].content;
    assert.equal(options.maxTokens, 16384);
    return { parsed: { keyPointItems: [{ text: segment.text, evidence: ['T001'] }], sections: [{ title: '课程', summary: segment.text, evidence: ['T001'] }] } };
  };
  try {
    await service._mapStudyChunk(chunk, ['证据 F001 对应画面', '证据 F099 无关画面'], evidence, { title: '课程' }, null, root, 0);
    assert.equal(prompt.split(segment.text).length - 1, 1);
    assert.match(prompt, /对应画面/);
    assert.doesNotMatch(prompt, /无关画面/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('legacy default study models migrate to the multimodal Bailian model', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-study-model-migration-'));
  fs.writeFileSync(path.join(root, 'summary-settings.json'), JSON.stringify({
    chatModel: 'auto/qwen4-max', textModel: 'auto/qwen4-max', visionModel: 'bailian/qwen4-max',
  }));
  try {
    const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake' });
    const settings = service.getSettings();
    assert.equal(settings.chatModel, 'bailian/deepseek-v4.1-flash-1214');
    assert.equal(settings.textModel, 'bailian/deepseek-v4.1-flash-1214');
    assert.equal(settings.visionModel, 'bailian/deepseek-v4.1-flash-1214');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('study usage metrics persist per-run phase budgets and reasoning tokens only', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-study-metrics-'));
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake' });
  const filePath = path.join(root, 'model-metrics.jsonl');
  service.usageContext = { runId: 'run-test', filePath };
  try {
    service._recordModelUsage({
      phase: 'map', provider: 'magpie', model: 'bailian/deepseek-v4.1-flash-1214', maxTokens: 8192,
      elapsedMs: 33029, finishReason: 'stop', jsonMode: true,
      usage: { prompt_tokens: 2286, completion_tokens: 5766, total_tokens: 8052, completion_tokens_details: { reasoning_tokens: 3967 } },
    });
    const entries = fs.readFileSync(filePath, 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].runId, 'run-test');
    assert.equal(entries[0].phase, 'map');
    assert.equal(entries[0].maxTokens, 8192);
    assert.equal(entries[0].elapsedMs, 33029);
    assert.equal(entries[0].reasoningTokens, 3967);
    assert.equal(entries[0].totalTokens, 8052);
    service._recordModelUsage({ phase: 'reduce', model: 'other', usage: { completion_tokens: 100 } });
    const unknown = entries[1] || JSON.parse(fs.readFileSync(filePath, 'utf8').trim().split('\n').at(-1));
    assert.equal(unknown.reasoningTokens, null);
    assert.equal(unknown.answerTokens, null);
    assert.doesNotMatch(fs.readFileSync(filePath, 'utf8'), /apiKey|Authorization|messages|courseText/);
  } finally {
    service.usageContext = null;
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('structured map context contains local evidence, relevant notes and global positioning', () => {
  const input = buildStudyMapInput({
    chunk: { id: 'C001', startMs: 0, endMs: 10000, segments: [{ id: 'T001', startMs: 0, endMs: 10000, text: '唯一课堂原句' }] },
    context: { title: '课程', outline: [{ id: 'C002', startMs: 10000, endMs: 20000, preview: '后续主题' }] },
    notes: ['证据 F001 对应画面', '证据 F099 无关画面'],
    evidence: [
      { id: 'T001', kind: 'transcript', startMs: 0, endMs: 10000, text: '唯一课堂原句' },
      { id: 'F001', kind: 'frame', startMs: 0, endMs: 10000, label: '对应画面' },
      { id: 'F099', kind: 'frame', startMs: 900000, endMs: 901000, label: '无关画面' },
    ],
  });
  assert.equal(input.task, 'map');
  assert.equal(input.chunk.id, 'C001');
  assert.equal(input.courseOutline[0].preview, '后续主题');
  assert.equal(input.transcript[0].text, '唯一课堂原句');
  assert.equal(JSON.stringify(input).split('唯一课堂原句').length - 1, 1);
  assert.deepEqual(input.visualNotes, ['证据 F001 对应画面']);
  assert.equal(input.evidence.some((item) => item.id === 'F099'), false);
  assert.match(input.instructions.join('\n'), /courseOutline 仅用于定位/);
  assert.match(input.instructions.join('\n'), /不为了凑数/);
});

test('reduce checkpoints resume completed nodes and invalidate changed child results', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-reduce-checkpoint-'));
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake' });
  const map = {
    overview: '原块',
    keyPointItems: [{ text: '要点', evidence: ['T001'] }],
    sections: [{ title: '章节', summary: '讲解', evidence: ['T001'] }],
    questionItems: [{ question: '问题', answer: '答案', evidence: ['T001'] }],
    terms: [],
  };
  let calls = 0;
  service._chatJson = async () => {
    calls += 1;
    return { parsed: {
      overview: '归并概览',
      keyPointItems: [{ text: '归并要点', evidence: ['T001'] }],
      sections: [{ title: '归并章节', summary: '归并讲解', evidence: ['T001'] }],
      questionItems: [{ question: '归并问题', answer: '归并答案', evidence: ['T001'] }],
    } };
  };
  try {
    const first = await service._reduceStudyGroup([map], { title: '课程' }, null, { final: true, workDir: root });
    const second = await service._reduceStudyGroup([map], { title: '课程' }, null, { final: true, workDir: root });
    assert.equal(calls, 1);
    assert.equal(second.overview, first.overview);
    const cacheDir = path.join(root, 'study-reduce');
    const [cacheFile] = fs.readdirSync(cacheDir);
    const cached = JSON.parse(fs.readFileSync(path.join(cacheDir, cacheFile), 'utf8'));
    assert.match(cached.nodeId, /^R[0-9a-f]{12}$/);
    assert.equal(fs.existsSync(path.join(cacheDir, `${cacheFile}.${process.pid}.tmp`)), false);
    const changed = { ...map, sections: [{ title: '新章节', summary: '不同内容', evidence: ['T001'] }] };
    await service._reduceStudyGroup([changed], { title: '课程' }, null, { final: true, workDir: root });
    assert.equal(calls, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('large structured inputs are offered to the model instead of being compacted in advance', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-no-precompact-'));
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake' });
  const maps = Array.from({ length: 18 }, (_, index) => ({
    overview: `片段${index}`,
    keyPointItems: [{ text: `要点${index}`, evidence: ['T001'] }],
    sections: [{ title: `片段${index}`, summary: `讲解${index}`, evidence: ['T001'] }],
    terms: [], questionItems: [],
  }));
  let calls = 0;
  service._chatJson = async () => {
    calls += 1;
    return { parsed: { overview: '完整归并', sections: maps.map((map) => map.sections[0]), keyPointItems: [], questionItems: [] } };
  };
  try {
    const result = await service._reduceStudyGroup(maps, { title: '长课' }, null, { final: true });
    assert.equal(calls, 1);
    assert.equal(result.sections.length, 18);
    assert.equal(result.degraded, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('course QA appends usage to the existing run without retaining request context', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-qa-metrics-'));
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake' });
  service.getExportEntry = () => ({
    workDir: root,
    result: {
      meta: { metricsRunId: 'qa-run' },
      transcript: { segments: [{ id: 'T001', startMs: 0, endMs: 10000, text: '债权人合法占有债务人的动产，是积极要件。' }] },
    },
  });
  service.gateway = new ModelGateway({
    fetchImpl: async () => new Response(JSON.stringify({
      choices: [{ message: { content: '{"answer":"合法占有。","evidence":["T001"]}', finish_reason: 'stop' } }],
      usage: { prompt_tokens: 20, completion_tokens: 100, total_tokens: 120, completion_tokens_details: { reasoning_tokens: 60 } },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    onUsage: (record) => service._recordModelUsage(record),
  });
  try {
    const result = await service.answerQuestion({ newId: 'course', question: '积极要件有哪些？' });
    assert.equal(result.sources[0].id, 'T001');
    const entries = fs.readFileSync(path.join(root, 'model-metrics.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(entries[0].phase, 'qa');
    assert.equal(entries[0].runId, 'qa-run');
    assert.equal(entries[0].answerTokens, 40);
    assert.equal(service.usageContext, null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('a degraded reduce node retries once with a larger budget and caches the recovered result', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-reduce-retry-'));
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake' });
  const maps = [
    { overview: 'A', sections: [{ title: 'A', summary: '讲解A', evidence: ['T001'] }], keyPointItems: [], questionItems: [], terms: [] },
    { overview: 'B', sections: [{ title: 'B', summary: '讲解B', evidence: ['T001'] }], keyPointItems: [], questionItems: [], terms: [] },
  ];
  let calls = 0;
  const budgets = [];
  const attempts = [];
  service._chat = async (_messages, options) => {
    calls += 1;
    budgets.push(options.maxTokens);
    attempts.push(options.attempt);
    if (calls === 1) { const error = new Error('truncated'); error.code = 'AI_OUTPUT_TRUNCATED'; throw error; }
    return JSON.stringify({ overview: '恢复', sections: maps.map((map) => map.sections[0]), keyPointItems: [], questionItems: [] });
  };
  try {
    const degraded = await service._reduceStudyGroup(maps, { title: '课程' }, null, { final: false, workDir: root });
    assert.equal(degraded.degraded, true);
    const recovered = await service._reduceStudyGroup(maps, { title: '课程' }, null, { final: false, workDir: root });
    assert.equal(recovered.degraded, false);
    assert.equal(recovered.recoveredFromTruncation, true);
    assert.deepEqual(budgets, [16384, 32768]);
    assert.deepEqual(attempts, [1, 2]);
    await service._reduceStudyGroup(maps, { title: '课程' }, null, { final: false, workDir: root });
    assert.equal(calls, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a failed reduce retry splits a small group and preserves child checkpoints', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-reduce-split-'));
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake' });
  const maps = [
    { overview: 'A', sections: [{ title: 'A', summary: '讲解A', evidence: ['T001'] }], keyPointItems: [], questionItems: [], terms: [] },
    { overview: 'B', sections: [{ title: 'B', summary: '讲解B', evidence: ['T001'] }], keyPointItems: [], questionItems: [], terms: [] },
  ];
  let calls = 0;
  service._chatJson = async () => { calls += 1; const error = new Error('truncated'); error.code = 'AI_OUTPUT_TRUNCATED'; throw error; };
  try {
    await service._reduceStudyGroup(maps, { title: '课程' }, null, { final: false, workDir: root });
    const recovered = await service._reduceStudyGroup(maps, { title: '课程' }, null, { final: false, workDir: root });
    assert.equal(calls, 2);
    assert.equal(recovered.degraded, false);
    assert.equal(recovered.recoveredFromTruncation, true);
    assert.equal(recovered.sections.length, 2);
    const files = fs.readdirSync(path.join(root, 'study-reduce'));
    assert.equal(files.length, 3);
    await service._reduceStudyGroup(maps, { title: '课程' }, null, { final: false, workDir: root });
    assert.equal(calls, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('importCampusResult guards stale timestamps, preserves complete local transcript, persists fingerprint, and cleans old workDir', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-campus-import-'));
  const aiStates = new Map();
  const writeOrder = [];
  const repository = {
    async getAiState(key) {
      return aiStates.get(key) || null;
    },
    async putAiState(entry) {
      writeOrder.push('putAiState');
      aiStates.set(entry.key, entry);
      return entry;
    },
  };
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake', repository });
  const origSaveCache = service._saveCache.bind(service);
  service._saveCache = () => {
    writeOrder.push('_saveCache');
    origSaveCache();
  };
  const frameSrc = path.join(root, 'frame.jpg');
  fs.writeFileSync(frameSrc, Buffer.from('jpg-data'));
  const localTranscript = {
    used: true,
    complete: true,
    engine: 'sensevoice-small',
    segments: [{ id: 'T001', startMs: 0, endMs: 5000, start: 0, end: 5, text: '本地完整逐字稿' }],
  };
  const oldWorkDir = path.join(service.workRoot, 'old-work-dir');
  fs.mkdirSync(oldWorkDir, { recursive: true });
  service.cache['lec-1'] = {
    signature: 'local-sig',
    configFingerprint: 'local-cfg',
    workDir: oldWorkDir,
    result: {
      overview: '旧本地摘要',
      transcript: localTranscript,
      meta: { generatedAt: '2026-06-01T10:00:00.000Z' },
    },
  };
  try {
    // 1) Older remote result must be skipped unless force: true
    const staleRes = await service.importCampusResult(
      'lec-1',
      { overview: '过期远程摘要', meta: { generatedAt: '2026-05-01T10:00:00.000Z' } },
      { F001: frameSrc },
      'imp-old',
    );
    assert.equal(staleRes.skipped, true);
    assert.equal(service.cache['lec-1'].result.overview, '旧本地摘要');
    assert.equal(fs.existsSync(oldWorkDir), true);

    // 2) Newer visual-v2 remote result without transcript preserves local complete transcript
    writeOrder.length = 0;
    const imported = await service.importCampusResult(
      'lec-1',
      {
        overview: '最新视觉摘要',
        transcript: { used: false },
        meta: { generatedAt: '2026-07-01T10:00:00.000Z', configFingerprint: 'cfg-v2' },
      },
      { F001: frameSrc },
      'imp-new',
    );
    assert.equal(imported.imported, true);
    assert.deepEqual(writeOrder, ['putAiState', '_saveCache']);
    assert.equal(service.cache['lec-1'].result.overview, '最新视觉摘要');
    assert.equal(service.cache['lec-1'].result.transcript.segments[0].text, '本地完整逐字稿');
    assert.equal(service.cache['lec-1'].result.meta.preservedLocalTranscript, true);
    assert.equal(service.cache['lec-1'].configFingerprint, 'cfg-v2');
    assert.equal(aiStates.get('summary:lec-1').fingerprint, 'remote:imp-new|cfg-v2');
    assert.equal(fs.existsSync(oldWorkDir), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('clearCache clears repository ai_states via deleteAiState or putAiState fallback, and QA reads transcript from ai_states', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-clear-and-qa-'));
  const aiStates = new Map();
  const deletedKeys = [];
  const repository = {
    async getAiState(key) {
      return aiStates.get(key) || null;
    },
    async putAiState(entry) {
      aiStates.set(entry.key, entry);
      return entry;
    },
    async deleteAiState(key) {
      deletedKeys.push(key);
      aiStates.delete(key);
      return true;
    },
  };
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake', repository });
  service.gateway.chat = async () => ({ text: '{"answer":"远程逐字稿支持问答。","evidence":["T001"]}' });
  try {
    // Store transcript-only entry in repository ai_states (not in summaries.json cache)
    await repository.putAiState({
      key: 'summary:remote-t',
      kind: 'transcript',
      subjectId: 'remote-t',
      data: {
        transcript: {
          used: true,
          complete: true,
          segments: [{ id: 'T001', startMs: 0, endMs: 10000, text: '留置权的积极要件是合法占有债务人的动产。' }],
        },
      },
    });
    const qa = await service.answerQuestion({ newId: 'remote-t', question: '积极要件是什么？' });
    assert.equal(qa.answer, '远程逐字稿支持问答。');
    assert.deepEqual(qa.evidence, ['T001']);

    // clearCache deletes summary:remote-t via deleteAiState
    service.clearCache('remote-t');
    assert.deepEqual(deletedKeys, ['summary:remote-t']);
    assert.equal(aiStates.has('summary:remote-t'), false);

    // Fallback when repository lacks deleteAiState: marks cleared via putAiState(data: null)
    delete repository.deleteAiState;
    await repository.putAiState({ key: 'summary:remote-2', kind: 'study-summary', subjectId: 'remote-2', data: { overview: 'x' } });
    service.clearCache('remote-2');
    assert.equal(aiStates.get('summary:remote-2').data, null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('model-metrics.jsonl rotates to .1 when exceeding 8 MB and writeJsonAtomic uses unique temp files', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-metrics-rotate-'));
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake' });
  const metricsPath = path.join(root, 'model-metrics.jsonl');
  const rotatedPath = `${metricsPath}.1`;
  service.usageContext = { runId: 'rot-run', filePath: metricsPath };
  try {
    fs.writeFileSync(rotatedPath, 'old-rotated');
    fs.writeFileSync(metricsPath, Buffer.alloc(MODEL_METRICS_MAX_BYTES + 16, 0x61));
    service._recordModelUsage({
      phase: 'map', provider: 'magpie', model: 'mock', maxTokens: 1024,
      elapsedMs: 10, finishReason: 'stop', usage: { total_tokens: 42 },
    });
    assert.equal(fs.existsSync(rotatedPath), true);
    assert.equal(fs.statSync(rotatedPath).size, MODEL_METRICS_MAX_BYTES + 16);
    const freshLines = fs.readFileSync(metricsPath, 'utf8').trim().split('\n');
    assert.equal(freshLines.length, 1);
    assert.equal(JSON.parse(freshLines[0]).totalTokens, 42);

    const atomicTarget = path.join(root, 'atomic.json');
    for (let i = 0; i < 10; i += 1) writeJsonAtomic(atomicTarget, { index: i });
    assert.deepEqual(JSON.parse(fs.readFileSync(atomicTarget, 'utf8')), { index: 9 });
    const leftovers = fs.readdirSync(root).filter((name) => name.endsWith('.tmp'));
    assert.deepEqual(leftovers, []);
  } finally {
    service.usageContext = null;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
