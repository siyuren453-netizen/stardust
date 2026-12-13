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
    需要已安装项目依赖的 Node 环境。即使使用兼容参数 -Force 也禁止在应用运行时复制。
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

# 2. 检查运行状态（原版与目标任一运行时均拒绝）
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
    throw "原版星尘/T3 正在运行（$detail）。请完全退出后再迁移。"
}

# Share staging, SQLite validation, backup and rollback with the cross-platform entry point.
# One approval covers the whole snapshot, never an individual database or sidecar.
$MigrationArgs = @(
    (Join-Path $PSScriptRoot "migrate-from-stardust.ts"),
    "--source-dir", $ResolvedSource,
    "--target-dir", $ResolvedTarget
)
if ($IncludeSecrets) { $MigrationArgs += "--include-secrets" }
if ($IncludeAttachments) { $MigrationArgs += "--include-attachments" }
if ($WhatIfPreference) {
    $MigrationArgs += "--dry-run"
} elseif (-not $PSCmdlet.ShouldProcess($ResolvedTarget, "备份原目标后，整体迁移 $ResolvedSource 中的数据和配置")) {
    return
}
& node @MigrationArgs
if ($LASTEXITCODE -ne 0) { throw "迁移失败，请检查以上错误及备份目录。" }
