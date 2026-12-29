'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createUpstreamFixture } = require('./helpers/upstream-fixture');
const { createContentRepository } = require('../src/content-repository');
const { UnifiedMediaCacheService } = require('../src/media-cache-service');
const { LocalMediaServer } = require('../src/media-server');
const { createOnlineStudyInput } = require('../src/online-study-input');
const { SummaryService } = require('../src/summarize');
const { resolveBinary } = require('../src/download-manager');

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
}

function close(server) {
  server.closeAllConnections?.();
  return new Promise((resolve) => server.close(resolve));
}

function makeVideo(filePath, color) {
  const result = spawnSync(resolveBinary('ffmpeg'), [
    '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi',
    '-i', `color=c=${color}:s=160x90:d=2`, '-c:v', 'libx264', '-preset', 'ultrafast',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', filePath,
  ], { encoding: 'utf8', timeout: 15000, windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
}

test('online multi-part study works without a completed asset and persists results', async () => {
  const artifacts = path.join(__dirname, '..', '..', 'artifacts');
  fs.mkdirSync(artifacts, { recursive: true });
  const root = fs.mkdtempSync(path.join(artifacts, 'test-online-study-'));
  const origins = [];
  let repository;
  let engine;
  let mediaServer;
  let modelServer;
  try {
    for (const [index, color] of ['red', 'blue'].entries()) {
      const input = path.join(root, `part-${index}.mp4`);
      makeVideo(input, color);
      origins.push(await createUpstreamFixture({ payload: fs.readFileSync(input) }));
    }
    const dataDir = path.join(root, 'data');
    repository = await createContentRepository({ dataDir });
    mediaServer = new LocalMediaServer({ getSource: () => null });
    await mediaServer.start();
    const resolved = {
      title: '在线双视角测试', duration: 4,
      ordered: origins.map((origin, index) => ({
        segment: { index: index + 1, segId: `s-${index}`, duration: 2 },
        track: { name: 'VGA', src: `slide-${index}`, url: origin.url('/range'), size: origin.fixture.payload.length },
      })),
    };
    engine = new UnifiedMediaCacheService({
      cacheRoot: path.join(root, 'cache'), repository,
      createClient: () => ({ baseUrl: 'http://127.0.0.1', syncClock: async () => {} }),
      resolvePlan: async (_client, _id, mode) => ({
        ...resolved,
        ordered: resolved.ordered.map((entry) => ({ ...entry, track: { ...entry.track, name: mode === 'VGA' ? 'VGA' : 'Video1' } })),
      }),
      concurrency: 1, maxConcurrency: 1, lookaheadChunks: 1,
    });
    await engine.init();
    engine.setMediaServer(mediaServer);
    mediaServer.setStreamHandler((req, res, parsed) => engine.handleRequest(req, res, parsed));
    const views = await engine.openViews({ lectureId: 'online-e2e' });
    const selected = await engine.getAnalysisTrack(views.viewSessionId, 'VGA');
    assert.equal(selected.asset.state, 'ready');
    assert.equal(selected.asset.exportedPath, null);
    const manifest = await engine.openAsset(selected.asset.assetKey);
    const source = createOnlineStudyInput({
      manifest, asset: selected.asset,
      course: { Title: '在线多段课程', CourseName: '播放器验收', Teachers: '测试' },
      workRoot: path.join(dataDir, 'summary-media'),
    });
    assert.equal(source.multiPart, true);
    modelServer = http.createServer((req, res) => {
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
        res.writeHead(404).end();
        return;
      }
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: JSON.stringify({
          overview: '本课程包含前后两段不同画面。',
          keyPointItems: [{ text: '第二段画面', evidence: ['F003'] }],
          sections: [{ title: '连续画面', summary: '课程画面连续进入第二段。', start: '0:00', end: '0:03', evidence: ['F001', 'F003'] }],
          terms: [], questionItems: [{ question: '课程是否有第二段？', answer: '有。', evidence: ['F003'] }],
        }) } }] }));
      });
    });
    await listen(modelServer);
    const summary = new SummaryService({
      dataDir, repository, ffmpegPath: resolveBinary('ffmpeg'), ffprobePath: resolveBinary('ffprobe'),
      getApiKey: () => '',
    });
    summary.saveSettings({
      textProvider: 'openai-compatible', textBaseUrl: `http://127.0.0.1:${modelServer.address().port}/v1`, textModel: 'test-model',
      visionEnabled: false, asrProvider: 'none', sceneDetect: false,
    });
    const result = await summary.generate({ newId: 'online-e2e', ...source, force: true });
    assert.equal(result.meta.mediaInput, 'online');
    assert.equal(result.meta.trackId, 'VGA');
    assert.ok(result.evidence.some((frame) => frame.kind === 'frame' && frame.time >= 2));
    assert.equal(result.sections[0].verified, true);
    const asset = await repository.getMediaAsset(selected.asset.assetKey);
    assert.equal(asset.state, 'ready');
    assert.equal(asset.exportedPath, null);
    assert.equal(fs.existsSync(path.join(dataDir, 'summary-media', asset.assetKey, 'lecture.mp4')), false);
    const persisted = await repository.getAiState('summary:online-e2e');
    assert.equal(persisted.data.overview, result.overview);
    assert.ok(fs.existsSync(path.join(dataDir, 'summaries.json')));
    assert.ok(fs.existsSync(path.join(dataDir, 'summary-work')));
    assert.ok(origins.every((origin) => origin.fixture.requests.some((request) => request.range)));
  } finally {
    engine?.dispose();
    await mediaServer?.stop();
    if (modelServer) await close(modelServer);
    await repository?.close();
    await Promise.all(origins.map((origin) => origin.close()));
    await fsp.rm(root, { recursive: true, force: true });
  }
});
