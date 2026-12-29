[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$InstallerPath,
  [Parameter(Mandatory = $true)][string]$WorkDir,
  [string]$ReceiptPath = '',
  [switch]$RequireSignature
)

$ErrorActionPreference = 'Stop'
$installer = (Resolve-Path -LiteralPath $InstallerPath).Path
$work = [IO.Path]::GetFullPath($WorkDir)
$installDir = Join-Path $work 'install path with spaces'
$startupVerifier = Join-Path $PSScriptRoot 'verify-windows-startup.ps1'
$installed = $false
$success = $false
$receipt = [ordered]@{
  installer = $installer
  installDir = $installDir
  installExitCode = $null
  registeredInstallLocation = ''
  desktopShortcut = ''
  startMenuShortcut = ''
  startupVerified = $false
  signatures = [ordered]@{}
  uninstallExitCode = $null
  installDirectoryRemoved = $false
}

function Get-BuctRegistration {
  return @(Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -like 'BUCT SmartClass*' })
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
if (@(Get-BuctRegistration).Count -ne 0) {
  throw '检测到已有 BUCT SmartClass 安装。为保护现有快捷方式和注册信息，自动安装验收已停止。'
}
$desktopLink = Join-Path ([Environment]::GetFolderPath('Desktop')) 'BUCT SmartClass.lnk'
$existingStartLink = Get-ChildItem -LiteralPath ([Environment]::GetFolderPath('Programs')) -Filter 'BUCT SmartClass.lnk' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
if ((Test-Path -LiteralPath $desktopLink) -or $existingStartLink) {
  throw '检测到已有 BUCT SmartClass 快捷方式。为保护现有环境，自动安装验收已停止。'
}
New-Item -ItemType Directory -Path $work -Force | Out-Null

try {
  # NSIS 的 /D 必须是最后一个参数，且即使包含空格/中文也不能加引号。
  $receipt.installExitCode = Wait-NativeProcess $installer ('/S /D=' + $installDir) 240
  if ($receipt.installExitCode -ne 0) { throw "安装失败，退出码 $($receipt.installExitCode)" }

  # NSIS 外层进程可能先返回，内层仍在复制大量文件；等待注册信息和卸载器而不是提前判负。
  $deadline = [DateTime]::UtcNow.AddSeconds(300)
  do {
    $registration = @(Get-BuctRegistration)
    $uninstaller = Get-ChildItem -LiteralPath $installDir -Filter 'Uninstall *.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($registration.Count -eq 1 -and $uninstaller) { break }
    Start-Sleep -Milliseconds 500
  } while ([DateTime]::UtcNow -lt $deadline)
  if ($registration.Count -ne 1 -or -not $uninstaller) { throw '安装后注册信息或卸载器未就绪。' }
  $installed = $true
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
  $registeredCommand = [string]$registration[0].UninstallString
  if (-not $registeredCommand.StartsWith('"' + $uninstaller.FullName + '"')) {
    throw "卸载注册命令与安装目录不符：$registeredCommand"
  }
  foreach ($relative in @('BUCT-SmartClass.exe', 'BUCT-SmartClass-Electron.exe', 'resources\app.asar')) {
    if (-not (Test-Path -LiteralPath (Join-Path $installDir $relative) -PathType Leaf)) {
      throw "安装目录缺少 $relative"
    }
  }

  $startLink = Get-ChildItem -LiteralPath ([Environment]::GetFolderPath('Programs')) -Filter 'BUCT SmartClass.lnk' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not (Test-Path -LiteralPath $desktopLink -PathType Leaf)) { throw "缺少桌面快捷方式：$desktopLink" }
  if (-not $startLink) { throw '缺少开始菜单快捷方式。' }
  $ws = New-Object -ComObject WScript.Shell
  $desktopTarget = $ws.CreateShortcut($desktopLink).TargetPath
  $startTarget = $ws.CreateShortcut($startLink.FullName).TargetPath
  $expectedTarget = Join-Path $installDir 'BUCT-SmartClass.exe'
  if ($desktopTarget -ne $expectedTarget -or $startTarget -ne $expectedTarget) {
    throw "快捷方式目标不符：Desktop=$desktopTarget；StartMenu=$startTarget"
  }
  $receipt.desktopShortcut = $desktopLink
  $receipt.startMenuShortcut = $startLink.FullName

  & $startupVerifier -AppDir $installDir -CleanupData | Out-Host
  if (-not $?) { throw '安装后的应用启动验收失败。' }
  $receipt.startupVerified = $true

  # 必须使用注册的当前用户模式，卸载器才能从 InstallLocation 恢复自定义 /D 路径。
  $receipt.uninstallExitCode = Wait-NativeProcess $uninstaller.FullName '/currentuser /S' 180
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
    $remainingRegistration = @(Get-BuctRegistration)
    $desktopRemaining = Test-Path -LiteralPath $desktopLink
    $startRemaining = $startLink -and (Test-Path -LiteralPath $startLink.FullName)
    if ($remainingRegistration.Count -eq 0 -and -not $desktopRemaining -and -not $startRemaining) { break }
    Start-Sleep -Milliseconds 500
  } while ([DateTime]::UtcNow -lt $deadline)
  if ($remainingRegistration.Count -ne 0) { throw '卸载后仍保留 BUCT 注册信息。' }
  if ($desktopRemaining) { throw '卸载后仍保留桌面快捷方式。' }
  if ($startRemaining) { throw '卸载后仍保留开始菜单快捷方式。' }
  $receipt.installDirectoryRemoved = $true
  $success = $true
} finally {
  if (-not $success -and $installed) {
    $uninstaller = Get-ChildItem -LiteralPath $installDir -Filter 'Uninstall *.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($uninstaller) {
      try { $null = Wait-NativeProcess $uninstaller.FullName '/currentuser /S' 60 } catch { Write-Warning $_.Exception.Message }
    }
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
