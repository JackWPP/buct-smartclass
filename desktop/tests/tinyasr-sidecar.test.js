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

test('TinyASR sidecar uses its own low-priority child and two worker threads', async () => {
  const sidecar = new TinyAsrSidecar({ setPriority: (pid) => { priorityPid = pid; } });
  const result = await sidecar.transcribe('lesson.wav');
  assert.equal(priorityPid, child.pid);
  assert.equal(options.numThreads, 2);
  assert.match(workerPath, /tinyasr-worker\.js$/);
  assert.match(options.runtimeDir, /vendor[\\/]tinyasr$/);
  assert.equal(result.threads, 2);
});
