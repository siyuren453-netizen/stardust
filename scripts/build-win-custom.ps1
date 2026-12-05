#requires -Version 5.1
<#
.SYNOPSIS
    构建 Windows 版「微光」(Glimmer)，并可选以独立数据目录直接启动。
.DESCRIPTION
    默认构建 dir 便携版（速度快、不污染系统安装目录与原版星尘）；也支持 -Target nsis 生成安装包，或用 -Target nsis-with-unpacked 同时生成两种产物。
    可选参数：
      -Target dir|nsis|nsis-with-unpacked   打包目标，默认 dir
      -Launch            构建完成后自动以独立数据目录（~/.stardust-custom）启动
      -SkipBuild         跳过前端/服务端编译，复用现有 dist 产物直接打包
      -OutputDir         产物输出目录，默认 release/custom-win
      -HomeDir           启动时使用的独立数据根目录，默认 ~/.stardust-custom
      -VerboseBuild      透传 --verbose 输出详细构建日志
#>
[CmdletBinding()]
param(
    [ValidateSet("dir", "nsis", "nsis-with-unpacked")]
    [string]$Target = "dir",

    [switch]$Launch,

    [switch]$SkipBuild,

    [string]$OutputDir = "release/custom-win",

    [string]$HomeDir = "",

    [switch]$VerboseBuild
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
. (Join-Path $PSScriptRoot "glimmer-release-common.ps1")
$BuildScript = Join-Path $RepoRoot "scripts\build-desktop-artifact.ts"
$ExecutableName = "Glimmer.exe"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw "未找到 node 命令，请先安装或将 Node.js 加入 PATH。"
}

if (-not (Test-Path -LiteralPath $BuildScript -PathType Leaf)) {
    throw "未找到构建脚本：$BuildScript"
}

if ([System.IO.Path]::IsPathRooted($OutputDir)) {
    $ResolvedOutputDir = $OutputDir
} else {
    $ResolvedOutputDir = Join-Path $RepoRoot $OutputDir
}

$TargetLabel = switch ($Target) {
    'dir' { '便携版 (dir)' }
    'nsis' { '安装包 (nsis)' }
    'nsis-with-unpacked' { '便携版和安装包' }
}
Write-Host "[微光] 开始构建 Windows x64 $TargetLabel ..." -ForegroundColor Cyan
Write-Host "  仓库目录：$RepoRoot"
Write-Host "  输出目录：$ResolvedOutputDir"
if ($SkipBuild) {
    Write-Host "  编译模式：跳过 build:desktop（-SkipBuild）"
}

$BuildArgs = @(
    "scripts/build-desktop-artifact.ts",
    "--platform", "win",
    "--arch", "x64",
    "--target", $Target,
    "--output-dir", $OutputDir
)
if ($SkipBuild) {
    $BuildArgs += "--skip-build"
}
if ($VerboseBuild) {
    $BuildArgs += "--verbose"
}

$OldTemp = $env:TEMP
$OldTmp = $env:TMP
$FallbackTemp = if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA "Temp" } else { "" }
$SafeTemp = Resolve-GlimmerSafeTempDir $env:TEMP $FallbackTemp
Push-Location $RepoRoot
try {
    if ($SafeTemp -and $SafeTemp -ne $env:TEMP) {
        New-Item -ItemType Directory -Path $SafeTemp -Force | Out-Null
        $env:TEMP = $SafeTemp
        $env:TMP = $SafeTemp
    }
    & node @BuildArgs
    if ($LASTEXITCODE -ne 0) {
        throw "构建失败，退出码：$LASTEXITCODE"
    }
} finally {
    $env:TEMP = $OldTemp
    $env:TMP = $OldTmp
    Pop-Location
}

Write-Host "[微光] 构建完成：$ResolvedOutputDir" -ForegroundColor Green

$PortableExe = Join-Path (Join-Path $ResolvedOutputDir "win-unpacked") $ExecutableName
if (-not (Test-Path -LiteralPath $PortableExe -PathType Leaf)) {
    $FoundExe = Get-ChildItem -LiteralPath $ResolvedOutputDir -Filter $ExecutableName -Recurse -File -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($null -ne $FoundExe) {
        $PortableExe = $FoundExe.FullName
    }
}

if ($Target -ne "nsis" -and (Test-Path -LiteralPath $PortableExe -PathType Leaf)) {
    Write-Host "  便携版入口：$PortableExe"
}
if ($Target -ne "dir") {
    $SetupExe = Get-ChildItem -LiteralPath $ResolvedOutputDir -Filter "*Setup*.exe" -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1
    if ($null -ne $SetupExe) {
        Write-Host "  安装包路径：$($SetupExe.FullName)"
    }
}

if ($Launch) {
    if ($Target -eq "nsis") {
        Write-Warning "当前构建目标为 nsis 安装包，-Launch 仅直接启动 dir 便携版；请手动运行上方安装包，或改用 -Target dir -Launch。"
        exit 0
    }

    if (-not (Test-Path -LiteralPath $PortableExe -PathType Leaf)) {
        throw "构建成功但未找到可执行文件：$PortableExe"
    }

    $ResolvedHomeDir = if ([string]::IsNullOrWhiteSpace($HomeDir)) {
        Join-Path $env:USERPROFILE ".stardust-custom"
    } else {
        $HomeDir
    }
    $ResolvedUserDataDir = if (-not [string]::IsNullOrWhiteSpace($env:APPDATA)) {
        Join-Path $env:APPDATA "stardust-custom"
    } else {
        Join-Path $ResolvedHomeDir "electron-user-data"
    }

    Write-Host "[微光] 正在以独立数据目录启动..." -ForegroundColor Cyan
    Write-Host "  STARDUST_CUSTOM_HOME         = $ResolvedHomeDir"
    Write-Host "  T3CODE_HOME                  = <已清空，避免受宿主原版干扰>"
    Write-Host "  T3CODE_DESKTOP_USER_DATA_DIR = $ResolvedUserDataDir"

    $PrevCustomHome = $env:STARDUST_CUSTOM_HOME
    $PrevT3Home = $env:T3CODE_HOME
    $PrevUserDataDir = $env:T3CODE_DESKTOP_USER_DATA_DIR
    try {
        $env:STARDUST_CUSTOM_HOME = $ResolvedHomeDir
        Remove-Item Env:T3CODE_HOME -ErrorAction SilentlyContinue
        $env:T3CODE_DESKTOP_USER_DATA_DIR = $ResolvedUserDataDir
        Start-Process -FilePath $PortableExe -WorkingDirectory (Split-Path -Path $PortableExe -Parent)
    } finally {
        if ($null -eq $PrevCustomHome) {
            Remove-Item Env:STARDUST_CUSTOM_HOME -ErrorAction SilentlyContinue
        } else {
            $env:STARDUST_CUSTOM_HOME = $PrevCustomHome
        }
        if ($null -eq $PrevT3Home) {
            Remove-Item Env:T3CODE_HOME -ErrorAction SilentlyContinue
        } else {
            $env:T3CODE_HOME = $PrevT3Home
        }
        if ($null -eq $PrevUserDataDir) {
            Remove-Item Env:T3CODE_DESKTOP_USER_DATA_DIR -ErrorAction SilentlyContinue
        } else {
            $env:T3CODE_DESKTOP_USER_DATA_DIR = $PrevUserDataDir
        }
    }
}
