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
