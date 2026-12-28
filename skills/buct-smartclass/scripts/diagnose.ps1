<#
.SYNOPSIS
Runs `sc.cmd doctor` for DNS / proxy / direct / WebVPN / session / FFmpeg diagnostics.

.DESCRIPTION
Read-only diagnostics by default. Does not print Cookie values or WebVPN ticket values.
Use -Json for machine-readable output that an Agent can parse.

.PARAMETER ProjectRoot
Repository root containing smartclass.py and sc.cmd (optional; auto-detected otherwise).

.PARAMETER Json
Emit the machine-readable JSON report.

.PARAMETER Out
Directory used for disk free-space checks (defaults to CLI download directory).
#>
[CmdletBinding()]
param(
    [string]$ProjectRoot = '',
    [switch]$Json,
    [string]$Out = ''
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '_common.ps1')

$root = Resolve-SmartClassRoot -ScriptDir $PSScriptRoot -ProjectRoot $ProjectRoot
$sc = Join-Path $root 'sc.cmd'
$cliArgs = @('doctor')
if ($Json) { $cliArgs += '--json' }
if ($Out) { $cliArgs += @('--out', $Out) }

& $sc @cliArgs
exit $LASTEXITCODE
