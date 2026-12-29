'use strict';

const { workerData } = require('node:worker_threads');
const fs = require('node:fs');
const os = require('node:os');

try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* optional on unsupported platforms */ }

function emit(type, payload = {}) {
  process.send?.({ type, ...payload });
}

function readWavePcm16(inputPath) {
  const buffer = fs.readFileSync(inputPath);
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') throw new Error('SenseVoice 输入必须是 PCM16 WAV。');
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
      if (format !== 1) throw new Error('SenseVoice 输入必须是无压缩 PCM WAV。');
    } else if (chunk === 'data') {
      dataOffset = body;
      dataLength = size;
      break;
    }
    offset = body + size + (size % 2);
  }
  if (channels !== 1 || bitsPerSample !== 16 || dataOffset < 0) throw new Error('SenseVoice 输入必须是 16 位单声道 PCM WAV。');
  const samples = new Float32Array(Math.floor(dataLength / 2));
  for (let index = 0; index < samples.length; index += 1) samples[index] = buffer.readInt16LE(dataOffset + index * 2) / 32768;
  return { sampleRate, samples };
}

async function run(inputPath) {
  if (!inputPath || !fs.existsSync(inputPath)) throw new Error('找不到 SenseVoice 输入音频。');
  const options = workerData || JSON.parse(process.argv[2] || '{}');
  const { modelPath, tokensPath, vadPath, numThreads = 1 } = options;
  for (const [label, target] of [['识别模型', modelPath], ['词表', tokensPath], ['VAD 模型', vadPath]]) {
    if (!target || !fs.existsSync(target)) throw new Error(`SenseVoice ${label}尚未安装。`);
  }
  const sherpa = require('sherpa-onnx-node');
  const recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      senseVoice: { model: modelPath, useInverseTextNormalization: 1 },
      tokens: tokensPath,
      numThreads: Math.max(1, Math.min(2, Number(numThreads) || 1)),
      provider: 'cpu',
      debug: 0,
    },
  });
  const vad = new sherpa.Vad({
    sileroVad: {
      model: vadPath,
      threshold: 0.5,
      minSpeechDuration: 0.25,
      minSilenceDuration: 0.5,
      maxSpeechDuration: 12,
    },
    debug: false,
    numThreads: 1,
  }, 60);
  const wave = readWavePcm16(inputPath);
  const sampleRate = Number(wave.sampleRate) || 16000;
  const durationMs = Math.round(wave.samples.length / sampleRate * 1000);
  const chunkSize = Math.max(1, Math.floor(sampleRate * 0.2));
  const segments = [];
  let offset = 0;
  let finished = false;
  let lastProgress = -1;
  const processReady = async () => {
    while (!vad.isEmpty()) {
      const segment = vad.front(false);
      vad.pop();
      const startMs = Math.max(0, Math.round(segment.start / 16000 * 1000));
      const endMs = Math.max(startMs, Math.round((segment.start + segment.samples.length) / 16000 * 1000));
      const stream = recognizer.createStream();
      stream.acceptWaveform({ samples: segment.samples, sampleRate: 16000 });
      recognizer.decode(stream);
      const result = recognizer.getResult(stream);
      const text = String(result?.text || '').replace(/\s+/g, ' ').trim();
      if (text) segments.push({ startMs, endMs, text });
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  while (!finished) {
    if (offset < wave.samples.length) {
      const end = Math.min(offset + chunkSize, wave.samples.length);
      vad.acceptWaveform(wave.samples.subarray(offset, end));
      offset = end;
    } else {
      vad.flush();
      finished = true;
    }
    await processReady();
    const progress = durationMs ? Math.min(0.99, offset / wave.samples.length) : 0.99;
    if (progress - lastProgress >= 0.02 || finished) {
      lastProgress = progress;
      emit('progress', { progress, segmentCount: segments.length });
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  return { segments, durationMs };
}

process.on('message', (message) => {
  if (message?.type !== 'transcribe') return;
  run(message.inputPath)
    .then((result) => emit('result', { result }))
    .catch((error) => emit('error', { error: error.message || String(error), stack: error.stack || '' }));
});
