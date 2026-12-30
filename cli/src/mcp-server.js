"use strict";
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const app = require("./app");

let _DatabaseSync = null;
function getDatabaseSync() {
  if (!_DatabaseSync) {
    ({ DatabaseSync: _DatabaseSync } = require("node:sqlite"));
  }
  return _DatabaseSync;
}

class RpcError extends Error {
  constructor(code, message) {
    super(message);
    this.rpcCode = code;
  }
}

const toolDefs = [
  {
    name: "smartclass_doctor",
    description: "Check network and local data health",
    properties: {},
  },
  {
    name: "smartclass_list_courses",
    description: "List grouped courses",
    properties: {
      search: { type: "string" },
      limit: { type: "number" },
      byDay: { type: "boolean" },
      byWeek: { type: "boolean" },
    },
  },
  {
    name: "smartclass_get_timetable",
    description: "List Class Meetings grouped by weekday and period",
    properties: {
      week: { type: "number" },
    },
  },
  {
    name: "smartclass_get_session",
    description: "Get a course session by lecture ID",
    properties: {
      ref: { type: "string" },
    },
    required: ["ref"],
  },
  {
    name: "smartclass_search_transcripts",
    description: "Search local study documents, transcripts, summaries, and vault files",
    properties: {
      query: { type: "string" },
    },
    required: ["query"],
  },
  {
    name: "smartclass_get_study_doc",
    description: "Read a saved study document",
    properties: {
      newId: { type: "string" },
    },
    required: ["newId"],
  },
  {
    name: "smartclass_list_notes",
    description: "List local notes and screenshots",
    properties: {},
  },
  {
    name: "smartclass_export_study",
    description: "Export a saved study document",
    properties: {
      newId: { type: "string" },
      format: { type: "string", enum: ["markdown", "obsidian", "zip", "json"] },
      output: { type: "string" },
    },
    required: ["newId", "output"],
  },
  {
    name: "smartclass_manage_tags",
    description: "List/add/remove lecture tags",
    properties: {
      action: { type: "string", enum: ["list", "add", "remove"] },
      newId: { type: "string" },
      tag: { type: "string" },
    },
    required: ["action"],
  },
];

const tools = toolDefs.map(({ name, description, properties, required }) => {
  const inputSchema = {
    type: "object",
    properties,
    additionalProperties: false,
  };
  if (required && required.length) inputSchema.required = required;
  return { name, description, inputSchema };
});

const toolByName = new Map(tools.map((t) => [t.name, t]));

function dbFor(c, readOnly = true) {
  const file = path.join(c.dataDir, "content.db");
  if (!fs.existsSync(file)) return null;
  const DatabaseSync = getDatabaseSync();
  return new DatabaseSync(file, { readOnly });
}

function asStructuredObject(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  return { items: Array.isArray(value) ? value : value === undefined ? [] : [value] };
}

function result(value) {
  const structured = asStructuredObject(value);
  return {
    content: [{ type: "text", text: JSON.stringify(structured) }],
    structuredContent: structured,
  };
}

function tableExists(db, tableName) {
  return Boolean(
    db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
      .get(tableName),
  );
}

function parseJsonSafe(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function lectureIdFromRow(row) {
  const direct =
    row.lecture_id ||
    row.lectureId ||
    row.new_id ||
    row.newId ||
    row.subject_id ||
    row.subjectId ||
    null;
  if (direct) return String(direct);
  if (row.lecture_ids_json) {
    const parsed = parseJsonSafe(row.lecture_ids_json);
    if (Array.isArray(parsed) && parsed.length > 0 && parsed[0]) {
      return String(parsed[0]);
    }
  }
  return null;
}

function lectureIdsFromRow(row) {
  if (row.lecture_ids_json) {
    const parsed = parseJsonSafe(row.lecture_ids_json);
    if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
  }
  const single = lectureIdFromRow(row);
  return single ? [single] : [];
}

function timestampNear(text, index) {
  const winStart = Math.max(0, index - 180);
  const window = text.slice(winStart, index + 180);
  const re = /\b(?:\d{1,2}:)?\d{1,2}:\d{2}(?:\.\d+)?\b/g;
  let match;
  while ((match = re.exec(window)) !== null) {
    const absStart = winStart + match.index;
    const absEnd = absStart + match[0].length;
    const before = text.slice(Math.max(0, absStart - 20), absStart);
    const after = text.slice(absEnd, Math.min(text.length, absEnd + 12));
    // Skip ISO timestamps (2026-09-14T08:00:00), JSON schedule fields ("stopTime":"09:35"), and clock ranges (08:00-09:35)
    if (/(?:T|\d{4}-\d{2}-\d{2}\s+|(?:start|stop|end)Time"\s*:\s*")$/i.test(before)) continue;
    if (/^\s*[-–—~]\s*\d{1,2}:\d{2}/.test(after)) continue;
    if (/\d{1,2}:\d{2}\s*[-–—~]\s*$/.test(before)) continue;
    return match[0];
  }
  return null;
}

function lectureIdsFromText(text, filePath) {
  const ids = [];
  const seen = new Set();
  const add = (id) => {
    const clean = String(id || "").trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    ids.push(clean);
  };
  const listMatch = text.match(/lectureIds\s*["']?\s*:\s*\[([^\]]*)\]/i);
  if (listMatch) {
    for (const m of listMatch[1].matchAll(/[a-f\d]{32}/gi)) add(m[0]);
  }
  const named = text.match(
    /(?:lectureId|lecture_id|newId|new_id|NewID|录播ID)\s*["']?\s*[:=]\s*["']?([a-f\d]{32})/i,
  );
  if (named?.[1]) add(named[1]);
  const fromPath = path.basename(filePath || "").match(/[a-f\d]{32}/i)?.[0];
  if (fromPath) add(fromPath);
  return ids;
}

function lectureIdFromText(text, filePath) {
  return lectureIdsFromText(text, filePath)[0] || null;
}

function stripYamlFrontmatter(text) {
  const raw = String(text || "");
  if (!raw.startsWith("---")) return raw;
  const end = raw.indexOf("\n---", 3);
  if (end < 0) return raw;
  const nextNl = raw.indexOf("\n", end + 4);
  return nextNl >= 0 ? raw.slice(nextNl + 1) : raw;
}

function searchDocument(text, query, metadata = {}) {
  const offset = text.toLocaleLowerCase().indexOf(query);
  if (offset < 0) return null;
  return {
    ...metadata,
    timestamp: timestampNear(text, offset),
    excerpt: text.slice(Math.max(0, offset - 100), offset + 250),
  };
}

function resolveVaultDirs(c) {
  if (typeof c === "string") {
    return c && fs.existsSync(c) ? [c] : [];
  }
  const dirs = [];
  const seen = new Set();
  const pushIfExists = (dir) => {
    if (!dir) return;
    const resolved = path.resolve(dir);
    if (seen.has(resolved) || !fs.existsSync(resolved)) return;
    seen.add(resolved);
    dirs.push(resolved);
  };
  pushIfExists(c?.vaultDir);
  if (
    c?.dataDir &&
    (!c.vaultDir ||
      path.resolve(c.vaultDir) === path.resolve(c.dataDir, "vault"))
  ) {
    pushIfExists(path.join(c.dataDir, "knowledge-vault"));
  }
  return dirs;
}

function listSingleVaultFiles(vaultDir) {
  if (!vaultDir || !fs.existsSync(vaultDir)) return [];
  const files = [];
  for (const entry of fs.readdirSync(vaultDir, { recursive: true })) {
    const fullPath = path.join(vaultDir, entry);
    let stat;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    const rel = path.relative(vaultDir, fullPath).split(path.sep).join("/");
    files.push(rel);
  }
  return files.sort();
}

function listVaultFiles(vaultDirOrConfig) {
  const dirs = resolveVaultDirs(vaultDirOrConfig);
  if (!dirs.length) return [];
  if (dirs.length === 1) return listSingleVaultFiles(dirs[0]);
  const seen = new Set();
  const files = [];
  for (const dir of dirs) {
    for (const rel of listSingleVaultFiles(dir)) {
      if (seen.has(rel)) continue;
      seen.add(rel);
      files.push(rel);
    }
  }
  return files.sort();
}

function searchVault(c, query) {
  const hits = [];
  if (!query) return hits;
  const dirs = resolveVaultDirs(c);
  const seenRel = new Set();
  for (const vaultDir of dirs) {
    const relFiles = listSingleVaultFiles(vaultDir);
    const relSet = new Set(relFiles);
    for (const rel of relFiles) {
      if (seenRel.has(rel)) continue;
      seenRel.add(rel);
      if (!/\.(md|txt|json)$/i.test(rel)) continue;
      // Skip vault manifest and document.json duplicates when sibling index.md exists
      if (rel === "manifest.json") continue;
      if (
        /(?:^|\/)document\.json$/i.test(rel) &&
        relSet.has(rel.replace(/document\.json$/i, "index.md"))
      ) {
        continue;
      }
      const fullPath = path.join(vaultDir, rel);
      let text;
      try {
        text = fs.readFileSync(fullPath, "utf8");
      } catch {
        continue;
      }
      const ids = lectureIdsFromText(text, fullPath);
      const metadata = {
        source: "vault",
        file: rel,
        lectureId: ids[0] || null,
      };
      if (ids.length > 0) metadata.lectureIds = ids;
      const body = /\.md$/i.test(rel) ? stripYamlFrontmatter(text) : text;
      const hit =
        searchDocument(body, query, metadata) ||
        (body !== text ? searchDocument(text, query, metadata) : null);
      if (hit) hits.push(hit);
    }
  }
  return hits;
}

const EXCLUDED_DB_COLUMNS = new Set([
  "vault_path",
  "file_path",
  "fingerprint",
  "config_fingerprint",
  "input_fingerprint",
]);

function sanitizeSearchValue(value) {
  if (Array.isArray(value)) return value.map(sanitizeSearchValue);
  if (!value || typeof value !== "object") return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    const norm = String(k).replace(/[^0-9a-z]/gi, "").toLowerCase();
    if (
      /(?:urls?|uris?|paths?|cookies?|tokens?|secrets?|apikeys?|authorizations?|credentials?|signatures?|fingerprints?)$/.test(
        norm,
      ) ||
      [
        "session",
        "sessions",
        "sessionid",
        "webvpn",
        "ticket",
        "tickets",
        "evidencefiles",
        "workdir",
      ].includes(norm)
    ) {
      continue;
    }
    out[k] = sanitizeSearchValue(v);
  }
  return out;
}

function searchKnowledgeDb(c, query) {
  if (!query) return [];
  const db = dbFor(c);
  if (!db) return [];
  const hits = [];
  try {
    for (const tableName of ["ai_states", "knowledge_docs"]) {
      if (!tableExists(db, tableName)) continue;
      const rows = db.prepare(`SELECT * FROM "${tableName}"`).all();
      for (const row of rows) {
        const lectureId = lectureIdFromRow(row);
        const lectureIds = lectureIdsFromRow(row);
        const metadata = {
          source: tableName,
          lectureId,
          documentId: row.id || row.key || null,
        };
        if (lectureIds.length > 0) metadata.lectureIds = lectureIds;

        let preferredHit = null;
        if (tableName === "knowledge_docs" && typeof row.markdown === "string" && row.markdown.trim()) {
          const mdBody = stripYamlFrontmatter(row.markdown);
          preferredHit = searchDocument(mdBody, query, metadata);
        } else if (tableName === "ai_states" && typeof row.data === "string") {
          const parsedData = parseJsonSafe(row.data);
          const cleanTranscript =
            typeof parsedData?.transcript?.text === "string"
              ? parsedData.transcript.text
              : typeof parsedData?.text === "string"
                ? parsedData.text
                : null;
          if (cleanTranscript) {
            preferredHit = searchDocument(cleanTranscript, query, metadata);
          }
        }

        if (preferredHit && preferredHit.timestamp) {
          hits.push(preferredHit);
          continue;
        }

        const parts = [];
        for (const [col, value] of Object.entries(row)) {
          if (EXCLUDED_DB_COLUMNS.has(col.toLowerCase())) continue;
          if (value === null || value === undefined) continue;
          if (typeof value !== "string") {
            parts.push(JSON.stringify(value));
            continue;
          }
          const parsed = parseJsonSafe(value);
          if (parsed && typeof parsed === "object") {
            parts.push(JSON.stringify(sanitizeSearchValue(parsed)));
          } else {
            parts.push(value);
          }
        }
        const text = parts.join("\n");
        const fallbackHit = searchDocument(text, query, metadata);
        const chosen =
          preferredHit && (!fallbackHit || !fallbackHit.timestamp)
            ? preferredHit
            : fallbackHit || preferredHit;
        if (chosen) hits.push(chosen);
      }
    }
  } finally {
    db.close();
  }
  return hits;
}

function searchSummariesJson(c, query) {
  if (!query || !c.dataDir) return [];
  const file = path.join(c.dataDir, "summaries.json");
  if (!fs.existsSync(file)) return [];
  let cache;
  try {
    cache = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return [];
  }
  if (!cache || typeof cache !== "object" || Array.isArray(cache)) return [];
  const hits = [];
  for (const [newId, entry] of Object.entries(cache)) {
    if (!entry || !entry.result || typeof entry.result !== "object") continue;
    const clean = sanitizeSearchValue(entry.result);
    const text = JSON.stringify(clean);
    const hit = searchDocument(text, query, {
      source: "summaries",
      lectureId: String(newId),
      documentId: String(newId),
    });
    if (hit) hits.push(hit);
  }
  return hits;
}

function sanitizeScreenshot(row) {
  if (!row || typeof row !== "object") return row;
  return {
    id: row.id,
    lectureId: row.lectureId,
    assetKey: row.assetKey || "default",
    positionMs: Math.max(0, Number(row.positionMs) || 0),
    width: row.width ?? null,
    height: row.height ?? null,
    noteId: row.noteId ?? null,
    createdAt: row.createdAt ?? null,
  };
}

function normalizeTag(raw) {
  const tag = String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^#+/, "")
    .trim();
  if (!tag) throw new RpcError(-32602, "Tag must be a non-empty string.");
  if (tag.length > 24)
    throw new RpcError(-32602, "Tag must be at most 24 characters.");
  if (/[\u0000-\u001f\u007f]/.test(tag))
    throw new RpcError(-32602, "Tag contains invalid control characters.");
  return tag;
}

function validateToolArguments(tool, args) {
  if (
    args === null ||
    typeof args !== "object" ||
    Array.isArray(args)
  ) {
    throw new RpcError(-32602, "Tool arguments must be a JSON object.");
  }
  const schema = tool.inputSchema;
  const props = schema.properties || {};
  for (const key of Object.keys(args)) {
    if (!Object.prototype.hasOwnProperty.call(props, key)) {
      throw new RpcError(-32602, `Unknown argument: ${key}`);
    }
  }
  for (const req of schema.required || []) {
    if (
      args[req] === undefined ||
      args[req] === null ||
      (typeof args[req] === "string" && !args[req].trim())
    ) {
      throw new RpcError(-32602, `Missing required argument: ${req}`);
    }
  }
  for (const [key, prop] of Object.entries(props)) {
    const val = args[key];
    if (val === undefined) continue;
    if (prop.type === "string" && typeof val !== "string") {
      throw new RpcError(-32602, `Argument ${key} must be a string.`);
    }
    if (
      prop.type === "number" &&
      (typeof val !== "number" || !Number.isFinite(val))
    ) {
      throw new RpcError(-32602, `Argument ${key} must be a finite number.`);
    }
    if (prop.type === "boolean" && typeof val !== "boolean") {
      throw new RpcError(-32602, `Argument ${key} must be a boolean.`);
    }
    if (prop.enum && !prop.enum.includes(val)) {
      throw new RpcError(
        -32602,
        `Invalid value for ${key}: ${val}. Expected one of: ${prop.enum.join(", ")}`,
      );
    }
  }
}

async function call(name, args, c) {
  const tool = toolByName.get(name);
  if (!tool) throw new RpcError(-32602, `Unknown tool: ${name}`);
  validateToolArguments(tool, args);

  if (name === "smartclass_doctor") return app.doctor(c);
  if (name === "smartclass_list_courses") {
    const items = await app.listCourses(c, args);
    return { count: items.length, items };
  }
  if (name === "smartclass_get_timetable") {
    const items = await app.timetable(c, args);
    return { count: items.length, items };
  }
  if (name === "smartclass_get_session") {
    const ref = args.ref.trim();
    const items = await app.client(c).getMyVideos({ pageSize: 100 });
    const lecture = items.find((x) => x.NewID === ref);
    if (!lecture) return { found: false, error: "Session not found" };
    const dbFile = path.join(c.dataDir, "content.db");
    if (!fs.existsSync(dbFile)) {
      return {
        found: true,
        lecture,
        playback: null,
        notes: [],
        screenshots: [],
      };
    }
    const repo = await app.openRepo(c);
    try {
      const screenshots = await repo.listScreenshots(ref);
      return {
        found: true,
        lecture,
        playback: await repo.getPlayback({ lectureId: ref }),
        notes: await repo.listNotes(ref),
        screenshots: screenshots.map(sanitizeScreenshot),
      };
    } finally {
      await repo.close();
    }
  }
  if (
    name === "smartclass_get_study_doc" ||
    name === "smartclass_export_study"
  ) {
    const study = require(
      path.resolve(__dirname, "../../desktop/src/study-cli"),
    );
    const out = [];
    const errOut = [];
    const command = name === "smartclass_get_study_doc" ? "show" : "export";
    const argv = [command, String(args.newId), "--data-dir", c.dataDir];
    if (command === "export") {
      argv.push(
        "--format",
        args.format || "markdown",
        "--output",
        String(args.output),
      );
    }
    const code = await study.runStudyCli(argv, {
      stdout: { write: (s) => out.push(s) },
      stderr: { write: (s) => errOut.push(s) },
    });
    if (code) {
      const errText = errOut.join("").trim() || out.join("").trim();
      let msg = errText;
      try {
        const parsed = JSON.parse(errText);
        if (parsed?.error?.message) msg = parsed.error.message;
      } catch {}
      throw new Error(msg || `study-cli exited with code ${code}`);
    }
    return JSON.parse(out.join(""));
  }
  if (name === "smartclass_list_notes") {
    const db = dbFor(c, true);
    if (!db) return { notes: [], screenshots: [] };
    try {
      const notes = tableExists(db, "notes")
        ? db
            .prepare(
              "SELECT id,lecture_id AS lectureId,position_ms AS positionMs,body,created_at AS createdAt FROM notes WHERE deleted_at IS NULL AND draft=0 ORDER BY updated_at DESC",
            )
            .all()
        : [];
      const screenshots = tableExists(db, "screenshots")
        ? db
            .prepare(
              "SELECT id,lecture_id AS lectureId,position_ms AS positionMs,width,height,created_at AS createdAt FROM screenshots",
            )
            .all()
        : [];
      return { notes, screenshots };
    } finally {
      db.close();
    }
  }
  if (name === "smartclass_manage_tags") {
    const action = args.action;
    const id = args.newId ? args.newId.trim() : "";
    if (action === "add" || action === "remove") {
      if (!id) {
        throw new RpcError(
          -32602,
          `Argument newId is required for action=${action}.`,
        );
      }
      normalizeTag(args.tag);
    }
    if (action === "list") {
      const db = dbFor(c, true);
      if (!db) return { action, newId: id || null, tags: [] };
      try {
        if (!tableExists(db, "tags")) {
          return { action, newId: id || null, tags: [] };
        }
        if (id) {
          const rows = db
            .prepare(
              "SELECT name FROM tags WHERE scope_type=? AND scope_id=? ORDER BY name_key",
            )
            .all("lecture", id);
          return { action, newId: id, tags: rows };
        }
        const rows = db
          .prepare(
            "SELECT scope_type AS scopeType, scope_id AS scopeId, name FROM tags ORDER BY scope_id, name_key",
          )
          .all();
        return { action, newId: null, tags: rows };
      } finally {
        db.close();
      }
    }

    const cleanTag = normalizeTag(args.tag);
    const db = dbFor(c, false);
    if (!db) {
      if (action === "remove") {
        return { action, newId: id, tags: [] };
      }
      const repo = await app.openRepo(c);
      try {
        const names = await repo.addTag({
          scopeType: "lecture",
          scopeId: id,
          tag: cleanTag,
        });
        return {
          action,
          newId: id,
          tags: names.map((name) => ({ name })),
        };
      } finally {
        await repo.close();
      }
    }
    try {
      if (!tableExists(db, "tags")) {
        if (action === "remove") return { action, newId: id, tags: [] };
        db.exec(
          "CREATE TABLE IF NOT EXISTS tags(scope_type TEXT NOT NULL, scope_id TEXT NOT NULL, name TEXT NOT NULL, name_key TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(scope_type, scope_id, name_key))",
        );
      }
      if (action === "add") {
        db.prepare(
          "INSERT OR IGNORE INTO tags(scope_type,scope_id,name,name_key,created_at) VALUES(?,?,?,?,?)",
        ).run(
          "lecture",
          id,
          cleanTag,
          cleanTag.toLocaleLowerCase("zh-CN"),
          new Date().toISOString(),
        );
      } else {
        db.prepare(
          "DELETE FROM tags WHERE scope_type=? AND scope_id=? AND name_key=?",
        ).run("lecture", id, cleanTag.toLocaleLowerCase("zh-CN"));
      }
      const rows = db
        .prepare(
          "SELECT name FROM tags WHERE scope_type=? AND scope_id=? ORDER BY name_key",
        )
        .all("lecture", id);
      return { action, newId: id, tags: rows };
    } finally {
      db.close();
    }
  }
  if (name === "smartclass_search_transcripts") {
    const query = args.query.trim().toLocaleLowerCase();
    const hits = [
      ...searchVault(c, query),
      ...searchKnowledgeDb(c, query),
      ...searchSummariesJson(c, query),
    ];
    return { query: args.query.trim(), count: hits.length, items: hits };
  }
  throw new RpcError(-32602, `Unknown tool: ${name}`);
}

async function handle(m, c) {
  if (!m || typeof m !== "object" || Array.isArray(m)) {
    return {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid Request" },
    };
  }
  const hasId = Object.prototype.hasOwnProperty.call(m, "id");
  const id = hasId ? m.id : undefined;
  const method = m.method;
  if (typeof method !== "string" || !method) {
    return {
      jsonrpc: "2.0",
      id: hasId ? id : null,
      error: { code: -32600, message: "Invalid Request" },
    };
  }
  const isNotification = !hasId || id === undefined;
  if (isNotification) {
    return null;
  }
  const rawParams = m.params === undefined || m.params === null ? {} : m.params;
  if (typeof rawParams !== "object" || Array.isArray(rawParams)) {
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32602, message: "Invalid params" },
    };
  }
  const params = rawParams;
  const ok = (res) => ({ jsonrpc: "2.0", id, result: res });
  const err = (code, message) => ({
    jsonrpc: "2.0",
    id,
    error: { code, message },
  });

  let config;
  try {
    config = c || app.readConfig();
  } catch (e) {
    return err(-32000, e.message || String(e));
  }

  try {
    switch (method) {
      case "initialize":
        return ok({
          protocolVersion: "2024-11-05",
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: "buct-smartclass", version: "1.0.0" },
        });
      case "ping":
        return ok({});
      case "tools/list":
        return ok({ tools });
      case "tools/call": {
        if (typeof params.name !== "string" || !params.name) {
          return err(-32602, "Missing tool name");
        }
        const toolArgs =
          params.arguments === undefined ? {} : params.arguments;
        try {
          const out = await call(params.name, toolArgs, config);
          return ok(result(out));
        } catch (e) {
          if (e instanceof RpcError && e.rpcCode) {
            return err(e.rpcCode, e.message);
          }
          return ok({
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  error: {
                    code: e?.code || "TOOL_ERROR",
                    message: e?.message || String(e),
                  },
                }),
              },
            ],
            isError: true,
          });
        }
      }
      case "resources/list":
        return ok({
          resources: [
            {
              uri: "smartclass://courses",
              name: "Courses",
              mimeType: "application/json",
            },
            {
              uri: "smartclass://notes",
              name: "Notes",
              mimeType: "application/json",
            },
            {
              uri: "smartclass://vault",
              name: "Study vault",
              mimeType: "application/json",
            },
          ],
        });
      case "resources/read": {
        let value;
        if (params.uri === "smartclass://courses")
          value = await app.listCourses(config);
        else if (params.uri === "smartclass://notes")
          value = await call("smartclass_list_notes", {}, config);
        else if (params.uri === "smartclass://vault")
          value = listVaultFiles(config);
        else return err(-32602, "Unknown resource");
        return ok({
          contents: [
            {
              uri: params.uri,
              mimeType: "application/json",
              text: JSON.stringify(value),
            },
          ],
        });
      }
      default:
        return err(-32601, "Method not found");
    }
  } catch (e) {
    if (e instanceof RpcError && e.rpcCode) return err(e.rpcCode, e.message);
    return err(-32000, e.message || String(e));
  }
}

async function serve(input = process.stdin, output = process.stdout) {
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      output.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        }) + "\n",
      );
      continue;
    }
    const response = await handle(msg);
    if (response) output.write(JSON.stringify(response) + "\n");
  }
}

module.exports = { serve, handle, tools };
