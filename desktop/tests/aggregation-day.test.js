'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  courseKey,
  sessionDate,
  sessionKey,
  groupCourses,
  selectLectures,
} = require('../src/aggregation');

test('sessionDate extracts local YYYY-MM-DD across formats and falls back to undated', () => {
  assert.equal(sessionDate({ StartTime: '2026-10-15 08:00:00' }), '2026-10-15');
  assert.equal(sessionDate({ StartTime: '2026-10-15T14:30:00' }), '2026-10-15');
  assert.equal(sessionDate({ StartTime: '2026-10-15' }), '2026-10-15');

  const utcInstant = '2026-10-15T23:30:00Z';
  const expectedLocal = new Date(utcInstant);
  const expected = `${expectedLocal.getFullYear()}-${String(expectedLocal.getMonth() + 1).padStart(2, '0')}-${String(expectedLocal.getDate()).padStart(2, '0')}`;
  assert.equal(sessionDate({ StartTime: utcInstant }), expected);

  assert.equal(sessionDate({ StartTime: '' }), 'undated');
  assert.equal(sessionDate({ StartTime: 'not-a-date' }), 'undated');
  assert.equal(sessionDate({ StartTime: '2026-02-30' }), 'undated');
  assert.equal(sessionDate({ StartTime: '2026-13-01 08:00:00' }), 'undated');
  assert.equal(sessionDate({}), 'undated');
});

test('sessionKey combines courseKey and sessionDate', () => {
  const lecture = { CourseName: '高等数学A', Teachers: '张老师', StartTime: '2026-10-15 10:00:00' };
  assert.equal(sessionKey(lecture), `${courseKey(lecture)}::2026-10-15`);
});

test('groupCourses preserves descending lectures[] and builds ascending same-day sessions[]', () => {
  const courses = [
    {
      NewID: 'p3', CourseName: '高等数学', Teachers: '王老师',
      StartTime: '2026-10-15 10:00:00', StopTime: '2026-10-15 10:45:00',
      Duration: 2700, ClassRoomName: 'A-101',
    },
    {
      NewID: 'p1', CourseName: '高等数学', Teachers: '王老师',
      StartTime: '2026-10-15 08:00:00', StopTime: '2026-10-15 08:45:00',
      Duration: 2700, ClassRoomName: 'A-101',
    },
    {
      NewID: 'p2', CourseName: '高等数学', Teachers: '王老师',
      StartTime: '2026-10-15 09:00:00', StopTime: '2026-10-15 09:45:00',
      Duration: 2700, ClassRoomName: 'A-101',
    },
    {
      NewID: 'd2', CourseName: '高等数学', Teachers: '王老师',
      StartTime: '2026-10-22 08:00:00', StopTime: '2026-10-22 08:45:00',
      Duration: 2700, TeachingBuildingName: '教3',
    },
    {
      NewID: 'u1', CourseName: '高等数学', Teachers: '王老师',
      StartTime: '', Duration: 1000,
    },
  ];
  const media = [
    { newId: 'p1', local: true, cached: false, localSize: 100, cacheSize: 0, duration: 2700, position: 2700, completed: true },
    { newId: 'p2', local: false, cached: true, localSize: 0, cacheSize: 50, duration: 2700, position: 1350, completed: false },
    { newId: 'd2', local: false, cached: false, localSize: 0, cacheSize: 0, duration: 2700, position: 2600, completed: false },
  ];

  const groups = groupCourses(courses, { media, favorites: [{ NewID: 'p2' }] });
  assert.equal(groups.length, 1);
  const group = groups[0];

  // Backward compatible descending flat lectures[]
  assert.deepEqual(group.lectures.map((l) => l.NewID), ['d2', 'p3', 'p2', 'p1', 'u1']);

  // Sessions sorted descending by date, undated last
  assert.equal(group.sessions.length, 3);
  assert.deepEqual(group.sessions.map((s) => s.date), ['2026-10-22', '2026-10-15', 'undated']);

  const oct22 = group.sessions[0];
  assert.equal(oct22.lectureCount, 1);
  assert.equal(oct22.label, '2026-10-22');
  assert.equal(oct22.classroom, '教3');
  assert.equal(oct22.watchedCount, 1);
  assert.equal(oct22.completed, true);

  const oct15 = group.sessions[1];
  assert.equal(oct15.courseKey, group.key);
  assert.equal(oct15.sessionKey, `${group.key}::2026-10-15`);
  assert.equal(oct15.lectureCount, 3);
  assert.equal(oct15.label, '2026-10-15 · 3 课时');
  assert.equal(oct15.classroom, 'A-101');
  assert.equal(oct15.startTime, '2026-10-15 08:00:00');
  assert.equal(oct15.stopTime, '2026-10-15 10:45:00');
  // Within session, lectures sorted chronologically ascending!
  assert.deepEqual(oct15.lectureIds, ['p1', 'p2', 'p3']);
  assert.deepEqual(oct15.lectures.map((l) => l.NewID), ['p1', 'p2', 'p3']);
  assert.equal(oct15.totalDuration, 8100);
  assert.equal(oct15.watchedCount, 1);
  assert.equal(oct15.startedCount, 2);
  assert.equal(oct15.downloadCount, 1);
  assert.equal(oct15.cacheCount, 1);
  assert.equal(oct15.favoriteCount, 1);
  assert.equal(oct15.totalSize, 100);
  assert.equal(oct15.cacheSize, 50);
  assert.equal(oct15.completed, false);
  assert.ok(Math.abs(oct15.progress - 0.5) < 1e-6);
});

test('selectLectures deduplicates and orders chronologically across scopes', () => {
  const courses = [
    { NewID: 'm2', CourseName: '高数', Teachers: '李老师', StartTime: '2026-10-15 09:00:00' },
    { NewID: 'm1', CourseName: '高数', Teachers: '李老师', StartTime: '2026-10-15 08:00:00' },
    { NewID: 'm3', CourseName: '高数', Teachers: '李老师', StartTime: '2026-10-20 08:00:00' },
    { NewID: 'p1', CourseName: '大物', Teachers: '赵老师', StartTime: '2026-10-16 14:00:00' },
    { NewID: 'u0', CourseName: '大物', Teachers: '赵老师', StartTime: '' },
  ];
  const groups = groupCourses(courses);
  const mathKey = courseKey(courses[0]);
  const mathOct15Key = sessionKey(courses[0]);

  assert.deepEqual(
    selectLectures({ groups, scope: 'lecture', lectureIds: ['m3', 'm1', 'm1'] }).map((l) => l.NewID),
    ['m1', 'm3'],
  );
  assert.deepEqual(
    selectLectures({ groups, scope: 'session', sessionKey: mathOct15Key }).map((l) => l.NewID),
    ['m1', 'm2'],
  );
  assert.deepEqual(
    selectLectures({ groups, scope: 'dateRange', startDate: '2026-10-15', endDate: '2026-10-17' }).map((l) => l.NewID),
    ['m1', 'm2', 'p1'],
  );
  assert.deepEqual(
    selectLectures({ groups, scope: 'course', courseKey: mathKey }).map((l) => l.NewID),
    ['m1', 'm2', 'm3'],
  );
  assert.deepEqual(
    selectLectures({ groups, scope: 'all' }).map((l) => l.NewID),
    ['u0', 'm1', 'm2', 'p1', 'm3'],
  );
});
