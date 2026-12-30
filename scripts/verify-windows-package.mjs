#!/usr/bin/env node
// 对最终 Windows 解包/绿色目录做结构验收，防止“能构建但无法正常分发”的回归。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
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
const desktopManifest = JSON.parse(readFileSync(path.join(repoRoot, 'desktop', 'package.json'), 'utf8').replace(/^\uFEFF/, ''));
const expectedVersion = String(desktopManifest.version || '');
const entries = asar.listPackage(asarPath).map((entry) => entry.replace(/\\/g, '/'));
for (const relative of [
  '/main.js',
  '/preload.js',
  '/package.json',
  '/renderer/index.html',
  '/renderer/player-view-model.js',
  '/renderer/course-library/index.html',
  '/renderer/course-library/app.js',
  '/renderer/course-library/ink.css',
  '/renderer/course-library/favicon.svg',
]) {
  if (!entries.includes(relative)) throw new Error(`app.asar 缺少 ${relative}`);
}
const packagedManifest = JSON.parse(asar.extractFile(asarPath, 'package.json').toString('utf8').replace(/^\uFEFF/, ''));
if (String(packagedManifest.version || '') !== expectedVersion) {
  throw new Error(`app.asar 中 package.json 版本 (${packagedManifest.version}) 与 desktop/package.json (${expectedVersion}) 不一致。`);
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

const unpackedRoot = path.join(root, 'resources', 'app.asar.unpacked');
const unpackedRequired = [
  'src/wav.js',
  'src/tinyasr-sidecar.js',
  'src/sensevoice-sidecar.js',
  'src/content-repository-worker.js',
  'src/sensevoice-worker.js',
  'src/tinyasr-worker.js',
  'src/pipeline-service.js',
  'src/session-timeline.js',
  'src/pi-agent-runtime.js',
  'src/visual-evidence-collector.js',
  'src/weekly-synthesis-service.js',
  'src/knowledge-vault.js',
  'src/mp4-audio-extractor.js',
  'vendor/tinyasr/worker.js',
  'vendor/tinyasr/threads.js',
  'vendor/tinyasr/helper.js',
  'vendor/tinyasr/source.json',
  'vendor/tinyasr/tinyasr-relaxed.wasm',
  'vendor/tinyasr/tinyasr-mt-relaxed.wasm',
  'node_modules/ffmpeg-static/ffmpeg.exe',
  'node_modules/ffprobe-static/bin/win32/x64/ffprobe.exe',
  'node_modules/sherpa-onnx-node/package.json',
  'node_modules/sherpa-onnx-node/sherpa-onnx.js',
  'node_modules/sherpa-onnx-win-x64/sherpa-onnx.node',
  'node_modules/sherpa-onnx-win-x64/sherpa-onnx-c-api.dll',
  'node_modules/sherpa-onnx-win-x64/onnxruntime.dll',
  'node_modules/sherpa-onnx-win-x64/onnxruntime_providers_shared.dll',
];
for (const relative of unpackedRequired) {
  const file = path.join(unpackedRoot, ...relative.split('/'));
  if (!existsSync(file) || !statSync(file).isFile() || statSync(file).size <= 0) {
    throw new Error(`Windows 包缺少 ASR / 媒体运行文件：${file}`);
  }
}
const forbiddenUnpacked = [
  'node_modules/ffprobe-static/bin/darwin',
  'node_modules/ffprobe-static/bin/linux',
  'node_modules/ffprobe-static/bin/win32/ia32',
  'node_modules/sherpa-onnx-darwin-arm64',
  'node_modules/sherpa-onnx-darwin-x64',
  'node_modules/sherpa-onnx-linux-x64',
  'node_modules/sherpa-onnx-win-ia32',
  'node_modules/sherpa-onnx-win-arm64',
  'node_modules/electron',
  'node_modules/electron-builder',
].filter((relative) => existsSync(path.join(unpackedRoot, ...relative.split('/'))));
if (forbiddenUnpacked.length) {
  throw new Error(`Windows 包混入其他平台或开发期运行时：${forbiddenUnpacked.join(', ')}`);
}

const extraResourceFiles = ['LICENSE', 'THIRD_PARTY_NOTICES.md'];
for (const relative of extraResourceFiles) {
  const file = path.join(root, 'resources', relative);
  if (!existsSync(file) || !statSync(file).isFile() || statSync(file).size <= 0) {
    throw new Error(`Windows 包缺少 extraResources 文件：${file}`);
  }
}
const licensesDir = path.join(root, 'resources', 'licenses');
if (!existsSync(licensesDir) || !statSync(licensesDir).isDirectory() || readdirSync(licensesDir).length === 0) {
  throw new Error(`Windows 包缺少有效的 licenses 目录：${licensesDir}`);
}

console.log(JSON.stringify({
  appDir: root,
  version: expectedVersion,
  unpackedFiles: unpackedRequired.length,
  extraResources: extraResourceFiles.length + 1,
  asarBytes,
  asarEntries: entries.length,
  launcher: path.join(root, 'BUCT-SmartClass.exe'),
  core: path.join(root, 'BUCT-SmartClass-Electron.exe'),
  green: args.includes('--green'),
  ok: true,
}, null, 2));
