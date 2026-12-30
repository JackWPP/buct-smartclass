(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LibraryAggregation = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  'use strict';

  function cleanText(value) {
    return String(value ?? '').replace(/\s+/g, ' ').trim();
  }

  function normalizeCourseName(value) {
    return cleanText(value).toLocaleLowerCase('zh-CN');
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function deriveCourseName(course = {}) {
    const explicit = cleanText(course.CourseName);
    if (explicit) return explicit;
    let title = cleanText(course.Title);
    if (!title) return '未分类课程';
    title = title
      .replace(/\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}-\d{2}:\d{2}:\d{2}\s*$/, '')
      .trim();
    const teacher = cleanText(course.Teachers).split(/[、,，;；]/)[0].trim();
    if (teacher) {
      const marker = ` ${teacher}`;
      const index = title.indexOf(marker);
      if (index > 0) title = title.slice(0, index).trim();
      else title = title.replace(new RegExp(`\\s+${escapeRegExp(teacher)}\\s*$`), '').trim();
    }
    return title || '未分类课程';
  }

  function courseKey(course = {}) {
    return `${normalizeCourseName(deriveCourseName(course))}::${normalizeCourseName(course.Teachers)}`;
  }

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function formatLocalDate(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  const DAYS_IN_MONTH = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const zhCollator = typeof Intl !== 'undefined' && typeof Intl.Collator === 'function'
    ? new Intl.Collator('zh-CN')
    : null;

  function compareZh(a, b) {
    return zhCollator ? zhCollator.compare(a, b) : a.localeCompare(b, 'zh-CN');
  }

  function isLeapYear(year) {
    return (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
  }

  function isValidYmd(year, month, day) {
    if (month < 1 || month > 12 || day < 1) return false;
    const maxDay = month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month];
    return day <= maxDay;
  }

  function parseDigits2(str, index) {
    const a = str.charCodeAt(index) - 48;
    const b = str.charCodeAt(index + 1) - 48;
    if (a < 0 || a > 9 || b < 0 || b > 9) return -1;
    return a * 10 + b;
  }

  function parseDigits4(str, index) {
    const a = str.charCodeAt(index) - 48;
    const b = str.charCodeAt(index + 1) - 48;
    const c = str.charCodeAt(index + 2) - 48;
    const d = str.charCodeAt(index + 3) - 48;
    if (a < 0 || a > 9 || b < 0 || b > 9 || c < 0 || c > 9 || d < 0 || d > 9) return -1;
    return a * 1000 + b * 100 + c * 10 + d;
  }

  function parseCanonicalLocal(raw) {
    const len = raw.length;
    if (len < 10) return null;
    if (raw.charCodeAt(4) !== 45 || raw.charCodeAt(7) !== 45) return null;
    const year = parseDigits4(raw, 0);
    const month = parseDigits2(raw, 5);
    const day = parseDigits2(raw, 8);
    if (year < 0 || month < 0 || day < 0) return null;
    if (len === 10) {
      if (!isValidYmd(year, month, day)) return { valid: false };
      return { valid: true, dateOnly: true, year, month, day, hour: 0, minute: 0, second: 0, dateStr: raw };
    }
    const sep = raw.charCodeAt(10);
    if ((sep !== 32 && sep !== 84) || len < 16) return null;
    if (raw.charCodeAt(13) !== 58) return null;
    const hour = parseDigits2(raw, 11);
    const minute = parseDigits2(raw, 14);
    if (hour < 0 || minute < 0) return null;
    let second = 0;
    if (len === 16) {
      // YYYY-MM-DD HH:MM or YYYY-MM-DDTHH:MM
    } else if (len >= 19 && raw.charCodeAt(16) === 58) {
      second = parseDigits2(raw, 17);
      if (second < 0) return null;
      if (len > 19) {
        if (raw.charCodeAt(19) !== 46 || len === 20) return null;
        for (let i = 20; i < len; i += 1) {
          const code = raw.charCodeAt(i);
          if (code < 48 || code > 57) return null;
        }
      }
    } else {
      return null;
    }
    if (!isValidYmd(year, month, day) || hour > 23 || minute > 59 || second > 59) {
      return { valid: false };
    }
    return { valid: true, dateOnly: false, year, month, day, hour, minute, second, dateStr: raw.slice(0, 10) };
  }

  function sessionDateFromRaw(rawValue) {
    if (rawValue == null) return 'undated';
    const trimmed = typeof rawValue === 'string' ? rawValue.trim() : String(rawValue).trim();
    if (!trimmed) return 'undated';
    const fast = parseCanonicalLocal(trimmed);
    if (fast !== null) {
      return fast.valid ? fast.dateStr : 'undated';
    }
    const raw = cleanText(trimmed);
    if (!raw) return 'undated';
    const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(raw) ? raw.replace(' ', 'T') : raw;
    const localNaive = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?$/.exec(normalized);
    if (localNaive) {
      const year = Number(localNaive[1]);
      const month = Number(localNaive[2]);
      const day = Number(localNaive[3]);
      const hour = Number(localNaive[4]);
      const minute = Number(localNaive[5]);
      const second = Number(localNaive[6] || 0);
      const local = new Date(year, month - 1, day, hour, minute, second);
      if (
        local.getFullYear() === year
        && local.getMonth() === month - 1
        && local.getDate() === day
        && local.getHours() === hour
        && local.getMinutes() === minute
        && local.getSeconds() === second
      ) {
        return formatLocalDate(local);
      }
      return 'undated';
    }
    const parsed = new Date(normalized);
    if (!Number.isFinite(parsed.getTime())) return 'undated';
    return formatLocalDate(parsed);
  }

  function sessionDate(course = {}) {
    return sessionDateFromRaw(course && (course.StartTime ?? course.startTime));
  }

  function sessionKey(course = {}) {
    return `${courseKey(course)}::${sessionDate(course)}`;
  }

  function startTimeValueFromRaw(rawValue) {
    if (rawValue == null) return 0;
    const trimmed = typeof rawValue === 'string' ? rawValue.trim() : String(rawValue).trim();
    if (!trimmed) return 0;
    const fast = parseCanonicalLocal(trimmed);
    if (fast !== null) {
      if (!fast.valid) return 0;
      const ms = fast.dateOnly
        ? Date.UTC(fast.year, fast.month - 1, fast.day)
        : new Date(fast.year, fast.month - 1, fast.day, fast.hour, fast.minute, fast.second).getTime();
      return Number.isFinite(ms) ? ms : 0;
    }
    const raw = cleanText(trimmed);
    if (!raw) return 0;
    const value = Date.parse(raw.replace(' ', 'T'));
    return Number.isFinite(value) ? value : 0;
  }

  function startTimeValue(course) {
    return startTimeValueFromRaw(course && (course.StartTime ?? course.startTime));
  }

  function compareLecturesAsc(a, b) {
    const diff = startTimeValue(a) - startTimeValue(b);
    if (diff !== 0) return diff;
    return String(a?.NewID ?? '').localeCompare(String(b?.NewID ?? ''));
  }

  function playbackRatio(media) {
    if (!media) return 0;
    const duration = Number(media.duration) || 0;
    const position = Number(media.position) || 0;
    if (duration > 0) return Math.max(0, Math.min(1, position / duration));
    return media.completed ? 1 : 0;
  }

  function isWatched(media) {
    if (!media) return false;
    if (media.completed) return true;
    const duration = Number(media.duration) || 0;
    return duration > 0 && (Number(media.position) || 0) >= duration * 0.92;
  }

  function buildSessionsForGroup(groupKey, lectures, metaByLecture = null) {
    const byDate = new Map();
    for (const lecture of lectures) {
      const meta = metaByLecture ? metaByLecture.get(lecture) : null;
      const date = meta ? meta.date : sessionDate(lecture);
      let bucket = byDate.get(date);
      if (!bucket) {
        bucket = [];
        byDate.set(date, bucket);
      }
      bucket.push(lecture);
    }

    const sessions = [];
    for (const [date, items] of byDate) {
      const ordered = items;
      if (ordered.length > 1) {
        if (metaByLecture) {
          ordered.sort((a, b) => {
            const ma = metaByLecture.get(a);
            const mb = metaByLecture.get(b);
            const diff = ma.startMs - mb.startMs;
            if (diff !== 0) return diff;
            return ma.id < mb.id ? -1 : (ma.id > mb.id ? 1 : 0);
          });
        } else {
          ordered.sort(compareLecturesAsc);
        }
      }
      let startTime = '';
      let stopTime = '';
      let classroom = '';
      let totalDuration = 0;
      let watchedCount = 0;
      let startedCount = 0;
      let downloadCount = 0;
      let cacheCount = 0;
      let favoriteCount = 0;
      let totalSize = 0;
      let cacheSize = 0;
      let totalProgress = 0;

      for (const lecture of ordered) {
        const start = String(lecture.StartTime || '');
        const stop = String(lecture.StopTime || '');
        if (start && (!startTime || start < startTime)) startTime = start;
        if (stop && (!stopTime || stop > stopTime)) stopTime = stop;
        else if (!stop && start && (!stopTime || start > stopTime)) stopTime = start;
        if (!classroom) {
          classroom = cleanText(lecture.ClassRoomName) || cleanText(lecture.TeachingBuildingName) || '';
        }
        totalDuration += Number(lecture.Duration) || 0;
        if (lecture.favorite) favoriteCount += 1;
        const media = lecture.media;
        if (media) {
          if (media.local) downloadCount += 1;
          if (media.cached) cacheCount += 1;
          totalSize += Number(media.localSize || 0);
          cacheSize += Number(media.cacheSize || 0);
          const ratio = playbackRatio(media);
          totalProgress += ratio;
          if (ratio > 0.01) startedCount += 1;
          if (isWatched(media)) watchedCount += 1;
        }
      }

      const lectureCount = ordered.length;
      const progress = lectureCount > 0 ? totalProgress / lectureCount : 0;
      const completed = lectureCount > 0 && watchedCount === lectureCount;
      const label = lectureCount > 1 ? `${date} · ${lectureCount} 课时` : date;
      const firstLecture = ordered[0];
      const firstMs = metaByLecture ? metaByLecture.get(firstLecture).startMs : startTimeValue(firstLecture);
      sessions.push({
        sessionKey: `${groupKey}::${date}`,
        courseKey: groupKey,
        date,
        startTime,
        stopTime,
        classroom,
        lectures: ordered,
        lectureIds: ordered.map((item) => String(item.NewID)),
        lectureCount,
        totalDuration,
        watchedCount,
        startedCount,
        downloadCount,
        cacheCount,
        favoriteCount,
        totalSize,
        cacheSize,
        progress,
        completed,
        label,
        _firstMs: firstMs,
      });
    }

    sessions.sort((a, b) => {
      if (a.date !== b.date) {
        if (a.date === 'undated') return 1;
        if (b.date === 'undated') return -1;
        return a.date < b.date ? 1 : -1;
      }
      return b._firstMs - a._firstMs;
    });
    for (const session of sessions) delete session._firstMs;
    return sessions;
  }

  function groupCourses(courses = [], context = {}) {
    const mediaList = context.media || [];
    const mediaById = new Map();
    for (let i = 0; i < mediaList.length; i += 1) {
      const item = mediaList[i];
      mediaById.set(String(item.newId), item);
    }
    const favoriteList = context.favorites || [];
    const favoriteSet = new Set();
    for (let i = 0; i < favoriteList.length; i += 1) {
      const item = favoriteList[i];
      favoriteSet.add(String(item.NewID || item.newId || item));
    }
    const tagsByNewId = context.tags || {};
    const groups = new Map();
    const normCache = new Map();
    const normalizeCached = (value) => {
      const raw = value ?? '';
      let cached = normCache.get(raw);
      if (cached === undefined) {
        cached = normalizeCourseName(raw);
        normCache.set(raw, cached);
      }
      return cached;
    };
    const metaByLecture = new Map();

    for (const course of courses || []) {
      const id = String(course.NewID || '');
      if (!id) continue;
      const derivedName = deriveCourseName(course);
      const teacherRaw = course.Teachers;
      const key = `${normalizeCached(derivedName)}::${normalizeCached(teacherRaw)}`;
      let group = groups.get(key);
      if (!group) {
        group = {
          key,
          name: derivedName,
          teacher: cleanText(teacherRaw) || '教师未记录',
          teachers: new Set(),
          lectures: [],
          lectureCount: 0,
          totalDuration: 0,
          latestStartTime: '',
          earliestStartTime: '',
          cover: '',
          favoriteCount: 0,
          mediaCount: 0,
          downloadCount: 0,
          cacheCount: 0,
          watchedCount: 0,
          startedCount: 0,
          totalSize: 0,
          cacheSize: 0,
          totalProgress: 0,
          tags: new Set(),
          lastPlayedAt: null,
        };
        groups.set(key, group);
      }
      const media = mediaById.get(id) || null;
      const tags = Array.isArray(tagsByNewId[id]) ? tagsByNewId[id] : (media && Array.isArray(media.tags) ? media.tags : []);
      const favorite = favoriteSet.has(id) || Boolean(media && media.favorite);
      const lecture = {
        ...course,
        media,
        favorite,
        tags,
      };
      const rawStart = course.StartTime ?? course.startTime;
      metaByLecture.set(lecture, {
        id,
        date: sessionDateFromRaw(rawStart),
        startMs: startTimeValueFromRaw(rawStart),
      });
      group.lectures.push(lecture);
      group.lectureCount += 1;
      group.totalDuration += Number(course.Duration) || 0;
      const teachersClean = cleanText(teacherRaw);
      if (teachersClean) {
        const parts = teachersClean.split(/[、,，;；]/);
        for (let i = 0; i < parts.length; i += 1) {
          const trimmedTeacher = parts[i].trim();
          if (trimmedTeacher) group.teachers.add(trimmedTeacher);
        }
      }
      const start = String(course.StartTime || '');
      if (start && (!group.latestStartTime || start > group.latestStartTime)) {
        group.latestStartTime = start;
        if (course.Cover) group.cover = course.Cover;
      }
      if (start && (!group.earliestStartTime || start < group.earliestStartTime)) group.earliestStartTime = start;
      if (favorite) group.favoriteCount += 1;
      if (media) {
        group.mediaCount += 1;
        if (media.local) group.downloadCount += 1;
        if (media.cached) group.cacheCount += 1;
        group.totalSize += Number(media.localSize || 0);
        group.cacheSize += Number(media.cacheSize || 0);
        const ratio = playbackRatio(media);
        group.totalProgress += ratio;
        if (ratio > 0.01) group.startedCount += 1;
        if (isWatched(media)) group.watchedCount += 1;
        if (media.lastPlayedAt && (!group.lastPlayedAt || media.lastPlayedAt > group.lastPlayedAt)) {
          group.lastPlayedAt = media.lastPlayedAt;
        }
      }
      for (let i = 0; i < tags.length; i += 1) group.tags.add(tags[i]);
    }

    const result = [];
    for (const group of groups.values()) {
      const sortedDesc = group.lectures.slice().sort((a, b) => metaByLecture.get(b).startMs - metaByLecture.get(a).startMs);
      const sessions = buildSessionsForGroup(group.key, group.lectures, metaByLecture);
      result.push({
        ...group,
        teachers: [...group.teachers],
        tags: [...group.tags].sort(compareZh),
        progress: group.lectureCount > 0 ? group.totalProgress / group.lectureCount : 0,
        lectures: sortedDesc,
        sessions,
      });
    }
    return result.sort((a, b) => {
      if (a.latestStartTime !== b.latestStartTime) return a.latestStartTime < b.latestStartTime ? 1 : -1;
      return compareZh(a.name, b.name);
    });
  }

  function selectLectures({
    groups = [],
    scope = 'lecture',
    courseKey: targetCourseKey = null,
    sessionKey: targetSessionKey = null,
    date = null,
    startDate = null,
    endDate = null,
    lectureIds = null,
  } = {}) {
    const selected = new Map();
    const add = (lecture) => {
      if (!lecture) return;
      const id = String(lecture.NewID || lecture.lectureId || lecture.id || '');
      if (!id || selected.has(id)) return;
      selected.set(id, lecture);
    };
    const idSet = Array.isArray(lectureIds)
      ? new Set(lectureIds.map((id) => String(id)))
      : (lectureIds instanceof Set ? new Set([...lectureIds].map((id) => String(id))) : null);
    const normalizedCourseKey = targetCourseKey ? String(targetCourseKey) : null;
    const normalizedSessionKey = targetSessionKey ? String(targetSessionKey) : null;
    const normalizedDate = date ? cleanText(date) : null;
    const rangeStart = startDate ? cleanText(startDate) : null;
    const rangeEnd = endDate ? cleanText(endDate) : null;

    for (const group of groups || []) {
      const groupKey = group?.key || '';
      const lectures = Array.isArray(group?.lectures) ? group.lectures : [];
      const sessions = Array.isArray(group?.sessions) ? group.sessions : null;

      if (scope === 'all') {
        for (const lecture of lectures) add(lecture);
        continue;
      }
      if (scope === 'course') {
        if (normalizedCourseKey && groupKey === normalizedCourseKey) {
          for (const lecture of lectures) add(lecture);
        }
        continue;
      }
      if (scope === 'session') {
        if (sessions) {
          for (const session of sessions) {
            const matchKey = normalizedSessionKey && session.sessionKey === normalizedSessionKey;
            const matchDateCourse = !normalizedSessionKey
              && normalizedDate
              && session.date === normalizedDate
              && (!normalizedCourseKey || session.courseKey === normalizedCourseKey);
            if (matchKey || matchDateCourse) {
              for (const lecture of session.lectures || []) add(lecture);
            }
          }
        } else {
          for (const lecture of lectures) {
            const key = sessionKey(lecture);
            const d = sessionDate(lecture);
            if ((normalizedSessionKey && key === normalizedSessionKey)
              || (!normalizedSessionKey && normalizedDate && d === normalizedDate
                && (!normalizedCourseKey || courseKey(lecture) === normalizedCourseKey))) {
              add(lecture);
            }
          }
        }
        continue;
      }
      if (scope === 'dateRange') {
        if (normalizedCourseKey && groupKey !== normalizedCourseKey) continue;
        for (const lecture of lectures) {
          const d = sessionDate(lecture);
          if ((rangeStart || rangeEnd) && d === 'undated') continue;
          if (rangeStart && d < rangeStart) continue;
          if (rangeEnd && d > rangeEnd) continue;
          add(lecture);
        }
        continue;
      }
      // Default: 'lecture'
      if (idSet) {
        for (const lecture of lectures) {
          if (idSet.has(String(lecture.NewID || ''))) add(lecture);
        }
      }
    }

    return [...selected.values()].sort(compareLecturesAsc);
  }

  return {
    cleanText,
    normalizeCourseName,
    deriveCourseName,
    courseKey,
    sessionDate,
    sessionKey,
    playbackRatio,
    isWatched,
    groupCourses,
    selectLectures,
  };
}));
