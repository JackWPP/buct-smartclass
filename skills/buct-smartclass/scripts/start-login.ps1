<#
.SYNOPSIS
Starts `sc.cmd login` in the background for the BUCT SmartClass CLI.

.DESCRIPTION
Prints the login process id, log paths and QR image path, then returns immediately so an
agent can hand the QR image to the human, poll the log, and continue after "登录成功".
Passwords, SMS codes, cookies and session contents are never requested or printed.

.PARAMETER TimeoutSec
Total seconds the CLI waits for the QR scan (passed through as `--timeout`).

.PARAMETER Force
Force a fresh QR login even if the saved session is still valid.

.PARAMETER WebVpn
Perform the QR login through BUCT WebVPN (requires a prior `webvpn login`).

.PARAMETER ProjectRoot
Repository root containing smartclass.py and sc.cmd (optional; auto-detected otherwise).
#>
[CmdletBinding()]
param(
    [int]$TimeoutSec = 600,
    [switch]$Force,
    [switch]$WebVpn,
    [string]$ProjectRoot = ''
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '_common.ps1')

$root = Resolve-SmartClassRoot -ScriptDir $PSScriptRoot -ProjectRoot $ProjectRoot
$stateDir = Join-Path $root '.smartclass'
if (-not (Test-Path -LiteralPath $stateDir)) {
    New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
}

$logPath = Join-Path $stateDir 'agent-login.log'
$errPath = Join-Path $stateDir 'agent-login.err.log'
$qrPath = Join-Path $stateDir 'login_qr.png'
Remove-Item -LiteralPath $logPath, $errPath -Force -ErrorAction SilentlyContinue

$sc = Join-Path $root 'sc.cmd'
$extra = ''
if ($Force) { $extra = ' --force' }
$globalArgs = ''
if ($WebVpn) { $globalArgs = ' --webvpn' }
# cmd.exe /c ""<script>" [--webvpn] login --timeout N [--force]"
# Outer quotes keep paths with spaces intact; global flags must precede `login`.
$argLine = '/d /c ""' + $sc + '"' + $globalArgs + ' login --timeout ' + $TimeoutSec + $extra + '"'

$proc = Start-Process -FilePath $env:ComSpec -ArgumentList $argLine -WorkingDirectory $root `
    -RedirectStandardOutput $logPath -RedirectStandardError $errPath -WindowStyle Hidden -PassThru
# Cache the process handle so ExitCode is readable after a fast exit (e.g. session already valid).
$null = $proc.Handle

Write-Output ("login_started pid=" + $proc.Id)
Write-Output ("root=" + $root)
Write-Output ("log=" + $logPath)
Write-Output ("errlog=" + $errPath)
Write-Output ("qr=" + $qrPath)

Start-Sleep -Milliseconds 2000

$status = 'running'
if ($proc.HasExited) { $status = 'exited code=' + $proc.ExitCode }
Write-Output ("status=" + $status)

if (Test-Path -LiteralPath $logPath) {
    $tail = @(Get-Content -LiteralPath $logPath -Tail 4 -Encoding UTF8 -ErrorAction SilentlyContinue)
    foreach ($line in $tail) {
        if ($line -and $line.Trim()) { Write-Output ("log> " + $line) }
    }
}
if (Test-Path -LiteralPath $errPath) {
    $errTail = @(Get-Content -LiteralPath $errPath -Tail 2 -Encoding UTF8 -ErrorAction SilentlyContinue)
    foreach ($line in $errTail) {
        if ($line -and $line.Trim()) { Write-Output ("err> " + $line) }
    }
}

Write-Output 'next: ask the human to scan the QR PNG with the mobile app (auto-refreshes about every 80s). Poll the log for 登录成功 / 错误, then run `sc.cmd whoami` and resume the workflow.'
