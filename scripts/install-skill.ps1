<#
.SYNOPSIS
把 buct-smartclass Agent Skill 安装到用户技能目录（默认 %USERPROFILE%\.agents\skills）。

.DESCRIPTION
默认把仓库里的 skills\buct-smartclass 复制到 <TargetRoot>\buct-smartclass；-Link 改为创建目录联接（junction）。
- 幂等：内容与指针都已是最新时不改动任何文件，只报告 Up to date。
- 复制模式会在安装目录额外写入 project-root.txt（供 skill 自带脚本定位仓库根目录）和
  .skill-install.json（归属标记），不会写回仓库源目录。
- 不会静默覆盖不是由本脚本安装的同名目录或链接；需要显式 -Force。
- 支持 -WhatIf 预览，不做任何文件改动。

.PARAMETER TargetRoot
技能根目录，默认 %USERPROFILE%\.agents\skills。

.PARAMETER Link
创建目录联接（junction）而不是复制：仓库内修改立即生效，不写指针/归属文件。

.PARAMETER Force
即使目标已存在且不是本脚本安装的（或链接到别处），也强制替换。

.EXAMPLE
pwsh -File .\scripts\install-skill.ps1 -WhatIf
pwsh -File .\scripts\install-skill.ps1
pwsh -File .\scripts\install-skill.ps1 -Link
pwsh -File .\scripts\install-skill.ps1 -TargetRoot D:\my-skills -Force
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string]$TargetRoot = (Join-Path $env:USERPROFILE '.agents\skills'),
    [switch]$Link,
    [switch]$Force
)

$ErrorActionPreference = 'Stop'

$skillName = 'buct-smartclass'
$markerName = '.skill-install.json'
$pointerName = 'project-root.txt'
$generatedFiles = @($markerName, $pointerName)

# --------------------------------------------------------------------------- helpers

function Get-TreeSnapshot {
    param([string]$Root, [string[]]$Exclude = @())
    $map = @{}
    $rootFull = [IO.Path]::GetFullPath($Root).TrimEnd('\')
    foreach ($file in @(Get-ChildItem -LiteralPath $rootFull -Recurse -Force -File -ErrorAction SilentlyContinue)) {
        $rel = $file.FullName.Substring($rootFull.Length + 1).Replace('\', '/')
        if ($Exclude -contains $rel) { continue }
        $map[$rel] = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
    }
    return $map
}

function Get-SnapshotFingerprint {
    param([hashtable]$Snapshot)
    $sb = New-Object System.Text.StringBuilder
    foreach ($key in @($Snapshot.Keys | Sort-Object)) {
        [void]$sb.Append($key).Append('=').Append([string]$Snapshot[$key]).Append("`n")
    }
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $bytes = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($sb.ToString()))
    } finally {
        $sha.Dispose()
    }
    return ([BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
}

function Write-SnapshotDiff {
    param([hashtable]$Old, [hashtable]$New)
    $added = @()
    $updated = @()
    $removed = @()
    foreach ($key in @($New.Keys | Sort-Object)) {
        if (-not $Old.ContainsKey($key)) { $added += $key }
        elseif ([string]$Old[$key] -ne [string]$New[$key]) { $updated += $key }
    }
    foreach ($key in @($Old.Keys | Sort-Object)) {
        if (-not $New.ContainsKey($key)) { $removed += $key }
    }
    if (($added.Count + $updated.Count + $removed.Count) -eq 0) {
        Write-Host '  (文件内容无变化)'
        return
    }
    foreach ($key in $added) { Write-Host ("  + " + $key) }
    foreach ($key in $updated) { Write-Host ("  ~ " + $key) }
    foreach ($key in $removed) { Write-Host ("  - " + $key) }
}

function Get-LinkTargetPath {
    param([string]$Path)
    $entry = Get-Item -LiteralPath $Path -Force
    if (-not ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return $null }
    $targets = @($entry.Target)
    if ($targets.Count -eq 0 -or -not $targets[0]) { return $null }
    $t = [string]$targets[0]
    if (-not [IO.Path]::IsPathRooted($t)) { $t = Join-Path (Split-Path -Parent $Path) $t }
    try { return [IO.Path]::GetFullPath($t).TrimEnd('\') } catch { return $null }
}

function Remove-ExistingEntry {
    param([string]$Path)
    $entry = Get-Item -LiteralPath $Path -Force
    if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        # 只删除链接本身，绝不触碰链接目标。
        if ($entry.PSIsContainer) {
            & cmd.exe /d /c "rmdir `"$Path`"" | Out-Null
        } else {
            Remove-Item -LiteralPath $Path -Force
        }
        if (Test-Path -LiteralPath $Path) { throw "无法移除已有链接：$Path" }
        return
    }
    Remove-Item -LiteralPath $Path -Recurse -Force
}

function Install-SkillCopy {
    param(
        [string]$Dest, [string]$Source, [string]$RepoRoot, [string]$Fingerprint, [int]$FileCount
    )
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    $staging = $Dest + '.staging-' + $PID
    if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }
    try {
        New-Item -ItemType Directory -Path $staging -Force | Out-Null
        $srcPrefix = $Source.TrimEnd('\') + '\'
        foreach ($file in @(Get-ChildItem -LiteralPath $Source -Recurse -Force -File)) {
            $rel = $file.FullName.Substring($srcPrefix.Length)
            $outFile = Join-Path $staging $rel
            $outDir = Split-Path -Parent $outFile
            if (-not (Test-Path -LiteralPath $outDir)) { New-Item -ItemType Directory -Path $outDir -Force | Out-Null }
            Copy-Item -LiteralPath $file.FullName -Destination $outFile -Force
        }
        [IO.File]::WriteAllText((Join-Path $staging $pointerName), $RepoRoot + "`r`n", $utf8NoBom)
        $markerObj = [ordered]@{
            skill       = $skillName
            mode        = 'copy'
            source      = $Source
            projectRoot = $RepoRoot
            installedAt = (Get-Date).ToString('o')
            fingerprint = $Fingerprint
            files       = $FileCount
            installer   = 'scripts/install-skill.ps1'
        }
        [IO.File]::WriteAllText((Join-Path $staging $markerName), (($markerObj | ConvertTo-Json) + "`n"), $utf8NoBom)
        if (Test-Path -LiteralPath $Dest) { Remove-ExistingEntry -Path $Dest }
        Move-Item -LiteralPath $staging -Destination $Dest
    } catch {
        if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue }
        throw
    }
}

function Install-SkillLink {
    param([string]$Dest, [string]$Source)
    if (Test-Path -LiteralPath $Dest) { Remove-ExistingEntry -Path $Dest }
    New-Item -ItemType Junction -Path $Dest -Target $Source | Out-Null
}

# --------------------------------------------------------------------------- resolve paths

$repoRoot = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot)).TrimEnd('\')
$source = Join-Path $repoRoot (Join-Path 'skills' $skillName)
$sourceFull = [IO.Path]::GetFullPath($source).TrimEnd('\')
if (-not (Test-Path -LiteralPath (Join-Path $sourceFull 'SKILL.md') -PathType Leaf)) {
    throw "找不到要安装的 skill：$sourceFull\SKILL.md"
}

$targetRootFull = [IO.Path]::GetFullPath($TargetRoot).TrimEnd('\')
$destFull = [IO.Path]::GetFullPath((Join-Path $targetRootFull $skillName)).TrimEnd('\')
if ($destFull -ieq $sourceFull) {
    throw "目标目录就是仓库里的 skill 源目录（$destFull），请换一个 -TargetRoot。"
}
if ($destFull.StartsWith($sourceFull + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw "目标目录不能位于 skill 源目录内部：$destFull"
}

$sourceSnap = Get-TreeSnapshot -Root $sourceFull
$sourceFingerprint = Get-SnapshotFingerprint -Snapshot $sourceSnap
$modeLabel = 'copy'
if ($Link) { $modeLabel = 'junction' }

# --------------------------------------------------------------------------- inspect target

$exists = Test-Path -LiteralPath $destFull
$isLink = $false
$linkTarget = $null
$isContainer = $false
$hasMarker = $false
$marker = $null
$destSnap = $null

if ($exists) {
    $item = Get-Item -LiteralPath $destFull -Force
    $isLink = [bool]($item.Attributes -band [IO.FileAttributes]::ReparsePoint)
    $isContainer = [bool]$item.PSIsContainer
    if ($isLink) {
        $linkTarget = Get-LinkTargetPath -Path $destFull
    } elseif ($isContainer) {
        $markerPath = Join-Path $destFull $markerName
        if (Test-Path -LiteralPath $markerPath -PathType Leaf) {
            try {
                $parsed = Get-Content -LiteralPath $markerPath -Raw -Encoding UTF8 | ConvertFrom-Json
                if ($parsed -and ([string]$parsed.skill -eq $skillName)) {
                    $marker = $parsed
                    $hasMarker = $true
                }
            } catch {
                $marker = $null
            }
        }
        $destSnap = Get-TreeSnapshot -Root $destFull -Exclude $generatedFiles
    }
}

$linkedToSource = $false
if ($isLink -and $linkTarget) { $linkedToSource = ($linkTarget -ieq $sourceFull) }
$sameContent = $false
if ($exists -and -not $isLink -and $isContainer) {
    $destFingerprint = Get-SnapshotFingerprint -Snapshot $destSnap
    $sameContent = ($destFingerprint -eq $sourceFingerprint)
}

# --------------------------------------------------------------------------- install: fresh target

if (-not $exists) {
    if ($PSCmdlet.ShouldProcess($destFull, "安装 buct-smartclass skill（$modeLabel）")) {
        if (-not (Test-Path -LiteralPath $targetRootFull)) {
            New-Item -ItemType Directory -Path $targetRootFull -Force | Out-Null
        }
        if ($Link) {
            Install-SkillLink -Dest $destFull -Source $sourceFull
            Write-Host "已安装（目录联接）：$destFull -> $sourceFull"
        } else {
            Install-SkillCopy -Dest $destFull -Source $sourceFull -RepoRoot $repoRoot -Fingerprint $sourceFingerprint -FileCount $sourceSnap.Count
            Write-Host "已安装（复制）：$destFull"
            Write-Host "变更的文件："
            Write-SnapshotDiff -Old @{} -New $sourceSnap
            Write-Host ("  + " + $pointerName + "（仓库根指针）、+ " + $markerName + "（归属标记）")
        }
    }
    return
}

# --------------------------------------------------------------------------- existing link

if ($isLink) {
    if ($linkedToSource -and $Link) {
        Write-Host "已是最新（Up to date）：$destFull -> $sourceFull（目录联接）"
        return
    }
    if (-not $linkedToSource -and -not $Force) {
        throw "拒绝覆盖已有链接 $destFull -> $linkTarget：它不是指向当前仓库的链接。确认无误后加 -Force 重试，或用 -TargetRoot 换一个目录。"
    }
    if ($PSCmdlet.ShouldProcess($destFull, "替换为 buct-smartclass skill（$modeLabel）")) {
        if ($Link) {
            Install-SkillLink -Dest $destFull -Source $sourceFull
            Write-Host "已重新链接（Relinked）：$destFull -> $sourceFull"
        } else {
            Install-SkillCopy -Dest $destFull -Source $sourceFull -RepoRoot $repoRoot -Fingerprint $sourceFingerprint -FileCount $sourceSnap.Count
            Write-Host "已替换（复制）：$destFull（原为目录联接 -> $linkTarget）"
            Write-Host "变更的文件："
            if ($linkedToSource) {
                Write-SnapshotDiff -Old $sourceSnap -New $sourceSnap
            } else {
                Write-SnapshotDiff -Old @{} -New $sourceSnap
            }
            Write-Host ("  + " + $pointerName + "、+ " + $markerName)
        }
    }
    return
}

# --------------------------------------------------------------------------- existing file (not a directory)

if (-not $isContainer) {
    if (-not $Force) {
        throw "拒绝覆盖已有文件 $destFull：它不是本脚本安装的 skill。确认无误后加 -Force 重试，或用 -TargetRoot 换一个目录。"
    }
    if ($PSCmdlet.ShouldProcess($destFull, "替换为 buct-smartclass skill（$modeLabel）")) {
        if ($Link) {
            Install-SkillLink -Dest $destFull -Source $sourceFull
            Write-Host "已替换（目录联接）：$destFull -> $sourceFull"
        } else {
            Install-SkillCopy -Dest $destFull -Source $sourceFull -RepoRoot $repoRoot -Fingerprint $sourceFingerprint -FileCount $sourceSnap.Count
            Write-Host "已替换（复制）：$destFull"
            Write-Host "变更的文件："
            Write-SnapshotDiff -Old @{} -New $sourceSnap
            Write-Host ("  + " + $pointerName + "、+ " + $markerName)
        }
    }
    return
}

# --------------------------------------------------------------------------- existing directory

if (-not $hasMarker -and $sameContent -and -not $Link) {
    Write-Host "已是最新（Up to date）：$destFull（内容相同；非本脚本安装，未做改动）"
    return
}

if (-not $hasMarker -and -not $sameContent -and -not $Force) {
    throw "拒绝覆盖已有同名目录 $destFull：它没有 .skill-install.json 归属标记，不是本脚本安装的（或内容已被改动且无标记）。请确认后用 -Force 覆盖，或用 -TargetRoot 换一个目录。"
}

# 复制模式且是本脚本管理的安装：先判断是否真的需要更新。
if (-not $Link -and $hasMarker) {
    $markerFingerprint = ''
    if ($marker.fingerprint) { $markerFingerprint = [string]$marker.fingerprint }
    $destFingerprint = Get-SnapshotFingerprint -Snapshot $destSnap
    $pointerPath = Join-Path $destFull $pointerName
    $pointerValue = ''
    if (Test-Path -LiteralPath $pointerPath -PathType Leaf) {
        $firstLine = Get-Content -LiteralPath $pointerPath -TotalCount 1 -ErrorAction SilentlyContinue
        if ($firstLine) { $pointerValue = $firstLine.Trim() }
    }
    if (($markerFingerprint -eq $sourceFingerprint) -and ($destFingerprint -eq $sourceFingerprint) -and ($pointerValue -eq $repoRoot)) {
        Write-Host "已是最新（Up to date）：$destFull（复制，$($sourceSnap.Count) 个文件）"
        return
    }
}

if ($PSCmdlet.ShouldProcess($destFull, "安装 buct-smartclass skill（$modeLabel）")) {
    if ($Link) {
        Install-SkillLink -Dest $destFull -Source $sourceFull
        Write-Host "已切换为目录联接：$destFull -> $sourceFull（原复制目录已移除）"
    } else {
        $oldSnap = $destSnap
        if ($null -eq $oldSnap) { $oldSnap = @{} }
        Install-SkillCopy -Dest $destFull -Source $sourceFull -RepoRoot $repoRoot -Fingerprint $sourceFingerprint -FileCount $sourceSnap.Count
        Write-Host "已更新（复制）：$destFull"
        Write-Host "变更的文件："
        Write-SnapshotDiff -Old $oldSnap -New $sourceSnap
        Write-Host ("  已重写 " + $pointerName + "（-> " + $repoRoot + "）与 " + $markerName)
    }
}
