'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { Worker, parentPort, workerData } = require('node:worker_threads');
const { readWavePcm16 } = require('./wav');
const { segmentsFromWords } = require('./tinyasr-sidecar');

function createUpstreamRuntime({ threads, recognition, helper }, onMessage) {
  let receive;
  const api = { onReady: null, onLoaded: null, onDone: null };
  const dispatch = (message) => {
    onMessage(message);
    for (const handler of [api.onReady, api.onLoaded, api.onDone]) handler?.(message);
  };
  class HelperWorker {
    constructor() {
      const bootstrap = `
        const { parentPort, workerData } = require('node:worker_threads');
        const receive = new Function('self', 'postMessage', workerData.source + '\\nreturn onmessage;')(
          { crossOriginIsolated: true },
          (value) => parentPort.postMessage(value),
        );
        parentPort.on('message', (data) => receive?.({ data }));
      `;
      this.worker = new Worker(bootstrap, { eval: true, workerData: { source: helper } });
      this.worker.on('message', (data) => this.onmessage?.({ data }));
      this.worker.on('messageerror', (error) => this.onmessageerror?.(error));
      this.worker.on('error', (error) => this.onerror?.({ message: error.message, preventDefault() {} }));
    }
    postMessage(value) { this.worker.postMessage(value); }
    terminate() { return this.worker.terminate(); }
  }
  receive = new Function('self', 'postMessage', 'Worker', `${threads}\n${recognition}\nreturn onmessage;`)(
    { crossOriginIsolated: true },
    dispatch,
    HelperWorker,
  );
  api.postMessage = (data) => receive?.({ data });
  return api;
}

async function transcribe(options, inputPath) {
  for (const [label, target] of [['模型', options.modelPath], ['VAD', options.vadPath], ['运行时', options.runtimeDir]]) {
    if (!target || !fs.existsSync(target)) throw new Error(`TinyASR ${label}尚未安装。`);
  }
  const provenance = JSON.parse(fs.readFileSync(path.join(options.runtimeDir, 'source.json'), 'utf8'));
  const sources = {
    threads: fs.readFileSync(path.join(options.runtimeDir, 'threads.js'), 'utf8'),
    recognition: fs.readFileSync(path.join(options.runtimeDir, 'worker.js'), 'utf8'),
    helper: fs.readFileSync(path.join(options.runtimeDir, 'helper.js'), 'utf8'),
  };
  const single = fs.readFileSync(path.join(options.runtimeDir, 'tinyasr-relaxed.wasm'));
  const threaded = fs.readFileSync(path.join(options.runtimeDir, 'tinyasr-mt-relaxed.wasm'));
  for (const [name, binary] of [['single', single], ['threaded', threaded]]) {
    if (crypto.createHash('sha256').update(binary).digest('hex') !== provenance.wasm[name]) throw new Error('TinyASR 运行时完整性校验失败。');
  }
  const wave = readWavePcm16(inputPath);
  if (wave.sampleRate !== 16000) throw new Error('TinyASR 输入采样率必须为 16000 Hz。');
  const words = [];
  const threads = Math.max(1, Math.min(2, Number(options.numThreads) || 2));
  const runtime = createUpstreamRuntime(sources, (message) => {
    if (message.type === 'events') {
      for (const event of message.ev) if (event.type === 'commit') words.push(...event.words);
    } else if (message.type === 'progress') {
      parentPort.postMessage({ type: 'progress', progress: message.done, segmentCount: words.length });
    }
  });
  const readyPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('TinyASR 运行时初始化超时。')), 30000);
    runtime.onReady = (message) => {
      if (message.type === 'ready') { clearTimeout(timer); resolve(message); }
      else if (message.type === 'error') { clearTimeout(timer); reject(new Error(message.text)); }
    };
  });
  runtime.postMessage({ type: 'init', wasm: single, vad: fs.readFileSync(options.vadPath), para: null, mt: threaded, threads, helper: sources.helper });
  const ready = await readyPromise;
  const loadedPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('TinyASR 模型加载超时。')), 60000);
    runtime.onLoaded = (message) => {
      if (message.type === 'loaded') { clearTimeout(timer); resolve(message); }
      else if (message.type === 'error') { clearTimeout(timer); reject(new Error(message.text)); }
    };
  });
  runtime.postMessage({ type: 'model', file: 'zh.tzf', buf: fs.readFileSync(options.modelPath) });
  await loadedPromise;
  const donePromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('TinyASR 音频识别超时。')), Math.max(180000, wave.samples.length / wave.sampleRate * 3000));
    runtime.onDone = (message) => {
      if (message.type === 'filedone') { clearTimeout(timer); resolve(message); }
      else if (message.type === 'error') { clearTimeout(timer); reject(new Error(message.text)); }
    };
  });
  runtime.postMessage({ type: 'file', file: 'zh.tzf', x: wave.samples, lang: 'zh-Hans' });
  const result = await donePromise;
  return {
    segments: segmentsFromWords(words),
    durationMs: Math.round(wave.samples.length / wave.sampleRate * 1000),
    elapsedMs: Math.round(result.rtf * wave.samples.length / wave.sampleRate * 1000),
    threads: ready.threads,
  };
}

if (path.resolve(process.argv[1] || '') === __filename) {
  if (workerData?.options && workerData?.inputPath) {
    transcribe(workerData.options, workerData.inputPath)
      .then((result) => parentPort.postMessage({ type: 'result', result }))
      .catch((error) => parentPort.postMessage({ type: 'error', error: error.message, stack: error.stack }));
  } else {
    try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
    process.on('message', (message) => {
      if (message?.type !== 'transcribe') return;
      const worker = new Worker(__filename, { workerData: { options: JSON.parse(process.argv[2] || '{}'), inputPath: message.inputPath } });
      worker.on('message', (value) => process.send?.(value));
      worker.once('error', (error) => process.send?.({ type: 'error', error: error.message, stack: error.stack }));
      worker.once('exit', (code) => { if (code) process.send?.({ type: 'error', error: `TinyASR 工作线程退出（${code}）。` }); });
    });
  }
}

module.exports = { createUpstreamRuntime, transcribe };
