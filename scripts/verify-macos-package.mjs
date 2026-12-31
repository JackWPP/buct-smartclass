#!/usr/bin/env node
// 对最终 macOS .app 做结构验收，防止 0.6.0 的 ASR / 媒体工具在本地打包时漏装。
import { existsSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
function option(name) {
  const index = args.indexOf(name);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : '';
}
const appPath = option('--app');
if (!appPath) throw new Error('用法：node scripts/verify-macos-package.mjs --app <BUCT SmartClass.app> [--dist-dir <release目录>]');
const appRoot = path.resolve(appPath);
const distDir = option('--dist-dir') ? path.resolve(option('--dist-dir')) : '';
const requireFromDesktop = createRequire(path.join(repoRoot, 'desktop', 'package.json'));
const asar = requireFromDesktop('@electron/asar');
const desktopPackage = requireFromDesktop('./package.json');
const version = desktopPackage.version;

function assertFile(file, label) {
  if (!existsSync(file) || !statSync(file).isFile() || statSync(file).size <= 0) {
    throw new Error(`macOS 包缺少有效文件：${label || file}`);
  }
}

function run(command, commandArgs, { stdoutOnly = false } = {}) {
  const result = spawnSync(command, commandArgs, { encoding: 'utf8' });
  if (result.error) {
    throw new Error(`${command} ${commandArgs.join(' ')} 启动失败：${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${command} ${commandArgs.join(' ')} 失败：${(result.stderr || result.stdout || '').trim()}`);
  }
  return stdoutOnly ? (result.stdout || '') : `${result.stdout || ''}${result.stderr || ''}`;
}

const required = [
  'Contents/MacOS/BUCT SmartClass',
  'Contents/Info.plist',
  'Contents/Resources/app.asar',
  'Contents/Resources/icon.icns',
  'Contents/Resources/LICENSE',
  'Contents/Resources/THIRD_PARTY_NOTICES.md',
  'Contents/Resources/media-tools/ffmpeg',
  'Contents/Resources/media-tools/ffprobe',
  'Contents/Resources/media-tools/LICENSE.txt',
  'Contents/Resources/media-tools/SOURCE-OFFER.txt',
  'Contents/Resources/media-tools/VERSION.txt',
];
for (const relative of required) {
  assertFile(path.join(appRoot, ...relative.split('/')), relative);
}
const licensesDir = path.join(appRoot, 'Contents', 'Resources', 'licenses');
if (!existsSync(licensesDir) || !statSync(licensesDir).isDirectory() || readdirSync(licensesDir).length === 0) {
  throw new Error(`macOS 包缺少有效的 licenses 目录：${licensesDir}`);
}

const plist = path.join(appRoot, 'Contents', 'Info.plist');
const bundleVersion = run('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', plist]).trim();
const minimumSystem = run('plutil', ['-extract', 'LSMinimumSystemVersion', 'raw', '-o', '-', plist]).trim();
if (bundleVersion !== version) throw new Error(`Info.plist 版本是 ${bundleVersion}，与 desktop/package.json 的 ${version} 不一致。`);
if (minimumSystem !== '13.0') throw new Error(`LSMinimumSystemVersion 应为 13.0，实际为 ${minimumSystem}。`);

const asarPath = path.join(appRoot, 'Contents', 'Resources', 'app.asar');
const asarBytes = statSync(asarPath).size;
const maxAsarBytes = 64 * 1024 * 1024;
if (asarBytes > maxAsarBytes) {
  throw new Error(`app.asar 体积异常（${asarBytes} 字节 > ${maxAsarBytes}），可能重复打入构建目录或 Electron 运行时。`);
}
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
  '/vendor/tinyasr/tinyasr-relaxed.wasm',
]) {
  if (!entries.includes(relative)) throw new Error(`app.asar 缺少 ${relative}`);
}
const packagedManifest = JSON.parse(asar.extractFile(asarPath, 'package.json').toString('utf8').replace(/^\uFEFF/, ''));
if (String(packagedManifest.version || '') !== String(version || '')) {
  throw new Error(`app.asar 中 package.json 版本 (${packagedManifest.version}) 与 desktop/package.json (${version}) 不一致。`);
}
const forbidden = entries.filter((entry) =>
  /^\/(build|tests)(\/|$)/.test(entry) ||
  /^\/node_modules\/(electron|electron-builder|ffmpeg-static|ffprobe-static)(\/|$)/.test(entry) ||
  /sherpa-onnx-(win|linux|darwin-x64)/.test(entry)
);
if (forbidden.length) {
  throw new Error(`app.asar 包含构建垃圾或其他平台运行时：\n${forbidden.slice(0, 20).join('\n')}`);
}

const unpackedRoot = path.join(appRoot, 'Contents', 'Resources', 'app.asar.unpacked');
const unpackedRequired = [
  'src/core.js',
  'src/download-manager.js',
  'src/media-cache-service.js',
  'src/media-server.js',
  'src/transcription-service.js',
  'src/summarize.js',
  'src/study-cli.js',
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
  'node_modules/sherpa-onnx-node/package.json',
  'node_modules/sherpa-onnx-node/sherpa-onnx.js',
  'node_modules/sherpa-onnx-darwin-arm64/package.json',
  'node_modules/sherpa-onnx-darwin-arm64/index.js',
  'node_modules/sherpa-onnx-darwin-arm64/sherpa-onnx.node',
  'node_modules/sherpa-onnx-darwin-arm64/libsherpa-onnx-c-api.dylib',
  'node_modules/sherpa-onnx-darwin-arm64/libonnxruntime.dylib',
];
for (const relative of unpackedRequired) {
  assertFile(path.join(unpackedRoot, ...relative.split('/')), relative);
}
const forbiddenUnpacked = [
  'node_modules/ffmpeg-static',
  'node_modules/ffprobe-static',
  'node_modules/sherpa-onnx-darwin-x64',
  'node_modules/sherpa-onnx-linux-x64',
  'node_modules/sherpa-onnx-linux-arm64',
  'node_modules/sherpa-onnx-win-x64',
  'node_modules/sherpa-onnx-win-ia32',
  'node_modules/sherpa-onnx-win-arm64',
  'node_modules/electron',
  'node_modules/electron-builder',
].filter((relative) => existsSync(path.join(unpackedRoot, ...relative.split('/'))));
if (forbiddenUnpacked.length) {
  throw new Error(`macOS 包混入其他平台或开发期运行时：${forbiddenUnpacked.join(', ')}`);
}

for (const relative of [
  'Contents/MacOS/BUCT SmartClass',
  'Contents/Resources/media-tools/ffmpeg',
  'Contents/Resources/media-tools/ffprobe',
  'Contents/Resources/app.asar.unpacked/node_modules/sherpa-onnx-darwin-arm64/sherpa-onnx.node',
  'Contents/Resources/app.asar.unpacked/node_modules/sherpa-onnx-darwin-arm64/libsherpa-onnx-c-api.dylib',
  'Contents/Resources/app.asar.unpacked/node_modules/sherpa-onnx-darwin-arm64/libonnxruntime.dylib',
]) {
  const file = path.join(appRoot, ...relative.split('/'));
  const info = run('file', [file]);
  if (!/arm64/.test(info)) throw new Error(`${relative} 不是 arm64：${info.trim()}`);
}

for (const tool of ['ffmpeg', 'ffprobe']) {
  const toolPath = path.join(appRoot, 'Contents', 'Resources', 'media-tools', tool);
  const output = run(toolPath, ['-version']);
  if (!new RegExp(`\\b${tool}\\s+version\\b`, 'i').test(output)) {
    throw new Error(`打包后的 ${tool} -version 输出异常：${output.slice(0, 200)}`);
  }
  if (!output.includes('--enable-gpl')) {
    throw new Error(`打包后的 ${tool} 缺少 --enable-gpl 构建标志。`);
  }
  if (!output.includes('--enable-version3')) {
    throw new Error(`打包后的 ${tool} 缺少 --enable-version3 构建标志。`);
  }
  if (output.includes('--enable-nonfree')) {
    throw new Error(`打包后的 ${tool} 包含禁止分发的 --enable-nonfree 构建标志。`);
  }
  const otoolOut = run('otool', ['-L', toolPath], { stdoutOnly: true });
  const nonSystemDeps = otoolOut
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim().split(/\s+/)[0])
    .filter(Boolean)
    .filter((dep) => !/^\/(usr\/lib|System\/Library)\//.test(dep));
  if (nonSystemDeps.length > 0) {
    throw new Error(`打包后的 ${tool} 链接了非系统动态库：${nonSystemDeps.join(', ')}`);
  }
}

const sherpaAddonPath = path.join(
  unpackedRoot,
  'node_modules',
  'sherpa-onnx-darwin-arm64',
  'sherpa-onnx.node',
);
const sherpaLoadOut = run('otool', ['-l', sherpaAddonPath], { stdoutOnly: true });
if (!/(?:^|\n)\s*cmd\s+LC_RPATH[\s\S]{0,120}?\s*path\s+@loader_path(?:\s|$)/m.test(sherpaLoadOut)) {
  throw new Error('sherpa-onnx.node 缺少 @loader_path LC_RPATH，脱离 DYLD_LIBRARY_PATH 后可能无法加载同目录 dylib。');
}

for (const relative of [
  'Contents/Resources/media-tools/ffmpeg',
  'Contents/Resources/media-tools/ffprobe',
  'Contents/Resources/app.asar.unpacked/node_modules/sherpa-onnx-darwin-arm64/sherpa-onnx.node',
  'Contents/Resources/app.asar.unpacked/node_modules/sherpa-onnx-darwin-arm64/libsherpa-onnx-c-api.dylib',
  'Contents/Resources/app.asar.unpacked/node_modules/sherpa-onnx-darwin-arm64/libonnxruntime.dylib',
]) {
  run('codesign', ['--verify', '--strict', '--verbose=2', path.join(appRoot, ...relative.split('/'))]);
}

run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appRoot]);

if (distDir) {
  const dmgPath = path.join(distDir, `BUCT-SmartClass-${version}-macOS-arm64.dmg`);
  const zipPath = path.join(distDir, `BUCT-SmartClass-${version}-macOS-arm64.zip`);
  assertFile(dmgPath, path.basename(dmgPath));
  assertFile(zipPath, path.basename(zipPath));
  run('hdiutil', ['verify', dmgPath]);
  run('unzip', ['-tq', zipPath]);
}

console.log(JSON.stringify({
  app: appRoot,
  version,
  asarBytes,
  asarEntries: entries.length,
  unpackedFiles: unpackedRequired.length,
  distDir: distDir || null,
  ok: true,
}, null, 2));
