'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const model = require('../renderer/player-view-model.js');

const parts = (durations) => durations.map((duration, index) => ({ duration, url: `http://127.0.0.1/video-${index}.mp4` }));

test('normalizeSource prefers real tracks and selects VGA as the default primary', () => {
  const result = model.normalizeSource({
    mode: 'stream',
    streamId: 'stream-root',
    viewSessionId: 'view-group',
    parts: parts([30]),
    tracks: [
      { id: 'auto', name: 'Video1', label: '教师画面', kind: 'teacher', parts: parts([30]) },
      { id: 'VGA', name: 'VGA', label: '课件录屏', kind: 'slides', parts: parts([30]), assetKey: 'slides-key' },
    ],
  });
  assert.equal(result.tracks.length, 2);
  assert.equal(result.viewSessionId, 'view-group');
  assert.equal(model.defaultPrimaryTrackId(result.tracks), 'VGA');
  const layout = model.trackLayout(result.tracks, 'VGA', 'auto', 'compare');
  assert.equal(layout.primary.id, 'VGA');
  assert.equal(layout.secondary.id, 'auto');
  assert.equal(layout.viewMode, 'compare');
  const focus = model.trackLayout(result.tracks, 'VGA', 'auto', 'focus');
  assert.equal(focus.viewMode, 'focus');
  assert.equal(focus.secondary.id, 'auto');
  const mixed = { kind: 'slides', label: '课件录屏', parts: [{ trackName: 'VGA' }, { trackName: 'Video1' }] };
  assert.equal(model.partLabel(mixed, 0), '课件录屏');
  assert.equal(model.partLabel(mixed, 1), '教师画面（课件轨回退）');
});

test('normalizeSource falls back to source.parts for old backends and local files', () => {
  const online = model.normalizeSource({ mode: 'stream', streamId: 'old-stream', assetKey: 'asset', parts: parts([12, 20]) });
  assert.equal(online.tracks.length, 1);
  assert.equal(online.tracks[0].synthetic, true);
  assert.equal(online.tracks[0].parts.length, 2);
  const request = model.playbackRequest(online.source, online.tracks[0], 'course-1', 15000);
  assert.deepEqual(request, {
    newId: 'course-1',
    assetKey: 'asset',
    positionMs: 15000,
    trackId: 'auto',
    viewSessionId: 'old-stream',
  });

  const local = model.normalizeSource({ mode: 'local', parts: parts([12]) });
  assert.equal(local.tracks[0].id, 'local');
  assert.equal(model.playbackRequest(local.source, local.tracks[0], 'local-1', 5000).trackId, undefined);
  assert.equal(model.trackLayout(local.tracks, null, null, 'compare').viewMode, 'single');
});

test('trackLayout never decodes the same track twice and gracefully reduces to single view', () => {
  const tracks = model.normalizeSource({
    tracks: [
      { id: 'auto', parts: parts([10]) },
      { id: 'VGA', parts: parts([10]) },
    ],
  }).tracks;
  const swapped = model.trackLayout(tracks, 'auto', 'auto', 'compare');
  assert.equal(swapped.primaryTrackId, 'auto');
  assert.equal(swapped.secondaryTrackId, 'VGA');
  assert.notEqual(swapped.primaryTrackId, swapped.secondaryTrackId);
  const single = model.trackLayout(tracks, 'VGA', 'auto', 'single');
  assert.equal(single.secondary, null);
  assert.equal(single.secondaryTrackId, 'auto');
});

test('mapOverallToParts maps global time at segment boundaries and clamps the end', () => {
  const timeline = parts([10, 20, 30]);
  assert.deepEqual(model.mapOverallToParts(0, timeline, 60), { partIndex: 0, time: 0, overall: 0 });
  assert.deepEqual(model.mapOverallToParts(10, timeline, 60), { partIndex: 1, time: 0, overall: 10 });
  assert.deepEqual(model.mapOverallToParts(35, timeline, 60), { partIndex: 2, time: 5, overall: 35 });
  assert.deepEqual(model.mapOverallToParts(-4, timeline, 60), { partIndex: 0, time: 0, overall: 0 });
  assert.deepEqual(model.mapOverallToParts(999, timeline, 60), { partIndex: 2, time: 29.85, overall: 59.85 });
  assert.equal(model.overallPosition(timeline, 2, 5), 35);
  assert.equal(model.partOffset(timeline, 2), 30);
});

test('mapOverallToParts handles zero-duration segments and empty tracks', () => {
  assert.deepEqual(model.mapOverallToParts(0, parts([0, 10]), 10), { partIndex: 1, time: 0, overall: 0 });
  assert.deepEqual(model.mapOverallToParts(5, [], 0), { partIndex: 0, time: 0, overall: 0 });
});

test('preview requests isolate position, track, view session and overall segment time', () => {
  const source = {
    mode: 'stream',
    streamId: 'stream-root',
    viewSessionId: 'view-group',
    assetKey: 'root-key',
  };
  const track = { id: 'VGA', assetKey: 'track-key', synthetic: false };
  const first = model.playbackRequest(source, track, 'course-1', 35000);
  const otherTrack = model.playbackRequest(source, { ...track, id: 'auto' }, 'course-1', 35000);
  const otherPosition = model.playbackRequest(source, track, 'course-1', 10000);
  assert.deepEqual(first, {
    newId: 'course-1',
    assetKey: 'track-key',
    positionMs: 35000,
    trackId: 'VGA',
    viewSessionId: 'view-group',
  });
  assert.notEqual(model.previewCacheKey(first), model.previewCacheKey(otherTrack));
  assert.notEqual(model.previewCacheKey(first), model.previewCacheKey(otherPosition));
  assert.equal(model.previewCacheKey(first), model.previewCacheKey({ ...first }));
});

test('renderer keeps two stable video elements, testable view state, and fullscreen on the whole shell', () => {
  const html = fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '../renderer/app.js'), 'utf8');
  assert.equal((html.match(/<video\b/g) || []).length, 2);
  assert.match(html, /id="videoPlayer"/);
  assert.match(html, /id="secondaryVideoPlayer"[^>]*muted/);
  assert.match(html, /id="videoShell"[^>]*data-view-mode="single"[^>]*data-primary-track="VGA"/);
  assert.match(html, /<script src="player-view-model\.js"><\/script>\s*<script src="app\.js"><\/script>/);
  assert.match(app, /await \$\('#videoShell'\)\.requestFullscreen\(\)/);
  assert.match(app, /api\.refreshProgressive\(state\.player\.viewSessionId \|\| state\.player\.streamId\)/);
  assert.match(app, /state\.page = 'player'/);
  assert.match(app, /playProgressive\(course, 'VGA'\)/);
  assert.match(app, /state\.player\.parts\.length/);
  assert.doesNotMatch(app, /缓存完成后即可生成 AI 摘要/);
  assert.match(app, /svg\.getBoundingClientRect\(\)\.width <= 0/);
  assert.match(app, /mindmapInstance\.fit\(\)/);
  assert.match(app, /fullText\.slice\(0, 48\)/);
  assert.match(html, /class="player-tags-menu" id="playerTagsMenu"/);
  assert.match(html, /data-tag-suggestion="重点"/);
  assert.match(app, /playerTagCount/);
});

test('responsive controls remain in layout and chapter markers stay clickable', () => {
  const html = fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../renderer/styles.css'), 'utf8');
  for (const id of ['fullscreenBtn', 'pipBtn', 'playbackRateSelect', 'abLoopBtn', 'muteBtn', 'volumeInput', 'playerMore']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  assert.match(css, /\.control-row\s*\{[^}]*flex-wrap:\s*wrap/s);
  assert.match(css, /\.video-shell:fullscreen[\s\S]*?\.video-shell:fullscreen \.video-controls/);
  assert.match(css, /\.chapter-markers\s*\{[^}]*z-index:\s*3/s);
  assert.match(css, /\.video-pane-label,[\s\S]*?pointer-events:\s*none/);
});
