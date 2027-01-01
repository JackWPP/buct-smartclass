"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { spawnSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const bin = require("../bin/buct-sc");
const app = require("../src/app");
const mcp = require("../src/mcp-server");
const pkg = require("../package.json");

function captureRun(argv, extraEnv = {}) {
  const stdout = [];
  const stderr = [];
  const savedEnv = {};
  for (const [k, v] of Object.entries(extraEnv)) {
    savedEnv[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return bin
    .run(argv, {
      stdout: {
        write: (chunk) => {
          stdout.push(String(chunk));
          return true;
        },
      },
      stderr: {
        write: (chunk) => {
          stderr.push(String(chunk));
          return true;
        },
      },
    })
    .then((code) => ({
      code,
      stdout: stdout.join(""),
      stderr: stderr.join(""),
    }))
    .finally(() => {
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });
}

test("CLI parser handles flags, --flag=value, -h, --version, and rejects unknown flags", async () => {
  const parsed = bin.parse([
    "courses",
    "--search",
    "math",
    "--json",
    "--limit=4",
  ]);
  assert.deepEqual(parsed.values, ["courses"]);
  assert.equal(parsed.opts.search, "math");
  assert.equal(parsed.opts.json, true);
  assert.equal(parsed.opts.limit, "4");

  const helpShort = bin.parse(["-h"]);
  assert.equal(helpShort.opts.help, true);

  assert.throws(() => bin.parse(["courses", "--unknown-flag", "pos"]), {
    code: "INVALID_ARGUMENTS",
  });
  assert.throws(() => bin.parse(["courses", "--limit"]), {
    code: "INVALID_ARGUMENTS",
  });

  const ver = await captureRun(["--version"]);
  assert.equal(ver.code, 0);
  assert.equal(ver.stdout.trim(), pkg.version);

  const badFlagJson = await captureRun(["courses", "--nope", "--json"]);
  assert.equal(badFlagJson.code, 1);
  assert.equal(JSON.parse(badFlagJson.stdout).error.code, "INVALID_ARGUMENTS");
});

test("malformed config.json formats cleanly under --json", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "buct-badcfg-"));
  const cfgPath = path.join(dir, "config.json");
  fs.writeFileSync(cfgPath, "{ bad json", "utf8");
  try {
    const res = await captureRun(["vpn", "status", "--json"], {
      BUCT_SC_CONFIG: cfgPath,
    });
    assert.equal(res.code, 1);
    const body = JSON.parse(res.stdout);
    assert.equal(body.error.code, "CONFIG_ERROR");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("qrHalf renders real qrcode BitMatrix and 2D array", () => {
  const QR = bin.loadQrCode();
  assert.ok(QR, "qrcode package should load from cli or desktop node_modules");
  const modules = QR.create("https://example.invalid/scan?guid=test123", {
    errorCorrectionLevel: "M",
  }).modules;
  assert.equal(typeof modules.size, "number");
  assert.equal(typeof modules.get, "function");
  const rendered = bin.qrHalf(modules);
  assert.ok(rendered.length > 50);
  assert.match(rendered, /[█▀▄ ]/);

  const small = bin.qrHalf([
    [true, false],
    [false, true],
  ]);
  assert.equal(small, "▀▄\n");
});

test("readSecret handles backspace, pasted CRLF, and Ctrl+C abort (exit 130)", async () => {
  const makeFakeTty = () => {
    const em = new EventEmitter();
    em.isTTY = true;
    em.rawMode = false;
    em.setRawMode = (v) => {
      em.rawMode = v;
    };
    em.resume = () => {};
    em.pause = () => {};
    return em;
  };

  const errOut = [];
  const fakeIn1 = makeFakeTty();
  const p1 = bin.readSecret("Pass: ", {
    stdin: fakeIn1,
    stderr: { write: (s) => errOut.push(s) },
  });
  fakeIn1.emit("data", Buffer.from("ab\x08c\u007fd"));
  fakeIn1.emit("data", Buffer.from("ef\r\n"));
  assert.equal(await p1, "adef");
  assert.equal(fakeIn1.rawMode, false);
  assert.equal(errOut.join(""), "Pass: \n");

  const fakeIn2 = makeFakeTty();
  const p2 = bin.readSecret("Pass: ", {
    stdin: fakeIn2,
    stderr: { write: () => {} },
  });
  fakeIn2.emit("data", Buffer.from("xy\u0003"));
  await assert.rejects(p2, (e) => e.code === "ABORTED" && e.exitCode === 130);
  assert.equal(fakeIn2.rawMode, false);
});

test("sanitizeInspectResult strips signed query tokens from tracks, indexUrl, and info", () => {
  const sanitized = bin.sanitizeInspectResult({
    info: {
      NewID: "abc",
      DownFileUrl: "https://vod.smartclass.cn/a.mp4?timestamp=123&authKey=secret",
      VideoSegmentInfo: [
        {
          ID: "1",
          IndexJsonFileUri:
            "https://vod.smartclass.cn/seg1/Index.json?timestamp=123&authKey=secret",
        },
      ],
    },
    segments: [
      {
        index: 1,
        indexUrl:
          "https://vod.smartclass.cn/seg1/Index.json?timestamp=123&authKey=secret",
        tracks: [
          {
            name: "Video1",
            url: "https://vod.smartclass.cn/seg1/Video1.mp4?timestamp=123&authKey=secret",
          },
        ],
      },
    ],
  });
  assert.equal(
    sanitized.segments[0].indexUrl,
    "https://vod.smartclass.cn/seg1/Index.json",
  );
  assert.equal(
    sanitized.segments[0].tracks[0].url,
    "https://vod.smartclass.cn/seg1/Video1.mp4",
  );
  assert.equal(
    sanitized.info.VideoSegmentInfo[0].IndexJsonFileUri,
    "https://vod.smartclass.cn/seg1/Index.json",
  );
  assert.equal(sanitized.info.DownFileUrl, "https://vod.smartclass.cn/a.mp4");
});

test("vpn config saves only explicitly configured fields, validates mode, and supports kebab/camel flags", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "buct-vpncfg-"));
  const cfgPath = path.join(dir, "config.json");
  const envDataDir = path.join(dir, "env-data");
  fs.mkdirSync(envDataDir);
  try {
    const res = await captureRun(
      [
        "vpn",
        "config",
        "--mode=webvpn",
        "--dns-servers",
        "202.4.130.101, 223.5.5.5",
        "--webvpn-host=w.buct.edu.cn",
        "--json",
      ],
      { BUCT_SC_CONFIG: cfgPath, BUCT_APP_DATA_DIR: envDataDir },
    );
    assert.equal(res.code, 0, res.stderr);
    const saved = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    assert.equal(saved.mode, "webvpn");
    assert.deepEqual(saved.dnsServers, ["202.4.130.101", "223.5.5.5"]);
    assert.equal(saved.webvpnHost, "w.buct.edu.cn");
    assert.equal(
      saved.dataDir,
      undefined,
      "auto-resolved dataDir must not be persisted into config.json",
    );

    const prevCfg = process.env.BUCT_SC_CONFIG;
    const prevData = process.env.BUCT_APP_DATA_DIR;
    process.env.BUCT_SC_CONFIG = cfgPath;
    process.env.BUCT_APP_DATA_DIR = envDataDir;
    try {
      const read = app.readConfig();
      assert.equal(read.dataDir, envDataDir);
    } finally {
      if (prevCfg === undefined) delete process.env.BUCT_SC_CONFIG;
      else process.env.BUCT_SC_CONFIG = prevCfg;
      if (prevData === undefined) delete process.env.BUCT_APP_DATA_DIR;
      else process.env.BUCT_APP_DATA_DIR = prevData;
    }

    const badMode = await captureRun(
      ["vpn", "config", "--mode", "invalid", "--json"],
      { BUCT_SC_CONFIG: cfgPath },
    );
    assert.equal(badMode.code, 1);
    assert.equal(JSON.parse(badMode.stdout).error.code, "INVALID_ARGUMENTS");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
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

test("app.client enforces WEBVPN_AUTH_REQUIRED in webvpn mode and prefers direct in auto mode", () => {
  assert.throws(
    () => app.client({ mode: "webvpn", sessionPath: "missing.json" }),
    (e) => e.code === "WEBVPN_AUTH_REQUIRED",
  );
  const autoClient = app.client({
    mode: "auto",
    sessionPath: "missing.json",
    webvpn: { ticketName: "wengine_vpn_ticket_x", ticketValue: "stale" },
  });
  assert.equal(autoClient.webvpn, null);
});

test("course grouping wires by-day and sorts undated last in by-week", () => {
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
    {
      NewID: "c",
      Title: "Math",
      CourseName: "Math",
      Teachers: "T",
      StartTime: "",
    },
  ];
  const byDay = app.group(items, true, false);
  assert.equal(byDay.length, 1);
  assert.equal(byDay[0].groupBy, "day");
  assert.equal(byDay[0].sessions[0].day, "2026-01-01");
  assert.equal(byDay[0].sessions.at(-1).day, "undated");

  const byWeek = app.group(items, false, true);
  assert.equal(byWeek.length, 1);
  assert.equal(byWeek[0].groupBy, "week");
  assert.equal(byWeek[0].sessions[0].week, "2025-12-29");
  assert.equal(byWeek[0].sessions.at(-1).week, "undated");
});

test("timetable handles short lectures, missing StopTime, camelCase stopTime, overlaps, interleaved courses, and week validation", () => {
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
      NewID: "interleaved",
      CourseName: "Physics",
      Teachers: "Dr. Zhao",
      ClassRoomName: "B202",
      startTime: "2026-10-12 08:30:00",
      stopTime: "2026-10-12 09:15:00",
    },
    {
      NewID: "two-overlap",
      CourseName: "Mathematics",
      Teachers: "Dr. Lin",
      ClassRoomName: "A101",
      StartTime: "2026-10-12 08:44:00",
      stopTime: "2026-10-12 09:45:00",
    },
    {
      NewID: "short-lecture",
      CourseName: "Briefing",
      Teachers: "Dr. Wu",
      ClassRoomName: "A101",
      StartTime: "2026-10-12 08:50:00",
      StopTime: "2026-10-12 09:00:00",
    },
    {
      NewID: "no-stop",
      CourseName: "Seminar",
      Teachers: "Dr. Sun",
      ClassRoomName: "C303",
      StartTime: "2026-10-12 09:50:00",
    },
  ]);

  const math = meetings.find((m) => m.name === "Mathematics");
  assert.ok(math);
  assert.deepEqual(math.lectureIds, ["one", "two-overlap"]);
  assert.equal(math.weekday, "星期一");
  assert.equal(math.periods, "1-2");
  assert.equal(math.stopTime, "09:45");

  const briefing = meetings.find((m) => m.name === "Briefing");
  assert.equal(briefing.periods, "2-2");

  const seminar = meetings.find((m) => m.name === "Seminar");
  assert.equal(seminar.periods, "3-3");

  assert.throws(() => app.buildTimetable([], { week: "abc" }), {
    code: "INVALID_WEEK",
  });
  assert.throws(() => app.buildTimetable([], { week: 0 }), {
    code: "INVALID_WEEK",
  });
  assert.throws(() => app.buildTimetable([], { week: 54 }), {
    code: "INVALID_WEEK",
  });
});

test("pipeline, favorites, tags, and study handle missing DB cleanly and idempotently", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "buct-local-"));
  const cfgPath = path.join(dir, "config.json");
  const dataDir = path.join(dir, "data");
  fs.mkdirSync(dataDir);
  fs.writeFileSync(cfgPath, JSON.stringify({ dataDir }), "utf8");
  const env = { BUCT_SC_CONFIG: cfgPath, BUCT_APP_DATA_DIR: dataDir };
  try {
    // pipeline with missing content.db -> []
    const pipeMissing = await captureRun(["pipeline", "--json"], env);
    assert.equal(pipeMissing.code, 0);
    assert.deepEqual(JSON.parse(pipeMissing.stdout), []);
    assert.equal(fs.existsSync(path.join(dataDir, "content.db")), false);

    // favorites list with missing DB -> [] without creating content.db
    const favListEmpty = await captureRun(["favorites", "list", "--json"], env);
    assert.equal(favListEmpty.code, 0);
    assert.deepEqual(JSON.parse(favListEmpty.stdout), []);
    assert.equal(fs.existsSync(path.join(dataDir, "content.db")), false);

    // tags list with missing DB -> [] without creating content.db
    const tagsListEmpty = await captureRun(["tags", "list", "--json"], env);
    assert.equal(tagsListEmpty.code, 0);
    assert.deepEqual(JSON.parse(tagsListEmpty.stdout), []);
    assert.equal(fs.existsSync(path.join(dataDir, "content.db")), false);

    // unknown subcommands rejected cleanly
    assert.equal(
      (await captureRun(["favorites", "bogus", "--json"], env)).code,
      1,
    );
    assert.equal((await captureRun(["tags", "bogus", "--json"], env)).code, 1);

    // favorites add is idempotent (not toggle!)
    const add1 = await captureRun(["favorites", "add", "L1", "--json"], env);
    assert.equal(add1.code, 0);
    assert.equal(JSON.parse(add1.stdout).favorite, true);
    const add2 = await captureRun(["favorites", "add", "L1", "--json"], env);
    assert.equal(add2.code, 0);
    assert.equal(JSON.parse(add2.stdout).favorite, true);
    const listAfter = await captureRun(["favorites", "list", "--json"], env);
    assert.equal(JSON.parse(listAfter.stdout).length, 1);

    // tags add + tags list <id> filters by id
    assert.equal(
      (await captureRun(["tags", "add", "L1", "exam", "--json"], env)).code,
      0,
    );
    assert.equal(
      (await captureRun(["tags", "add", "L2", "other", "--json"], env)).code,
      0,
    );
    const tagsForL1 = await captureRun(["tags", "list", "L1", "--json"], env);
    assert.deepEqual(JSON.parse(tagsForL1.stdout), ["exam"]);

    // study keeps stdout and stderr strictly separated
    const studyErr = await captureRun(
      ["study", "show", "nonexistent", "--data-dir", dataDir],
      env,
    );
    assert.equal(studyErr.code, 1);
    assert.equal(studyErr.stdout, "");
    assert.equal(JSON.parse(studyErr.stderr).error.code, "STUDY_NOT_FOUND");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("buct-sc whoami returns clean loggedIn:false on expired session", async () => {
  const origClient = app.client;
  app.client = () => ({
    whoami: async () => {
      throw new app.core.SessionExpired();
    },
  });
  try {
    const res = await captureRun(["whoami", "--json"]);
    assert.equal(res.code, 1);
    assert.deepEqual(JSON.parse(res.stdout), {
      loggedIn: false,
      reason: "session_expired",
    });
  } finally {
    app.client = origClient;
  }
});

test("config resolves BUCT_SESSION_PATH and separates dataDir from sessionPath", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "buct-sesspath-"));
  const cfgPath = path.join(dir, "config.json");
  const customData = path.join(dir, "study-data");
  const customSess = path.join(dir, "custom-session.json");
  fs.mkdirSync(customData);

  const prev = {
    BUCT_SC_CONFIG: process.env.BUCT_SC_CONFIG,
    BUCT_APP_DATA_DIR: process.env.BUCT_APP_DATA_DIR,
    BUCT_SESSION_PATH: process.env.BUCT_SESSION_PATH,
  };
  process.env.BUCT_SC_CONFIG = cfgPath;
  process.env.BUCT_APP_DATA_DIR = customData;
  process.env.BUCT_SESSION_PATH = customSess;
  try {
    const c = app.readConfig();
    assert.equal(c.dataDir, customData);
    assert.equal(c.sessionPath, customSess);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("buct-sc lazy-loads node:sqlite so unrelated commands emit no SQLite warning", () => {
  const proc = spawnSync(
    process.execPath,
    [path.resolve(__dirname, "../bin/buct-sc.js"), "--version"],
    { encoding: "utf8", windowsHide: true },
  );
  assert.equal(proc.status, 0);
  assert.equal(proc.stdout.trim(), pkg.version);
  assert.equal(proc.stderr.includes("SQLite"), false, proc.stderr);
});

test("MCP protocol robustness, schemas, notifications, and error handling", async () => {
  const config = app.readConfig();

  // Non-object JSON values -> -32600 without crashing
  for (const invalid of [null, 123, "str", [], { id: 1, method: 42 }]) {
    const res = await mcp.handle(invalid, config);
    assert.equal(res.error.code, -32600);
  }

  // Notifications (no id) -> null (no response emitted)
  assert.equal(
    await mcp.handle({ jsonrpc: "2.0", method: "notifications/initialized" }, config),
    null,
  );
  assert.equal(
    await mcp.handle({ jsonrpc: "2.0", method: "ping" }, config),
    null,
  );

  // params: null handled cleanly
  let response = await mcp.handle(
    { jsonrpc: "2.0", id: 1, method: "initialize", params: null },
    config,
  );
  assert.equal(response.result.serverInfo.name, "buct-smartclass");

  // All 9 tools have required/enum schemas
  response = await mcp.handle(
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    config,
  );
  assert.equal(response.result.tools.length, 9);
  const byName = new Map(response.result.tools.map((t) => [t.name, t]));
  assert.deepEqual(byName.get("smartclass_get_session").inputSchema.required, ["ref"]);
  assert.deepEqual(byName.get("smartclass_search_transcripts").inputSchema.required, ["query"]);
  assert.deepEqual(byName.get("smartclass_manage_tags").inputSchema.properties.action.enum, [
    "list",
    "add",
    "remove",
  ]);
  assert.deepEqual(byName.get("smartclass_export_study").inputSchema.properties.format.enum, [
    "markdown",
    "obsidian",
    "zip",
    "json",
  ]);

  // Unknown tool / missing required / bad enum -> -32602
  response = await mcp.handle(
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "nope", arguments: {} } },
    config,
  );
  assert.equal(response.error.code, -32602);

  response = await mcp.handle(
    {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "smartclass_get_session", arguments: {} },
    },
    config,
  );
  assert.equal(response.error.code, -32602);

  response = await mcp.handle(
    {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "smartclass_manage_tags", arguments: { action: "explode" } },
    },
    config,
  );
  assert.equal(response.error.code, -32602);

  // Runtime tool error -> isError: true
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "buct-mcp-err-"));
  try {
    response = await mcp.handle(
      {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: {
          name: "smartclass_get_study_doc",
          arguments: { newId: "missing-doc" },
        },
      },
      { dataDir: emptyDir, vaultDir: path.join(emptyDir, "vault") },
    );
    assert.equal(response.result.isError, true);
    assert.ok(response.result.content[0].text.includes("missing-doc"));

    // Missing DB returns consistent plain objects (not bare arrays!)
    const notesRes = await mcp.handle(
      {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: { name: "smartclass_list_notes", arguments: {} },
      },
      { dataDir: emptyDir, vaultDir: path.join(emptyDir, "vault") },
    );
    assert.deepEqual(notesRes.result.structuredContent, {
      notes: [],
      screenshots: [],
    });
  } finally {
    fs.rmSync(emptyDir, { recursive: true, force: true });
  }
});

test("MCP searches vault, real knowledge_docs schema, ai_states, and summaries.json without leaking paths", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "buct-mcp-"));
  const dataDirectory = path.join(directory, "data");
  const vaultDirectory = path.join(directory, "vault");
  const nestedVault = path.join(vaultDirectory, "nested");
  fs.mkdirSync(dataDirectory);
  fs.mkdirSync(nestedVault, { recursive: true });
  fs.writeFileSync(
    path.join(nestedVault, "week.md"),
    'Saved transcript with NewID: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" at 01:23: spectral signal observed.',
  );
  fs.writeFileSync(
    path.join(dataDirectory, "summaries.json"),
    JSON.stringify({
      bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb: {
        filePath: path.join(directory, "secret.mp4"),
        result: {
          overview: "04:56 spectral signal summary",
          meta: { baseUrl: "https://secret.invalid/?apiKey=NOPE" },
        },
      },
    }),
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
    CREATE TABLE knowledge_docs(
      id TEXT PRIMARY KEY, scope_type TEXT, scope_key TEXT, course_key TEXT,
      course_name TEXT, title TEXT, date_range TEXT, lecture_ids_json TEXT,
      doc_json TEXT, markdown TEXT, vault_path TEXT, engine TEXT,
      created_at TEXT, updated_at TEXT
    );
    INSERT INTO notes VALUES('n1', 'L1', 123000, 'Remember this', 0, 'now', 'now', NULL);
    INSERT INTO screenshots VALUES('s1', 'L1', 123000, 640, 480, 'now');
    INSERT INTO ai_states VALUES('a1', 'transcript', 'L2', 'SECRET_FP_TOKEN',
      '{"text":"02:34 spectral signal found"}', 'now');
    INSERT INTO knowledge_docs VALUES(
      'd1', 'session', 'k1', 'ck1', 'DSP', 'Week 1', '2026-01-01',
      '["L3","L4"]', '{"summary":"03:45 spectral signal stored"}',
      'markdown spectral signal', 'C:\\Users\\secret\\vault\\doc.md',
      'llm', 'now', 'now'
    );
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
    assert.equal(response.result.structuredContent.tags[0].name, "review");

    // List all tags when newId omitted
    response = await mcp.handle(
      {
        jsonrpc: "2.0",
        id: 61,
        method: "tools/call",
        params: {
          name: "smartclass_manage_tags",
          arguments: { action: "list" },
        },
      },
      config,
    );
    assert.equal(response.result.structuredContent.newId, null);
    assert.equal(response.result.structuredContent.tags[0].name, "review");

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
    const sc = response.result.structuredContent;
    assert.equal(Array.isArray(sc), false, "structuredContent must be an object");
    const hits = sc.items;
    assert.equal(hits.length, 4);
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
          hit.file === "nested/week.md" &&
          hit.lectureId === "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" &&
          hit.timestamp === "01:23",
      ),
    );
    assert.ok(
      hits.some(
        (hit) =>
          hit.source === "summaries" &&
          hit.lectureId === "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" &&
          hit.timestamp === "04:56",
      ),
    );
    // Must not match or leak vault_path or fingerprint
    const serialized = JSON.stringify(sc);
    assert.equal(serialized.includes("SECRET_FP_TOKEN"), false);
    assert.equal(serialized.includes("Users\\secret"), false);
    assert.equal(serialized.includes("apiKey=NOPE"), false);

    // resources/read smartclass://vault lists files recursively with relative paths
    response = await mcp.handle(
      {
        jsonrpc: "2.0",
        id: 8,
        method: "resources/read",
        params: { uri: "smartclass://vault" },
      },
      config,
    );
    const vaultFiles = JSON.parse(response.result.contents[0].text);
    assert.deepEqual(vaultFiles, ["nested/week.md"]);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("MCP smartclass_get_session calls getPlayback with object, sanitizes screenshots, and skips creating content.db when absent", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "buct-mcp-sess-"));
  const emptyData = path.join(dir, "empty");
  const populatedData = path.join(dir, "populated");
  fs.mkdirSync(emptyData);
  fs.mkdirSync(populatedData);

  const origClient = app.client;
  app.client = () => ({
    getMyVideos: async () => [{ NewID: "L1", Title: "Demo Lecture" }],
  });
  try {
    // 1. Absent content.db -> returns lecture without creating content.db
    const res1 = await mcp.handle(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "smartclass_get_session", arguments: { ref: "L1" } },
      },
      { dataDir: emptyData, vaultDir: path.join(emptyData, "vault") },
    );
    assert.equal(res1.result.isError, undefined);
    assert.equal(res1.result.structuredContent.found, true);
    assert.equal(res1.result.structuredContent.playback, null);
    assert.equal(fs.existsSync(path.join(emptyData, "content.db")), false);

    // 2. Populated content.db -> getPlayback({ lectureId }) works & strips screenshot filePath
    const repo = await app.openRepo({ dataDir: populatedData });
    try {
      await repo.updatePlayback({
        lectureId: "L1",
        positionMs: 45000,
        durationMs: 90000,
      });
      await repo.addScreenshot({
        lectureId: "L1",
        positionMs: 10000,
        filePath: path.join(populatedData, "screenshots", "secret-path.png"),
        width: 1280,
        height: 720,
      });
    } finally {
      await repo.close();
    }

    const res2 = await mcp.handle(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "smartclass_get_session", arguments: { ref: "L1" } },
      },
      { dataDir: populatedData, vaultDir: path.join(populatedData, "vault") },
    );
    assert.equal(res2.result.isError, undefined);
    assert.equal(res2.result.structuredContent.playback.positionMs, 45000);
    assert.equal(res2.result.structuredContent.screenshots.length, 1);
    assert.equal(res2.result.structuredContent.screenshots[0].filePath, undefined);
    assert.equal(
      JSON.stringify(res2.result.structuredContent).includes("secret-path.png"),
      false,
    );
  } finally {
    app.client = origClient;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("MCP serve() handles stdio stream and reloads config per request", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "buct-mcp-serve-"));
  const cfgPath = path.join(dir, "config.json");
  const vaultA = path.join(dir, "vaultA");
  const vaultB = path.join(dir, "vaultB");
  fs.mkdirSync(vaultA);
  fs.mkdirSync(vaultB);
  fs.writeFileSync(path.join(vaultA, "a.md"), "a");
  fs.writeFileSync(path.join(vaultB, "b.md"), "b");
  fs.writeFileSync(cfgPath, JSON.stringify({ dataDir: dir, vaultDir: vaultA }));

  const prevCfg = process.env.BUCT_SC_CONFIG;
  process.env.BUCT_SC_CONFIG = cfgPath;
  try {
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks = [];
    output.on("data", (d) => chunks.push(d.toString("utf8")));

    const done = mcp.serve(input, output);
    input.write('null\n');
    input.write(
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) +
        "\n",
    );
    input.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "resources/read",
        params: { uri: "smartclass://vault" },
      }) + "\n",
    );
    await new Promise((r) => setTimeout(r, 40));
    fs.writeFileSync(cfgPath, JSON.stringify({ dataDir: dir, vaultDir: vaultB }));
    input.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "resources/read",
        params: { uri: "smartclass://vault" },
      }) + "\n",
    );
    input.end();
    await done;

    const lines = chunks
      .join("")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    assert.equal(lines.length, 3); // null -> -32600, id:1, id:2 (notification emitted nothing!)
    assert.equal(lines[0].error.code, -32600);
    assert.deepEqual(JSON.parse(lines[1].result.contents[0].text), ["a.md"]);
    assert.deepEqual(JSON.parse(lines[2].result.contents[0].text), ["b.md"]);
  } finally {
    if (prevCfg === undefined) delete process.env.BUCT_SC_CONFIG;
    else process.env.BUCT_SC_CONFIG = prevCfg;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("MCP vault discovery bridges legacy knowledge-vault, parses YAML lectureIds, skips duplicate JSONs, and avoids schedule-clock timestamps", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "buct-mcp-kv-"));
  const dataDir = path.join(dir, "data");
  const vaultDir = path.join(dataDir, "vault");
  const legacyDir = path.join(dataDir, "knowledge-vault");
  const docFolder = path.join(legacyDir, "物权法", "meeting-2026-09-14");
  fs.mkdirSync(docFolder, { recursive: true });
  fs.writeFileSync(path.join(legacyDir, "manifest.json"), JSON.stringify({ version: 1, documents: [{ title: "物权法 留置权" }] }));
  fs.writeFileSync(path.join(docFolder, "document.json"), JSON.stringify({ overview: "留置权 JSON 副本" }));
  fs.writeFileSync(
    path.join(docFolder, "index.md"),
    [
      "---",
      'title: "物权法 · 08:00-09:35"',
      'lectureIds: ["0937ce607dac4ed7a162d0666727428e","c43d05bd8a0c4ba686b12bda3e83c581"]',
      "---",
      "",
      "# 物权法 · 08:00-09:35",
      "",
      "在 12:34 讲解留置权的成立要件。",
    ].join("\n"),
  );

  const db = new DatabaseSync(path.join(dataDir, "content.db"));
  db.exec(`
    CREATE TABLE ai_states(key TEXT, kind TEXT, subject_id TEXT, fingerprint TEXT, data TEXT, updated_at TEXT);
    CREATE TABLE knowledge_docs(
      id TEXT PRIMARY KEY, scope_type TEXT, scope_key TEXT, course_key TEXT,
      course_name TEXT, title TEXT, date_range TEXT, lecture_ids_json TEXT,
      doc_json TEXT, markdown TEXT, vault_path TEXT, engine TEXT,
      created_at TEXT, updated_at TEXT
    );
    INSERT INTO ai_states VALUES('summary:0937ce607dac4ed7a162d0666727428e', 'summary', '0937ce607dac4ed7a162d0666727428e', NULL,
      '{"transcript":{"text":"[T001 0:27] 讲解留置权概念\\n[T002 1:05] 留置权效力"}}', 'now');
    INSERT INTO knowledge_docs VALUES(
      'doc-1', 'meeting', '2026-09-14', 'ck1', '物权法', '物权法 · 08:00-09:35', '{}',
      '["0937ce607dac4ed7a162d0666727428e","c43d05bd8a0c4ba686b12bda3e83c581"]',
      '{"overview":"08:00-09:35 留置权"}',
      '---\ntitle: "物权法 · 08:00-09:35"\n---\n\n# 物权法\n\n在 12:34 讲解留置权。',
      'C:\\secret\\index.md', 'pi-agent', 'now', 'now'
    );
  `);
  db.close();

  const config = { dataDir, vaultDir };
  try {
    const vaultRes = await mcp.handle(
      { jsonrpc: "2.0", id: 1, method: "resources/read", params: { uri: "smartclass://vault" } },
      config,
    );
    const files = JSON.parse(vaultRes.result.contents[0].text);
    assert.ok(files.includes("物权法/meeting-2026-09-14/index.md"));

    const searchRes = await mcp.handle(
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "smartclass_search_transcripts", arguments: { query: "留置权" } } },
      config,
    );
    const hits = searchRes.result.structuredContent.items;
    const vaultHits = hits.filter((h) => h.source === "vault");
    assert.equal(vaultHits.length, 1, "must skip manifest.json and sibling document.json duplicates");
    assert.equal(vaultHits[0].file, "物权法/meeting-2026-09-14/index.md");
    assert.equal(vaultHits[0].lectureId, "0937ce607dac4ed7a162d0666727428e");
    assert.deepEqual(vaultHits[0].lectureIds, [
      "0937ce607dac4ed7a162d0666727428e",
      "c43d05bd8a0c4ba686b12bda3e83c581",
    ]);
    assert.equal(vaultHits[0].timestamp, "12:34");

    const aiHit = hits.find((h) => h.source === "ai_states");
    assert.equal(aiHit.timestamp, "0:27");
    assert.equal(aiHit.excerpt.includes("\\n"), false, "ai_states excerpt should search unescaped transcript.text");

    const kdocHit = hits.find((h) => h.source === "knowledge_docs");
    assert.equal(kdocHit.timestamp, "12:34", "must prefer markdown body timestamp over schedule clock range 08:00-09:35");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("explicit config.json dataDir takes precedence in readConfig() and buct-sc study", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "buct-datadir-prec-"));
  const cfgPath = path.join(dir, "config.json");
  const cfgData = path.join(dir, "cfg-data");
  const envData = path.join(dir, "env-data");
  fs.mkdirSync(cfgData);
  fs.mkdirSync(envData);
  fs.writeFileSync(cfgPath, JSON.stringify({ dataDir: cfgData }), "utf8");

  const db = new DatabaseSync(path.join(cfgData, "content.db"));
  db.exec(`
    CREATE TABLE knowledge_docs(
      id TEXT PRIMARY KEY, scope_type TEXT, scope_key TEXT, course_key TEXT,
      course_name TEXT, title TEXT, date_range TEXT, lecture_ids_json TEXT,
      doc_json TEXT, markdown TEXT, vault_path TEXT, engine TEXT,
      created_at TEXT, updated_at TEXT
    );
    INSERT INTO knowledge_docs VALUES(
      'doc-cfg', 'lecture', 'L-CFG', 'ck1', 'Linear Algebra', 'Cfg Study Doc', '{}',
      '["L-CFG"]', '{}', '# Cfg Study Doc', '', 'llm', 'now', 'now'
    );
  `);
  db.close();

  const prevCfg = process.env.BUCT_SC_CONFIG;
  const prevEnv = process.env.BUCT_APP_DATA_DIR;
  process.env.BUCT_SC_CONFIG = cfgPath;
  process.env.BUCT_APP_DATA_DIR = envData;
  try {
    const c = app.readConfig();
    assert.equal(c.dataDir, cfgData);

    const studyRes = await captureRun(["study", "list"], {
      BUCT_SC_CONFIG: cfgPath,
      BUCT_APP_DATA_DIR: envData,
    });
    assert.equal(studyRes.code, 0, studyRes.stderr);
    const body = JSON.parse(studyRes.stdout);
    assert.equal(body.count, 1);
    assert.equal(body.items[0].lectureIds[0], "L-CFG");
  } finally {
    if (prevCfg === undefined) delete process.env.BUCT_SC_CONFIG;
    else process.env.BUCT_SC_CONFIG = prevCfg;
    if (prevEnv === undefined) delete process.env.BUCT_APP_DATA_DIR;
    else process.env.BUCT_APP_DATA_DIR = prevEnv;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("resolveSessionPath isolates new plaintext session.json from Electron Application Support / AppData dirs", () => {
  const cfg = require("../src/config");
  const prevSess = process.env.BUCT_SESSION_PATH;
  const prevData = process.env.BUCT_APP_DATA_DIR;
  delete process.env.BUCT_SESSION_PATH;
  delete process.env.BUCT_APP_DATA_DIR;
  try {
    const macElectronDir = path.join(
      os.tmpdir(),
      "nonexistent-home",
      "Library",
      "Application Support",
      "BUCT SmartClass",
      "data",
    );
    const winElectronDir = path.join(
      os.tmpdir(),
      "nonexistent-home",
      "AppData",
      "Roaming",
      "buct-smartclass-desktop",
      "data",
    );
    assert.equal(cfg.isElectronDataDir(macElectronDir), true);
    assert.equal(cfg.isElectronDataDir(winElectronDir), true);

    const macSession = cfg.resolveSessionPath({}, macElectronDir);
    assert.notEqual(macSession, path.join(macElectronDir, "session.json"));
    const winSession = cfg.resolveSessionPath({}, winElectronDir);
    assert.notEqual(winSession, path.join(winElectronDir, "session.json"));

    const expectedFallback = fs.existsSync(
      path.resolve(__dirname, "../../.smartclass/session.json"),
    )
      ? path.resolve(__dirname, "../../.smartclass/session.json")
      : fs.existsSync(path.join(os.homedir(), ".buct-smartclass", "data", "session.json"))
        ? path.join(os.homedir(), ".buct-smartclass", "data", "session.json")
        : fs.existsSync(path.resolve(__dirname, "../../.smartclass"))
          ? path.resolve(__dirname, "../../.smartclass/session.json")
          : path.join(os.homedir(), ".buct-smartclass", "data", "session.json");
    assert.equal(macSession, expectedFallback);
    assert.equal(winSession, expectedFallback);

    assert.equal(
      cfg.defaultDownloadDir("/usr/local/lib/node_modules/buct-smartclass"),
      path.join(os.homedir(), "Downloads", "BUCT智慧课堂录播"),
    );
    assert.equal(
      cfg.defaultDownloadDir("/opt/buct-smartclass"),
      path.join("/opt/buct-smartclass", "downloads"),
    );
  } finally {
    if (prevSess === undefined) delete process.env.BUCT_SESSION_PATH;
    else process.env.BUCT_SESSION_PATH = prevSess;
    if (prevData === undefined) delete process.env.BUCT_APP_DATA_DIR;
    else process.env.BUCT_APP_DATA_DIR = prevData;
  }
});

test("buct-sc mcp config emits absolute node + script + BUCT_APP_DATA_DIR on darwin", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "buct-mcp-cfg-"));
  const cfgPath = path.join(dir, "config.json");
  const dataDir = path.join(dir, "data");
  fs.mkdirSync(dataDir);
  fs.writeFileSync(cfgPath, JSON.stringify({ dataDir }), "utf8");

  const origDesc = Object.getOwnPropertyDescriptor(process, "platform");
  try {
    Object.defineProperty(process, "platform", { value: "darwin", configurable: true });
    const macRes = await captureRun(["mcp", "config", "--json"], {
      BUCT_SC_CONFIG: cfgPath,
    });
    assert.equal(macRes.code, 0, macRes.stderr);
    const macCfg = JSON.parse(macRes.stdout).mcpServers["buct-smartclass"];
    assert.equal(macCfg.command, process.execPath);
    assert.deepEqual(macCfg.args, [path.resolve(__dirname, "../bin/buct-sc.js"), "mcp"]);
    assert.deepEqual(macCfg.env, { BUCT_APP_DATA_DIR: dataDir });

    Object.defineProperty(process, "platform", { value: "linux", configurable: true });
    const linuxRes = await captureRun(["mcp", "config", "--json"], {
      BUCT_SC_CONFIG: cfgPath,
    });
    assert.equal(linuxRes.code, 0, linuxRes.stderr);
    const linuxCfg = JSON.parse(linuxRes.stdout).mcpServers["buct-smartclass"];
    assert.deepEqual(linuxCfg, { command: "buct-sc", args: ["mcp"] });
  } finally {
    Object.defineProperty(process, "platform", origDesc);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("qrHalf supports 2-cell white quiet zone border and ANSI black-on-white codes", () => {
  const matrix = [
    [true, false],
    [false, true],
  ];
  const plainBorder = bin.qrHalf(matrix, { border: 2, ansi: false });
  assert.equal(plainBorder, "      \n  ▀▄  \n      \n");

  const ansiBorder = bin.qrHalf(matrix, { border: 2, ansi: true });
  const lines = ansiBorder.trimEnd().split("\n");
  assert.equal(lines.length, 3);
  for (const line of lines) {
    assert.ok(line.startsWith("\x1b[38;5;16m\x1b[48;5;255m"));
    assert.ok(line.endsWith("\x1b[0m"));
  }
  assert.equal(lines[0], "\x1b[38;5;16m\x1b[48;5;255m      \x1b[0m");
  assert.equal(lines[1], "\x1b[38;5;16m\x1b[48;5;255m  ▀▄  \x1b[0m");
  assert.equal(lines[2], "\x1b[38;5;16m\x1b[48;5;255m      \x1b[0m");
});
