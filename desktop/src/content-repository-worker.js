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
db.exec('PRAGMA temp_store = MEMORY');
db.exec('PRAGMA cache_size = -16000');

const stmtCache = new Map();
function stmt(sql) {
  let prepared = stmtCache.get(sql);
  if (!prepared) {
    prepared = db.prepare(sql);
    stmtCache.set(sql, prepared);
  }
  return prepared;
}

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
  CREATE INDEX IF NOT EXISTS ai_states_by_updated ON ai_states(updated_at ASC, key ASC);
  CREATE TABLE IF NOT EXISTS ai_tombstones (
    key TEXT PRIMARY KEY,
    kind TEXT,
    subject_id TEXT,
    deleted_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ai_tombstones_by_deleted ON ai_tombstones(deleted_at ASC, key ASC);
  CREATE TABLE IF NOT EXISTS legacy_download_tasks (
    kind TEXT NOT NULL,
    task_id TEXT NOT NULL,
    data TEXT NOT NULL,
    imported_at TEXT NOT NULL,
    PRIMARY KEY (kind, task_id)
  );
  CREATE TABLE IF NOT EXISTS pipeline_jobs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    scope TEXT NOT NULL,
    scope_json TEXT,
    steps_json TEXT NOT NULL,
    options_json TEXT,
    status TEXT NOT NULL DEFAULT 'queued',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT,
    error_message TEXT
  );
  CREATE INDEX IF NOT EXISTS pipeline_jobs_by_status ON pipeline_jobs(status, created_at);
  CREATE TABLE IF NOT EXISTS pipeline_job_items (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL,
    lecture_id TEXT NOT NULL,
    session_key TEXT,
    course_key TEXT,
    title TEXT,
    date TEXT,
    order_index INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'queued',
    current_step TEXT,
    step_states_json TEXT,
    progress REAL NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 3,
    next_retry_at TEXT,
    error_code TEXT,
    error_message TEXT,
    checkpoint_json TEXT,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (job_id) REFERENCES pipeline_jobs(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS pipeline_job_items_by_job ON pipeline_job_items(job_id, order_index);
  CREATE INDEX IF NOT EXISTS pipeline_job_items_by_status ON pipeline_job_items(status, next_retry_at);
  CREATE INDEX IF NOT EXISTS notes_notebook ON notes(deleted_at, draft, updated_at DESC);
  CREATE INDEX IF NOT EXISTS media_assets_by_lecture_state ON media_assets(lecture_id, state);
  CREATE INDEX IF NOT EXISTS media_assets_by_updated ON media_assets(updated_at DESC);
  CREATE INDEX IF NOT EXISTS playback_by_updated ON playback(updated_at DESC);
  CREATE INDEX IF NOT EXISTS favorites_by_scope ON favorites(scope_type, created_at DESC);
  CREATE TABLE IF NOT EXISTS knowledge_docs (
    id TEXT PRIMARY KEY,
    scope_type TEXT NOT NULL CHECK(scope_type IN ('meeting','session','day','week','unit','course')),
    scope_key TEXT NOT NULL,
    course_key TEXT NOT NULL,
    course_name TEXT NOT NULL,
    title TEXT NOT NULL,
    date_range TEXT NOT NULL,
    lecture_ids_json TEXT NOT NULL,
    doc_json TEXT NOT NULL,
    markdown TEXT NOT NULL,
    vault_path TEXT NOT NULL,
    engine TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS knowledge_by_course ON knowledge_docs(course_key, scope_type, scope_key);
  CREATE INDEX IF NOT EXISTS knowledge_by_updated ON knowledge_docs(updated_at DESC);
`);

// Idempotent column migration for media_assets.retention
const mediaAssetCols = db.prepare('PRAGMA table_info(media_assets)').all();
if (!mediaAssetCols.some((col) => col.name === 'retention')) {
  db.exec("ALTER TABLE media_assets ADD COLUMN retention TEXT NOT NULL DEFAULT 'ephemeral'");
  db.exec("UPDATE media_assets SET retention = 'pinned' WHERE pinned = 1");
  db.exec("UPDATE media_assets SET retention = 'exported' WHERE pinned = 0 AND exported_path IS NOT NULL AND exported_path != ''");
}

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
    return stmt('SELECT scope_type, scope_id, name, created_at FROM tags WHERE scope_type = ? ORDER BY scope_id, name_key')
      .all(scopeType).map((row) => ({
        scopeType: row.scope_type,
        scopeId: row.scope_id,
        tag: row.name,
        createdAt: row.created_at,
      }));
  }
  return stmt('SELECT name FROM tags WHERE scope_type = ? AND scope_id = ? ORDER BY name_key')
    .all(scopeType, String(scopeId)).map((row) => row.name);
}

function noteFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    lectureId: row.lecture_id,
    assetKey: row.asset_key,
    positionMs: row.position_ms,
    body: row.body,
    draft: Boolean(row.draft),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}

function screenshotFromRow(row) {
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
}

function knowledgeFromRow(row) {
  if (!row) return null;
  return {
    id: row.id, scopeType: row.scope_type, scopeKey: row.scope_key,
    courseKey: row.course_key, courseName: row.course_name, title: row.title,
    dateRange: parseJson(row.date_range, row.date_range),
    lectureIds: parseJson(row.lecture_ids_json, []), doc: parseJson(row.doc_json, null),
    markdown: row.markdown, vaultPath: row.vault_path, engine: row.engine,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function knowledgeList({ courseKey, scopeType, scopeKey, limit, offset } = {}, query = '') {
  const filters = [];
  const args = [];
  for (const [column, value] of [['course_key', courseKey], ['scope_type', scopeType], ['scope_key', scopeKey]]) {
    if (value == null) continue;
    filters.push(column + ' = ?');
    args.push(String(value));
  }
  if (query) {
    filters.push("instr(lower(course_name || ' ' || title || ' ' || markdown || ' ' || doc_json), lower(?)) > 0");
    args.push(query);
  }
  const rows = stmt(`SELECT * FROM knowledge_docs ${filters.length ? 'WHERE ' + filters.join(' AND ') : ''}
    ORDER BY updated_at DESC, id LIMIT ? OFFSET ?`).all(...args,
    Math.max(1, Math.min(500, Math.trunc(limit) || 100)), Math.max(0, Math.trunc(offset) || 0));
  return rows.map(knowledgeFromRow);
}

const methods = {
  putKnowledgeDoc(input = {}) {
    const { id, scopeType, scopeKey, courseKey, courseName, title, dateRange, lectureIds, doc,
      markdown = '', vaultPath = '', engine = '', updatedAt = null, ifNewerOnly = false } = input;
    if (![id, scopeKey, courseKey, courseName, title].every(cleanText) || !Array.isArray(lectureIds) || !doc) {
      throw new Error('知识文档缺少必要信息。');
    }
    const docId = String(id);
    const incomingUpdatedAt = updatedAt ? String(updatedAt) : nowIso();
    return transaction(() => {
      if (ifNewerOnly === true) {
        const existing = methods.getKnowledgeDoc(docId);
        if (existing && existing.updatedAt && existing.updatedAt > incomingUpdatedAt) {
          return { skipped: true, row: existing };
        }
      }
      stmt(`INSERT INTO knowledge_docs(id, scope_type, scope_key, course_key, course_name, title, date_range,
        lecture_ids_json, doc_json, markdown, vault_path, engine, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET scope_type=excluded.scope_type, scope_key=excluded.scope_key,
          course_key=excluded.course_key, course_name=excluded.course_name, title=excluded.title,
          date_range=excluded.date_range, lecture_ids_json=excluded.lecture_ids_json, doc_json=excluded.doc_json,
          markdown=excluded.markdown, vault_path=excluded.vault_path, engine=excluded.engine, updated_at=excluded.updated_at`)
        .run(docId, scopeType, scopeKey, courseKey, courseName, title, json(dateRange), json(lectureIds),
          json(doc), markdown, vaultPath, engine, incomingUpdatedAt, incomingUpdatedAt);
      stmt('DELETE FROM ai_tombstones WHERE key = ?').run(`knowledge:${docId}`);
      const saved = methods.getKnowledgeDoc(docId);
      return ifNewerOnly === true ? { skipped: false, row: saved } : saved;
    });
  },
  getKnowledgeDoc(id) {
    return knowledgeFromRow(stmt('SELECT * FROM knowledge_docs WHERE id=?').get(String(id)));
  },
  listKnowledgeDocs(options) {
    return knowledgeList(options);
  },
  searchKnowledgeDocs(query, options) {
    return knowledgeList(options, cleanText(query));
  },
  deleteKnowledgeDoc(id) {
    return transaction(() => {
      const docId = String(id);
      const deleted = stmt('DELETE FROM knowledge_docs WHERE id=?').run(docId).changes > 0;
      if (deleted) {
        stmt(`
          INSERT INTO ai_tombstones(key, kind, subject_id, deleted_at)
          VALUES (?, 'knowledge', ?, ?)
          ON CONFLICT(key) DO UPDATE SET kind = excluded.kind, subject_id = excluded.subject_id, deleted_at = excluded.deleted_at
        `).run(`knowledge:${docId}`, docId, nowIso());
      }
      return deleted;
    });
  },
  close() {
    stmtCache.clear();
    db.close();
    setImmediate(() => process.exit(0));
    return true;
  },
  listTags(scopeType, scopeId) {
    if (!SCOPE_TYPES.has(scopeType)) throw new Error('标签作用域无效。');
    return tagRows(scopeType, scopeId);
  },
  listAllTags() {
    const rows = stmt('SELECT name, MIN(created_at) AS created_at FROM tags GROUP BY name_key, name ORDER BY name_key').all();
    return rows.map((row) => ({ tag: row.name, createdAt: row.created_at }));
  },
  addTag({ scopeType, scopeId, tag } = {}) {
    const scope = validateScope(scopeType, scopeId);
    const name = normalizeTag(tag);
    const key = name.toLocaleLowerCase('zh-CN');
    return transaction(() => {
      const existing = stmt('SELECT COUNT(*) AS count FROM tags WHERE scope_type = ? AND scope_id = ?')
        .get(scope.scopeType, scope.scopeId).count;
      const duplicate = stmt('SELECT 1 AS found FROM tags WHERE scope_type = ? AND scope_id = ? AND name_key = ?')
        .get(scope.scopeType, scope.scopeId, key);
      if (!duplicate) {
        if (existing >= 20) throw new Error('每个对象最多添加 20 个标签。');
        stmt('INSERT INTO tags(scope_type, scope_id, name, name_key, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(scope.scopeType, scope.scopeId, name, key, nowIso());
      }
      return tagRows(scope.scopeType, scope.scopeId);
    });
  },
  removeTag({ scopeType, scopeId, tag } = {}) {
    const scope = validateScope(scopeType, scopeId);
    const key = cleanText(tag).replace(/^#+/, '').trim().toLocaleLowerCase('zh-CN');
    stmt('DELETE FROM tags WHERE scope_type = ? AND scope_id = ? AND name_key = ?')
      .run(scope.scopeType, scope.scopeId, key);
    return tagRows(scope.scopeType, scope.scopeId);
  },
  listFavorites(scopeType = null) {
    const rows = scopeType
      ? stmt('SELECT scope_type, scope_id, created_at FROM favorites WHERE scope_type = ? ORDER BY created_at DESC').all(scopeType)
      : stmt('SELECT scope_type, scope_id, created_at FROM favorites ORDER BY created_at DESC').all();
    return rows.map((row) => ({ scopeType: row.scope_type, scopeId: row.scope_id, createdAt: row.created_at }));
  },
  toggleFavorite({ scopeType, scopeId } = {}) {
    const scope = validateScope(scopeType, scopeId);
    return transaction(() => {
      const existing = stmt('SELECT 1 AS found FROM favorites WHERE scope_type = ? AND scope_id = ?')
        .get(scope.scopeType, scope.scopeId);
      if (existing) {
        stmt('DELETE FROM favorites WHERE scope_type = ? AND scope_id = ?').run(scope.scopeType, scope.scopeId);
        return { favorite: false };
      }
      stmt('INSERT INTO favorites(scope_type, scope_id, created_at) VALUES (?, ?, ?)')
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
      stmt('DELETE FROM catalog').run();
      const insertCatalog = stmt('INSERT INTO catalog(position, course_id) VALUES (?, ?)');
      const upsertCourse = stmt(`
        INSERT INTO courses(id, data, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
      `);
      const stamp = nowIso();
      list.forEach((course, index) => {
        insertCatalog.run(index, course.NewID);
        upsertCourse.run(course.NewID, json(course), stamp);
      });
    });
    return list;
  },
  getCatalog() {
    const rows = stmt(`
      SELECT c.data FROM catalog AS cat JOIN courses AS c ON c.id = cat.course_id ORDER BY cat.position
    `).all();
    return rows.map((row) => parseJson(row.data, null)).filter(Boolean);
  },
  upsertCourse(raw = {}) {
    const course = sanitizeCourse(raw);
    if (!course.NewID) throw new Error('课程缺少 NewID。');
    stmt(`
      INSERT INTO courses(id, data, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
    `).run(course.NewID, json(course), nowIso());
    return course;
  },
  getCourse(id) {
    const row = stmt('SELECT data FROM courses WHERE id = ?').get(String(id || ''));
    return row ? parseJson(row.data, null) : null;
  },
  getCourseMap(ids = []) {
    const map = {};
    const unique = [];
    const seen = new Set();
    for (const rawId of ids || []) {
      const key = String(rawId || '');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      unique.push(key);
    }
    const BATCH = 500;
    for (let offset = 0; offset < unique.length; offset += BATCH) {
      const slice = unique.slice(offset, offset + BATCH);
      const placeholders = slice.map(() => '?').join(',');
      const rows = stmt(`SELECT id, data FROM courses WHERE id IN (${placeholders})`).all(...slice);
      for (const row of rows) {
        const course = parseJson(row.data, null);
        if (course) map[row.id] = course;
      }
    }
    return map;
  },
  getPlayback({ lectureId, assetKey = 'default' } = {}) {
    const id = String(lectureId || '');
    if (!id) throw new Error('缺少录播 NewID。');
    const row = stmt('SELECT * FROM playback WHERE lecture_id = ? AND asset_key = ?').get(id, String(assetKey || 'default'));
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
    const normalizedAssetKey = String(assetKey || 'default');
    const roundedPos = Math.round(position);
    const roundedDur = Math.round(duration);
    const updatedAt = nowIso();
    stmt(`
      INSERT INTO playback(lecture_id, asset_key, position_ms, duration_ms, playback_rate, completed, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(lecture_id, asset_key) DO UPDATE SET
        position_ms = excluded.position_ms,
        duration_ms = excluded.duration_ms,
        playback_rate = excluded.playback_rate,
        completed = excluded.completed,
        updated_at = excluded.updated_at
    `).run(id, normalizedAssetKey, roundedPos, roundedDur, rate, done ? 1 : 0, updatedAt);
    return {
      lectureId: id,
      assetKey: normalizedAssetKey,
      positionMs: roundedPos,
      durationMs: roundedDur,
      playbackRate: rate,
      completed: done,
      updatedAt,
    };
  },
  listNotebook() {
    return stmt(`SELECT id, lecture_id AS lectureId, position_ms AS positionMs, body
      FROM notes WHERE deleted_at IS NULL AND draft = 0 ORDER BY updated_at DESC`).all();
  },
  listNotes(lectureId, { includeDeleted = false } = {}) {
    const id = String(lectureId || '');
    const rows = includeDeleted
      ? stmt('SELECT * FROM notes WHERE lecture_id = ? ORDER BY position_ms, created_at').all(id)
      : stmt('SELECT * FROM notes WHERE lecture_id = ? AND deleted_at IS NULL ORDER BY position_ms, created_at').all(id);
    return rows.map(noteFromRow);
  },
  createNote({ lectureId, assetKey = 'default', positionMs = 0, body = '', draft = true } = {}) {
    const id = String(lectureId || '');
    if (!id) throw new Error('缺少录播 NewID。');
    const text = String(body ?? '');
    if (text.length > 100000) throw new Error('单条笔记过长（最多 100000 字符）。');
    const noteId = crypto.randomUUID();
    const createdAt = nowIso();
    const normalizedAssetKey = String(assetKey || 'default');
    const pos = Math.max(0, Math.round(Number(positionMs) || 0));
    stmt(`
      INSERT INTO notes(id, lecture_id, asset_key, position_ms, body, draft, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(noteId, id, normalizedAssetKey, pos, text, draft ? 1 : 0, createdAt, createdAt);
    return noteFromRow(stmt('SELECT * FROM notes WHERE id = ?').get(noteId));
  },
  updateNote(id, patch = {}) {
    const noteId = String(id || '');
    const row = stmt('SELECT * FROM notes WHERE id = ?').get(noteId);
    if (!row) throw new Error('笔记不存在。');
    const body = patch.body !== undefined ? String(patch.body ?? '') : row.body;
    if (body.length > 100000) throw new Error('单条笔记过长（最多 100000 字符）。');
    const position = patch.positionMs !== undefined ? Math.max(0, Math.round(Number(patch.positionMs) || 0)) : row.position_ms;
    const draft = patch.draft !== undefined ? (patch.draft ? 1 : 0) : row.draft;
    stmt('UPDATE notes SET body = ?, position_ms = ?, draft = ?, updated_at = ? WHERE id = ?')
      .run(body, position, draft, nowIso(), noteId);
    return noteFromRow(stmt('SELECT * FROM notes WHERE id = ?').get(noteId));
  },
  deleteNote(id) {
    return transaction(() => {
      const noteId = String(id || '');
      const row = stmt('SELECT lecture_id FROM notes WHERE id = ?').get(noteId);
      if (!row) return false;
      const stamp = nowIso();
      stmt('UPDATE notes SET deleted_at = ?, updated_at = ? WHERE id = ?').run(stamp, stamp, noteId);
      stmt('UPDATE screenshots SET note_id = NULL WHERE note_id = ?').run(noteId);
      return true;
    });
  },
  listScreenshots(lectureId) {
    return stmt('SELECT * FROM screenshots WHERE lecture_id = ? ORDER BY position_ms, created_at')
      .all(String(lectureId || '')).map(screenshotFromRow);
  },
  getScreenshot(id) {
    return screenshotFromRow(stmt('SELECT * FROM screenshots WHERE id = ?').get(String(id || '')));
  },
  addScreenshot({ lectureId, assetKey = 'default', positionMs = 0, filePath, width = null, height = null, noteId = null } = {}) {
    if (!lectureId) throw new Error('缺少录播 NewID。');
    if (!filePath) throw new Error('缺少截图文件路径。');
    const id = crypto.randomUUID();
    stmt(`
      INSERT INTO screenshots(id, lecture_id, asset_key, position_ms, file_path, width, height, note_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, String(lectureId), String(assetKey || 'default'), Math.max(0, Math.round(Number(positionMs) || 0)),
      String(filePath), width == null ? null : Math.round(Number(width) || 0), height == null ? null : Math.round(Number(height) || 0),
      noteId || null, nowIso());
    return screenshotFromRow(stmt('SELECT * FROM screenshots WHERE id = ?').get(id));
  },
  deleteScreenshot(id) {
    const shotId = String(id || '');
    const row = stmt('SELECT lecture_id FROM screenshots WHERE id = ?').get(shotId);
    if (!row) return null;
    stmt('DELETE FROM screenshots WHERE id = ?').run(shotId);
    return { id: shotId, lectureId: row.lecture_id };
  },
  _assetFromRow(row) {
    if (!row) return null;
    const pinned = Boolean(row.pinned);
    const retention = row.retention && ['ephemeral', 'pinned', 'exported'].includes(row.retention)
      ? row.retention
      : (pinned ? 'pinned' : (row.exported_path ? 'exported' : 'ephemeral'));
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
      pinned,
      retention,
      exportedPath: row.exported_path,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  },
  upsertMediaAsset(asset = {}) {
    const key = String(asset.assetKey || '');
    if (!key) throw new Error('媒体资源缺少 assetKey。');
    const existing = stmt('SELECT * FROM media_assets WHERE asset_key = ?').get(key);
    const now = nowIso();
    const parts = Array.isArray(asset.parts) ? asset.parts : parseJson(asset.parts, []);
    const pinned = asset.pinned != null ? (asset.pinned ? 1 : 0) : (existing?.pinned || 0);
    const exportedPath = asset.exportedPath ?? existing?.exported_path ?? null;
    const retention = asset.retention && ['ephemeral', 'pinned', 'exported'].includes(asset.retention)
      ? asset.retention
      : (existing?.retention && ['ephemeral', 'pinned', 'exported'].includes(existing.retention)
        ? existing.retention
        : (pinned ? 'pinned' : (exportedPath ? 'exported' : 'ephemeral')));
    stmt(`
      INSERT INTO media_assets(
        asset_key, lecture_id, mode, title, duration, parts, total_bytes, content_digest,
        state, pinned, retention, exported_path, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(asset_key) DO UPDATE SET
        lecture_id = excluded.lecture_id, mode = excluded.mode, title = excluded.title,
        duration = excluded.duration, parts = excluded.parts, total_bytes = excluded.total_bytes,
        content_digest = excluded.content_digest, state = excluded.state, pinned = excluded.pinned,
        retention = excluded.retention, exported_path = excluded.exported_path, updated_at = excluded.updated_at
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
      pinned,
      retention,
      exportedPath,
      existing?.created_at || asset.createdAt || now,
      asset.updatedAt || now,
    );
    return methods.getMediaAsset(key);
  },
  updateMediaAssetRetention(assetKey, retention, patch = {}) {
    const key = String(assetKey || '');
    const level = String(retention || '');
    if (!['ephemeral', 'pinned', 'exported'].includes(level)) {
      throw new Error(`无效的缓存保留策略：${level}`);
    }
    const current = methods.getMediaAsset(key);
    if (!current) throw new Error('媒体资源不存在。');
    const pinned = patch.pinned !== undefined ? Boolean(patch.pinned) : level === 'pinned';
    return methods.upsertMediaAsset({
      ...current,
      ...patch,
      assetKey: current.assetKey,
      retention: level,
      pinned,
      updatedAt: patch.updatedAt || nowIso(),
    });
  },
  getMediaAsset(assetKey) {
    return methods._assetFromRow(stmt('SELECT * FROM media_assets WHERE asset_key = ?').get(String(assetKey || '')));
  },
  listMediaAssets() {
    return stmt('SELECT * FROM media_assets ORDER BY updated_at DESC').all().map(methods._assetFromRow);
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
    if (!stmt('SELECT 1 AS found FROM media_assets WHERE asset_key = ?').get(assetKey)) {
      throw new Error('媒体资源不存在，不能记录分块。');
    }
    const digest = String(record.sha256 || '');
    if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error('分块摘要无效。');
    const bytes = Math.round(Number(record.bytes) || 0);
    stmt(`
      INSERT INTO media_chunks(asset_key, part_index, chunk_index, bytes, sha256, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(asset_key, part_index, chunk_index) DO UPDATE SET
        bytes = excluded.bytes, sha256 = excluded.sha256, updated_at = excluded.updated_at
    `).run(assetKey, partIndex, chunkIndex, bytes, digest, nowIso());
    return {
      assetKey,
      partIndex,
      chunkIndex,
      bytes,
      sha256: digest,
    };
  },
  listCompletedChunks(assetKey) {
    return stmt('SELECT * FROM media_chunks WHERE asset_key = ? ORDER BY part_index, chunk_index')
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
    const result = stmt('DELETE FROM media_assets WHERE asset_key = ?').run(String(assetKey || ''));
    return result.changes > 0;
  },
  listResumableMediaAssets() {
    return stmt("SELECT * FROM media_assets WHERE state NOT IN ('complete', 'removed') ORDER BY updated_at DESC")
      .all()
      .map(methods._assetFromRow);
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
    stmt(`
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
    stmt(`
      UPDATE ai_jobs SET stage = ?, state = ?, progress = ?, payload = ?, error = ?, updated_at = ?
      WHERE id = ?
    `).run(next.stage ?? null, next.state ?? null, Number(next.progress) || 0,
      next.payload == null ? null : json(next.payload), next.error ?? null, nowIso(), String(id));
    return methods.getAiJob(id);
  },
  transitionAiJob(id, allowedStates, patch = {}) {
    return transaction(() => {
      const current = methods.getAiJob(id);
      if (!current) return { updated: false, row: null };
      if (Array.isArray(allowedStates) && allowedStates.length && !allowedStates.includes(current.state)) {
        return { updated: false, row: current };
      }
      const next = { ...current, ...patch };
      stmt(`
        UPDATE ai_jobs SET stage = ?, state = ?, progress = ?, payload = ?, error = ?, updated_at = ?
        WHERE id = ?
      `).run(next.stage ?? null, next.state ?? null, Number(next.progress) || 0,
        next.payload == null ? null : json(next.payload), next.error ?? null, nowIso(), String(id));
      return { updated: true, row: methods.getAiJob(id) };
    });
  },
  getAiJob(id) {
    return methods._jobFromRow(stmt('SELECT * FROM ai_jobs WHERE id = ?').get(String(id || '')));
  },
  listAiJobs({ subjectId = null } = {}) {
    const rows = subjectId == null
      ? stmt('SELECT * FROM ai_jobs ORDER BY updated_at DESC').all()
      : stmt('SELECT * FROM ai_jobs WHERE subject_id = ? ORDER BY updated_at DESC').all(String(subjectId));
    return rows.map(methods._jobFromRow);
  },
  recoverStaleAiJobs() {
    const now = nowIso();
    stmt(`
      UPDATE ai_jobs
      SET state = 'queued', stage = 'queued', progress = 0, error = NULL, updated_at = ?
      WHERE state IN ('running', 'interrupted') AND kind = 'campus-ai-host'
    `).run(now);
    const result = stmt(`
      UPDATE ai_jobs
      SET state = 'interrupted',
          error = COALESCE(error, '进程异常退出，任务已中断'),
          updated_at = ?
      WHERE state = 'running' AND kind NOT IN ('campus-ai-client', 'campus-ai-host')
    `).run(now);
    return { recovered: Number(result.changes) || 0 };
  },
  _pipelineJobFromRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      scope: row.scope,
      scopeMeta: parseJson(row.scope_json, null),
      steps: parseJson(row.steps_json, []),
      options: parseJson(row.options_json, {}),
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      errorMessage: row.error_message,
    };
  },
  _pipelineItemFromRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      jobId: row.job_id,
      lectureId: row.lecture_id,
      sessionKey: row.session_key,
      courseKey: row.course_key,
      title: row.title,
      date: row.date,
      orderIndex: row.order_index,
      status: row.status,
      currentStep: row.current_step,
      stepStates: parseJson(row.step_states_json, {}),
      progress: row.progress,
      attempts: row.attempts,
      maxAttempts: row.max_attempts,
      nextRetryAt: row.next_retry_at,
      errorCode: row.error_code,
      errorMessage: row.error_message,
      checkpoint: parseJson(row.checkpoint_json, null),
      updatedAt: row.updated_at,
    };
  },
  createPipelineJob(input = {}) {
    const name = cleanText(input.name || '批处理任务');
    const scope = cleanText(input.scope || 'lecture');
    const steps = Array.isArray(input.steps)
      ? input.steps
      : parseJson(input.stepsJson ?? input.steps_json, []);
    const scopeMeta = input.scopeMeta !== undefined
      ? input.scopeMeta
      : parseJson(input.scopeJson ?? input.scope_json, null);
    const options = input.options !== undefined
      ? input.options
      : parseJson(input.optionsJson ?? input.options_json, {});
    const id = String(input.id || crypto.randomUUID());
    const now = nowIso();
    db.prepare(`
      INSERT INTO pipeline_jobs(
        id, name, scope, scope_json, steps_json, options_json,
        status, created_at, updated_at, started_at, finished_at, error_message
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      name,
      scope,
      scopeMeta == null ? null : json(scopeMeta),
      json(steps),
      options == null ? null : json(options),
      String(input.status || 'queued'),
      input.createdAt || now,
      input.updatedAt || now,
      input.startedAt ?? null,
      input.finishedAt ?? null,
      input.errorMessage ?? null,
    );
    return methods.getPipelineJob(id);
  },
  getPipelineJob(id) {
    return methods._pipelineJobFromRow(
      stmt('SELECT * FROM pipeline_jobs WHERE id = ?').get(String(id || '')),
    );
  },
  listPipelineJobs({ status = null } = {}) {
    const rows = status
      ? stmt('SELECT * FROM pipeline_jobs WHERE status = ? ORDER BY created_at DESC').all(String(status))
      : stmt('SELECT * FROM pipeline_jobs ORDER BY created_at DESC').all();
    return rows.map(methods._pipelineJobFromRow);
  },
  updatePipelineJob(id, patch = {}) {
    const current = methods.getPipelineJob(id);
    if (!current) throw new Error('流水线任务不存在。');
    const next = { ...current, ...patch };
    const scopeMeta = patch.scopeMeta !== undefined
      ? patch.scopeMeta
      : (patch.scopeJson !== undefined ? parseJson(patch.scopeJson, null) : current.scopeMeta);
    const steps = patch.steps !== undefined
      ? patch.steps
      : (patch.stepsJson !== undefined ? parseJson(patch.stepsJson, []) : current.steps);
    const options = patch.options !== undefined
      ? patch.options
      : (patch.optionsJson !== undefined ? parseJson(patch.optionsJson, {}) : current.options);
    db.prepare(`
      UPDATE pipeline_jobs
      SET name = ?, scope = ?, scope_json = ?, steps_json = ?, options_json = ?,
          status = ?, updated_at = ?, started_at = ?, finished_at = ?, error_message = ?
      WHERE id = ?
    `).run(
      cleanText(next.name || current.name),
      cleanText(next.scope || current.scope),
      scopeMeta == null ? null : json(scopeMeta),
      json(steps),
      options == null ? null : json(options),
      String(next.status || current.status),
      patch.updatedAt || nowIso(),
      next.startedAt ?? null,
      next.finishedAt ?? null,
      next.errorMessage ?? null,
      String(id),
    );
    return methods.getPipelineJob(id);
  },
  deletePipelineJob(id) {
    const result = db.prepare('DELETE FROM pipeline_jobs WHERE id = ?').run(String(id || ''));
    return result.changes > 0;
  },
  upsertPipelineJobItem(item = {}) {
    const jobId = String(item.jobId || item.job_id || '');
    const lectureId = String(item.lectureId || item.lecture_id || '');
    if (!jobId) throw new Error('流水线子项缺少 jobId。');
    if (!lectureId) throw new Error('流水线子项缺少 lectureId。');
    const id = String(item.id || crypto.randomUUID());
    const existing = db.prepare('SELECT * FROM pipeline_job_items WHERE id = ?').get(id);
    const stepStates = item.stepStates !== undefined
      ? item.stepStates
      : (item.stepStatesJson !== undefined
        ? parseJson(item.stepStatesJson, {})
        : (existing ? parseJson(existing.step_states_json, {}) : {}));
    const checkpoint = item.checkpoint !== undefined
      ? item.checkpoint
      : (item.checkpointJson !== undefined
        ? parseJson(item.checkpointJson, null)
        : (existing ? parseJson(existing.checkpoint_json, null) : null));
    const now = item.updatedAt || nowIso();
    db.prepare(`
      INSERT INTO pipeline_job_items(
        id, job_id, lecture_id, session_key, course_key, title, date, order_index,
        status, current_step, step_states_json, progress, attempts, max_attempts,
        next_retry_at, error_code, error_message, checkpoint_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        lecture_id = excluded.lecture_id,
        session_key = excluded.session_key,
        course_key = excluded.course_key,
        title = excluded.title,
        date = excluded.date,
        order_index = excluded.order_index,
        status = excluded.status,
        current_step = excluded.current_step,
        step_states_json = excluded.step_states_json,
        progress = excluded.progress,
        attempts = excluded.attempts,
        max_attempts = excluded.max_attempts,
        next_retry_at = excluded.next_retry_at,
        error_code = excluded.error_code,
        error_message = excluded.error_message,
        checkpoint_json = excluded.checkpoint_json,
        updated_at = excluded.updated_at
    `).run(
      id,
      jobId,
      lectureId,
      item.sessionKey ?? item.session_key ?? existing?.session_key ?? null,
      item.courseKey ?? item.course_key ?? existing?.course_key ?? null,
      item.title ?? existing?.title ?? null,
      item.date ?? existing?.date ?? null,
      Math.round(Number(item.orderIndex ?? item.order_index ?? existing?.order_index ?? 0) || 0),
      String(item.status || existing?.status || 'queued'),
      item.currentStep ?? item.current_step ?? existing?.current_step ?? null,
      json(stepStates),
      Number(item.progress ?? existing?.progress ?? 0) || 0,
      Math.round(Number(item.attempts ?? existing?.attempts ?? 0) || 0),
      Math.max(1, Math.round(Number(item.maxAttempts ?? item.max_attempts ?? existing?.max_attempts ?? 3) || 3)),
      item.nextRetryAt ?? item.next_retry_at ?? existing?.next_retry_at ?? null,
      item.errorCode ?? item.error_code ?? existing?.error_code ?? null,
      item.errorMessage ?? item.error_message ?? existing?.error_message ?? null,
      checkpoint == null ? null : json(checkpoint),
      now,
    );
    return methods._pipelineItemFromRow(db.prepare('SELECT * FROM pipeline_job_items WHERE id = ?').get(id));
  },
  listPipelineJobItems(jobId = null, { status = null } = {}) {
    let rows;
    if (jobId != null && status != null) {
      rows = db.prepare('SELECT * FROM pipeline_job_items WHERE job_id = ? AND status = ? ORDER BY order_index, id')
        .all(String(jobId), String(status));
    } else if (jobId != null) {
      rows = db.prepare('SELECT * FROM pipeline_job_items WHERE job_id = ? ORDER BY order_index, id')
        .all(String(jobId));
    } else if (status != null) {
      rows = db.prepare('SELECT * FROM pipeline_job_items WHERE status = ? ORDER BY order_index, id')
        .all(String(status));
    } else {
      rows = db.prepare('SELECT * FROM pipeline_job_items ORDER BY job_id, order_index, id').all();
    }
    return rows.map(methods._pipelineItemFromRow);
  },
  updatePipelineJobItem(id, patch = {}) {
    const existing = db.prepare('SELECT * FROM pipeline_job_items WHERE id = ?').get(String(id || ''));
    if (!existing) throw new Error('流水线子项不存在。');
    const current = methods._pipelineItemFromRow(existing);
    return methods.upsertPipelineJobItem({
      ...current,
      ...patch,
      id: current.id,
      jobId: current.jobId,
      lectureId: patch.lectureId ?? current.lectureId,
      updatedAt: patch.updatedAt || nowIso(),
    });
  },
  recoverStalePipelineJobs({ targetStatus = 'queued' } = {}) {
    const nextStatus = targetStatus === 'paused' ? 'paused' : 'queued';
    const now = nowIso();
    return transaction(() => {
      const runningJobs = db.prepare("SELECT id FROM pipeline_jobs WHERE status = 'running'").all();
      const jobIds = runningJobs.map((row) => row.id);
      const jobsResult = db.prepare("UPDATE pipeline_jobs SET status = ?, updated_at = ? WHERE status = 'running'")
        .run(nextStatus, now);
      const runningItems = db.prepare("SELECT id, job_id, step_states_json, progress FROM pipeline_job_items WHERE status = 'running'").all();
      const jobStepsStmt = db.prepare('SELECT steps_json FROM pipeline_jobs WHERE id = ?');
      const updateItemStmt = db.prepare('UPDATE pipeline_job_items SET status = ?, step_states_json = ?, progress = ?, updated_at = ? WHERE id = ?');
      for (const row of runningItems) {
        const states = parseJson(row.step_states_json, {}) || {};
        for (const [stepName, st] of Object.entries(states)) {
          if (st && st.status === 'running') {
            states[stepName] = { ...st, status: 'pending', progress: 0, updatedAt: now };
          }
        }
        const jobRow = jobStepsStmt.get(row.job_id);
        const steps = parseJson(jobRow?.steps_json, []) || [];
        let progress = Number(row.progress) || 0;
        if (steps.length > 0) {
          let total = 0;
          for (const step of steps) {
            const st = states[step];
            if (!st) continue;
            if (st.status === 'completed' || st.status === 'skipped') total += 1;
            else total += Math.max(0, Math.min(1, Number(st.progress) || 0));
          }
          progress = total / steps.length;
        }
        updateItemStmt.run(nextStatus, json(states), progress, now, row.id);
      }
      return {
        jobsRecovered: Number(jobsResult.changes) || 0,
        itemsRecovered: runningItems.length,
        jobIds,
        targetStatus: nextStatus,
      };
    });
  },
  putAiState({ key, kind = null, subjectId = null, fingerprint = null, data = null, updatedAt = null, ifNewerOnly = false } = {}) {
    if (!key) throw new Error('AI 状态缺少 key。');
    const stateKey = String(key);
    const incomingUpdatedAt = updatedAt ? String(updatedAt) : nowIso();
    return transaction(() => {
      if (ifNewerOnly === true) {
        const existing = methods.getAiState(stateKey);
        if (existing && existing.updatedAt && existing.updatedAt > incomingUpdatedAt) {
          return { skipped: true, row: existing };
        }
      }
      stmt(`
        INSERT INTO ai_states(key, kind, subject_id, fingerprint, data, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET kind = excluded.kind, subject_id = excluded.subject_id,
          fingerprint = excluded.fingerprint, data = excluded.data, updated_at = excluded.updated_at
      `).run(stateKey, kind, subjectId == null ? null : String(subjectId), fingerprint, json(data), incomingUpdatedAt);
      stmt('DELETE FROM ai_tombstones WHERE key = ?').run(stateKey);
      const saved = methods.getAiState(stateKey);
      return ifNewerOnly === true ? { skipped: false, row: saved } : saved;
    });
  },
  getAiState(key) {
    const row = stmt('SELECT * FROM ai_states WHERE key = ?').get(String(key || ''));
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
  deleteAiState(key) {
    const stateKey = String(key || '');
    if (!stateKey) return false;
    return transaction(() => {
      const existing = stmt('SELECT key, kind, subject_id FROM ai_states WHERE key = ?').get(stateKey);
      const deleted = stmt('DELETE FROM ai_states WHERE key = ?').run(stateKey).changes > 0;
      if (deleted) {
        const kind = existing?.kind ?? (stateKey.startsWith('summary:') ? 'study-summary' : null);
        const subjectId = existing?.subject_id ?? (stateKey.startsWith('summary:') ? stateKey.slice('summary:'.length).split(':')[0] : null);
        stmt(`
          INSERT INTO ai_tombstones(key, kind, subject_id, deleted_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(key) DO UPDATE SET kind = excluded.kind, subject_id = excluded.subject_id, deleted_at = excluded.deleted_at
        `).run(stateKey, kind, subjectId, nowIso());
      }
      return deleted;
    });
  },
  listAiStates({ kind = null, since = null, limit = 500 } = {}) {
    const filters = [];
    const args = [];
    if (kind != null && String(kind).length > 0) {
      filters.push('kind = ?');
      args.push(String(kind));
    }
    if (since != null && String(since).length > 0) {
      filters.push('updated_at > ?');
      args.push(String(since));
    }
    const maxRows = Math.max(1, Math.min(2000, Math.trunc(limit) || 500));
    const rows = stmt(`SELECT * FROM ai_states ${filters.length ? 'WHERE ' + filters.join(' AND ') : ''}
      ORDER BY updated_at ASC, key ASC LIMIT ?`).all(...args, maxRows);
    return rows.map((row) => ({
      key: row.key,
      kind: row.kind,
      subjectId: row.subject_id,
      fingerprint: row.fingerprint,
      data: parseJson(row.data, null),
      updatedAt: row.updated_at,
    }));
  },
  listAiTombstones({ since = null, limit = 500 } = {}) {
    const maxRows = Math.max(1, Math.min(2000, Math.trunc(limit) || 500));
    const rows = since != null && String(since).length > 0
      ? stmt('SELECT * FROM ai_tombstones WHERE deleted_at > ? ORDER BY deleted_at ASC, key ASC LIMIT ?').all(String(since), maxRows)
      : stmt('SELECT * FROM ai_tombstones ORDER BY deleted_at ASC, key ASC LIMIT ?').all(maxRows);
    return rows.map((row) => ({
      key: row.key,
      kind: row.kind,
      subjectId: row.subject_id,
      deletedAt: row.deleted_at,
    }));
  },
  getLibrarySnapshot() {
    const catalog = methods.getCatalog();
    const courseRows = stmt('SELECT id, data FROM courses').all();
    const courses = {};
    for (const row of courseRows) courses[row.id] = parseJson(row.data, null);
    const tags = {};
    for (const row of stmt("SELECT scope_id, name FROM tags WHERE scope_type = 'lecture' ORDER BY name_key").all()) {
      if (!tags[row.scope_id]) tags[row.scope_id] = [];
      tags[row.scope_id].push(row.name);
    }
    const playback = {};
    for (const row of stmt("SELECT * FROM playback WHERE asset_key = 'default'").all()) {
      playback[row.lecture_id] = {
        position: row.position_ms / 1000,
        duration: row.duration_ms / 1000,
        playbackRate: row.playback_rate,
        completed: Boolean(row.completed),
        lastPlayedAt: row.updated_at,
      };
    }
    const summaryIds = new Set();
    const transcriptIds = new Set();
    for (const row of stmt("SELECT key, subject_id, data FROM ai_states WHERE key LIKE 'summary:%'").all()) {
      const data = parseJson(row.data, null);
      if (!data || typeof data !== 'object') continue;
      const lectureId = row.subject_id || (row.key.startsWith('summary:') ? row.key.slice('summary:'.length).split(':')[0] : '');
      if (!lectureId) continue;
      const hasSummary = (typeof data.overview === 'string' && data.overview.trim().length > 0)
        || (Array.isArray(data.sections) && data.sections.length > 0);
      const hasTranscript = (Array.isArray(data.transcript?.segments) && data.transcript.segments.length > 0)
        || Boolean(data.transcript?.complete)
        || (typeof data.transcript?.text === 'string' && data.transcript.text.trim().length > 0)
        || (Array.isArray(data.segments) && data.segments.length > 0);
      if (hasSummary) summaryIds.add(lectureId);
      if (hasTranscript) transcriptIds.add(lectureId);
    }
    return {
      catalog,
      courses,
      tags,
      playback,
      summaryLectureIds: [...summaryIds],
      transcriptLectureIds: [...transcriptIds],
    };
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
