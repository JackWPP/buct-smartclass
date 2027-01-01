[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$AppDir,
  [string]$DataDir = '',
  [int]$TimeoutSec = 60,
  [switch]$CleanupData,
  [string]$ReceiptPath = ''
)

$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $AppDir).Path)
$launcherPath = Join-Path $root 'BUCT-SmartClass.exe'
$corePath = Join-Path $root 'BUCT-SmartClass-Electron.exe'
foreach ($required in @($launcherPath, $corePath, (Join-Path $root 'resources\app.asar'))) {
  if (-not (Test-Path -LiteralPath $required -PathType Leaf)) {
    throw "启动验收缺少文件：$required"
  }
}

$createdDataDir = $false
$greenDataMode = Test-Path -LiteralPath (Join-Path $root '.buct-green') -PathType Leaf
if ($DataDir) {
  $DataDir = [IO.Path]::GetFullPath($DataDir)
  if (Test-Path -LiteralPath $DataDir) {
    if (@(Get-ChildItem -LiteralPath $DataDir -Force).Count -ne 0) {
      throw "隔离数据目录必须为空：$DataDir"
    }
  } else {
    New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
    $createdDataDir = $true
  }
  $arguments = '--data-dir "' + $DataDir + '"'
} elseif ($greenDataMode) {
  $DataDir = Join-Path $root 'userdata'
  if (Test-Path -LiteralPath $DataDir) {
    if (@(Get-ChildItem -LiteralPath $DataDir -Force).Count -ne 0) {
      throw "绿色版启动验收要求全新 userdata；请改用独立暂存目录：$DataDir"
    }
  } else {
    $createdDataDir = $true
  }
  $arguments = ''
} else {
  # 安装版不传任何数据目录参数，在干净 CI/测试用户中验证真实系统 userData。
  $DataDir = Join-Path $env:APPDATA 'buct-smartclass-desktop'
  if (Test-Path -LiteralPath $DataDir) {
    if (@(Get-ChildItem -LiteralPath $DataDir -Force).Count -ne 0) {
      throw "系统 userData 非空，为保护真实工作区已停止；请改用全新测试用户或显式 DataDir：$DataDir"
    }
  } else {
    $createdDataDir = $true
  }
  $arguments = ''
}

$running = @()
$first = $null
$second = $null
$success = $false
$receipt = [ordered]@{
  appDir = $root
  dataDir = $DataDir
  mode = $(if ($greenDataMode) { 'green-userdata' } elseif ($PSBoundParameters.ContainsKey('DataDir')) { 'explicit-data-dir' } else { 'system-userData' })
  inheritedRunAsNodeInjected = $true
  firstWindow = $false
  secondInstanceExitCode = $null
  secondInstanceBeforeFirstWindow = $false
  singleMainWindow = $false
  rendererBootstrap = $false
  rendererTitle = ''
  gracefulExit = $false
  stderr = ''
}

function Start-Launcher([int]$DebugPort = 0) {
  $psi = [Diagnostics.ProcessStartInfo]::new()
  $psi.FileName = $launcherPath
  $psi.Arguments = $arguments
  if ($env:GITHUB_ACTIONS -eq 'true') { $psi.Arguments = ($psi.Arguments + ' --disable-gpu').Trim() }
  if ($DebugPort -gt 0) { $psi.Arguments = ($psi.Arguments + ' --remote-debugging-port=' + $DebugPort).Trim() }
  $psi.WorkingDirectory = $root
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  # 回归测试：原生启动器必须清除 IDE/Agent 注入的变量，而不是退化为 Node。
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

function Get-AppProcesses {
  return @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    if ($_.Name -ne 'BUCT-SmartClass.exe' -and $_.Name -ne 'BUCT-SmartClass-Electron.exe') { return $false }
    if (-not $_.ExecutablePath) { return $false }
    $exe = try { [IO.Path]::GetFullPath(([string]$_.ExecutablePath).Replace('"', '')) } catch { ([string]$_.ExecutablePath).Replace('"', '') }
    $exe.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)
  })
}

function Get-MainWindows {
  return @(Get-AppProcesses | ForEach-Object {
    if ($_.Name -ne 'BUCT-SmartClass-Electron.exe') { return }
    $process = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue
    if ($process -and $process.MainWindowHandle -ne 0 -and $process.MainWindowTitle -and
        $process.MainWindowTitle -ne 'Error' -and $process.MainWindowTitle -ne 'BUCT SmartClass 启动失败') {
      $process
    }
  })
}

function Stop-TestProcesses {
  foreach ($process in @(Get-AppProcesses)) {
    Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
  }
  foreach ($item in @($running)) {
    if ($item -and -not $item.Process.HasExited) {
      Stop-Process -Id $item.Process.Id -Force -ErrorAction SilentlyContinue
    }
  }
}

try {
  $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
  $listener.Start()
  $debugPort = ([Net.IPEndPoint]$listener.LocalEndpoint).Port
  $listener.Stop()
  $first = Start-Launcher -DebugPort $debugPort
  $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSec)
  $lockPath = Join-Path $DataDir 'lockfile'
  $windows = @()

  # 首实例刚拿到锁、setup() 尚在进行时立即重复启动，直接覆盖初始化竞态。
  while ([DateTime]::UtcNow -lt $deadline) {
    $lockFound = Test-Path -LiteralPath $lockPath -PathType Leaf
    if ($lockFound) {
      # 不在此处再次做缓慢的 CIM 查询，否则会把第二实例人为拖延到首窗口之后。
      $receipt.secondInstanceBeforeFirstWindow = ($windows.Count -eq 0)
      $second = Start-Launcher
      break
    }
    $windows = @(Get-MainWindows)
    if ($windows.Count -gt 0) {
      throw '首窗口出现前未观察到 lockfile，无法完成初始化竞态验收。'
    }
    $first.Process.Refresh()
    if ($first.Process.HasExited) {
      throw "首次启动在显示窗口前退出，退出码 0x$('{0:X8}' -f $first.Process.ExitCode)。"
    }
    Start-Sleep -Milliseconds 100
  }
  if (-not $second) { throw "首次启动 ${TimeoutSec} 秒内未创建单实例锁。" }
  if (-not $receipt.secondInstanceBeforeFirstWindow) {
    throw '第二次启动晚于首窗口，未能覆盖初始化竞态。'
  }
  if (-not $second.Process.WaitForExit(15000)) {
    throw '第二次启动未在 15 秒内完成单实例交接。'
  }
  $receipt.secondInstanceExitCode = $second.Process.ExitCode
  if ($second.Process.ExitCode -ne 0) {
    throw "第二次启动退出码异常：0x$('{0:X8}' -f $second.Process.ExitCode)。"
  }

  while ([DateTime]::UtcNow -lt $deadline) {
    $windows = @(Get-MainWindows)
    if ($windows.Count -gt 0) { break }
    $first.Process.Refresh()
    if ($first.Process.HasExited) {
      throw "首实例在显示窗口前退出，退出码 0x$('{0:X8}' -f $first.Process.ExitCode)。"
    }
    Start-Sleep -Milliseconds 200
  }
  if ($windows.Count -eq 0) {
    $stderr = ''
    if ($first.Stderr.Wait(100)) { $stderr = $first.Stderr.Result }
    throw "首次启动 ${TimeoutSec} 秒内未显示主窗口。$stderr"
  }
  $receipt.firstWindow = $true
  $rendererJson = & node (Join-Path $PSScriptRoot 'verify-windows-renderer.mjs') --port $debugPort
  if ($LASTEXITCODE -ne 0) { throw "renderer / app:bootstrap 验收失败：$($rendererJson -join "`n")" }
  $rendererReport = ($rendererJson -join "`n") | ConvertFrom-Json
  $receipt.rendererBootstrap = [bool]$rendererReport.bootstrapOk
  $receipt.rendererTitle = [string]$rendererReport.title
  Start-Sleep -Seconds 1
  $windows = @(Get-MainWindows)
  if ($windows.Count -ne 1) {
    throw "重复启动后应有且仅有一个主窗口，实际为 $($windows.Count)。"
  }
  $receipt.singleMainWindow = $true

  $null = $windows[0].CloseMainWindow()
  Start-Sleep -Milliseconds 800
  $first.Process.Refresh()
  if ($first.Process.HasExited) { throw '关闭窗口后应保留托盘进程。' }
  & node (Join-Path $PSScriptRoot 'verify-windows-renderer.mjs') --port $debugPort --quit
  if ($LASTEXITCODE -ne 0) { throw '无法请求应用正常退出。' }
  if (-not $first.Process.WaitForExit(20000)) {
    throw '请求退出后启动器未在 20 秒内退出。'
  }
  if ($first.Process.ExitCode -ne 0) {
    throw "正常关闭后的退出码异常：0x$('{0:X8}' -f $first.Process.ExitCode)。"
  }
  $receipt.gracefulExit = $true
  $success = $true
} finally {
  if (-not $success) { Stop-TestProcesses }
  Start-Sleep -Milliseconds 500
  $errors = @()
  foreach ($item in @($running)) {
    if ($item -and $item.Stderr.Wait(500)) {
      $text = $item.Stderr.Result.Trim()
      if ($text) { $errors += $text }
    }
  }
  $receipt.stderr = $errors -join "`n"
  if ($CleanupData -and $createdDataDir -and (Test-Path -LiteralPath $DataDir)) {
    Remove-Item -LiteralPath $DataDir -Recurse -Force -ErrorAction SilentlyContinue
  } elseif ($CleanupData -and -not $createdDataDir -and -not $PSBoundParameters.ContainsKey('DataDir')) {
    # 构建脚本只对本函数新建的暂存目录使用此开关；绝不清空已有用户数据。
    throw '拒绝清理并非本测试创建的数据目录。'
  }
  if ($ReceiptPath) {
    $receiptParent = Split-Path -Parent $ReceiptPath
    if ($receiptParent) { New-Item -ItemType Directory -Path $receiptParent -Force | Out-Null }
    $receipt | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $ReceiptPath -Encoding UTF8
  }
}

$receipt | ConvertTo-Json -Depth 4
