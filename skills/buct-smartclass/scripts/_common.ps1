# Shared helpers for the buct-smartclass Agent Skill scripts.
# Only locates the project checkout; all CLI logic stays in smartclass.py.

function Resolve-SmartClassRoot {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][string]$ScriptDir,
        [string]$ProjectRoot = ''
    )

    $skillRoot = Split-Path -Parent $ScriptDir
    $candidates = New-Object System.Collections.Generic.List[string]

    if ($ProjectRoot) { $candidates.Add($ProjectRoot) }
    if ($env:BUCT_SMARTCLASS_HOME) { $candidates.Add($env:BUCT_SMARTCLASS_HOME) }

    # Pointer written by scripts/install-skill.ps1 into copy-mode installs.
    $pointer = Join-Path $skillRoot 'project-root.txt'
    if (Test-Path -LiteralPath $pointer) {
        $line = Get-Content -LiteralPath $pointer -TotalCount 1 -ErrorAction SilentlyContinue
        if ($line -and $line.Trim()) { $candidates.Add($line.Trim()) }
    }

    # In-repo layout: <repo>\skills\buct-smartclass\scripts
    $candidates.Add((Join-Path $skillRoot '..\..'))
    $candidates.Add((Join-Path $skillRoot '..\..\..'))

    # Installed as a junction/symlink: follow the link target to the repo layout.
    try {
        $item = Get-Item -LiteralPath $skillRoot -Force -ErrorAction Stop
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            foreach ($t in @($item.Target)) {
                if (-not $t) { continue }
                $target = [string]$t
                if (-not [IO.Path]::IsPathRooted($target)) { $target = Join-Path $skillRoot $target }
                $candidates.Add((Join-Path $target '..\..'))
                $candidates.Add((Join-Path $target '..\..\..'))
            }
        }
    } catch {
        # Not a link or target unavailable: fall through to the other candidates.
    }

    # Walk up from the current working directory.
    $dir = Get-Location
    while ($dir) {
        $candidates.Add($dir.Path)
        $dir = $dir.Parent
    }

    foreach ($candidate in $candidates) {
        if (-not $candidate) { continue }
        try {
            $full = [IO.Path]::GetFullPath($candidate.Trim())
        } catch {
            continue
        }
        $hasPy = Test-Path -LiteralPath (Join-Path $full 'smartclass.py') -PathType Leaf
        $hasCmd = Test-Path -LiteralPath (Join-Path $full 'sc.cmd') -PathType Leaf
        if ($hasPy -and $hasCmd) { return $full }
    }

    throw ("Cannot locate the buct-smartclass repository root (needs smartclass.py and sc.cmd). " +
        "Set the BUCT_SMARTCLASS_HOME environment variable, pass -ProjectRoot <dir>, " +
        "or re-run scripts/install-skill.ps1 so project-root.txt is refreshed.")
}
