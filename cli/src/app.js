"use strict";
const fs = require("node:fs");
const path = require("node:path");
const https = require("node:https");
const { URL } = require("node:url");
const { spawnSync } = require("node:child_process");
const {
  readConfig,
  readRawConfig,
  writeConfig,
  detectDesktopDataDir,
} = require("./config");
const core = require(path.resolve(__dirname, "../../desktop/src/core"));
const agg = require(path.resolve(__dirname, "../../desktop/src/aggregation"));
const { buildTimetable } = require("./timetable");
const { WebVpnManager } = require(
  path.resolve(__dirname, "../../desktop/src/webvpn"),
);

function loadSession(c) {
  try {
    const session = JSON.parse(fs.readFileSync(c.sessionPath, "utf8"));
    const header = Array.isArray(session.cookies)
      ? session.cookies.map((x) => `${x.name}=${x.value}`).join("; ")
      : "";
    return {
      ...session,
      cookieHeader: session.cookieHeader || session.cookie || header,
    };
  } catch {
    return {};
  }
}

function saveSession(c, session) {
  fs.mkdirSync(path.dirname(c.sessionPath), { recursive: true });
  fs.writeFileSync(c.sessionPath, `${JSON.stringify(session, null, 2)}\n`, {
    mode: 0o600,
  });
  try {
    fs.chmodSync(c.sessionPath, 0o600);
  } catch {}
}

function vpnManager(c) {
  return new WebVpnManager({
    store: {
      load: () => c.webvpn || null,
      save: (value) => {
        c.webvpn = value;
        const raw = readRawConfig();
        raw.webvpn = value;
        writeConfig(raw);
      },
      clear: () => {
        delete c.webvpn;
        const raw = readRawConfig();
        delete raw.webvpn;
        writeConfig(raw);
      },
    },
  });
}

function hasStoredWebVpn(c) {
  return Boolean(
    c.webvpn?.ticketValue ||
      (Array.isArray(c.webvpn?.ssoCookies) && c.webvpn.ssoCookies.length > 0),
  );
}

function client(c, opts = {}) {
  const s = loadSession(c);
  const mode = c.mode || "auto";
  let webvpn = null;
  if (mode === "webvpn") {
    if (!hasStoredWebVpn(c)) {
      throw new core.WebVpnAuthRequired(
        "WebVPN mode is enabled, but no WebVPN ticket is stored. Run `buct-sc vpn login` first.",
      );
    }
    webvpn = vpnManager(c);
  } else if (mode === "auto" && opts.useWebvpn && hasStoredWebVpn(c)) {
    webvpn = vpnManager(c);
  }
  return new core.SmartClassClient({
    cookieHeader: s.cookieHeader || s.cookie || "",
    webvpn,
  });
}

function compareDateKeyDesc(a, b) {
  if (a === b) return 0;
  if (a === "undated") return 1;
  if (b === "undated") return -1;
  return b.localeCompare(a);
}

function group(items, byDay = false, byWeek = false) {
  const groups = agg.groupCourses(items);
  if (byWeek) {
    return groups.map((g) => {
      const buckets = new Map();
      for (const lecture of g.lectures) {
        const date = agg.sessionDate(lecture);
        let monday = date;
        if (date !== "undated") {
          const d = new Date(`${date}T00:00:00`);
          const weekday = (d.getDay() + 6) % 7;
          d.setDate(d.getDate() - weekday);
          monday = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        }
        const list = buckets.get(monday) || [];
        list.push(lecture);
        buckets.set(monday, list);
      }
      return {
        ...g,
        groupBy: "week",
        sessions: [...buckets]
          .map(([week, lectures]) => ({
            date: week,
            week,
            lectures,
            lectureIds: lectures.map((x) => x.NewID),
            lectureCount: lectures.length,
          }))
          .sort((a, b) => compareDateKeyDesc(a.week, b.week)),
      };
    });
  }
  if (byDay) {
    return groups.map((g) => ({
      ...g,
      groupBy: "day",
      sessions: (g.sessions || [])
        .map((s) => ({
          ...s,
          day: s.date,
        }))
        .sort((a, b) => compareDateKeyDesc(a.date, b.date)),
    }));
  }
  return groups;
}

async function probeHttps(url, resolver) {
  const parsed = new URL(url);
  return new Promise((resolve) => {
    const req = https.get(
      url,
      {
        timeout: 5000,
        lookup: resolver.lookup,
        rejectUnauthorized: !core.isCampusHost(parsed.hostname),
      },
      (res) => {
        res.resume();
        resolve({
          ok: res.statusCode < 500,
          detail: `HTTP ${res.statusCode}`,
        });
      },
    );
    req.on("error", (e) => {
      resolve({ ok: false, detail: e.code || e.message });
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
  });
}

async function doctor(c) {
  const checks = [];
  const mode = c.mode || "auto";
  const add = (name, ok, detail, optional = false) =>
    checks.push({ name, ok: Boolean(ok), detail, optional: Boolean(optional) });

  const resolver = new core.DirectResolver(
    Array.isArray(c.dnsServers) ? c.dnsServers : undefined,
  );

  let campusDnsOk = false;
  try {
    const ip = await resolver.resolve("buct.smartclass.cn");
    const isFake = core.isFakeIp(ip);
    campusDnsOk = !isFake;
    add(
      "campusDns",
      campusDnsOk,
      isFake ? `fake-ip ${ip}` : `${ip} (${resolver.lastSource || "dns"})`,
      mode === "webvpn",
    );
  } catch (e) {
    add("campusDns", false, e.code || e.message, mode === "webvpn");
  }

  const directRes = await probeHttps(
    "https://buct.smartclass.cn/UserSpace/CourseList.aspx",
    resolver,
  );
  add("directHttps", directRes.ok, directRes.detail, mode === "webvpn");

  const webvpnRes = await probeHttps(`https://${c.webvpnHost}/`, resolver);
  add("webvpnPortal", webvpnRes.ok, webvpnRes.detail, mode === "direct");

  let user = null;
  try {
    user = await client(c).whoami();
    add("session", Boolean(user), user ? "valid" : "not logged in", true);
  } catch (e) {
    add("session", false, e.code || e.message, true);
  }

  for (const bin of ["ffmpeg", "ffprobe"]) {
    const r = spawnSync(bin, ["-version"], {
      encoding: "utf8",
      windowsHide: true,
    });
    add(
      bin,
      !r.error && r.status === 0,
      r.error ? "not found" : "available",
      true,
    );
  }

  const db = path.join(c.dataDir, "content.db");
  const dbExists = fs.existsSync(db);
  add("sqliteDb", dbExists, dbExists ? "found" : "not found (optional)", true);

  let ok;
  if (mode === "direct") ok = campusDnsOk && directRes.ok;
  else if (mode === "webvpn") ok = webvpnRes.ok;
  else ok = (campusDnsOk && directRes.ok) || webvpnRes.ok;

  return { ok, checks };
}

async function listCourses(c, opts = {}) {
  const items = await client(c).getMyVideos({ pageSize: 100 });
  const q = String(opts.search || "").toLocaleLowerCase();
  const found = q
    ? items.filter((x) => JSON.stringify(x).toLocaleLowerCase().includes(q))
    : items;
  const limitNum =
    opts.limit !== undefined && opts.limit !== null && opts.limit !== ""
      ? Number(opts.limit)
      : Infinity;
  const max = Number.isFinite(limitNum) && limitNum > 0 ? limitNum : Infinity;
  return group(found, Boolean(opts.byDay), Boolean(opts.byWeek)).slice(0, max);
}

async function timetable(c, options = {}) {
  const courses = await client(c).getMyVideos({ pageSize: 100 });
  return buildTimetable(courses, options);
}

function openRepo(c) {
  return require(
    path.resolve(__dirname, "../../desktop/src/content-repository"),
  ).createContentRepository({ dataDir: c.dataDir });
}

module.exports = {
  readConfig,
  readRawConfig,
  writeConfig,
  detectDesktopDataDir,
  loadSession,
  saveSession,
  client,
  vpnManager,
  group,
  doctor,
  listCourses,
  timetable,
  openRepo,
  core,
  agg,
  buildTimetable,
};
