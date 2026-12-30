'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createUpstreamFixture } = require('./helpers/upstream-fixture');
const { LocalMediaServer } = require('../src/media-server');
const { UnifiedMediaCacheService } = require('../src/media-cache-service');
const { MediaLibrary } = require('../src/media-library');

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
    async updateMediaAssetRetention(assetKey, retention, patch = {}) {
      const asset = assets.get(assetKey);
      if (!asset) throw new Error('asset not found');
      Object.assign(asset, patch, {
        retention,
        pinned: patch.pinned !== undefined ? Boolean(patch.pinned) : retention === 'pinned',
        updatedAt: patch.updatedAt || new Date().toISOString(),
      });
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
      segment: { index: index + 1, segId: `seg-${index + 1}`, duration: 40 / segments },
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

async function createHarness(options = {}) {
  const upstream = await createUpstreamFixture({ size: 256 * 1024, ...(options.fixtureOptions || {}) });
  const root = tempDir('buct-nocache-');
  const repository = createMemoryRepository();
  let resolveCalls = 0;
  const engine = new UnifiedMediaCacheService({
    cacheRoot: path.join(root, 'cache'),
    repository,
    createClient: () => ({ baseUrl: upstream.baseUrl, timeout: 5000, webvpn: null }),
    resolvePlan: async (client, lectureId, mode) => {
      resolveCalls += 1;
      if (options.resolveImpl) return options.resolveImpl({ calls: resolveCalls, client, lectureId, mode, upstream });
      return planFor(upstream.url(options.urlPath || '/range', { chunk: 16384 }), upstream.fixture.payload.length);
    },
    chunkSize: options.chunkSize || 64 * 1024,
    maxSessions: options.maxSessions || 16,
    sessionTtlMs: options.sessionTtlMs || 60 * 1000,
    onTransportFailure: options.onTransportFailure || null,
  });
  await engine.init();
  const server = new LocalMediaServer({});
  await server.start();
  server.setStreamHandler((req, res, parsed) => engine.handleRequest(req, res, parsed));
  engine.setMediaServer(server);
  return {
    upstream,
    root,
    repository,
    engine,
    server,
    getResolveCalls: () => resolveCalls,
    async cleanup() {
      engine.dispose();
      await server.stop();
      await upstream.close();
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

test('handleDirectStream proxies Range bytes and 200-only fallback without writing chunks', async () => {
  const harness = await createHarness();
  try {
    const manifest = await harness.engine.open({ lectureId: 'direct-1', mode: 'auto' });
    const directUrl = harness.server.directStreamUrl(manifest.streamId, 0);
    assert.equal(manifest.parts[0].directUrl, directUrl);

    const res = await fetch(directUrl, { headers: { Range: 'bytes=100-4095' } });
    assert.equal(res.status, 206);
    assert.equal(res.headers.get('content-range'), `bytes 100-4095/${harness.upstream.fixture.payload.length}`);
    const body = Buffer.from(await res.arrayBuffer());
    assert.deepEqual(body, harness.upstream.fixture.payload.subarray(100, 4096));

    // Zero chunks written to repository or disk
    assert.equal(harness.repository.chunks.size, 0);
    const summary = await harness.engine.getStorageSummary();
    assert.equal(summary.totalBytes, 0);
    assert.equal(summary.chunkCount, 0);
    assert.equal(summary.assetCount, 1);

    // MediaLibrary.cacheStats incorporates real v2 engineSummary
    const lib = new MediaLibrary({
      dataDir: path.join(harness.root, 'data'),
      cacheDir: path.join(harness.root, 'legacy-cache'),
    });
    const combined = lib.cacheStats([], { engineSummary: { ...summary, totalBytes: 1234, chunkCount: 2, pinnedCount: 1 } });
    assert.equal(combined.bytes, 1234);
    assert.equal(combined.engineBytes, 1234);
    assert.equal(combined.engineAssets, 1);
    assert.equal(combined.pinnedCount, 1);
    assert.equal(combined.chunkCount, 2);
  } finally {
    await harness.cleanup();
  }
});

test('handleDirectStream works against 200-only origins without caching chunks', async () => {
  const harness = await createHarness({ urlPath: '/no-range' });
  try {
    const manifest = await harness.engine.open({ lectureId: 'direct-norange', mode: 'auto' });
    const res = await fetch(manifest.parts[0].directUrl, { headers: { Range: 'bytes=500-1499' } });
    assert.equal(res.status, 206);
    const body = Buffer.from(await res.arrayBuffer());
    assert.deepEqual(body, harness.upstream.fixture.payload.subarray(500, 1500));
    assert.equal(harness.repository.chunks.size, 0);
  } finally {
    await harness.cleanup();
  }
});

test('handleDirectStream refreshes expired signed URLs automatically on 403', async () => {
  const harness = await createHarness({
    fixtureOptions: { expired: true },
    resolveImpl: ({ calls, upstream }) => {
      if (calls >= 2) upstream.fixture.expired = false;
      const target = calls === 1 ? upstream.url('/expire') : upstream.url('/range', { chunk: 16384 });
      return planFor(target, upstream.fixture.payload.length);
    },
  });
  try {
    const manifest = await harness.engine.open({ lectureId: 'direct-refresh', mode: 'auto' });
    const res = await fetch(manifest.parts[0].directUrl, { headers: { Range: 'bytes=0-1023' } });
    assert.equal(res.status, 206);
    const body = Buffer.from(await res.arrayBuffer());
    assert.deepEqual(body, harness.upstream.fixture.payload.subarray(0, 1024));
    assert.ok(harness.getResolveCalls() >= 2);
    assert.equal(harness.repository.chunks.size, 0);
  } finally {
    await harness.cleanup();
  }
});

test('pinSession / unpinSession / renewSession protect sessions from LRU eviction and expiry', async () => {
  const harness = await createHarness({ maxSessions: 2, sessionTtlMs: 60 * 1000 });
  try {
    const m1 = await harness.engine.open({ lectureId: 'pin-1', mode: 'auto' });
    assert.equal(harness.engine.pinSession(m1.streamId), true);

    // Force m1 expiry timestamp into the past; pinned session must survive cleanup
    harness.engine.tokens.get(m1.streamId).expiresAt = Date.now() - 1000;
    harness.engine._cleanupTokens();
    assert.ok(harness.engine.tokens.has(m1.streamId));

    // Opening more sessions than maxSessions must evict unpinned sessions, never m1
    const m2 = await harness.engine.open({ lectureId: 'pin-2', mode: 'auto' });
    const m3 = await harness.engine.open({ lectureId: 'pin-3', mode: 'auto' });
    assert.ok(harness.engine.tokens.has(m1.streamId));
    assert.equal(harness.engine.tokens.has(m2.streamId), false);
    assert.ok(harness.engine.tokens.has(m3.streamId));

    const renewed = harness.engine.renewSession(m3.streamId, 120 * 1000);
    assert.ok(renewed && renewed.expiresAt > Date.now() + 100 * 1000);

    // Unpin allows expiry cleanup to delete m1
    assert.equal(harness.engine.unpinSession(m1.streamId), true);
    harness.engine.tokens.get(m1.streamId).expiresAt = Date.now() - 1000;
    harness.engine._cleanupTokens();
    assert.equal(harness.engine.tokens.has(m1.streamId), false);
  } finally {
    await harness.cleanup();
  }
});

test('retention helpers, evict active multi-part sequential check, and pauseConsumer ref-count', async () => {
  const harness = await createHarness();
  try {
    const m1 = await harness.engine.open({ lectureId: 'ret-1', mode: 'auto' });
    await harness.engine.fill(m1.assetKey);

    await harness.engine.setRetention(m1.assetKey, 'pinned');
    let summary = await harness.engine.getStorageSummary();
    assert.equal(summary.pinnedCount, 1);
    assert.equal(summary.ephemeralCount, 0);
    assert.ok(summary.totalBytes > 0);
    assert.ok(summary.chunkCount > 0);

    // Pinned assets are skipped by evict
    const evictedPinned = await harness.engine.evict({ maxBytes: 0 });
    assert.equal(evictedPinned.removed.length, 0);

    // Active sequential fill on part index 1 (not :0!) must protect asset from eviction
    await harness.engine.setRetention(m1.assetKey, 'ephemeral');
    harness.engine.sequential.set(`${m1.assetKey}:1`, { controller: new AbortController(), promise: Promise.resolve() });
    const evictedActive = await harness.engine.evict({ maxBytes: 0 });
    assert.equal(evictedActive.removed.length, 0);
    harness.engine.sequential.delete(`${m1.assetKey}:1`);

    // markExported with releaseChunks removes chunk files while keeping DB record
    const exportedFile = path.join(harness.root, 'exported.mp4');
    const updated = await harness.engine.markExported(m1.assetKey, exportedFile, { releaseChunks: true });
    assert.equal(updated.retention, 'exported');
    assert.equal(updated.exportedPath, path.resolve(exportedFile));
    summary = await harness.engine.getStorageSummary();
    assert.equal(summary.exportedCount, 1);
    assert.equal(summary.totalBytes, 0);

    // Ref-counted consumer pause
    const p1 = harness.engine.pauseConsumer(m1.assetKey, 'c1');
    assert.equal(p1.paused, true);
    assert.equal(p1.consumerCount, 1);
    const p2 = harness.engine.pauseConsumer(m1.assetKey, 'c2');
    assert.equal(p2.consumerCount, 2);
    const r1 = harness.engine.resumeConsumer(m1.assetKey, 'c1');
    assert.equal(r1.paused, true);
    assert.equal(r1.consumerCount, 1);
    const r2 = harness.engine.resumeConsumer(m1.assetKey, 'c2');
    assert.equal(r2.paused, false);
    assert.equal(r2.consumerCount, 0);
  } finally {
    await harness.cleanup();
  }
});

test('media-server returns 404 for /stream-direct when no handler or engine method exists', async () => {
  const server = new LocalMediaServer({});
  await server.start();
  try {
    const token = 'a'.repeat(48);
    const res = await fetch(server.directStreamUrl(token, 0));
    assert.equal(res.status, 404);
  } finally {
    await server.stop();
  }
});
