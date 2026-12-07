#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$ExpectedVersion,
    [switch]$Restart
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'glimmer-release-common.ps1')

$Root = Join-Path (Split-Path $PSScriptRoot -Parent) 'release'
$LiveParent = Join-Path $Root 'custom-win'
$Live = Join-Path $LiveParent 'win-unpacked'
$Next = Join-Path $Root 'custom-win-next\win-unpacked'
$LiveExe = Join-Path $Live 'Glimmer.exe'
$NextExe = Join-Path $Next 'Glimmer.exe'

if ($ExpectedVersion -and (Test-GlimmerPortableVersion $LiveExe $ExpectedVersion)) {
    Write-Host "本机已经是微光 v$ExpectedVersion。"
    return
}
if (-not (Test-Path -LiteralPath $NextExe -PathType Leaf)) {
    throw "没有找到待更新的新版：$NextExe"
}
if ($ExpectedVersion -and -not (Test-GlimmerPortableVersion $NextExe $ExpectedVersion)) {
    throw "待更新的程序不是 v$ExpectedVersion，请重新构建便携版。"
}
$NewVersion = (Get-Item -LiteralPath $NextExe).VersionInfo.ProductVersion

function Get-LiveGlimmer {
    param([int]$ExcludePid = 0)
    Get-Process -Name Glimmer -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -and $_.Path -eq $LiveExe -and $_.Id -ne $ExcludePid }
}

function Wait-LiveGlimmerExit {
    param([int]$TimeoutSeconds, [int]$ExcludePid = 0)
    $WaitDeadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $WaitDeadline -and (Get-LiveGlimmer -ExcludePid $ExcludePid)) {
        Start-Sleep -Milliseconds 250
    }
    return -not [bool](Get-LiveGlimmer -ExcludePid $ExcludePid)
}

$Running = @(Get-LiveGlimmer)
if ($Running.Count) {
    if ($Restart) {
        Write-Host '正在温和退出本机微光，所有本机会话将断开。'
        $CloseRequested = $false
        $HasHiddenOrTrayProcess = $false
        foreach ($Process in $Running) {
            try {
                if ($Process.MainWindowHandle -eq [IntPtr]::Zero) {
                    $HasHiddenOrTrayProcess = $true
                    continue
                }
                if ($Process.CloseMainWindow()) {
                    $CloseRequested = $true
                } else {
                    $HasHiddenOrTrayProcess = $true
                }
            } catch [InvalidOperationException] {
                # The process already exited.
            }
        }
        $Exited = $false
        if ($CloseRequested -and -not $HasHiddenOrTrayProcess) {
            $Exited = Wait-LiveGlimmerExit -TimeoutSeconds 3
        }
        if (-not $Exited -and (Get-LiveGlimmer)) {
            # Minimized-to-tray (MainWindowHandle == 0) or close-to-tray intercepts WM_CLOSE;
            # notify the running single instance to quit cleanly before falling back to force kill.
            $QuitHelper = $null
            if (Test-Path -LiteralPath $LiveExe -PathType Leaf) {
                try {
                    $QuitHelper = Start-Process -FilePath $LiveExe -ArgumentList '--glimmer-quit' -WindowStyle Hidden -PassThru
                } catch {
                    $QuitHelper = $null
                }
            }
            $HelperPid = if ($null -ne $QuitHelper) { $QuitHelper.Id } else { 0 }
            try {
                if ($null -ne $QuitHelper) {
                    $null = $QuitHelper.WaitForExit(3000)
                }
                $Exited = Wait-LiveGlimmerExit -TimeoutSeconds 5 -ExcludePid $HelperPid
            } finally {
                if ($null -ne $QuitHelper -and -not $QuitHelper.HasExited) {
                    Stop-Process -Id $QuitHelper.Id -Force -ErrorAction SilentlyContinue
                }
            }
        }
        if (-not $Exited) {
            $Remaining = @(Get-LiveGlimmer)
            if ($Remaining.Count) {
                foreach ($Process in $Remaining) {
                    try {
                        $null = $Process.CloseMainWindow()
                    } catch [InvalidOperationException] {
                        # The process already exited.
                    }
                    try {
                        & taskkill.exe /PID $Process.Id 2>$null | Out-Null
                    } catch {
                        # Ignore taskkill errors for processes that exited mid-signal.
                    }
                }
                $Exited = Wait-LiveGlimmerExit -TimeoutSeconds 3
            }
        }
        if (-not $Exited) {
            Get-LiveGlimmer | Stop-Process -Force -ErrorAction SilentlyContinue
        }
        $Deadline = (Get-Date).AddSeconds(30)
    } else {
        Write-Host '请从托盘退出本机微光，退出后会继续更新。'
        $Deadline = [datetime]::MaxValue
    }
    while (Get-LiveGlimmer) {
        if ((Get-Date) -gt $Deadline) { throw '本机微光没能退出，请手动退出后重跑。' }
        Start-Sleep -Seconds 2
    }
}

New-Item -ItemType Directory -Path $LiveParent -Force | Out-Null
$HasBackup = Test-Path -LiteralPath $LiveExe -PathType Leaf
$OldVersion = if ($HasBackup) { (Get-Item -LiteralPath $LiveExe).VersionInfo.ProductVersion } else { 'unknown' }
$Backup = Join-Path $LiveParent "win-unpacked.before-v$OldVersion"
$SwapMode = Sync-GlimmerPortableDirectory -SourceDir $Next -TargetDir $Live -BackupDir $Backup -MoveRetries 10 -RetryDelaySeconds 1
if (-not (Test-GlimmerPortableVersion $LiveExe $NewVersion)) {
    throw "切换后的便携版版本与 $NewVersion 不符，请重新构建便携版。"
}
Write-Host "已切换到 $NewVersion（模式：$SwapMode），正在打开微光。"
Start-Process -FilePath explorer.exe -ArgumentList ('"' + $LiveExe + '"')

$ResolvedParent = (Resolve-Path -LiteralPath $LiveParent).Path.TrimEnd('\') + '\'
Get-ChildItem -LiteralPath $LiveParent -Directory -Filter 'win-unpacked.before-*' |
    Where-Object { $_.FullName -ne $Backup } |
    ForEach-Object {
        $Resolved = (Resolve-Path -LiteralPath $_.FullName).Path
        if ($Resolved.StartsWith($ResolvedParent, [StringComparison]::OrdinalIgnoreCase) -and
            -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            Remove-Item -LiteralPath $Resolved -Recurse -Force
        }
    }
