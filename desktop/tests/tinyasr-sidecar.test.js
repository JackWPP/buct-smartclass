'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const childProcess = require('node:child_process');

let workerPath = '';
let options;
let priorityPid = null;
const child = new EventEmitter();
child.pid = 5432;
child.stderr = new EventEmitter();
child.kill = () => {};
child.send = () => setImmediate(() => {
  child.emit('message', { type: 'result', result: { segments: [], threads: 2 } });
  child.emit('exit', 0);
});
childProcess.fork = (file, args) => {
  workerPath = file;
  options = JSON.parse(args[0]);
  return child;
};
const { TinyAsrSidecar } = require('../src/tinyasr-sidecar');

test('TinyASR sidecar uses its own low-priority child and two worker threads without mutating instance state', async () => {
  const sidecar = new TinyAsrSidecar({ setPriority: (pid) => { priorityPid = pid; } });
  const initialRuntimeDir = sidecar.options.runtimeDir;
  const initialWorkerPath = sidecar.workerPath;
  const result = await sidecar.transcribe('lesson.wav');
  assert.equal(priorityPid, child.pid);
  assert.equal(options.numThreads, 2);
  assert.match(workerPath, /tinyasr-worker\.js$/);
  assert.match(options.runtimeDir, /vendor[\\/]tinyasr$/);
  assert.equal(result.threads, 2);
  assert.equal(sidecar.options.runtimeDir, initialRuntimeDir, 'transcribe must not mutate this.options.runtimeDir');
  assert.equal(sidecar.workerPath, initialWorkerPath, 'transcribe must not mutate this.workerPath');

  // Per-call override does not leak into subsequent calls
  await sidecar.transcribe('lesson2.wav', { runtimeDir: '/custom/runtime', workerPath: '/custom/worker.js' });
  assert.equal(workerPath, '/custom/worker.js');
  assert.equal(options.runtimeDir, '/custom/runtime');
  assert.equal(sidecar.options.runtimeDir, initialRuntimeDir);
  assert.equal(sidecar.workerPath, initialWorkerPath);
});

test('TinyASR worker tracks HelperWorker instances and terminates them in finally even on error, and transfers wave.samples buffer', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const crypto = require('node:crypto');
  const { createUpstreamRuntime, transcribe } = require('../src/tinyasr-worker');

  // 1) createUpstreamRuntime tracks spawned helpers and terminateHelpers cleans them up
  const runtime = createUpstreamRuntime({
    threads: '',
    recognition: `
      const w = new Worker();
      onmessage = (ev) => {
        if (ev.data.type === 'ping') postMessage({ type: 'pong', hasWorker: Boolean(w) });
      };
    `,
    helper: 'onmessage = () => {};',
  }, () => {});
  assert.equal(runtime.helpers.size, 1);
  await runtime.terminateHelpers();
  assert.equal(runtime.helpers.size, 0);

  // 2) transcribe() passes transferList for wave.samples.buffer and cleans up HelperWorkers in finally on error
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-tinyasr-worker-'));
  const runtimeDir = path.join(root, 'runtime');
  fs.mkdirSync(runtimeDir, { recursive: true });
  const dummyWasm = Buffer.from('dummy-wasm');
  const wasmHash = crypto.createHash('sha256').update(dummyWasm).digest('hex');
  fs.writeFileSync(path.join(runtimeDir, 'tinyasr-relaxed.wasm'), dummyWasm);
  fs.writeFileSync(path.join(runtimeDir, 'tinyasr-mt-relaxed.wasm'), dummyWasm);
  fs.writeFileSync(path.join(runtimeDir, 'source.json'), JSON.stringify({ wasm: { single: wasmHash, threaded: wasmHash } }));
  fs.writeFileSync(path.join(runtimeDir, 'threads.js'), '');
  fs.writeFileSync(path.join(runtimeDir, 'helper.js'), 'onmessage = () => {};');
  delete globalThis.__tinyasrTransferCheck;
  fs.writeFileSync(path.join(runtimeDir, 'worker.js'), `
    let spawned = null;
    onmessage = (ev, transferList) => {
      const m = ev.data;
      if (m.type === 'init') {
        spawned = new Worker();
        postMessage({ type: 'ready', threads: 2 });
      } else if (m.type === 'model') {
        postMessage({ type: 'loaded' });
      } else if (m.type === 'file') {
        globalThis.__tinyasrTransferCheck = {
          transferred: Array.isArray(transferList) && transferList.length === 1 && transferList[0] === m.x.buffer,
        };
        postMessage({ type: 'error', text: 'simulated recognition error' });
      }
    };
  `);
  const vadPath = path.join(root, 'vad.onnx');
  const modelPath = path.join(root, 'zh.tzf');
  fs.writeFileSync(vadPath, Buffer.from('vad'));
  fs.writeFileSync(modelPath, Buffer.from('model'));

  // Minimal valid 16kHz mono PCM16 WAV (160 samples = 10ms)
  const wavPath = path.join(root, 'sample.wav');
  const dataSize = 160 * 2;
  const wav = Buffer.alloc(44 + dataSize);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36 + dataSize, 4);
  wav.write('WAVE', 8, 'ascii');
  wav.write('fmt ', 12, 'ascii');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24);
  wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(dataSize, 40);
  fs.writeFileSync(wavPath, wav);

  try {
    await assert.rejects(
      () => transcribe({ runtimeDir, vadPath, modelPath, numThreads: 2 }, wavPath),
      /simulated recognition error/,
    );
    assert.equal(globalThis.__tinyasrTransferCheck?.transferred, true, 'wave.samples.buffer must be passed in transferList');
  } finally {
    delete globalThis.__tinyasrTransferCheck;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
