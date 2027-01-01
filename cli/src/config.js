"use strict";
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const root = path.resolve(__dirname, "../..");

function defaultConfigPath() {
  return (
    process.env.BUCT_SC_CONFIG ||
    path.join(os.homedir(), ".buct-smartclass", "config.json")
  );
}

function desktopDataCandidates() {
  const home = os.homedir();
  const candidates = [];
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    candidates.push(
      path.join(appData, "buct-smartclass-desktop", "data"),
      path.join(appData, "BUCT SmartClass", "data"),
    );
  } else if (process.platform === "darwin") {
    candidates.push(
      path.join(home, "Library", "Application Support", "BUCT SmartClass", "data"),
      path.join(home, "Library", "Application Support", "buct-smartclass-desktop", "data"),
    );
  } else {
    const configHome = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
    candidates.push(
      path.join(configHome, "buct-smartclass-desktop", "data"),
      path.join(configHome, "BUCT SmartClass", "data"),
    );
  }
  candidates.push(
    path.join(root, "userdata", "data"),
    path.join(root, "release", "win-unpacked", "userdata", "data"),
  );
  const releaseDir = path.join(root, "release");
  try {
    if (fs.existsSync(releaseDir) && fs.statSync(releaseDir).isDirectory()) {
      const entries = fs
        .readdirSync(releaseDir)
        .filter((name) => /^BUCT-SmartClass-.*-win-x64$/i.test(name))
        .sort()
        .reverse();
      for (const name of entries) {
        candidates.push(path.join(releaseDir, name, "userdata", "data"));
      }
    }
  } catch {}
  return candidates;
}

function hasStudyArtifacts(dir) {
  try {
    return (
      fs.existsSync(path.join(dir, "content.db")) ||
      fs.existsSync(path.join(dir, "summaries.json"))
    );
  } catch {
    return false;
  }
}

function detectDesktopDataDir() {
  for (const dir of desktopDataCandidates()) {
    try {
      if (fs.existsSync(dir) && fs.statSync(dir).isDirectory() && hasStudyArtifacts(dir)) {
        return dir;
      }
    } catch {}
  }
  return null;
}

function readRawConfig() {
  const file = defaultConfigPath();
  if (!fs.existsSync(file)) return {};
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    const err = new Error(`Malformed config file (${file}): ${e.message}`);
    err.code = "CONFIG_ERROR";
    throw err;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    const err = new Error(`Invalid config file (${file}): expected a JSON object.`);
    err.code = "CONFIG_ERROR";
    throw err;
  }
  return parsed;
}

function isElectronDataDir(dir) {
  if (!dir) return false;
  const resolved = path.resolve(dir);
  if (
    desktopDataCandidates().some(
      (candidate) => path.resolve(candidate) === resolved,
    )
  ) {
    return true;
  }
  const normalized = resolved.replace(/\\/g, "/");
  return /\/(?:Library\/Application Support|AppData\/Roaming)\/(?:BUCT SmartClass|buct-smartclass-desktop)\/data$/i.test(
    normalized,
  );
}

function defaultDownloadDir(baseRoot = root) {
  const segments = path.resolve(baseRoot).split(path.sep);
  if (segments.includes("node_modules")) {
    return path.join(os.homedir(), "Downloads", "BUCT智慧课堂录播");
  }
  return path.join(baseRoot, "downloads");
}

function resolveSessionPath(rawConfig, dataDir) {
  if (process.env.BUCT_SESSION_PATH && process.env.BUCT_SESSION_PATH.trim()) {
    return process.env.BUCT_SESSION_PATH.trim();
  }
  if (rawConfig.sessionPath) return rawConfig.sessionPath;

  const repoSession = path.join(root, ".smartclass", "session.json");
  const dataSession = path.join(dataDir, "session.json");
  const homeSession = path.join(os.homedir(), ".buct-smartclass", "data", "session.json");

  for (const candidate of [dataSession, repoSession, homeSession]) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {}
  }

  if (rawConfig.dataDir || process.env.BUCT_APP_DATA_DIR) return dataSession;
  if (fs.existsSync(path.join(root, ".smartclass"))) return repoSession;
  if (isElectronDataDir(dataDir)) return homeSession;
  return dataSession;
}

function readConfig() {
  const file = defaultConfigPath();
  const value = readRawConfig();
  const dataDir =
    value.dataDir ||
    process.env.BUCT_APP_DATA_DIR ||
    detectDesktopDataDir() ||
    (fs.existsSync(path.join(root, ".smartclass"))
      ? path.join(root, ".smartclass")
      : path.join(os.homedir(), ".buct-smartclass", "data"));
  const sessionPath = resolveSessionPath(value, dataDir);
  return {
    mode: "auto",
    dnsServers: ["202.4.130.101", "223.5.5.5", "119.29.29.29"],
    webvpnHost: "w.buct.edu.cn",
    dataDir,
    downloadDir: defaultDownloadDir(root),
    vaultDir: path.join(dataDir, "vault"),
    ...value,
    configPath: file,
    sessionPath,
  };
}

function writeConfig(config) {
  const file = defaultConfigPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const clean = {};
  for (const [k, v] of Object.entries(config || {})) {
    if (k === "configPath" || k === "sessionPath" || v === undefined) continue;
    clean[k] = v;
  }
  fs.writeFileSync(file, `${JSON.stringify(clean, null, 2)}\n`, {
    mode: 0o600,
  });
  try {
    fs.chmodSync(file, 0o600);
  } catch {}
  return file;
}

module.exports = {
  readConfig,
  readRawConfig,
  writeConfig,
  defaultConfigPath,
  detectDesktopDataDir,
  resolveSessionPath,
  defaultDownloadDir,
  isElectronDataDir,
};
