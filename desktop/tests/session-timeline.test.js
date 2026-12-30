'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildSessionTimeline,
  locateSessionPosition,
  globalTimeForLecture,
} = require('../src/session-timeline');

test('buildSessionTimeline accumulates multi-lecture entries and part timelines', () => {
  const timeline = buildSessionTimeline([
    {
      lectureId: 'lec-1',
      title: '第一节',
      assetKey: 'asset-1',
      parts: [
        { index: 0, duration: 100 },
        { index: 1, duration: 200 },
      ],
    },
    {
      lectureId: 'lec-2',
      title: '第二节',
      assetKey: 'asset-2',
      durationMs: 250000,
      parts: [{ index: 0, duration: 250 }],
    },
  ]);

  assert.equal(timeline.totalDurationMs, 550000);
  assert.equal(timeline.entries.length, 2);
  assert.equal(timeline.entries[0].startMs, 0);
  assert.equal(timeline.entries[0].endMs, 300000);
  assert.equal(timeline.entries[0].partsTimeline.totalMs, 300000);
  assert.equal(timeline.entries[1].startMs, 300000);
  assert.equal(timeline.entries[1].endMs, 550000);
});

test('locateSessionPosition maps global positions accurately and clamps bounds', () => {
  const timeline = buildSessionTimeline([
    {
      lectureId: 'lec-1',
      title: '第一节',
      assetKey: 'asset-1',
      parts: [
        { index: 0, duration: 60 },
        { index: 1, duration: 40 },
      ],
    },
    {
      lectureId: 'lec-2',
      title: '第二节',
      assetKey: 'asset-2',
      parts: [
        { index: 0, duration: 100 },
      ],
    },
  ]);

  assert.equal(locateSessionPosition({ totalDurationMs: 0, entries: [] }, 0), null);

  // Clamped negative -> start of lecture 1
  const beforeStart = locateSessionPosition(timeline, -5000);
  assert.equal(beforeStart.entryIndex, 0);
  assert.equal(beforeStart.lectureId, 'lec-1');
  assert.equal(beforeStart.localMs, 0);
  assert.equal(beforeStart.partIndex, 0);
  assert.equal(beforeStart.partOffsetMs, 0);

  // Inside part 1 of lecture 1
  const midPart1 = locateSessionPosition(timeline, 75000);
  assert.equal(midPart1.entryIndex, 0);
  assert.equal(midPart1.lectureId, 'lec-1');
  assert.equal(midPart1.assetKey, 'asset-1');
  assert.equal(midPart1.localMs, 75000);
  assert.equal(midPart1.partIndex, 1);
  assert.equal(midPart1.partOffsetMs, 15000);

  // Boundary between lecture 1 and lecture 2 belongs to lecture 2
  const boundary = locateSessionPosition(timeline, 100000);
  assert.equal(boundary.entryIndex, 1);
  assert.equal(boundary.lectureId, 'lec-2');
  assert.equal(boundary.localMs, 0);
  assert.equal(boundary.partIndex, 0);
  assert.equal(boundary.partOffsetMs, 0);

  // Clamped past end -> end of lecture 2
  const pastEnd = locateSessionPosition(timeline, 999999);
  assert.equal(pastEnd.entryIndex, 1);
  assert.equal(pastEnd.lectureId, 'lec-2');
  assert.equal(pastEnd.localMs, 100000);
  assert.equal(pastEnd.partIndex, 0);
  assert.equal(pastEnd.partOffsetMs, 100000);
});

test('globalTimeForLecture converts local lecture time to global time and clamps', () => {
  const timeline = buildSessionTimeline([
    { lectureId: 'a', durationMs: 120000, parts: [] },
    { lectureId: 'b', durationMs: 180000, parts: [] },
  ]);

  assert.equal(globalTimeForLecture(timeline, 'a', 30000), 30000);
  assert.equal(globalTimeForLecture(timeline, 'b', 45000), 165000);
  assert.equal(globalTimeForLecture(timeline, 'b', -100), 120000);
  assert.equal(globalTimeForLecture(timeline, 'b', 999999), 300000);
  assert.equal(globalTimeForLecture(timeline, 'missing', 1000), null);
});
