'use strict';

const path = require('node:path');
const { SenseVoiceSidecar, unpackedPath } = require('./sensevoice-sidecar');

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
  }

  transcribe(inputPath, options = {}) {
    const runtimeDir = unpackedPath(
      options.runtimeDir || this.options.runtimeDir || path.join(__dirname, '..', 'vendor', 'tinyasr'),
    );
    const workerPath = unpackedPath(
      options.workerPath || path.join(__dirname, 'tinyasr-worker.js'),
    );
    return super.transcribe(inputPath, {
      ...options,
      workerPath,
      workerOptions: { ...this.options, runtimeDir },
    });
  }
}

module.exports = { TinyAsrSidecar, segmentsFromWords };
