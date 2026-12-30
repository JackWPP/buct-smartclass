'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');

const COURSE_FIELDS = [
  'NewID', 'VideoID', 'Title', 'CourseName', 'CourseID', 'Teachers', 'StartTime', 'StopTime',
  'Duration', 'VideoViewTimes', 'LiveViewTimes', 'Cover', 'CourseImageUri', 'ClassRoomName',
  'TeachingBuildingName', 'Tags', 'CloudVod', 'HasCaptions', 'ScheduleID',
];
const SCOPE_TYPES = new Set(['course', 'lecture', 'group']);

function nowIso() {
  return new Date().toISOString();
}

function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function normalizeTag(raw) {
  const tag = cleanText(raw).replace(/^#+/, '').trim();
  if (!tag) throw new Error('标签不能为空。');
  if (tag.length > 24) throw new Error('单个标签最多 24 个字符。');
  if (/[\u0000-\u001f\u007f]/.test(tag)) throw new Error('标签包含无效控制字符。');
  return tag;
}

function validateScope(scopeType, scopeId) {
  if (!SCOPE_TYPES.has(scopeType)) throw new Error('标签或收藏的作用域无效。');
  const id = String(scopeId || '').trim();
  if (!id) throw new Error('缺少作用域对象 ID。');
  return { scopeType, scopeId: id };
}

function sanitizeCourse(course = {}) {
  const result = {};
  for (const field of COURSE_FIELDS) {
    if (course[field] === undefined || course[field] === null) continue;
    result[field] = typeof course[field] === 'number' || typeof course[field] === 'boolean'
      ? course[field]
      : cleanText(course[field]);
  }
  if (result.NewID !== undefined) result.NewID = String(result.NewID);
  return result;
}

function parseJson(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function json(value) {
  return JSON.stringify(value === undefined ? null : value);
}

const dataDir = path.resolve(workerData.dataDir);
fs.mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, 'content.db'));
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA busy_timeout = 5000');
db.exec('PRAGMA synchronous = NORMAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS courses (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS catalog (
    position INTEGER PRIMARY KEY,
    course_id TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tags (
    scope_type TEXT NOT NULL,
    scope_id TEXT NOT NULL,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (scope_type, scope_id, name_key)
  );
  CREATE TABLE IF NOT EXISTS favorites (
    scope_type TEXT NOT NULL,
    scope_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (scope_type, scope_id)
  );
  CREATE TABLE IF NOT EXISTS playback (
    lecture_id TEXT NOT NULL,
    asset_key TEXT NOT NULL,
    position_ms INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    playback_rate REAL NOT NULL DEFAULT 1,
    completed INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (lecture_id, asset_key)
  );
  CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    lecture_id TEXT NOT NULL,
    asset_key TEXT NOT NULL DEFAULT 'default',
    position_ms INTEGER NOT NULL DEFAULT 0,
    body TEXT NOT NULL DEFAULT '',
    draft INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  );
  CREATE INDEX IF NOT EXISTS notes_by_lecture ON notes(lecture_id, deleted_at, position_ms);
  CREATE TABLE IF NOT EXISTS screenshots (
    id TEXT PRIMARY KEY,
    lecture_id TEXT NOT NULL,
    asset_key TEXT NOT NULL DEFAULT 'default',
    position_ms INTEGER NOT NULL DEFAULT 0,
    file_path TEXT NOT NULL,
    width INTEGER,
    height INTEGER,
    note_id TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS screenshots_by_lecture ON screenshots(lecture_id, position_ms);
  CREATE TABLE IF NOT EXISTS media_assets (
    asset_key TEXT PRIMARY KEY,
    lecture_id TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'auto',
    title TEXT,
    duration REAL,
    parts TEXT NOT NULL,
    total_bytes INTEGER NOT NULL DEFAULT 0,
    content_digest TEXT,
    state TEXT NOT NULL DEFAULT 'ready',
    pinned INTEGER NOT NULL DEFAULT 0,
    exported_path TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS media_chunks (
    asset_key TEXT NOT NULL,
    part_index INTEGER NOT NULL,
    chunk_index INTEGER NOT NULL,
    bytes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (asset_key, part_index, chunk_index),
    FOREIGN KEY (asset_key) REFERENCES media_assets(asset_key) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS ai_jobs (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    subject_id TEXT,
    stage TEXT,
    state TEXT,
    progress REAL DEFAULT 0,
    input_fingerprint TEXT,
    config_fingerprint TEXT,
    payload TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ai_states (
    key TEXT PRIMARY KEY,
    kind TEXT,
    subject_id TEXT,
    fingerprint TEXT,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS legacy_download_tasks (
    kind TEXT NOT NULL,
    task_id TEXT NOT NULL,
    data TEXT NOT NULL,
    imported_at TEXT NOT NULL,
    PRIMARY KEY (kind, task_id)
  );
`);

function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw error;
  }
}

function legacyFile(name) {
  const target = path.join(dataDir, name);
  return fs.existsSync(target) ? target : null;
}

function readLegacyJson(name) {
  const target = legacyFile(name);
  if (!target) return null;
  try {
    return JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch {
    return null;
  }
}

function backupLegacyFiles() {
  const names = ['favorites.json', 'downloads.json', 'cache-tasks.json', 'media-library.json'];
  const files = names.map(legacyFile).filter(Boolean);
  if (!files.length) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const directory = path.join(dataDir, 'migration-backup', stamp);
  fs.mkdirSync(directory, { recursive: true });
  for (const source of files) {
    fs.copyFileSync(source, path.join(directory, path.basename(source)));
  }
}

const legacyMarker = db.prepare('SELECT value FROM meta WHERE key = ?').get('legacy_migration_v1');
if (!legacyMarker) {
  backupLegacyFiles();
  const migration = readLegacyJson('media-library.json');
  const favorites = readLegacyJson('favorites.json');
  const downloads = readLegacyJson('downloads.json');
  const cacheTasks = readLegacyJson('cache-tasks.json');
  transaction(() => {
    if (migration && typeof migration === 'object') {
      if (Array.isArray(migration.catalog)) {
        const courses = migration.catalog.map(sanitizeCourse).filter((course) => course.NewID);
        db.prepare('DELETE FROM catalog').run();
        const insert = db.prepare('INSERT OR REPLACE INTO catalog(position, course_id) VALUES (?, ?)');
        const upsert = db.prepare(`
          INSERT INTO courses(id, data, updated_at) VALUES (?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
        `);
        courses.forEach((course, index) => {
          insert.run(index, course.NewID);
          upsert.run(course.NewID, json(course), nowIso());
        });
      }
      if (migration.courses && typeof migration.courses === 'object') {
        for (const raw of Object.values(migration.courses)) {
          const course = sanitizeCourse(raw);
          if (course.NewID) {
            db.prepare(`
              INSERT INTO courses(id, data, updated_at) VALUES (?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
            `).run(course.NewID, json(course), nowIso());
          }
        }
      }
      if (migration.tags && typeof migration.tags === 'object') {
        const insertTag = db.prepare(`
          INSERT OR IGNORE INTO tags(scope_type, scope_id, name, name_key, created_at)
          VALUES ('lecture', ?, ?, ?, ?)
        `);
        for (const [scopeId, tags] of Object.entries(migration.tags)) {
          if (!Array.isArray(tags)) continue;
          for (const raw of tags.slice(0, 20)) {
            try {
              const tag = normalizeTag(raw);
              insertTag.run(String(scopeId), tag, tag.toLocaleLowerCase('zh-CN'), nowIso());
            } catch { /* skip malformed legacy tag */ }
          }
        }
      }
      if (migration.playback && typeof migration.playback === 'object') {
        const insertPlayback = db.prepare(`
          INSERT OR REPLACE INTO playback(lecture_id, asset_key, position_ms, duration_ms, playback_rate, completed, updated_at)
          VALUES (?, 'default', ?, ?, ?, ?, ?)
        `);
        for (const [lectureId, entry] of Object.entries(migration.playback)) {
          if (!entry || typeof entry !== 'object') continue;
          const position = Math.max(0, Number(entry.position) || 0);
          const duration = Math.max(0, Number(entry.duration) || 0);
          const rate = Math.max(0.25, Math.min(4, Number(entry.playbackRate) || 1));
          insertPlayback.run(
            String(lectureId),
            Math.round(position * 1000),
            Math.round(duration * 1000),
            rate,
            entry.completed ? 1 : 0,
            entry.lastPlayedAt || nowIso(),
          );
        }
      }
    }
    if (Array.isArray(favorites)) {
      const insert = db.prepare('INSERT OR IGNORE INTO favorites(scope_type, scope_id, created_at) VALUES (?, ?, ?)');
      for (const entry of favorites) {
        const id = typeof entry === 'string' ? entry : entry && (entry.NewID || entry.newId || entry.id);
        if (id) insert.run('course', String(id), entry?.FavoritedAt || nowIso());
      }
    }
    const legacyTask = db.prepare('INSERT OR REPLACE INTO legacy_download_tasks(kind, task_id, data, imported_at) VALUES (?, ?, ?, ?)');
    for (const [kind, list] of [['download', downloads], ['cache', cacheTasks]]) {
      if (!Array.isArray(list)) continue;
      for (const task of list) {
        const id = task && (task.id || task.taskId);
        if (id) legacyTask.run(kind, String(id), json(task), nowIso());
      }
    }
    db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)').run('legacy_migration_v1', nowIso());
  });
}

function tagRows(scopeType, scopeId = null) {
  if (scopeId == null) {
    return db.prepare('SELECT scope_type, scope_id, name, created_at FROM tags WHERE scope_type = ? ORDER BY scope_id, name_key')
      .all(scopeType).map((row) => ({
        scopeType: row.scope_type,
        scopeId: row.scope_id,
        tag: row.name,
        createdAt: row.created_at,
      }));
  }
  return db.prepare('SELECT name FROM tags WHERE scope_type = ? AND scope_id = ? ORDER BY name_key')
    .all(scopeType, String(scopeId)).map((row) => row.name);
}

const methods = {
  close() {
    db.close();
    setImmediate(() => process.exit(0));
    return true;
  },
  listTags(scopeType, scopeId) {
    if (!SCOPE_TYPES.has(scopeType)) throw new Error('标签作用域无效。');
    return tagRows(scopeType, scopeId);
  },
  listAllTags() {
    const rows = db.prepare('SELECT name, MIN(created_at) AS created_at FROM tags GROUP BY name_key, name ORDER BY name_key').all();
    return rows.map((row) => ({ tag: row.name, createdAt: row.created_at }));
  },
  addTag({ scopeType, scopeId, tag } = {}) {
    const scope = validateScope(scopeType, scopeId);
    const name = normalizeTag(tag);
    const key = name.toLocaleLowerCase('zh-CN');
    return transaction(() => {
      const existing = db.prepare('SELECT COUNT(*) AS count FROM tags WHERE scope_type = ? AND scope_id = ?')
        .get(scope.scopeType, scope.scopeId).count;
      const duplicate = db.prepare('SELECT 1 AS found FROM tags WHERE scope_type = ? AND scope_id = ? AND name_key = ?')
        .get(scope.scopeType, scope.scopeId, key);
      if (!duplicate) {
        if (existing >= 20) throw new Error('每个对象最多添加 20 个标签。');
        db.prepare('INSERT INTO tags(scope_type, scope_id, name, name_key, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(scope.scopeType, scope.scopeId, name, key, nowIso());
      }
      return tagRows(scope.scopeType, scope.scopeId);
    });
  },
  removeTag({ scopeType, scopeId, tag } = {}) {
    const scope = validateScope(scopeType, scopeId);
    const key = cleanText(tag).replace(/^#+/, '').trim().toLocaleLowerCase('zh-CN');
    db.prepare('DELETE FROM tags WHERE scope_type = ? AND scope_id = ? AND name_key = ?')
      .run(scope.scopeType, scope.scopeId, key);
    return tagRows(scope.scopeType, scope.scopeId);
  },
  listFavorites(scopeType = null) {
    const rows = scopeType
      ? db.prepare('SELECT scope_type, scope_id, created_at FROM favorites WHERE scope_type = ? ORDER BY created_at DESC').all(scopeType)
      : db.prepare('SELECT scope_type, scope_id, created_at FROM favorites ORDER BY created_at DESC').all();
    return rows.map((row) => ({ scopeType: row.scope_type, scopeId: row.scope_id, createdAt: row.created_at }));
  },
  toggleFavorite({ scopeType, scopeId } = {}) {
    const scope = validateScope(scopeType, scopeId);
    return transaction(() => {
      const existing = db.prepare('SELECT 1 AS found FROM favorites WHERE scope_type = ? AND scope_id = ?')
        .get(scope.scopeType, scope.scopeId);
      if (existing) {
        db.prepare('DELETE FROM favorites WHERE scope_type = ? AND scope_id = ?').run(scope.scopeType, scope.scopeId);
        return { favorite: false };
      }
      db.prepare('INSERT INTO favorites(scope_type, scope_id, created_at) VALUES (?, ?, ?)')
        .run(scope.scopeType, scope.scopeId, nowIso());
      return { favorite: true };
    });
  },
  replaceCatalog(courses = []) {
    const list = [];
    const seen = new Set();
    for (const raw of Array.isArray(courses) ? courses : []) {
      const course = sanitizeCourse(raw);
      if (!course.NewID || seen.has(course.NewID)) continue;
      seen.add(course.NewID);
      list.push(course);
    }
    transaction(() => {
      db.prepare('DELETE FROM catalog').run();
      const insertCatalog = db.prepare('INSERT INTO catalog(position, course_id) VALUES (?, ?)');
      const upsertCourse = db.prepare(`
        INSERT INTO courses(id, data, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
      `);
      list.forEach((course, index) => {
        insertCatalog.run(index, course.NewID);
        upsertCourse.run(course.NewID, json(course), nowIso());
      });
    });
    return list;
  },
  getCatalog() {
    const rows = db.prepare(`
      SELECT c.data FROM catalog AS cat JOIN courses AS c ON c.id = cat.course_id ORDER BY cat.position
    `).all();
    return rows.map((row) => parseJson(row.data, null)).filter(Boolean);
  },
  upsertCourse(raw = {}) {
    const course = sanitizeCourse(raw);
    if (!course.NewID) throw new Error('课程缺少 NewID。');
    db.prepare(`
      INSERT INTO courses(id, data, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
    `).run(course.NewID, json(course), nowIso());
    return course;
  },
  getCourse(id) {
    const row = db.prepare('SELECT data FROM courses WHERE id = ?').get(String(id || ''));
    return row ? parseJson(row.data, null) : null;
  },
  getCourseMap(ids = []) {
    const map = {};
    for (const id of ids || []) {
      const course = methods.getCourse(id);
      if (course) map[String(id)] = course;
    }
    return map;
  },
  getPlayback({ lectureId, assetKey = 'default' } = {}) {
    const id = String(lectureId || '');
    if (!id) throw new Error('缺少录播 NewID。');
    const row = db.prepare('SELECT * FROM playback WHERE lecture_id = ? AND asset_key = ?').get(id, String(assetKey || 'default'));
    if (!row) {
      return {
        lectureId: id,
        assetKey: String(assetKey || 'default'),
        positionMs: 0,
        durationMs: 0,
        playbackRate: 1,
        completed: false,
        updatedAt: null,
      };
    }
    return {
      lectureId: row.lecture_id,
      assetKey: row.asset_key,
      positionMs: row.position_ms,
      durationMs: row.duration_ms,
      playbackRate: row.playback_rate,
      completed: Boolean(row.completed),
      updatedAt: row.updated_at,
    };
  },
  updatePlayback({ lectureId, assetKey = 'default', positionMs, durationMs, playbackRate, completed } = {}) {
    const id = String(lectureId || '');
    if (!id) throw new Error('缺少录播 NewID。');
    const previous = methods.getPlayback({ lectureId: id, assetKey });
    const duration = Math.max(0, Number(durationMs ?? previous.durationMs) || 0);
    let position = Math.max(0, Number(positionMs ?? previous.positionMs) || 0);
    if (duration > 0) position = Math.min(position, duration);
    const rate = Math.max(0.25, Math.min(4, Number(playbackRate ?? previous.playbackRate) || 1));
    const done = completed !== undefined ? Boolean(completed) : (duration > 0 && position >= duration * 0.985);
    db.prepare(`
      INSERT INTO playback(lecture_id, asset_key, position_ms, duration_ms, playback_rate, completed, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(lecture_id, asset_key) DO UPDATE SET
        position_ms = excluded.position_ms,
        duration_ms = excluded.duration_ms,
        playback_rate = excluded.playback_rate,
        completed = excluded.completed,
        updated_at = excluded.updated_at
    `).run(id, String(assetKey || 'default'), Math.round(position), Math.round(duration), rate, done ? 1 : 0, nowIso());
    return methods.getPlayback({ lectureId: id, assetKey });
  },
  listNotebook() {
    return db.prepare(`SELECT id, lecture_id AS lectureId, position_ms AS positionMs, body
      FROM notes WHERE deleted_at IS NULL AND draft = 0 ORDER BY updated_at DESC`).all();
  },
  listNotes(lectureId, { includeDeleted = false } = {}) {
    const id = String(lectureId || '');
    const rows = includeDeleted
      ? db.prepare('SELECT * FROM notes WHERE lecture_id = ? ORDER BY position_ms, created_at').all(id)
      : db.prepare('SELECT * FROM notes WHERE lecture_id = ? AND deleted_at IS NULL ORDER BY position_ms, created_at').all(id);
    return rows.map((row) => ({
      id: row.id,
      lectureId: row.lecture_id,
      assetKey: row.asset_key,
      positionMs: row.position_ms,
      body: row.body,
      draft: Boolean(row.draft),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      deletedAt: row.deleted_at,
    }));
  },
  createNote({ lectureId, assetKey = 'default', positionMs = 0, body = '', draft = true } = {}) {
    const id = String(lectureId || '');
    if (!id) throw new Error('缺少录播 NewID。');
    const text = String(body ?? '');
    if (text.length > 100000) throw new Error('单条笔记过长（最多 100000 字符）。');
    const noteId = crypto.randomUUID();
    const createdAt = nowIso();
    db.prepare(`
      INSERT INTO notes(id, lecture_id, asset_key, position_ms, body, draft, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(noteId, id, String(assetKey || 'default'), Math.max(0, Math.round(Number(positionMs) || 0)), text, draft ? 1 : 0, createdAt, createdAt);
    return methods.listNotes(id).find((note) => note.id === noteId);
  },
  updateNote(id, patch = {}) {
    const row = db.prepare('SELECT * FROM notes WHERE id = ?').get(String(id || ''));
    if (!row) throw new Error('笔记不存在。');
    const body = patch.body !== undefined ? String(patch.body ?? '') : row.body;
    if (body.length > 100000) throw new Error('单条笔记过长（最多 100000 字符）。');
    const position = patch.positionMs !== undefined ? Math.max(0, Math.round(Number(patch.positionMs) || 0)) : row.position_ms;
    const draft = patch.draft !== undefined ? (patch.draft ? 1 : 0) : row.draft;
    db.prepare('UPDATE notes SET body = ?, position_ms = ?, draft = ?, updated_at = ? WHERE id = ?')
      .run(body, position, draft, nowIso(), String(id));
    return methods.listNotes(row.lecture_id, { includeDeleted: true }).find((note) => note.id === String(id));
  },
  deleteNote(id) {
    return transaction(() => {
      const row = db.prepare('SELECT lecture_id FROM notes WHERE id = ?').get(String(id || ''));
      if (!row) return false;
      const stamp = nowIso();
      db.prepare('UPDATE notes SET deleted_at = ?, updated_at = ? WHERE id = ?').run(stamp, stamp, String(id));
      db.prepare('UPDATE screenshots SET note_id = NULL WHERE note_id = ?').run(String(id));
      return true;
    });
  },
  listScreenshots(lectureId) {
    return db.prepare('SELECT * FROM screenshots WHERE lecture_id = ? ORDER BY position_ms, created_at')
      .all(String(lectureId || '')).map((row) => ({
        id: row.id,
        lectureId: row.lecture_id,
        assetKey: row.asset_key,
        positionMs: row.position_ms,
        filePath: row.file_path,
        width: row.width,
        height: row.height,
        noteId: row.note_id,
        createdAt: row.created_at,
      }));
  },
  getScreenshot(id) {
    const row = db.prepare('SELECT * FROM screenshots WHERE id = ?').get(String(id || ''));
    if (!row) return null;
    return {
      id: row.id,
      lectureId: row.lecture_id,
      assetKey: row.asset_key,
      positionMs: row.position_ms,
      filePath: row.file_path,
      width: row.width,
      height: row.height,
      noteId: row.note_id,
      createdAt: row.created_at,
    };
  },
  addScreenshot({ lectureId, assetKey = 'default', positionMs = 0, filePath, width = null, height = null, noteId = null } = {}) {
    if (!lectureId) throw new Error('缺少录播 NewID。');
    if (!filePath) throw new Error('缺少截图文件路径。');
    const id = crypto.randomUUID();
    db.prepare(`
      INSERT INTO screenshots(id, lecture_id, asset_key, position_ms, file_path, width, height, note_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, String(lectureId), String(assetKey || 'default'), Math.max(0, Math.round(Number(positionMs) || 0)),
      String(filePath), width == null ? null : Math.round(Number(width) || 0), height == null ? null : Math.round(Number(height) || 0),
      noteId || null, nowIso());
    return methods.listScreenshots(lectureId).find((shot) => shot.id === id);
  },
  deleteScreenshot(id) {
    const row = db.prepare('SELECT lecture_id FROM screenshots WHERE id = ?').get(String(id || ''));
    if (!row) return null;
    db.prepare('DELETE FROM screenshots WHERE id = ?').run(String(id));
    return { id: String(id), lectureId: row.lecture_id };
  },
  _assetFromRow(row) {
    if (!row) return null;
    return {
      assetKey: row.asset_key,
      lectureId: row.lecture_id,
      mode: row.mode,
      title: row.title,
      duration: row.duration,
      parts: parseJson(row.parts, []),
      totalBytes: row.total_bytes,
      contentDigest: row.content_digest,
      state: row.state,
      pinned: Boolean(row.pinned),
      exportedPath: row.exported_path,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  },
  upsertMediaAsset(asset = {}) {
    const key = String(asset.assetKey || '');
    if (!key) throw new Error('媒体资源缺少 assetKey。');
    const existing = db.prepare('SELECT * FROM media_assets WHERE asset_key = ?').get(key);
    const now = nowIso();
    const parts = Array.isArray(asset.parts) ? asset.parts : parseJson(asset.parts, []);
    db.prepare(`
      INSERT INTO media_assets(
        asset_key, lecture_id, mode, title, duration, parts, total_bytes, content_digest,
        state, pinned, exported_path, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(asset_key) DO UPDATE SET
        lecture_id = excluded.lecture_id, mode = excluded.mode, title = excluded.title,
        duration = excluded.duration, parts = excluded.parts, total_bytes = excluded.total_bytes,
        content_digest = excluded.content_digest, state = excluded.state, pinned = excluded.pinned,
        exported_path = excluded.exported_path, updated_at = excluded.updated_at
    `).run(
      key,
      String(asset.lectureId || asset.newId || existing?.lecture_id || ''),
      String(asset.mode || existing?.mode || 'auto'),
      asset.title ?? existing?.title ?? null,
      Number(asset.duration ?? existing?.duration ?? 0) || 0,
      json(parts),
      Math.round(Number(asset.totalBytes ?? existing?.total_bytes ?? 0) || 0),
      asset.contentDigest ?? existing?.content_digest ?? null,
      asset.state || existing?.state || 'ready',
      asset.pinned != null ? (asset.pinned ? 1 : 0) : (existing?.pinned || 0),
      asset.exportedPath ?? existing?.exported_path ?? null,
      existing?.created_at || asset.createdAt || now,
      asset.updatedAt || now,
    );
    return methods.getMediaAsset(key);
  },
  getMediaAsset(assetKey) {
    return methods._assetFromRow(db.prepare('SELECT * FROM media_assets WHERE asset_key = ?').get(String(assetKey || '')));
  },
  listMediaAssets() {
    return db.prepare('SELECT * FROM media_assets ORDER BY updated_at DESC').all().map(methods._assetFromRow);
  },
  setMediaAssetState(assetKey, state, patch = {}) {
    const current = methods.getMediaAsset(assetKey);
    if (!current) throw new Error('媒体资源不存在。');
    return methods.upsertMediaAsset({
      ...current,
      ...patch,
      assetKey: current.assetKey,
      state: state ?? current.state,
      updatedAt: patch.updatedAt || nowIso(),
    });
  },
  markChunkComplete(record = {}) {
    const assetKey = String(record.assetKey || '');
    const partIndex = Number(record.partIndex);
    const chunkIndex = Number(record.chunkIndex);
    if (!assetKey || !Number.isInteger(partIndex) || partIndex < 0 || !Number.isInteger(chunkIndex) || chunkIndex < 0) {
      throw new Error('分块记录无效。');
    }
    if (!db.prepare('SELECT 1 AS found FROM media_assets WHERE asset_key = ?').get(assetKey)) {
      throw new Error('媒体资源不存在，不能记录分块。');
    }
    const digest = String(record.sha256 || '');
    if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error('分块摘要无效。');
    db.prepare(`
      INSERT INTO media_chunks(asset_key, part_index, chunk_index, bytes, sha256, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(asset_key, part_index, chunk_index) DO UPDATE SET
        bytes = excluded.bytes, sha256 = excluded.sha256, updated_at = excluded.updated_at
    `).run(assetKey, partIndex, chunkIndex, Math.round(Number(record.bytes) || 0), digest, nowIso());
    return {
      assetKey,
      partIndex,
      chunkIndex,
      bytes: Math.round(Number(record.bytes) || 0),
      sha256: digest,
    };
  },
  listCompletedChunks(assetKey) {
    return db.prepare('SELECT * FROM media_chunks WHERE asset_key = ? ORDER BY part_index, chunk_index')
      .all(String(assetKey || '')).map((row) => ({
        assetKey: row.asset_key,
        partIndex: row.part_index,
        chunkIndex: row.chunk_index,
        bytes: row.bytes,
        sha256: row.sha256,
        updatedAt: row.updated_at,
      }));
  },
  removeMediaAsset(assetKey) {
    const result = db.prepare('DELETE FROM media_assets WHERE asset_key = ?').run(String(assetKey || ''));
    return result.changes > 0;
  },
  listResumableMediaAssets() {
    return methods.listMediaAssets().filter((asset) => asset.state !== 'complete' && asset.state !== 'removed');
  },
  _jobFromRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      kind: row.kind,
      subjectId: row.subject_id,
      stage: row.stage,
      state: row.state,
      progress: row.progress,
      inputFingerprint: row.input_fingerprint,
      configFingerprint: row.config_fingerprint,
      payload: parseJson(row.payload, null),
      error: row.error,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  },
  createAiJob({ id = null, kind, subjectId = null, stage = null, state = 'queued', progress = 0, inputFingerprint = null, configFingerprint = null, payload = null } = {}) {
    if (!kind) throw new Error('AI 任务缺少类型。');
    const jobId = String(id || crypto.randomUUID());
    const now = nowIso();
    db.prepare(`
      INSERT INTO ai_jobs(id, kind, subject_id, stage, state, progress, input_fingerprint, config_fingerprint, payload, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(jobId, String(kind), subjectId == null ? null : String(subjectId), stage, state, Number(progress) || 0,
      inputFingerprint, configFingerprint, payload == null ? null : json(payload), now, now);
    return methods.getAiJob(jobId);
  },
  updateAiJob(id, patch = {}) {
    const current = methods.getAiJob(id);
    if (!current) throw new Error('AI 任务不存在。');
    const next = { ...current, ...patch };
    db.prepare(`
      UPDATE ai_jobs SET stage = ?, state = ?, progress = ?, payload = ?, error = ?, updated_at = ?
      WHERE id = ?
    `).run(next.stage ?? null, next.state ?? null, Number(next.progress) || 0,
      next.payload == null ? null : json(next.payload), next.error ?? null, nowIso(), String(id));
    return methods.getAiJob(id);
  },
  getAiJob(id) {
    return methods._jobFromRow(db.prepare('SELECT * FROM ai_jobs WHERE id = ?').get(String(id || '')));
  },
  listAiJobs({ subjectId = null } = {}) {
    const rows = subjectId == null
      ? db.prepare('SELECT * FROM ai_jobs ORDER BY updated_at DESC').all()
      : db.prepare('SELECT * FROM ai_jobs WHERE subject_id = ? ORDER BY updated_at DESC').all(String(subjectId));
    return rows.map(methods._jobFromRow);
  },
  putAiState({ key, kind = null, subjectId = null, fingerprint = null, data = null } = {}) {
    if (!key) throw new Error('AI 状态缺少 key。');
    const now = nowIso();
    db.prepare(`
      INSERT INTO ai_states(key, kind, subject_id, fingerprint, data, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET kind = excluded.kind, subject_id = excluded.subject_id,
        fingerprint = excluded.fingerprint, data = excluded.data, updated_at = excluded.updated_at
    `).run(String(key), kind, subjectId == null ? null : String(subjectId), fingerprint, json(data), now);
    return methods.getAiState(key);
  },
  getAiState(key) {
    const row = db.prepare('SELECT * FROM ai_states WHERE key = ?').get(String(key || ''));
    if (!row) return null;
    return {
      key: row.key,
      kind: row.kind,
      subjectId: row.subject_id,
      fingerprint: row.fingerprint,
      data: parseJson(row.data, null),
      updatedAt: row.updated_at,
    };
  },
  getLibrarySnapshot() {
    const catalog = methods.getCatalog();
    const courseRows = db.prepare('SELECT id, data FROM courses').all();
    const courses = {};
    for (const row of courseRows) courses[row.id] = parseJson(row.data, null);
    const tags = {};
    for (const row of db.prepare("SELECT scope_id, name FROM tags WHERE scope_type = 'lecture' ORDER BY name_key").all()) {
      if (!tags[row.scope_id]) tags[row.scope_id] = [];
      tags[row.scope_id].push(row.name);
    }
    const playback = {};
    for (const row of db.prepare("SELECT * FROM playback WHERE asset_key = 'default'").all()) {
      playback[row.lecture_id] = {
        position: row.position_ms / 1000,
        duration: row.duration_ms / 1000,
        playbackRate: row.playback_rate,
        completed: Boolean(row.completed),
        lastPlayedAt: row.updated_at,
      };
    }
    return { catalog, courses, tags, playback };
  },
};

parentPort.on('message', (message) => {
  if (!message || message.type !== 'call') return;
  try {
    const method = methods[message.method];
    if (typeof method !== 'function') throw new Error(`内容仓库不支持方法 ${message.method}。`);
    const value = method(...(message.args || []));
    parentPort.postMessage({ type: 'result', id: message.id, ok: true, value });
  } catch (error) {
    parentPort.postMessage({
      type: 'result',
      id: message.id,
      ok: false,
      error: { message: error.message || String(error), code: error.code, stack: error.stack },
    });
  }
});

parentPort.postMessage({ type: 'ready' });
