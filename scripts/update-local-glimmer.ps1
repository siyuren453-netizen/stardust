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
    Get-Process -Name Glimmer -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -and $_.Path -eq $LiveExe }
}

$Running = @(Get-LiveGlimmer)
if ($Running.Count) {
    if ($Restart) {
        Write-Host '正在退出本机微光，所有本机会话将断开。'
        $Running | Stop-Process -ErrorAction Stop
        $Running | Wait-Process -Timeout 15
    } else {
        Write-Host '请从托盘退出本机微光，退出后会继续更新。'
        while (Get-LiveGlimmer) { Start-Sleep -Seconds 2 }
    }
}

New-Item -ItemType Directory -Path $LiveParent -Force | Out-Null
$Backup = Join-Path $LiveParent ("win-unpacked.before-" + [guid]::NewGuid().ToString('N'))
$HasBackup = Test-Path -LiteralPath $Live -PathType Container
if ($HasBackup) { Move-Item -LiteralPath $Live -Destination $Backup }
try {
    Move-Item -LiteralPath $Next -Destination $Live
} catch {
    if ($HasBackup) { Move-Item -LiteralPath $Backup -Destination $Live }
    throw
}
Write-Host "已切换到 $NewVersion，正在打开微光。"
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
