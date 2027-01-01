[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$ExePath,
  [Parameter(Mandatory = $true)][string]$DataDir,
  [Parameter(Mandatory = $true)][string]$VideoPath,
  [Parameter(Mandatory = $true)][string]$OutputDir,
  [int]$TimeoutSec = 120,
  [string]$ExpectedVersion = '',
  [switch]$RequireAsr,
  [switch]$CleanupData,
  [string]$ReceiptPath = ''
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$OutputEncoding = [Console]::OutputEncoding
$exe = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $ExePath).Path)
$video = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $VideoPath).Path)
if ([IO.Path]::GetExtension($exe) -ine '.exe') { throw '请输入最终 portable EXE，而不是解包目录。' }
if ((Get-Item -LiteralPath $exe).Length -lt 50MB) { throw 'portable EXE 体积异常。' }
if ([IO.Path]::GetExtension($video) -ine '.mp4') { throw '播放器验收需要 MP4 合成视频。' }
$data = [IO.Path]::GetFullPath($DataDir)
$output = [IO.Path]::GetFullPath($OutputDir)
$resolvedTemp = (& node -e "const fs=require('node:fs');console.log(fs.realpathSync.native(process.env.TEMP||process.argv[1]))" $env:TEMP 2>$null | Select-Object -First 1)
$tempRoot = [IO.Path]::GetFullPath($(if ($resolvedTemp) { $resolvedTemp.Trim() } else { $env:TEMP })).TrimEnd('\') + '\'
if ($data.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase)) {
  throw '数据目录必须与 TEMP 解包目录分离。'
}
$createdDataDir = $false
if (Test-Path -LiteralPath $data) {
  if (@(Get-ChildItem -LiteralPath $data -Force).Count -ne 0) {
    throw "隔离数据目录在首次启动前必须为空：$data"
  }
} else {
  New-Item -ItemType Directory -Path $data -Force | Out-Null
  $createdDataDir = $true
}
New-Item -ItemType Directory -Path $output -Force | Out-Null
if ($RequireAsr) {
  foreach ($name in @('BUCT_ASR_TEST_AUDIO', 'BUCT_SENSEVOICE_MODEL_DIR', 'BUCT_SILERO_VAD_PATH', 'BUCT_TINYASR_MODEL_DIR', 'BUCT_TINYASR_VAD_PATH')) {
    $target = [Environment]::GetEnvironmentVariable($name)
    if (-not $target -or -not [IO.Path]::IsPathRooted($target) -or -not (Test-Path -LiteralPath $target)) {
      throw "真实 ASR 验收需要有效的绝对路径环境变量 $name。"
    }
  }
}

$fixtureDir = Join-Path $data 'data'
New-Item -ItemType Directory -Path $fixtureDir -Force | Out-Null
$now = [DateTime]::UtcNow.ToString('o')
$task = [ordered]@{
  id = 'portable-smoke-task'
  newId = 'portable-smoke'
  title = 'Portable synthetic lesson'
  teacher = 'Synthetic teacher'
  course = @{ NewID = 'portable-smoke'; Title = 'Portable synthetic lesson'; CourseName = 'Portable smoke'; Duration = 12 }
  mode = 'auto'
  trackLabel = '主画面'
  outDir = [IO.Path]::GetDirectoryName($video)
  createdAt = $now
  updatedAt = $now
  state = 'completed'
  progress = @{ overall = 1; currentFile = 1; totalFiles = 1; downloaded = (Get-Item -LiteralPath $video).Length; total = (Get-Item -LiteralPath $video).Length; speed = 0; eta = 0; currentName = [IO.Path]::GetFileName($video) }
  files = @($video)
  primary = $video
  workDir = $null
  size = (Get-Item -LiteralPath $video).Length
  duration = 12
  error = $null
  errorCode = $null
  warning = $null
}
[IO.File]::WriteAllText((Join-Path $fixtureDir 'downloads.json'), (ConvertTo-Json -InputObject @($task) -Depth 6), [Text.UTF8Encoding]::new($false))

$script:runtimeRoot = ''
$script:activeDebugPort = 0
$script:running = @()
$script:unpackRoots = @()
$success = $false
$receipt = [ordered]@{
  kind = 'windows-portable-exe'
  exePath = $exe
  dataDir = $data
  runtimeRoot = ''
  unpackDirName = ''
  unpackDirNames = @()
  runtimeAndDataSeparated = $false
  firstWindow = $false
  secondInstanceBeforeFirstWindow = $false
  secondInstanceExitCode = $null
  stableSecondInstanceExitCode = $null
  stableSecondInstanceFocus = $false
  singleMainWindow = $false
  firstGracefulExit = $false
  firstTempCleanup = $false
  secondGracefulExit = $false
  secondTempCleanup = $false
  sqliteRetained = $false
  asrRequested = [bool]$RequireAsr
  rendererReport = $null
  persistenceReport = $null
  stderr = ''
}

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class PortableWindowCheck {
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int command);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
'@

function Start-Portable([int]$DebugPort = 0) {
  $psi = [Diagnostics.ProcessStartInfo]::new()
  $psi.FileName = $exe
  $psi.Arguments = '--data-dir "' + $data + '"'
  if ($env:GITHUB_ACTIONS -eq 'true') { $psi.Arguments += ' --disable-gpu' }
  if ($DebugPort -gt 0) { $psi.Arguments += ' --classic-ui --remote-debugging-port=' + $DebugPort }
  $psi.WorkingDirectory = [IO.Path]::GetDirectoryName($exe)
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.EnvironmentVariables['ELECTRON_RUN_AS_NODE'] = '1'
  $psi.EnvironmentVariables.Remove('ELECTRON_DISABLE_SANDBOX')
  $psi.EnvironmentVariables.Remove('BUCT_APP_DATA_DIR')
  $process = [Diagnostics.Process]::Start($psi)
  $item = [pscustomobject]@{
    Process = $process
    Stdout = $process.StandardOutput.ReadToEndAsync()
    Stderr = $process.StandardError.ReadToEndAsync()
  }
  $script:running += $item
  return $item
}

function Normalize-LongPath([string]$p) {
  if (-not $p) { return '' }
  try { return [IO.Path]::GetFullPath($p.Replace('"', '')) } catch { return $p.Replace('"', '') }
}

function Get-CoreProcesses {
  $debugFlag = if ($script:activeDebugPort -gt 0) { "--remote-debugging-port=$($script:activeDebugPort)" } else { '' }
  $all = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | ForEach-Object {
    $executable = Normalize-LongPath ([string]$_.ExecutablePath)
    $cmdLine = [string]$_.CommandLine
    if ($_.Name -eq 'BUCT-SmartClass-Electron.exe' -and $executable -and (
      ($script:runtimeRoot -and $executable.StartsWith($script:runtimeRoot, [StringComparison]::OrdinalIgnoreCase)) -or
      (-not $script:runtimeRoot -and $cmdLine -and $cmdLine.IndexOf($data, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
        (-not $debugFlag -or $cmdLine.IndexOf($debugFlag, [StringComparison]::OrdinalIgnoreCase) -ge 0))
    )) { $_ }
  })
  if (-not $script:runtimeRoot -and $all.Count) {
    $primary = $all | Where-Object { -not $debugFlag -or ([string]$_.CommandLine).IndexOf($debugFlag, [StringComparison]::OrdinalIgnoreCase) -ge 0 } | Select-Object -First 1
    if ($primary) {
      $script:runtimeRoot = (Normalize-LongPath (Split-Path -Parent (Normalize-LongPath ([string]$primary.ExecutablePath)))).TrimEnd('\')
    }
  }
  return @($all | Where-Object {
    -not $script:runtimeRoot -or (Normalize-LongPath ([string]$_.ExecutablePath)).StartsWith($script:runtimeRoot, [StringComparison]::OrdinalIgnoreCase)
  })
}

function Get-MainWindows {
  return @(Get-CoreProcesses | ForEach-Object {
    $process = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue
    if ($process -and $process.MainWindowHandle -ne 0 -and $process.MainWindowTitle -and
        $process.MainWindowTitle -ne 'Error' -and $process.MainWindowTitle -ne 'BUCT SmartClass 启动失败') {
      $process
    }
  })
}

function Wait-MainWindow([Diagnostics.Process]$outer, [int]$seconds) {
  $deadline = [DateTime]::UtcNow.AddSeconds($seconds)
  while ([DateTime]::UtcNow -lt $deadline) {
    foreach ($core in @(Get-CoreProcesses)) {
      $process = Get-Process -Id $core.ProcessId -ErrorAction SilentlyContinue
      if ($process -and $process.MainWindowHandle -ne 0 -and ($process.MainWindowTitle -eq 'Error' -or $process.MainWindowTitle -eq 'BUCT SmartClass 启动失败')) {
        Add-Type -AssemblyName UIAutomationClient
        $dialog = [System.Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
        $elements = $dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
        $details = @($elements | ForEach-Object { $_.Current.Name } | Where-Object { $_ })
        throw "Electron 错误窗口（$($process.MainWindowTitle)）：$($details -join ' | ')"
      }
    }
    $windows = @(Get-MainWindows)
    if ($windows.Count) { return $windows }
    $outer.Refresh()
    if ($outer.HasExited) {
      throw "portable 在显示主窗口前提前退出，退出码 0x$('{0:X8}' -f $outer.ExitCode)。"
    }
    Start-Sleep -Milliseconds 200
  }
  $diag = @(Get-CoreProcesses | ForEach-Object {
    $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue
    "pid=$($_.ProcessId) hwnd=$($p.MainWindowHandle) title='$($p.MainWindowTitle)'"
  })
  $anyBuct = @(Get-CimInstance Win32_Process -Filter "Name LIKE 'BUCT-SmartClass%'" -ErrorAction SilentlyContinue | ForEach-Object {
    "name=$($_.Name) pid=$($_.ProcessId) exe=$($_.ExecutablePath) cmd=$($_.CommandLine)"
  })
  throw "portable 在 ${seconds} 秒内没有显示主窗口（coreCount=$($diag.Count): $($diag -join '; '); runtimeRoot='$($script:runtimeRoot)'; outerExited=$($outer.HasExited); allBuct=$($anyBuct.Count): $($anyBuct -join ' | ')）。"
}

function Wait-SecondExit($item) {
  if (-not $item.Process.WaitForExit(45000)) { throw '第二实例未在 45 秒内完成单实例交接。' }
  if ($item.Process.ExitCode -ne 0) { throw "第二实例退出码异常：0x$('{0:X8}' -f $item.Process.ExitCode)。" }
  return $item.Process.ExitCode
}

function Stop-TestProcesses {
  foreach ($process in @(Get-CoreProcesses)) {
    Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
  }
  foreach ($item in @($script:running)) {
    if ($item -and -not $item.Process.HasExited) {
      Stop-Process -Id $item.Process.Id -Force -ErrorAction SilentlyContinue
    }
  }
}

function Wait-TempCleanup([string]$root) {
  if (-not $root) { throw '未能从实际运行进程确定 TEMP 解包目录。' }
  $deadline = [DateTime]::UtcNow.AddSeconds(20)
  while ((Test-Path -LiteralPath $root) -and [DateTime]::UtcNow -lt $deadline) {
    Start-Sleep -Milliseconds 250
  }
  if (Test-Path -LiteralPath $root) { throw "正常退出后 TEMP 解包目录仍存在：$root" }
  if (@(Get-CoreProcesses).Count) { throw '正常退出后仍有应用或 ASR 子进程。' }
  return $true
}

function Close-Portable([Diagnostics.Process]$window, $outer) {
  $null = $window.CloseMainWindow()
  & node (Join-Path $PSScriptRoot 'verify-windows-renderer.mjs') --port $script:activeDebugPort --quit
  if ($LASTEXITCODE -ne 0) { throw '无法请求便携版正常退出。' }
  $deadline = [DateTime]::UtcNow.AddSeconds(30)
  while (@(Get-CoreProcesses).Count -and [DateTime]::UtcNow -lt $deadline) {
    Start-Sleep -Milliseconds 250
  }
  if (@(Get-CoreProcesses).Count) { throw '请求退出后核心或 ASR 子进程未退出。' }
  $outer.Refresh()
  if (-not $outer.HasExited -and -not $outer.WaitForExit(10000)) { throw '请求退出后 portable 外壳未退出。' }
  if ($outer.ExitCode -ne 0) { throw "正常关闭后 portable 退出码异常：0x$('{0:X8}' -f $outer.ExitCode)。" }
  return $true
}

$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
$listener.Start()
$debugPort = ([Net.IPEndPoint]$listener.LocalEndpoint).Port
$listener.Stop()

try {
  $script:activeDebugPort = $debugPort
  $first = Start-Portable -DebugPort $debugPort
  $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSec)
  $second = $null
  $windows = @()
  while ([DateTime]::UtcNow -lt $deadline) {
    if (Test-Path -LiteralPath (Join-Path $data 'lockfile') -PathType Leaf) {
      $receipt.secondInstanceBeforeFirstWindow = (@(Get-MainWindows).Count -eq 0)
      $second = Start-Portable
      break
    }
    $windows = @(Get-MainWindows)
    if ($windows.Count) { throw '首窗口出现前未观察到 lockfile，未覆盖初始化竞态。' }
    $first.Process.Refresh()
    if ($first.Process.HasExited -and $first.Process.ExitCode -ne 0) {
      throw "首次启动退出码 0x$('{0:X8}' -f $first.Process.ExitCode)。"
    }
    Start-Sleep -Milliseconds 100
  }
  if (-not $second) { throw "首次启动 ${TimeoutSec} 秒内未创建单实例锁。" }
  if (-not $receipt.secondInstanceBeforeFirstWindow) { throw '第二次启动晚于首窗口。' }
  $receipt.secondInstanceExitCode = Wait-SecondExit $second
  $windows = Wait-MainWindow $first.Process $TimeoutSec
  $receipt.firstWindow = $true
  if (-not $script:runtimeRoot.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase)) {
    throw "实际应用不在 TEMP 解包目录运行：$script:runtimeRoot"
  }
  if ($data.StartsWith($script:runtimeRoot, [StringComparison]::OrdinalIgnoreCase)) {
    throw '测试数据目录落入了 TEMP 解包目录。'
  }
  $receipt.runtimeRoot = $script:runtimeRoot
  $relativeUnpack = if ($script:runtimeRoot.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase)) {
    $script:runtimeRoot.Substring($tempRoot.Length).Replace('\', '/')
  } else {
    [IO.Path]::GetFileName($script:runtimeRoot)
  }
  $receipt.unpackDirName = $relativeUnpack
  $receipt.unpackDirNames += $relativeUnpack
  $receipt.runtimeAndDataSeparated = $true
  $script:unpackRoots += $script:runtimeRoot
  & node (Join-Path $PSScriptRoot 'verify-windows-package.mjs') --app-dir $script:runtimeRoot
  if ($LASTEXITCODE -ne 0) { throw 'TEMP 中实际运行文件的布局验收失败。' }

  $window = $windows[0]
  [PortableWindowCheck]::ShowWindowAsync($window.MainWindowHandle, 6) | Out-Null
  Start-Sleep -Milliseconds 500
  $stableSecond = Start-Portable
  $receipt.stableSecondInstanceExitCode = Wait-SecondExit $stableSecond
  $focusDeadline = [DateTime]::UtcNow.AddSeconds(15)
  $window.Refresh()
  while ([PortableWindowCheck]::IsIconic($window.MainWindowHandle) -and
      [DateTime]::UtcNow -lt $focusDeadline) {
    Start-Sleep -Milliseconds 200
    $window.Refresh()
  }
  $first.Process.Refresh()
  if ($first.Process.HasExited) {
    throw '稳定运行期的第二次双击后主进程意外退出。'
  }
  $isRestored = -not [PortableWindowCheck]::IsIconic($window.MainWindowHandle)
  if (-not $isRestored) {
    throw '稳定运行期的第二次双击未恢复已有主窗口。'
  }
  $receipt.stableSecondInstanceFocus = $true
  if (@(Get-MainWindows).Count -ne 1) { throw '两次重复启动后主窗口数量不是 1。' }
  $receipt.singleMainWindow = $true

  $rendererArgs = @((Join-Path $PSScriptRoot 'verify-windows-portable.mjs'), '--port', $debugPort, '--phase', 'first', '--new-id', 'portable-smoke', '--data-dir', $data, '--output', $output, '--asr', $(if ($RequireAsr) { '1' } else { '0' }))
  if ($ExpectedVersion) { $rendererArgs += @('--version', $ExpectedVersion) }
  $rendererJson = & node @rendererArgs
  if ($LASTEXITCODE -ne 0) { throw "portable 播放、截图、SQLite 或 ASR 验收失败：$($rendererJson -join "`n")" }
  $receipt.rendererReport = ($rendererJson -join "`n") | ConvertFrom-Json
  $receipt.firstGracefulExit = Close-Portable $window $first.Process
  $receipt.firstTempCleanup = Wait-TempCleanup $script:runtimeRoot

  $script:runtimeRoot = ''
  $restarted = Start-Portable -DebugPort $debugPort
  $windows = Wait-MainWindow $restarted.Process $TimeoutSec
  $persistenceArgs = @((Join-Path $PSScriptRoot 'verify-windows-portable.mjs'), '--port', $debugPort, '--phase', 'second', '--new-id', 'portable-smoke', '--data-dir', $data, '--output', $output)
  if ($ExpectedVersion) { $persistenceArgs += @('--version', $ExpectedVersion) }
  $persistenceJson = & node @persistenceArgs
  if ($LASTEXITCODE -ne 0) { throw '重启后的 SQLite 与续播验收失败。' }
  $receipt.persistenceReport = ($persistenceJson -join "`n") | ConvertFrom-Json
  $script:unpackRoots += $script:runtimeRoot
  if ($script:runtimeRoot) {
    $secondRelativeUnpack = if ($script:runtimeRoot.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase)) {
      $script:runtimeRoot.Substring($tempRoot.Length).Replace('\', '/')
    } else {
      [IO.Path]::GetFileName($script:runtimeRoot)
    }
    $receipt.unpackDirNames += $secondRelativeUnpack
  }
  $receipt.secondGracefulExit = Close-Portable $windows[0] $restarted.Process
  $receipt.secondTempCleanup = Wait-TempCleanup $script:runtimeRoot
  $database = Join-Path $data 'data\content.db'
  if (-not (Test-Path -LiteralPath $database -PathType Leaf) -or (Get-Item -LiteralPath $database).Length -le 0) {
    throw '退出并清理 TEMP 后 SQLite 数据库未保留。'
  }
  $receipt.sqliteRetained = $true
  $success = $true
} finally {
  if (-not $success) { Stop-TestProcesses }
  $errors = @()
  foreach ($item in @($script:running)) {
    if ($item -and $item.Stderr.Wait(500)) {
      $text = $item.Stderr.Result.Trim()
      if ($text) { $errors += $text }
    }
  }
  $receipt.stderr = $errors -join "`n"
  $receipt.success = $success
  if ($ReceiptPath) {
    $parent = Split-Path -Parent $ReceiptPath
    if ($parent) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
    $receipt | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $ReceiptPath -Encoding UTF8
  }
  if ($CleanupData -and -not $createdDataDir) {
    throw '拒绝清理不是本测试创建的数据目录。'
  }
  if ($CleanupData -and $createdDataDir -and (Test-Path -LiteralPath $data)) {
    Remove-Item -LiteralPath $data -Recurse -Force -ErrorAction SilentlyContinue
  }
}

$receipt | ConvertTo-Json -Depth 8
if (-not $success) { throw 'portable EXE 验收失败。' }
