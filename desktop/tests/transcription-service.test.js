'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  TranscriptionService,
  normalizeTranscript,
  speechIntervalsFromSilence,
  groupSpeechIntervals,
  runProcess,
} = require('../src/transcription-service');
const { resolveBinary } = require('../src/download-manager');

function tempDir(prefix) {
  const artifacts = path.join(__dirname, '..', '..', 'artifacts');
  fs.mkdirSync(artifacts, { recursive: true });
  return fs.mkdtempSync(path.join(artifacts, prefix));
}

function makeWav(dir) {
  const target = path.join(dir, 'lecture.wav');
  const result = spawnSync(resolveBinary('ffmpeg'), [
    '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
    '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', target,
  ], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.equal(result.status, 0, result.stderr);
  return target;
}

test('transcript helpers preserve stable evidence ids and cloud block precision', () => {
  const result = normalizeTranscript({
    segments: [{ startMs: 2000, endMs: 4000, text: ' 第二句 ' }, { startMs: 0, endMs: 1500, text: '第一句' }],
    engine: 'deepseek', model: 'asr', timePrecision: 'chunk',
  });
  assert.equal(result.segments[0].id, 'T001');
  assert.equal(result.segments[0].start, 0);
  assert.equal(result.timePrecision, 'chunk');
  assert.match(result.text, /T001 0:00/);
  const cleaned = normalizeTranscript({
    segments: [
      { startMs: 0, endMs: 500, text: '<|zh|><|Speech|> 。。。' },
      { startMs: 1000, endMs: 2500, text: '<|zh|><|NEUTRAL|> 留置权成立要件 ' },
    ],
    engine: 'sensevoice-small',
  });
  assert.equal(cleaned.segments.length, 1);
  assert.equal(cleaned.segments[0].text, '留置权成立要件');
  const speech = speechIntervalsFromSilence([
    { startMs: 1000, endMs: 2000 }, { startMs: 5000, endMs: 6000 },
  ], 8000);
  assert.deepEqual(speech, [
    { startMs: 0, endMs: 1000 }, { startMs: 2000, endMs: 5000 }, { startMs: 6000, endMs: 8000 },
  ]);
  const groups = groupSpeechIntervals([{ startMs: 0, endMs: 250000 }], 110000);
  assert.deepEqual(groups.map((item) => [item.startMs, item.endMs]), [[0, 110000], [110000, 220000], [220000, 250000]]);
});

test('cloud transcription resumes completed chunks and labels block timestamps', async () => {
  const root = tempDir('test-transcription-');
  const input = makeWav(root);
  let calls = 0;
  const gateway = {
    async transcribe() {
      calls += 1;
      return { text: '这是一段课堂讲解。', durationMs: 3000, segments: [] };
    },
  };
  const service = new TranscriptionService({ dataDir: root, ffmpegPath: resolveBinary('ffmpeg'), gateway });
  service._speechIntervals = async () => [{ startMs: 0, endMs: 3000 }];
  const config = { provider: 'deepseek', baseUrl: 'https://api.deepseek.com', model: '' };
  try {
    const first = await service.transcribe({ inputPath: input, workDir: path.join(root, 'work'), config, duration: 3 });
    assert.equal(first.used, true);
    assert.equal(first.complete, true);
    assert.equal(first.timePrecision, 'chunk');
    assert.equal(first.segments[0].endMs, 3000);
    assert.equal(calls, 1);
    const second = await service.transcribe({ inputPath: input, workDir: path.join(root, 'work'), config, duration: 3 });
    assert.equal(second.text, first.text);
    assert.equal(calls, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SenseVoice sidecar maps VAD segments without inventing timestamps', async () => {
  const root = tempDir('test-sensevoice-');
  const input = makeWav(root);
  const sidecar = {
    async transcribe() {
      return { segments: [{ startMs: 100, endMs: 900, text: '局部平稳点' }], durationMs: 3000 };
    },
  };
  const service = new TranscriptionService({ dataDir: root, ffmpegPath: resolveBinary('ffmpeg'), gateway: {}, senseVoice: sidecar });
  try {
    const result = await service.transcribe({
      inputPath: input,
      workDir: path.join(root, 'work'),
      config: { provider: 'sensevoice', model: 'sensevoice-small-int8' },
      duration: 3,
    });
    assert.equal(result.timePrecision, 'segment');
    assert.deepEqual(result.segments.map((item) => [item.startMs, item.endMs]), [[100, 900]]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('DeepSeek alignment keeps local timestamps and validates corrected ids', async () => {
  const root = tempDir('test-aligned-');
  const input = makeWav(root);
  const localSegments = [
    { startMs: 0, endMs: 1000, text: '八点三', id: 'T001', start: 0, end: 1 },
    { startMs: 1000, endMs: 2000, text: '倒数法则', id: 'T002', start: 1, end: 2 },
  ];
  const sidecar = { async transcribe() { return { segments: localSegments, durationMs: 3000 }; } };
  const gateway = {
    async transcribe() { return { text: '8.3节，大数法则。', durationMs: 3000, segments: [] }; },
    async chat() { return { text: JSON.stringify({ segments: [{ id: 'T001', text: '8.3节' }, { id: 'T002', text: '大数法则' }] }) }; },
  };
  const service = new TranscriptionService({ dataDir: root, ffmpegPath: resolveBinary('ffmpeg'), gateway, senseVoice: sidecar });
  service._speechIntervals = async () => [{ startMs: 0, endMs: 3000 }];
  try {
    const result = await service.transcribe({
      inputPath: input, workDir: path.join(root, 'work'),
      config: { provider: 'deepseek-aligned', baseUrl: 'https://api.deepseek.com', alignmentModel: 'deepseek-flash' }, duration: 3,
    });
    assert.equal(result.engine, 'deepseek+sensevoice-aligned');
    assert.equal(result.timePrecision, 'segment');
    assert.deepEqual(result.segments.map((item) => [item.startMs, item.endMs, item.text]), [[0, 1000, '8.3节'], [1000, 2000, '大数法则']]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('runProcess waits for child exit on abort so locked output files can be removed cleanly without EPERM', async () => {
  const root = tempDir('test-abort-lock-');
  const lockedFile = path.join(root, 'locked.part.wav');
  const controller = new AbortController();
  try {
    const script = [
      'const fs = require("node:fs");',
      `const fd = fs.openSync(${JSON.stringify(lockedFile)}, "w");`,
      'fs.writeSync(fd, Buffer.alloc(1024, 1));',
      'console.log("READY");',
      'setInterval(() => {}, 1000);',
    ].join(' ');
    const promise = runProcess(process.execPath, ['-e', script], {
      signal: controller.signal,
      onStdout: (chunk) => {
        if (chunk.includes('READY')) controller.abort();
      },
    });
    await assert.rejects(promise, (err) => err && err.code === 'AI_CANCELLED');
    // Child must have already exited and released its handle so unlink succeeds immediately even on Windows
    fs.rmSync(lockedFile, { force: true });
    assert.equal(fs.existsSync(lockedFile), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
