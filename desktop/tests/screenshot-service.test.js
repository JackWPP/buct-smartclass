'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { ScreenshotService, isLoopbackHttp } = require('../src/screenshot-service');

const TINY_PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082', 'hex');

function fakeSpawnFor(args) {
  let failAfter = null;
  const child = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => {};
  setImmediate(() => {
    const output = args[args.length - 1];
    if (failAfter) {
      child.stderr.emit('data', Buffer.from(failAfter));
      child.emit('close', 1);
      return;
    }
    fs.writeFileSync(output, TINY_PNG);
    child.emit('close', 0);
  });
  return child;
}

test('capture builds an accurate seek and writes a local PNG outside the renderer', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-shot-'));
  try {
    const input = path.join(root, 'input.mp4');
    fs.writeFileSync(input, Buffer.alloc(16));
    let seenArgs = null;
    const service = new ScreenshotService({
      dataDir: root,
      ffmpegPath: 'fake-ffmpeg',
      spawnImpl: (command, args) => {
        seenArgs = args;
        return fakeSpawnFor(args);
      },
    });
    await service.init();
    const shot = await service.capture({
      lectureId: 'lecture/unsafe',
      assetKey: 'asset',
      positionMs: 123456,
      input,
    });
    assert.equal(shot.positionMs, 123456);
    assert.equal(shot.format, 'png');
    assert.ok(fs.existsSync(shot.filePath));
    assert.deepEqual(fs.readFileSync(shot.filePath), TINY_PNG);
    const seekIndex = seenArgs.indexOf('-ss');
    assert.equal(seenArgs[seekIndex + 1], '121.456');
    const secondSeekIndex = seenArgs.indexOf('-ss', seekIndex + 1);
    assert.equal(seenArgs[secondSeekIndex + 1], '2.000');
    assert.equal(seenArgs[seenArgs.indexOf('-frames:v') + 1], '1');
    assert.ok(shot.filePath.startsWith(path.join(root, 'screenshots', 'lecture_unsafe')));
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('capture only accepts loopback media URLs and local files', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-shot-policy-'));
  try {
    const service = new ScreenshotService({
      dataDir: root,
      ffmpegPath: 'fake',
      spawnImpl: (_command, args) => fakeSpawnFor(args),
    });
    assert.equal(isLoopbackHttp('http://127.0.0.1:1234/stream/a/0'), true);
    assert.equal(isLoopbackHttp('https://example.com/video.mp4'), false);
    await assert.rejects(
      service.capture({ lectureId: 'x', input: 'https://example.com/video.mp4' }),
      /本机地址/,
    );
    await assert.rejects(
      service.capture({ lectureId: 'x', input: path.join(root, 'missing.mp4') }),
      /本地媒体/,
    );
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('capture surfaces FFmpeg errors and cancellation without leaving a result', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-shot-err-'));
  try {
    const input = path.join(root, 'input.mp4');
    fs.writeFileSync(input, Buffer.alloc(16));
    const service = new ScreenshotService({
      dataDir: root,
      ffmpegPath: 'fake',
      spawnImpl: (_command, args) => {
        const child = new EventEmitter();
        child.stderr = new EventEmitter();
        child.kill = () => {};
        setImmediate(() => {
          child.stderr.emit('data', Buffer.from('decoder exploded'));
          child.emit('close', 1);
        });
        return child;
      },
    });
    await assert.rejects(
      service.capture({ lectureId: 'x', input, positionMs: 10 }),
      /decoder exploded/,
    );

    const controller = new AbortController();
    const hanging = new ScreenshotService({
      dataDir: root,
      ffmpegPath: 'fake',
      spawnImpl: () => {
        const child = new EventEmitter();
        child.stderr = new EventEmitter();
        child.kill = () => {};
        return child;
      },
    });
    const pending = hanging.capture({
      lectureId: 'x',
      input,
      positionMs: 10,
      signal: controller.signal,
    });
    controller.abort();
    await assert.rejects(pending, /已取消截图/);
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});
