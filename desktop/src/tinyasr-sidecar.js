'use strict';

const path = require('node:path');
const { SenseVoiceSidecar } = require('./sensevoice-sidecar');

function segmentsFromWords(words) {
  const segments = [];
  let current = null;
  let previousEnd = 0;
  const flush = () => {
    if (current?.text.trim()) segments.push({ startMs: current.startMs, endMs: Math.max(current.startMs, current.endMs), text: current.text.trim() });
    current = null;
  };
  for (const word of words || []) {
    const startMs = Math.max(0, Math.round(Number(word.start) * 1000) || 0);
    const endMs = Math.max(startMs, Math.round(Number(word.end) * 1000) || startMs);
    const text = String(word.text || '');
    if (!text) continue;
    if (!current) current = { startMs, endMs, text: '' };
    current.text += current.text && !word.join ? ' ' : '';
    current.text += text;
    current.endMs = endMs;
    const pause = startMs - previousEnd >= 800;
    if (/[。！？!?]$/.test(text) || (pause && !word.join && current.text.length >= 4 && endMs - current.startMs >= 1000) || current.text.length >= 120 || endMs - current.startMs >= 20000) flush();
    previousEnd = endMs;
  }
  flush();
  return segments;
}

class TinyAsrSidecar extends SenseVoiceSidecar {
  constructor(options = {}) {
    super({ ...options, numThreads: options.numThreads || 2 });
    this.workerPath = path.join(__dirname, 'tinyasr-worker.js');
  }

  transcribe(inputPath, options = {}) {
    this.options.runtimeDir = path.join(__dirname, '..', 'vendor', 'tinyasr')
      .replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
    this.workerPath = path.join(__dirname, 'tinyasr-worker.js');
    return super.transcribe(inputPath, options);
  }
}

module.exports = { TinyAsrSidecar, segmentsFromWords };
