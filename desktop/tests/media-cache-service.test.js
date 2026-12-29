'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { createUpstreamFixture } = require('./helpers/upstream-fixture');
const { LocalMediaServer } = require('../src/media-server');
const { UnifiedMediaCacheService } = require('../src/media-cache-service');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function clone(value) {
  return value == null ? value : structuredClone(value);
}

function createMemoryRepository() {
  const assets = new Map();
  const chunks = new Map();
  return {
    assets,
    chunks,
    async upsertMediaAsset(asset) {
      assets.set(asset.assetKey, clone(asset));
      return clone(asset);
    },
    async getMediaAsset(assetKey) {
      return clone(assets.get(assetKey)) || null;
    },
    async listMediaAssets() {
      return [...assets.values()].map(clone);
    },
    async setMediaAssetState(assetKey, state, patch = {}) {
      const asset = assets.get(assetKey);
      if (!asset) throw new Error('asset not found');
      Object.assign(asset, patch, { state, updatedAt: patch.updatedAt || new Date().toISOString() });
      return clone(asset);
    },
    async markChunkComplete(record) {
      chunks.set(`${record.assetKey}:${record.partIndex}:${record.chunkIndex}`, clone(record));
      return clone(record);
    },
    async listCompletedChunks(assetKey) {
      return [...chunks.values()]
        .filter((row) => row.assetKey === assetKey)
        .map(clone)
        .sort((a, b) => (a.partIndex - b.partIndex) || (a.chunkIndex - b.chunkIndex));
    },
    async removeMediaAsset(assetKey) {
      assets.delete(assetKey);
      for (const key of [...chunks.keys()]) {
        if (key.startsWith(`${assetKey}:`)) chunks.delete(key);
      }
      return true;
    },
  };
}

function planFor(url, size, { title = '测试课程', segments = 1 } = {}) {
  const partSize = size / segments;
  return {
    title,
    duration: 40,
    ordered: Array.from({ length: segments }, (_, index) => ({
      segment: {
        index: index + 1,
        segId: `segment-${index + 1}`,
        duration: 40 / segments,
      },
      track: {
        name: 'Video1',
        src: `Video${index + 1}.mp4`,
        url,
        size: partSize,
        startTime: index * 1000,
        width: 1280,
        height: 720,
      },
    })),
  };
}

async function createHarness({
  fixtureOptions = {},
  urlPath = '/range',
  chunkSize = 64 * 1024,
  lookaheadChunks = 1,
  resolveImpl = null,
} = {}) {
  const upstream = await createUpstreamFixture({ size: 256 * 1024, ...fixtureOptions });
  const root = tempDir('buct-media-');
  const repository = createMemoryRepository();
  let resolveCalls = 0;
  const resolvePlan = async (client, lectureId, mode) => {
    resolveCalls += 1;
    if (resolveImpl) return resolveImpl({ calls: resolveCalls, client, lectureId, mode });
    return planFor(upstream.url(urlPath, { chunk: 16384 }), upstream.fixture.payload.length);
  };
  const engine = new UnifiedMediaCacheService({
    cacheRoot: path.join(root, 'cache'),
    repository,
    createClient: () => ({ baseUrl: upstream.baseUrl, timeout: 5000, webvpn: null }),
    resolvePlan,
    chunkSize,
    lookaheadChunks,
    concurrency: 2,
    maxConcurrency: 4,
  });
  await engine.init();
  const mediaServer = new LocalMediaServer({});
  await mediaServer.start();
  mediaServer.setStreamHandler((req, res, parsed) => engine.handleRequest(req, res, parsed));
  engine.setMediaServer(mediaServer);
  return {
    upstream,
    root,
    repository,
    engine,
    mediaServer,
    getResolveCalls: () => resolveCalls,
    async close() {
      engine.dispose();
      await mediaServer.stop().catch(() => {});
      await upstream.close();
      await fsp.rm(root, { recursive: true, force: true });
    },
  };
}

async function readRange(url, start, end) {
  const response = await fetch(url, {
    headers: end == null ? {} : { Range: `bytes=${start}-${end}` },
  });
  const body = Buffer.from(await response.arrayBuffer());
  return { status: response.status, body, headers: response.headers };
}

test('serves a range from chunks and reuses cached bytes without another origin request', async () => {
  const harness = await createHarness();
  try {
    const manifest = await harness.engine.open({ lectureId: 'lecture-1', mode: 'auto' });
    assert.equal(manifest.parts.length, 1);
    assert.match(manifest.parts[0].url, /^http:\/\/127\.0\.0\.1:\d+\/stream\//);
    const first = await readRange(manifest.parts[0].url, 0, 64 * 1024 - 1);
    assert.equal(first.status, 206, first.body.toString());
    assert.deepEqual(first.body, harness.upstream.fixture.payload.subarray(0, 64 * 1024));
    await harness.engine.idle();
    const bytesAfterFirst = harness.upstream.fixture.bytesSent;
    const requestsAfterFirst = harness.upstream.fixture.requests.length;
    const again = await readRange(manifest.parts[0].url, 0, 64 * 1024 - 1);
    assert.equal(again.status, 206);
    assert.deepEqual(again.body, first.body);
    assert.equal(harness.upstream.fixture.bytesSent, bytesAfterFirst);
    assert.equal(harness.upstream.fixture.requests.length, requestsAfterFirst);
  } finally {
    await harness.close();
  }
});

test('two concurrent full-range readers share one chunk fetch per chunk', async () => {
  const harness = await createHarness({ lookaheadChunks: 1 });
  try {
    const manifest = await harness.engine.open({ lectureId: 'lecture-concurrent', mode: 'auto' });
    const url = manifest.parts[0].url;
    const [a, b] = await Promise.all([
      readRange(url, 0, 256 * 1024 - 1),
      readRange(url, 0, 256 * 1024 - 1),
    ]);
    assert.equal(a.status, 206);
    assert.equal(b.status, 206);
    assert.deepEqual(a.body, harness.upstream.fixture.payload);
    assert.deepEqual(b.body, harness.upstream.fixture.payload);
    await harness.engine.idle();
    assert.equal(harness.upstream.fixture.bytesSent, 256 * 1024);
    assert.equal(harness.upstream.fixture.requests.length, 4);
  } finally {
    await harness.close();
  }
});

test('a server that ignores Range is consumed once as a sequential fill', async () => {
  const harness = await createHarness({ urlPath: '/no-range' });
  try {
    const manifest = await harness.engine.open({ lectureId: 'lecture-no-range', mode: 'auto' });
    const url = manifest.parts[0].url;
    const secondChunk = await readRange(url, 64 * 1024, 128 * 1024 - 1);
    assert.equal(secondChunk.status, 206);
    assert.deepEqual(secondChunk.body, harness.upstream.fixture.payload.subarray(64 * 1024, 128 * 1024));
    await harness.engine.idle();
    assert.equal(harness.upstream.fixture.requests.length, 1);
    assert.equal(harness.upstream.fixture.bytesSent, 256 * 1024);
    const thirdChunk = await readRange(url, 128 * 1024, 192 * 1024 - 1);
    assert.deepEqual(thirdChunk.body, harness.upstream.fixture.payload.subarray(128 * 1024, 192 * 1024));
    assert.equal(harness.upstream.fixture.requests.length, 1);
  } finally {
    await harness.close();
  }
});

test('a 403 signed-url failure refreshes once and resumes the chunk', async () => {
  const upstream = await createUpstreamFixture({ size: 128 * 1024, expired: true });
  const root = tempDir('buct-media-expire-');
  let resolveCalls = 0;
  let engine = null;
  let server = null;
  try {
    engine = new UnifiedMediaCacheService({
      cacheRoot: path.join(root, 'cache'),
      repository: createMemoryRepository(),
      createClient: () => ({ baseUrl: upstream.baseUrl, timeout: 5000, webvpn: null }),
      resolvePlan: async () => {
        resolveCalls += 1;
        upstream.fixture.expired = resolveCalls === 1;
        return planFor(upstream.url('/expire'), 128 * 1024);
      },
      chunkSize: 64 * 1024,
      lookaheadChunks: 1,
    });
    await engine.init();
    server = new LocalMediaServer({});
    await server.start();
    server.setStreamHandler((req, res, parsed) => engine.handleRequest(req, res, parsed));
    engine.setMediaServer(server);
    const manifest = await engine.open({ lectureId: 'lecture-expire', mode: 'auto' });
    const result = await readRange(manifest.parts[0].url, 0, 64 * 1024 - 1);
    assert.equal(result.status, 206);
    assert.deepEqual(result.body, upstream.fixture.payload.subarray(0, 64 * 1024));
    assert.equal(resolveCalls, 2);
    const expiredRequests = upstream.fixture.requests.filter((entry) => entry.path === '/expire');
    assert.ok(expiredRequests.some((entry) => entry.status === 403));
    assert.ok(expiredRequests.some((entry) => entry.status === 206));
  } finally {
    engine?.dispose();
    await server?.stop().catch(() => {});
    await upstream.close();
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('a dropped response retries from the same chunk instead of restarting at byte zero', async () => {
  const harness = await createHarness({ urlPath: '/drop?after=30000' });
  try {
    const manifest = await harness.engine.open({ lectureId: 'lecture-drop', mode: 'auto' });
    const result = await readRange(manifest.parts[0].url, 0, 64 * 1024 - 1);
    assert.equal(result.status, 206);
    assert.deepEqual(result.body, harness.upstream.fixture.payload.subarray(0, 64 * 1024));
    assert.equal(harness.upstream.fixture.abortedResponses, 1);
    const originRequests = harness.upstream.fixture.requests.filter((entry) => entry.method === 'GET');
    const chunkZeroRequests = originRequests.filter((entry) => entry.range === 'bytes=0-65535');
    assert.ok(chunkZeroRequests.length >= 2, `the dropped chunk is retried with the same Range: ${JSON.stringify(originRequests)}`);
    assert.ok(originRequests.every((entry) => !entry.range || entry.range.startsWith('bytes=')));
  } finally {
    await harness.close();
  }
});

test('completed chunks survive restart while missing chunks refresh their URLs on demand', async () => {
  const upstream = await createUpstreamFixture({ size: 256 * 1024 });
  const root = tempDir('buct-media-resume-');
  const repository = createMemoryRepository();
  let resolveCalls = 0;
  const makeEngine = async (sharedServer = null) => {
    const engine = new UnifiedMediaCacheService({
      cacheRoot: path.join(root, 'cache'),
      repository,
      createClient: () => ({ baseUrl: upstream.baseUrl, timeout: 5000, webvpn: null }),
      resolvePlan: async () => {
        resolveCalls += 1;
        return planFor(upstream.url('/range?chunk=16384'), 256 * 1024);
      },
      chunkSize: 64 * 1024,
      lookaheadChunks: 1,
    });
    await engine.init();
    const server = sharedServer || new LocalMediaServer({});
    if (!sharedServer) await server.start();
    server.setStreamHandler((req, res, parsed) => engine.handleRequest(req, res, parsed));
    engine.setMediaServer(server);
    return { engine, server };
  };
  try {
    const first = await makeEngine();
    const manifest = await first.engine.open({ lectureId: 'lecture-resume', mode: 'auto' });
    const firstChunk = await readRange(manifest.parts[0].url, 0, 64 * 1024 - 1);
    assert.equal(firstChunk.status, 206);
    await first.engine.idle();
    const resolveAfterOpen = resolveCalls;
    const assetKey = manifest.assetKey;
    first.engine.dispose();
    await first.server.stop();

    const second = await makeEngine();
    const resumed = await second.engine.openAsset(assetKey);
    const cached = await readRange(resumed.parts[0].url, 0, 64 * 1024 - 1);
    assert.equal(cached.status, 206);
    assert.equal(resolveCalls, resolveAfterOpen, 'a fully cached range must not need authentication or URL resolution');
    const missing = await readRange(resumed.parts[0].url, 192 * 1024, 256 * 1024 - 1);
    assert.equal(missing.status, 206);
    assert.deepEqual(missing.body, upstream.fixture.payload.subarray(192 * 1024, 256 * 1024));
    assert.equal(resolveCalls, resolveAfterOpen + 1);
    second.engine.dispose();
    await second.server.stop();
  } finally {
    await upstream.close();
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('fill computes a content digest and export writes the exact original bytes', async () => {
  const harness = await createHarness();
  try {
    const manifest = await harness.engine.open({ lectureId: 'lecture-export', mode: 'auto' });
    const filled = await harness.engine.fill(manifest.assetKey);
    assert.equal(filled.totalBytes, 256 * 1024);
    assert.match(filled.contentDigest, /^[a-f0-9]{64}$/);
    const output = path.join(harness.root, 'exported', 'lecture.mp4');
    const exported = await harness.engine.exportAsset(manifest.assetKey, output);
    assert.equal(exported.bytes, 256 * 1024);
    assert.deepEqual(fs.readFileSync(output), harness.upstream.fixture.payload);
    const stored = await harness.repository.getMediaAsset(manifest.assetKey);
    assert.equal(stored.state, 'complete');
    assert.equal(stored.exportedPath, output);
    assert.equal(stored.contentDigest, filled.contentDigest);
  } finally {
    await harness.close();
  }
});

test('exportPart writes one part and emits chunk progress events for the download manager', async () => {
  const harness = await createHarness();
  try {
    const chunks = [];
    harness.engine.on('chunk', (record) => chunks.push(record));
    const manifest = await harness.engine.open({ lectureId: 'lecture-part-export', mode: 'auto' });
    await harness.engine.fill(manifest.assetKey);
    const output = path.join(harness.root, 'parts', 'part-0.mp4');
    const exported = await harness.engine.exportPart(manifest.assetKey, 0, output);
    assert.equal(exported.bytes, 256 * 1024);
    assert.deepEqual(fs.readFileSync(output), harness.upstream.fixture.payload);
    assert.equal(chunks.length, 4);
  } finally {
    await harness.close();
  }
});

test('transport failures trigger one route switch, a fresh resolve and a successful retry', async () => {
  const alternate = await createUpstreamFixture({ size: 128 * 1024 });
  const root = tempDir('buct-media-route-');
  let engine = null;
  let server = null;
  let switched = false;
  let callbacks = 0;
  try {
    engine = new UnifiedMediaCacheService({
      cacheRoot: path.join(root, 'cache'),
      repository: createMemoryRepository(),
      createClient: () => ({
        baseUrl: switched ? alternate.baseUrl : 'http://127.0.0.1:1',
        timeout: 1000,
        webvpn: null,
      }),
      resolvePlan: async () => planFor(switched ? alternate.url('/range') : 'http://127.0.0.1:1/range', 128 * 1024),
      chunkSize: 64 * 1024,
      concurrency: 1,
      onTransportFailure: async () => {
        callbacks += 1;
        switched = true;
        return true;
      },
    });
    await engine.init();
    server = new LocalMediaServer({});
    await server.start();
    server.setStreamHandler((req, res, parsed) => engine.handleRequest(req, res, parsed));
    engine.setMediaServer(server);
    const manifest = await engine.open({ lectureId: 'lecture-route-switch', mode: 'auto' });
    const response = await fetch(manifest.parts[0].url, { headers: { Range: 'bytes=0-65535' } });
    assert.equal(response.status, 206);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), alternate.fixture.payload.subarray(0, 65536));
    assert.equal(callbacks, 1);
    assert.equal(switched, true);
  } finally {
    engine?.dispose();
    await server?.stop().catch(() => {});
    await alternate.close();
    await fsp.rm(root, { recursive: true, force: true });
  }
});
