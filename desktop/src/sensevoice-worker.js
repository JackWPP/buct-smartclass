'use strict';

const { workerData } = require('node:worker_threads');
const fs = require('node:fs');
const os = require('node:os');
const { readWavePcm16Chunks } = require('./wav');

try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* optional on unsupported platforms */ }

function emit(type, payload = {}) {
  process.send?.({ type, ...payload });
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
  const segments = [];
  let durationMs = 0;
  let totalSamples = 0;
  let processedSamples = 0;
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
  for (const chunk of readWavePcm16Chunks(inputPath, { chunkSeconds: 60, overlapSeconds: 0 })) {
    const sampleRate = Number(chunk.sampleRate) || 16000;
    durationMs = chunk.durationMs || durationMs;
    totalSamples = chunk.totalSamples || totalSamples;
    const subChunkSize = Math.max(1, Math.floor(sampleRate * 0.2));
    for (let offset = 0; offset < chunk.samples.length; offset += subChunkSize) {
      const end = Math.min(offset + subChunkSize, chunk.samples.length);
      vad.acceptWaveform(chunk.samples.subarray(offset, end));
      processedSamples = chunk.sampleOffset + end;
      await processReady();
      const progress = totalSamples > 0 ? Math.min(0.99, processedSamples / totalSamples) : 0.99;
      if (progress - lastProgress >= 0.02) {
        lastProgress = progress;
        emit('progress', { progress, segmentCount: segments.length });
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  vad.flush();
  await processReady();
  emit('progress', { progress: 0.99, segmentCount: segments.length });
  return { segments, durationMs, threads: numThreads };
}

process.on('message', (message) => {
  if (message?.type !== 'transcribe') return;
  run(message.inputPath)
    .then((result) => emit('result', { result }))
    .catch((error) => emit('error', { error: error.message || String(error), stack: error.stack || '' }));
});
