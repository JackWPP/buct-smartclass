"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const bin = require("../bin/buct-sc");
const app = require("../src/app");
const mcp = require("../src/mcp-server");

test("CLI parser handles flags and values", () => {
  const parsed = bin.parse([
    "courses",
    "--search",
    "math",
    "--json",
    "--limit",
    "4",
  ]);

  assert.deepEqual(parsed.values, ["courses"]);
  assert.equal(parsed.opts.search, "math");
  assert.equal(parsed.opts.json, true);
  assert.equal(parsed.opts.limit, "4");
});

test("config persistence writes restrictive permissions", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "buct-cli-"));
  const configPath = path.join(directory, "config.json");
  const previousPath = process.env.BUCT_SC_CONFIG;
  process.env.BUCT_SC_CONFIG = configPath;

  try {
    const config = app.readConfig();
    config.mode = "webvpn";
    config.dnsServers = ["1.1.1.1"];
    const writtenPath = app.writeConfig(config);

    assert.equal(JSON.parse(fs.readFileSync(writtenPath)).mode, "webvpn");
    if (process.platform !== "win32") {
      assert.equal(fs.statSync(writtenPath).mode & 0o777, 0o600);
    }
  } finally {
    if (previousPath === undefined) delete process.env.BUCT_SC_CONFIG;
    else process.env.BUCT_SC_CONFIG = previousPath;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("course grouping preserves day sessions", () => {
  const items = [
    {
      NewID: "a",
      Title: "Math",
      CourseName: "Math",
      Teachers: "T",
      StartTime: "2026-01-01 10:00:00",
    },
    {
      NewID: "b",
      Title: "Math",
      CourseName: "Math",
      Teachers: "T",
      StartTime: "2026-01-01 11:00:00",
    },
  ];
  const grouped = app.group(items, true);

  assert.equal(grouped.length, 1);
  assert.ok(grouped[0].sessions.length >= 1);
});

test("timetable combines same-course periods with a small gap", () => {
  const meetings = app.buildTimetable([
    {
      NewID: "one",
      CourseName: "Mathematics",
      Teachers: "Dr. Lin",
      ClassRoomName: "A101",
      StartTime: "2026-10-12 08:00:00",
      StopTime: "2026-10-12 08:45:00",
    },
    {
      NewID: "two",
      CourseName: "Mathematics",
      Teachers: "Dr. Lin",
      ClassRoomName: "A101",
      StartTime: "2026-10-12 09:00:00",
      StopTime: "2026-10-12 09:45:00",
    },
    {
      NewID: "other-teacher",
      CourseName: "Mathematics",
      Teachers: "Dr. Wu",
      ClassRoomName: "A101",
      StartTime: "2026-10-12 09:50:00",
      StopTime: "2026-10-12 10:35:00",
    },
  ]);

  assert.equal(meetings.length, 2);
  assert.deepEqual(meetings[0].lectureIds, ["one", "two"]);
  assert.equal(meetings[0].weekday, "星期一");
  assert.equal(meetings[0].periods, "1-2");
  assert.equal(meetings[1].periods, "3-3");
});

test("MCP initialize, tools and resources protocol", async () => {
  const config = app.readConfig();
  let response = await mcp.handle(
    { jsonrpc: "2.0", id: 1, method: "initialize" },
    config,
  );
  assert.equal(response.result.serverInfo.name, "buct-smartclass");

  response = await mcp.handle(
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    config,
  );
  assert.equal(response.result.tools.length, 9);
  assert.ok(
    response.result.tools.some(
      (tool) => tool.name === "smartclass_get_timetable",
    ),
  );

  response = await mcp.handle(
    { jsonrpc: "2.0", id: 3, method: "resources/list" },
    config,
  );
  assert.equal(response.result.resources.length, 3);

  response = await mcp.handle(
    {
      jsonrpc: "2.0",
      id: 4,
      method: "resources/read",
      params: { uri: "smartclass://missing" },
    },
    config,
  );
  assert.equal(response.error.code, -32602);
});

test("MCP searches vault, ai_states and knowledge_docs with metadata", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "buct-mcp-"));
  const dataDirectory = path.join(directory, "data");
  const vaultDirectory = path.join(directory, "vault");
  fs.mkdirSync(dataDirectory);
  fs.mkdirSync(vaultDirectory);
  fs.writeFileSync(
    path.join(vaultDirectory, "week.md"),
    'Saved transcript with NewID: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" at 01:23: spectral signal observed.',
  );

  const database = new DatabaseSync(path.join(dataDirectory, "content.db"));
  database.exec(`
    CREATE TABLE notes(id TEXT, lecture_id TEXT, position_ms INTEGER, body TEXT,
      draft INTEGER, created_at TEXT, updated_at TEXT, deleted_at TEXT);
    CREATE TABLE screenshots(id TEXT, lecture_id TEXT, position_ms INTEGER,
      width INTEGER, height INTEGER, created_at TEXT);
    CREATE TABLE tags(scope_type TEXT, scope_id TEXT, name TEXT, name_key TEXT,
      created_at TEXT);
    CREATE TABLE ai_states(key TEXT, kind TEXT, subject_id TEXT, fingerprint TEXT,
      data TEXT, updated_at TEXT);
    CREATE TABLE knowledge_docs(id TEXT, lecture_id TEXT, timestamp TEXT, body TEXT);
    INSERT INTO notes VALUES('n1', 'L1', 123000, 'Remember this', 0, 'now', 'now', NULL);
    INSERT INTO screenshots VALUES('s1', 'L1', 123000, 640, 480, 'now');
    INSERT INTO ai_states VALUES('a1', 'transcript', 'L2', '',
      '{"text":"02:34 spectral signal found"}', 'now');
    INSERT INTO knowledge_docs VALUES('d1', 'L3', '03:45', 'spectral signal stored');
  `);
  database.close();

  const config = { dataDir: dataDirectory, vaultDir: vaultDirectory };
  try {
    let response = await mcp.handle(
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "smartclass_list_notes", arguments: {} },
      },
      config,
    );
    assert.equal(
      response.result.structuredContent.notes[0].body,
      "Remember this",
    );

    response = await mcp.handle(
      {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: {
          name: "smartclass_manage_tags",
          arguments: { action: "add", newId: "L1", tag: "review" },
        },
      },
      config,
    );
    assert.equal(response.result.structuredContent[0].name, "review");

    response = await mcp.handle(
      {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: {
          name: "smartclass_search_transcripts",
          arguments: { query: "signal" },
        },
      },
      config,
    );
    const hits = response.result.structuredContent;
    assert.equal(hits.length, 3);
    assert.ok(
      hits.some((hit) => hit.source === "ai_states" && hit.lectureId === "L2"),
    );
    assert.ok(
      hits.some(
        (hit) =>
          hit.source === "knowledge_docs" &&
          hit.lectureId === "L3" &&
          hit.timestamp === "03:45",
      ),
    );
    assert.ok(
      hits.some(
        (hit) =>
          hit.source === "vault" &&
          hit.lectureId === "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" &&
          hit.timestamp === "01:23",
      ),
    );

    response = await mcp.handle(
      {
        jsonrpc: "2.0",
        id: 8,
        method: "resources/read",
        params: { uri: "smartclass://vault" },
      },
      config,
    );
    assert.match(response.result.contents[0].text, /week\.md/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
