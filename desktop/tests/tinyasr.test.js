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
