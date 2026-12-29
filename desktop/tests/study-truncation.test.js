'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SummaryService } = require('../src/summarize');
const { validateStudyEvidence } = require('../src/study-document');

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


test('large map-reduce fallback is bounded to eight time-ordered sections without another model call', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-compact-study-'));
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake' });
  let called = false;
  service._chatJson = async () => { called = true; throw new Error('must not be called'); };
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
    assert.equal(called, false);
    assert.ok(result.sections.length > 0 && result.sections.length <= 8);
    assert.equal(result.sections[0].start, '0');
    assert.equal(result.sections[result.sections.length - 1].end, '18');
    assert.equal(result.keyPointItems.length, 12);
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
