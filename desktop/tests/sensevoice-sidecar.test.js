'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

test('SenseVoice sidecar assigns priority only to its own child process', async (context) => {
  const childProcess = require('node:child_process');
  const originalFork = childProcess.fork;
  const child = new EventEmitter();
  child.pid = 4321;
  child.stderr = new EventEmitter();
  child.kill = () => {};
  child.send = () => setImmediate(() => {
    child.emit('message', { type: 'result', result: { segments: [] } });
    child.emit('exit', 0);
  });
  childProcess.fork = () => child;
  context.after(() => { childProcess.fork = originalFork; });
  const { SenseVoiceSidecar } = require('../src/sensevoice-sidecar');
  let priorityPid = null;
  const sidecar = new SenseVoiceSidecar({ setPriority: (pid) => { priorityPid = pid; } });
  const result = await sidecar.transcribe('lesson.wav');
  assert.deepEqual(result, { segments: [] });
  assert.equal(priorityPid, 4321);
});

test('packaged ASR workers resolve out of app.asar into the unpacked tree', () => {
  const { unpackedPath } = require('../src/sensevoice-sidecar');
  const packed = ['', 'Applications', 'BUCT SmartClass.app', 'Contents', 'Resources', 'app.asar', 'src', 'sensevoice-worker.js'].join(require('node:path').sep);
  assert.match(unpackedPath(packed), /app\.asar\.unpacked/);
  assert.equal(unpackedPath(packed).includes(`${require('node:path').sep}app.asar${require('node:path').sep}`), false);
});

test('SenseVoice thread defaults scale cleanly on multi-core CPUs and honor explicit thread requests up to 8', () => {
  const { defaultSenseVoiceThreads, resolveSenseVoiceThreads } = require('../src/sensevoice-sidecar');
  assert.equal(defaultSenseVoiceThreads(1), 1);
  assert.equal(defaultSenseVoiceThreads(2), 2);
  assert.equal(defaultSenseVoiceThreads(4), 2);
  assert.equal(defaultSenseVoiceThreads(8), 4);
  assert.equal(defaultSenseVoiceThreads(12), 4);
  assert.equal(resolveSenseVoiceThreads(4, 12), 4);
  assert.equal(resolveSenseVoiceThreads(6, 12), 6);
  assert.equal(resolveSenseVoiceThreads(16, 12), 8);
  assert.equal(resolveSenseVoiceThreads(null, 12), 4);
});

test('SenseVoice worker cleans special tokens, drops filler/punct noise, deduplicates overlaps, and coalesces micro-fragments', () => {
  const { cleanSenseVoiceText, cleanAndCoalesceSegments } = require('../src/sensevoice-worker');
  assert.equal(cleanSenseVoiceText('<|zh|><|NEUTRAL|><|Speech|><|withitn|> 物权是支配权 '), '物权是支配权');
  const raw = [
    { startMs: 1000, endMs: 1600, text: '<|zh|><|NEUTRAL|> 嗯' },
    { startMs: 2000, endMs: 2300, text: '。。。' },
    { startMs: 3000, endMs: 3600, text: '物权' },
    { startMs: 4100, endMs: 4700, text: '特征' },
    { startMs: 5200, endMs: 8500, text: '第一个特征是客体为特定物' },
    // Overlapping duplicate at boundary should be deduplicated
    { startMs: 7900, endMs: 8600, text: '第一个特征是客体为特定物' },
    // Overlapping new text should clamp startMs monotonically
    { startMs: 8200, endMs: 13000, text: '第二个特征是物权为直接支配权，无需他人配合即可行使' },
    // Long standalone filler (>2s) or substantive short word should NOT be blindly dropped
    { startMs: 20000, endMs: 20900, text: '是' },
  ];
  const out = cleanAndCoalesceSegments(raw);
  assert.equal(out.length, 3);
  assert.deepEqual(out[0], { startMs: 3000, endMs: 8600, text: '物权，特征，第一个特征是客体为特定物' });
  assert.equal(out[1].startMs, 8600, 'overlapping segment startMs must clamp monotonically to prev.endMs');
  assert.equal(out[1].endMs, 13000);
  assert.equal(out[2].text, '是');
});
