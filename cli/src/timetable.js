"use strict";

const PERIODS = [
  ["08:00", 1],
  ["08:50", 2],
  ["09:50", 3],
  ["10:40", 4],
  ["11:30", 5],
  ["13:30", 6],
  ["14:20", 7],
  ["15:20", 8],
  ["16:10", 9],
  ["18:30", 10],
  ["19:20", 11],
  ["20:10", 12],
];
const WEEKDAYS = [
  "星期日",
  "星期一",
  "星期二",
  "星期三",
  "星期四",
  "星期五",
  "星期六",
];
const GAP_MS = 30 * 60 * 1000;

function dateTime(value) {
  const parsed = new Date(String(value || "").replace(" ", "T"));
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function isoWeek(date) {
  const value = new Date(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()),
  );
  const weekday = value.getUTCDay() || 7;
  value.setUTCDate(value.getUTCDate() + 4 - weekday);
  const yearStart = new Date(Date.UTC(value.getUTCFullYear(), 0, 1));
  return Math.ceil(((value - yearStart) / 86400000 + 1) / 7);
}

function periodFor(date) {
  const minute = date.getHours() * 60 + date.getMinutes();
  let closest = null;
  let distance = Infinity;
  for (const [time, period] of PERIODS) {
    const [hours, minutes] = time.split(":").map(Number);
    const delta = Math.abs(minute - hours * 60 - minutes);
    if (delta < distance) {
      closest = period;
      distance = delta;
    }
  }
  return closest;
}

function meetingIdentity(course) {
  return [
    course.CourseName || course.Title || "",
    course.Teachers || "",
    course.ClassRoomName || course.TeachingBuildingName || "",
  ]
    .map((value) => String(value).trim().toLocaleLowerCase())
    .join("\u0000");
}

function localDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function localTime(date) {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function buildTimetable(courses, { week } = {}) {
  const ordered = courses
    .map((course) => ({
      course,
      start: dateTime(course.StartTime || course.startTime),
      stop: dateTime(course.StopTime || course.stopTime),
    }))
    .filter((item) => item.start)
    .sort((a, b) => a.start - b.start);
  const meetings = [];

  for (const item of ordered) {
    const date = localDate(item.start);
    if (week !== undefined && isoWeek(item.start) !== Number(week)) continue;
    const identity = meetingIdentity(item.course);
    const previous = meetings.at(-1);
    const gap = previous
      ? item.start.getTime() - previous.end.getTime()
      : Infinity;
    if (
      previous &&
      previous.date === date &&
      previous.identity === identity &&
      gap >= 0 &&
      gap <= GAP_MS
    ) {
      previous.lectures.push(item.course);
      previous.end =
        item.stop?.getTime() > previous.end.getTime()
          ? item.stop
          : new Date(Math.max(previous.end.getTime(), item.start.getTime()));
      previous.lastStop = item.stop || previous.lastStop;
      continue;
    }

    meetings.push({
      identity,
      date,
      weekday: WEEKDAYS[item.start.getDay()],
      start: item.start,
      end: item.stop || new Date(item.start.getTime()),
      lastStop: item.stop || null,
      lectures: [item.course],
    });
  }

  return meetings
    .map(({ identity, start, end, lectures, date, weekday }) => {
      const finalStop =
        lectures.length > 1
          ? lectures.at(-1).StopTime
            ? dateTime(lectures.at(-1).StopTime)
            : end
          : end;
      return {
        date,
        weekday,
        name: lectures[0].CourseName || lectures[0].Title || "未命名课程",
        teacher: lectures[0].Teachers || "",
        room:
          lectures[0].ClassRoomName || lectures[0].TeachingBuildingName || "",
        startTime: localTime(start),
        stopTime: localTime(finalStop || end),
        periods: `${periodFor(start)}-${periodFor(new Date((finalStop || end).getTime() - 25 * 60 * 1000))}`,
        lectureIds: lectures.map((lecture) => lecture.NewID).filter(Boolean),
        lectureCount: lectures.length,
        _identity: identity,
      };
    })
    .map(({ _identity, ...meeting }) => meeting);
}

module.exports = { buildTimetable, isoWeek, periodFor, WEEKDAYS };
