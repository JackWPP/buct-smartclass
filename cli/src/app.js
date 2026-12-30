"use strict";
const fs = require("node:fs");
const path = require("node:path");
const https = require("node:https");
const { spawnSync } = require("node:child_process");
const { readConfig, writeConfig } = require("./config");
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
  return new (require(
    path.resolve(__dirname, "../../desktop/src/webvpn"),
  ).WebVpnManager)({
    store: {
      load: () => c.webvpn || null,
      save: (value) => {
        c.webvpn = value;
        writeConfig(c);
      },
      clear: () => {
        delete c.webvpn;
        writeConfig(c);
      },
    },
  });
}
function client(c) {
  const s = loadSession(c);
  return new core.SmartClassClient({
    cookieHeader: s.cookieHeader || s.cookie || "",
    webvpn: c.mode !== "direct" && c.webvpn?.ticketValue ? vpnManager(c) : null,
  });
}
function group(items, byDay = false, byWeek = false) {
  const groups = agg.groupCourses(items);
  if (!byWeek) return groups;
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
      sessions: [...buckets]
        .map(([week, lectures]) => ({
          date: week,
          week,
          lectures,
          lectureIds: lectures.map((x) => x.NewID),
          lectureCount: lectures.length,
        }))
        .sort((a, b) => b.week.localeCompare(a.week)),
    };
  });
}
async function doctor(c) {
  const checks = [];
  const add = (name, ok, detail) =>
    checks.push({ name, ok: Boolean(ok), detail });
  try {
    const dns = await require("node:dns").promises.lookup("buct.smartclass.cn");
    add("campusDns", true, dns.address);
  } catch (e) {
    add("campusDns", false, e.code || e.message);
  }
  for (const [name, url] of [
    ["directHttps", "https://buct.smartclass.cn"],
    ["webvpnPortal", `https://${c.webvpnHost}/`],
  ])
    await new Promise((resolve) => {
      const req = https.get(url, { timeout: 5000 }, (res) => {
        res.resume();
        add(name, res.statusCode < 500, `HTTP ${res.statusCode}`);
        resolve();
      });
      req.on("error", (e) => {
        add(name, false, e.code || e.message);
        resolve();
      });
      req.on("timeout", () => req.destroy(new Error("timeout")));
    });
  let user = null;
  try {
    user = await client(c).whoami();
    add("session", Boolean(user), user ? "valid" : "not logged in");
  } catch (e) {
    add("session", false, e.code || e.message);
  }
  for (const bin of ["ffmpeg", "ffprobe"]) {
    const r = spawnSync(bin, ["-version"], {
      encoding: "utf8",
      windowsHide: true,
    });
    add(bin, !r.error && r.status === 0, r.error ? "not found" : "available");
  }
  const db = path.join(c.dataDir, "content.db");
  add("sqliteDb", fs.existsSync(db), fs.existsSync(db) ? "found" : "not found");
  return { ok: checks.every((x) => x.ok), checks };
}
async function listCourses(c, opts = {}) {
  const items = await client(c).getMyVideos({ pageSize: 100 });
  const q = String(opts.search || "").toLocaleLowerCase();
  const found = q
    ? items.filter((x) => JSON.stringify(x).toLocaleLowerCase().includes(q))
    : items;
  return group(found, opts.byDay, opts.byWeek).slice(
    0,
    Number(opts.limit) || Infinity,
  );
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
  writeConfig,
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
