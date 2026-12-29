#!/usr/bin/env node
// 生成 Windows 原生启动器，并组装供 electron-builder 以 electronDist 打包的自定义 Electron 目录。
//
// 背景：Chromium 沙箱在进程带有高完整性令牌（UAC 关闭 / 以管理员运行）时无法初始化，Electron 会在
// 任何 JavaScript 执行之前以 0x80000003 退出，应用内部无法自救。所以让对外可见的
// BUCT-SmartClass.exe 成为一个几 KB 的原生启动器（Launcher.cs），真正的 Electron 主程序改名为
// BUCT-SmartClass-Electron.exe 放在同一目录。electron-builder 会把 electronDist 里的 electron.exe
// 重命名为 build.win.executableName，于是单文件便携版外壳、安装版快捷方式、安装完成页、资源
// 管理器双击等所有入口都先经过启动器，由它决定是否附加 --no-sandbox。
//
// 产物（均位于 desktop/build/，已被 .gitignore 忽略）：
//   electron-dist-win-x64\   自定义 Electron 目录，electron.exe 即启动器
//   windows-launcher\Start-BUCT-SmartClass.cmd  绿色 ZIP 的备用启动脚本
// 绿色 ZIP 直接复用 electron-builder 已签名的启动器，并以 .buct-green 标记启用本地 userdata。
//
// 用法：node scripts/windows-launcher/prepare.mjs   （由 npm run prepare:win-launcher 调用）
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
export const desktopDir = path.resolve(scriptDir, '..', '..', 'desktop');
export const buildDir = path.join(desktopDir, 'build');
export const electronDistDir = path.join(buildDir, 'electron-dist-win-x64');
export const launcherOutputDir = path.join(buildDir, 'windows-launcher');

// 必须与 desktop/package.json 的 build.win.executableName 保持一致。
export const LAUNCHER_NAME = 'BUCT-SmartClass.exe';
export const ELECTRON_EXE_NAME = 'BUCT-SmartClass-Electron.exe';
export const LAUNCHER_CMD_NAME = 'Start-BUCT-SmartClass.cmd';
const LAUNCHER_SOURCE = path.join(scriptDir, 'Launcher.cs');

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function findCsc() {
  if (process.platform !== 'win32') {
    throw new Error('Windows 启动器只能在 Windows 上编译（需要系统自带的 .NET Framework csc.exe）。');
  }
  const root = process.env.SystemRoot || 'C:\\Windows';
  const candidates = [
    path.join(root, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(root, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new Error(`找不到 .NET Framework C# 编译器（已尝试 ${candidates.join('; ')}）。`);
  return found;
}

function compileLauncher({ csc, outPath, iconPath }) {
  // Electron 主程序文件名通过生成的常量文件传入。
  const configSource = [
    '// 由 scripts/windows-launcher/prepare.mjs 生成，请勿手工修改。',
    'internal static class LauncherConfig',
    '{',
    `    internal const string ElectronExeName = ${JSON.stringify(ELECTRON_EXE_NAME)};`,
    '}',
    '',
  ].join('\n');
  const configFile = path.join(launcherOutputDir, 'LauncherConfig.g.cs');
  writeFileSync(configFile, configSource, 'utf8');
  const args = [
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/warnaserror+',
    `/win32icon:${iconPath}`,
    `/out:${outPath}`,
  ];
  args.push(LAUNCHER_SOURCE, configFile);
  const result = spawnSync(csc, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`启动器编译失败（退出码 ${result.status}）：${path.basename(outPath)}`);
  if (!existsSync(outPath) || statSync(outPath).size < 1024) {
    throw new Error(`启动器产物异常：${outPath}`);
  }
}

// electron-builder 用同一套资源编辑逻辑给主程序写图标和版本信息；这里复用它，
// 让 BUCT-SmartClass-Electron.exe 与启动器外观一致（任务管理器、文件属性）。
function stampElectronExecutable(coreExePath, iconPath, manifest) {
  const requireFromDesktop = createRequire(path.join(desktopDir, 'package.json'));
  let editWindowsResources;
  try {
    ({ editWindowsResources } = requireFromDesktop('app-builder-lib/out/util/resEdit.js'));
  } catch {
    console.warn('[windows-launcher] 未找到 electron-builder 的资源编辑器，跳过 Electron 主程序的图标与版本信息。');
    return Promise.resolve();
  }
  const build = manifest.build || {};
  const productName = build.productName || manifest.productName || manifest.name;
  return editWindowsResources({
    file: coreExePath,
    iconPath,
    fileVersion: manifest.version,
    productVersion: manifest.version,
    versionStrings: {
      CompanyName: manifest.author || '',
      FileDescription: `${productName} (Electron)`,
      InternalName: path.basename(coreExePath, '.exe'),
      OriginalFilename: path.basename(coreExePath),
      ProductName: productName,
      LegalCopyright: build.copyright || '',
    },
  });
}

function writeFallbackLauncher() {
  // 备用脚本：绕过启动器直接拉起 Electron，并强制关闭沙箱。启动器无法运行时（例如 .NET
  // Framework 被禁用）仍能打开应用。数据同样写入脚本同目录的 userdata\。
  const lines = [
    '@echo off',
    'setlocal',
    'set "ELECTRON_RUN_AS_NODE="',
    'set "ELECTRON_DISABLE_SANDBOX=1"',
    `set "BUCT_APP_DATA_DIR=%~dp0userdata"`,
    `if not exist "%~dp0${ELECTRON_EXE_NAME}" (`,
    '  echo [BUCT SmartClass] Missing BUCT-SmartClass-Electron.exe. Please extract the full ZIP.',
    '  pause',
    '  exit /b 2',
    ')',
    'if not exist "%~dp0userdata" mkdir "%~dp0userdata"',
    'if errorlevel 1 (',
    '  echo [BUCT SmartClass] Cannot create userdata. Move the full folder to a writable location.',
    '  pause',
    '  exit /b 3',
    ')',
    `start "" /D "%~dp0" "%~dp0${ELECTRON_EXE_NAME}" --no-sandbox --data-dir "%~dp0userdata" %*`,
    '',
  ];
  writeFileSync(path.join(launcherOutputDir, LAUNCHER_CMD_NAME), lines.join('\r\n'), 'ascii');
}

export function prepareWindowsLauncher() {
  const manifestPath = path.join(desktopDir, 'package.json');
  const manifest = readJson(manifestPath);
  const executableName = manifest.build?.win?.executableName;
  if (!executableName) throw new Error('desktop/package.json 缺少 build.win.executableName。');
  if (`${executableName}.exe` !== LAUNCHER_NAME) {
    throw new Error(`build.win.executableName 应为 ${path.basename(LAUNCHER_NAME, '.exe')}，当前为 ${executableName}。`);
  }

  const requireFromDesktop = createRequire(manifestPath);
  let electronExe;
  try {
    electronExe = requireFromDesktop('electron');
  } catch {
    throw new Error('找不到 Electron 运行时，请先在 desktop/ 执行 npm ci。');
  }
  if (typeof electronExe !== 'string' || !existsSync(electronExe)) {
    throw new Error(`Electron 运行时不存在：${electronExe}。请在 desktop/ 重新执行 npm ci。`);
  }
  const electronDir = path.dirname(electronExe);
  const iconPath = path.join(desktopDir, manifest.build.buildResources || 'assets', 'icon.ico');
  if (!existsSync(iconPath)) throw new Error(`找不到应用图标：${iconPath}`);

  const csc = findCsc();
  rmSync(electronDistDir, { recursive: true, force: true });
  rmSync(launcherOutputDir, { recursive: true, force: true });
  mkdirSync(electronDistDir, { recursive: true });
  mkdirSync(launcherOutputDir, { recursive: true });

  // 自定义 Electron 目录：原样复制官方发行包，只把 electron.exe 改名并剔除会被 electron-builder
  // 以自定义目录方式跳过清理的文件（版本标记与默认示例应用）。
  for (const entry of readdirSync(electronDir, { withFileTypes: true })) {
    if (entry.name === 'version') continue;
    const source = path.join(electronDir, entry.name);
    if (entry.name === 'resources') {
      mkdirSync(path.join(electronDistDir, 'resources'), { recursive: true });
      for (const resource of readdirSync(source)) {
        if (resource === 'default_app.asar') continue;
        cpSync(path.join(source, resource), path.join(electronDistDir, 'resources', resource), { recursive: true });
      }
      continue;
    }
    const targetName = entry.name === 'electron.exe' ? ELECTRON_EXE_NAME : entry.name;
    cpSync(source, path.join(electronDistDir, targetName), { recursive: true });
  }

  const coreExePath = path.join(electronDistDir, ELECTRON_EXE_NAME);
  if (!existsSync(coreExePath)) throw new Error(`Electron 发行目录缺少 electron.exe：${electronDir}`);

  // electron-builder 会把 electronDist 里的 electron.exe 重命名为 BUCT-SmartClass.exe。
  compileLauncher({
    csc,
    outPath: path.join(electronDistDir, 'electron.exe'),
    iconPath,
  });
  writeFallbackLauncher();

  return stampElectronExecutable(coreExePath, iconPath, manifest).then(() => ({
    electronDistDir,
    launcherOutputDir,
    electronExe: coreExePath,
    launcher: path.join(electronDistDir, 'electron.exe'),
    fallbackLauncher: path.join(launcherOutputDir, LAUNCHER_CMD_NAME),
  }));
}

const isEntryPoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntryPoint) {
  prepareWindowsLauncher()
    .then((result) => {
      console.log(`[windows-launcher] electronDist: ${result.electronDistDir}`);
      console.log(`[windows-launcher] 启动器: ${result.launcher} -> ${ELECTRON_EXE_NAME}`);
      console.log(`[windows-launcher] 备用启动脚本: ${result.fallbackLauncher}`);
    })
    .catch((error) => {
      console.error(`[windows-launcher] ${error.message}`);
      process.exit(1);
    });
}
