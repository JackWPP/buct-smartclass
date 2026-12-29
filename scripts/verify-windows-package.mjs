#!/usr/bin/env node
// 对最终 Windows 解包/绿色目录做结构验收，防止“能构建但无法正常分发”的回归。
import { existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
function option(name) {
  const index = args.indexOf(name);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : '';
}
const appDir = option('--app-dir');
if (!appDir) throw new Error('用法：node scripts/verify-windows-package.mjs --app-dir <目录> [--green]');
const root = path.resolve(appDir);
const requireFromDesktop = createRequire(path.join(repoRoot, 'desktop', 'package.json'));
const asar = requireFromDesktop('@electron/asar');

const required = [
  'BUCT-SmartClass.exe',
  'BUCT-SmartClass-Electron.exe',
  'resources/app.asar',
];
if (args.includes('--green')) required.push('.buct-green', 'Start-BUCT-SmartClass.cmd');
for (const relative of required) {
  const file = path.join(root, ...relative.split('/'));
  if (!existsSync(file) || statSync(file).size <= 0) throw new Error(`Windows 包缺少有效文件：${file}`);
}
if (existsSync(path.join(root, 'app'))) {
  throw new Error(`Windows 包仍包含已废弃的 app/ 嵌套布局：${path.join(root, 'app')}`);
}

const asarPath = path.join(root, 'resources', 'app.asar');
const asarBytes = statSync(asarPath).size;
// 正常应用 ASAR 只有数 MB；历史上误嵌套 Electron 时膨胀到约 378 MB。
const maxAsarBytes = 64 * 1024 * 1024;
if (asarBytes > maxAsarBytes) {
  throw new Error(`app.asar 体积异常（${asarBytes} 字节 > ${maxAsarBytes}），可能重复打入构建目录或 Electron 运行时。`);
}
const entries = asar.listPackage(asarPath).map((entry) => entry.replace(/\\/g, '/'));
for (const relative of ['/main.js', '/preload.js', '/package.json', '/renderer/index.html']) {
  if (!entries.includes(relative)) throw new Error(`app.asar 缺少 ${relative}`);
}
const forbidden = entries.filter((entry) =>
  /^\/(build|tests)(\/|$)/.test(entry) ||
  /^\/node_modules\/(electron|electron-builder)(\/|$)/.test(entry) ||
  /(?:^|\/)electron\.exe$/i.test(entry) ||
  /BUCT-SmartClass(?:-Electron)?\.exe$/i.test(entry) ||
  /(?:^|\/)(?:icudtl\.dat|resources\.pak|chrome_\d+_percent\.pak)$/i.test(entry)
);
if (forbidden.length) {
  throw new Error(`app.asar 包含构建垃圾或嵌套 Electron 运行时：\n${forbidden.slice(0, 20).join('\n')}`);
}

console.log(JSON.stringify({
  appDir: root,
  asarBytes,
  asarEntries: entries.length,
  launcher: path.join(root, 'BUCT-SmartClass.exe'),
  core: path.join(root, 'BUCT-SmartClass-Electron.exe'),
  green: args.includes('--green'),
  ok: true,
}, null, 2));
