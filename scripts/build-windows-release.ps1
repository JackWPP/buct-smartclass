[CmdletBinding()]
param(
  [switch]$SkipInstall,
  [switch]$SkipTests,
  [switch]$IncludePortable,
  [switch]$RequireSignature,
  [switch]$SkipStartupTest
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
if (-not (Test-Path -LiteralPath $desktopDir -PathType Container)) {
  throw "找不到桌面端目录：$desktopDir"
}

$unpackedDir = Join-Path $releaseDir 'win-unpacked'
$installerPath = Join-Path $releaseDir "BUCT-SmartClass-$version-win-x64-setup.exe"
$installerChecksumPath = "$installerPath.sha256"
$portablePath = Join-Path $releaseDir "BUCT-SmartClass-$version-portable.exe"
$portableChecksumPath = "$portablePath.sha256"
$launcherPath = Join-Path $unpackedDir 'BUCT-SmartClass.exe'
$corePath = Join-Path $unpackedDir 'BUCT-SmartClass-Electron.exe'

# 绿色版只在专用构建暂存区生成。旧版本曾直接删除 release\<版本>-win-x64，
# 如果用户已经在那里运行，会同版本重建时误删 userdata。这里绝不再清理该运行目录。
$greenParent = Join-Path $desktopDir 'build\windows-green'
$greenDirName = "BUCT-SmartClass-$version-win-x64"
$greenDir = Join-Path $greenParent $greenDirName
$greenLauncherPath = Join-Path $greenDir 'BUCT-SmartClass.exe'
$greenCorePath = Join-Path $greenDir 'BUCT-SmartClass-Electron.exe'
$launcherCmdPath = Join-Path $greenDir 'Start-BUCT-SmartClass.cmd'
$greenMarkerPath = Join-Path $greenDir '.buct-green'
$zipPath = Join-Path $releaseDir "$greenDirName.zip"
$zipChecksumPath = "$zipPath.sha256"
$packageVerifier = Join-Path $root 'scripts\verify-windows-package.mjs'
$startupVerifier = Join-Path $root 'scripts\verify-windows-startup.ps1'

New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null
$cleanPaths = @(
  $unpackedDir, $installerPath, $installerChecksumPath,
  $portablePath, $portableChecksumPath,
  $greenDir, $zipPath, $zipChecksumPath
)
foreach ($path in $cleanPaths) {
  if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force }
}

Push-Location $desktopDir
try {
  # IDE/Agent 可能注入该变量，导致 Electron 被当作 Node 启动。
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

  Write-Host '==> electron-builder --win nsis --x64'
  & npm.cmd run dist:win:installer
  if ($LASTEXITCODE -ne 0) { throw "Windows 安装包构建失败（退出码 $LASTEXITCODE）" }

  if ($IncludePortable) {
    # 仅作为兼容旧用户、且明确需要可写 TEMP 的可选产物；不再是默认发布入口。
    Write-Host '==> electron-builder --win portable --x64（可选旧式便携版）'
    & npm.cmd run dist:win:portable
    if ($LASTEXITCODE -ne 0) { throw "Windows 便携版构建失败（退出码 $LASTEXITCODE）" }
  }
} finally {
  Pop-Location
}

foreach ($required in @($installerPath, $launcherPath, $corePath)) {
  if (-not (Test-Path -LiteralPath $required -PathType Leaf)) {
    throw "构建成功但缺少 Windows 产物：$required"
  }
}
if ($IncludePortable -and -not (Test-Path -LiteralPath $portablePath -PathType Leaf)) {
  throw "构建成功但未找到可选便携版：$portablePath"
}

Write-Host '==> 检查 ASAR、启动器与核心布局'
& node $packageVerifier --app-dir $unpackedDir
if ($LASTEXITCODE -ne 0) { throw 'Windows 解包目录结构验收失败。' }

$asarUnpacked = Join-Path $unpackedDir 'resources\app.asar.unpacked'
$ffmpegPath = Join-Path $asarUnpacked 'node_modules\ffmpeg-static\ffmpeg.exe'
$ffprobePath = Join-Path $asarUnpacked 'node_modules\ffprobe-static\bin\win32\x64\ffprobe.exe'
foreach ($binary in @($ffmpegPath, $ffprobePath)) {
  if (-not (Test-Path -LiteralPath $binary -PathType Leaf)) {
    throw "产物缺少 Windows 媒体工具：$binary"
  }
}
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

$installer = Get-Item -LiteralPath $installerPath
if ($installer.Length -lt 50MB) { throw "Windows 安装包体积异常：$($installer.Length) 字节" }
$installerHash = (Get-FileHash -LiteralPath $installerPath -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText($installerChecksumPath, "$installerHash  $($installer.Name)`n", [Text.Encoding]::ASCII)
$portable = $null
$portableHash = $null
if ($IncludePortable) {
  $portable = Get-Item -LiteralPath $portablePath
  if ($portable.Length -lt 50MB) { throw "Windows 便携版体积异常：$($portable.Length) 字节" }
  $portableHash = (Get-FileHash -LiteralPath $portablePath -Algorithm SHA256).Hash.ToLowerInvariant()
  [IO.File]::WriteAllText($portableChecksumPath, "$portableHash  $($portable.Name)`n", [Text.Encoding]::ASCII)
}

Write-Host '==> 生成平铺绿色版暂存目录'
New-Item -ItemType Directory -Path $greenParent -Force | Out-Null
Copy-Item -LiteralPath $unpackedDir -Destination $greenDir -Recurse -Force
Copy-Item -LiteralPath (Join-Path $desktopDir 'build\windows-launcher\Start-BUCT-SmartClass.cmd') -Destination $launcherCmdPath -Force
[IO.File]::WriteAllText($greenMarkerPath, "BUCT SmartClass green data mode`n", [Text.Encoding]::ASCII)
foreach ($required in @($greenLauncherPath, $greenCorePath, $launcherCmdPath, $greenMarkerPath)) {
  if (-not (Test-Path -LiteralPath $required -PathType Leaf)) { throw "绿色版文件缺失：$required" }
}
# 绿色版必须复用同一个签名启动器，不能换成另一个未签名编译副本。
if ((Get-FileHash -LiteralPath $launcherPath -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $greenLauncherPath -Algorithm SHA256).Hash) {
  throw '绿色版启动器与已验收启动器不一致。'
}
& node $packageVerifier --app-dir $greenDir --green
if ($LASTEXITCODE -ne 0) { throw 'Windows 绿色目录结构验收失败。' }

$signatureTargets = @($launcherPath, $corePath, $greenLauncherPath, $greenCorePath, $installerPath, $ffmpegPath, $ffprobePath)
if ($IncludePortable) { $signatureTargets += $portablePath }
foreach ($file in $signatureTargets) {
  $signature = Get-AuthenticodeSignature -LiteralPath $file
  Write-Host "Authenticode: $([IO.Path]::GetFileName($file)) = $($signature.Status)"
  if ($RequireSignature -and $signature.Status -ne 'Valid') {
    throw "要求完整签名，但文件未通过 Authenticode 验证：$file（$($signature.Status)）"
  }
}

if (-not $SkipStartupTest) {
  Write-Host '==> 实际启动绿色版并验证重复启动 / 主窗口 / 正常退出'
  & $startupVerifier -AppDir $greenDir -TimeoutSec 60 -CleanupData -ReceiptPath (Join-Path $releaseDir "windows-startup-$version.json") | Out-Host
  if (-not $?) { throw 'Windows 绿色版实际启动验收失败。' }
}
# 测试登录态、数据库、缓存和锁文件绝不进入发布 ZIP。
$testData = Join-Path $greenDir 'userdata'
if (Test-Path -LiteralPath $testData) {
  Remove-Item -LiteralPath $testData -Recurse -Force
}
if (Test-Path -LiteralPath $testData) { throw "无法清理绿色版测试数据：$testData" }

Write-Host '==> 生成绿色 ZIP 并检查压缩包内容'
$sevenZip = Get-ChildItem -LiteralPath (Join-Path $env:LOCALAPPDATA 'electron-builder\Cache') -Recurse -Filter '7za.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($sevenZip) {
  Push-Location $greenParent
  try {
    & $sevenZip.FullName a -tzip $zipPath $greenDirName '-mx=5' | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "7za 压缩失败（退出码 $LASTEXITCODE）" }
  } finally {
    Pop-Location
  }
} else {
  Compress-Archive -LiteralPath $greenDir -DestinationPath $zipPath -CompressionLevel Optimal
}
if (-not (Test-Path -LiteralPath $zipPath -PathType Leaf)) { throw "绿色版 ZIP 生成失败：$zipPath" }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($zipPath)
try {
  $entryNames = @($archive.Entries | ForEach-Object { $_.FullName.Replace('\', '/') })
  foreach ($relative in @('BUCT-SmartClass.exe', 'BUCT-SmartClass-Electron.exe', 'Start-BUCT-SmartClass.cmd', '.buct-green', 'resources/app.asar')) {
    if ($entryNames -notcontains "$greenDirName/$relative") { throw "绿色 ZIP 缺少 $greenDirName/$relative" }
  }
  if (@($entryNames | Where-Object { $_ -match '(^|/)userdata(/|$)' }).Count -ne 0) {
    throw '绿色 ZIP 不得包含 userdata、测试账号数据或运行缓存。'
  }
} finally {
  $archive.Dispose()
}
$zip = Get-Item -LiteralPath $zipPath
if ($zip.Length -lt 50MB) { throw "绿色版 ZIP 体积异常：$($zip.Length) 字节" }
$zipHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText($zipChecksumPath, "$zipHash  $($zip.Name)`n", [Text.Encoding]::ASCII)

if (-not $SkipStartupTest) {
  Write-Host '==> 从最终 ZIP 重新解压到中文/空格路径并实际启动'
  $zipVerifyRoot = Join-Path $desktopDir 'build\windows-zip-verify\绿色 双击'
  if (Test-Path -LiteralPath $zipVerifyRoot) { Remove-Item -LiteralPath $zipVerifyRoot -Recurse -Force }
  New-Item -ItemType Directory -Path $zipVerifyRoot -Force | Out-Null
  Expand-Archive -LiteralPath $zipPath -DestinationPath $zipVerifyRoot -Force
  $zipAppDir = Join-Path $zipVerifyRoot $greenDirName
  & node $packageVerifier --app-dir $zipAppDir --green
  if ($LASTEXITCODE -ne 0) { throw '最终 ZIP 重解压结构验收失败。' }
  & $startupVerifier -AppDir $zipAppDir -TimeoutSec 60 -CleanupData -ReceiptPath (Join-Path $releaseDir "windows-zip-startup-$version.json") | Out-Host
  if (-not $?) { throw '最终 ZIP 重解压实际启动验收失败。' }
  if (Test-Path -LiteralPath (Join-Path $zipAppDir 'userdata')) {
    throw '最终 ZIP 启动验收后仍有测试 userdata。'
  }
  Remove-Item -LiteralPath $zipVerifyRoot -Recurse -Force
}

Write-Host ''
Write-Host '==> Windows x64 安装包与绿色 ZIP 构建完成'
Write-Host "版本: $version"
Write-Host "安装包（推荐）: $installerPath（$([Math]::Round($installer.Length / 1MB, 2)) MB）"
Write-Host "安装包 SHA256: $installerHash"
Write-Host "绿色 ZIP（免安装）: $zipPath（$([Math]::Round($zip.Length / 1MB, 2)) MB）"
Write-Host "绿色 ZIP SHA256: $zipHash"
Write-Host "绿色版暂存目录: $greenDir"
if ($IncludePortable) {
  Write-Host "可选旧式便携版: $portablePath（$([Math]::Round($portable.Length / 1MB, 2)) MB；需要可写 TEMP）"
  Write-Host "便携版 SHA256: $portableHash"
}
Write-Host "启动验收: $(if ($SkipStartupTest) { '已跳过（不能作为发布验收）' } else { '通过' })"
Write-Host "完整签名: $(if ($RequireSignature) { '已要求并验证' } else { '未强制；请查看上面的 Authenticode 状态' })"
Write-Host "FFmpeg: $ffmpegVersion"
Write-Host "FFprobe: $ffprobeVersion"
