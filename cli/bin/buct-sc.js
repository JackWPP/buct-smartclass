#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const pkg = require("../package.json");
const app = require("../src/app");
const mcp = require("../src/mcp-server");

const help = `buct-sc <command> [options]
Commands: login logout whoami session sync courses timetable inspect favorites tags study pipeline vpn doctor mcp
Common flags: --json --help -h --version`;

const BOOLEAN_FLAGS = new Set([
  "json",
  "help",
  "version",
  "force",
  "group",
  "by-day",
  "by-week",
  "yes",
]);

const VALUE_FLAGS = new Set([
  "search",
  "limit",
  "week",
  "track",
  "cookie",
  "timeout",
  "mode",
  "webvpnHost",
  "webvpn-host",
  "proxyUrl",
  "proxy-url",
  "dataDir",
  "data-dir",
  "downloadDir",
  "download-dir",
  "vaultDir",
  "vault-dir",
  "dnsServers",
  "dns-servers",
  "format",
  "output",
]);

function cliError(code, message, exitCode = 1) {
  const err = new Error(message);
  err.code = code;
  err.exitCode = exitCode;
  return err;
}

function parse(argv) {
  const values = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      values.push(...argv.slice(i + 1));
      break;
    }
    if (a === "-h") {
      opts.help = true;
      continue;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const k = eq >= 0 ? a.slice(2, eq) : a.slice(2);
      const inline = eq >= 0 ? a.slice(eq + 1) : undefined;
      if (BOOLEAN_FLAGS.has(k)) {
        if (inline === undefined) opts[k] = true;
        else if (inline === "true" || inline === "1") opts[k] = true;
        else if (inline === "false" || inline === "0") opts[k] = false;
        else
          throw cliError(
            "INVALID_ARGUMENTS",
            `Invalid boolean value for --${k}: ${inline}`,
          );
      } else if (VALUE_FLAGS.has(k)) {
        if (inline !== undefined) {
          opts[k] = inline;
        } else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
          opts[k] = argv[++i];
        } else {
          throw cliError(
            "INVALID_ARGUMENTS",
            `Missing value for option: --${k}`,
          );
        }
      } else {
        throw cliError("INVALID_ARGUMENTS", `Unknown option: --${k}`);
      }
    } else if (a.startsWith("-") && a.length > 1) {
      throw cliError("INVALID_ARGUMENTS", `Unknown option: ${a}`);
    } else {
      values.push(a);
    }
  }
  return { values, opts };
}

function loadQrCode() {
  for (const candidate of [
    "qrcode",
    path.resolve(__dirname, "../../desktop/node_modules/qrcode"),
  ]) {
    try {
      return require(candidate);
    } catch {}
  }
  return null;
}

function qrHalf(matrix, { border = 0, ansi = false } = {}) {
  if (!matrix) return "";
  const isBitMatrix =
    typeof matrix.size === "number" && typeof matrix.get === "function";
  const size = isBitMatrix ? matrix.size : matrix.length;
  const pad = Math.max(0, Number(border) || 0);
  const total = size + pad * 2;
  const rawAt = isBitMatrix
    ? (y, x) => Boolean(y >= 0 && x >= 0 && y < size && x < size && matrix.get(y, x))
    : (y, x) => Boolean(y >= 0 && x >= 0 && y < size && x < size && matrix[y]?.[x]);
  const at = (y, x) => rawAt(y - pad, x - pad);
  const prefix = ansi ? "\x1b[38;5;16m\x1b[48;5;255m" : "";
  const suffix = ansi ? "\x1b[0m" : "";
  let out = "";
  for (let y = 0; y < total; y += 2) {
    let line = "";
    for (let x = 0; x < total; x++) {
      const top = at(y, x);
      const bottom = at(y + 1, x);
      line += top ? (bottom ? "█" : "▀") : bottom ? "▄" : " ";
    }
    out += `${prefix}${line}${suffix}\n`;
  }
  return out;
}

function stripQuery(url) {
  return typeof url === "string" ? url.split("?")[0] : url;
}

function stripUrlQueryRecursive(value) {
  if (Array.isArray(value)) return value.map(stripUrlQueryRecursive);
  if (typeof value === "string") {
    if (/^https?:\/\/[^?\s]+\?.*(?:authKey=|timestamp=|token=|signature=)/i.test(value)) {
      return stripQuery(value);
    }
    return value;
  }
  if (!value || typeof value !== "object") return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = stripUrlQueryRecursive(v);
  }
  return out;
}

function sanitizeInspectResult(item) {
  if (!item || typeof item !== "object") return item;
  const cleaned = stripUrlQueryRecursive(item);
  const segments = Array.isArray(cleaned.segments)
    ? cleaned.segments.map((seg) => ({
        ...seg,
        indexUrl: stripQuery(seg.indexUrl),
        tracks: Array.isArray(seg.tracks)
          ? seg.tracks.map((track) => ({
              ...track,
              url: stripQuery(track.url),
            }))
          : [],
      }))
    : cleaned.segments;
  return { ...cleaned, segments };
}

async function login(c, opts = {}) {
  const timeoutSec = opts.timeout !== undefined ? Number(opts.timeout) : 300;
  if (!Number.isFinite(timeoutSec) || timeoutSec <= 0) {
    throw cliError(
      "INVALID_ARGUMENTS",
      `Invalid --timeout value: ${opts.timeout}`,
    );
  }
  const client = app.client(c);
  if (!opts.force) {
    const existing = await client.whoami().catch(() => null);
    if (existing) {
      return {
        loggedIn: true,
        alreadyLoggedIn: true,
        user: existing,
        sessionPath: c.sessionPath,
      };
    }
  }
  const QR = loadQrCode();
  const deadline = Date.now() + timeoutSec * 1000;
  while (Date.now() < deadline) {
    const { guid } = await client.createGuid();
    const url = app.core.QR_PAYLOAD_TEMPLATE.replace(
      "{guid}",
      encodeURIComponent(guid),
    );
    if (QR) {
      try {
        const matrix = QR.create(url, { errorCorrectionLevel: "M" }).modules;
        const qrDir = path.dirname(c.sessionPath);
        const qrFile = path.join(qrDir, "login_qr.png");
        process.stderr.write(
          `Scan to sign in (refreshing QR every ~80s)\n${qrHalf(matrix, {
            border: 2,
            ansi: Boolean(process.stderr.isTTY),
          })}\n`,
        );
        const png = await QR.toBuffer(url);
        fs.mkdirSync(qrDir, { recursive: true });
        fs.writeFileSync(qrFile, png);
        process.stderr.write(`QR image saved to: ${qrFile}\n`);
      } catch (e) {
        process.stderr.write(`QR renderer unavailable: ${e.message}\n${url}\n`);
      }
    } else {
      process.stderr.write(
        `QR renderer unavailable (install qrcode package); scan URL:\n${url}\n`,
      );
    }
    const start = Date.now();
    let lastStatus = "";
    while (
      Date.now() < deadline &&
      (Date.now() - start < 80000 || lastStatus === "WaitingConfirm")
    ) {
      const waitMs = Math.min(2000, Math.max(0, deadline - Date.now()));
      if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
      if (Date.now() >= deadline) break;
      try {
        const state = await client.pollLogin(guid);
        lastStatus = String(state.status || "");
        if (state.status === "Success") {
          const user = await client.whoami().catch(() => ({
            Name: state.name || "智慧课堂用户",
            UserType: state.userType || 0,
          }));
          const cookies = [...client.cookies.entries()].map(
            ([name, value]) => ({
              name,
              value,
              domain: "buct.smartclass.cn",
              path: "/",
              secure: true,
              expires: null,
            }),
          );
          app.saveSession(c, {
            base_url: "https://buct.smartclass.cn",
            saved_at: new Date().toISOString(),
            user,
            mode: client.webvpn ? "webvpn" : "direct",
            cookies,
          });
          return { loggedIn: true, sessionPath: c.sessionPath };
        }
        if (state.status === "Expired") break;
      } catch (e) {
        if (e.code === "AUTH_REQUIRED") throw e;
      }
    }
  }
  throw cliError("LOGIN_TIMEOUT", "Login timed out waiting for QR scan.");
}

function readSecret(
  prompt,
  { stdin = process.stdin, stderr = process.stderr } = {},
) {
  return new Promise((resolve, reject) => {
    if (!stdin.isTTY) {
      reject(
        cliError(
          "TTY_REQUIRED",
          "vpn login requires an interactive terminal for hidden password entry; use --cookie to import a ticket.",
        ),
      );
      return;
    }
    stderr.write(prompt);
    let value = "";
    const cleanup = () => {
      stdin.off("data", onData);
      if (typeof stdin.setRawMode === "function") stdin.setRawMode(false);
      stdin.pause();
    };
    const onData = (buf) => {
      const chunk = buf.toString("utf8");
      for (const ch of chunk) {
        if (ch === "\u0003") {
          cleanup();
          stderr.write("\n");
          reject(cliError("ABORTED", "Cancelled by user.", 130));
          return;
        }
        if (ch === "\r" || ch === "\n") {
          cleanup();
          stderr.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u007f" || ch === "\x08") {
          value = value.slice(0, -1);
        } else if (ch >= " " || ch === "\t") {
          value += ch;
        }
      }
    };
    if (typeof stdin.setRawMode === "function") stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

async function askLine(prompt) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stderr,
  });
  try {
    return await new Promise((resolve, reject) => {
      rl.once("SIGINT", () =>
        reject(cliError("ABORTED", "Cancelled by user.", 130)),
      );
      rl.question(prompt, resolve);
    });
  } finally {
    rl.close();
  }
}

async function run(
  argv = process.argv.slice(2),
  { stdout = process.stdout, stderr = process.stderr } = {},
) {
  const json = argv.includes("--json");
  const emit = (x) =>
    stdout.write(JSON.stringify(x, null, json ? 2 : undefined) + "\n");
  const fail = (e) => {
    const exitCode = Number(e?.exitCode) || 1;
    if (json)
      stdout.write(
        JSON.stringify({
          error: { code: e?.code || "ERROR", message: e?.message || String(e) },
        }) + "\n",
      );
    else stderr.write(`${e?.message || String(e)}\n`);
    return exitCode;
  };
  try {
    // Allow `buct-sc study ...` to forward help and args cleanly
    if (argv[0] === "study") {
      const studyArgs = argv.slice(1);
      const cli = require(
        path.resolve(__dirname, "../../desktop/src/study-cli"),
      );
      const isHelp =
        studyArgs.length === 0 ||
        studyArgs.includes("help") ||
        studyArgs.includes("--help") ||
        studyArgs.includes("-h");
      const hasDataDir = studyArgs.some(
        (a) => a === "--data-dir" || a.startsWith("--data-dir="),
      );
      const forwarded = [...studyArgs];
      if (!isHelp && !hasDataDir) {
        const c = app.readConfig();
        forwarded.push("--data-dir", c.dataDir);
      }
      return await cli.runStudyCli(forwarded, {
        stdout,
        stderr,
      });
    }

    const { values: v, opts: o } = parse(argv);
    if (o.version) {
      if (json) emit({ name: pkg.name, version: pkg.version });
      else stdout.write(`${pkg.version}\n`);
      return 0;
    }
    if (o.help) {
      stdout.write(help + "\n");
      return 0;
    }
    const [cmd, sub, arg] = v;
    if (!cmd) {
      stdout.write(help + "\n");
      return 0;
    }

    const c = app.readConfig();

    if (cmd === "mcp" && sub === "config") {
      const server =
        process.platform === "darwin"
          ? {
              command: process.execPath,
              args: [path.resolve(__dirname, "buct-sc.js"), "mcp"],
              env: { BUCT_APP_DATA_DIR: c.dataDir },
            }
          : { command: "buct-sc", args: ["mcp"] };
      emit({
        mcpServers: {
          "buct-smartclass": server,
        },
      });
      return 0;
    }
    if (cmd === "mcp") {
      if (sub) throw cliError("INVALID_ARGUMENTS", `Unknown mcp subcommand: ${sub}`);
      await mcp.serve();
      return 0;
    }
    if (cmd === "login") {
      emit(await login(c, { force: !!o.force, timeout: o.timeout }));
      return 0;
    }
    if (cmd === "logout") {
      try {
        fs.unlinkSync(c.sessionPath);
      } catch {}
      emit({ loggedIn: false });
      return 0;
    }
    if (cmd === "whoami" || (cmd === "session" && sub === "sync")) {
      let user = null;
      let reason = "not_logged_in";
      try {
        user = await app.client(c).whoami();
      } catch (e) {
        if (e && (e.code === "AUTH_REQUIRED" || e.name === "SessionExpired")) {
          user = null;
          reason = "session_expired";
        } else {
          throw e;
        }
      }
      if (cmd === "whoami") {
        emit(user ? { loggedIn: true, ...user } : { loggedIn: false, reason });
      } else {
        emit(
          user
            ? { loggedIn: true, sessionPath: c.sessionPath }
            : { loggedIn: false, reason, sessionPath: c.sessionPath },
        );
      }
      return user ? 0 : 1;
    }
    if (cmd === "session") {
      throw cliError(
        "INVALID_ARGUMENTS",
        `Unknown session subcommand: ${sub || "(none)"}. Use: session sync`,
      );
    }
    if (cmd === "vpn") {
      if (sub === "config") {
        const raw = app.readRawConfig();
        const mode = o.mode;
        if (mode !== undefined) {
          if (!["auto", "direct", "webvpn"].includes(mode)) {
            throw cliError(
              "INVALID_ARGUMENTS",
              `Invalid --mode: ${mode}. Expected one of: auto, direct, webvpn`,
            );
          }
          raw.mode = mode;
        }
        const fieldMap = [
          ["webvpnHost", ["webvpnHost", "webvpn-host"]],
          ["proxyUrl", ["proxyUrl", "proxy-url"]],
          ["dataDir", ["dataDir", "data-dir"]],
          ["downloadDir", ["downloadDir", "download-dir"]],
          ["vaultDir", ["vaultDir", "vault-dir"]],
        ];
        for (const [targetKey, aliases] of fieldMap) {
          for (const alias of aliases) {
            if (o[alias] !== undefined) raw[targetKey] = o[alias];
          }
        }
        const dnsSpec =
          o.dnsServers !== undefined ? o.dnsServers : o["dns-servers"];
        if (dnsSpec !== undefined) {
          raw.dnsServers = String(dnsSpec)
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
        }
        const file = app.writeConfig(raw);
        const safe = {
          ...raw,
          webvpn: raw.webvpn ? { configured: true } : undefined,
        };
        emit({ configPath: file, config: safe });
        return 0;
      }
      if (sub === "status") {
        emit({
          mode: c.mode,
          webvpnHost: c.webvpnHost,
          configured: !!c.webvpn?.ticketValue,
        });
        return 0;
      }
      if (sub === "logout") {
        const raw = app.readRawConfig();
        delete raw.webvpn;
        app.writeConfig(raw);
        emit({ loggedIn: false });
        return 0;
      }
      if (sub === "login") {
        const vpn = app.vpnManager(c);
        if (o.cookie) {
          await vpn.importTicket(o.cookie);
        } else {
          const username = (await askLine("Student ID: ")).trim();
          const password = await readSecret("Password: ");
          let result = await vpn.login(username, password);
          if (result.needsSms) {
            const sms = await readSecret(`SMS code (${result.maskedPhone}): `);
            result = await vpn.submitSms(sms);
          }
        }
        emit({ loggedIn: vpn.hasTicket });
        return 0;
      }
      throw cliError(
        "INVALID_ARGUMENTS",
        `Unknown vpn subcommand: ${sub || "(none)"}. Use: config, status, login, logout`,
      );
    }
    if (cmd === "doctor") {
      const d = await app.doctor(c);
      emit(d);
      return d.ok ? 0 : 1;
    }
    if (cmd === "courses") {
      const courses = await app.listCourses(c, {
        search: o.search,
        limit: o.limit,
        byDay: !!o["by-day"],
        byWeek: !!o["by-week"],
      });
      emit(courses);
      return 0;
    }
    if (cmd === "timetable") {
      emit(await app.timetable(c, { week: o.week }));
      return 0;
    }
    if (cmd === "inspect") {
      const target = sub || arg;
      if (!target) {
        throw cliError("INVALID_ARGUMENTS", "inspect requires a NewID.");
      }
      const item = await app.core.inspectVideo(app.client(c), target, {
        track: o.track || "auto",
      });
      emit(sanitizeInspectResult(item));
      return 0;
    }
    if (cmd === "favorites") {
      const validSubs = ["list", "add", "remove", "toggle"];
      if (!validSubs.includes(sub)) {
        throw cliError(
          "INVALID_ARGUMENTS",
          `Unknown favorites subcommand: ${sub || "(none)"}. Use: list, add, remove, toggle`,
        );
      }
      const dbFile = path.join(c.dataDir, "content.db");
      if (sub === "list") {
        if (!fs.existsSync(dbFile)) {
          emit([]);
          return 0;
        }
        const r = await app.openRepo(c);
        try {
          emit(await r.listFavorites());
          return 0;
        } finally {
          await r.close();
        }
      }
      if (!arg) {
        throw cliError("INVALID_ARGUMENTS", `favorites ${sub} requires a lecture ID.`);
      }
      if (sub === "remove" && !fs.existsSync(dbFile)) {
        emit({ favorite: false });
        return 0;
      }
      const r = await app.openRepo(c);
      try {
        if (sub === "add") {
          const existing = (await r.listFavorites("lecture")).some(
            (fav) => fav.scopeId === arg,
          );
          if (existing) emit({ favorite: true });
          else emit(await r.toggleFavorite({ scopeType: "lecture", scopeId: arg }));
        } else if (sub === "remove") {
          const existing = (await r.listFavorites("lecture")).some(
            (fav) => fav.scopeId === arg,
          );
          if (!existing) emit({ favorite: false });
          else emit(await r.toggleFavorite({ scopeType: "lecture", scopeId: arg }));
        } else {
          emit(await r.toggleFavorite({ scopeType: "lecture", scopeId: arg }));
        }
        return 0;
      } finally {
        await r.close();
      }
    }
    if (cmd === "tags") {
      const validSubs = ["list", "add", "remove"];
      if (!validSubs.includes(sub)) {
        throw cliError(
          "INVALID_ARGUMENTS",
          `Unknown tags subcommand: ${sub || "(none)"}. Use: list, add, remove`,
        );
      }
      const dbFile = path.join(c.dataDir, "content.db");
      if (sub === "list") {
        if (!fs.existsSync(dbFile)) {
          emit([]);
          return 0;
        }
        const r = await app.openRepo(c);
        try {
          if (arg) emit(await r.listTags("lecture", arg));
          else emit(await r.listAllTags());
          return 0;
        } finally {
          await r.close();
        }
      }
      const tagValue = v[3];
      if (!arg || !tagValue) {
        throw cliError(
          "INVALID_ARGUMENTS",
          `tags ${sub} requires <lectureId> <tag>.`,
        );
      }
      if (sub === "remove" && !fs.existsSync(dbFile)) {
        emit([]);
        return 0;
      }
      const r = await app.openRepo(c);
      try {
        const input = { scopeType: "lecture", scopeId: arg, tag: tagValue };
        if (sub === "add") emit(await r.addTag(input));
        else emit(await r.removeTag(input));
        return 0;
      } finally {
        await r.close();
      }
    }
    if (cmd === "pipeline") {
      const dbFile = path.join(c.dataDir, "content.db");
      if (!fs.existsSync(dbFile)) {
        emit([]);
        return 0;
      }
      const { DatabaseSync } = require("node:sqlite");
      const db = new DatabaseSync(dbFile, { readOnly: true });
      try {
        const exists = db
          .prepare(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='pipeline_jobs'",
          )
          .get();
        if (!exists) {
          emit([]);
          return 0;
        }
        emit(
          db
            .prepare("SELECT * FROM pipeline_jobs ORDER BY created_at DESC")
            .all(),
        );
        return 0;
      } finally {
        db.close();
      }
    }
    throw cliError("UNKNOWN_COMMAND", `Unknown command: ${cmd}`);
  } catch (e) {
    return fail(e);
  }
}

if (require.main === module)
  run()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((e) => {
      process.stderr.write(`${e.message}\n`);
      process.exitCode = Number(e?.exitCode) || 1;
    });

module.exports = { parse, run, qrHalf, readSecret, sanitizeInspectResult, loadQrCode };
