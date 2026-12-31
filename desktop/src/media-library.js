'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { deriveCourseName } = require('./aggregation');

const zhCollator = typeof Intl !== 'undefined' && typeof Intl.Collator === 'function'
  ? new Intl.Collator('zh-CN')
  : null;

const COURSE_FIELDS = [
  'NewID', 'VideoID', 'Title', 'CourseName', 'CourseID', 'Teachers', 'StartTime', 'StopTime',
  'Duration', 'VideoViewTimes', 'LiveViewTimes', 'Cover', 'CourseImageUri', 'ClassRoomName',
  'TeachingBuildingName', 'Tags', 'CloudVod', 'HasCaptions', 'ScheduleID',
];

function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function isInside(root, candidate) {
  const rootPath = path.resolve(root);
  const targetPath = path.resolve(candidate);
  const relative = path.relative(rootPath, targetPath);
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function safeRemoveInside(root, target) {
  if (!target || !isInside(root, target)) return false;
  try {
    fs.rmSync(path.resolve(target), { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

function sanitizeCourseSnapshot(course = {}) {
  const snapshot = {};
  for (const field of COURSE_FIELDS) {
    if (course[field] === undefined || course[field] === null) continue;
    snapshot[field] = typeof course[field] === 'number' || typeof course[field] === 'boolean'
      ? course[field]
      : cleanText(course[field]);
  }
  if (snapshot.NewID) snapshot.NewID = String(snapshot.NewID);
  return snapshot;
}

function normalizeTag(raw) {
  const tag = cleanText(raw).replace(/^#+/, '').trim();
  if (!tag) throw new Error('标签不能为空。');
  if (tag.length > 24) throw new Error('单个标签最多 24 个字符。');
  if (/[\u0000-\u001f\u007f]/.test(tag)) throw new Error('标签包含无效控制字符。');
  return tag;
}

class MediaLibrary {
  constructor({ dataDir, cacheDir, getFavorites = () => [], repository = null }) {
    if (!dataDir) throw new Error('MediaLibrary 缺少 dataDir。');
    if (!cacheDir) throw new Error('MediaLibrary 缺少 cacheDir。');
    this.dataDir = path.resolve(dataDir);
    this.cacheDir = path.resolve(cacheDir);
    this.statePath = path.join(this.dataDir, 'media-library.json');
    this.getFavorites = getFavorites;
    this.repository = repository;
    this._pending = Promise.resolve();
    this._pendingError = null;
    this._pendingCount = 0;
    this._dirty = false;
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.cacheDir, { recursive: true });
    this.state = repository ? this._defaultState() : this._load();
    this._catalogIndex = null;
  }

  async hydrate() {
    if (!this.repository) return this;
    const snapshot = await this.repository.getLibrarySnapshot();
    this.state = {
      ...this._defaultState(),
      catalog: Array.isArray(snapshot?.catalog) ? snapshot.catalog : [],
      courses: snapshot?.courses && typeof snapshot.courses === 'object' ? snapshot.courses : {},
      tags: snapshot?.tags && typeof snapshot.tags === 'object' ? snapshot.tags : {},
      playback: snapshot?.playback && typeof snapshot.playback === 'object' ? snapshot.playback : {},
    };
    this._catalogIndex = null;
    return this;
  }

  _queue(promise) {
    this._pendingCount += 1;
    this._dirty = true;
    this._pending = this._pending
      .then(() => promise)
      .catch((error) => {
        this._pendingError = error;
      })
      .finally(() => {
        this._pendingCount -= 1;
        if (this._pendingCount <= 0) {
          this._pendingCount = 0;
          this._dirty = false;
        }
      });
  }

  async flush() {
    if (!this._dirty && !this._pendingError) return;
    await this._pending;
    if (this._pendingError) {
      const error = this._pendingError;
      this._pendingError = null;
      throw error;
    }
  }

  _defaultState() {
    return { version: 1, catalog: [], catalogSavedAt: null, courses: {}, tags: {}, playback: {} };
  }

  _load() {
    try {
      if (fs.existsSync(this.statePath)) {
        const raw = JSON.parse(fs.readFileSync(this.statePath, 'utf8'));
        if (raw && typeof raw === 'object') {
          return {
            ...this._defaultState(),
            ...raw,
            catalog: Array.isArray(raw.catalog) ? raw.catalog : [],
            courses: raw.courses && typeof raw.courses === 'object' ? raw.courses : {},
            tags: raw.tags && typeof raw.tags === 'object' ? raw.tags : {},
            playback: raw.playback && typeof raw.playback === 'object' ? raw.playback : {},
          };
        }
      }
    } catch {
      // 状态文件损坏不应阻断启动，退化为空状态并等待下一次保存覆盖。
    }
    return this._defaultState();
  }

  _save() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = `${this.statePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state), 'utf8');
    fs.renameSync(tmp, this.statePath);
  }

  _catalogMap() {
    if (!this._catalogIndex) {
      this._catalogIndex = new Map(this.state.catalog.map((course) => [String(course.NewID), course]));
    }
    return this._catalogIndex;
  }

  setCatalog(courses = []) {
    const list = [];
    const seen = new Set();
    for (const item of courses) {
      const snapshot = sanitizeCourseSnapshot(item);
      if (!snapshot.NewID || seen.has(snapshot.NewID)) continue;
      seen.add(snapshot.NewID);
      list.push(snapshot);
    }
    this.state.catalog = list;
    this.state.catalogSavedAt = new Date().toISOString();
    this._catalogIndex = null;
    if (this.repository) this._queue(this.repository.replaceCatalog(list));
    else this._save();
    return list;
  }

  getCatalog() {
    return this.state.catalog;
  }

  recordCourse(course = {}) {
    const snapshot = sanitizeCourseSnapshot(course);
    const id = snapshot.NewID;
    if (!id) return null;
    const previous = this.state.courses[id] || {};
    this.state.courses[id] = { ...previous, ...snapshot, NewID: id };
    if (this.repository) this._queue(this.repository.upsertCourse(snapshot));
    else this._save();
    return this.state.courses[id];
  }

  getCourse(id) {
    const key = String(id || '');
    if (!key) return null;
    const fromCatalog = this._catalogMap().get(key) || {};
    const stored = this.state.courses[key] || {};
    const merged = { ...fromCatalog, ...stored, NewID: key };
    return merged.Title || merged.CourseName ? merged : null;
  }

  getTags(newId) {
    const tags = this.state.tags[String(newId || '')];
    return Array.isArray(tags) ? [...tags] : [];
  }

  getTagsMap() {
    return Object.fromEntries(Object.entries(this.state.tags).map(([id, tags]) => [id, Array.isArray(tags) ? [...tags] : []]));
  }

  getAllTags() {
    const set = new Set();
    for (const tags of Object.values(this.state.tags)) {
      for (const tag of tags || []) set.add(tag);
    }
    return [...set].sort((a, b) => (zhCollator ? zhCollator.compare(a, b) : a.localeCompare(b, 'zh-CN')));
  }

  addTag(newId, rawTag) {
    const id = String(newId || '');
    if (!id) throw new Error('缺少录播 NewID。');
    const tag = normalizeTag(rawTag);
    const current = this.getTags(id);
    if (current.some((item) => item.toLocaleLowerCase('zh-CN') === tag.toLocaleLowerCase('zh-CN'))) {
      return current;
    }
    if (current.length >= 20) throw new Error('每条录播最多添加 20 个标签。');
    const next = [...current, tag];
    this.state.tags[id] = next;
    if (this.repository) this._queue(this.repository.addTag({ scopeType: 'lecture', scopeId: id, tag }));
    else this._save();
    return next;
  }

  removeTag(newId, rawTag) {
    const id = String(newId || '');
    const tag = cleanText(rawTag);
    const current = this.getTags(id);
    const next = current.filter((item) => item.toLocaleLowerCase('zh-CN') !== tag.toLocaleLowerCase('zh-CN'));
    if (next.length === current.length) return current;
    if (next.length) this.state.tags[id] = next;
    else delete this.state.tags[id];
    if (this.repository) this._queue(this.repository.removeTag({ scopeType: 'lecture', scopeId: id, tag }));
    else this._save();
    return next;
  }

  getPlayback(newId) {
    const value = this.state.playback[String(newId || '')];
    if (!value || typeof value !== 'object') {
      return { position: 0, duration: 0, playbackRate: 1, completed: false, lastPlayedAt: null };
    }
    return {
      position: Math.max(0, Number(value.position) || 0),
      duration: Math.max(0, Number(value.duration) || 0),
      playbackRate: Math.max(0.25, Math.min(4, Number(value.playbackRate) || 1)),
      completed: Boolean(value.completed),
      lastPlayedAt: value.lastPlayedAt || null,
    };
  }

  updatePlayback(patch = {}) {
    const id = String(patch.newId || '');
    if (!id) throw new Error('缺少录播 NewID。');
    const previous = this.getPlayback(id);
    const duration = Math.max(0, Number(patch.duration ?? previous.duration) || 0);
    let position = Math.max(0, Number(patch.position ?? previous.position) || 0);
    if (duration > 0) position = Math.min(position, duration);
    const playbackRate = Math.max(0.25, Math.min(4, Number(patch.playbackRate ?? previous.playbackRate) || 1));
    const completed = patch.completed !== undefined
      ? Boolean(patch.completed)
      : (duration > 0 && position >= duration * 0.985);
    if (completed && duration > 0) position = duration;
    const next = {
      position,
      duration,
      playbackRate,
      completed,
      lastPlayedAt: new Date().toISOString(),
    };
    this.state.playback[id] = next;
    if (this.repository) {
      this._queue(this.repository.updatePlayback({
        lectureId: id,
        assetKey: 'default',
        positionMs: Math.round(next.position * 1000),
        durationMs: Math.round(next.duration * 1000),
        playbackRate: next.playbackRate,
        completed: next.completed,
      }));
    } else this._save();
    return next;
  }

  _sourceFromTask(task, kind) {
    if (!task || task.state !== 'completed' || !task.newId) return null;
    const filePath = task.primary || (Array.isArray(task.files) ? task.files[0] : null);
    if (!filePath) return null;
    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch {
      return null;
    }
    if (!stat.isFile() || stat.size <= 0) return null;
    if (kind === 'cache' && !isInside(this.cacheDir, filePath) && !isInside(this.cacheDir, task.workDir || '')) {
      return null;
    }
    return {
      source: kind,
      taskId: task.id,
      newId: String(task.newId),
      filePath,
      size: stat.size,
      duration: Number(task.duration) || 0,
      mode: task.mode || 'auto',
      trackLabel: task.trackLabel || task.mode || 'auto',
      completedAt: task.completedAt || task.updatedAt || null,
      workDir: task.workDir || null,
      files: Array.isArray(task.files) ? [...task.files] : [filePath],
      course: task.course ? sanitizeCourseSnapshot(task.course) : null,
      title: task.title || '',
      teacher: task.teacher || '',
    };
  }

  _collect(tasks, cacheTasks) {
    const byNewId = new Map();
    const add = (task, kind) => {
      const source = this._sourceFromTask(task, kind);
      if (!source) return;
      let list = byNewId.get(source.newId);
      if (!list) {
        list = [];
        byNewId.set(source.newId, list);
      }
      list.push(source);
    };
    for (const task of tasks || []) add(task, 'download');
    for (const task of cacheTasks || []) add(task, 'cache');
    return byNewId;
  }

  _collectIndexed(tasks, cacheTasks) {
    const byNewId = new Map();
    const add = (task, kind) => {
      const source = this._sourceFromTask(task, kind);
      if (!source) return;
      let bucket = byNewId.get(source.newId);
      if (!bucket) {
        bucket = { sources: [], downloadSource: null, cacheSource: null };
        byNewId.set(source.newId, bucket);
      }
      bucket.sources.push(source);
      if (kind === 'download' && !bucket.downloadSource) bucket.downloadSource = source;
      else if (kind === 'cache' && !bucket.cacheSource) bucket.cacheSource = source;
    };
    for (const task of tasks || []) add(task, 'download');
    for (const task of cacheTasks || []) add(task, 'cache');
    return byNewId;
  }

  _normalizePlayback(value) {
    if (!value || typeof value !== 'object') {
      return { position: 0, duration: 0, playbackRate: 1, completed: false, lastPlayedAt: null };
    }
    return {
      position: Math.max(0, Number(value.position) || 0),
      duration: Math.max(0, Number(value.duration) || 0),
      playbackRate: Math.max(0.25, Math.min(4, Number(value.playbackRate) || 1)),
      completed: Boolean(value.completed),
      lastPlayedAt: value.lastPlayedAt || null,
    };
  }

  listMedia(tasks = [], cacheTasks = []) {
    const grouped = this._collectIndexed(tasks, cacheTasks);
    if (!grouped.size) return [];
    const favoriteList = this.getFavorites() || [];
    const favorites = new Set();
    for (let i = 0; i < favoriteList.length; i += 1) {
      const item = favoriteList[i];
      favorites.add(String(item.NewID || item.newId || item));
    }
    const catalogMap = this._catalogMap();
    const storedCourses = this.state.courses;
    const tagsByNewId = this.state.tags;
    const playbackByNewId = this.state.playback;
    const items = [];
    for (const [newId, bucket] of grouped) {
      const { sources, downloadSource, cacheSource } = bucket;
      const preferred = downloadSource || cacheSource;
      if (!preferred) continue;
      const fromCatalog = catalogMap.get(newId);
      const fromStored = storedCourses[newId];
      const storedCourse = (fromCatalog || fromStored)
        ? { ...fromCatalog, ...fromStored, NewID: newId }
        : {};
      const hasStoredCourse = Boolean(storedCourse.Title || storedCourse.CourseName);
      const resolvedStored = hasStoredCourse ? storedCourse : {};
      const taskCourse = preferred.course || downloadSource?.course || cacheSource?.course || {};
      const title = resolvedStored.Title || taskCourse.Title || preferred.title || '未命名录播';
      const teacher = resolvedStored.Teachers || taskCourse.Teachers || preferred.teacher || '';
      const course = {
        ...taskCourse,
        ...resolvedStored,
        NewID: newId,
        Title: title,
        Teachers: teacher,
        CourseName: resolvedStored.CourseName || taskCourse.CourseName || deriveCourseName({
          Title: resolvedStored.Title || taskCourse.Title || preferred.title,
          Teachers: resolvedStored.Teachers || taskCourse.Teachers || preferred.teacher,
        }),
      };
      const playback = this._normalizePlayback(playbackByNewId[newId]);
      const rawTags = tagsByNewId[newId];
      const sortKey = String(playback.lastPlayedAt || course.StartTime || '');
      items.push({
        id: newId,
        newId,
        title: course.Title,
        courseName: course.CourseName,
        teacher: course.Teachers,
        startTime: course.StartTime || '',
        duration: Number(course.Duration) || Number(preferred.duration) || playback.duration || 0,
        cover: course.Cover || '',
        course,
        filePath: preferred.filePath,
        size: preferred.size,
        mode: preferred.mode,
        taskId: preferred.taskId,
        local: Boolean(downloadSource),
        cached: Boolean(cacheSource),
        localSize: Number(downloadSource?.size) || 0,
        cacheSize: Number(cacheSource?.size) || 0,
        localTaskId: downloadSource?.taskId || null,
        cacheTaskId: cacheSource?.taskId || null,
        sources: sources.map((item) => ({
          source: item.source,
          taskId: item.taskId,
          filePath: item.filePath,
          size: item.size,
          mode: item.mode,
          completedAt: item.completedAt,
        })),
        tags: Array.isArray(rawTags) ? [...rawTags] : [],
        favorite: favorites.has(newId),
        position: playback.position,
        completed: playback.completed,
        playbackRate: playback.playbackRate,
        lastPlayedAt: playback.lastPlayedAt,
        completedAt: preferred.completedAt,
        _sortKey: sortKey,
      });
    }
    items.sort((a, b) => (b._sortKey < a._sortKey ? -1 : (b._sortKey > a._sortKey ? 1 : 0)));
    for (let i = 0; i < items.length; i += 1) delete items[i]._sortKey;
    return items;
  }

  getPlayableSource(newId, tasks = [], cacheTasks = []) {
    const targetId = String(newId);
    const matchingDownloads = (tasks || []).filter((task) => task && String(task.newId) === targetId);
    const matchingCaches = (cacheTasks || []).filter((task) => task && String(task.newId) === targetId);
    if (!matchingDownloads.length && !matchingCaches.length) return null;
    return this.listMedia(matchingDownloads, matchingCaches)[0] || null;
  }

  getDownloadSource(taskId, tasks) {
    // 同一节录播可能下载了多个机位，只解析用户点选的任务。
    const task = (tasks || []).find((entry) => entry && entry.id === String(taskId || ''));
    return task ? this.getPlayableSource(task.newId, [task]) : null;
  }

  removeCacheTask(task) {
    if (!task) return false;
    let removed = false;
    if (task.primary && isInside(this.cacheDir, task.primary)) {
      try {
        fs.rmSync(task.primary, { force: true });
        removed = true;
      } catch {
        // ignore
      }
    }
    if (task.workDir && isInside(this.cacheDir, task.workDir)) {
      try {
        fs.rmSync(task.workDir, { recursive: true, force: true });
        removed = true;
      } catch {
        // ignore
      }
    }
    return removed;
  }

  cacheStats(cacheTasks = [], { engineSummary } = {}) {
    let bytes = 0;
    let files = 0;
    for (const task of cacheTasks) {
      if (!task || task.state !== 'completed') continue;
      const target = task.primary || (Array.isArray(task.files) ? task.files[0] : null);
      if (!target || !isInside(this.cacheDir, target)) continue;
      try {
        const stat = fs.statSync(target);
        if (stat.isFile()) {
          bytes += stat.size;
          files += 1;
        }
      } catch {
        // ignore
      }
    }
    if (engineSummary && typeof engineSummary === 'object') {
      const engineBytes = Number(engineSummary.totalBytes) || 0;
      const engineAssets = Number(engineSummary.assetCount) || 0;
      return {
        bytes: engineBytes + bytes,
        files: engineAssets + files,
        legacyBytes: bytes,
        legacyFiles: files,
        engineBytes,
        engineAssets,
        pinnedCount: Number(engineSummary.pinnedCount) || 0,
        exportedCount: Number(engineSummary.exportedCount) || 0,
        ephemeralCount: Number(engineSummary.ephemeralCount) || 0,
        chunkCount: Number(engineSummary.chunkCount) || 0,
        cacheDir: engineSummary.cacheDir || this.cacheDir,
      };
    }
    return { bytes, files };
  }
}

function resolveLocalDownloadSource(mediaLibrary, taskId, newId, tasks) {
  const id = String(taskId);
  const source = mediaLibrary.getDownloadSource(id, tasks);
  if (!source) throw new Error('找不到对应的下载任务媒体文件。');
  if (String(source.newId) !== String(newId)) throw new Error('下载任务与录播不匹配。');
  return { source, assetKey: `download:${id}` };
}

module.exports = {
  MediaLibrary,
  resolveLocalDownloadSource,
  sanitizeCourseSnapshot,
  normalizeTag,
  isInside,
  safeRemoveInside,
};
