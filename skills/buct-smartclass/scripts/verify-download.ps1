<#
.SYNOPSIS
Read-only verification of files downloaded by the BUCT SmartClass CLI.

.DESCRIPTION
Accepts a final MP4, a lecture work directory, or an output root containing lecture
directories. Prints final MP4s (size, ffprobe duration), completed part segments,
video.json metadata and leftover .part / .merging files.
Exit codes: 0 = at least one completed MP4 and no .part/.merging leftovers in every
work directory; 2 = incomplete or leftovers; 1 = path not found.

.PARAMETER Path
File or directory to verify.

.PARAMETER ProjectRoot
Repository root (optional; auto-detected) used only for location checks.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)][string]$Path,
    [string]$ProjectRoot = ''
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '_common.ps1')
$null = Resolve-SmartClassRoot -ScriptDir $PSScriptRoot -ProjectRoot $ProjectRoot

function Format-ByteSize {
    param([long]$Bytes)
    if ($Bytes -lt 1024) { return "$Bytes B" }
    $value = [double]$Bytes
    foreach ($unit in @('KB', 'MB', 'GB', 'TB')) {
        $value = $value / 1024.0
        if ($value -lt 1024 -or $unit -eq 'TB') {
            return ('{0:N2} {1}' -f $value, $unit)
        }
    }
    return "$Bytes B"
}

function Format-DurationText {
    param([double]$Seconds)
    $ts = [TimeSpan]::FromSeconds($Seconds)
    if ($ts.TotalHours -ge 1) {
        return ('{0}:{1:00}:{2:00}' -f [int][Math]::Floor($ts.TotalHours), $ts.Minutes, $ts.Seconds)
    }
    return ('{0}:{1:00}' -f $ts.Minutes, $ts.Seconds)
}

function Test-WorkDir {
    param([string]$Dir)
    if (Test-Path -LiteralPath (Join-Path $Dir 'video.json') -PathType Leaf) { return $true }
    if (Test-Path -LiteralPath (Join-Path $Dir 'parts') -PathType Container) { return $true }
    if (@(Get-ChildItem -LiteralPath $Dir -Filter '*.mp4' -File -ErrorAction SilentlyContinue).Count -gt 0) { return $true }
    return $false
}

$target = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path)
if (-not (Test-Path -LiteralPath $target)) {
    Write-Output ("NOT FOUND: " + $target)
    exit 1
}

$targetItem = Get-Item -LiteralPath $target
$workDirs = @()
if (-not $targetItem.PSIsContainer) {
    $workDirs = @($targetItem.DirectoryName)
} elseif (Test-WorkDir $target) {
    $workDirs = @($target)
} else {
    $workDirs = @(Get-ChildItem -LiteralPath $target -Directory -ErrorAction SilentlyContinue |
        Where-Object { Test-WorkDir $_.FullName } | ForEach-Object { $_.FullName })
    if ($workDirs.Count -eq 0) {
        Write-Output ("NO WORK DIR: no video.json, mp4 or parts/ under " + $target)
        exit 2
    }
}

$ffprobe = Get-Command ffprobe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$allComplete = $true

foreach ($wd in $workDirs) {
    Write-Output ("=== " + $wd)

    $videoJson = Join-Path $wd 'video.json'
    if (Test-Path -LiteralPath $videoJson -PathType Leaf) {
        try {
            $meta = Get-Content -LiteralPath $videoJson -Raw -Encoding UTF8 | ConvertFrom-Json
            $title = [string]$meta.title
            $mode = [string]$meta.track_mode
            $names = @($meta.selected_track_names) -join ','
            $segCount = @($meta.segments).Count
            Write-Output ("video.json: title=" + $title + " | track_mode=" + $mode + " | selected=" + $names + " | segments=" + $segCount)
        } catch {
            Write-Output ("video.json: present but unreadable (" + $_.Exception.Message + ")")
        }
    } else {
        Write-Output 'video.json: missing'
    }

    $files = @(Get-ChildItem -LiteralPath $wd -Recurse -File -ErrorAction SilentlyContinue)
    $finals = @($files | Where-Object {
        $_.DirectoryName -eq $wd -and $_.Extension -ieq '.mp4' -and $_.Name -notlike '*.merging*'
    })
    $partsDir = Join-Path $wd 'parts'
    $partMp4s = @($files | Where-Object {
        $_.DirectoryName -eq $partsDir -and $_.Extension -ieq '.mp4' -and $_.Name -notlike '*.merging*'
    })
    $leftovers = @($files | Where-Object { $_.Name -like '*.part' -or $_.Name -like '*.merging*' })
    $temps = @($files | Where-Object { $_.Name -eq '.concat.txt' })

    foreach ($f in $finals) {
        $line = "final: " + $f.Name + " | " + $f.Length + " bytes | " + (Format-ByteSize $f.Length)
        if ($ffprobe) {
            if ($f.Length -gt 0) {
                $probeOut = & $ffprobe.Source -v error -show_entries 'format=duration' -of 'default=noprint_wrappers=1:nokey=1' $f.FullName 2>$null
                $probeCode = $LASTEXITCODE
                $first = @($probeOut | Where-Object { $_ -and $_.Trim() } | Select-Object -First 1)
                if ($probeCode -eq 0 -and $first.Count -gt 0) {
                    try {
                        $seconds = [double]([string]$first[0]).Trim()
                        $line += " | duration=" + (Format-DurationText $seconds)
                    } catch {
                        $line += ' | duration=probe-parse-failed'
                    }
                } else {
                    $line += ' | duration=probe-failed'
                }
            } else {
                $line += ' | duration=probe-skipped-empty-file'
            }
        } else {
            $line += ' | duration=ffprobe-unavailable'
        }
        Write-Output $line
    }

    foreach ($f in $partMp4s) {
        Write-Output ("part-mp4: " + $f.Name + " | " + $f.Length + " bytes | " + (Format-ByteSize $f.Length))
    }
    foreach ($f in $leftovers) {
        Write-Output ("LEFTOVER: " + $f.Name + " | " + $f.Length + " bytes | " + $f.FullName)
    }
    foreach ($f in $temps) {
        Write-Output ("temp: " + $f.Name + " | " + $f.Length + " bytes")
    }

    $mediaCount = $finals.Count + $partMp4s.Count
    $complete = ($mediaCount -gt 0) -and ($leftovers.Count -eq 0)
    if ($complete) {
        Write-Output ('result: COMPLETE (' + $mediaCount + ' media file(s), no .part/.merging leftovers)')
    } else {
        if ($mediaCount -eq 0) { Write-Output 'result: INCOMPLETE (no completed mp4) ' }
        if ($leftovers.Count -gt 0) { Write-Output 'result: INCOMPLETE (leftover .part/.merging files) ' }
        $allComplete = $false
    }
}

if ($allComplete) { exit 0 } else { exit 2 }
