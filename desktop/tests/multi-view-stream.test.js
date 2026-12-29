'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  combineViewManifests,
  isDuplicateVgaPlan,
  locatePart,
} = require('../src/multi-view-stream');

function manifest(trackNames, durations = []) {
  return {
    assetKey: `${trackNames.join('-')}-asset`,
    streamId: `${trackNames.join('-')}-stream`,
    duration: durations.reduce((sum, value) => sum + value, 0),
    parts: trackNames.map((trackName, index) => ({
      index,
      trackName,
      duration: durations[index] || 0,
      url: `/stream/${trackNames.join('-')}-stream/${index}`,
    })),
  };
}

test('duplicate VGA detection requires every segment to fall back', () => {
  assert.equal(isDuplicateVgaPlan(
    manifest(['Video1', 'Video1']),
    manifest(['Video1', 'Video1']),
  ), true);
  assert.equal(isDuplicateVgaPlan(
    manifest(['Video1', 'Video1']),
    manifest(['VGA', 'Video1']),
  ), false);
  assert.equal(isDuplicateVgaPlan(
    manifest(['Video1', 'Video1']),
    manifest(['VGA', 'VGA', 'Video1']),
  ), false);
});

test('combined manifests prefer a real slides track and retain primary compatibility fields', () => {
  const auto = manifest(['Video1'], [60]);
  const vga = manifest(['VGA'], [60]);
  const combined = combineViewManifests({
    viewSessionId: 'view-session',
    autoManifest: auto,
    vgaManifest: vga,
  });
  assert.equal(combined.viewSessionId, 'view-session');
  assert.equal(combined.assetKey, vga.assetKey);
  assert.equal(combined.streamId, vga.streamId);
  assert.deepEqual(combined.parts, vga.parts);
  assert.deepEqual(combined.tracks.map((track) => [track.id, track.name, track.label, track.kind]), [
    ['VGA', 'VGA', '课件录屏', 'slides'],
    ['auto', 'Video1', '教师画面', 'teacher'],
  ]);
});

test('a completely duplicated VGA manifest leaves one usable teacher track', () => {
  const auto = manifest(['Video1', 'Video1'], [30, 30]);
  const combined = combineViewManifests({
    viewSessionId: 'view-session',
    autoManifest: auto,
    vgaManifest: manifest(['Video1', 'Video1'], [30, 30]),
  });
  assert.equal(combined.assetKey, auto.assetKey);
  assert.deepEqual(combined.tracks.map((track) => track.id), ['auto']);
  assert.equal(combined.tracks[0].label, '教师画面');
});

test('overall time mapping uses the selected track segment boundaries', () => {
  const parts = [
    { index: 0, duration: 10 },
    { index: 1, duration: 20 },
    { index: 2, duration: 30 },
  ];
  assert.deepEqual(
    [9999, 10000, 25000, 30000, 99999].map((positionMs) => {
      const located = locatePart(parts, positionMs);
      return [located.partIndex, located.offsetMs, located.positionMs];
    }),
    [
      [0, 9999, 9999],
      [1, 0, 10000],
      [1, 15000, 25000],
      [2, 0, 30000],
      [2, 30000, 60000],
    ],
  );
  assert.deepEqual(locatePart(parts, 30000).parts.map((part) => [part.startMs, part.endMs]), [
    [0, 10000],
    [10000, 30000],
    [30000, 60000],
  ]);
});

test('different track segmentation is located independently', () => {
  const teacher = [{ duration: 10 }, { duration: 20 }, { duration: 30 }];
  const slides = [{ duration: 25 }, { duration: 35 }];
  const teacherLocation = locatePart(teacher, 30000);
  const slidesLocation = locatePart(slides, 30000);
  assert.equal(teacherLocation.partIndex, 2);
  assert.equal(teacherLocation.offsetMs, 0);
  assert.equal(slidesLocation.partIndex, 1);
  assert.equal(slidesLocation.offsetMs, 5000);
});
