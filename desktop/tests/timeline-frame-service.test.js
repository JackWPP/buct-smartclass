'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const {
  TimelineFrameService,
  SerialQueue,
  resolveMediaTimestamp,
} = require('../src/timeline-frame-service');
const { ScreenshotService } = require('../src/screenshot-service');

const TINY_JPEG = Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex');
const TINY_PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082', 'hex');

async function withTempDir(prefix, callback) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return await callback(root);
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
}

function createParts(root) {
  return [2, 3, 4].map((duration, index) => {
    const filePath = path.join(root, `part-${index}.mp4`);
    fs.writeFileSync(filePath, Buffer.alloc(16));
    return { url: filePath, duration, trackName: 'camera' };
  });
}

function successfulSpawn(args, payload = TINY_JPEG) {
  const child = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => {};
  setImmediate(() => {
    fs.writeFileSync(args[args.length - 1], payload);
    child.emit('close', 0);
  });
  return child;
}

function frameFiles(directory) {
  return fs.readdirSync(directory).filter((name) => /^frame-[a-f0-9]{64}\.jpg$/.test(name));
}

test('resolveMediaTimestamp maps overall time once and clamps to the selected part', () => {
  const parts = [{ duration: 2 }, { durationMs: 3000 }, { duration: 0 }, { duration: 4 }];
  const beginning = resolveMediaTimestamp(parts, -50);
  assert.equal(beginning.partIndex, 0);
  assert.equal(beginning.partPositionMs, 0);
  assert.equal(beginning.clamped, true);
  assert.deepEqual(
    (({ partIndex, partPositionMs }) => ({ partIndex, partPositionMs }))(resolveMediaTimestamp(parts, 2000)),
    { partIndex: 1, partPositionMs: 0 },
  );
  assert.deepEqual(
    (({ partIndex, partPositionMs }) => ({ partIndex, partPositionMs }))(resolveMediaTimestamp(parts, 4999)),
    { partIndex: 1, partPositionMs: 2999 },
  );
  assert.deepEqual(
    (({ partIndex, partPositionMs }) => ({ partIndex, partPositionMs }))(resolveMediaTimestamp(parts, 5000)),
    { partIndex: 3, partPositionMs: 0 },
  );
  const mapped = resolveMediaTimestamp(parts, 6500);
  assert.equal(mapped.partIndex, 3);
  assert.equal(mapped.partPositionMs, 1500);
  assert.equal(mapped.positionMs, 6500);
  assert.equal(mapped.partOffsetMs, 5000);
  const end = resolveMediaTimestamp(parts, 9000);
  assert.equal(end.partIndex, 3);
  assert.equal(end.partPositionMs, 3999);
  assert.equal(end.positionMs, 8999);
  assert.equal(end.clamped, true);
  assert.equal(resolveMediaTimestamp(parts, 999999).partPositionMs, 3999);
  assert.equal(resolveMediaTimestamp([{ duration: 10, availableDurationMs: 2500 }], 8000).partPositionMs, 2499);
  assert.throws(() => resolveMediaTimestamp([], 0), /缺少分段/);
});

test('preview seeks inside the mapped part and returns complete track metadata', async () => {
  await withTempDir('buct-timeline-map-', async (root) => {
    const parts = createParts(root);
    let seenArgs = null;
    let spawnCount = 0;
    const service = new TimelineFrameService({
      dataDir: root,
      ffmpegPath: 'fake-ffmpeg',
      width: 640,
      cachePrecisionMs: 0,
      spawnImpl: (_command, args) => {
        spawnCount += 1;
        seenArgs = args;
        return successfulSpawn(args);
      },
    });
    const result = await service.getPreview({
      lectureId: 'lecture/unsafe',
      assetKey: 'asset-1',
      trackId: 'camera/main',
      view: 'composite',
      sourceKey: 'stable-source',
      parts,
      positionMs: 8500,
      requestId: 'hover-7',
    });
    assert.equal(spawnCount, 1);
    assert.equal(result.stale, false);
    assert.equal(result.requestId, 'hover-7');
    assert.equal(result.partIndex, 2);
    assert.equal(result.positionMs, 8500);
    assert.equal(result.partPositionMs, 3500);
    assert.equal(result.trackId, 'camera/main');
    assert.equal(result.assetKey, 'asset-1');
    assert.equal(result.view, 'composite');
    assert.equal(result.sourceKey, 'stable-source');
    assert.equal(result.thumbnailWidth, 320);
    assert.equal(result.format, 'jpeg');
    assert.equal(result.cached, 'none');
    assert.equal(result.dataUrl, `data:image/jpeg;base64,${TINY_JPEG.toString('base64')}`);
    const inputIndex = seenArgs.indexOf('-i');
    assert.equal(seenArgs[inputIndex + 1], parts[2].url);
    const inputSeekIndex = seenArgs.indexOf('-ss');
    const outputSeekIndex = seenArgs.indexOf('-ss', inputSeekIndex + 1);
    assert.ok(inputSeekIndex < inputIndex);
    assert.ok(outputSeekIndex > inputIndex);
    assert.equal(seenArgs[inputSeekIndex + 1], '1.500');
    assert.equal(seenArgs[outputSeekIndex + 1], '2.000');
    assert.ok(seenArgs.indexOf('-accurate_seek') > inputSeekIndex);
    assert.ok(seenArgs.indexOf('-accurate_seek') < inputIndex);
    assert.equal(seenArgs[seenArgs.indexOf('-frames:v') + 1], '1');
    assert.equal(seenArgs[seenArgs.indexOf('-vf') + 1], 'scale=320:-2');
    assert.equal(seenArgs[seenArgs.indexOf('-c:v') + 1], 'mjpeg');
    const threadValues = seenArgs.flatMap((arg, index) => (arg === '-threads' ? [seenArgs[index + 1]] : []));
    assert.deepEqual(threadValues, ['1', '1']);
    assert.equal(seenArgs[seenArgs.indexOf('-filter_threads') + 1], '1');
    assert.ok(result.filePath.startsWith(path.join(root, 'timeline-previews', 'lecture_unsafe-')));
    assert.ok(result.filePath.includes(`${path.sep}camera_main-`));
  });
});

test('an incomplete loopback stream is seekable with bounded IO and remote URLs are rejected', async () => {
  await withTempDir('buct-timeline-http-', async (root) => {
    let spawnCount = 0;
    let seenArgs = null;
    const service = new TimelineFrameService({
      dataDir: root,
      ffmpegPath: 'fake',
      timeoutMs: 7000,
      spawnImpl: (_command, args) => {
        spawnCount += 1;
        seenArgs = args;
        return successfulSpawn(args);
      },
    });
    const result = await service.getPreview({
      lectureId: 'online',
      trackId: 'slides',
      parts: [{ duration: 60, url: 'http://127.0.0.1:8765/stream/incomplete/0' }],
      positionMs: 30000,
    });
    assert.equal(result.partPositionMs, 30000);
    assert.equal(seenArgs[seenArgs.indexOf('-seekable') + 1], '1');
    assert.equal(seenArgs[seenArgs.indexOf('-multiple_requests') + 1], '1');
    assert.equal(seenArgs[seenArgs.indexOf('-rw_timeout') + 1], '7000000');
    assert.equal(seenArgs[seenArgs.indexOf('-ss') + 1], '28.000');
    assert.equal(seenArgs[seenArgs.indexOf('-ss', seenArgs.indexOf('-i')) + 1], '2.000');
    assert.equal(spawnCount, 1);
    await assert.rejects(service.getPreview({
      lectureId: 'remote',
      parts: [{ duration: 1, url: 'https://example.com/course.mp4' }],
    }), /本机媒体地址/);
    assert.equal(spawnCount, 1);
  });
});

test('same-bucket hover requests share extraction and memory hits do not spawn again', async () => {
  await withTempDir('buct-timeline-dedupe-', async (root) => {
    const input = path.join(root, 'input.mp4');
    fs.writeFileSync(input, Buffer.alloc(16));
    let spawnCount = 0;
    const service = new TimelineFrameService({
      dataDir: root,
      ffmpegPath: 'fake',
      cachePrecisionMs: 1000,
      spawnImpl: (_command, args) => {
        spawnCount += 1;
        const child = new EventEmitter();
        child.stderr = new EventEmitter();
        child.kill = () => {};
        setTimeout(() => {
          fs.writeFileSync(args[args.length - 1], TINY_JPEG);
          child.emit('close', 0);
        }, 20);
        return child;
      },
    });
    const [first, second, latest] = await Promise.all([
      service.getPreview({ lectureId: 'l1', trackId: 'main', input, durationMs: 20000, positionMs: 6100 }),
      service.getPreview({ lectureId: 'l1', trackId: 'main', input, durationMs: 20000, positionMs: 6200 }),
      service.getPreview({ lectureId: 'l1', trackId: 'main', input, durationMs: 20000, positionMs: 6400 }),
    ]);
    assert.equal(spawnCount, 1);
    assert.equal(first.stale, true);
    assert.equal(second.stale, true);
    assert.equal(latest.stale, false);
    assert.equal(first.dataUrl, null);
    assert.ok(latest.dataUrl);
    const memory = await service.getPreview({
      lectureId: 'l1', trackId: 'main', input, durationMs: 20000, positionMs: 6400,
    });
    assert.equal(memory.cached, 'memory');
    assert.equal(memory.dataUrl, latest.dataUrl);
    assert.equal(spawnCount, 1);
  });
});

test('different tracks still use one FFmpeg lane', async () => {
  await withTempDir('buct-timeline-serial-', async (root) => {
    const input = path.join(root, 'input.mp4');
    fs.writeFileSync(input, Buffer.alloc(16));
    let active = 0;
    let maxActive = 0;
    let spawnCount = 0;
    const service = new TimelineFrameService({
      dataDir: root,
      ffmpegPath: 'fake',
      spawnImpl: (_command, args) => {
        spawnCount += 1;
        active += 1;
        maxActive = Math.max(maxActive, active);
        const child = new EventEmitter();
        child.stderr = new EventEmitter();
        child.kill = () => {};
        setTimeout(() => {
          fs.writeFileSync(args[args.length - 1], TINY_JPEG);
          active -= 1;
          child.emit('close', 0);
        }, 15);
        return child;
      },
    });
    await Promise.all([
      service.getPreview({ lectureId: 'l1', trackId: 'main', input, positionMs: 1000 }),
      service.getPreview({ lectureId: 'l1', trackId: 'slides', input, positionMs: 2000 }),
    ]);
    assert.equal(spawnCount, 2);
    assert.equal(maxActive, 1);
  });
});

test('a stale hover cannot replace the latest frame and cancellation kills only its child', async () => {
  await withTempDir('buct-timeline-stale-', async (root) => {
    const input = path.join(root, 'input.mp4');
    fs.writeFileSync(input, Buffer.alloc(16));
    const children = [];
    let firstStarted;
    const started = new Promise((resolve) => { firstStarted = resolve; });
    const service = new TimelineFrameService({
      dataDir: root,
      ffmpegPath: 'fake',
      cachePrecisionMs: 0,
      spawnImpl: (_command, args) => {
        const child = new EventEmitter();
        const id = children.length + 1;
        child.stderr = new EventEmitter();
        child.killed = false;
        child.kill = () => {
          child.killed = true;
          setImmediate(() => child.emit('close', 1));
        };
        children.push(child);
        if (id === 1) firstStarted();
        else setImmediate(() => {
          fs.writeFileSync(args[args.length - 1], TINY_JPEG);
          child.emit('close', 0);
        });
        return child;
      },
    });
    const stalePromise = service.getPreview({
      lectureId: 'l1', trackId: 'main', input, positionMs: 1000,
    });
    await started;
    const freshPromise = service.getPreview({
      lectureId: 'l1', trackId: 'main', input, positionMs: 3000,
    });
    const stale = await stalePromise;
    assert.equal(stale.stale, true);
    assert.equal(stale.dataUrl, null);
    assert.equal(stale.filePath, null);
    const fresh = await freshPromise;
    assert.equal(fresh.stale, false);
    assert.equal(fresh.positionMs, 3000);
    assert.equal(children[0].killed, true);
    assert.equal(children[1].killed, false);
    assert.equal(service.getLatest({ lectureId: 'l1', trackId: 'main' }).positionMs, 3000);
    assert.equal(service.getStats().inflightEntries, 0);
  });
});

test('disk and memory LRU stay bounded and a new service reuses disk frames', async () => {
  await withTempDir('buct-timeline-lru-', async (root) => {
    const input = path.join(root, 'input.mp4');
    fs.writeFileSync(input, Buffer.alloc(16));
    let spawnCount = 0;
    const options = {
      dataDir: root,
      ffmpegPath: 'fake',
      cachePrecisionMs: 0,
      maxDiskEntriesPerTrack: 2,
      maxMemoryEntries: 1,
      spawnImpl: (_command, args) => {
        spawnCount += 1;
        return successfulSpawn(args);
      },
    };
    const service = new TimelineFrameService(options);
    const frames = [];
    for (const positionMs of [0, 1000, 2000]) {
      frames.push(await service.getPreview({ lectureId: 'l1', trackId: 'main', input, positionMs }));
    }
    const directory = path.dirname(frames[0].filePath);
    assert.equal(frameFiles(directory).length, 2);
    assert.equal(fs.existsSync(frames[0].filePath), false);
    assert.equal(fs.existsSync(frames[1].filePath), true);
    assert.equal(fs.existsSync(frames[2].filePath), true);
    assert.equal(service.getStats().memoryEntries, 1);
    assert.equal(spawnCount, 3);

    let unexpectedSpawn = 0;
    const restarted = new TimelineFrameService({
      ...options,
      spawnImpl: () => {
        unexpectedSpawn += 1;
        throw new Error('must use disk cache');
      },
    });
    const cached = await restarted.getPreview({ lectureId: 'l1', trackId: 'main', input, positionMs: 2000 });
    assert.equal(cached.cached, 'disk');
    assert.equal(cached.trackId, 'main');
    assert.equal(cached.partPositionMs, 2000);
    assert.equal(unexpectedSpawn, 0);
  });
});

test('ScreenshotService optional queue preserves PNG output and isolates cancellation', async () => {
  await withTempDir('buct-timeline-capture-', async (root) => {
    const input = path.join(root, 'input.mp4');
    fs.writeFileSync(input, Buffer.alloc(16));
    const queue = new SerialQueue();
    const children = [];
    let firstStarted;
    const started = new Promise((resolve) => { firstStarted = resolve; });
    const service = new ScreenshotService({
      dataDir: root,
      ffmpegPath: 'fake',
      queue,
      spawnImpl: (_command, args) => {
        const child = new EventEmitter();
        const id = children.length + 1;
        child.stderr = new EventEmitter();
        child.killed = false;
        child.kill = () => {
          child.killed = true;
          setImmediate(() => child.emit('close', 1));
        };
        children.push({ child, args });
        if (id === 1) firstStarted();
        else setImmediate(() => {
          fs.writeFileSync(args[args.length - 1], TINY_PNG);
          child.emit('close', 0);
        });
        return child;
      },
    });
    const controller = new AbortController();
    const cancelled = service.capture({ lectureId: 'l1', input, positionMs: 1000, signal: controller.signal });
    const pending = service.capture({
      lectureId: 'l1',
      assetKey: 'asset-2',
      trackId: 'slides',
      view: 'lecture',
      sourceKey: 'stable-source',
      partIndex: 1,
      positionMs: 2000,
      globalPositionMs: 7000,
      input,
    });
    await started;
    controller.abort();
    await assert.rejects(cancelled, /已取消截图/);
    const captured = await pending;
    assert.equal(children.length, 2);
    assert.equal(children[0].child.killed, true);
    assert.equal(children[1].child.killed, false);
    assert.equal(captured.format, 'png');
    assert.equal(captured.trackId, 'slides');
    assert.equal(captured.view, 'lecture');
    assert.equal(captured.positionMs, 2000);
    assert.equal(captured.globalPositionMs, 7000);
    assert.equal(captured.partIndex, 1);
    assert.equal(captured.partPositionMs, 2000);
    assert.equal(captured.metadata.seekAccuracy, 'accurate');
    assert.equal(children[1].args[children[1].args.indexOf('-c:v') + 1], 'png');
    assert.equal(children[1].args.includes('-vf'), false);
    assert.ok(children[1].args.includes('-accurate_seek'));
    assert.deepEqual(fs.readFileSync(captured.filePath), TINY_PNG);
  });
});


test('idle prefetch and hover share one extraction without cancelling each other', async () => {
  await withTempDir('buct-timeline-prefetch-', async (root) => {
    const input = path.join(root, 'input.mp4');
    fs.writeFileSync(input, Buffer.alloc(16));
    let spawnCount = 0;
    const service = new TimelineFrameService({
      dataDir: root,
      ffmpegPath: 'fake',
      spawnImpl: (_command, args) => {
        spawnCount += 1;
        const child = new EventEmitter();
        child.stderr = new EventEmitter();
        child.kill = () => {};
        setTimeout(() => {
          fs.writeFileSync(args[args.length - 1], TINY_JPEG);
          child.emit('close', 0);
        }, 15);
        return child;
      },
    });
    const [background, hover] = await Promise.all([
      service.getPreview({ lectureId: 'l1', trackId: 'main', input, positionMs: 6100, background: true }),
      service.getPreview({ lectureId: 'l1', trackId: 'main', input, positionMs: 6200 }),
    ]);
    assert.equal(spawnCount, 1);
    assert.equal(background.stale, false);
    assert.equal(hover.stale, false);
    assert.ok(background.dataUrl);
    assert.equal(background.dataUrl, hover.dataUrl);
    assert.equal(service.getStats().inflightEntries, 0);
  });
});
