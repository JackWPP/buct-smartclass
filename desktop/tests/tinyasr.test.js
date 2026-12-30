'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { segmentsFromWords } = require('../src/tinyasr-sidecar');
const { TinyAsrModelManager, TINYASR_MODEL, TINYASR_VAD } = require('../src/tinyasr-model-manager');
const { TranscriptionService } = require('../src/transcription-service');
const { createUpstreamRuntime } = require('../src/tinyasr-worker');

test('TinyASR word timings become seekable sentence segments', () => {
  const segments = segmentsFromWords([
    { text: '留', start: 0.4, end: 0.6 }, { text: '置', start: 0.6, end: 0.8, join: true },
    { text: '权。', start: 0.8, end: 1, join: true },
    { text: 'Deep', start: 2, end: 2.2 }, { text: 'Seek', start: 2.2, end: 2.4, join: true },
  ]);
  assert.deepEqual(segments, [
    { startMs: 400, endMs: 1000, text: '留置权。' },
    { startMs: 2000, endMs: 2400, text: 'DeepSeek' },
  ]);
});

test('TinyASR upstream adapter delivers the assigned worker callback', () => {
  const messages = [];
  const runtime = createUpstreamRuntime({
    threads: '', helper: '',
    recognition: 'onmessage = (event) => postMessage({ type: event.data.type });',
  }, (message) => messages.push(message));
  runtime.onReady = (message) => messages.push(message.type);
  runtime.postMessage({ type: 'ready' });
  assert.deepEqual(messages, [{ type: 'ready' }, 'ready']);
});

test('TinyASR model download resumes and verifies the model', async () => {
  const raw = Buffer.from('verified-tinyasr-model');
  const vadRaw = Buffer.from('verified-tinyasr-vad');
  const payload = require('node:zlib').gzipSync(raw);
  const vadPayload = require('node:zlib').gzipSync(vadRaw);
  const original = structuredClone(TINYASR_MODEL);
  const originalVad = structuredClone(TINYASR_VAD);
  const server = http.createServer((request, response) => {
    const body = request.url.includes('vad') ? vadPayload : payload;
    const offset = Number(/bytes=(\d+)-/.exec(request.headers.range || '')?.[1] || 0);
    response.writeHead(offset ? 206 : 200, { 'Content-Length': body.length - offset });
    response.end(body.subarray(offset));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-tinyasr-model-'));
  const target = path.join(root, 'tinyasr-zh', 'zh.tzf');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(`${target}.gz.part`, payload.subarray(0, 5));
  Object.assign(TINYASR_MODEL, {
    url: `http://127.0.0.1:${server.address().port}/zh.tzf.gz`,
    bytes: raw.length,
    sha256: crypto.createHash('sha256').update(raw).digest('hex'),
    archive: { bytes: payload.length, sha256: crypto.createHash('sha256').update(payload).digest('hex') },
  });
  Object.assign(TINYASR_VAD, {
    url: `http://127.0.0.1:${server.address().port}/silero_vad.onnx.gz`,
    bytes: vadRaw.length,
    sha256: crypto.createHash('sha256').update(vadRaw).digest('hex'),
    archive: { bytes: vadPayload.length, sha256: crypto.createHash('sha256').update(vadPayload).digest('hex') },
  });
  try {
    const manager = new TinyAsrModelManager({ dataDir: root });
    const status = await manager.download();
    assert.equal(status.ready, true);
    assert.equal(status.partial, false);
    assert.equal(fs.readFileSync(target, 'utf8'), raw.toString());
    assert.equal(status.bytes, raw.length + vadRaw.length);
    assert.equal(fs.existsSync(`${target}.gz`), false);
  } finally {
    Object.assign(TINYASR_MODEL, original);
    Object.assign(TINYASR_VAD, originalVad);
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('TinyASR transcription caches segment timestamps', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-tinyasr-transcription-'));
  const input = path.join(root, 'input.wav');
  fs.writeFileSync(input, Buffer.alloc(16));
  let calls = 0;
  const tinyAsr = { transcribe: async () => { calls += 1; return { segments: [{ startMs: 500, endMs: 1800, text: '留置权。' }] }; } };
  const service = new TranscriptionService({ dataDir: root, ffmpegPath: 'fake', gateway: {}, tinyAsr });
  service._extractWholeWav = async () => {};
  try {
    const config = { provider: 'tinyasr', model: 'tinyasr-zh' };
    const first = await service.transcribe({ inputPath: input, workDir: root, config, duration: 2 });
    const second = await service.transcribe({ inputPath: input, workDir: root, config, duration: 2 });
    assert.equal(calls, 1);
    assert.equal(first.engine, 'tinyasr-zh');
    assert.equal(first.timePrecision, 'segment');
    assert.equal(first.segments[0].startMs, 500);
    assert.equal(second.segments[0].endMs, 1800);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('local ASR providers share one audio extraction cache', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-shared-audio-'));
  const inputPath = path.join(root, 'lesson.mp4');
  fs.writeFileSync(inputPath, 'video');
  let extractionCalls = 0;
  const inputs = [];
  const sidecar = { transcribe: async (input) => { inputs.push(input); return { segments: [{ startMs: 0, endMs: 1000, text: '课堂原文。' }] }; } };
  const service = new TranscriptionService({ dataDir: root, ffmpegPath: 'fake', gateway: {}, tinyAsr: sidecar, senseVoice: sidecar });
  service._extractWholeWav = async (_input, target) => {
    if (fs.existsSync(target)) return target;
    extractionCalls += 1;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, Buffer.alloc(128));
    return target;
  };
  try {
    const workDir = path.join(root, 'course');
    await service.transcribe({ inputPath, workDir, config: { provider: 'tinyasr', model: 'tinyasr-zh' }, duration: 1, keepSharedAudio: true });
    await service.transcribe({ inputPath, workDir, config: { provider: 'sensevoice', model: 'sensevoice-small-int8' }, duration: 1, keepSharedAudio: true });
    assert.equal(extractionCalls, 1);
    assert.equal(inputs[0], inputs[1]);
    assert.match(inputs[0], /shared-audio[\\/]pcm16-16k-mono\.wav$/);
    assert.equal(fs.existsSync(inputs[0]), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('text model changes do not invalidate raw ASR, but do invalidate aligned corrections', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-asr-cache-identity-'));
  const service = new TranscriptionService({ dataDir: root, ffmpegPath: 'fake', gateway: {} });
  try {
    const local = (alignmentModel) => service._cacheDir(root, { provider: 'tinyasr', model: 'tinyasr-zh', alignmentModel });
    const cloud = (alignmentModel) => service._cacheDir(root, { provider: 'deepseek', model: 'deepseek-asr', alignmentModel });
    const aligned = (alignmentModel) => service._cacheDir(root, { provider: 'tinyasr-aligned', model: 'tinyasr-zh', alignmentModel });
    assert.equal(local('model-a'), local('model-b'));
    assert.equal(cloud('model-a'), cloud('model-b'));
    assert.notEqual(aligned('model-a'), aligned('model-b'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('complete legacy raw transcripts migrate without rerunning the ASR engine', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-legacy-asr-'));
  const inputPath = path.join(root, 'lesson.wav');
  fs.writeFileSync(inputPath, Buffer.alloc(64));
  const service = new TranscriptionService({
    dataDir: root, ffmpegPath: 'fake', gateway: {},
    tinyAsr: { transcribe: async () => { throw new Error('不应重新识别'); } },
  });
  const legacyDir = path.join(root, 'transcription', 'tinyasr-legacy-model');
  fs.mkdirSync(legacyDir, { recursive: true });
  fs.writeFileSync(path.join(legacyDir, 'transcript.json'), JSON.stringify({
    used: true, complete: true, engine: 'tinyasr-zh', model: 'tinyasr-zh',
    text: '旧课程原文', segments: [{ id: 'T001', startMs: 0, endMs: 1000, text: '旧课程原文' }],
  }));
  try {
    const result = await service.transcribe({
      inputPath, workDir: root, duration: 1,
      config: { provider: 'tinyasr', model: 'tinyasr-zh', alignmentModel: 'bailian/deepseek-v4.1-flash-1214' },
    });
    assert.equal(result.text, '旧课程原文');
    assert.equal(fs.existsSync(path.join(service._cacheDir(root, { provider: 'tinyasr', model: 'tinyasr-zh' }), 'transcript.json')), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
