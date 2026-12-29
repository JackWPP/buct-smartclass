'use strict';

const fs = require('node:fs');

function readWavePcm16(inputPath) {
  const buffer = fs.readFileSync(inputPath);
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') throw new Error('语音识别输入必须是 PCM16 WAV。');
  let sampleRate = 16000;
  let channels = 1;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataLength = 0;
  for (let offset = 12; offset + 8 <= buffer.length;) {
    const chunk = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (body + size > buffer.length) break;
    if (chunk === 'fmt ') {
      const format = buffer.readUInt16LE(body);
      channels = buffer.readUInt16LE(body + 2);
      sampleRate = buffer.readUInt32LE(body + 4);
      bitsPerSample = buffer.readUInt16LE(body + 14);
      if (format !== 1) throw new Error('语音识别输入必须是无压缩 PCM WAV。');
    } else if (chunk === 'data') {
      dataOffset = body;
      dataLength = size;
      break;
    }
    offset = body + size + (size % 2);
  }
  if (channels !== 1 || bitsPerSample !== 16 || dataOffset < 0) throw new Error('语音识别输入必须是 16 位单声道 PCM WAV。');
  const samples = new Float32Array(Math.floor(dataLength / 2));
  for (let index = 0; index < samples.length; index += 1) samples[index] = buffer.readInt16LE(dataOffset + index * 2) / 32768;
  return { sampleRate, samples };
}

module.exports = { readWavePcm16 };
