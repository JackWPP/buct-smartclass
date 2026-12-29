'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SummaryService } = require('../src/summarize');

test('truncated visual synthesis falls back to cached evidence groups', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-visual-reduce-'));
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake', getApiKey: () => '' });
  const evidence = Array.from({ length: 16 }, (_, index) => ({
    id: `F${String(index + 1).padStart(3, '0')}`, kind: 'frame',
    time: index * 150, end: (index + 1) * 150, startMs: index * 150000, endMs: (index + 1) * 150000,
  }));
  const notes = Array.from({ length: 4 }, (_, index) => `【证据 F${String(index * 4 + 1).padStart(3, '0')}-F${String(index * 4 + 4).padStart(3, '0')}】\n课件定义与例子`);
  let groupCalls = 0;
  service._chat = async (messages) => {
    if (messages[1].content.includes('【画面关键帧笔记】')) {
      const error = new Error('truncated');
      error.code = 'AI_OUTPUT_TRUNCATED';
      throw error;
    }
    if (messages[1].content.includes('本组最多3个章节')) groupCalls += 1;
    const ids = [...new Set(JSON.stringify(messages).match(/F\d{3}/g) || [])];
    return JSON.stringify({
      overview: '课程画面笔记概览',
      keyPointItems: [{ text: '课件定义', evidence: [ids[0]] }],
      sections: [{ title: '课程内容', summary: '定义与例子', evidence: [ids[0]] }],
      terms: [], questionItems: [{ question: '定义是什么？', answer: '课件中的定义。', evidence: [ids[0]] }],
      limitations: '',
    });
  };
  try {
    const input = {
      notes, context: { title: '真实课程' }, duration: 2400, signal: null,
      onProgress: () => {}, evidence, workDir: root,
      transcript: { used: false, reason: '未启用' },
    };
    const first = await service._synthesize({ ...input, force: true });
    assert.ok(first.sections.length > 0);
    assert.ok(first.sections.every((section) => section.verified && section.evidence.length));
    assert.ok(first.mindmap?.children?.length > 0);
    assert.equal(groupCalls, 2);
    assert.ok(fs.existsSync(path.join(root, 'visual-groups.json')));
    groupCalls = 0;
    const second = await service._synthesize({ ...input, force: false });
    assert.ok(second.sections.length > 0);
    assert.equal(groupCalls, 0);
    const legacy = { ...second };
    delete legacy.mindmap;
    service.cache.lecture = { result: legacy, createdAt: '2026-01-01T00:00:00.000Z' };
    let persisted;
    service.repository = { putAiState: async (value) => { persisted = value; return value; } };
    const compatible = service.getCached('lecture');
    assert.ok(compatible.mindmap.children.length > 0);
    assert.ok(service.getExportEntry('lecture').result.mindmap.children.length > 0);
    assert.ok(persisted.data.mindmap.children.length > 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('truncated groups retain evidence-backed notes instead of failing the whole lecture', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-visual-partial-'));
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake', getApiKey: () => '' });
  service._chat = async () => {
    const error = new Error('truncated');
    error.code = 'AI_OUTPUT_TRUNCATED';
    throw error;
  };
  const evidence = Array.from({ length: 4 }, (_, index) => ({
    id: `F00${index + 1}`, kind: 'frame', time: index * 10, end: (index + 1) * 10,
  }));
  const notes = ['证据 F001-F002\n留置权的定义与成立要件', '证据 F003-F004\n60日履行宽限期与返还义务'];
  try {
    const result = await service._synthesize({
      notes, context: { title: '担保物权' }, duration: 40, signal: null,
      onProgress: () => {}, evidence, workDir: root, force: true,
      transcript: { used: false, reason: '未启用' },
    });
    assert.equal(result.sections.length, 1);
    assert.ok(result.sections.every((section) => section.verified && section.evidence.length));
    assert.match(result.sections[0].summary, /留置权/);
    assert.match(result.limitations, /截断/);
    assert.doesNotMatch(result.overview, /模型未返回/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
