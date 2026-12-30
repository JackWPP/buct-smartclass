[CmdletBinding()]
param(
  [switch]$SkipInstall,
  [switch]$SkipTests,
  [switch]$SkipUiBuild,
  [switch]$RequireSignature,
  [switch]$GenerateDevCert,
  [switch]$SkipStartupTest,
  [switch]$SkipPortableTest,
  [switch]$SkipInstallerTest,
  [switch]$CleanupTestData,
  [string]$VideoPath = ''
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$OutputEncoding = [Console]::OutputEncoding
try { (Get-Process -Id $PID).PriorityClass = [Diagnostics.ProcessPriorityClass]::BelowNormal } catch { }

$root = Split-Path -Parent $PSScriptRoot
$desktopDir = Join-Path $root 'desktop'
$releaseDir = Join-Path $root 'release'
$package = Get-Content -LiteralPath (Join-Path $desktopDir 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$version = [string]$package.version
if ($version -notmatch '^\d+\.\d+\.\d+([-.][0-9A-Za-z.-]+)?$') {
  throw "desktop/package.json 中的版本号无效：$version"
}
if (-not (Test-Path -LiteralPath $desktopDir -PathType Container)) {
  throw "找不到桌面端目录：$desktopDir"
}

$unpackedDir = Join-Path $releaseDir 'win-unpacked'
$portablePath = Join-Path $releaseDir "BUCT-SmartClass-$version-portable.exe"
$portableChecksumPath = "$portablePath.sha256"
$installerPath = Join-Path $releaseDir "BUCT-SmartClass-$version-win-x64-setup.exe"
$installerChecksumPath = "$installerPath.sha256"
$unifiedChecksumPath = Join-Path $releaseDir "SHA256SUMS_v$version.txt"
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
$portableVerifier = Join-Path $root 'scripts\verify-windows-portable.ps1'
$installerVerifier = Join-Path $root 'scripts\verify-windows-installer.ps1'
$portableVerifyRoot = Join-Path $desktopDir 'build\windows-portable-verify'
$installerVerifyRoot = Join-Path $desktopDir 'build\windows-installer-verify'
$installerVerifyDir = Join-Path $installerVerifyRoot '安装 目录'
$devCertDir = Join-Path $desktopDir 'build\dev-cert'
$createdDevCert = $null
$devCertPfxPath = ''
$prevCscLink = $env:CSC_LINK
$prevCscKeyPassword = $env:CSC_KEY_PASSWORD

New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null
$cleanPaths = @(
  $unpackedDir,
  $portablePath, $portableChecksumPath,
  $installerPath, $installerChecksumPath,
  $unifiedChecksumPath,
  $greenDir, $zipPath, $zipChecksumPath,
  $portableVerifyRoot, $installerVerifyRoot
)
foreach ($path in $cleanPaths) {
  if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force }
}

Push-Location $desktopDir
try {
  # IDE/Agent 可能注入该变量，导致 Electron 被当作 Node 启动。
  Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

  if ($GenerateDevCert) {
    if ($env:CSC_LINK) {
      Write-Warning '已检测到 CSC_LINK，忽略 -GenerateDevCert 并沿用外部签名证书配置。'
    } else {
      Write-Warning '[-GenerateDevCert] 正在生成临时自签名测试证书（不受公众 Windows 信任，仅用于本地签名流水线验证，严禁用于公开发布！）。'
      New-Item -ItemType Directory -Path $devCertDir -Force | Out-Null
      $devCertPfxPath = Join-Path $devCertDir 'buct-smartclass-dev.pfx'
      if (Test-Path -LiteralPath $devCertPfxPath) { Remove-Item -LiteralPath $devCertPfxPath -Force }
      $passwordBytes = New-Object byte[] 24
      $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
      try { $rng.GetBytes($passwordBytes) } finally { $rng.Dispose() }
      $devPasswordPlain = [Convert]::ToBase64String($passwordBytes)
      $devPassword = ConvertTo-SecureString -String $devPasswordPlain -Force -AsPlainText
      $createdDevCert = New-SelfSignedCertificate `
        -Type CodeSigningCert `
        -Subject 'CN=BUCT SmartClass Local Dev Test (UNTRUSTED)' `
        -KeyAlgorithm RSA `
        -KeyLength 2048 `
        -HashAlgorithm SHA256 `
        -CertStoreLocation 'Cert:\CurrentUser\My' `
        -NotAfter (Get-Date).AddDays(1)
      Export-PfxCertificate -Cert $createdDevCert -FilePath $devCertPfxPath -Password $devPassword | Out-Null
      $env:CSC_LINK = $devCertPfxPath
      $env:CSC_KEY_PASSWORD = $devPasswordPlain
    }
  }

  if (-not $SkipInstall) {
    Write-Host '==> npm ci'
    & npm.cmd ci
    if ($LASTEXITCODE -ne 0) { throw "npm ci 失败（退出码 $LASTEXITCODE）" }
  }

  if (-not $SkipUiBuild -and (Test-Path -LiteralPath (Join-Path $desktopDir 'course-library\node_modules') -PathType Container)) {
    Write-Host '==> npm --prefix course-library run build'
    & npm.cmd --prefix course-library run build
    if ($LASTEXITCODE -ne 0) { throw "course-library UI 构建失败（退出码 $LASTEXITCODE）" }
  }

  if (-not $SkipTests) {
    Write-Host '==> npm test'
    & npm.cmd test
    if ($LASTEXITCODE -ne 0) { throw "桌面端测试失败（退出码 $LASTEXITCODE）" }
  }

  Write-Host '==> electron-builder --win (pack -> portable -> nsis -> zip) --x64'
  & npm.cmd run dist:win
  if ($LASTEXITCODE -ne 0) { throw "Windows portable EXE / NSIS 安装器 / 绿色 ZIP 构建失败（退出码 $LASTEXITCODE）" }
} finally {
  Pop-Location
  if ($createdDevCert) {
    Remove-Item -LiteralPath "Cert:\CurrentUser\My\$($createdDevCert.Thumbprint)" -Force -ErrorAction SilentlyContinue
  }
  if ($devCertPfxPath -and (Test-Path -LiteralPath $devCertPfxPath)) {
    Remove-Item -LiteralPath $devCertPfxPath -Force -ErrorAction SilentlyContinue
  }
  if ($null -eq $prevCscLink) { Remove-Item Env:CSC_LINK -ErrorAction SilentlyContinue } else { $env:CSC_LINK = $prevCscLink }
  if ($null -eq $prevCscKeyPassword) { Remove-Item Env:CSC_KEY_PASSWORD -ErrorAction SilentlyContinue } else { $env:CSC_KEY_PASSWORD = $prevCscKeyPassword }
}

foreach ($required in @($launcherPath, $corePath)) {
  if (-not (Test-Path -LiteralPath $required -PathType Leaf)) {
    throw "构建成功但缺少 Windows 产物：$required"
  }
}
if (-not (Test-Path -LiteralPath $portablePath -PathType Leaf)) {
  throw "构建成功但未找到 portable EXE：$portablePath"
}
if (-not (Test-Path -LiteralPath $installerPath -PathType Leaf)) {
  throw "构建成功但未找到 NSIS 安装器：$installerPath"
}

# electron-builder 的 ZIP 只作为中间产物；最终绿色 ZIP 必须重新创建，避免更新旧压缩包造成重复文件。
if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }

Write-Host '==> 检查 ASAR、启动器、course-library、extraResources 与核心布局'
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

$portable = Get-Item -LiteralPath $portablePath
if ($portable.Length -lt 50MB) { throw "Windows portable EXE 体积异常：$($portable.Length) 字节" }
$portableHash = (Get-FileHash -LiteralPath $portablePath -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText($portableChecksumPath, "$portableHash  $($portable.Name)`n", [Text.Encoding]::ASCII)

$installer = Get-Item -LiteralPath $installerPath
if ($installer.Length -lt 50MB) { throw "Windows NSIS 安装器体积异常：$($installer.Length) 字节" }
$installerHash = (Get-FileHash -LiteralPath $installerPath -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText($installerChecksumPath, "$installerHash  $($installer.Name)`n", [Text.Encoding]::ASCII)

if (-not $SkipPortableTest) {
  Write-Host '==> 从最终 portable EXE 验证启动、真实视频、SQLite、截图与退出清理'
  New-Item -ItemType Directory -Path $portableVerifyRoot -Force | Out-Null
  if (-not $VideoPath) {
    $VideoPath = Join-Path $portableVerifyRoot 'test.mp4'
    & $ffmpegPath -hide_banner -loglevel error -threads 1 -filter_threads 1 -y -f lavfi -i 'color=c=0x2255cc:s=640x360:d=12' -f lavfi -i 'sine=frequency=440:duration=12' -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -shortest $VideoPath
    if ($LASTEXITCODE -ne 0) { throw '无法生成播放器验收视频。' }
  }
  $verifyArgs = @{
    ExePath = $portablePath
    DataDir = (Join-Path $portableVerifyRoot 'data')
    VideoPath = $VideoPath
    OutputDir = (Join-Path $portableVerifyRoot 'out')
    ExpectedVersion = $version
    ReceiptPath = (Join-Path $releaseDir "windows-portable-$version.json")
  }
  if ($env:BUCT_ASR_TEST_AUDIO) { $verifyArgs.RequireAsr = $true }
  if ($CleanupTestData) { $verifyArgs.CleanupData = $true }
  & $portableVerifier @verifyArgs | Out-Host
  if ($LASTEXITCODE -ne 0) { throw 'Windows portable EXE 实际功能验收失败。' }
}

if (-not $SkipInstallerTest) {
  Write-Host '==> 从最终 NSIS 安装器验证自定义目录静默安装、快捷方式、启动、卸载与 userData 保留'
  $installerVerifyArgs = @{
    InstallerPath = $installerPath
    WorkDir = $installerVerifyRoot
    InstallDir = $installerVerifyDir
    ReceiptPath = (Join-Path $releaseDir "windows-installer-$version.json")
  }
  if ($RequireSignature) { $installerVerifyArgs.RequireSignature = $true }
  & $installerVerifier @installerVerifyArgs | Out-Host
  if (-not $?) { throw 'Windows NSIS 安装器实际验收失败。' }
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

$sherpaUnpackedDir = Join-Path $asarUnpacked 'node_modules\sherpa-onnx-win-x64'
$sherpaBinaries = @()
if (Test-Path -LiteralPath $sherpaUnpackedDir -PathType Container) {
  $sherpaBinaries = @(Get-ChildItem -LiteralPath $sherpaUnpackedDir -File |
    Where-Object { $_.Extension -in @('.node', '.dll') } |
    Sort-Object Name |
    Select-Object -ExpandProperty FullName)
}
$signatureTargets = @(
  $installerPath,
  $portablePath,
  $launcherPath,
  $corePath,
  $greenLauncherPath,
  $greenCorePath,
  $ffmpegPath,
  $ffprobePath
) + $sherpaBinaries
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
$cacheRoots = @()
if ($env:ELECTRON_BUILDER_CACHE) { $cacheRoots += $env:ELECTRON_BUILDER_CACHE }
if ($env:LOCALAPPDATA) { $cacheRoots += (Join-Path $env:LOCALAPPDATA 'electron-builder\Cache') }
$sevenZip = $null
foreach ($cacheRoot in $cacheRoots) {
  if ($cacheRoot -and (Test-Path -LiteralPath $cacheRoot -PathType Container)) {
    $sevenZip = Get-ChildItem -LiteralPath $cacheRoot -Recurse -Filter '7za.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($sevenZip) { break }
  }
}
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

# 生成统一 SHA256SUMS_v<version>.txt（包含 Windows 三种产物及 release/ 中存在的 Python wheel/sdist）。
$checksumEntries = @(
  "$installerHash  $($installer.Name)",
  "$portableHash  $($portable.Name)",
  "$zipHash  $($zip.Name)"
)
$pythonArtifacts = @(Get-ChildItem -LiteralPath $releaseDir -File -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -like '*.whl' -or $_.Name -like '*.tar.gz' } |
  Sort-Object Name)
foreach ($artifact in $pythonArtifacts) {
  $artifactHash = (Get-FileHash -LiteralPath $artifact.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
  $checksumEntries += "$artifactHash  $($artifact.Name)"
}
[IO.File]::WriteAllText($unifiedChecksumPath, (($checksumEntries -join "`n") + "`n"), [Text.Encoding]::ASCII)

Write-Host ''
Write-Host '==> Windows x64 NSIS 安装器 / portable EXE / 绿色 ZIP 构建完成'
Write-Host "版本: $version"
Write-Host "NSIS 安装器（支持自定义目录）: $installerPath（$([Math]::Round($installer.Length / 1MB, 2)) MB）"
Write-Host "NSIS 安装器 SHA256: $installerHash"
Write-Host "安装器验收: $(if ($SkipInstallerTest) { '已跳过（不能作为发布验收）' } else { '通过' })"
Write-Host "portable EXE（双击运行，需要可写 TEMP）: $portablePath（$([Math]::Round($portable.Length / 1MB, 2)) MB）"
Write-Host "portable EXE SHA256: $portableHash"
Write-Host "portable 实际功能验收: $(if ($SkipPortableTest) { '已跳过（不能作为发布验收）' } else { '通过' })"
Write-Host "绿色 ZIP 回退（完整解压后直接运行）: $zipPath（$([Math]::Round($zip.Length / 1MB, 2)) MB）"
Write-Host "绿色 ZIP SHA256: $zipHash"
Write-Host "统一校验文件: $unifiedChecksumPath"
Write-Host "绿色版暂存目录: $greenDir"
Write-Host "ZIP 启动验收: $(if ($SkipStartupTest) { '已跳过（不能作为发布验收）' } else { '通过' })"
Write-Host "完整签名: $(if ($RequireSignature) { '已要求并验证' } else { '未强制；请查看上面的 Authenticode 状态' })"
Write-Host "FFmpeg: $ffmpegVersion"
Write-Host "FFprobe: $ffprobeVersion"
