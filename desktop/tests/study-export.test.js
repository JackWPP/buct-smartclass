'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const JSZip = require('jszip');
const { writeStudyExport } = require('../src/study-export');
const { normalizeStudySummary, validateStudyEvidence, buildMindmap } = require('../src/study-document');

test('study exports produce Markdown, subtitles and a self-contained ZIP', async () => {
  const artifacts = path.join(__dirname, '..', '..', 'artifacts');
  fs.mkdirSync(artifacts, { recursive: true });
  const root = fs.mkdtempSync(path.join(artifacts, 'test-study-export-'));
  const segments = [{ id: 'T001', startMs: 1000, endMs: 3000, text: '拉普拉斯变换', start: 1, end: 3 }];
  const summary = validateStudyEvidence(normalizeStudySummary({
    overview: '信号与系统复习。',
    keyPointItems: [{ text: '掌握变换定义', evidence: ['T001'] }],
    sections: [{ title: '定义', summary: '介绍积分定义。', evidence: ['T001'] }],
    terms: [{ term: '拉普拉斯变换', explanation: '一种积分变换', evidence: ['T001'] }],
    questionItems: [{ question: '定义是什么？', answer: '见课堂积分式。', evidence: ['T001'] }],
  }), segments.map((item) => ({ ...item, kind: 'transcript', time: 1, end: 3 })), 10, { strict: true });
  summary.transcript = { segments, timePrecision: 'segment' };
  summary.mindmap = buildMindmap(summary, '信号与系统');
  const evidence = path.join(root, 'frame.jpg');
  fs.writeFileSync(evidence, Buffer.from('fake-jpeg'));
  try {
    const md = await writeStudyExport({ result: summary, format: 'markdown', destination: path.join(root, 'note.md'), context: { title: '信号与系统' } });
    assert.ok(md.bytes > 100);
    assert.match(fs.readFileSync(md.path, 'utf8'), /语音转写/);
    const srt = await writeStudyExport({ result: summary, format: 'srt', destination: path.join(root, 'note.srt'), context: {} });
    assert.match(fs.readFileSync(srt.path, 'utf8'), /00:00:01,000/);
    const zipped = await writeStudyExport({
      result: summary, evidenceFiles: { F001: evidence }, notes: [{ id: 'n1', body: '个人笔记' }],
      format: 'zip', destination: path.join(root, 'study.zip'), context: { title: '信号与系统' },
    });
    const zip = await JSZip.loadAsync(fs.readFileSync(zipped.path));
    assert.ok(zip.file('transcript.vtt'));
    assert.ok(zip.file('assets/evidence/F001.jpg'));
    assert.ok(zip.file('personal-notes.json'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
