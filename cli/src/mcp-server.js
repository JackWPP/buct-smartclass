"use strict";
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const { DatabaseSync } = require("node:sqlite");
const app = require("./app");
const tools = [
  ["smartclass_doctor", "Check network and local data health", {}],
  [
    "smartclass_list_courses",
    "List grouped courses",
    { search: { type: "string" }, limit: { type: "number" } },
  ],
  [
    "smartclass_get_timetable",
    "List Class Meetings grouped by weekday and period",
    { week: { type: "number" } },
  ],
  [
    "smartclass_get_session",
    "Get a course session by lecture ID",
    { ref: { type: "string" } },
  ],
  [
    "smartclass_search_transcripts",
    "Search local study documents",
    { query: { type: "string" } },
  ],
  [
    "smartclass_get_study_doc",
    "Read a saved study document",
    { newId: { type: "string" } },
  ],
  ["smartclass_list_notes", "List local notes and screenshots", {}],
  [
    "smartclass_export_study",
    "Export a saved study document",
    {
      newId: { type: "string" },
      format: { type: "string" },
      output: { type: "string" },
    },
  ],
  [
    "smartclass_manage_tags",
    "List/add/remove lecture tags",
    {
      action: { type: "string" },
      newId: { type: "string" },
      tag: { type: "string" },
    },
  ],
].map(([name, description, properties]) => ({
  name,
  description,
  inputSchema: { type: "object", properties, additionalProperties: false },
}));
function dbFor(c, readOnly = true) {
  const file = path.join(c.dataDir, "content.db");
  if (!fs.existsSync(file)) return null;
  return new DatabaseSync(file, { readOnly });
}
function result(value) {
  return {
    content: [{ type: "text", text: JSON.stringify(value) }],
    structuredContent: value,
  };
}
function tableExists(db, tableName) {
  return Boolean(
    db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
      .get(tableName),
  );
}
function lectureIdFromRow(row) {
  return (
    row.lecture_id ||
    row.lectureId ||
    row.new_id ||
    row.newId ||
    row.subject_id ||
    row.subjectId ||
    null
  );
}
function timestampNear(text, index) {
  const window = text.slice(Math.max(0, index - 180), index + 180);
  const match = window.match(/\b(?:\d{1,2}:)?\d{1,2}:\d{2}(?:\.\d+)?\b/);
  return match ? match[0] : null;
}
function lectureIdFromText(text, filePath) {
  const named = text.match(
    /(?:lectureId|lecture_id|newId|new_id|NewID|录播ID)\s*["']?\s*[:=]\s*["']?([a-f\d]{32})/i,
  );
  return (
    named?.[1] ||
    path.basename(filePath || "").match(/[a-f\d]{32}/i)?.[0] ||
    null
  );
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
function searchVault(c, query) {
  const hits = [];
  if (!query || !fs.existsSync(c.vaultDir)) return hits;
  for (const entry of fs.readdirSync(c.vaultDir, { recursive: true })) {
    const fullPath = path.join(c.vaultDir, entry);
    if (!fs.statSync(fullPath).isFile() || !/\.(md|txt|json)$/i.test(fullPath))
      continue;
    const text = fs.readFileSync(fullPath, "utf8");
    const hit = searchDocument(text, query, {
      source: "vault",
      file: path.relative(c.vaultDir, fullPath),
      lectureId: lectureIdFromText(text, fullPath),
    });
    if (hit) hits.push(hit);
  }
  return hits;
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
        const text = Object.values(row)
          .map((value) => {
            if (typeof value !== "string") return JSON.stringify(value ?? "");
            try {
              return JSON.stringify(JSON.parse(value));
            } catch {
              return value;
            }
          })
          .join("\n");
        const hit = searchDocument(text, query, {
          source: tableName,
          lectureId: lectureIdFromRow(row),
          documentId: row.id || row.key || null,
        });
        if (hit) hits.push(hit);
      }
    }
  } finally {
    db.close();
  }
  return hits;
}
async function call(name, args, c) {
  if (name === "smartclass_doctor") return app.doctor(c);
  if (name === "smartclass_list_courses") return app.listCourses(c, args);
  if (name === "smartclass_get_timetable") return app.timetable(c, args);
  if (name === "smartclass_get_session") {
    const items = await app.client(c).getMyVideos({ pageSize: 100 });
    const lecture = items.find((x) => x.NewID === args.ref);
    if (!lecture) return { error: "Session not found" };
    const repo = await app.openRepo(c);
    try {
      return {
        lecture,
        playback: await repo.getPlayback(args.ref),
        notes: await repo.listNotes(args.ref),
        screenshots: await repo.listScreenshots(args.ref),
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
    const command = name === "smartclass_get_study_doc" ? "show" : "export";
    const argv = [command, String(args.newId || ""), "--data-dir", c.dataDir];
    if (command === "export")
      argv.push(
        "--format",
        args.format || "markdown",
        ...(args.output ? ["--output", args.output] : []),
      );
    const code = await study.runStudyCli(argv, {
      stdout: { write: (s) => out.push(s) },
      stderr: { write: (s) => out.push(s) },
    });
    if (code) throw Error(out.join(""));
    return JSON.parse(out.join(""));
  }
  if (["smartclass_list_notes", "smartclass_manage_tags"].includes(name)) {
    const db = dbFor(c, name === "smartclass_list_notes");
    if (!db) return name === "smartclass_list_notes" ? [] : [];
    try {
      if (name === "smartclass_list_notes")
        return {
          notes: db
            .prepare(
              "SELECT id,lecture_id AS lectureId,position_ms AS positionMs,body,created_at AS createdAt FROM notes WHERE deleted_at IS NULL AND draft=0 ORDER BY updated_at DESC",
            )
            .all(),
          screenshots: db
            .prepare(
              "SELECT id,lecture_id AS lectureId,position_ms AS positionMs,width,height,created_at AS createdAt FROM screenshots",
            )
            .all(),
        };
      const id = String(args.newId || "");
      if (args.action === "add")
        db.prepare(
          "INSERT OR IGNORE INTO tags(scope_type,scope_id,name,name_key,created_at) VALUES(?,?,?,?,?)",
        ).run(
          "lecture",
          id,
          String(args.tag || ""),
          String(args.tag || "").toLocaleLowerCase(),
          new Date().toISOString(),
        );
      else if (args.action === "remove")
        db.prepare(
          "DELETE FROM tags WHERE scope_type=? AND scope_id=? AND name_key=?",
        ).run("lecture", id, String(args.tag || "").toLocaleLowerCase());
      return db
        .prepare(
          "SELECT name FROM tags WHERE scope_type=? AND scope_id=? ORDER BY name_key",
        )
        .all("lecture", id);
    } finally {
      db.close();
    }
  }
  if (name === "smartclass_search_transcripts") {
    const query = String(args.query || "").toLowerCase();
    return [...searchVault(c, query), ...searchKnowledgeDb(c, query)];
  }
  throw Error(`Unknown tool: ${name}`);
}
async function handle(m, c) {
  const { id, method, params = {} } = m;
  const ok = (result) => ({ jsonrpc: "2.0", id, result });
  const err = (code, message) => ({
    jsonrpc: "2.0",
    id,
    error: { code, message },
  });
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
      case "tools/call":
        return ok(result(await call(params.name, params.arguments || {}, c)));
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
          value = await app.listCourses(c);
        else if (params.uri === "smartclass://notes")
          value = await call("smartclass_list_notes", {}, c);
        else if (params.uri === "smartclass://vault")
          value = fs.existsSync(c.vaultDir) ? fs.readdirSync(c.vaultDir) : [];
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
        if (method?.startsWith("notifications/")) return null;
        return err(-32601, "Method not found");
    }
  } catch (e) {
    return err(-32000, e.message || String(e));
  }
}
async function serve(input = process.stdin, output = process.stdout) {
  const c = app.readConfig();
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
    const response = await handle(msg, c);
    if (response) output.write(JSON.stringify(response) + "\n");
  }
}
module.exports = { serve, handle, tools };
