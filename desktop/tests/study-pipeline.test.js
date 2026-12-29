'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { SummaryService } = require('../src/summarize');

test('long transcript uses map/reduce and returns evidence-linked study artifacts', async () => {
  const artifacts = path.join(__dirname, '..', '..', 'artifacts');
  fs.mkdirSync(artifacts, { recursive: true });
  const root = fs.mkdtempSync(path.join(artifacts, 'test-study-pipeline-'));
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'ffmpeg' });
  let mapCalls = 0;
  let reduceCalls = 0;
  service._chatJson = async (messages, options) => {
    const system = messages[0].content;
    if (system.includes('只整理本块内容')) {
      mapCalls += 1;
      const match = /T00[13]/.exec(messages[1].content);
      const id = match ? match[0] : 'T001';
      return { parsed: {
        overview: '',
        keyPointItems: [{ text: `要点 ${id}`, evidence: [id] }],
        sections: [{ title: `章节 ${id}`, summary: `讲解 ${id}`, evidence: [id] }],
        terms: [], questionItems: [], limitations: '',
      } };
    }
    reduceCalls += 1;
    return { parsed: {
      overview: '这门课依次讲解三个知识点。',
      keyPointItems: [{ text: '要点 T001', evidence: ['T001'] }, { text: '要点 T002', evidence: ['T002'] }],
      sections: [
        { title: '章节 T001', summary: '讲解 T001', evidence: ['T001'] },
        { title: '章节 T002', summary: '讲解 T002', evidence: ['T002'] },
      ],
      terms: [],
      questionItems: [{ question: '第一个要点是什么？', answer: '要点 T001。', evidence: ['T001'] }],
      limitations: '',
    } };
  };
  const segments = Array.from({ length: 3 }, (_, index) => ({
    id: `T00${index + 1}`, startMs: index * 500000, endMs: (index + 1) * 500000,
    start: index * 500, end: (index + 1) * 500, text: `第${index + 1}段课堂内容`,
  }));
  try {
    const result = await service._synthesizeStudy({
      notes: [], transcript: { used: true, complete: true, segments, timePrecision: 'segment' },
      context: { title: '长课' }, duration: 1500, signal: null,
      onProgress: () => {}, evidence: segments.map((item) => ({ ...item, kind: 'transcript', time: item.start, end: item.end })),
      workDir: root, force: false,
    });
    assert.ok(mapCalls >= 2, `map calls: ${mapCalls}`);
    assert.ok(reduceCalls >= 1);
    assert.equal(result.sections.length, 2);
    assert.equal(result.sections[0].start, '0:00');
    assert.equal(result.sections[0].verified, true);
    assert.equal(result.questionItems[0].answer, '要点 T001。');
    assert.equal(result.mindmap.title, '长课');
    assert.equal(result.evidence.length, 3);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
