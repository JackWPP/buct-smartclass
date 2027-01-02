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
  const helpers = new Set();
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
      helpers.add(this);
      this.worker.once('exit', () => helpers.delete(this));
      this.worker.on('message', (data) => this.onmessage?.({ data }));
      this.worker.on('messageerror', (error) => this.onmessageerror?.(error));
      this.worker.on('error', (error) => this.onerror?.({ message: error.message, preventDefault() {} }));
    }
    postMessage(value, transferList) {
      if (Array.isArray(transferList) && transferList.length) {
        this.worker.postMessage(value, transferList);
      } else {
        this.worker.postMessage(value);
      }
    }
    terminate() {
      helpers.delete(this);
      return this.worker.terminate();
    }
  }
  receive = new Function('self', 'postMessage', 'Worker', `${threads}\n${recognition}\nreturn onmessage;`)(
    { crossOriginIsolated: true },
    dispatch,
    HelperWorker,
  );
  api.helpers = helpers;
  api.terminateHelpers = async () => {
    const active = [...helpers];
    helpers.clear();
    await Promise.allSettled(active.map((helperInstance) => Promise.resolve().then(() => helperInstance.terminate())));
  };
  api.postMessage = (data, transferList) => receive?.({ data }, transferList);
  return api;
}

const wasmHashCache = new Map();

function readVerifiedWasm(filePath, expectedHash) {
  const resolved = path.resolve(filePath);
  const stat = fs.statSync(resolved);
  const cacheKey = `${resolved}|${stat.size}|${stat.mtimeMs}`;
  const binary = fs.readFileSync(resolved);
  let actualHash = wasmHashCache.get(cacheKey);
  if (!actualHash) {
    actualHash = crypto.createHash('sha256').update(binary).digest('hex');
    wasmHashCache.set(cacheKey, actualHash);
  }
  if (actualHash !== expectedHash) {
    wasmHashCache.delete(cacheKey);
    throw new Error('TinyASR 运行时完整性校验失败。');
  }
  return binary;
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
  const single = readVerifiedWasm(path.join(options.runtimeDir, 'tinyasr-relaxed.wasm'), provenance.wasm.single);
  const threaded = readVerifiedWasm(path.join(options.runtimeDir, 'tinyasr-mt-relaxed.wasm'), provenance.wasm.threaded);
  const wave = readWavePcm16(inputPath);
  if (wave.sampleRate !== 16000) throw new Error('TinyASR 输入采样率必须为 16000 Hz。');
  const words = [];
  const threads = Math.max(1, Math.min(2, Number(options.numThreads) || 2));
  const runtime = createUpstreamRuntime(sources, (message) => {
    if (message.type === 'events') {
      for (const event of message.ev) if (event.type === 'commit') words.push(...event.words);
    } else if (message.type === 'progress') {
      parentPort?.postMessage({ type: 'progress', progress: message.done, segmentCount: words.length });
    }
  });
  try {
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
    const durationSec = wave.samples.length / wave.sampleRate;
    const donePromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('TinyASR 音频识别超时。')), Math.max(240000, Math.round(durationSec * 5000)));
      runtime.onDone = (message) => {
        if (message.type === 'filedone') { clearTimeout(timer); resolve(message); }
        else if (message.type === 'error') { clearTimeout(timer); reject(new Error(message.text)); }
      };
    });
    const transferList = wave.samples?.buffer instanceof ArrayBuffer ? [wave.samples.buffer] : undefined;
    runtime.postMessage({ type: 'file', file: 'zh.tzf', x: wave.samples, lang: 'zh-Hans' }, transferList);
    const result = await donePromise;
    return {
      segments: segmentsFromWords(words),
      durationMs: Math.round(durationSec * 1000),
      elapsedMs: Math.round(result.rtf * durationSec * 1000),
      threads: ready.threads,
    };
  } finally {
    await runtime.terminateHelpers();
  }
}

if (require.main === module) {
  if (workerData?.options && workerData?.inputPath) {
    transcribe(workerData.options, workerData.inputPath)
      .then((result) => parentPort.postMessage({ type: 'result', result }))
      .catch((error) => parentPort.postMessage({ type: 'error', error: error.message, stack: error.stack }));
  } else {
    try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
    let activeWorker = null;
    let shuttingDown = false;
    const terminateActiveWorker = async () => {
      const worker = activeWorker;
      activeWorker = null;
      if (!worker) return;
      try { await worker.terminate(); } catch { /* ignore */ }
    };
    const shutdown = (exitCode = 0) => {
      if (shuttingDown) return;
      shuttingDown = true;
      terminateActiveWorker().finally(() => process.exit(exitCode));
    };
    process.on('disconnect', () => shutdown(0));
    process.on('SIGTERM', () => shutdown(0));
    process.on('SIGINT', () => shutdown(0));
    process.on('message', (message) => {
      if (message?.type !== 'transcribe') return;
      terminateActiveWorker().finally(() => {
        if (shuttingDown) return;
        const worker = new Worker(__filename, { workerData: { options: JSON.parse(process.argv[2] || '{}'), inputPath: message.inputPath } });
        activeWorker = worker;
        worker.on('message', (value) => process.send?.(value));
        worker.once('error', (error) => process.send?.({ type: 'error', error: error.message, stack: error.stack }));
        worker.once('exit', (code) => {
          if (activeWorker === worker) activeWorker = null;
          if (code && !shuttingDown) process.send?.({ type: 'error', error: `TinyASR 工作线程退出（${code}）。` });
        });
      });
    });
  }
}

module.exports = { createUpstreamRuntime, transcribe, readVerifiedWasm };
