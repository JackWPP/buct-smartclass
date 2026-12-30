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
function readConfig() {
  const file = defaultConfigPath();
  let value = {};
  if (fs.existsSync(file)) value = JSON.parse(fs.readFileSync(file, "utf8"));
  const dataDir =
    value.dataDir ||
    process.env.BUCT_APP_DATA_DIR ||
    (fs.existsSync(path.join(root, ".smartclass"))
      ? path.join(root, ".smartclass")
      : path.join(os.homedir(), ".buct-smartclass", "data"));
  return {
    mode: "auto",
    dnsServers: ["202.4.130.101", "223.5.5.5", "119.29.29.29"],
    webvpnHost: "w.buct.edu.cn",
    dataDir,
    downloadDir: path.join(root, "downloads"),
    vaultDir: path.join(dataDir, "vault"),
    ...value,
    configPath: file,
    sessionPath: value.sessionPath || path.join(dataDir, "session.json"),
  };
}
function writeConfig(config) {
  const file = defaultConfigPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const clean = { ...config };
  delete clean.configPath;
  delete clean.sessionPath;
  fs.writeFileSync(file, `${JSON.stringify(clean, null, 2)}\n`, {
    mode: 0o600,
  });
  try {
    fs.chmodSync(file, 0o600);
  } catch {}
  return file;
}
module.exports = { readConfig, writeConfig, defaultConfigPath };
