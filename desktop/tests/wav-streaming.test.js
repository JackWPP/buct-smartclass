'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readWavePcm16, readWavePcm16Chunks } = require('../src/wav');

function makePcm16Wav(samples, sampleRate = 16000, { declaredDataBytes = null, extraChunk = null } = {}) {
  const pcm = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i += 1) {
    pcm.writeInt16LE(samples[i], i * 2);
  }
  const extra = extraChunk
    ? (() => {
        const body = Buffer.from(extraChunk);
        const pad = body.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0);
        const head = Buffer.alloc(8);
        head.write('LIST', 0, 'ascii');
        head.writeUInt32LE(body.length, 4);
        return Buffer.concat([head, body, pad]);
      })()
    : Buffer.alloc(0);
  const fmt = Buffer.alloc(24);
  fmt.write('fmt ', 0, 'ascii');
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt16LE(1, 8); // PCM
  fmt.writeUInt16LE(1, 10); // mono
  fmt.writeUInt32LE(sampleRate, 12);
  fmt.writeUInt32LE(sampleRate * 2, 16);
  fmt.writeUInt16LE(2, 20);
  fmt.writeUInt16LE(16, 22);
  const dataHead = Buffer.alloc(8);
  dataHead.write('data', 0, 'ascii');
  dataHead.writeUInt32LE(declaredDataBytes == null ? pcm.length : declaredDataBytes, 4);
  const riffSize = 4 + fmt.length + extra.length + dataHead.length + pcm.length;
  const riff = Buffer.alloc(12);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(riffSize, 4);
  riff.write('WAVE', 8, 'ascii');
  return Buffer.concat([riff, fmt, extra, dataHead, pcm]);
}

test('readWavePcm16 throws descriptive error on truncated data chunk', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-wav-trunc-'));
  const filePath = path.join(root, 'truncated.wav');
  try {
    fs.writeFileSync(filePath, makePcm16Wav([100, 200, 300], 16000, { declaredDataBytes: 1000 }));
    assert.throws(() => readWavePcm16(filePath), /data 块已截断.*1000/);
    assert.throws(() => {
      for (const _chunk of readWavePcm16Chunks(filePath)) { /* consume */ }
    }, /data 块已截断.*1000/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('readWavePcm16Chunks streams PCM16 frames identically to readWavePcm16 with overlap support', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-wav-stream-'));
  const filePath = path.join(root, 'stream.wav');
  try {
    const sampleRate = 100;
    const raw = Array.from({ length: 250 }, (_, i) => ((i * 37) % 20000) - 10000);
    fs.writeFileSync(filePath, makePcm16Wav(raw, sampleRate, { extraChunk: 'abc' }));
    const whole = readWavePcm16(filePath);
    assert.equal(whole.sampleRate, sampleRate);
    assert.equal(whole.samples.length, 250);

    const chunks = [...readWavePcm16Chunks(filePath, { chunkSeconds: 1, overlapSeconds: 0 })];
    assert.equal(chunks.length, 3);
    assert.deepEqual(chunks.map((c) => [c.sampleOffset, c.samples.length, c.startMs, c.endMs]), [
      [0, 100, 0, 1000],
      [100, 100, 1000, 2000],
      [200, 50, 2000, 2500],
    ]);
    const stitched = new Float32Array(250);
    for (const chunk of chunks) stitched.set(chunk.samples, chunk.sampleOffset);
    assert.deepEqual(stitched, whole.samples);

    const overlapped = [...readWavePcm16Chunks(filePath, { chunkSeconds: 1, overlapSeconds: 0.2 })];
    assert.deepEqual(overlapped.map((c) => [c.sampleOffset, c.samples.length]), [
      [0, 100],
      [80, 100],
      [160, 90],
    ]);
    assert.equal(overlapped[1].samples[0], whole.samples[80]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('readWavePcm16Chunks handles empty PCM16 WAV cleanly', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-wav-empty-'));
  const filePath = path.join(root, 'empty.wav');
  try {
    fs.writeFileSync(filePath, makePcm16Wav([], 16000));
    const chunks = [...readWavePcm16Chunks(filePath, { chunkSeconds: 30 })];
    assert.deepEqual(chunks, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
