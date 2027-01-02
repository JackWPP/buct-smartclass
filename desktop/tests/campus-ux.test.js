'use strict';

const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { SmartClassClient, catalogSemesters, campusMeetings, searchCampus } = require('../src/core');

const catalog = ['14:20', '15:15', '16:05'].map((start, i) => ({
  NewID: String(i + 1), CourseName: '概率论', Teachers: '李老师', ClassRoomName: '教二 201',
  StartTime: '2026-12-21 ' + start + ':00', Duration: 2700, media: { completed: i === 0 },
}));

test('select school years with CSRF and flatten nested semesters into ISO dates', async () => {
  const client = new SmartClassClient();
  client._json = async (url, options) => {
    assert.equal(url, '/SchoolYear/Select');
    assert.equal(options.csrf, true);
    return { Value: [{ SchoolYearName: '2026-2027', Semesters: [
      { SemesterID: 2, SemesterName: '秋季', StartDate: '2026/8/24 00:00:00', StopDate: '2027-01-10' },
      { StartDate: 'invalid' },
    ] }] };
  };
  assert.deepEqual(await client.getSchoolYears(), [{
    schoolYearName: '2026-2027', semesterId: '2', semesterName: '秋季', startDate: '2026-08-24', stopDate: '2027-01-10',
  }]);
});

test('normalize BUCT SchoolYear/Select ChildList and SemeSterID/SemeSterName fields', async () => {
  const client = new SmartClassClient();
  client._json = async (url, options) => {
    assert.equal(url, '/SchoolYear/Select');
    assert.equal(options.csrf, true);
    assert.match(options.referer, /CourseCenter\.aspx$/);
    return { Value: [{
      SchoolYearName: '2026-2027',
      ChildList: [
        { SemeSterID: 70981, SemeSterName: '1', StartTime: '2026-08-31 00:00:00', StopTime: '2027-01-17 23:59:59' },
        { SemeSterID: 70982, SemeSterName: '2', StartTime: '2027-02-22 00:00:00', StopTime: '2027-07-04 23:59:59' },
      ],
    }] };
  };
  assert.deepEqual(await client.getSchoolYears(), [
    { schoolYearName: '2026-2027', semesterId: '70982', semesterName: '第 2 学期', startDate: '2027-02-22', stopDate: '2027-07-04' },
    { schoolYearName: '2026-2027', semesterId: '70981', semesterName: '第 1 学期', startDate: '2026-08-31', stopDate: '2027-01-17' },
  ]);
});

test('offline term fallback ignores undated entries and separates long breaks', () => {
  const terms = catalogSemesters([...catalog, {}, { StartTime: '2026-04-13 10:40:00' }]);
  assert.deepEqual(terms.map(t => t.startDate), ['2026-12-21', '2026-04-13']);
});

test('timetable uses bell slots, teaching weeks and duration-weighted progress', () => {
  const options = { semesterStartDate: '2026-08-24', week: 18 };
  const [meeting] = campusMeetings(catalog.toReversed(), options);
  assert.deepEqual(meeting.lectureIds, ['1', '2', '3']);
  assert.equal(meeting.teachingWeek, 18);
  assert.equal(meeting.weekday, '周一');
  assert.equal(meeting.timeBand, 'afternoon');
  assert.equal(meeting.periodRange, '6-8');
  assert.equal(meeting.startTime, '14:20');
  assert.equal(meeting.stopTime, '16:50');
  assert.equal(meeting.progress, 1 / 3);
  assert.equal(meeting.totalDuration, 8100);
  assert.equal(meeting.teacher, '李老师');
  assert.equal(meeting.room, '教二 201');
  assert.deepEqual(campusMeetings(catalog, { ...options, week: 17 }), []);
  assert.equal(campusMeetings(catalog, { semesters: [{ startDate: options.semesterStartDate, stopDate: '2027-01-01' }] })[0].teachingWeek, 18);
});

test('split distinct meetings of the same course even on the same day', () => {
  const groups = campusMeetings([...catalog, { ...catalog[0], NewID: '4', StartTime: '2026-12-21 08:00:00' }]);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].periodRange, '1');
  assert.notEqual(groups[0].meetingKey, groups[1].meetingKey);
});

test('local search preserves exact timestamps and lecture IDs for evidence across courses', () => {
  const data = {
    catalog,
    notes: [{ lectureId: '1', positionMs: 1337, body: '概率树' }],
    studies: new Map([['2', { transcript: { segments: [{ text: '条件概率', start: 20.75 }] },
      sections: [{ title: '概率分布', startMs: 71000 }] }]]),
    documents: [{ id: 'abc', title: '随机事件', lectureIds: ['1', '3'],
      doc: { evidence: [{ lectureId: '3', text: '概率公式', startMs: 5555 }] } }],
  };
  assert.deepEqual(searchCampus('概率', data).map(h => [h.kind, h.lectureId, h.positionMs, h.docId]), [
    ['course', '1', 0, null], ['note', '1', 1337, null], ['transcript', '2', 20750, null],
    ['summary', '2', 71000, null], ['knowledge', '3', 5555, 'abc'],
  ]);
  assert.deepEqual(searchCampus(' ', data), []);
});

test('dual video follows the primary clock across part boundaries and releases both sources', async () => {
  const model = require('../renderer/player-view-model');
  const tracks = [
    { id: 'auto', parts: [{ duration: 30, url: 'board-a' }, { duration: 30, url: 'board-b' }] },
    { id: 'VGA', parts: [{ duration: 60, url: 'slides' }] },
  ];
  let opens = 0;
  const api = { async startProgressive() {
    opens++;
    return { stream: { tracks } };
  } };
  const src = fs.readFileSync(path.join(__dirname, '../course-library/src/playback.js'), 'utf8');
  const context = { api, window: { PlayerViewModel: model, requestIdleCallback: fn => fn() } };
  vm.runInNewContext(src.replace(/^import .*$/m, '').replaceAll('export function ', 'function '), context);
  class Video extends EventTarget {
    paused = true;
    readyState = 4;
    currentTime = 0;
    playbackRate = 1;
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
    load() {}
    removeAttribute(key) { delete this[key]; }
    emit(name) { this.dispatchEvent(new Event(name)); }
  }
  const primary = new Video();
  const secondary = new Video();
  const raw = catalog[0];
  context.prefetchNext(raw);
  context.prefetchNext(raw);
  const playback = context.connectVideo(primary, raw, {
    start: 12, settings: () => ({ speed: 1.5, volume: 0.6 }),
    message() {}, duration() {}, progress() {}, failed: assert.fail, single: assert.fail,
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(opens, 1);
  assert.equal(primary.src, 'slides');
  primary.emit('loadedmetadata');
  playback.attachSecondary(secondary);
  secondary.emit('loadedmetadata');
  assert.equal(secondary.muted, true);
  assert.equal(secondary.currentTime, 12);
  assert.equal(secondary.playbackRate, 1.5);
  await primary.play();
  primary.emit('play');
  assert.equal(secondary.paused, false);
  secondary.currentTime = 12.1;
  primary.emit('timeupdate');
  assert.equal(secondary.currentTime, 12.1);
  primary.currentTime = 32;
  primary.emit('seeked');
  assert.equal(secondary.src, 'board-b');
  secondary.emit('loadedmetadata');
  assert.equal(secondary.currentTime, 2);
  primary.pause();
  primary.emit('pause');
  assert.equal(secondary.paused, true);
  playback.swapViews();
  primary.emit('loadedmetadata');
  assert.equal(primary.src, 'board-b');
  assert.equal(secondary.src, 'slides');
  assert.equal(playback.currentTime, 32);
  playback.attachSecondary(null);
  assert.equal(secondary.src, undefined);
  playback.close();
  assert.equal(primary.src, undefined);
});

test('a silent playback stall refreshes the active stream once and keeps the playhead', async () => {
  const model = require('../renderer/player-view-model');
  const manifest = (url) => ({
    viewSessionId: 'paired-stream',
    tracks: [{ id: 'VGA', parts: [{ url, duration: 60 }] }],
  });
  let refreshes = 0;
  const api = {
    async startProgressive() { return { stream: manifest('original') }; },
    async refreshProgressive(id) {
      assert.equal(id, 'paired-stream');
      refreshes += 1;
      return manifest('refreshed');
    },
  };
  const timers = new Map();
  const context = {
    api, apiErrorText: (error) => error.message, window: { PlayerViewModel: model },
    setTimeout(fn, ms) {
      assert.equal(ms, 12000);
      const id = Symbol();
      timers.set(id, fn);
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
  };
  const src = fs.readFileSync(path.join(__dirname, '../course-library/src/playback.js'), 'utf8');
  vm.runInNewContext(src.replace(/^import .*$/m, '').replaceAll('export function ', 'function '), context);
  class Video extends EventTarget {
    paused = true;
    readyState = 2;
    currentTime = 0;
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
    load() {}
    removeAttribute(key) { delete this[key]; }
    emit(name) { this.dispatchEvent(new Event(name)); }
  }
  const video = new Video();
  const errors = [];
  const playback = context.connectVideo(video, catalog[0], {
    auto: true, start: 12, settings: () => ({ speed: 1, volume: 0.6 }),
    message: assert.fail, duration() {}, progress() {}, failed: (error) => errors.push(error), single: assert.fail,
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  function runStallTimer() {
    assert.equal(timers.size, 1);
    const [[id, fn]] = timers;
    timers.delete(id);
    fn();
  }

  try {
    await settle();
    video.emit('loadedmetadata');
    video.emit('canplay');
    video.currentTime = 29;
    video.emit('waiting');
    video.emit('stalled');
    assert.equal(timers.size, 1);
    playback.pause();
    assert.equal(timers.size, 0);
    assert.equal(refreshes, 0);

    await playback.play();
    video.emit('waiting');
    video.currentTime = 30;
    runStallTimer();
    assert.equal(refreshes, 0, 'playhead progress extends the timeout');
    runStallTimer();
    await settle();
    assert.equal(refreshes, 1);
    assert.equal(video.src, 'refreshed');
    video.emit('loadedmetadata');
    assert.equal(video.currentTime, 30);
    assert.equal(video.paused, false);

    video.emit('waiting');
    runStallTimer();
    assert.equal(refreshes, 1);
    assert.match(errors[0]?.message, /缓冲超时/);
  } finally {
    playback.close();
  }
  assert.equal(timers.size, 0);
});
