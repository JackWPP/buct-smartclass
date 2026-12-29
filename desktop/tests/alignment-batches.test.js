'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { TranscriptionService } = require('../src/transcription-service');

test('long alignment uses bounded batches and isolates invalid batch results', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-alignment-batches-'));
  const inputPath = path.join(root, 'input.wav');
  fs.writeFileSync(inputPath, Buffer.alloc(16));
  const originals = Array.from({ length: 50 }, (_, index) => ({
    id: `T${String(index + 1).padStart(3, '0')}`,
    startMs: index * 1000, endMs: index * 1000 + 800,
    start: index, end: index + 0.8, text: `原始${index + 1}`,
  }));
  let calls = 0;
  const gateway = {
    transcribe: async () => ({ text: '云端参考', segments: [] }),
    chat: async (_config, options) => {
      calls += 1;
      const content = options.messages[1].content.split('\n\n云端参考：')[0];
      const ids = [...new Set(content.match(/T\d{3}/g) || [])];
      if (calls === 2) throw new Error('暂时无法校订');
      if (calls === 3) {
        return { text: JSON.stringify({ segments: [{ id: 'T999', text: '无效编号' }] }) };
      }
      return { text: JSON.stringify({ segments: ids.map((id) => ({ id, text: `校订${id}` })) }) };
    },
  };
  const service = new TranscriptionService({ dataDir: root, ffmpegPath: 'fake', gateway });
  service._transcribeSenseVoice = async () => ({
    used: true, complete: true, engine: 'sensevoice-small', model: 'sensevoice-small-int8',
    timePrecision: 'segment', segments: originals,
  });
  service._transcribeCloud = async () => ({
    used: true, complete: true, engine: 'deepseek', model: 'deepseek-asr',
    timePrecision: 'chunk', segments: [],
  });
  try {
    const result = await service.transcribe({
      inputPath, workDir: root, duration: 30, force: true,
      config: { provider: 'deepseek-aligned', alignmentProvider: 'deepseek', alignmentModel: 'deepseek-chat' },
    });
    assert.equal(calls, 3);
    assert.equal(result.segments.length, 50);
    assert.equal(result.segments[0].text, '校订T001');
    assert.equal(result.segments[24].text, '原始25');
    assert.equal(result.segments[48].text, '原始49');
    assert.ok(result.segments.every((segment, index) => (
      segment.id === originals[index].id && segment.startMs === originals[index].startMs && segment.endMs === originals[index].endMs
    )));
    assert.equal(result.complete, true);
    assert.equal(result.timePrecision, 'segment');
    assert.match(result.reason, /26 个句段/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
