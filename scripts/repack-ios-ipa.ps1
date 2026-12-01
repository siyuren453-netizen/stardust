#requires -Version 5.1
<#
.SYNOPSIS
    在 Windows 上 1 分钟本地重打包「微光」(Glimmer) iOS 无签名 .ipa。
.DESCRIPTION
    基于已有的无签名基座 .ipa，仅在本地用 Expo/Metro + Windows 版 hermesc.exe
    重新编译最新 JS 业务代码与资源，再由 scripts/repack-ios-ipa.py 流式替换
    Payload/<App>.app/main.jsbundle 与 Payload/<App>.app/assets/，原样保留全部
    Mach-O 可执行权限、Frameworks 与符号链接元数据。

    常用参数：
      -BaseIpa      可选，基座 .ipa 路径（未传时自动从 build\base、.build\base 与 Downloads 查找最新基座并缓存到 build\base）
      -OutIpa       可选，输出 .ipa 路径（默认 D:\ai\releases\Glimmer\Glimmer-iOS-v<版本号>.ipa）
      -Version      可选，更新 Info.plist 中的版本号和构建号，并用于默认文件名。两项都未传时沿用本地构建号生成 2.4.<BuildNumber>。
      -ResetCache   可选，透传 --reset-cache 给 expo export:embed
      -SkipBundle   可选，跳过 expo export:embed（调试替换打包时配合 -BundlePath 与可选 -AssetsDir）
      -BundlePath   可选，直接使用已有 JS bundle 或 Hermes 字节码并跳过 Metro
      -AssetsDir    可选，已有 assets 目录路径（对应 Payload/<App>.app/assets/）
      -TempDir      可选，临时工作根目录（默认仓库上级的 tmp-ios-repack，避开长路径）
      -KeepTemp     可选，保留临时文件用于排查（默认在 finally 自动清理）
#>
[CmdletBinding()]
param(
    [string]$BaseIpa = "",

    [string]$OutIpa = "",

    [string]$Version = "",

    [switch]$SkipBundle,

    [string]$BundlePath = "",

    [string]$AssetsDir = "",

    [switch]$ResetCache,

    [string]$TempDir = "",

    [switch]$KeepTemp
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$TotalTimer = [System.Diagnostics.Stopwatch]::StartNew()
$RepoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "..")).Path
$MobileDir = Join-Path $RepoRoot "apps\mobile"
$RepackPy = Join-Path $PSScriptRoot "repack-ios-ipa.py"
$BuildProgressJobId = [guid]::NewGuid().ToString()
$BuildProgressStartedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$BuildProgressVersion = if ([string]::IsNullOrWhiteSpace($Version)) { "待确认" } else { $Version.Trim().TrimStart('v', 'V') }
$BuildProgressPercent = 5

function Send-BuildProgress {
    param([int]$Percent, [string]$Stage, [string]$Status = "running")
    $script:BuildProgressPercent = $Percent
    try {
        $Node = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($null -eq $Node) { return }
        $ReportArgs = @(
            (Join-Path $PSScriptRoot "report-build-progress.mjs"),
            "--job-id=$BuildProgressJobId", "--project=Glimmer", "--platform=ios",
            "--version=$BuildProgressVersion", "--stage=$Stage", "--percent=$Percent",
            "--status=$Status", "--started-at-ms=$BuildProgressStartedAt", "--pid=$PID"
        )
        if ($Status -eq "failed") { $ReportArgs += "--error=请查看 iOS 打包日志。" }
        & $Node.Source @ReportArgs *> $null
    } catch {
        # 上报失败不影响打包。
    }
}

function Resolve-InputPath {
    param(
        [Parameter(Mandatory = $true)]
        [string]$PathValue,
        [Parameter(Mandatory = $true)]
        [string]$BaseDir
    )
    if ([System.IO.Path]::IsPathRooted($PathValue)) {
        return [System.IO.Path]::GetFullPath($PathValue)
    }
    $CwdCandidate = [System.IO.Path]::GetFullPath((Join-Path (Get-Location).Path $PathValue))
    if (Test-Path -LiteralPath $CwdCandidate) {
        return $CwdCandidate
    }
    return [System.IO.Path]::GetFullPath((Join-Path $BaseDir $PathValue))
}

function Resolve-BaseIpaPath {
    param(
        [string]$ExplicitPath,
        [Parameter(Mandatory = $true)]
        [string]$RootDir
    )

    # .gitignore ignores build/ (line 14), not .build/; cache to build\base to keep git status clean.
    $GitIgnoredCachePath = Join-Path $RootDir "build\base\Glimmer-iOS-unsigned.ipa"
    $LegacyCachePath = Join-Path $RootDir ".build\base\Glimmer-iOS-unsigned.ipa"
    $DownloadsDir = Join-Path $env:USERPROFILE "Downloads"

    if (-not [string]::IsNullOrWhiteSpace($ExplicitPath)) {
        $Resolved = Resolve-InputPath -PathValue $ExplicitPath -BaseDir $RootDir
        if (-not (Test-Path -LiteralPath $Resolved -PathType Leaf)) {
            throw "指定的基座 IPA 不存在：$Resolved"
        }
        return $Resolved
    }

    if (Test-Path -LiteralPath $GitIgnoredCachePath -PathType Leaf) {
        return $GitIgnoredCachePath
    }
    if (Test-Path -LiteralPath $LegacyCachePath -PathType Leaf) {
        return $LegacyCachePath
    }

    $FoundInDownloads = ""
    if (Test-Path -LiteralPath $DownloadsDir -PathType Container) {
        $FolderCandidates = @(
            Get-ChildItem -LiteralPath $DownloadsDir -Directory -Filter "Glimmer-iOS-unsigned*" -ErrorAction SilentlyContinue |
                ForEach-Object {
                    $Candidate = Join-Path $_.FullName "Glimmer-iOS-unsigned.ipa"
                    if (Test-Path -LiteralPath $Candidate -PathType Leaf) {
                        Get-Item -LiteralPath $Candidate
                    }
                } |
                Sort-Object LastWriteTime -Descending
        )
        if ($FolderCandidates.Count -gt 0) {
            $FoundInDownloads = $FolderCandidates[0].FullName
        } else {
            $DirectCandidate = Join-Path $DownloadsDir "Glimmer-iOS-unsigned.ipa"
            if (Test-Path -LiteralPath $DirectCandidate -PathType Leaf) {
                $FoundInDownloads = $DirectCandidate
            }
        }
    }

    if ([string]::IsNullOrWhiteSpace($FoundInDownloads)) {
        throw "未找到基座 IPA。请通过 -BaseIpa 指定路径，或将 Glimmer-iOS-unsigned.ipa 放入 $GitIgnoredCachePath 或 $DownloadsDir。"
    }

    try {
        $CacheDir = Split-Path -Path $GitIgnoredCachePath -Parent
        if (-not (Test-Path -LiteralPath $CacheDir -PathType Container)) {
            New-Item -ItemType Directory -Path $CacheDir -Force | Out-Null
        }
        $TmpCache = "$GitIgnoredCachePath.tmp.$PID"
        Copy-Item -LiteralPath $FoundInDownloads -Destination $TmpCache -Force
        Move-Item -LiteralPath $TmpCache -Destination $GitIgnoredCachePath -Force
        Write-Host "[基座] 已从 Downloads 自动缓存基座 IPA 到：$GitIgnoredCachePath" -ForegroundColor DarkGray
        return $GitIgnoredCachePath
    } catch {
        Write-Warning "自动缓存基座 IPA 到 $GitIgnoredCachePath 失败，将直接使用源文件：$FoundInDownloads ($($_.Exception.Message))"
        return $FoundInDownloads
    }
}

function Resolve-ExpoCommand {
    param(
        [Parameter(Mandatory = $true)]
        [string]$RootDir,
        [Parameter(Mandatory = $true)]
        [string]$MobileRoot
    )
    $Candidates = @(
        (Join-Path $MobileRoot "node_modules\.bin\expo.cmd"),
        (Join-Path $RootDir "node_modules\.bin\expo.cmd")
    )
    foreach ($Candidate in $Candidates) {
        if (Test-Path -LiteralPath $Candidate -PathType Leaf) {
            return $Candidate
        }
    }
    $Cmd = Get-Command expo.cmd -ErrorAction SilentlyContinue
    if ($null -ne $Cmd) {
        return $Cmd.Source
    }
    $CmdFallback = Get-Command expo -ErrorAction SilentlyContinue
    if ($null -ne $CmdFallback) {
        return $CmdFallback.Source
    }
    throw "未找到 expo 命令，请先在仓库目录执行 pnpm / vp 安装依赖。"
}

function Resolve-HermescPath {
    param(
        [Parameter(Mandatory = $true)]
        [string]$RootDir,
        [Parameter(Mandatory = $true)]
        [string]$MobileRoot
    )
    if (-not [string]::IsNullOrWhiteSpace($env:HERMES_CLI_PATH)) {
        if (Test-Path -LiteralPath $env:HERMES_CLI_PATH -PathType Leaf) {
            return (Resolve-Path -LiteralPath $env:HERMES_CLI_PATH).Path
        }
    }

    $NodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if ($null -ne $NodeCmd) {
        $EscapedMobile = $MobileRoot.Replace("\", "/")
        $ResolveScript = "const path=require('path'); const rn=path.dirname(require.resolve('react-native/package.json',{paths:['$EscapedMobile']})); const hc=path.dirname(require.resolve('hermes-compiler/package.json',{paths:[rn]})); process.stdout.write(path.join(hc,'hermesc','win64-bin','hermesc.exe'));"
        $PreviousErrorAction = $ErrorActionPreference
        try {
            $ErrorActionPreference = "Continue"
            $ResolvedByNode = (& node -e $ResolveScript 2>$null)
        } finally {
            $ErrorActionPreference = $PreviousErrorAction
        }
        if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($ResolvedByNode)) {
            $Trimmed = ($ResolvedByNode | Out-String).Trim()
            if (Test-Path -LiteralPath $Trimmed -PathType Leaf) {
                return $Trimmed
            }
        }
    }

    $DirectCandidates = @(
        (Join-Path $MobileRoot "node_modules\hermes-compiler\hermesc\win64-bin\hermesc.exe"),
        (Join-Path $RootDir "node_modules\hermes-compiler\hermesc\win64-bin\hermesc.exe")
    )
    foreach ($Candidate in $DirectCandidates) {
        if (Test-Path -LiteralPath $Candidate -PathType Leaf) {
            return $Candidate
        }
    }

    $PnpmRoot = Join-Path $RootDir "node_modules\.pnpm"
    if (Test-Path -LiteralPath $PnpmRoot -PathType Container) {
        $PnpmHermes = @(
            Get-ChildItem -LiteralPath $PnpmRoot -Directory -Filter "hermes-compiler*" -ErrorAction SilentlyContinue |
                Sort-Object Name -Descending |
                ForEach-Object {
                    $Exe = Join-Path $_.FullName "node_modules\hermes-compiler\hermesc\win64-bin\hermesc.exe"
                    if (Test-Path -LiteralPath $Exe -PathType Leaf) {
                        $Exe
                    }
                }
        )
        if ($PnpmHermes.Count -gt 0) {
            return $PnpmHermes[0]
        }

        $PnpmRnHermes = @(
            Get-ChildItem -LiteralPath $PnpmRoot -Directory -Filter "react-native@*" -ErrorAction SilentlyContinue |
                Sort-Object Name -Descending |
                ForEach-Object {
                    $Exe = Join-Path $_.FullName "node_modules\react-native\sdks\hermesc\win64-bin\hermesc.exe"
                    if (Test-Path -LiteralPath $Exe -PathType Leaf) {
                        $Exe
                    }
                }
        )
        if ($PnpmRnHermes.Count -gt 0) {
            return $PnpmRnHermes[0]
        }
    }

    throw "未在 node_modules 中找到 Windows 版 hermesc.exe，请先安装依赖或设置 HERMES_CLI_PATH。"
}

function Test-IsHermesBytecode {
    param(
        [Parameter(Mandatory = $true)]
        [string]$FilePath
    )
    $Magic = [byte[]](0xC6, 0x1F, 0xBC, 0x03, 0xC1, 0x03, 0x19, 0x1F)
    $Buffer = New-Object byte[] 8
    $Stream = [System.IO.File]::OpenRead($FilePath)
    try {
        $ReadCount = $Stream.Read($Buffer, 0, 8)
    } finally {
        $Stream.Dispose()
    }
    if ($ReadCount -lt 8) {
        return $false
    }
    for ($i = 0; $i -lt 8; $i++) {
        if ($Buffer[$i] -ne $Magic[$i]) {
            return $false
        }
    }
    return $true
}

function Get-HermescHbcVersion {
    param(
        [Parameter(Mandatory = $true)]
        [string]$HermescExe
    )
    $VersionOutput = (& $HermescExe --version 2>&1 | Out-String)
    if ($LASTEXITCODE -ne 0) {
        throw "执行 hermesc.exe --version 失败（退出码 $LASTEXITCODE）：$VersionOutput"
    }
    if ($VersionOutput -match "HBC bytecode version:\s*(\d+)") {
        return [int]$Matches[1]
    }
    return $null
}

$EnvKeysToRestore = @(
    "PATH",
    "NODE_ENV",
    "APP_VARIANT",
    "EXPO_NO_GIT_STATUS",
    "EXPO_NO_TYPESCRIPT_SETUP",
    "T3CODE_IOS_PERSONAL_TEAM",
    "T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID",
    "NODE_OPTIONS"
)
$OriginalEnv = @{}
foreach ($Key in $EnvKeysToRestore) {
    $OriginalEnv[$Key] = [System.Environment]::GetEnvironmentVariable($Key, "Process")
}

$WorkDir = ""
$ResolvedTempRoot = ""

try {
    Send-BuildProgress 5 "检查基座与工具"
    if (-not (Test-Path -LiteralPath $RepackPy -PathType Leaf)) {
        throw "未找到打包脚本：$RepackPy"
    }
    if (-not (Test-Path -LiteralPath $MobileDir -PathType Container)) {
        throw "未找到移动端目录：$MobileDir"
    }
    $MobileBin = Join-Path $MobileDir "node_modules\.bin"
    $RootBin = Join-Path $RepoRoot "node_modules\.bin"
    $PathParts = @()
    if (Test-Path -LiteralPath $MobileBin -PathType Container) {
        $PathParts += $MobileBin
    }
    if (Test-Path -LiteralPath $RootBin -PathType Container) {
        $PathParts += $RootBin
    }
    if (-not [string]::IsNullOrWhiteSpace($OriginalEnv["PATH"])) {
        $PathParts += $OriginalEnv["PATH"]
    }
    [System.Environment]::SetEnvironmentVariable("PATH", ($PathParts -join ";"), "Process")

    $PythonCmd = Get-Command python -ErrorAction SilentlyContinue
    if ($null -eq $PythonCmd) {
        throw "未找到 python 命令，请先安装 Python 3 并加入 PATH。"
    }

    if ($SkipBundle -and [string]::IsNullOrWhiteSpace($BundlePath)) {
        throw "使用 -SkipBundle 时必须同时传入 -BundlePath 指定 JS bundle 或 HBC 字节码文件。"
    }
    $ReuseBundle = -not [string]::IsNullOrWhiteSpace($BundlePath)

    $ResolvedBaseIpa = Resolve-BaseIpaPath -ExplicitPath $BaseIpa -RootDir $RepoRoot
    $ResolvedVersion = $Version.Trim() -replace '^v', ''
    if ([string]::IsNullOrWhiteSpace($OutIpa)) {
        if ([string]::IsNullOrWhiteSpace($ResolvedVersion)) {
            $CounterFile = Join-Path $env:USERPROFILE ".stardust-custom\android-local-build-number.txt"
            $BuildNum = 100
            if (Test-Path -LiteralPath $CounterFile -PathType Leaf) {
                $RawNum = Get-Content -LiteralPath $CounterFile -Raw -ErrorAction SilentlyContinue
                $ParsedNum = 0
                if ($null -ne $RawNum -and [int]::TryParse($RawNum.Trim(), [ref]$ParsedNum) -and $ParsedNum -ge 1) {
                    $BuildNum = $ParsedNum
                }
            }
            $ResolvedVersion = "2.4.$BuildNum"
        }
        $ResolvedOutIpa = Join-Path "D:\ai\releases\Glimmer" ("Glimmer-iOS-v{0}.ipa" -f $ResolvedVersion)
    } else {
        $ResolvedOutIpa = Resolve-InputPath -PathValue $OutIpa -BaseDir $RepoRoot
    }

    $BuildProgressVersion = if ($ResolvedVersion) { $ResolvedVersion } else { "沿用基座版本" }
    Send-BuildProgress 15 "准备导出应用代码"
    if ([string]::IsNullOrWhiteSpace($TempDir)) {
        $RepoParent = Split-Path -Path $RepoRoot -Parent
        if (-not [string]::IsNullOrWhiteSpace($RepoParent)) {
            $ResolvedTempRoot = Join-Path $RepoParent "tmp-ios-repack"
        } else {
            $ResolvedTempRoot = Join-Path $env:TEMP "tmp-ios-repack"
        }
    } else {
        $ResolvedTempRoot = Resolve-InputPath -PathValue $TempDir -BaseDir $RepoRoot
    }
    $WorkDir = Join-Path $ResolvedTempRoot ("run-" + $PID)

    Write-Host "[微光 iOS 重打包] 正在检查基座 IPA 与工具链..." -ForegroundColor Cyan
    $BaseInfoRaw = (& python $RepackPy --base-ipa $ResolvedBaseIpa --print-app-info)
    if ($LASTEXITCODE -ne 0) {
        throw "读取基座 IPA 信息失败，退出码：$LASTEXITCODE"
    }
    $BaseInfo = ($BaseInfoRaw | Out-String) | ConvertFrom-Json
    $BaseBundleId = if (-not [string]::IsNullOrWhiteSpace($BaseInfo.bundle_id)) { [string]$BaseInfo.bundle_id } else { "com.siyu.glimmer" }
    $BaseHbcVersion = [int]$BaseInfo.hbc_version

    Write-Host ("  基座 IPA：{0} ({1:N2} MB, {2}, HBC v{3})" -f $ResolvedBaseIpa, ($BaseInfo.ipa_size / 1MB), $BaseInfo.app_dir, $BaseHbcVersion)
    Write-Host ("  输出 IPA：{0}" -f $ResolvedOutIpa)

    $ResolvedInputBundle = ""
    $NeedHermesCompile = $true
    if ($ReuseBundle) {
        $ResolvedInputBundle = Resolve-InputPath -PathValue $BundlePath -BaseDir $RepoRoot
        if (-not (Test-Path -LiteralPath $ResolvedInputBundle -PathType Leaf)) {
            throw "指定的 -BundlePath 不存在：$ResolvedInputBundle"
        }
        if (Test-IsHermesBytecode -FilePath $ResolvedInputBundle) {
            $NeedHermesCompile = $false
        }
    }

    $HermescPath = ""
    if ($NeedHermesCompile) {
        $HermescPath = Resolve-HermescPath -RootDir $RepoRoot -MobileRoot $MobileDir
        $CompilerHbcVersion = Get-HermescHbcVersion -HermescExe $HermescPath
        if ($null -ne $CompilerHbcVersion -and $CompilerHbcVersion -ne $BaseHbcVersion) {
            throw "本地 hermesc.exe 字节码版本（HBC v$CompilerHbcVersion）与基座 IPA（HBC v$BaseHbcVersion）不一致，已提前中止。请重新通过 CI 构建与当前 React Native 匹配的基座 IPA。"
        }
        Write-Host ("  Hermes 编译器：{0} (HBC v{1})" -f $HermescPath, $CompilerHbcVersion)
    }

    New-Item -ItemType Directory -Path $WorkDir -Force | Out-Null

    $ResolvedAssetsDir = ""
    if (-not [string]::IsNullOrWhiteSpace($AssetsDir)) {
        $ResolvedAssetsDir = Resolve-InputPath -PathValue $AssetsDir -BaseDir $RepoRoot
        if (-not (Test-Path -LiteralPath $ResolvedAssetsDir -PathType Container)) {
            throw "指定的 -AssetsDir 目录不存在：$ResolvedAssetsDir"
        }
    }

    $BundleElapsedSec = 0.0
    if (-not $ReuseBundle) {
        if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
            throw "未找到 node 命令，请先安装 Node.js 并加入 PATH。"
        }
        $ExpoCmd = Resolve-ExpoCommand -RootDir $RepoRoot -MobileRoot $MobileDir

        [System.Environment]::SetEnvironmentVariable("NODE_ENV", "production", "Process")
        [System.Environment]::SetEnvironmentVariable("APP_VARIANT", "production", "Process")
        [System.Environment]::SetEnvironmentVariable("EXPO_NO_GIT_STATUS", "1", "Process")
        [System.Environment]::SetEnvironmentVariable("EXPO_NO_TYPESCRIPT_SETUP", "1", "Process")
        if ([string]::IsNullOrWhiteSpace($OriginalEnv["T3CODE_IOS_PERSONAL_TEAM"])) {
            [System.Environment]::SetEnvironmentVariable("T3CODE_IOS_PERSONAL_TEAM", "1", "Process")
        }
        if ([string]::IsNullOrWhiteSpace($OriginalEnv["T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID"])) {
            [System.Environment]::SetEnvironmentVariable("T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID", $BaseBundleId, "Process")
        }
        $NodeOptions = $OriginalEnv["NODE_OPTIONS"]
        if ([string]::IsNullOrWhiteSpace($NodeOptions)) {
            $NodeOptions = "--max-old-space-size=6144"
        } elseif ($NodeOptions -notmatch "--max-old-space-size") {
            $NodeOptions = "$NodeOptions --max-old-space-size=6144"
        }
        [System.Environment]::SetEnvironmentVariable("NODE_OPTIONS", $NodeOptions, "Process")

        $RawBundlePath = Join-Path $WorkDir "main.raw.jsbundle"
        $StagingDir = Join-Path $WorkDir "staging"
        New-Item -ItemType Directory -Path $StagingDir -Force | Out-Null

        # Match react-native-xcode.sh Release flags: Hermes does not need JS minification and disabling it speeds up Metro.
        $ExpoArgs = @(
            "export:embed",
            "--entry-file", "index.ts",
            "--platform", "ios",
            "--dev", "false",
            "--minify", "false",
            "--bundle-output", $RawBundlePath,
            "--assets-dest", $StagingDir
        )
        if ($ResetCache) {
            $ExpoArgs += "--reset-cache"
        }

        Write-Host "[1/3] 正在通过 expo export:embed 导出 iOS JS bundle 与资源..." -ForegroundColor Cyan
        $BundleTimer = [System.Diagnostics.Stopwatch]::StartNew()
        $SawDoneWriting = $false
        $ExpoExitCode = 0
        Push-Location $MobileDir
        try {
            $PrevEap = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            try {
                & $ExpoCmd @ExpoArgs 2>&1 | ForEach-Object {
                    $Line = $_.ToString()
                    Write-Host $Line
                    if ($Line -match "Done writing bundle output") {
                        $SawDoneWriting = $true
                    }
                }
                $ExpoExitCode = $LASTEXITCODE
            } finally {
                $ErrorActionPreference = $PrevEap
            }
        } finally {
            Pop-Location
        }
        if ($ExpoExitCode -ne 0) {
            $ExportedAssetsCandidate = Join-Path $StagingDir "assets"
            $BundleWritten = (Test-Path -LiteralPath $RawBundlePath -PathType Leaf) -and ((Get-Item -LiteralPath $RawBundlePath).Length -gt 1MB)
            $AssetsWritten = (Test-Path -LiteralPath $ExportedAssetsCandidate -PathType Container) -and (@(Get-ChildItem -LiteralPath $ExportedAssetsCandidate -Recurse -File -ErrorAction SilentlyContinue).Count -gt 0)
            # Node 24 on Windows can hit 0xC0000005 during native addon teardown after Expo forcefully exits.
            if ($ExpoExitCode -eq -1073741819 -and $SawDoneWriting -and $BundleWritten -and $AssetsWritten) {
                Write-Host "  [提示] Metro 与资源已完整写入，忽略 Windows 进程强制退出收尾码 (-1073741819)，继续由 hermesc 严格校验。" -ForegroundColor Yellow
            } else {
                throw "expo export:embed 执行失败，退出码：$ExpoExitCode"
            }
        }
        $BundleTimer.Stop()
        $BundleElapsedSec = $BundleTimer.Elapsed.TotalSeconds

        if (-not (Test-Path -LiteralPath $RawBundlePath -PathType Leaf)) {
            throw "expo export:embed 完成但未生成 bundle 文件：$RawBundlePath"
        }

        $ResolvedInputBundle = $RawBundlePath
        if ([string]::IsNullOrWhiteSpace($ResolvedAssetsDir)) {
            $ExportedAssets = Join-Path $StagingDir "assets"
            if (-not (Test-Path -LiteralPath $ExportedAssets -PathType Container)) {
                throw "expo export:embed 完成但未生成预期的 assets 目录：$ExportedAssets"
            }
            $ResolvedAssetsDir = $ExportedAssets
        }

        $RawSizeMb = (Get-Item -LiteralPath $RawBundlePath).Length / 1MB
        Write-Host ("  导出完成（{0:N1} 秒，原始 bundle {1:N2} MB）" -f $BundleElapsedSec, $RawSizeMb) -ForegroundColor Green
    } else {
        Write-Host "[1/3] 已跳过 Metro 导出，使用指定 bundle：$ResolvedInputBundle" -ForegroundColor Yellow
    }

    Send-BuildProgress 65 "准备编译 Hermes 字节码"
    $FinalHbcPath = $ResolvedInputBundle
    $HermesElapsedSec = 0.0
    if (-not (Test-IsHermesBytecode -FilePath $ResolvedInputBundle)) {
        if ([string]::IsNullOrWhiteSpace($HermescPath)) {
            $HermescPath = Resolve-HermescPath -RootDir $RepoRoot -MobileRoot $MobileDir
        }
        $CompiledHbcPath = Join-Path $WorkDir "main.jsbundle"
        Write-Host "[2/3] 正在用 hermesc.exe 编译 Hermes 字节码（-emit-binary -O）..." -ForegroundColor Cyan
        $HermesTimer = [System.Diagnostics.Stopwatch]::StartNew()
        & $HermescPath -emit-binary -max-diagnostic-width=80 -O -out $CompiledHbcPath $ResolvedInputBundle
        if ($LASTEXITCODE -ne 0) {
            throw "hermesc.exe 编译失败，退出码：$LASTEXITCODE"
        }
        $HermesTimer.Stop()
        $HermesElapsedSec = $HermesTimer.Elapsed.TotalSeconds

        if (-not (Test-Path -LiteralPath $CompiledHbcPath -PathType Leaf)) {
            throw "hermesc.exe 完成但未输出字节码文件：$CompiledHbcPath"
        }
        $FinalHbcPath = $CompiledHbcPath
        $HbcSizeMb = (Get-Item -LiteralPath $FinalHbcPath).Length / 1MB
        Write-Host ("  Hermes 编译完成（{0:N1} 秒，HBC {1:N2} MB）" -f $HermesElapsedSec, $HbcSizeMb) -ForegroundColor Green
    } else {
        Write-Host "[2/3] 检测到 bundle 已是 Hermes 字节码，跳过 hermesc 编译。" -ForegroundColor DarkGray
    }

    Send-BuildProgress 85 "重打包并校验 IPA"
    Write-Host "[3/3] 正在流式重打包并校验输出 IPA..." -ForegroundColor Cyan
    $RepackArgs = @(
        $RepackPy,
        "--base-ipa", $ResolvedBaseIpa,
        "--bundle", $FinalHbcPath,
        "--out-ipa", $ResolvedOutIpa
    )
    if (-not [string]::IsNullOrWhiteSpace($ResolvedAssetsDir)) {
        $RepackArgs += @("--assets-dir", $ResolvedAssetsDir)
    }
    if (-not [string]::IsNullOrWhiteSpace($ResolvedVersion)) {
        $RepackArgs += @("--version", $ResolvedVersion)
    }

    $RepackTimer = [System.Diagnostics.Stopwatch]::StartNew()
    & python @RepackArgs
    if ($LASTEXITCODE -ne 0) {
        throw "repack-ios-ipa.py 重打包或校验失败，退出码：$LASTEXITCODE"
    }
    $RepackTimer.Stop()
    $TotalTimer.Stop()

    $OutItem = Get-Item -LiteralPath $ResolvedOutIpa
    Write-Host ""
    Write-Host ("[完成] 微光 iOS 重打包成功：{0}" -f $OutItem.FullName) -ForegroundColor Green
    Write-Host ("  文件大小：{0:N2} MB | 总耗时：{1:N1} 秒（Metro {2:N1}s + Hermes {3:N1}s + ZIP {4:N1}s）" -f ($OutItem.Length / 1MB), $TotalTimer.Elapsed.TotalSeconds, $BundleElapsedSec, $HermesElapsedSec, $RepackTimer.Elapsed.TotalSeconds)
    Write-Host "  提示：直接将该 .ipa 导入 SideStore / AltStore / Sideloadly 侧载即可。" -ForegroundColor DarkGray
    Send-BuildProgress 100 "打包完成" "succeeded"
} catch {
    Send-BuildProgress $BuildProgressPercent "打包失败" "failed"
    throw
} finally {
    foreach ($Key in $EnvKeysToRestore) {
        [System.Environment]::SetEnvironmentVariable($Key, $OriginalEnv[$Key], "Process")
    }

    if (-not $KeepTemp -and -not [string]::IsNullOrWhiteSpace($WorkDir) -and (Test-Path -LiteralPath $WorkDir)) {
        try {
            Remove-Item -LiteralPath $WorkDir -Recurse -Force -ErrorAction Stop
            if (-not [string]::IsNullOrWhiteSpace($ResolvedTempRoot) -and (Test-Path -LiteralPath $ResolvedTempRoot)) {
                $Remaining = @(Get-ChildItem -LiteralPath $ResolvedTempRoot -Force -ErrorAction SilentlyContinue)
                if ($Remaining.Count -eq 0) {
                    Remove-Item -LiteralPath $ResolvedTempRoot -Force -ErrorAction SilentlyContinue
                }
            }
        } catch {
            Write-Warning "清理临时目录失败：$WorkDir ($($_.Exception.Message))"
        }
    }
}
