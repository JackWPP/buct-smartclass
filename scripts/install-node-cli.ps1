$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
npm install -g (Join-Path $root 'cli')
Write-Host 'Installed buct-sc. Run: buct-sc --help'
