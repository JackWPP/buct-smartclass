'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { UnifiedMediaCacheService } = require('../src/media-cache-service');

function clone(value) {
  return value == null ? value : structuredClone(value);
}

function createMemoryRepository() {
  const assets = new Map();
  const playback = new Map();
  return {
    assets,
    playback,
    playbackUpdates: 0,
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
      Object.assign(asset, patch, { state });
      return clone(asset);
    },
    async listCompletedChunks() {
      return [];
    },
    async markChunkComplete() {
      throw new Error('tests must not download chunks');
    },
    async updatePlayback(patch) {
      this.playbackUpdates += 1;
      playback.set(String(patch.newId), clone(patch));
      return clone(patch);
    },
  };
}

function makePlan(specs, title = '双视角课程') {
  const ordered = specs.map((spec, index) => ({
    segment: {
      index: index + 1,
      segId: `segment-${index + 1}`,
      duration: spec.duration,
    },
    track: {
      name: spec.name,
      src: `${spec.name}-${index + 1}.mp4`,
      url: `https://media.invalid/${spec.name}/${index}?signature=signed-secret`,
      size: spec.size || 1000 + index,
      startTime: spec.startTime || 0,
      width: 1280,
      height: 720,
    },
  }));
  return {
    info: { Title: title },
    title,
    duration: specs.reduce((sum, spec) => sum + spec.duration, 0),
    segments: ordered.map((entry) => ({ ...entry.segment, tracks: [entry.track] })),
    ordered,
    plan: { title, ordered },
  };
}

async function createHarness(plans) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-multiview-'));
  const repository = createMemoryRepository();
  const resolverCalls = [];
  const engine = new UnifiedMediaCacheService({
    cacheRoot: path.join(root, 'cache'),
    repository,
    createClient: () => ({
      baseUrl: 'https://client.invalid',
      cookieHeader: 'session-cookie-secret',
      async syncClock() {},
    }),
    resolvePlan: async (client, lectureId, mode) => {
      resolverCalls.push({ lectureId, mode });
      const plan = typeof plans[mode] === 'function'
        ? await plans[mode]({ lectureId, call: resolverCalls.length })
        : plans[mode];
      return clone(plan);
    },
    concurrency: 1,
    maxConcurrency: 1,
  });
  await engine.init();
  return {
    engine,
    repository,
    resolverCalls,
    async close() {
      engine.dispose();
      await fsp.rm(root, { recursive: true, force: true });
    },
  };
}

function video(name, duration) {
  return { name, duration };
}

test('openViews serially persists both tracks and exposes only safe public metadata', async () => {
  const harness = await createHarness({
    auto: makePlan([video('Video1', 30), video('Video1', 30)]),
    VGA: makePlan([video('VGA', 25), video('VGA', 35)]),
  });
  try {
    const manifest = await harness.engine.openViews({ lectureId: 'lecture-dual' });
    assert.deepEqual(harness.resolverCalls.map((call) => call.mode), ['auto', 'VGA']);
    assert.deepEqual(manifest.tracks.map((track) => track.id), ['VGA', 'auto']);
    assert.equal(manifest.assetKey, manifest.tracks[0].assetKey);
    assert.equal(manifest.streamId, manifest.tracks[0].streamId);
    assert.deepEqual(manifest.parts, manifest.tracks[0].parts);
    assert.equal(manifest.duration, 60);
    assert.equal(manifest.state, 'ready');
    assert.equal(manifest.offlineReady, false);
    assert.ok(manifest.tracks.every((track) => track.state === 'ready' && !track.offlineReady));
    assert.match(manifest.viewSessionId, /^[a-f0-9]{48}$/);
    assert.notEqual(manifest.viewSessionId, manifest.streamId);
    assert.notEqual(manifest.tracks[0].streamId, manifest.tracks[1].streamId);

    const stored = await harness.repository.listMediaAssets();
    assert.equal(stored.length, 2);
    assert.deepEqual(stored.map((asset) => asset.mode).sort(), ['VGA', 'auto']);
    assert.ok(stored.every((asset) => asset.state === 'ready' && asset.parts.length === 2));

    const privateSession = harness.engine.viewSessions.get(manifest.viewSessionId);
    assert.deepEqual(privateSession.entries.map((entry) => entry.id), ['auto', 'VGA']);
    assert.ok(privateSession.entries.every((entry) => entry.resolved.ordered.length === 2));
    const publicView = harness.engine.getViewSession(manifest.viewSessionId);
    assert.deepEqual(publicView, manifest);
    const serialized = JSON.stringify(publicView);
    assert.ok(!serialized.includes('signed-secret'));
    assert.ok(!serialized.includes('session-cookie-secret'));
    assert.ok(!serialized.includes('remoteUrl'));
    assert.ok(!serialized.includes('resolved'));
    assert.equal(harness.engine.scheduler.tasks.size, 0);
  } finally {
    await harness.close();
  }
});

test('one fallback segment does not discard a real VGA track', async () => {
  const harness = await createHarness({
    auto: makePlan([video('Video1', 30), video('Video1', 30)]),
    VGA: makePlan([video('VGA', 30), video('Video1', 30)]),
  });
  try {
    const manifest = await harness.engine.openViews({ lectureId: 'lecture-partial-vga' });
    assert.deepEqual(manifest.tracks.map((track) => track.id), ['VGA', 'auto']);
    assert.equal(manifest.tracks[0].name, 'VGA-Video1');
    assert.equal(manifest.tracks[0].kind, 'slides');
  } finally {
    await harness.close();
  }
});

test('openAnalysis maps each track independently and returns multi-part input without filling assets', async () => {
  const harness = await createHarness({
    auto: makePlan([video('Video1', 10), video('Video1', 20), video('Video1', 30)]),
    VGA: makePlan([video('VGA', 25), video('VGA', 35)]),
  });
  try {
    const slides = await harness.engine.openAnalysis({
      lectureId: 'lecture-analysis',
      positionMs: 30000,
    });
    assert.equal(slides.trackId, 'VGA');
    assert.equal(slides.track.kind, 'slides');
    assert.equal(slides.asset.state, 'ready');
    assert.equal(slides.multiPart, true);
    assert.equal(slides.partIndex, 1);
    assert.equal(slides.offsetMs, 5000);
    assert.deepEqual(slides.parts.map((part) => [part.startMs, part.endMs]), [[0, 25000], [25000, 60000]]);
    assert.equal(slides.source.filePath, slides.manifest.parts[1].url);
    assert.match(slides.inputFingerprint, /^engine:[a-f0-9]{40}:streaming$/);

    const teacher = await harness.engine.openAnalysis({
      lectureId: 'lecture-analysis',
      trackId: 'auto',
      positionMs: 30000,
    });
    assert.equal(teacher.trackId, 'auto');
    assert.equal(teacher.partIndex, 2);
    assert.equal(teacher.offsetMs, 0);
    assert.equal(teacher.source.filePath, teacher.manifest.parts[2].url);
    assert.equal(harness.resolverCalls.length, 2, 'existing assets reuse their resolved plans');
    assert.equal(harness.engine.scheduler.tasks.size, 0);
    assert.ok((await harness.repository.listMediaAssets()).every((asset) => asset.state === 'ready'));
  } finally {
    await harness.close();
  }
});

test('openAnalysis succeeds with a single direct part when VGA fully duplicates Video1', async () => {
  const harness = await createHarness({
    auto: makePlan([video('Video1', 40)]),
    VGA: makePlan([video('Video1', 40)]),
  });
  try {
    const analysis = await harness.engine.openAnalysis({
      lectureId: 'lecture-single',
      positionMs: 5000,
    });
    assert.equal(analysis.trackId, 'auto');
    assert.equal(analysis.track.kind, 'teacher');
    assert.equal(analysis.multiPart, false);
    assert.equal(analysis.partIndex, 0);
    assert.equal(analysis.offsetMs, 5000);
    assert.equal(analysis.source.filePath, analysis.manifest.parts[0].url);
    assert.equal(analysis.parts, undefined);
    assert.equal(analysis.asset.state, 'ready');
    const selected = await harness.engine.getAnalysisTrack(analysis.viewSessionId, 'VGA');
    assert.equal(selected.track.id, 'auto');
    assert.equal(selected.asset.assetKey, analysis.asset.assetKey);
    assert.equal(harness.engine.scheduler.tasks.size, 0);
  } finally {
    await harness.close();
  }
});

test('refreshViews keeps the view identity and playback position while renewing both streams', async () => {
  const harness = await createHarness({
    auto: makePlan([video('Video1', 30), video('Video1', 30)]),
    VGA: makePlan([video('VGA', 25), video('VGA', 35)]),
  });
  try {
    const before = await harness.engine.openViews({ lectureId: 'lecture-refresh' });
    const beforeStreams = new Map(before.tracks.map((track) => [track.id, track.streamId]));
    const beforePlans = new Map(harness.engine.viewSessions.get(before.viewSessionId).entries
      .map((entry) => [entry.id, entry.resolved]));
    harness.repository.playback.set('lecture-refresh', { positionMs: 123456, completed: false });

    const after = await harness.engine.refreshViews(before.viewSessionId);
    assert.equal(after.viewSessionId, before.viewSessionId);
    assert.deepEqual(after.tracks.map((track) => track.id), ['VGA', 'auto']);
    for (const track of after.tracks) {
      assert.notEqual(track.streamId, beforeStreams.get(track.id));
      assert.notEqual(
        harness.engine.viewSessions.get(before.viewSessionId).entries.find((entry) => entry.id === track.id).resolved,
        beforePlans.get(track.id),
      );
    }
    assert.equal(harness.resolverCalls.length, 4);
    assert.equal(harness.repository.playbackUpdates, 0);
    assert.deepEqual(harness.repository.playback.get('lecture-refresh'), {
      positionMs: 123456,
      completed: false,
    });
    assert.deepEqual(harness.engine.getViewSession(before.viewSessionId), after);
    assert.equal(harness.engine.scheduler.tasks.size, 0);
  } finally {
    await harness.close();
  }
});
