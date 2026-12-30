'use strict';

const { workerData } = require('node:worker_threads');
const fs = require('node:fs');
const os = require('node:os');
const { readWavePcm16Chunks } = require('./wav');

const SENSEVOICE_TAG_RE = /<\|[^|>]+\|>/g;
const PUNCT_ONLY_RE = /^[\s\p{P}\p{S}]+$/u;
const FILLER_ONLY_RE = /^[\s嗯啊哦呃额唉哎呀哈嘿哼唔呵噢喂呐嘛吧呢啦哇哟诶咦噢哦.,，。、！？!?\-~…]+$/u;
const TRAILING_PUNCT_RE = /[，。！？；：、,.!?;:]$/;

function cleanSenseVoiceText(raw) {
  return String(raw || '')
    .replace(SENSEVOICE_TAG_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isNoiseOnlySegment(text, durationMs) {
  if (!text || PUNCT_ONLY_RE.test(text)) return true;
  if (durationMs <= 2000 && text.length <= 4 && FILLER_ONLY_RE.test(text)) return true;
  return false;
}

function joinSegmentText(prevText, nextText) {
  if (!prevText) return nextText;
  if (!nextText) return prevText;
  if (TRAILING_PUNCT_RE.test(prevText)) {
    const needsSpace = /[A-Za-z0-9]$/.test(prevText) && /^[A-Za-z0-9]/.test(nextText);
    return prevText + (needsSpace ? ' ' : '') + nextText;
  }
  const asciiBoundary = /[A-Za-z0-9]$/.test(prevText) && /^[A-Za-z0-9]/.test(nextText);
  return prevText + (asciiBoundary ? ' ' : '，') + nextText;
}

function cleanAndCoalesceSegments(segments = [], {
  maxGapMs = 1200,
  maxMergedDurationMs = 12000,
  maxMergedChars = 90,
  shortSegmentChars = 12,
} = {}) {
  const cleaned = [];
  for (const seg of segments || []) {
    const startMs = Math.max(0, Math.round(Number(seg?.startMs) || 0));
    const endMs = Math.max(startMs, Math.round(Number(seg?.endMs) || startMs));
    const text = cleanSenseVoiceText(seg?.text);
    if (isNoiseOnlySegment(text, endMs - startMs)) continue;
    cleaned.push({ startMs, endMs, text });
  }
  cleaned.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const merged = [];
  for (const seg of cleaned) {
    const prev = merged[merged.length - 1];
    if (!prev) {
      merged.push({ ...seg });
      continue;
    }
    if (seg.startMs < prev.endMs && (seg.text === prev.text || prev.text.endsWith(seg.text))) {
      prev.endMs = Math.max(prev.endMs, seg.endMs);
      continue;
    }
    const startMs = Math.max(prev.endMs, seg.startMs);
    const endMs = Math.max(startMs, seg.endMs);
    const gapMs = startMs - prev.endMs;
    const combinedDurationMs = endMs - prev.startMs;
    const combinedChars = prev.text.length + seg.text.length;
    const eitherShort = prev.text.length <= shortSegmentChars || seg.text.length <= shortSegmentChars;
    if (gapMs <= maxGapMs && combinedDurationMs <= maxMergedDurationMs && combinedChars <= maxMergedChars && eitherShort) {
      prev.text = joinSegmentText(prev.text, seg.text);
      prev.endMs = endMs;
      continue;
    }
    merged.push({ startMs, endMs, text: seg.text });
  }
  return merged;
}

function emit(type, payload = {}) {
  process.send?.({ type, ...payload });
}

async function run(inputPath) {
  if (!inputPath || !fs.existsSync(inputPath)) throw new Error('找不到 SenseVoice 输入音频。');
  const options = workerData || JSON.parse(process.argv[2] || '{}');
  const { modelPath, tokensPath, vadPath, numThreads } = options;
  const cpuCount = Math.max(1, os.cpus().length || 1);
  const defaultThreads = Math.max(1, Math.min(4, cpuCount >= 4 ? Math.max(2, Math.floor(cpuCount / 2)) : cpuCount));
  const effectiveThreads = Number.isFinite(Number(numThreads)) && Number(numThreads) > 0
    ? Math.max(1, Math.min(8, Math.trunc(Number(numThreads))))
    : defaultThreads;
  for (const [label, target] of [['识别模型', modelPath], ['词表', tokensPath], ['VAD 模型', vadPath]]) {
    if (!target || !fs.existsSync(target)) throw new Error(`SenseVoice ${label}尚未安装。`);
  }
  const sherpa = require('sherpa-onnx-node');
  const recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      senseVoice: { model: modelPath, useInverseTextNormalization: 1 },
      tokens: tokensPath,
      numThreads: effectiveThreads,
      provider: 'cpu',
      debug: 0,
    },
  });
  const vad = new sherpa.Vad({
    sileroVad: {
      model: vadPath,
      threshold: 0.5,
      minSpeechDuration: 0.25,
      minSilenceDuration: 0.65,
      maxSpeechDuration: 12,
    },
    debug: false,
    numThreads: 1,
  }, 60);
  const rawSegments = [];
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
      const text = cleanSenseVoiceText(result?.text);
      if (text) rawSegments.push({ startMs, endMs, text });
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
        emit('progress', { progress, segmentCount: rawSegments.length });
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  vad.flush();
  await processReady();
  const segments = cleanAndCoalesceSegments(rawSegments);
  emit('progress', { progress: 0.99, segmentCount: segments.length });
  return { segments, durationMs, threads: effectiveThreads };
}

if (require.main === module) {
  try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* optional on unsupported platforms */ }
  process.on('message', (message) => {
    if (message?.type !== 'transcribe') return;
    run(message.inputPath)
      .then((result) => emit('result', { result }))
      .catch((error) => emit('error', { error: error.message || String(error), stack: error.stack || '' }));
  });
}

module.exports = { run, cleanSenseVoiceText, cleanAndCoalesceSegments };
