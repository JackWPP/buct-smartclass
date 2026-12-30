#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const app = require("../src/app");
const mcp = require("../src/mcp-server");
const help = `buct-sc <command> [options]\nCommands: login logout whoami session sync courses timetable inspect favorites tags study pipeline vpn doctor mcp\nCommon flags: --json --help`;
function parse(argv) {
  const values = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      if (["json", "group", "by-day", "by-week", "help"].includes(k))
        opts[k] = true;
      else if (argv[i + 1] && !argv[i + 1].startsWith("--"))
        opts[k] = argv[++i];
      else opts[k] = true;
    } else values.push(a);
  }
  return { values, opts };
}
function qrHalf(matrix) {
  let out = "";
  for (let y = 0; y < matrix.length; y += 2) {
    for (let x = 0; x < matrix.length; x++) {
      const top = matrix[y][x],
        bottom = matrix[y + 1]?.[x];
      out += top ? (bottom ? "█" : "▀") : bottom ? "▄" : " ";
    }
    out += "\n";
  }
  return out;
}
async function login(c) {
  const QR = require("qrcode");
  const client = new app.core.SmartClassClient();
  for (;;) {
    const { guid } = await client.createGuid();
    const url = app.core.QR_PAYLOAD_TEMPLATE.replace(
      "{guid}",
      encodeURIComponent(guid),
    );
    try {
      const matrix = QR.create(url, { errorCorrectionLevel: "M" }).modules;
      process.stderr.write(
        `Scan to sign in (refreshing QR every ~80s)\n${qrHalf(matrix)}\n`,
      );
      const png = await QR.toBuffer(url);
      fs.mkdirSync(c.dataDir, { recursive: true });
      fs.writeFileSync(path.join(c.dataDir, "login_qr.png"), png);
    } catch (e) {
      process.stderr.write(`QR renderer unavailable: ${e.message}\n${url}\n`);
    }
    const start = Date.now();
    while (Date.now() - start < 80000) {
      await new Promise((r) => setTimeout(r, 2000));
      try {
        const state = await client.pollLogin(guid);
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
            mode: "direct",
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
}
async function run(argv = process.argv.slice(2)) {
  const { values: v, opts: o } = parse(argv);
  if (o.help) {
    process.stdout.write(help + "\n");
    return 0;
  }
  const c = app.readConfig();
  const json = !!o.json;
  const emit = (x) =>
    process.stdout.write(JSON.stringify(x, null, json ? 2 : undefined) + "\n");
  const fail = (e) => {
    if (json)
      process.stdout.write(
        JSON.stringify({
          error: { code: e.code || "ERROR", message: e.message },
        }) + "\n",
      );
    else process.stderr.write(`${e.message}\n`);
    return 1;
  };
  try {
    const [cmd, sub, arg] = v;
    if (!cmd) {
      process.stdout.write(help + "\n");
      return 0;
    }
    if (cmd === "mcp" && sub === "config") {
      emit({
        mcpServers: {
          "buct-smartclass": { command: "buct-sc", args: ["mcp"] },
        },
      });
      return 0;
    }
    if (cmd === "mcp") {
      await mcp.serve();
      return 0;
    }
    if (cmd === "login") {
      emit(await login(c));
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
      const user = await app.client(c).whoami();
      emit(
        cmd === "whoami"
          ? user || { loggedIn: false }
          : { loggedIn: !!user, sessionPath: c.sessionPath },
      );
      return user ? 0 : 1;
    }
    if (cmd === "vpn") {
      if (sub === "config") {
        const config = { ...c };
        for (const k of [
          "mode",
          "webvpnHost",
          "proxyUrl",
          "dataDir",
          "downloadDir",
          "vaultDir",
        ])
          if (o[k]) config[k] = o[k];
        if (o.dnsServers) config.dnsServers = String(o.dnsServers).split(",");
        const file = app.writeConfig(config);
        const safe = {
          ...config,
          webvpn: config.webvpn ? { configured: true } : undefined,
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
        delete c.webvpn;
        app.writeConfig(c);
        emit({ loggedIn: false });
        return 0;
      }
      if (sub === "login") {
        const rl = readline.createInterface({
          input: process.stdin,
          output: process.stderr,
        });
        const ask = (q) => new Promise((r) => rl.question(q, r));
        const secret = (q) =>
          new Promise((resolve) => {
            if (!process.stdin.isTTY)
              throw Error(
                "vpn login requires an interactive terminal for hidden password entry; use --cookie to import a ticket.",
              );
            process.stderr.write(q);
            let value = "";
            const onData = (b) => {
              const s = b.toString();
              if (s === "\r" || s === "\n") {
                process.stdin.off("data", onData);
                process.stdin.setRawMode(false);
                process.stderr.write("\n");
                resolve(value);
              } else if (s === "\u0003") {
                process.stdin.off("data", onData);
                process.stdin.setRawMode(false);
                process.stderr.write("\n");
                resolve("");
              } else if (s === "\u007f") value = value.slice(0, -1);
              else value += s;
            };
            process.stdin.setRawMode(true);
            process.stdin.resume();
            process.stdin.on("data", onData);
          });
        const vpn = app.vpnManager(c);
        if (o.cookie) await vpn.importTicket(o.cookie);
        else {
          const username = await ask("Student ID: ");
          const password = await secret("Password: ");
          let result = await vpn.login(username, password);
          if (result.needsSms) {
            const sms = await secret(`SMS code (${result.maskedPhone}): `);
            result = await vpn.submitSms(sms);
          }
        }
        rl.close();
        emit({ loggedIn: vpn.hasTicket });
        return 0;
      }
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
      const item = await app.core.inspectVideo(app.client(c), arg, {
        track: o.track || "auto",
      });
      emit(item);
      return 0;
    }
    if (cmd === "favorites" || cmd === "tags") {
      const r = await app.openRepo(c);
      try {
        if (cmd === "favorites") {
          if (sub === "list") emit(await r.listFavorites());
          else
            emit(
              await r.toggleFavorite({ scopeType: "lecture", scopeId: arg }),
            );
        } else {
          const input = { scopeType: "lecture", scopeId: arg, tag: v[3] };
          if (sub === "list") emit(await r.listAllTags());
          else if (sub === "add") emit(await r.addTag(input));
          else emit(await r.removeTag(input));
        }
        return 0;
      } finally {
        await r.close();
      }
    }
    if (cmd === "study") {
      const output = [];
      const cli = require(
        path.resolve(__dirname, "../../desktop/src/study-cli"),
      );
      const args = [
        sub,
        ...(arg ? [arg] : []),
        "--data-dir",
        o["data-dir"] || c.dataDir,
      ];
      if (o.format) args.push("--format", o.format);
      if (o.output) args.push("--output", o.output);
      const code = await cli.runStudyCli(args, {
        stdout: { write: (s) => output.push(s) },
        stderr: { write: (s) => output.push(s) },
      });
      process.stdout.write(output.join(""));
      return code;
    }
    if (cmd === "pipeline") {
      const { DatabaseSync } = require("node:sqlite");
      const db = new DatabaseSync(path.join(c.dataDir, "content.db"), {
        readOnly: true,
      });
      try {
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
    throw Error(`Unknown command: ${cmd}`);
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
      process.exitCode = 1;
    });
module.exports = { parse, run, qrHalf };
