#requires -Version 5.1
<#
.SYNOPSIS
    安全只读地从原版星尘数据目录复制数据到「微光」(Glimmer) 独立目录（~/.stardust-custom/userdata）。
.DESCRIPTION
    绝不修改、删除或写入原版星尘数据目录中的任何文件。
    自动探测顺序：
      1. $env:T3CODE_HOME 下的 userdata（如果已设置）
      2. %USERPROFILE%\.t3\userdata
    也可通过 -SourceDir 手动指定源目录。
    支持 -WhatIf 预览，覆盖目标已有文件前自动备份到 ~/.stardust-custom/backups/migrate-<时间戳>。
    检测到原版星尘/T3 正在运行时默认直接拒绝退出（非 0），仅在显式传入 -Force 时发出强警告并继续。
    无论是否传入 -Force，严禁将 -TargetDir 指向或重叠到原版目录（~/.t3、~/.t3/userdata、$env:T3CODE_HOME）或源目录。
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string]$SourceDir = "",

    [string]$TargetDir = "",

    [switch]$IncludeSecrets,

    [switch]$IncludeAttachments,

    [switch]$Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Resolve-FullPath {
    param([Parameter(Mandatory = $true)][string]$InputPath)

    $expanded = $InputPath.Trim()
    if ($expanded -eq "~") {
        $expanded = $env:USERPROFILE
    } elseif ($expanded.StartsWith("~/") -or $expanded.StartsWith("~\")) {
        $expanded = Join-Path $env:USERPROFILE $expanded.Substring(2)
    }

    $full = [System.IO.Path]::GetFullPath($expanded)
    $remainder = New-Object System.Collections.Generic.List[string]
    $probe = $full

    while (-not [string]::IsNullOrEmpty($probe) -and -not (Test-Path -LiteralPath $probe)) {
        $leaf = Split-Path -Path $probe -Leaf
        $parent = Split-Path -Path $probe -Parent
        if ([string]::IsNullOrEmpty($parent) -or [string]::Equals($parent, $probe, [System.StringComparison]::OrdinalIgnoreCase)) {
            break
        }
        $remainder.Insert(0, $leaf)
        $probe = $parent
    }

    if (-not [string]::IsNullOrEmpty($probe) -and (Test-Path -LiteralPath $probe)) {
        $resolvedBase = (Resolve-Path -LiteralPath $probe).Path
        try {
            $item = Get-Item -LiteralPath $resolvedBase -Force -ErrorAction Stop
            if (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -and $null -ne $item.Target) {
                $targetValue = if ($item.Target -is [array]) { $item.Target[0] } else { [string]$item.Target }
                if (-not [string]::IsNullOrWhiteSpace($targetValue)) {
                    if ([System.IO.Path]::IsPathRooted($targetValue)) {
                        $resolvedBase = [System.IO.Path]::GetFullPath($targetValue)
                    } else {
                        $baseParent = Split-Path -Path $resolvedBase -Parent
                        $resolvedBase = [System.IO.Path]::GetFullPath((Join-Path $baseParent $targetValue))
                    }
                }
            }
        } catch {
            # 若无权限读取重解析点属性，保留 Resolve-Path 的规范结果
        }

        $combined = $resolvedBase
        foreach ($segment in $remainder) {
            $combined = Join-Path $combined $segment
        }
        return [System.IO.Path]::GetFullPath($combined).TrimEnd('\', '/')
    }

    return $full.TrimEnd('\', '/')
}

function Test-SameOrNestedPath {
    param(
        [Parameter(Mandatory = $true)][string]$PathA,
        [Parameter(Mandatory = $true)][string]$PathB
    )
    $a = $PathA.TrimEnd('\', '/')
    $b = $PathB.TrimEnd('\', '/')
    if ([string]::Equals($a, $b, [System.StringComparison]::OrdinalIgnoreCase)) {
        return $true
    }
    $aPrefix = $a + '\'
    $bPrefix = $b + '\'
    return $a.StartsWith($bPrefix, [System.StringComparison]::OrdinalIgnoreCase) -or
           $b.StartsWith($aPrefix, [System.StringComparison]::OrdinalIgnoreCase)
}

function Assert-SafeTargetDir {
    param(
        [Parameter(Mandatory = $true)][string]$CandidateTarget,
        [string]$ResolvedSourceDir = ""
    )

    $protected = New-Object System.Collections.Generic.List[object]
    if (-not [string]::IsNullOrWhiteSpace($env:USERPROFILE)) {
        $t3Root = Resolve-FullPath -InputPath (Join-Path $env:USERPROFILE ".t3")
        $protected.Add([pscustomobject]@{ Label = "~/.t3"; Path = $t3Root })
        $protected.Add([pscustomobject]@{
            Label = "~/.t3/userdata"
            Path  = (Resolve-FullPath -InputPath (Join-Path $t3Root "userdata"))
        })
    }
    if (-not [string]::IsNullOrWhiteSpace($env:T3CODE_HOME)) {
        $protected.Add([pscustomobject]@{
            Label = '$env:T3CODE_HOME'
            Path  = (Resolve-FullPath -InputPath $env:T3CODE_HOME)
        })
    }
    if (-not [string]::IsNullOrWhiteSpace($ResolvedSourceDir)) {
        $protected.Add([pscustomobject]@{
            Label = "源目录 (-SourceDir)"
            Path  = $ResolvedSourceDir
        })
    }

    foreach ($entry in $protected) {
        if (Test-SameOrNestedPath -PathA $CandidateTarget -PathB $entry.Path) {
            throw "安全拦截：禁止将 -TargetDir（$CandidateTarget）指向或重叠到受保护的原版/源目录 $($entry.Label)（$($entry.Path)）。即使指定 -Force 也不允许覆盖原版目录。"
        }
    }
}

function Get-RunningServerPid {
    param([Parameter(Mandatory = $true)][string]$DataDir)
    $runtimeFile = Join-Path $DataDir "server-runtime.json"
    if (-not (Test-Path -LiteralPath $runtimeFile -PathType Leaf)) {
        return $null
    }
    try {
        $raw = Get-Content -LiteralPath $runtimeFile -Raw -Encoding UTF8
        $parsed = $raw | ConvertFrom-Json
        if ($null -ne $parsed -and $null -ne $parsed.pid) {
            $pidValue = [int]$parsed.pid
            $proc = Get-Process -Id $pidValue -ErrorAction SilentlyContinue
            if ($null -ne $proc) {
                return $pidValue
            }
        }
    } catch {
        return $null
    }
    return $null
}

function Get-RunningOriginalAppDescriptions {
    param([Parameter(Mandatory = $true)][string]$ResolvedSourceDir)

    $findings = New-Object System.Collections.Generic.List[string]
    $sourcePid = Get-RunningServerPid -DataDir $ResolvedSourceDir
    if ($null -ne $sourcePid) {
        $findings.Add("原版后端服务（PID $sourcePid，来源：$ResolvedSourceDir\server-runtime.json）")
    }

    $customProcessNames = @(
        "Glimmer",
        "StardustCustom",
        "微光"
    )
    $originalProcessNames = @(
        "星尘",
        "Stardust",
        "T3 Code",
        "T3 Code (Alpha)",
        "T3 Code (Beta)",
        "T3 Code (Nightly)"
    )
    $matchedDesktopProcs = @(
        Get-Process -ErrorAction SilentlyContinue | Where-Object {
            $name = $_.ProcessName
            foreach ($customName in $customProcessNames) {
                if ([string]::Equals($name, $customName, [System.StringComparison]::OrdinalIgnoreCase)) {
                    return $false
                }
            }
            foreach ($expected in $originalProcessNames) {
                if ([string]::Equals($name, $expected, [System.StringComparison]::OrdinalIgnoreCase)) {
                    return $true
                }
            }
            return $false
        }
    )
    if ($matchedDesktopProcs.Count -gt 0) {
        $sample = ($matchedDesktopProcs | Select-Object -First 3 | ForEach-Object { "$($_.ProcessName)($($_.Id))" }) -join ", "
        $findings.Add("原版星尘/T3 桌面进程（共 $($matchedDesktopProcs.Count) 个，例如：$sample）")
    }

    return @($findings)
}

function Format-ByteSize {
    param([long]$Bytes)
    if ($Bytes -ge 1GB) { return "{0:N2} GB" -f ($Bytes / 1GB) }
    if ($Bytes -ge 1MB) { return "{0:N2} MB" -f ($Bytes / 1MB) }
    if ($Bytes -ge 1KB) { return "{0:N1} KB" -f ($Bytes / 1KB) }
    return "$Bytes B"
}

function Get-DirectoryStats {
    param([Parameter(Mandatory = $true)][string]$DirPath)
    $files = @(Get-ChildItem -LiteralPath $DirPath -Recurse -File -Force -ErrorAction SilentlyContinue)
    $totalBytes = [long]0
    foreach ($file in $files) {
        $totalBytes += $file.Length
    }
    return [pscustomobject]@{
        FileCount  = $files.Count
        TotalBytes = $totalBytes
    }
}

# 0. 先解析并校验目标目录（在触碰源目录与检测进程前，无条件拦截危险目标）
if ([string]::IsNullOrWhiteSpace($TargetDir)) {
    $customHome = if ($env:STARDUST_CUSTOM_HOME) { $env:STARDUST_CUSTOM_HOME } else { Join-Path $HOME ".stardust-custom" }
    $TargetDir = Join-Path (Resolve-FullPath -InputPath $customHome) "userdata"
}
$ResolvedTarget = Resolve-FullPath -InputPath $TargetDir
Assert-SafeTargetDir -CandidateTarget $ResolvedTarget

# 1. 解析源目录（只读探测）
if ([string]::IsNullOrWhiteSpace($SourceDir)) {
    $Candidates = @(
        if (-not [string]::IsNullOrWhiteSpace($env:T3CODE_HOME)) {
            Join-Path (Resolve-FullPath -InputPath $env:T3CODE_HOME) "userdata"
        }
        Join-Path (Join-Path $HOME ".t3") "userdata"
    )
    $Detected = $null
    foreach ($candidate in $Candidates) {
        if (Test-Path -LiteralPath (Join-Path $candidate "statev2.sqlite") -PathType Leaf) {
            $Detected = $candidate
            break
        }
    }
    if ($null -eq $Detected) {
        foreach ($candidate in $Candidates) {
            if (Test-Path -LiteralPath $candidate -PathType Container) {
                $Detected = $candidate
                break
            }
        }
    }
    if ($null -eq $Detected) {
        throw "未自动探测到原版星尘数据目录（已检查：$($Candidates -join '、')），请用 -SourceDir 手动指定。"
    }
    $SourceDir = $Detected
}

if (-not (Test-Path -LiteralPath $SourceDir -PathType Container)) {
    throw "源数据目录不存在：$SourceDir"
}

$ResolvedSource = Resolve-FullPath -InputPath $SourceDir
Assert-SafeTargetDir -CandidateTarget $ResolvedTarget -ResolvedSourceDir $ResolvedSource

# 2. 检查运行状态（目标运行一律拒绝；原版运行默认拒绝，仅显式 -Force 强警告放行）
$TargetPid = Get-RunningServerPid -DataDir $ResolvedTarget
if ($null -ne $TargetPid) {
    throw "目标目录对应的「微光」后端仍在运行（PID $TargetPid），请先关闭微光后再执行迁移。"
}

$RunningCustomDesktop = @(
    Get-Process -ErrorAction SilentlyContinue | Where-Object {
        [string]::Equals($_.ProcessName, "Glimmer", [System.StringComparison]::OrdinalIgnoreCase) -or
        [string]::Equals($_.ProcessName, "StardustCustom", [System.StringComparison]::OrdinalIgnoreCase)
    }
)
if ($RunningCustomDesktop.Count -gt 0) {
    $customSample = ($RunningCustomDesktop | Select-Object -First 3 | ForEach-Object { "$($_.ProcessName)($($_.Id))" }) -join ", "
    throw "检测到「微光」(Glimmer) 或旧版 StardustCustom 桌面进程仍在运行（$customSample），请先完全关闭后再执行迁移。"
}

$RunningOriginal = @(Get-RunningOriginalAppDescriptions -ResolvedSourceDir $ResolvedSource)
if ($RunningOriginal.Count -gt 0) {
    $detail = $RunningOriginal -join "；"
    if (-not $Force) {
        throw "安全拒绝：检测到原版星尘/T3 正在运行（$detail）。运行中复制 SQLite 可能导致目标库损坏或快照不一致。请先完全退出原版星尘/T3 后重试；如明确知晓风险并执意热复制，请显式传入 -Force。"
    }
    Write-Warning "【高风险 -Force 强警告】检测到原版星尘/T3 正在运行（$detail）。本次只读复制不会改动原版目录，但热复制 SQLite 可能导致目标库事务不完整，迁移后请确认微光启动正常。"
}

# 3. 整理待复制清单（跳过运行态锁、实例标识与 statev2.sqlite-shm，避免索引错配与冲突）
$FileItems = @(
    "statev2.sqlite",
    "statev2.sqlite-wal",
    "settings.json",
    "client-settings.json",
    "desktop-settings.json",
    "keybindings.json",
    "keybindings-migrations"
)
$DirItems = @("themes")
if ($IncludeSecrets) {
    $DirItems += "secrets"
}
if ($IncludeAttachments) {
    $DirItems += "attachments"
}

$PlannedCopies = New-Object System.Collections.Generic.List[object]
$MissingItems = New-Object System.Collections.Generic.List[string]

foreach ($name in $FileItems) {
    $srcPath = Join-Path $ResolvedSource $name
    $dstPath = Join-Path $ResolvedTarget $name
    if (Test-Path -LiteralPath $srcPath -PathType Leaf) {
        $info = Get-Item -LiteralPath $srcPath -Force
        $PlannedCopies.Add([pscustomobject]@{
            Name         = $name
            Kind         = "File"
            SourcePath   = $srcPath
            TargetPath   = $dstPath
            TargetExists = (Test-Path -LiteralPath $dstPath)
            Summary      = (Format-ByteSize -Bytes $info.Length)
        })
    } else {
        $MissingItems.Add($name)
    }
}

foreach ($name in $DirItems) {
    $srcPath = Join-Path $ResolvedSource $name
    $dstPath = Join-Path $ResolvedTarget $name
    if (Test-Path -LiteralPath $srcPath -PathType Container) {
        $stats = Get-DirectoryStats -DirPath $srcPath
        $PlannedCopies.Add([pscustomobject]@{
            Name         = $name
            Kind         = "Directory"
            SourcePath   = $srcPath
            TargetPath   = $dstPath
            TargetExists = (Test-Path -LiteralPath $dstPath)
            Summary      = "$($stats.FileCount) 个文件，$(Format-ByteSize -Bytes $stats.TotalBytes)"
        })
    } else {
        $MissingItems.Add("$name/")
    }
}

if ($PlannedCopies.Count -eq 0) {
    throw "源目录中未找到任何可迁移的数据文件（$ResolvedSource）。"
}

# 不复制 statev2.sqlite-shm（SQLite 启动时会自动重建）；
# 若迁移了 statev2.sqlite，需清理目标残留的旧 -shm，并在源目录无 -wal 时清理目标旧 -wal（清理前先备份）。
$StaleTargetWalFiles = New-Object System.Collections.Generic.List[string]
$HasSourceDb = Test-Path -LiteralPath (Join-Path $ResolvedSource "statev2.sqlite") -PathType Leaf
if ($HasSourceDb) {
    $dstShm = Join-Path $ResolvedTarget "statev2.sqlite-shm"
    if (Test-Path -LiteralPath $dstShm -PathType Leaf) {
        $StaleTargetWalFiles.Add("statev2.sqlite-shm")
    }
    $srcWal = Join-Path $ResolvedSource "statev2.sqlite-wal"
    $dstWal = Join-Path $ResolvedTarget "statev2.sqlite-wal"
    if ((-not (Test-Path -LiteralPath $srcWal -PathType Leaf)) -and (Test-Path -LiteralPath $dstWal -PathType Leaf)) {
        $StaleTargetWalFiles.Add("statev2.sqlite-wal")
    }
}

$Timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$BackupParent = Join-Path (Split-Path -Path $ResolvedTarget -Parent) "backups"
$BackupDir = Join-Path $BackupParent "migrate-$Timestamp"
$script:BackupCreated = $false
$script:BackedUpCount = 0

function Backup-TargetItemIfPresent {
    param(
        [Parameter(Mandatory = $true)][string]$RelativeName,
        [Parameter(Mandatory = $true)][string]$ExistingPath
    )
    if (-not (Test-Path -LiteralPath $ExistingPath)) {
        return
    }
    $backupDest = Join-Path $BackupDir $RelativeName
    if ($PSCmdlet.ShouldProcess($ExistingPath, "覆盖前备份到 $backupDest")) {
        if (-not $script:BackupCreated) {
            New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null
            $script:BackupCreated = $true
        }
        $backupDestParent = Split-Path -Path $backupDest -Parent
        if (-not (Test-Path -LiteralPath $backupDestParent)) {
            New-Item -ItemType Directory -Path $backupDestParent -Force | Out-Null
        }
        Copy-Item -LiteralPath $ExistingPath -Destination $backupDest -Recurse -Force
        $script:BackedUpCount += 1
    }
}

Write-Host "[微光] 数据安全迁移（源目录严格只读）" -ForegroundColor Cyan
Write-Host "  源目录（只读）：$ResolvedSource"
Write-Host "  目标目录：      $ResolvedTarget"
if ($WhatIfPreference) {
    Write-Host "  当前模式：      预览模式（-WhatIf），不会写入任何文件" -ForegroundColor Yellow
}
Write-Host ""
Write-Host "计划迁移项（共 $($PlannedCopies.Count) 项，已跳过 statev2.sqlite-shm）："
foreach ($item in $PlannedCopies) {
    $conflictTag = if ($item.TargetExists) { " [目标已存在，将先备份再覆盖]" } else { " [新建]" }
    $typeTag = if ($item.Kind -eq "Directory") { "目录" } else { "文件" }
    Write-Host "  - [$typeTag] $($item.Name) ($($item.Summary))$conflictTag"
}
if ($StaleTargetWalFiles.Count -gt 0) {
    Write-Host "  - [清理] 备份并移除目标旧 WAL/SHM：$($StaleTargetWalFiles -join ', ')"
}
if ($MissingItems.Count -gt 0) {
    Write-Host "源目录不存在而跳过的可选项：$($MissingItems -join ', ')" -ForegroundColor DarkGray
}
Write-Host ""

# 4. 执行迁移（WhatIf 下 ShouldProcess 返回 $false，不做任何写入）
if (-not (Test-Path -LiteralPath $ResolvedTarget -PathType Container)) {
    if ($PSCmdlet.ShouldProcess($ResolvedTarget, "创建目标目录")) {
        New-Item -ItemType Directory -Path $ResolvedTarget -Force | Out-Null
    }
}

foreach ($walName in $StaleTargetWalFiles) {
    $dstWal = Join-Path $ResolvedTarget $walName
    Backup-TargetItemIfPresent -RelativeName $walName -ExistingPath $dstWal
    if ($PSCmdlet.ShouldProcess($dstWal, "移除目标旧 WAL/SHM 文件以匹配源快照")) {
        Remove-Item -LiteralPath $dstWal -Force
    }
}

$CopiedCount = 0
foreach ($item in $PlannedCopies) {
    if ($item.TargetExists) {
        Backup-TargetItemIfPresent -RelativeName $item.Name -ExistingPath $item.TargetPath
    }
    if ($PSCmdlet.ShouldProcess($item.TargetPath, "只读复制自 $($item.SourcePath)")) {
        if ($item.Kind -eq "Directory") {
            if (Test-Path -LiteralPath $item.TargetPath) {
                Remove-Item -LiteralPath $item.TargetPath -Recurse -Force
            }
            Copy-Item -LiteralPath $item.SourcePath -Destination $item.TargetPath -Recurse -Force
        } else {
            Copy-Item -LiteralPath $item.SourcePath -Destination $item.TargetPath -Force
        }
        $CopiedCount += 1
    }
}

if ($WhatIfPreference) {
    Write-Host "[微光] 预览结束，未做任何改动。去掉 -WhatIf 即可执行实际复制。" -ForegroundColor Yellow
} else {
    Write-Host "[微光] 迁移完成：已复制 $CopiedCount 项到 $ResolvedTarget（原版目录未做任何改动）。" -ForegroundColor Green
    if ($script:BackupCreated) {
        Write-Host "  覆盖前已自动备份 $($script:BackedUpCount) 项到：$BackupDir" -ForegroundColor Green
    }
}
