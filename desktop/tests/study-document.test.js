'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeStudySummary,
  validateStudyEvidence,
  createTranscriptChunks,
  buildMindmap,
  mindmapToMarkdown,
  summaryToMarkdown,
  transcriptToVtt,
  transcriptToSrt,
} = require('../src/study-document');

test('strict study evidence rejects unsupported chapter times and derives all timestamps', () => {
  const summary = normalizeStudySummary({
    overview: '概览',
    keyPointItems: [{ text: '有效要点', evidence: ['T001'] }, { text: '无依据要点', evidence: [] }],
    sections: [
      { title: '有效章节', summary: '内容', evidence: ['T001', 'F001'], start: '99:99' },
      { title: '伪造章节', summary: '内容', evidence: ['NOPE'], start: '00:01' },
    ],
    questionItems: [{ question: '问题', answer: '答案', evidence: ['T001'] }],
  });
  const result = validateStudyEvidence(summary, [
    { id: 'T001', kind: 'transcript', startMs: 60000, endMs: 90000, text: '原文' },
    { id: 'F001', kind: 'frame', startMs: 30000, endMs: 40000 },
  ], 120, { strict: true });
  assert.deepEqual(result.keyPoints, ['有效要点']);
  assert.equal(result.sections.length, 1);
  assert.equal(result.sections[0].start, '0:30');
  assert.equal(result.sections[0].end, '1:30');
  assert.equal(result.sections[0].verified, true);
  assert.equal(result.questionItems[0].answer, '答案');
});

test('transcript chunking, mindmap and exports share the same validated source', () => {
  const segments = Array.from({ length: 4 }, (_, index) => ({
    id: `T00${index + 1}`, startMs: index * 400000, endMs: (index + 1) * 400000, text: `第${index + 1}个知识点`,
  }));
  const chunks = createTranscriptChunks(segments, { targetMs: 500000, maxChars: 10000, overlapSegments: 0 });
  assert.ok(chunks.length >= 2);
  const summary = validateStudyEvidence(normalizeStudySummary({
    overview: '课程概览',
    keyPointItems: [{ text: '知识点', evidence: ['T001'] }],
    sections: [{ title: '概念', summary: '详细讲解', evidence: ['T001'] }],
    questionItems: [{ question: '如何理解？', answer: '依据定义。', evidence: ['T001'] }],
  }), segments.map((item) => ({ ...item, kind: 'transcript' })), 2000, { strict: true });
  summary.mindmap = buildMindmap(summary, '测试课程');
  assert.match(mindmapToMarkdown(summary.mindmap), /课堂章节/);
  assert.match(summaryToMarkdown(summary, { includeTranscript: true, transcript: { segments, timePrecision: 'segment' } }), /自测与答案/);
  assert.match(transcriptToVtt({ segments }), /WEBVTT/);
  assert.match(transcriptToSrt({ segments }), /00:00:00,000 --> 00:06:40,000/);
});
