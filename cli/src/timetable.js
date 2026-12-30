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
const OVERLAP_MS = 120 * 1000;

function dateTime(value) {
  if (!value) return null;
  const parsed = new Date(String(value).replace(" ", "T"));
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

function validateWeek(week) {
  if (week === undefined || week === null || week === "") return null;
  if (typeof week === "boolean") {
    const err = new Error(`Invalid week: ${week}. Expected an integer between 1 and 53.`);
    err.code = "INVALID_WEEK";
    throw err;
  }
  const num = Number(week);
  if (!Number.isInteger(num) || num < 1 || num > 53) {
    const err = new Error(`Invalid week: ${week}. Expected an integer between 1 and 53.`);
    err.code = "INVALID_WEEK";
    throw err;
  }
  return num;
}

function buildTimetable(courses, { week } = {}) {
  const targetWeek = validateWeek(week);
  const ordered = (Array.isArray(courses) ? courses : [])
    .map((course) => {
      const start = dateTime(course.StartTime || course.startTime);
      if (!start) return null;
      const explicitStop = dateTime(course.StopTime || course.stopTime);
      const durationSec = Number(course.Duration ?? course.duration);
      const stop =
        explicitStop ||
        (Number.isFinite(durationSec) && durationSec > 0
          ? new Date(start.getTime() + durationSec * 1000)
          : null);
      return { course, start, stop };
    })
    .filter(Boolean)
    .sort((a, b) => a.start - b.start);

  const meetings = [];
  const lastByKey = new Map();

  for (const item of ordered) {
    const date = localDate(item.start);
    if (targetWeek !== null && isoWeek(item.start) !== targetWeek) continue;
    const identity = meetingIdentity(item.course);
    const key = `${date}\u0000${identity}`;
    const previous = lastByKey.get(key);
    const gap = previous
      ? item.start.getTime() - previous.end.getTime()
      : Infinity;
    if (previous && gap >= -OVERLAP_MS && gap <= GAP_MS) {
      previous.lectures.push(item.course);
      const candidateEnd = item.stop || item.start;
      if (candidateEnd.getTime() > previous.end.getTime()) {
        previous.end = candidateEnd;
      }
      if (item.stop) previous.lastStop = item.stop;
      continue;
    }

    const meeting = {
      identity,
      date,
      weekday: WEEKDAYS[item.start.getDay()],
      start: item.start,
      end: item.stop || new Date(item.start.getTime()),
      lastStop: item.stop || null,
      lectures: [item.course],
    };
    meetings.push(meeting);
    lastByKey.set(key, meeting);
  }

  return meetings.map(({ start, end, lectures, date, weekday }) => {
    const effectiveEnd = end && end.getTime() >= start.getTime() ? end : start;
    const startPeriod = periodFor(start);
    const endRefMs = Math.max(
      start.getTime(),
      effectiveEnd.getTime() - 25 * 60 * 1000,
    );
    const endPeriod = Math.max(startPeriod, periodFor(new Date(endRefMs)));
    return {
      date,
      weekday,
      name: lectures[0].CourseName || lectures[0].Title || "未命名课程",
      teacher: lectures[0].Teachers || "",
      room:
        lectures[0].ClassRoomName || lectures[0].TeachingBuildingName || "",
      startTime: localTime(start),
      stopTime: localTime(effectiveEnd),
      periods: `${startPeriod}-${endPeriod}`,
      lectureIds: lectures.map((lecture) => lecture.NewID).filter(Boolean),
      lectureCount: lectures.length,
    };
  });
}

module.exports = { buildTimetable, isoWeek, periodFor, WEEKDAYS };
