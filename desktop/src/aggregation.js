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

  function startTimeValue(course) {
    const value = Date.parse(String(course.StartTime || '').replace(' ', 'T'));
    return Number.isFinite(value) ? value : 0;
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

  function groupCourses(courses = [], context = {}) {
    const mediaById = new Map((context.media || []).map((item) => [String(item.newId), item]));
    const favoriteSet = new Set((context.favorites || []).map((item) => String(item.NewID || item.newId || item)));
    const tagsByNewId = context.tags || {};
    const groups = new Map();

    for (const course of courses || []) {
      const id = String(course.NewID || '');
      if (!id) continue;
      const key = courseKey(course);
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          name: deriveCourseName(course),
          teacher: cleanText(course.Teachers) || '教师未记录',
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
        });
      }
      const group = groups.get(key);
      const media = mediaById.get(id) || null;
      const tags = Array.isArray(tagsByNewId[id]) ? tagsByNewId[id] : (media && Array.isArray(media.tags) ? media.tags : []);
      const favorite = favoriteSet.has(id) || Boolean(media && media.favorite);
      const lecture = {
        ...course,
        media,
        favorite,
        tags,
      };
      group.lectures.push(lecture);
      group.lectureCount += 1;
      group.totalDuration += Number(course.Duration) || 0;
      for (const teacher of cleanText(course.Teachers).split(/[、,，;；]/)) {
        if (teacher.trim()) group.teachers.add(teacher.trim());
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
      for (const tag of tags) group.tags.add(tag);
    }

    return [...groups.values()]
      .map((group) => ({
        ...group,
        teachers: [...group.teachers],
        tags: [...group.tags].sort((a, b) => a.localeCompare(b, 'zh-CN')),
        progress: group.lectureCount > 0 ? group.totalProgress / group.lectureCount : 0,
        lectures: group.lectures.sort((a, b) => startTimeValue(b) - startTimeValue(a)),
      }))
      .sort((a, b) => {
        if (a.latestStartTime !== b.latestStartTime) return a.latestStartTime < b.latestStartTime ? 1 : -1;
        return a.name.localeCompare(b.name, 'zh-CN');
      });
  }

  return {
    cleanText,
    normalizeCourseName,
    deriveCourseName,
    courseKey,
    playbackRatio,
    isWatched,
    groupCourses,
  };
}));
