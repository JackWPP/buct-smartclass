'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeSummary, validateSummaryEvidence, parseTimestamp } = require('../src/summarize');

test('summary sections take their displayed time from validated evidence ids', () => {
  const evidence = [
    { id: 'F001', kind: 'frame', time: 12, end: 42, label: '关键画面' },
    { id: 'T001', kind: 'transcript', time: 60, end: 180, label: '第一段讲解' },
  ];
  const summary = normalizeSummary({
    overview: '概览',
    sections: [
      { evidence: ['T001', 'F001', 'MADE-UP'], title: '合并章节', summary: '内容', start: '99:99', end: '0:00' },
      { evidence: ['NOPE'], title: '无证据章节', summary: '内容', start: '0:05', end: '0:10' },
      { evidence: [], title: '错误时间段', summary: '内容', start: '05:00', end: '01:00' },
    ],
  });
  const result = validateSummaryEvidence(summary, evidence, 100);
  const byTitle = Object.fromEntries(result.sections.map((section) => [section.title, section]));
  assert.equal(byTitle['合并章节'].start, '0:12');
  assert.equal(byTitle['合并章节'].end, '1:40');
  assert.deepEqual(byTitle['合并章节'].evidence, ['T001', 'F001']);
  assert.deepEqual(byTitle['无证据章节'].evidence, []);
  assert.equal(byTitle['无证据章节'].start, '0:05');
  assert.equal(byTitle['无证据章节'].end, '0:10');
  assert.equal(byTitle['错误时间段'].start, '1:40');
  assert.equal(byTitle['错误时间段'].end, '1:40');
  assert.ok(result.sections.every((section, index, list) => index === 0 || parseTimestamp(section.start) >= parseTimestamp(list[index - 1].start)));
  assert.equal(result.evidence.length, 2);
});

test('evidence times are bounded to the duration and sorted summaries never regress', () => {
  const evidence = [
    { id: 'F002', kind: 'frame', time: 500, end: 600, label: 'too late' },
    { id: 'T002', kind: 'transcript', time: 70, end: 80, label: 'normal' },
  ];
  const result = validateSummaryEvidence(
    normalizeSummary({
      sections: [
        { evidence: ['F002'], title: '越界', summary: '说明' },
        { evidence: ['T002'], title: '正常', summary: '说明' },
      ],
    }),
    evidence,
    90,
  );
  const byTitle = Object.fromEntries(result.sections.map((section) => [section.title, section]));
  assert.equal(byTitle['越界'].start, '1:30');
  assert.equal(byTitle['越界'].end, '1:30');
  assert.equal(byTitle['正常'].start, '1:10');
  assert.equal(byTitle['正常'].end, '1:20');
  assert.equal(result.sections[0].title, '正常');
});
