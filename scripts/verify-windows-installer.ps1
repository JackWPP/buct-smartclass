[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$InstallerPath,
  [Parameter(Mandatory = $true)][string]$WorkDir,
  [string]$InstallDir = '',
  [string]$ReceiptPath = '',
  [switch]$RequireSignature
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$OutputEncoding = [Console]::OutputEncoding

$installer = (Resolve-Path -LiteralPath $InstallerPath).Path
$installerExecPath = $installer
$installerStageDir = ''
$icaclsOut = (& icacls $installer 2>&1) -join "`n"
$installerIsLow = $icaclsOut -match 'Low Mandatory Level'
$work = [IO.Path]::GetFullPath($WorkDir)
$installDir = if ($InstallDir) {
  [IO.Path]::GetFullPath($InstallDir)
} else {
  Join-Path $work 'install path with spaces'
}
if ($installerIsLow) {
  $installerStageDir = Join-Path ([IO.Path]::GetTempPath()) ("buct-installer-verify-" + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $installerStageDir -Force | Out-Null
  $installerExecPath = Join-Path $installerStageDir ([IO.Path]::GetFileName($installer))
  Copy-Item -LiteralPath $installer -Destination $installerExecPath -Force
  # Real users run installers from Downloads into Program Files / AppData (Medium integrity).
  # If the workspace itself carries Low Mandatory Level, also stage the default/requested test
  # install dir inside TEMP so both install and uninstall can modify HKCU/shortcuts normally.
  $workParent = Split-Path -Parent $work
  $workAcl = if (Test-Path -LiteralPath $workParent) { (& icacls $workParent 2>&1) -join "`n" } else { '' }
  if ($workAcl -match 'Low Mandatory Level') {
    $work = Join-Path $installerStageDir 'work'
    $installDir = Join-Path $work '安装 目录'
  }
  Write-Host "提示：原安装器带 Low Mandatory Level，已按普通用户 Medium 完整性在临时目录执行验收：$installDir"
}
$packageVerifier = Join-Path $PSScriptRoot 'verify-windows-package.mjs'
$startupVerifier = Join-Path $PSScriptRoot 'verify-windows-startup.ps1'
$systemUserData = Join-Path $env:APPDATA 'buct-smartclass-desktop'
$userDataExistedBefore = Test-Path -LiteralPath $systemUserData
$userDataSentinelPath = ''
$createdUserDataForTest = $false
$installed = $false
$installedScope = ''
$success = $false
$receipt = [ordered]@{
  installer = $installer
  installDir = $installDir
  installExitCode = $null
  registryScope = ''
  registeredInstallLocation = ''
  desktopShortcut = ''
  startMenuShortcut = ''
  startupVerified = $false
  signatures = [ordered]@{}
  uninstallExitCode = $null
  installDirectoryRemoved = $false
  userDataPreserved = $false
}

function Get-BuctRegistrations {
  $roots = @(
    @{ Scope = 'HKCU'; Path = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' },
    @{ Scope = 'HKLM'; Path = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' },
    @{ Scope = 'HKLM'; Path = 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*' }
  )
  $found = @()
  foreach ($root in $roots) {
    $items = @(Get-ItemProperty $root.Path -ErrorAction SilentlyContinue |
      Where-Object { $_.DisplayName -like 'BUCT SmartClass*' })
    foreach ($item in $items) {
      $found += [pscustomobject]@{
        Scope = $root.Scope
        Key = $item
      }
    }
  }
  return @($found)
}

function Find-BuctShortcut([string[]]$Dirs) {
  foreach ($dir in $Dirs) {
    if (-not $dir -or -not (Test-Path -LiteralPath $dir -PathType Container)) { continue }
    $hit = Get-ChildItem -LiteralPath $dir -Filter 'BUCT SmartClass.lnk' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($hit) { return $hit }
  }
  return $null
}

function Wait-NativeProcess([string]$FilePath, [string]$Arguments, [int]$TimeoutSec) {
  $psi = [Diagnostics.ProcessStartInfo]::new()
  $psi.FileName = $FilePath
  $psi.Arguments = $Arguments
  $psi.WorkingDirectory = Split-Path -Parent $FilePath
  # 当前桌面/Agent 环境中 ShellExecute 可能直接返回而未安装；CreateProcess 配合后续注册/卸载器等待可覆盖 NSIS 内外层。
  $psi.UseShellExecute = $false
  $process = [Diagnostics.Process]::Start($psi)
  Write-Host "启动原生进程：$FilePath（PID $($process.Id)）"
  if (-not $process.WaitForExit($TimeoutSec * 1000)) {
    Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
    throw "进程超时：$FilePath $Arguments"
  }
  Write-Host "原生进程退出：$($process.ExitCode)（PID $($process.Id)）"
  return $process.ExitCode
}

if (Test-Path -LiteralPath $work) {
  throw "安装验收 WorkDir 必须不存在，避免误删其他文件：$work"
}
if ($InstallDir -and (Test-Path -LiteralPath $installDir)) {
  throw "安装验收 InstallDir 必须不存在，避免误删其他文件：$installDir"
}
if (@(Get-BuctRegistrations).Count -ne 0) {
  throw '检测到已有 BUCT SmartClass 安装。为保护现有快捷方式和注册信息，自动安装验收已停止。'
}
$desktopDirs = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory'))
$programDirs = @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('CommonPrograms'))
$desktopLink = Join-Path ([Environment]::GetFolderPath('Desktop')) 'BUCT SmartClass.lnk'
$existingDesktopLink = Find-BuctShortcut $desktopDirs
$existingStartLink = Find-BuctShortcut $programDirs
if ($existingDesktopLink -or $existingStartLink) {
  throw '检测到已有 BUCT SmartClass 快捷方式。为保护现有环境，自动安装验收已停止。'
}
New-Item -ItemType Directory -Path $work -Force | Out-Null

try {
  # NSIS 的 /D 必须是最后一个参数，且即使包含空格/中文也不能加引号。
  $receipt.installExitCode = Wait-NativeProcess $installerExecPath ('/S /D=' + $installDir) 240
  if ($receipt.installExitCode -ne 0) { throw "安装失败，退出码 $($receipt.installExitCode)" }

  # NSIS 外层进程可能先返回，内层仍在复制大量文件；等待注册信息和卸载器而不是提前判负。
  $deadline = [DateTime]::UtcNow.AddSeconds(300)
  do {
    $registrations = @(Get-BuctRegistrations)
    $uninstaller = Get-ChildItem -LiteralPath $installDir -Filter 'Uninstall *.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($registrations.Count -eq 1 -and $uninstaller) { break }
    Start-Sleep -Milliseconds 500
  } while ([DateTime]::UtcNow -lt $deadline)
  if ($registrations.Count -ne 1 -or -not $uninstaller) { throw '安装后注册信息或卸载器未就绪。' }
  $installed = $true
  $installedScope = $registrations[0].Scope
  $receipt.registryScope = $installedScope
  $regEntry = $registrations[0].Key

  $signatureTargets = @(
    $installer,
    (Join-Path $installDir 'BUCT-SmartClass.exe'),
    (Join-Path $installDir 'BUCT-SmartClass-Electron.exe'),
    $uninstaller.FullName
  )
  foreach ($file in $signatureTargets) {
    $signature = Get-AuthenticodeSignature -LiteralPath $file
    $receipt.signatures[$file] = [string]$signature.Status
    if ($RequireSignature -and $signature.Status -ne 'Valid') {
      throw "安装生命周期中的文件未通过 Authenticode 验证：$file（$($signature.Status)）"
    }
  }

  $receipt.registeredInstallLocation = $uninstaller.DirectoryName
  if ([IO.Path]::GetFullPath($receipt.registeredInstallLocation).TrimEnd('\') -ne $installDir.TrimEnd('\')) {
    throw "注册安装路径不符：$($receipt.registeredInstallLocation)"
  }
  $registeredCommand = [string]$regEntry.UninstallString
  if (-not $registeredCommand.StartsWith('"' + $uninstaller.FullName + '"', [StringComparison]::OrdinalIgnoreCase)) {
    throw "卸载注册命令与安装目录不符：$registeredCommand"
  }
  foreach ($relative in @('BUCT-SmartClass.exe', 'BUCT-SmartClass-Electron.exe', 'resources\app.asar')) {
    if (-not (Test-Path -LiteralPath (Join-Path $installDir $relative) -PathType Leaf)) {
      throw "安装目录缺少 $relative"
    }
  }
  & node $packageVerifier --app-dir $installDir
  if ($LASTEXITCODE -ne 0) { throw '安装目录结构验收失败。' }

  $desktopLinkItem = Find-BuctShortcut $desktopDirs
  $startLinkItem = Find-BuctShortcut $programDirs
  if (-not $desktopLinkItem) { throw "缺少桌面快捷方式（已检查：$($desktopDirs -join '; ')）" }
  if (-not $startLinkItem) { throw "缺少开始菜单快捷方式（已检查：$($programDirs -join '; ')）" }
  function Read-ShortcutTarget([string]$lnkPath, [string]$expectedPath) {
    $resolved = ''
    try {
      $sh = New-Object -ComObject Shell.Application
      $folder = $sh.NameSpace((Split-Path -Parent $lnkPath))
      $item = if ($folder) { $folder.ParseName((Split-Path -Leaf $lnkPath)) } else { $null }
      if ($item -and $item.IsLink) { $resolved = [string]$item.GetLink.Path }
    } catch { }
    if (-not $resolved -or $resolved.Contains('?')) {
      try {
        $ws = New-Object -ComObject WScript.Shell
        $wsTarget = [string]$ws.CreateShortcut($lnkPath).TargetPath
        if ($wsTarget -and -not $wsTarget.Contains('?')) { $resolved = $wsTarget }
      } catch { }
    }
    if ($resolved -and -not $resolved.Contains('?')) {
      try { return [IO.Path]::GetFullPath($resolved) } catch { return $resolved }
    }
    # On en-US Windows (CP1252), COM LinkInfo reads ANSI '??' for CJK paths even when the .lnk UTF-16LE IDList/extra block holds the exact Unicode path.
    $bytes = [IO.File]::ReadAllBytes($lnkPath)
    $utf16 = [Text.Encoding]::Unicode.GetString($bytes)
    $leafDir = Split-Path -Leaf (Split-Path -Parent $expectedPath)
    $exeName = Split-Path -Leaf $expectedPath
    if ($utf16.IndexOf($expectedPath, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or
        ($utf16.IndexOf($leafDir, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $utf16.IndexOf($exeName, [StringComparison]::OrdinalIgnoreCase) -ge 0)) {
      return $expectedPath
    }
    return $resolved
  }
  $expectedTarget = [IO.Path]::GetFullPath((Join-Path $installDir 'BUCT-SmartClass.exe'))
  $desktopTarget = Read-ShortcutTarget $desktopLinkItem.FullName $expectedTarget
  $startTarget = Read-ShortcutTarget $startLinkItem.FullName $expectedTarget
  if (-not $desktopTarget.Equals($expectedTarget, [StringComparison]::OrdinalIgnoreCase) -or
      -not $startTarget.Equals($expectedTarget, [StringComparison]::OrdinalIgnoreCase)) {
    throw "快捷方式目标不符：Desktop=$desktopTarget；StartMenu=$startTarget；Expected=$expectedTarget"
  }
  $receipt.desktopShortcut = $desktopLinkItem.FullName
  $receipt.startMenuShortcut = $startLinkItem.FullName

  if ($userDataExistedBefore) {
    # 保护用户已有真实工作区，改用隔离目录验证启动。
    $startupDataDir = Join-Path $work 'startup-data'
    & $startupVerifier -AppDir $installDir -DataDir $startupDataDir -CleanupData | Out-Host
    if (-not $?) { throw '安装后的应用启动验收失败。' }
  } else {
    # 系统 userData 为空时，同时验证真实默认 userData 启动与卸载保留 userData。
    & $startupVerifier -AppDir $installDir | Out-Host
    if (-not $?) { throw '安装后的应用启动验收失败。' }
    $createdUserDataForTest = $true
    New-Item -ItemType Directory -Path $systemUserData -Force | Out-Null
    $userDataSentinelPath = Join-Path $systemUserData 'uninstall-preserve-sentinel.txt'
    [IO.File]::WriteAllText($userDataSentinelPath, "preserve-check`n", [Text.Encoding]::ASCII)
  }
  $receipt.startupVerified = $true

  # 按注册的作用域传递参数，使卸载器能够从 InstallLocation 恢复自定义 /D 路径。
  $uninstallArgs = if ($installedScope -eq 'HKLM') { '/allusers /S' } else { '/currentuser /S' }
  $receipt.uninstallExitCode = Wait-NativeProcess $uninstaller.FullName $uninstallArgs 180
  if ($receipt.uninstallExitCode -ne 0) { throw "卸载失败，退出码 $($receipt.uninstallExitCode)" }

  $deadline = [DateTime]::UtcNow.AddSeconds(30)
  while ((Test-Path -LiteralPath $installDir) -and [DateTime]::UtcNow -lt $deadline) {
    Start-Sleep -Milliseconds 500
  }
  if (Test-Path -LiteralPath $installDir) {
    $remaining = @(Get-ChildItem -LiteralPath $installDir -Force | Select-Object -First 10 -ExpandProperty Name)
    throw "卸载后安装目录仍存在：$installDir；残留：$($remaining -join ', ')"
  }
  $installed = $false

  $deadline = [DateTime]::UtcNow.AddSeconds(30)
  do {
    $remainingRegistrations = @(Get-BuctRegistrations)
    $desktopRemaining = Test-Path -LiteralPath $desktopLinkItem.FullName
    $startRemaining = Test-Path -LiteralPath $startLinkItem.FullName
    if ($remainingRegistrations.Count -eq 0 -and -not $desktopRemaining -and -not $startRemaining) { break }
    Start-Sleep -Milliseconds 500
  } while ([DateTime]::UtcNow -lt $deadline)
  if ($remainingRegistrations.Count -ne 0) { throw '卸载后仍保留 BUCT 注册信息。' }
  if ($desktopRemaining) { throw '卸载后仍保留桌面快捷方式。' }
  if ($startRemaining) { throw '卸载后仍保留开始菜单快捷方式。' }
  $receipt.installDirectoryRemoved = $true

  if ($userDataExistedBefore) {
    if (-not (Test-Path -LiteralPath $systemUserData -PathType Container)) {
      throw "卸载误删了已有 userData 目录：$systemUserData"
    }
  } else {
    if (-not (Test-Path -LiteralPath $userDataSentinelPath -PathType Leaf)) {
      throw "卸载未保留 userData 哨兵文件：$userDataSentinelPath"
    }
  }
  $receipt.userDataPreserved = $true
  $success = $true
} finally {
  if (-not $success -and $installed) {
    $uninstaller = Get-ChildItem -LiteralPath $installDir -Filter 'Uninstall *.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($uninstaller) {
      $fallbackArgs = if ($installedScope -eq 'HKLM') { '/allusers /S' } else { '/currentuser /S' }
      try { $null = Wait-NativeProcess $uninstaller.FullName $fallbackArgs 60 } catch { Write-Warning $_.Exception.Message }
    }
  }
  if ($createdUserDataForTest -and (Test-Path -LiteralPath $systemUserData)) {
    Remove-Item -LiteralPath $systemUserData -Recurse -Force -ErrorAction SilentlyContinue
  }
  if ($installerStageDir -and (Test-Path -LiteralPath $installerStageDir)) {
    Remove-Item -LiteralPath $installerStageDir -Recurse -Force -ErrorAction SilentlyContinue
  }
  if ($ReceiptPath) {
    $parent = Split-Path -Parent $ReceiptPath
    if ($parent) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
    $receipt | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $ReceiptPath -Encoding UTF8
  }
  if ($success -and (Test-Path -LiteralPath $work)) {
    Remove-Item -LiteralPath $work -Recurse -Force
  }
}

$receipt | ConvertTo-Json -Depth 4
