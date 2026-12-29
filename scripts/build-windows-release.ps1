[CmdletBinding()]
param(
  [switch]$SkipInstall,
  [switch]$SkipTests
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$desktopDir = Join-Path $root 'desktop'
$releaseDir = Join-Path $root 'release'
$package = Get-Content -LiteralPath (Join-Path $desktopDir 'package.json') -Raw | ConvertFrom-Json
$version = [string]$package.version

if ($version -notmatch '^\d+\.\d+\.\d+([-.][0-9A-Za-z.-]+)?$') {
  throw "desktop/package.json 中的版本号无效：$version"
}

$unpackedDir = Join-Path $releaseDir 'win-unpacked'
$artifactPath = Join-Path $releaseDir "BUCT-SmartClass-$version-portable.exe"
$checksumPath = "$artifactPath.sha256"
$unpackedExePath = Join-Path $unpackedDir 'BUCT-SmartClass.exe'
$greenDir = Join-Path $releaseDir "BUCT-SmartClass-$version-win-x64"
$greenAppDir = Join-Path $greenDir 'app'
$greenExePath = Join-Path $greenAppDir 'BUCT-SmartClass.exe'
$greenLauncherPath = Join-Path $greenDir 'BUCT-SmartClass.exe'
$launcherSource = Join-Path $PSScriptRoot 'windows-launcher\Launcher.cs'
$launcherCmdPath = Join-Path $greenDir 'Start-BUCT-SmartClass.cmd'
$zipPath = Join-Path $releaseDir "BUCT-SmartClass-$version-win-x64.zip"
$zipChecksumPath = "$zipPath.sha256"

if (-not (Test-Path -LiteralPath $desktopDir -PathType Container)) {
  throw "找不到桌面端目录：$desktopDir"
}

New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null
foreach ($path in @($unpackedDir, $artifactPath, $checksumPath, $greenDir, $zipPath, $zipChecksumPath)) {
  if (Test-Path -LiteralPath $path) {
    Remove-Item -LiteralPath $path -Recurse -Force
  }
}

Push-Location $desktopDir
try {
  # DSH/IDE 等环境可能注入 ELECTRON_RUN_AS_NODE=1，导致 Electron 被当作 Node 启动。
  Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

  if (-not $SkipInstall) {
    Write-Host '==> npm ci'
    & npm.cmd ci
    if ($LASTEXITCODE -ne 0) { throw "npm ci 失败（退出码 $LASTEXITCODE）" }
  }

  if (-not $SkipTests) {
    Write-Host '==> npm test'
    & npm.cmd test
    if ($LASTEXITCODE -ne 0) { throw "桌面端测试失败（退出码 $LASTEXITCODE）" }
  }

  Write-Host '==> electron-builder --win portable --x64'
  & npm.cmd run dist
  if ($LASTEXITCODE -ne 0) { throw "Windows 打包失败（退出码 $LASTEXITCODE）" }
} finally {
  Pop-Location
}

if (-not (Test-Path -LiteralPath $artifactPath -PathType Leaf)) {
  throw "构建成功但未找到便携版产物：$artifactPath"
}
if (-not (Test-Path -LiteralPath $unpackedExePath -PathType Leaf)) {
  throw "构建成功但未找到解包版主程序：$unpackedExePath"
}

$asarUnpacked = Join-Path $unpackedDir 'resources\app.asar.unpacked'
$ffmpegPath = Join-Path $asarUnpacked 'node_modules\ffmpeg-static\ffmpeg.exe'
$ffprobePath = Join-Path $asarUnpacked 'node_modules\ffprobe-static\bin\win32\x64\ffprobe.exe'

foreach ($binary in @($ffmpegPath, $ffprobePath)) {
  if (-not (Test-Path -LiteralPath $binary -PathType Leaf)) {
    throw "产物缺少 Windows 媒体工具：$binary"
  }
}

# ffprobe-static 的 npm 包同时携带 macOS/Linux/Windows ia32 二进制，Windows x64 发布包只应保留 win32-x64。
foreach ($relative in @(
  'node_modules\ffprobe-static\bin\darwin',
  'node_modules\ffprobe-static\bin\linux',
  'node_modules\ffprobe-static\bin\win32\ia32'
)) {
  $unexpected = Join-Path $asarUnpacked $relative
  if (Test-Path -LiteralPath $unexpected) {
    throw "Windows 发布包混入了非 win32-x64 媒体工具：$unexpected"
  }
}

$ffmpegVersion = (& $ffmpegPath -version 2>&1 | Select-Object -First 1)
if ($LASTEXITCODE -ne 0) { throw "随包 ffmpeg.exe 无法运行（退出码 $LASTEXITCODE）" }
$ffprobeVersion = (& $ffprobePath -version 2>&1 | Select-Object -First 1)
if ($LASTEXITCODE -ne 0) { throw "随包 ffprobe.exe 无法运行（退出码 $LASTEXITCODE）" }

$artifact = Get-Item -LiteralPath $artifactPath
if ($artifact.Length -lt 50MB) {
  throw "Windows 便携版体积异常：$($artifact.Length) 字节"
}

$hash = (Get-FileHash -LiteralPath $artifactPath -Algorithm SHA256).Hash.ToLowerInvariant()
$checksumLine = "$hash  $($artifact.Name)`n"
[System.IO.File]::WriteAllText($checksumPath, $checksumLine, [System.Text.Encoding]::ASCII)

# 单文件 NSIS 便携版启动前会解压到 %TEMP%，在受限启动上下文或部分安全软件下可能报
# “Error writing temporary file”。同时生成无需临时解压的绿色目录和 ZIP，作为稳定分发方式。
Write-Host '==> 生成绿色版目录与 ZIP'
Copy-Item -LiteralPath $unpackedDir -Destination $greenAppDir -Recurse -Force
if (-not (Test-Path -LiteralPath $greenExePath -PathType Leaf)) {
  throw "绿色版主程序生成失败：$greenExePath"
}

# 根目录的 BUCT-SmartClass.exe 是原生启动器：双击即可打开 app\ 下的真实 Electron 程序。
# 它只在关闭 UAC 时追加 --no-sandbox，并把数据写到同目录 userdata\，避免 %APPDATA% 被拦截。
$cscPath = @(
  (Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'),
  (Join-Path $env:SystemRoot 'Microsoft.NET\Framework\v4.0.30319\csc.exe')
) | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (-not $cscPath) {
  throw '找不到 .NET Framework C# 编译器（csc.exe），无法生成绿色版 exe 启动器。'
}
& $cscPath /nologo /target:winexe /platform:x64 /optimize+ "/win32icon:$(Join-Path $desktopDir 'assets\icon.ico')" "/out:$greenLauncherPath" $launcherSource | Out-Host
if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $greenLauncherPath -PathType Leaf)) {
  throw "绿色版 exe 启动器生成失败：$greenLauncherPath"
}

# 关闭 UAC（EnableLUA=0）或管理员令牌下，Chromium 默认沙箱会以 0x80000003 直接退出。
# 渲染层仍启用 contextIsolation / 禁用 nodeIntegration / 严格 CSP，入口仅关闭 Chromium 沙箱。
$launcherCmd = @"
@echo off
setlocal
set "ELECTRON_RUN_AS_NODE="
set "ELECTRON_DISABLE_SANDBOX=1"
set "BUCT_APP_DATA_DIR=%~dp0userdata"
start "" "%~dp0app\BUCT-SmartClass.exe" %*
"@
[System.IO.File]::WriteAllText($launcherCmdPath, $launcherCmd.Replace("`r`n", "`n").Replace("`n", "`r`n") + "`r`n", [System.Text.Encoding]::ASCII)
if (-not (Test-Path -LiteralPath $launcherCmdPath -PathType Leaf)) {
  throw "绿色版启动器生成失败：$launcherCmdPath"
}

$sevenZip = Get-ChildItem -LiteralPath (Join-Path $env:LOCALAPPDATA 'electron-builder\Cache') -Recurse -Filter '7za.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($sevenZip) {
  Push-Location $releaseDir
  try {
    & $sevenZip.FullName a -tzip (Split-Path -Leaf $zipPath) (Split-Path -Leaf $greenDir) '-mx=5' | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "7za 压缩失败（退出码 $LASTEXITCODE）" }
  } finally {
    Pop-Location
  }
} else {
  Compress-Archive -LiteralPath $greenDir -DestinationPath $zipPath -CompressionLevel Optimal
}
if (-not (Test-Path -LiteralPath $zipPath -PathType Leaf)) {
  throw "绿色版 ZIP 生成失败：$zipPath"
}
$zip = Get-Item -LiteralPath $zipPath
if ($zip.Length -lt 50MB) {
  throw "绿色版 ZIP 体积异常：$($zip.Length) 字节"
}
$zipHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
[System.IO.File]::WriteAllText($zipChecksumPath, "$zipHash  $($zip.Name)`n", [System.Text.Encoding]::ASCII)

Write-Host ''
Write-Host '==> Windows x64 便携版构建完成'
Write-Host "版本: $version"
Write-Host "产物: $artifactPath"
Write-Host "大小: $([Math]::Round($artifact.Length / 1MB, 2)) MB"
Write-Host "SHA256: $hash"
Write-Host "校验文件: $checksumPath"
Write-Host "绿色版目录: $greenDir"
Write-Host "绿色版启动器: $greenLauncherPath（推荐，双击 exe 直接运行）"
Write-Host "备用 CMD 启动器: $launcherCmdPath"
Write-Host "绿色版主程序: $greenExePath（无需 TEMP 解压）"
Write-Host "绿色版 ZIP: $zipPath（$([Math]::Round($zip.Length / 1MB, 2)) MB）"
Write-Host "ZIP SHA256: $zipHash"
Write-Host "ZIP 校验文件: $zipChecksumPath"
Write-Host "FFmpeg: $ffmpegVersion"
Write-Host "FFprobe: $ffprobeVersion"
