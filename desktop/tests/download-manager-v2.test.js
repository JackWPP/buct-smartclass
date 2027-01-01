'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { createUpstreamFixture } = require('./helpers/upstream-fixture');
const { createContentRepository } = require('../src/content-repository');
const { LocalMediaServer } = require('../src/media-server');
const { UnifiedMediaCacheService } = require('../src/media-cache-service');
const Module = require('node:module');
const { DownloadManager, resolveBinary } = require('../src/download-manager');

function planFor(url, size) {
  return {
    title: '下载集成测试',
    duration: 30,
    ordered: [{
      segment: { index: 1, segId: 'seg-1', duration: 30 },
      track: { name: 'Video1', src: 'Video1.mp4', url, size, startTime: 0, width: 640, height: 360 },
    }],
  };
}

async function waitFor(predicate, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('等待条件超时');
}

test('new download tasks share the unified chunk engine and can play while downloading', async () => {
  const upstream = await createUpstreamFixture({ size: 256 * 1024, delay: 12, chunkSize: 16 * 1024 });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-download-v2-'));
  let repo = null;
  let engine = null;
  let server = null;
  let manager = null;
  try {
    repo = await createContentRepository({ dataDir: path.join(root, 'data') });
    engine = new UnifiedMediaCacheService({
      cacheRoot: path.join(root, 'cache'),
      repository: repo,
      createClient: () => ({ baseUrl: upstream.baseUrl, timeout: 5000, webvpn: null }),
      resolvePlan: async () => planFor(upstream.url('/range'), 256 * 1024),
      chunkSize: 64 * 1024,
      lookaheadChunks: 1,
    });
    await engine.init();
    server = new LocalMediaServer({});
    await server.start();
    server.setStreamHandler((req, res, parsed) => engine.handleRequest(req, res, parsed));
    engine.setMediaServer(server);
    manager = new DownloadManager({
      storePath: path.join(root, 'data', 'downloads.json'),
      getCookieHeader: () => '',
      getEngine: async () => engine,
    });
    const id = manager.enqueue({
      newId: 'lecture-download-v2',
      title: '下载集成测试',
      mode: 'auto',
      outDir: path.join(root, 'downloads'),
    });
    const live = await waitFor(() => {
      const task = manager.list().find((item) => item.id === id);
      return task && task.assetKey ? task : null;
    });
    const manifest = await engine.openAsset(live.assetKey);
    const response = await fetch(manifest.parts[0].url, { headers: { Range: 'bytes=0-65535' } });
    assert.equal(response.status, 206);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), upstream.fixture.payload.subarray(0, 65536));

    const finished = await waitFor(() => {
      const task = manager.list().find((item) => item.id === id);
      return task && ['completed', 'failed'].includes(task.state) ? task : null;
    });
    assert.equal(finished.state, 'completed', finished.error || '');
    assert.ok(finished.primary && fs.existsSync(finished.primary));
    assert.deepEqual(fs.readFileSync(finished.primary), upstream.fixture.payload);
    assert.equal(finished.assetKey, live.assetKey);
    // Playback plus download must only fetch the 256 KiB media once.
    assert.equal(upstream.fixture.bytesSent, 256 * 1024);
  } finally {
    manager?.pause(manager.activeTask()?.id || '');
    engine?.dispose();
    await server?.stop().catch(() => {});
    await repo?.close().catch(() => {});
    await upstream.close();
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('all-tracks downloads export each engine part without a merge step', async () => {
  const upstream = await createUpstreamFixture({ size: 128 * 1024 });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-download-all-'));
  let repo = null;
  let engine = null;
  let manager = null;
  try {
    repo = await createContentRepository({ dataDir: path.join(root, 'data') });
    engine = new UnifiedMediaCacheService({
      cacheRoot: path.join(root, 'cache'),
      repository: repo,
      createClient: () => ({ baseUrl: upstream.baseUrl, timeout: 5000, webvpn: null }),
      resolvePlan: async () => ({
        title: '多段全部机位',
        duration: 30,
        ordered: [1, 2].map((index) => ({
          segment: { index, segId: `seg-${index}`, duration: 15 },
          track: {
            name: `Video${index}`,
            src: `Video${index}.mp4`,
            url: upstream.url('/range'),
            size: 128 * 1024,
            startTime: 0,
            width: 640,
            height: 360,
          },
        })),
      }),
      chunkSize: 64 * 1024,
      lookaheadChunks: 1,
    });
    await engine.init();
    manager = new DownloadManager({
      storePath: path.join(root, 'data', 'downloads.json'),
      getCookieHeader: () => '',
      getEngine: async () => engine,
    });
    const id = manager.enqueue({
      newId: 'lecture-download-all',
      title: '多段全部机位',
      mode: 'all',
      outDir: path.join(root, 'downloads'),
    });
    const finished = await waitFor(() => {
      const task = manager.list().find((item) => item.id === id);
      return task && ['completed', 'failed'].includes(task.state) ? task : null;
    });
    assert.equal(finished.state, 'completed', finished.error || '');
    assert.equal(finished.files.length, 2);
    for (const file of finished.files) {
      assert.ok(fs.existsSync(file));
      assert.deepEqual(fs.readFileSync(file), upstream.fixture.payload);
    }
    assert.equal(upstream.fixture.bytesSent, 256 * 1024);
  } finally {
    engine?.dispose();
    await repo?.close().catch(() => {});
    await upstream.close();
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('resolveBinary respects env override and macOS priority without loading static packages', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-resolve-bin-'));
  const origEnvFfmpeg = process.env.BUCT_FFMPEG_PATH;
  const origEnvFfprobe = process.env.BUCT_FFPROBE_PATH;
  const origPlatformDesc = Object.getOwnPropertyDescriptor(process, 'platform');
  const origResourcesDesc = Object.getOwnPropertyDescriptor(process, 'resourcesPath');
  const origExistsSync = fs.existsSync;
  const origLoad = Module._load;

  const envFfmpeg = path.join(root, 'env-ffmpeg');
  const envFfprobe = path.join(root, 'env-ffprobe');
  const missingEnv = path.join(root, 'does-not-exist');
  fs.writeFileSync(envFfmpeg, '');
  fs.writeFileSync(envFfprobe, '');

  const resourcesDir = path.join(root, 'resources');
  const resFfmpeg = path.join(resourcesDir, 'media-tools', 'ffmpeg');
  const resFfprobe = path.join(resourcesDir, 'media-tools', 'ffprobe');
  const devFfmpeg = path.join(__dirname, '..', 'build', 'macos-arm64', 'ffmpeg');
  const devFfprobe = path.join(__dirname, '..', 'build', 'macos-arm64', 'ffprobe');
  const brewFfmpeg = '/opt/homebrew/bin/ffmpeg';
  const brewFfprobe = '/opt/homebrew/bin/ffprobe';
  const localFfmpeg = '/usr/local/bin/ffmpeg';
  const localFfprobe = '/usr/local/bin/ffprobe';

  let staticLoads = 0;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'ffmpeg-static' || request === 'ffprobe-static') {
      staticLoads += 1;
      return request === 'ffmpeg-static' ? '/fake/ffmpeg-static' : { path: '/fake/ffprobe-static' };
    }
    return origLoad.call(this, request, parent, isMain);
  };

  let existing = new Set();
  fs.existsSync = (target) => existing.has(target);

  try {
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
    Object.defineProperty(process, 'resourcesPath', { value: resourcesDir, configurable: true });

    // 1. Env overrides win when present.
    process.env.BUCT_FFMPEG_PATH = envFfmpeg;
    process.env.BUCT_FFPROBE_PATH = envFfprobe;
    existing = new Set([envFfmpeg, envFfprobe, resFfmpeg, devFfmpeg, brewFfmpeg, localFfmpeg]);
    assert.equal(resolveBinary('ffmpeg'), envFfmpeg);
    assert.equal(resolveBinary('ffprobe'), envFfprobe);

    // 2. Missing env override falls through to resourcesPath -> dev cache -> homebrew -> /usr/local -> bare kind.
    process.env.BUCT_FFMPEG_PATH = missingEnv;
    process.env.BUCT_FFPROBE_PATH = missingEnv;

    existing = new Set([resFfmpeg, resFfprobe, devFfmpeg, devFfprobe, brewFfmpeg, brewFfprobe, localFfmpeg, localFfprobe]);
    assert.equal(resolveBinary('ffmpeg'), resFfmpeg);
    assert.equal(resolveBinary('ffprobe'), resFfprobe);

    existing = new Set([devFfmpeg, devFfprobe, brewFfmpeg, brewFfprobe, localFfmpeg, localFfprobe]);
    assert.equal(resolveBinary('ffmpeg'), devFfmpeg);
    assert.equal(resolveBinary('ffprobe'), devFfprobe);

    existing = new Set([brewFfmpeg, brewFfprobe, localFfmpeg, localFfprobe]);
    assert.equal(resolveBinary('ffmpeg'), brewFfmpeg);
    assert.equal(resolveBinary('ffprobe'), brewFfprobe);

    existing = new Set([localFfmpeg, localFfprobe]);
    assert.equal(resolveBinary('ffmpeg'), localFfmpeg);
    assert.equal(resolveBinary('ffprobe'), localFfprobe);

    existing = new Set();
    assert.equal(resolveBinary('ffmpeg'), 'ffmpeg');
    assert.equal(resolveBinary('ffprobe'), 'ffprobe');
    assert.equal(staticLoads, 0, 'darwin must never require ffmpeg-static or ffprobe-static');

    // 3. Non-darwin uses static packages only when the unpacked file exists.
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    delete process.env.BUCT_FFMPEG_PATH;
    delete process.env.BUCT_FFPROBE_PATH;

    existing = new Set();
    assert.equal(resolveBinary('ffmpeg'), 'ffmpeg');
    assert.equal(resolveBinary('ffprobe'), 'ffprobe');
    assert.ok(staticLoads >= 2);

    existing = new Set(['/fake/ffmpeg-static', '/fake/ffprobe-static']);
    assert.equal(resolveBinary('ffmpeg'), '/fake/ffmpeg-static');
    assert.equal(resolveBinary('ffprobe'), '/fake/ffprobe-static');
  } finally {
    fs.existsSync = origExistsSync;
    Module._load = origLoad;
    if (origPlatformDesc) Object.defineProperty(process, 'platform', origPlatformDesc);
    if (origResourcesDesc) Object.defineProperty(process, 'resourcesPath', origResourcesDesc);
    if (origEnvFfmpeg === undefined) delete process.env.BUCT_FFMPEG_PATH;
    else process.env.BUCT_FFMPEG_PATH = origEnvFfmpeg;
    if (origEnvFfprobe === undefined) delete process.env.BUCT_FFPROBE_PATH;
    else process.env.BUCT_FFPROBE_PATH = origEnvFfprobe;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
