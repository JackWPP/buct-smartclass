'use strict';

const fs = require('node:fs');

function parseWaveHeader(readSlice, totalSize) {
  const riff = readSlice(0, 12);
  if (riff.length < 12 || riff.toString('ascii', 0, 4) !== 'RIFF' || riff.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('语音识别输入必须是 PCM16 WAV。');
  }
  let sampleRate = 16000;
  let channels = 1;
  let bitsPerSample = 16;
  let hasFmt = false;
  let dataOffset = -1;
  let dataLength = 0;
  for (let offset = 12; offset + 8 <= totalSize;) {
    const header = readSlice(offset, 8);
    if (header.length < 8) break;
    const chunk = header.toString('ascii', 0, 4);
    const size = header.readUInt32LE(4);
    const body = offset + 8;
    if (chunk === 'fmt ') {
      if (size < 16 || body + size > totalSize) {
        throw new Error(`WAV 音频 fmt 块已截断（期望 ${size} 字节，实际剩余 ${Math.max(0, totalSize - body)} 字节）。`);
      }
      const fmt = readSlice(body, size);
      const format = fmt.readUInt16LE(0);
      channels = fmt.readUInt16LE(2);
      sampleRate = fmt.readUInt32LE(4);
      bitsPerSample = fmt.readUInt16LE(14);
      if (format !== 1) throw new Error('语音识别输入必须是无压缩 PCM WAV。');
      hasFmt = true;
    } else if (chunk === 'data') {
      if (body + size > totalSize) {
        throw new Error(`WAV 音频 data 块已截断（期望 ${size} 字节，实际剩余 ${Math.max(0, totalSize - body)} 字节）。`);
      }
      dataOffset = body;
      dataLength = size;
      break;
    } else if (body + size > totalSize) {
      break;
    }
    offset = body + size + (size % 2);
  }
  if (!hasFmt || channels !== 1 || bitsPerSample !== 16 || dataOffset < 0) {
    throw new Error('语音识别输入必须是 16 位单声道 PCM WAV。');
  }
  return { sampleRate, channels, bitsPerSample, dataOffset, dataLength };
}

function readWavePcm16(inputPath) {
  const buffer = fs.readFileSync(inputPath);
  const { sampleRate, dataOffset, dataLength } = parseWaveHeader(
    (offset, length) => buffer.subarray(offset, Math.min(buffer.length, offset + length)),
    buffer.length,
  );
  const samples = new Float32Array(Math.floor(dataLength / 2));
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = buffer.readInt16LE(dataOffset + index * 2) / 32768;
  }
  return { sampleRate, samples };
}

function* readWavePcm16Chunks(filePath, { chunkSeconds = 30, overlapSeconds = 0 } = {}) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    const readExact = (offset, length) => {
      const target = Buffer.allocUnsafe(Math.max(0, length));
      if (length <= 0) return target;
      let filled = 0;
      while (filled < length) {
        const read = fs.readSync(fd, target, filled, length - filled, offset + filled);
        if (read <= 0) break;
        filled += read;
      }
      return filled === length ? target : target.subarray(0, filled);
    };
    const { sampleRate, dataOffset, dataLength } = parseWaveHeader(readExact, stat.size);
    const totalSamples = Math.floor(dataLength / 2);
    const durationMs = sampleRate > 0 ? Math.round(totalSamples / sampleRate * 1000) : 0;
    if (totalSamples <= 0) return;
    const chunkSamples = Math.max(1, Math.round(sampleRate * (Number(chunkSeconds) || 30)));
    const overlapSamples = Math.max(0, Math.min(chunkSamples - 1, Math.round(sampleRate * (Number(overlapSeconds) || 0))));
    const stepSamples = Math.max(1, chunkSamples - overlapSamples);
    for (let sampleOffset = 0; sampleOffset < totalSamples; sampleOffset += stepSamples) {
      const count = Math.min(chunkSamples, totalSamples - sampleOffset);
      const byteLength = count * 2;
      const raw = readExact(dataOffset + sampleOffset * 2, byteLength);
      if (raw.length < byteLength) {
        throw new Error(`WAV 音频 data 块读取不完整（采样偏移 ${sampleOffset}，期望 ${byteLength} 字节，实际 ${raw.length} 字节）。`);
      }
      const samples = new Float32Array(count);
      for (let index = 0; index < count; index += 1) {
        samples[index] = raw.readInt16LE(index * 2) / 32768;
      }
      yield {
        sampleRate,
        samples,
        sampleOffset,
        startMs: Math.round(sampleOffset / sampleRate * 1000),
        endMs: Math.round((sampleOffset + count) / sampleRate * 1000),
        totalSamples,
        durationMs,
      };
      if (sampleOffset + count >= totalSamples) break;
    }
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { readWavePcm16, readWavePcm16Chunks };
