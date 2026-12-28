<#
.SYNOPSIS
Creates a `buct-smartclass.cmd` launcher for this checkout in a user bin directory.
.PARAMETER BinDir
Target directory for the launcher (default: %USERPROFILE%\.local\bin).
#>
[CmdletBinding()]
param(
    [string]$BinDir = (Join-Path $HOME '.local\bin')
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$sc = Join-Path $repo 'sc.cmd'
if (-not (Test-Path -LiteralPath $sc)) { throw "sc.cmd not found in $repo" }
New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
$target = Join-Path $BinDir 'buct-smartclass.cmd'
$content = "@echo off`r`ncall `"$sc`" %*`r`n"
Set-Content -LiteralPath $target -Value $content -Encoding ASCII
Write-Output "Installed: $target -> $sc"
$parts = ($env:PATH -split ';')
if ($parts -notcontains $BinDir) {
    Write-Output "Note: add $BinDir to PATH, then run: buct-smartclass doctor"
}
