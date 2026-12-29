'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SummaryService } = require('../src/summarize');
const { createOnlineStudyInput, readOnlineTimeline } = require('../src/online-study-input');

function harness() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-online-frames-'));
  const source = createOnlineStudyInput({
    manifest: { duration: 6, parts: [
      { url: 'http://127.0.0.1:8000/token/0', duration: 2 },
      { url: 'http://127.0.0.1:8000/token/1', duration: 4 },
    ] },
    asset: { assetKey: 'two-parts', mode: 'VGA', state: 'ready' }, workRoot: root,
  });
  const durations = [2.5, 3.5];
  const service = new SummaryService({
    dataDir: root, ffmpegPath: 'fake',
    probeDuration: async (url) => durations[Number(url.endsWith('/1'))],
    frameExtractor: async (_binary, args) => {
      const output = args[args.length - 1];
      const index = Number(/sample-(\d+)\.jpg$/.exec(output)[1]);
      fs.writeFileSync(output, index < 2 ? 'same-slide' : `different-${index}`);
      return { stderr: '' };
    },
  });
  return { root, source, service };
}

test('online frames use actual part durations, global timestamps and duplicate removal', async () => {
  const { root, source, service } = harness();
  try {
    const result = await service._extractOnlineFrames(source.filePath, root, 6, null, null, { force: true });
    assert.equal(readOnlineTimeline(source.filePath).length, 2);
    assert.equal(result.duration, 6);
    assert.equal(result.frames.length, 3);
    assert.deepEqual(result.frames.map((frame) => frame.time), [0.75, 3.75, 5.25]);
    assert.deepEqual(result.frames.map((frame) => frame.partIndex), [0, 1, 1]);
    assert.deepEqual(result.frames.map((frame) => frame.id), ['F001', 'F002', 'F003']);
    assert.equal(result.frames[result.frames.length - 1].end, 6);
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'frames.json'), 'utf8'));
    assert.equal(manifest.strategy, 'segmented-v1');
    assert.equal(manifest.sampledFrameCount, 4);
    assert.equal(fs.existsSync(path.join(root, 'frames-partial.json')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('online frame extraction resumes completed samples and rejects legacy cache', async () => {
  const { root, source, service } = harness();
  const workDir = path.join(root, 'work');
  fs.mkdirSync(path.join(workDir, 'frames'), { recursive: true });
  const legacyImage = path.join(workDir, 'frames', 'frame-001.jpg');
  fs.writeFileSync(legacyImage, 'stale');
  fs.writeFileSync(path.join(workDir, 'frames.json'), JSON.stringify({ frames: [{ path: legacyImage }] }));
  try {
    let calls = 0;
    service.frameExtractor = async (_binary, args) => {
      calls += 1;
      const output = args[args.length - 1];
      if (calls === 3) throw new Error('temporary network error');
      fs.writeFileSync(output, `sample-${calls}`);
      return { stderr: '' };
    };
    await assert.rejects(service._extractOnlineFrames(source.filePath, workDir, 6, null, null), /temporary network error/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(workDir, 'frames-partial.json'), 'utf8')).frames.length, 2);
    calls = 0;
    const resumed = await service._extractOnlineFrames(source.filePath, workDir, 6, null, null);
    assert.equal(calls, 2);
    assert.equal(resumed.frames.length, 2);
    const saved = JSON.parse(fs.readFileSync(path.join(workDir, 'frames.json'), 'utf8'));
    assert.equal(saved.strategy, 'segmented-v1');
    assert.ok(saved.frames.every((frame) => frame.path.includes('sample-')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
