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

function planFor(url, size) {
  return {
    title: '仓库集成测试',
    duration: 20,
    ordered: [{
      segment: { index: 1, segId: 'seg-1', duration: 20 },
      track: { name: 'Video1', src: 'Video1.mp4', url, size, startTime: 0, width: 640, height: 360 },
    }],
  };
}

test('unified engine persists its asset and chunk manifest through the SQLite repository', async () => {
  const upstream = await createUpstreamFixture({ size: 128 * 1024 });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-engine-repo-'));
  let repo = null;
  let engine = null;
  let server = null;
  try {
    repo = await createContentRepository({ dataDir: root });
    engine = new UnifiedMediaCacheService({
      cacheRoot: path.join(root, 'cache'),
      repository: repo,
      createClient: () => ({ baseUrl: upstream.baseUrl, timeout: 5000, webvpn: null }),
      resolvePlan: async () => planFor(upstream.url('/range'), 128 * 1024),
      chunkSize: 64 * 1024,
      lookaheadChunks: 1,
    });
    await engine.init();
    server = new LocalMediaServer({});
    await server.start();
    server.setStreamHandler((req, res, parsed) => engine.handleRequest(req, res, parsed));
    engine.setMediaServer(server);
    const opened = await engine.open({ lectureId: 'lecture-1', mode: 'auto' });
    assert.equal((await repo.listMediaAssets()).length, 1);
    const response = await fetch(opened.parts[0].url, { headers: { Range: 'bytes=0-131071' } });
    assert.equal(response.status, 206);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), upstream.fixture.payload);
    const filled = await engine.fill(opened.assetKey);
    assert.match(filled.contentDigest, /^[a-f0-9]{64}$/);
    assert.equal((await repo.listCompletedChunks(opened.assetKey)).length, 2);
    const stored = await repo.getMediaAsset(opened.assetKey);
    assert.equal(stored.state, 'complete');
    assert.equal(stored.contentDigest, filled.contentDigest);
    const output = path.join(root, 'export.mp4');
    await engine.exportAsset(opened.assetKey, output);
    assert.deepEqual(fs.readFileSync(output), upstream.fixture.payload);
    engine.dispose();
    await server.stop();
    await repo.close();
    repo = null;

    const reopenedRepo = await createContentRepository({ dataDir: root });
    const asset = await reopenedRepo.getMediaAsset(opened.assetKey);
    assert.equal(asset.state, 'complete');
    assert.equal(asset.exportedPath, output);
    assert.equal((await reopenedRepo.listCompletedChunks(opened.assetKey)).length, 2);
    await reopenedRepo.close();
  } finally {
    engine?.dispose();
    await server?.stop().catch(() => {});
    await repo?.close().catch(() => {});
    await upstream.close();
    await fsp.rm(root, { recursive: true, force: true });
  }
});
