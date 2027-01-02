'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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

test('SenseVoice sidecar stall watchdog rejects with ASR_STALL_TIMEOUT when silent and resets on progress/heartbeat', async () => {
  const { SenseVoiceSidecar } = require('../src/sensevoice-sidecar');

  // Case 1: Worker stalls -> killed with SIGTERM then exits -> ASR_STALL_TIMEOUT
  const killSignals = [];
  const stalledChild = new EventEmitter();
  stalledChild.pid = 7001;
  stalledChild.stderr = new EventEmitter();
  stalledChild.kill = (sig) => {
    killSignals.push(sig);
    setImmediate(() => stalledChild.emit('exit', null));
  };
  stalledChild.send = () => {};

  const sidecar = new SenseVoiceSidecar({
    setPriority: () => {},
    forkImpl: () => stalledChild,
    stallTimeoutMs: 60,
  });
  await assert.rejects(
    sidecar.transcribe('stalled.wav'),
    (err) => err && err.code === 'ASR_STALL_TIMEOUT',
  );
  assert.equal(killSignals[0], 'SIGTERM');

  // Case 2: Worker emits heartbeat/progress before stallTimeoutMs -> resets watchdog and completes
  const activeChild = new EventEmitter();
  activeChild.pid = 7002;
  activeChild.stderr = new EventEmitter();
  activeChild.kill = () => {};
  activeChild.send = () => {
    setTimeout(() => activeChild.emit('message', { type: 'heartbeat', segmentCount: 0 }), 35);
    setTimeout(() => activeChild.emit('message', { type: 'progress', progress: 0.5, segmentCount: 1 }), 70);
    setTimeout(() => {
      activeChild.emit('message', { type: 'result', result: { segments: [{ startMs: 0, endMs: 1000, text: '正常完成' }] } });
      activeChild.emit('exit', 0);
    }, 105);
  };
  const activeSidecar = new SenseVoiceSidecar({
    setPriority: () => {},
    forkImpl: () => activeChild,
    stallTimeoutMs: 80,
  });

  const progressEvents = [];
  const result = await activeSidecar.transcribe('active.wav', {
    stallTimeoutMs: 80,
    onProgress: (ev) => progressEvents.push(ev),
  });
  assert.equal(result.segments.length, 1);
  assert.equal(progressEvents.length, 1);
});

test('SenseVoice worker persists JSONL checkpoint and skips already-decoded time ranges on resume', async () => {
  const { run, readCheckpoint } = require('../src/sensevoice-worker');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-sv-ckpt-'));
  const wavPath = path.join(root, 'audio.wav');
  const checkpointPath = path.join(root, 'sv.jsonl');

  // Build 3-second 16kHz mono PCM16 WAV
  const sampleRate = 16000;
  const totalSamples = sampleRate * 3;
  const dataSize = totalSamples * 2;
  const wav = Buffer.alloc(44 + dataSize);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36 + dataSize, 4);
  wav.write('WAVE', 8, 'ascii');
  wav.write('fmt ', 12, 'ascii');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(dataSize, 40);
  fs.writeFileSync(wavPath, wav);

  const makeMockSherpa = (decodedLog) => ({
    OfflineRecognizer: class {
      createStream() { return { samples: null, acceptWaveform({ samples }) { this.samples = samples; } }; }
      decode(stream) { decodedLog.push(stream.samples.length); }
      getResult() { return { text: `解码句${decodedLog.length}` }; }
    },
    Vad: class {
      constructor() { this.cursor = 0; this.queue = []; }
      acceptWaveform(samples) { this.cursor += samples.length; }
      flush() {
        if (this.cursor >= 16000) {
          this.queue.push({ start: 0, samples: new Float32Array(16000) });
        }
        if (this.cursor >= 32000) {
          this.queue.push({ start: 16000, samples: new Float32Array(16000) });
        }
      }
      isEmpty() { return this.queue.length === 0; }
      front() { return this.queue[0]; }
      pop() { this.queue.shift(); }
    },
  });

  try {
    // Run 1: full decode writes checkpointPath
    const firstLog = [];
    const firstRes = await run(wavPath, {
      checkpointPath,
      sherpaModule: makeMockSherpa(firstLog),
      optionsOverride: { numThreads: 2 },
    });
    assert.equal(firstLog.length, 2);
    assert.equal(fs.existsSync(checkpointPath), true);
    const stat = fs.statSync(wavPath);
    const parsed = readCheckpoint(checkpointPath, stat);
    assert.equal(parsed.matched, true);
    assert.equal(parsed.segments.length, 2);
    assert.equal(parsed.resumedUntilMs, 2000);
    assert.ok(firstRes.segments.length >= 1);

    // Run 2: resume from checkpoint where first 2000ms already decoded -> only remaining 1000ms (16000 samples) fed to VAD!
    const resumeLog = [];
    const resumeRes = await run(wavPath, {
      checkpointPath,
      sherpaModule: makeMockSherpa(resumeLog),
      optionsOverride: { numThreads: 2 },
    });
    // Remaining audio is 1000ms (16000 samples), so mock VAD flushes 1 segment at absolute 2000..3000ms
    assert.equal(resumeLog.length, 1, 'already-decoded range <= 2000ms must be skipped');
    const lastSeg = resumeRes.segments[resumeRes.segments.length - 1];
    assert.equal(lastSeg.endMs, 3000, 'resumed segment timestamps must offset by skipped samples');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
