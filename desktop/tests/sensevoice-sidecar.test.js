'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

test('SenseVoice sidecar assigns priority only to its own child process', async (context) => {
  const childProcess = require('node:child_process');
  const originalFork = childProcess.fork;
  const child = new EventEmitter();
  child.pid = 4321;
  child.stderr = new EventEmitter();
  child.kill = () => {};
  child.send = () => setImmediate(() => {
    child.emit('message', { type: 'result', result: { segments: [] } });
    child.emit('exit', 0);
  });
  childProcess.fork = () => child;
  context.after(() => { childProcess.fork = originalFork; });
  const { SenseVoiceSidecar } = require('../src/sensevoice-sidecar');
  let priorityPid = null;
  const sidecar = new SenseVoiceSidecar({ setPriority: (pid) => { priorityPid = pid; } });
  const result = await sidecar.transcribe('lesson.wav');
  assert.deepEqual(result, { segments: [] });
  assert.equal(priorityPid, 4321);
});

test('packaged ASR workers resolve out of app.asar into the unpacked tree', () => {
  const { unpackedPath } = require('../src/sensevoice-sidecar');
  const packed = ['', 'Applications', 'BUCT SmartClass.app', 'Contents', 'Resources', 'app.asar', 'src', 'sensevoice-worker.js'].join(require('node:path').sep);
  assert.match(unpackedPath(packed), /app\.asar\.unpacked/);
  assert.equal(unpackedPath(packed).includes(`${require('node:path').sep}app.asar${require('node:path').sep}`), false);
});
