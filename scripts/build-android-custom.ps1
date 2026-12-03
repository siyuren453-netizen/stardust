#requires -Version 5.1
<#
.SYNOPSIS
    在 Windows 本机直接编译并签名「微光」(Glimmer) Android Release APK。
.DESCRIPTION
    自动接入本机 D:\ai\tools\（jdk21 / android-sdk / gradle-home），复用与云端一致的
    expo prebuild + Gradle :app:assembleRelease + zipalign(16KB) + apksigner(v1/v2/v3) 流水线，
    并自动递增本地构建版本号（T3CODE_MOBILE_VERSION / T3CODE_ANDROID_VERSION_CODE）。

    常用参数：
      -PackageId       Android 包名，默认 com.siyu.glimmer
      -Version         显式指定 versionName（默认从 GLIMMER_CHANGELOG.md 读取最新版本号，未找到时回退为 2.5.<BuildNumber>）
      -VersionCode     显式指定 versionCode（默认按版本号换算，如 v2.5.0 -> 20600、v2.5.1 -> 20601；无法换算时回退为 20600 + BuildNumber）
      -Abi             arm64-v8a（默认，包体小且快）或 universal（arm64-v8a + armeabi-v7a）
      -OutApk          输出 APK 路径（默认 D:\ai\releases\Glimmer\Glimmer-Android-v<版本号>.apk）
      -KeystorePath    固定签名 keystore 路径（可选；默认自动复用 $env:USERPROFILE\.stardust-custom\glimmer-android-release.keystore，首次自动生成并持久化以便以后无缝覆盖升级）
      -KeyAlias        keystore 别名，默认 glimmer
      -Clean           忽略指纹并完整重新生成原生工程
      -SkipPrebuild    旧参数，只有原生指纹一致时才复用工程（默认行为）
      -CleanAndroid    编译完成后删除 apps/mobile/android 生成目录（默认保留以便下次增量加速）
#>
[CmdletBinding()]
param(
    [string]$PackageId = "com.siyu.glimmer",

    [string]$Version = "",

    [int]$VersionCode = 0,

    [ValidateSet("arm64-v8a", "universal")]
    [string]$Abi = "arm64-v8a",

    [string]$OutApk = "",

    [string]$JavaHome = "",

    [string]$AndroidSdk = "",

    [string]$GradleHome = "",

    [string]$KeystorePath = "",

    [string]$KeyAlias = "glimmer",

    [switch]$SkipPrebuild,

    [switch]$Clean,

    [switch]$SkipGradle,

    [switch]$CleanAndroid
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$TotalTimer = [System.Diagnostics.Stopwatch]::StartNew()
$RepoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "..")).Path
$MobileDir = Join-Path $RepoRoot "apps\mobile"
$AndroidDir = Join-Path $MobileDir "android"
$CustomHomeDir = Join-Path $env:USERPROFILE ".stardust-custom"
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
            "--job-id=$BuildProgressJobId", "--project=Glimmer", "--platform=android",
            "--version=$BuildProgressVersion", "--stage=$Stage", "--percent=$Percent",
            "--status=$Status", "--started-at-ms=$BuildProgressStartedAt", "--pid=$PID"
        )
        if ($Status -eq "failed") { $ReportArgs += "--error=请查看 Android 打包日志。" }
        & $Node.Source @ReportArgs *> $null
    } catch {
        # 上报失败不影响打包。
    }
}

function Resolve-ToolDir {
    param(
        [string]$Explicit,
        [string[]]$EnvNames,
        [string[]]$Defaults,
        [string]$Label
    )
    if (-not [string]::IsNullOrWhiteSpace($Explicit)) {
        if (-not (Test-Path -LiteralPath $Explicit -PathType Container)) {
            throw "指定的 $Label 目录不存在：$Explicit"
        }
        return (Resolve-Path -LiteralPath $Explicit).Path
    }
    foreach ($EnvName in $EnvNames) {
        $Val = [System.Environment]::GetEnvironmentVariable($EnvName, "Process")
        if ([string]::IsNullOrWhiteSpace($Val)) {
            $Val = [System.Environment]::GetEnvironmentVariable($EnvName, "User")
        }
        if ([string]::IsNullOrWhiteSpace($Val)) {
            $Val = [System.Environment]::GetEnvironmentVariable($EnvName, "Machine")
        }
        if (-not [string]::IsNullOrWhiteSpace($Val) -and (Test-Path -LiteralPath $Val -PathType Container)) {
            return (Resolve-Path -LiteralPath $Val).Path
        }
    }
    foreach ($DefaultPath in $Defaults) {
        if (Test-Path -LiteralPath $DefaultPath -PathType Container) {
            return (Resolve-Path -LiteralPath $DefaultPath).Path
        }
    }
    throw "未找到 $Label 目录，请通过参数或环境变量指定。"
}

function Resolve-BuildNumber {
    param([string]$HomeDir)
    if (-not (Test-Path -LiteralPath $HomeDir -PathType Container)) {
        New-Item -ItemType Directory -Path $HomeDir -Force | Out-Null
    }
    $CounterFile = Join-Path $HomeDir "android-local-build-number.txt"
    $NextNumber = 100
    if (Test-Path -LiteralPath $CounterFile -PathType Leaf) {
        $Raw = (Get-Content -LiteralPath $CounterFile -Raw -ErrorAction SilentlyContinue)
        $Parsed = 0
        if ($null -ne $Raw -and [int]::TryParse($Raw.Trim(), [ref]$Parsed) -and $Parsed -ge 1) {
            $NextNumber = $Parsed + 1
        }
    }
    Set-Content -LiteralPath $CounterFile -Value ([string]$NextNumber) -NoNewline -Encoding ASCII
    return $NextNumber
}

function Resolve-ExpoCommand {
    param([string]$RootDir, [string]$MobileRoot)
    foreach ($Candidate in @(
        (Join-Path $MobileRoot "node_modules\.bin\expo.cmd"),
        (Join-Path $RootDir "node_modules\.bin\expo.cmd")
    )) {
        if (Test-Path -LiteralPath $Candidate -PathType Leaf) {
            return $Candidate
        }
    }
    $Cmd = Get-Command expo.cmd -ErrorAction SilentlyContinue
    if ($null -ne $Cmd) { return $Cmd.Source }
    throw "未找到 expo.cmd，请先在仓库目录安装依赖。"
}

function Get-AndroidNativeFingerprint {
    $Entries = @("packageId=$PackageId", "abi=$Abi")
    $Files = @(
        Get-ChildItem -LiteralPath $MobileDir -Filter "app.config.*" -File
        foreach ($RelativePath in @(
            "apps/mobile/package.json", "apps/mobile/fingerprint.config.js", "apps/mobile/eas.json",
            "pnpm-lock.yaml", "pnpm-workspace.yaml", ".env", ".env.local",
            "scripts/lib/brand-assets.ts", "scripts/lib/public-config.ts", "scripts/build-android-custom.ps1",
            "assets/prod/black-universal-1024.png", "assets/prod/black-ios-1024.png",
            "apps/mobile/android/build.gradle", "apps/mobile/android/settings.gradle",
            "apps/mobile/android/gradle.properties", "apps/mobile/android/gradlew", "apps/mobile/android/gradlew.bat"
        )) {
            $InputPath = Join-Path $RepoRoot $RelativePath
            if (Test-Path -LiteralPath $InputPath -PathType Leaf) { Get-Item -LiteralPath $InputPath -Force }
        }
        foreach ($RelativeDir in @(
            "assets", "plugins", "modules", "deps", "android/app/src", "android/gradle", "android/buildSrc"
        )) {
            $InputDir = Join-Path $MobileDir $RelativeDir
            if (Test-Path -LiteralPath $InputDir -PathType Container) {
                Get-ChildItem -LiteralPath $InputDir -Recurse -File -Force |
                    Where-Object { $_.FullName -notmatch '[\\/](node_modules|build|\.gradle|\.cxx)[\\/]' }
            }
        }
    )
    foreach ($File in ($Files | Sort-Object FullName -Unique)) {
        $Relative = $File.FullName.Substring($RepoRoot.Length + 1).Replace('\', '/')
        $Entries += "$Relative=$((Get-FileHash -LiteralPath $File.FullName -Algorithm SHA256).Hash)"
    }
    foreach ($Key in @("APP_VARIANT", "MOBILE_VERSION_POLICY", "T3_SHOWCASE_CAPTURE_BUILD", "T3CODE_IOS_PERSONAL_TEAM", "T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID")) {
        $Entries += "$Key=$([Environment]::GetEnvironmentVariable($Key, 'Process'))"
    }
    $AppGradle = Join-Path $AndroidDir "app\build.gradle"
    if (Test-Path -LiteralPath $AppGradle -PathType Leaf) {
        $Text = [IO.File]::ReadAllText($AppGradle)
        $Entries += ($Text -creplace '(?m)^([ \t]*version(?:Code|Name)[ \t]+).*$', '$1')
    }
    $Hasher = [System.Security.Cryptography.SHA256]::Create()
    try {
        $Bytes = [Text.Encoding]::UTF8.GetBytes(($Entries -join "`n"))
        return ([BitConverter]::ToString($Hasher.ComputeHash($Bytes))).Replace("-", "").ToLowerInvariant()
    } finally {
        $Hasher.Dispose()
    }
}

function Set-AndroidGradleVersion {
    $AppGradlePath = Join-Path $AndroidDir "app\build.gradle"
    $Raw = [IO.File]::ReadAllText($AppGradlePath)
    $CodePattern = '(?m)^([ \t]*versionCode[ \t]+)\d+[ \t]*(?=\r?$)'
    $NamePattern = '(?m)^([ \t]*versionName[ \t]+)(["''])[^"'']*\2[ \t]*(?=\r?$)'
    if ([regex]::Matches($Raw, $CodePattern).Count -ne 1 -or [regex]::Matches($Raw, $NamePattern).Count -ne 1) {
        throw "无法唯一定位 app/build.gradle 中的 versionCode 与 versionName。"
    }
    $Updated = $Raw -creplace $CodePattern, ('${1}' + $ResolvedVersionCode)
    $Updated = $Updated -creplace $NamePattern, ('${1}"' + $ResolvedVersion + '"')
    if ($Updated -cne $Raw) {
        [IO.File]::WriteAllText($AppGradlePath, $Updated, (New-Object Text.UTF8Encoding($false)))
    }
}

function Resolve-LatestChangelogVersion {
    param([string]$ChangelogPath)
    if (-not (Test-Path -LiteralPath $ChangelogPath -PathType Leaf)) {
        return ""
    }
    foreach ($Line in [System.IO.File]::ReadAllLines($ChangelogPath, [System.Text.Encoding]::UTF8)) {
        if ($Line -match '^##\s+v?([0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?)\b') {
            return $Matches[1]
        }
    }
    return ""
}

function Resolve-AndroidVersionCode {
    param([string]$VersionText)
    if ([string]::IsNullOrWhiteSpace($VersionText)) {
        return 0
    }
    $Normalized = $VersionText.Trim().TrimStart('v', 'V')
    if ($Normalized -match '^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$') {
        $Major = [int]$Matches[1]
        $Minor = [int]$Matches[2]
        $Patch = [int]$Matches[3]
        # v2.4.100+ 已占用 20500..20599，因此 v2.5.0+ 将 minor 顺延 +1（2.5.0 -> 20600，2.5.1 -> 20601）。
        $ShiftedMinor = if ($Major -gt 2 -or ($Major -eq 2 -and $Minor -ge 5)) { $Minor + 1 } else { $Minor }
        $Code = $Major * 10000 + $ShiftedMinor * 100 + $Patch
        if ($Code -gt 0) {
            return $Code
        }
    }
    return 0
}

function Assert-ApkBadgingVersion {
    param(
        [Parameter(Mandatory = $true)]
        [string]$ApkPath,
        [Parameter(Mandatory = $true)]
        [string]$Aapt2Bin,
        [Parameter(Mandatory = $true)]
        [string]$ExpectedVersionName,
        [Parameter(Mandatory = $true)]
        [int]$ExpectedVersionCode,
        [string]$ExpectedPackageId = "",
        [switch]$ReusedExistingApk
    )
    if (-not (Test-Path -LiteralPath $ApkPath -PathType Leaf)) {
        throw "待校验的 APK 不存在：$ApkPath"
    }
    if (-not (Test-Path -LiteralPath $Aapt2Bin -PathType Leaf)) {
        throw "未找到 aapt2 工具，无法校验 APK 版本：$Aapt2Bin"
    }
    $PrevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $BadgingLines = @(& $Aapt2Bin dump badging $ApkPath 2>&1)
        $BadgingExit = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $PrevEap
    }
    $BadgingText = ($BadgingLines | Out-String).Trim()
    if ($BadgingExit -ne 0) {
        throw "aapt2 dump badging 校验失败（退出码 $BadgingExit）：$BadgingText"
    }
    $PackageLine = (
        $BadgingLines |
            ForEach-Object { [string]$_ } |
            Where-Object { $_ -match '^package:\s' } |
            Select-Object -First 1
    )
    if ([string]::IsNullOrWhiteSpace($PackageLine)) {
        throw "无法从 aapt2 dump badging 输出中解析 package 元数据：$BadgingText"
    }
    $ActualPackageName = if ($PackageLine -match "\bname='([^']*)'") { $Matches[1] } else { "" }
    $ActualVersionCodeText = if ($PackageLine -match "\bversionCode='(\d+)'") { $Matches[1] } else { "" }
    $ActualVersionName = if ($PackageLine -match "\bversionName='([^']*)'") { $Matches[1] } else { "" }
    if ([string]::IsNullOrWhiteSpace($ActualVersionCodeText) -or [string]::IsNullOrWhiteSpace($ActualVersionName)) {
        throw "无法从 APK 元数据解析 versionName/versionCode：$PackageLine"
    }
    $ActualVersionCode = [int]$ActualVersionCodeText
    $Mismatches = @()
    if (-not [string]::IsNullOrWhiteSpace($ExpectedPackageId) -and $ActualPackageName -cne $ExpectedPackageId) {
        $Mismatches += "package='$ActualPackageName'（期望 '$ExpectedPackageId'）"
    }
    if ($ActualVersionName -cne $ExpectedVersionName) {
        $Mismatches += "versionName='$ActualVersionName'（期望 '$ExpectedVersionName'）"
    }
    if ($ActualVersionCode -ne $ExpectedVersionCode) {
        $Mismatches += "versionCode='$ActualVersionCode'（期望 '$ExpectedVersionCode'）"
    }
    if ($Mismatches.Count -gt 0) {
        $ContextHint = if ($ReusedExistingApk) {
            "跳过 Gradle 编译复用已有 APK（-SkipGradle）时版本校验失败，严禁把旧包改名交付（请去掉 -SkipGradle 重新编译）。"
        } else {
            "APK 内部版本元数据与目标版本不一致，已拒绝交付。"
        }
        throw "$ContextHint APK=$ApkPath；差异：$($Mismatches -join '，')"
    }
    $SummaryLines = @($BadgingLines | ForEach-Object { [string]$_ } | Select-Object -First 3)
    return [pscustomobject]@{
        PackageName = $ActualPackageName
        VersionName = $ActualVersionName
        VersionCode = $ActualVersionCode
        Summary     = ($SummaryLines -join [Environment]::NewLine).Trim()
    }
}

function Resolve-AndroidSigningConfig {
    param(
        [string]$KeystorePath,
        [Parameter(Mandatory = $true)]
        [string]$KeyAlias,
        [Parameter(Mandatory = $true)]
        [string]$CustomHomeDir,
        [Parameter(Mandatory = $true)]
        [string]$KeytoolBin
    )
    if (-not [string]::IsNullOrWhiteSpace($KeystorePath)) {
        if (-not (Test-Path -LiteralPath $KeystorePath -PathType Leaf)) {
            throw "指定的固定签名 keystore 文件不存在：$KeystorePath"
        }
        $ResolvedKeystore = (Resolve-Path -LiteralPath $KeystorePath).Path
        $KsPass = [System.Environment]::GetEnvironmentVariable("GLIMMER_ANDROID_KEYSTORE_PASSWORD", "Process")
        $KPass = [System.Environment]::GetEnvironmentVariable("GLIMMER_ANDROID_KEY_PASSWORD", "Process")
        if ([string]::IsNullOrWhiteSpace($KsPass) -or [string]::IsNullOrWhiteSpace($KPass)) {
            throw "使用固定 keystore 时请通过环境变量 GLIMMER_ANDROID_KEYSTORE_PASSWORD 与 GLIMMER_ANDROID_KEY_PASSWORD 提供口令。"
        }
        return [pscustomobject]@{
            KeystorePath    = $ResolvedKeystore
            KeyAlias        = $KeyAlias
            StorePassword   = $KsPass
            KeyPassword     = $KPass
            ModeDescription = "指定固定证书 ($ResolvedKeystore)"
        }
    }

    if (-not (Test-Path -LiteralPath $CustomHomeDir -PathType Container)) {
        New-Item -ItemType Directory -Path $CustomHomeDir -Force | Out-Null
    }
    $DefaultLocalKeystore = Join-Path $CustomHomeDir "glimmer-android-release.keystore"
    $DefaultLocalPassFile = Join-Path $CustomHomeDir "glimmer-android-release.pass"
    $HasKeystore = Test-Path -LiteralPath $DefaultLocalKeystore
    $HasPassFile = Test-Path -LiteralPath $DefaultLocalPassFile -PathType Leaf

    if ($HasKeystore) {
        if (-not (Test-Path -LiteralPath $DefaultLocalKeystore -PathType Leaf)) {
            throw "本机持久化签名 keystore 路径不是有效文件：$DefaultLocalKeystore"
        }
        if (-not $HasPassFile) {
            throw "检测到本机持久化签名 keystore 已存在（$DefaultLocalKeystore），但口令文件缺失（$DefaultLocalPassFile）。严禁静默覆盖已有 keystore 以免签名变更导致无法覆盖安装；请恢复口令文件，或通过 -KeystorePath 配合环境变量 GLIMMER_ANDROID_KEYSTORE_PASSWORD / GLIMMER_ANDROID_KEY_PASSWORD 指定证书。"
        }
        $SavedPassRaw = Get-Content -LiteralPath $DefaultLocalPassFile -Raw
        $SavedPass = if ($null -eq $SavedPassRaw) { "" } else { $SavedPassRaw.Trim() }
        if ([string]::IsNullOrWhiteSpace($SavedPass)) {
            throw "本地固定签名口令文件为空（$DefaultLocalPassFile），已拒绝覆盖已有 keystore（$DefaultLocalKeystore）。"
        }
        return [pscustomobject]@{
            KeystorePath    = $DefaultLocalKeystore
            KeyAlias        = $KeyAlias
            StorePassword   = $SavedPass
            KeyPassword     = $SavedPass
            ModeDescription = "复用本机持久化固定证书 ($DefaultLocalKeystore)"
        }
    }

    if ($HasPassFile) {
        throw "检测到本机签名口令文件已存在（$DefaultLocalPassFile），但对应的 keystore 文件缺失（$DefaultLocalKeystore）。请先恢复原 keystore 文件后再构建，避免签名变更导致无法覆盖安装。"
    }

    if (-not (Test-Path -LiteralPath $KeytoolBin -PathType Leaf)) {
        throw "未找到 keytool，无法生成本机固定签名证书：$KeytoolBin"
    }

    $RngBytes = New-Object byte[] 24
    $Rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $Rng.GetBytes($RngBytes)
    $Rng.Dispose()
    $FixedPass = -join ($RngBytes | ForEach-Object { $_.ToString("x2") })

    $PrevStorePass = [System.Environment]::GetEnvironmentVariable("SIGN_KEYSTORE_PASSWORD", "Process")
    $PrevKeyPass = [System.Environment]::GetEnvironmentVariable("SIGN_KEY_PASSWORD", "Process")
    $PrevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        [System.Environment]::SetEnvironmentVariable("SIGN_KEYSTORE_PASSWORD", $FixedPass, "Process")
        [System.Environment]::SetEnvironmentVariable("SIGN_KEY_PASSWORD", $FixedPass, "Process")
        & $KeytoolBin -genkeypair `
            -storetype PKCS12 `
            -keystore $DefaultLocalKeystore `
            -alias $KeyAlias `
            -keyalg RSA `
            -keysize 2048 `
            -validity 10000 `
            -storepass:env SIGN_KEYSTORE_PASSWORD `
            -keypass:env SIGN_KEY_PASSWORD `
            -dname "CN=Glimmer, OU=Mobile, O=Glimmer, L=Local, S=Local, C=CN" 2>&1 | Out-Null
        $KeytoolExit = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $PrevEap
        [System.Environment]::SetEnvironmentVariable("SIGN_KEYSTORE_PASSWORD", $PrevStorePass, "Process")
        [System.Environment]::SetEnvironmentVariable("SIGN_KEY_PASSWORD", $PrevKeyPass, "Process")
    }
    if ($KeytoolExit -ne 0) {
        throw "生成本机固定签名证书失败，退出码：$KeytoolExit"
    }
    Set-Content -LiteralPath $DefaultLocalPassFile -Value $FixedPass -NoNewline -Encoding ASCII
    return [pscustomobject]@{
        KeystorePath    = $DefaultLocalKeystore
        KeyAlias        = $KeyAlias
        StorePassword   = $FixedPass
        KeyPassword     = $FixedPass
        ModeDescription = "首次生成并持久化本机固定证书 ($DefaultLocalKeystore)"
    }
}

$BuildNumber = $null
$GetFallbackBuildNumber = {
    if ($null -eq $BuildNumber) {
        $BuildNumber = Resolve-BuildNumber -HomeDir $CustomHomeDir
    }
    return $BuildNumber
}

$ResolvedVersion = if (-not [string]::IsNullOrWhiteSpace($Version)) {
    $Version.Trim().TrimStart('v', 'V')
} else {
    $LatestVersion = Resolve-LatestChangelogVersion -ChangelogPath (Join-Path $RepoRoot "GLIMMER_CHANGELOG.md")
    if (-not [string]::IsNullOrWhiteSpace($LatestVersion)) {
        $LatestVersion
    } else {
        "2.5.$(& $GetFallbackBuildNumber)"
    }
}
$ResolvedVersionCode = if ($VersionCode -gt 0) {
    $VersionCode
} else {
    $ComputedCode = Resolve-AndroidVersionCode -VersionText $ResolvedVersion
    if ($ComputedCode -gt 0) {
        $ComputedCode
    } else {
        20600 + (& $GetFallbackBuildNumber)
    }
}
$AndroidAbis = if ($Abi -eq "universal") { "armeabi-v7a,arm64-v8a" } else { "arm64-v8a" }
$ResolvedOutApk = if (-not [string]::IsNullOrWhiteSpace($OutApk)) {
    if ([System.IO.Path]::IsPathRooted($OutApk)) { $OutApk } else { [System.IO.Path]::GetFullPath((Join-Path $RepoRoot $OutApk)) }
} else {
    Join-Path "D:\ai\releases\Glimmer" ("Glimmer-Android-v{0}.apk" -f $ResolvedVersion)
}

$WorkDir = Join-Path (Split-Path -Path $RepoRoot -Parent) ("tmp-android-apk-" + $PID)

$EnvKeys = @(
    "PATH", "JAVA_HOME", "ANDROID_HOME", "ANDROID_SDK_ROOT", "GRADLE_USER_HOME",
    "APP_VARIANT", "NODE_ENV", "EXPO_NO_GIT_STATUS", "NODE_OPTIONS",
    "T3CODE_ANDROID_CUSTOM_PACKAGE_ID", "T3CODE_MOBILE_VERSION", "T3CODE_ANDROID_VERSION_CODE",
    "ORG_GRADLE_PROJECT_reactNativeArchitectures", "SIGN_KEYSTORE_PASSWORD", "SIGN_KEY_PASSWORD"
)
$OriginalEnv = @{}
foreach ($Key in $EnvKeys) {
    $OriginalEnv[$Key] = [System.Environment]::GetEnvironmentVariable($Key, "Process")
}

try {
    $BuildProgressVersion = $ResolvedVersion
    Send-BuildProgress 5 "检查构建工具"
    if (-not (Test-Path -LiteralPath $MobileDir -PathType Container)) {
        throw "未找到移动端目录：$MobileDir"
    }
    if ($PackageId -notmatch '^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)+$') {
        throw "无效的 Android 包名：$PackageId"
    }
    $ResolvedJavaHome = Resolve-ToolDir -Explicit $JavaHome -EnvNames @("JAVA_HOME") -Defaults @("D:\ai\tools\jdk21", "D:\ai\tools\jdk17") -Label "JDK"
    $ResolvedAndroidSdk = Resolve-ToolDir -Explicit $AndroidSdk -EnvNames @("ANDROID_HOME", "ANDROID_SDK_ROOT") -Defaults @("D:\ai\tools\android-sdk", "$env:LOCALAPPDATA\Android\Sdk") -Label "Android SDK"
    $ResolvedGradleHome = ""
    if (-not [string]::IsNullOrWhiteSpace($GradleHome)) {
        $ResolvedGradleHome = $GradleHome
    } elseif (Test-Path -LiteralPath "D:\ai\tools\gradle-home" -PathType Container) {
        $ResolvedGradleHome = "D:\ai\tools\gradle-home"
    }
    $UserPath = [System.Environment]::GetEnvironmentVariable("Path", "User")
    $MachinePath = [System.Environment]::GetEnvironmentVariable("Path", "Machine")
    $PathParts = @(
        (Join-Path $ResolvedJavaHome "bin"),
        (Join-Path $ResolvedAndroidSdk "platform-tools"),
        (Join-Path $MobileDir "node_modules\.bin"),
        (Join-Path $RepoRoot "node_modules\.bin")
    )
    if (-not [string]::IsNullOrWhiteSpace($UserPath)) { $PathParts += $UserPath }
    if (-not [string]::IsNullOrWhiteSpace($MachinePath)) { $PathParts += $MachinePath }
    [System.Environment]::SetEnvironmentVariable("PATH", ($PathParts -join ";"), "Process")
    [System.Environment]::SetEnvironmentVariable("JAVA_HOME", $ResolvedJavaHome, "Process")
    [System.Environment]::SetEnvironmentVariable("ANDROID_HOME", $ResolvedAndroidSdk, "Process")
    [System.Environment]::SetEnvironmentVariable("ANDROID_SDK_ROOT", $ResolvedAndroidSdk, "Process")
    if (-not [string]::IsNullOrWhiteSpace($ResolvedGradleHome)) {
        [System.Environment]::SetEnvironmentVariable("GRADLE_USER_HOME", $ResolvedGradleHome, "Process")
    }
    [System.Environment]::SetEnvironmentVariable("APP_VARIANT", "production", "Process")
    [System.Environment]::SetEnvironmentVariable("EXPO_NO_GIT_STATUS", "1", "Process")
    [System.Environment]::SetEnvironmentVariable("NODE_OPTIONS", "--max-old-space-size=6144", "Process")
    [System.Environment]::SetEnvironmentVariable("T3CODE_ANDROID_CUSTOM_PACKAGE_ID", $PackageId, "Process")
    [System.Environment]::SetEnvironmentVariable("T3CODE_MOBILE_VERSION", $ResolvedVersion, "Process")
    [System.Environment]::SetEnvironmentVariable("T3CODE_ANDROID_VERSION_CODE", ([string]$ResolvedVersionCode), "Process")
    [System.Environment]::SetEnvironmentVariable("ORG_GRADLE_PROJECT_reactNativeArchitectures", $AndroidAbis, "Process")

    Write-Host "[微光 Android 本地构建] 参数确认：" -ForegroundColor Cyan
    Write-Host "  包名：$PackageId | 版本：$ResolvedVersion (versionCode=$ResolvedVersionCode)"
    Write-Host "  架构：$AndroidAbis ($Abi)"
    Write-Host "  JDK ：$ResolvedJavaHome"
    Write-Host "  SDK ：$ResolvedAndroidSdk"
    if (-not [string]::IsNullOrWhiteSpace($ResolvedGradleHome)) {
        Write-Host "  Gradle 缓存：$ResolvedGradleHome"
    }
    Write-Host "  输出 APK：$ResolvedOutApk"

    $FingerprintPath = Join-Path $AndroidDir ".native-fingerprint.sha256"
    $SavedFingerprint = if (Test-Path -LiteralPath $FingerprintPath -PathType Leaf) {
        [IO.File]::ReadAllText($FingerprintPath).Trim()
    } else { "" }
    $NeedsPrebuild = $Clean -or ($SavedFingerprint -cne (Get-AndroidNativeFingerprint))
    if ($NeedsPrebuild) {
        if ($SkipGradle) { throw "原生工程需要重新生成，无法使用 -SkipGradle 复用旧 APK。" }
        if ($SkipPrebuild) { Write-Host "原生指纹已变更，重新生成工程。" -ForegroundColor Yellow }
        Write-Host "[1/4] 正在生成 Android 工程 (expo prebuild --clean --platform android)..." -ForegroundColor Cyan
        $ExpoCmd = Resolve-ExpoCommand -RootDir $RepoRoot -MobileRoot $MobileDir
        Push-Location $MobileDir
        try {
            & $ExpoCmd prebuild --clean --platform android --no-install
            if ($LASTEXITCODE -ne 0) {
                throw "expo prebuild 失败，退出码：$LASTEXITCODE"
            }
        } finally {
            Pop-Location
        }
        Set-Content -LiteralPath $FingerprintPath -Value (Get-AndroidNativeFingerprint) -NoNewline -Encoding ASCII
    } else {
        Write-Host "[1/4] 原生指纹一致，复用 Android 工程。" -ForegroundColor Cyan
    }
    Set-AndroidGradleVersion

    Write-Host "[2/4] 正在写入 local.properties 并核对 SDK/NDK/CMake 组件..." -ForegroundColor Cyan
    $EscapedSdkDir = $ResolvedAndroidSdk.Replace("\", "\\").Replace(":", "\:")
    Set-Content -LiteralPath (Join-Path $AndroidDir "local.properties") -Value "sdk.dir=$EscapedSdkDir" -Encoding ASCII

    $WrapperPropsPath = Join-Path $AndroidDir "gradle\wrapper\gradle-wrapper.properties"
    if (Test-Path -LiteralPath $WrapperPropsPath -PathType Leaf) {
        $WrapperProps = Get-Content -LiteralPath $WrapperPropsPath -Raw
        if ($WrapperProps -match 'networkTimeout=10000\b') {
            $WrapperProps = $WrapperProps -replace 'networkTimeout=10000\b', 'networkTimeout=120000'
            Set-Content -LiteralPath $WrapperPropsPath -Value $WrapperProps -NoNewline -Encoding ASCII
        }
    }

    $BuildGradle = Get-Content -LiteralPath (Join-Path $AndroidDir "build.gradle") -Raw
    $CompileSdk = if ($BuildGradle -match "compileSdkVersion\s*=\s*(?:Integer\.parseInt\([^)]*\?:\s*['""](\d+)['""]\)|(\d+))") {
        if ($Matches[1]) { $Matches[1] } else { $Matches[2] }
    } else { "" }
    $BuildToolsVer = if ($BuildGradle -match "buildToolsVersion\s*=\s*(?:findProperty\([^)]*\)\s*\?:\s*)?['""]([0-9.]+)['""]") {
        $Matches[1]
    } else { "" }
    $NdkVer = if ($BuildGradle -match "ndkVersion\s*=\s*(?:findProperty\([^)]*\)\s*\?:\s*)?['""]([0-9.]+)['""]") {
        $Matches[1]
    } else { "" }
    Write-Host "  工程需求：compileSdk=$CompileSdk | buildTools=$BuildToolsVer | ndk=$NdkVer"

    $MissingPkgs = @()
    if (-not (Test-Path -LiteralPath (Join-Path $ResolvedAndroidSdk "cmake\3.22.1") -PathType Container)) {
        $MissingPkgs += "cmake;3.22.1"
    }
    if ($CompileSdk -and -not (Test-Path -LiteralPath (Join-Path $ResolvedAndroidSdk "platforms\android-$CompileSdk") -PathType Container)) {
        $MissingPkgs += "platforms;android-$CompileSdk"
    }
    if ($BuildToolsVer -and -not (Test-Path -LiteralPath (Join-Path $ResolvedAndroidSdk "build-tools\$BuildToolsVer") -PathType Container)) {
        $MissingPkgs += "build-tools;$BuildToolsVer"
    }
    if ($NdkVer -and -not (Test-Path -LiteralPath (Join-Path $ResolvedAndroidSdk "ndk\$NdkVer") -PathType Container)) {
        $MissingPkgs += "ndk;$NdkVer"
    }
    if ($MissingPkgs.Count -gt 0) {
        $SdkManager = Join-Path $ResolvedAndroidSdk "cmdline-tools\latest\bin\sdkmanager.bat"
        if (-not (Test-Path -LiteralPath $SdkManager -PathType Leaf)) {
            throw "缺少 Android SDK 组件（$($MissingPkgs -join ', ')），且未找到 sdkmanager.bat：$SdkManager"
        }
        Write-Host "  正在补齐缺失 SDK 组件：$($MissingPkgs -join ', ')" -ForegroundColor Yellow
        & $SdkManager "--sdk_root=$ResolvedAndroidSdk" @MissingPkgs
        if ($LASTEXITCODE -ne 0) {
            throw "sdkmanager 安装组件失败，退出码：$LASTEXITCODE"
        }
    }

    Send-BuildProgress 15 "准备编译 Android 应用"
    if ($SkipGradle) {
        Write-Host "[3/4] 跳过 Gradle 编译，复用已有 Release APK (-SkipGradle)。" -ForegroundColor Yellow
    } else {
        Write-Host "[3/4] 正在执行 Gradle :app:assembleRelease..." -ForegroundColor Cyan
    New-Item -ItemType Directory -Path $WorkDir -Force | Out-Null
    $DriveRoot = [System.IO.Path]::GetPathRoot($RepoRoot)
    $ShortCxxRoot = Join-Path $DriveRoot "c"
    New-Item -ItemType Directory -Path $ShortCxxRoot -Force | Out-Null
    $ShortCxxRootGroovy = $ShortCxxRoot.Replace("\", "/")
    $GuardDir = Join-Path $ShortCxxRoot "node-guard"
    New-Item -ItemType Directory -Path $GuardDir -Force | Out-Null
    $SyncWriteHookJs = Join-Path $GuardDir "sync-bundle-write.cjs"
    $SyncWriteHookContent = @'
const fs = require("node:fs");
const path = require("node:path");
const origWriteFile = fs.promises.writeFile;
const origCopyFile = fs.promises.copyFile;
const SYNC_EXTS = new Set([".bundle", ".map", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".ttf", ".otf", ".svg", ".json"]);
fs.promises.writeFile = function patchedWriteFile(file, data, options) {
  if (typeof file === "string" && (file.endsWith(".bundle") || file.endsWith(".packager.map") || SYNC_EXTS.has(path.extname(file).toLowerCase()))) {
    try {
      fs.writeFileSync(file, data, options);
      return Promise.resolve();
    } catch (err) {
      return Promise.reject(err);
    }
  }
  return origWriteFile.call(this, file, data, options);
};
fs.promises.copyFile = function patchedCopyFile(src, dest, mode) {
  if (typeof src === "string" && typeof dest === "string") {
    try {
      fs.copyFileSync(src, dest, mode);
      return Promise.resolve();
    } catch (err) {
      return Promise.reject(err);
    }
  }
  return origCopyFile.call(this, src, dest, mode);
};
'@
    Set-Content -LiteralPath $SyncWriteHookJs -Value $SyncWriteHookContent -Encoding ASCII
    $NodeExitGuardJs = Join-Path $GuardDir "node-win-exit-guard.cjs"
    $NodeExitGuardContent = @'
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const childArgs = process.argv.slice(2);
const syncHookPath = path.join(__dirname, "sync-bundle-write.cjs");
const isEmbed = childArgs.includes("export:embed");
const spawnArgs = isEmbed ? ["-r", syncHookPath, ...childArgs] : childArgs;
const startMs = Date.now() - 1000;
const crashed = (status) => status === 3221225477 || status === -1073741819;
let code = spawnSync(process.execPath, spawnArgs, { stdio: "inherit" }).status;
// The crash can land while assets are still copying. Gradle always passes --reset-cache; a rerun
// on the cache the first pass just warmed takes seconds and exits cleanly.
if (isEmbed && crashed(code)) {
  console.warn("[node-guard] export:embed crashed on exit; rerunning on the warm bundler cache");
  code = spawnSync(process.execPath, spawnArgs.filter((arg) => arg !== "--reset-cache"), { stdio: "inherit" }).status;
}
if (code === 0) process.exit(0);

function readTail(filePath, bytes = 256) {
  const fd = fs.openSync(filePath, "r");
  try {
    const stat = fs.fstatSync(fd);
    const len = Math.min(stat.size, bytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, stat.size - len);
    return buf.toString("utf8").trim();
  } finally {
    fs.closeSync(fd);
  }
}

function hasZeroByteFile(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return false;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (hasZeroByteFile(full)) return true;
    } else if (entry.isFile()) {
      if (fs.statSync(full).size === 0) return true;
    }
  }
  return false;
}

// Node 24 on Windows can hit 0xC0000005 during Metro teardown after writing outputs completely.
if (crashed(code)) {
  const scriptArg = childArgs[0] || "";
  const assetDir = childArgs[3] || "";
  if (scriptArg.includes("createUpdatesResources") && assetDir) {
    const manifestPath = path.join(assetDir, "app.manifest");
    try {
      const stat = fs.statSync(manifestPath);
      const raw = fs.readFileSync(manifestPath, "utf8");
      if (stat.mtimeMs >= startMs && raw.length > 100 && JSON.parse(raw)?.id) {
        process.exit(0);
      }
    } catch {}
  }
  const bundleIdx = childArgs.indexOf("--bundle-output");
  if (isEmbed && bundleIdx >= 0 && childArgs[bundleIdx + 1]) {
    const bundlePath = childArgs[bundleIdx + 1];
    const mapIdx = childArgs.indexOf("--sourcemap-output");
    const mapPath = mapIdx >= 0 ? childArgs[mapIdx + 1] : "";
    const assetsDestIdx = childArgs.indexOf("--assets-dest");
    const assetsDest = assetsDestIdx >= 0 ? childArgs[assetsDestIdx + 1] : "";
    try {
      const bStat = fs.statSync(bundlePath);
      const bTail = readTail(bundlePath);
      const bundleComplete =
        bStat.mtimeMs >= startMs &&
        bStat.size > 500000 &&
        (bTail.includes("//# sourceMappingURL=") || bTail.endsWith(");"));
      const mapOk =
        !mapPath ||
        (() => {
          const mStat = fs.statSync(mapPath);
          return mStat.mtimeMs >= startMs && mStat.size > 100000 && readTail(mapPath).endsWith("}");
        })();
      const assetsOk = !assetsDest || !hasZeroByteFile(assetsDest);
      if (bundleComplete && mapOk && assetsOk) {
        process.exit(0);
      }
    } catch {}
  }
}
process.exit(typeof code === "number" ? code : 1);
'@
    Set-Content -LiteralPath $NodeExitGuardJs -Value $NodeExitGuardContent -Encoding ASCII
    $NodeExitGuardGroovy = $NodeExitGuardJs.Replace("\", "/")
    $ShortCxxInitGradle = Join-Path $WorkDir "short-cxx.init.gradle"
    $InitGradleContent = @'
allprojects { proj ->
    proj.plugins.withId("com.android.application") {
        proj.androidComponents.finalizeDsl { dsl ->
            dsl.externalNativeBuild.cmake.buildStagingDirectory = new File("__CXX_ROOT__/app")
            dsl.defaultConfig.externalNativeBuild.cmake.arguments.add("-DCMAKE_OBJECT_PATH_MAX=160")
        }
    }
    proj.plugins.withId("com.android.library") {
        proj.androidComponents.finalizeDsl { dsl ->
            if (dsl.externalNativeBuild.cmake.path != null && proj.projectDir.absolutePath.length() >= 110) {
                def shortId = Integer.toHexString(proj.name.hashCode())
                dsl.externalNativeBuild.cmake.buildStagingDirectory = new File("__CXX_ROOT__/" + shortId)
                dsl.defaultConfig.externalNativeBuild.cmake.arguments.add("-DCMAKE_OBJECT_PATH_MAX=160")
            }
        }
    }
}
gradle.projectsEvaluated { g ->
    g.allprojects { proj ->
        proj.tasks.matching { it.name == "createReleaseUpdatesResources" || it.name == "createBundleReleaseJsAndAssets" }.configureEach { t ->
            if (t.hasProperty("nodeExecutableAndArgs")) {
                t.nodeExecutableAndArgs.set(["node", "__NODE_GUARD__"])
            }
        }
        if (proj.name == "app") {
            def shortenAutolinking = {
                def cmakeFile = new File(proj.buildDir, "generated/autolinking/src/main/jni/Android-autolinking.cmake")
                if (!cmakeFile.exists()) return
                def text = cmakeFile.getText("UTF-8")
                def pattern = java.util.regex.Pattern.compile('([A-Za-z]:/[^"\\s]+?/node_modules/\\.pnpm/[^/"\\s]+/node_modules/(?:@[^/"\\s]+/)?[^/"\\s]+)')
                def matcher = pattern.matcher(text)
                def roots = new LinkedHashSet<String>()
                while (matcher.find()) {
                    roots.add(matcher.group(1))
                }
                if (roots.isEmpty()) return
                def junctionParent = new File("__CXX_ROOT__/j")
                junctionParent.mkdirs()
                def updated = text
                roots.each { posixRoot ->
                    def hex = String.format("%08x", posixRoot.hashCode()).substring(0, 6)
                    def linkDir = new File(junctionParent, hex)
                    def winTarget = posixRoot.replace("/", "\\")
                    if (!linkDir.exists()) {
                        def pb = new ProcessBuilder("cmd.exe", "/c", "mklink", "/J", linkDir.absolutePath, winTarget)
                        pb.redirectErrorStream(true)
                        def proc = pb.start()
                        proc.inputStream.text
                        proc.waitFor()
                    }
                    if (linkDir.exists()) {
                        updated = updated.replace(posixRoot, linkDir.absolutePath.replace("\\", "/"))
                    }
                }
                if (updated != text) {
                    cmakeFile.setText(updated, "UTF-8")
                }
            }
            proj.tasks.matching { it.name == "generateAutolinkingNewArchitectureFiles" }.configureEach { t ->
                t.doLast { shortenAutolinking() }
            }
            proj.tasks.matching { it.name.startsWith("configureCMake") }.configureEach { t ->
                t.doFirst { shortenAutolinking() }
            }
        }
        proj.tasks.matching { it.name.startsWith("buildCMake") }.configureEach { t ->
            t.doFirst {
                def cxxRoot = new File("__CXX_ROOT__")
                if (!cxxRoot.exists()) return
                def pFwd = java.util.regex.Pattern.compile('(\\.dir/)([A-Za-z]_/[^/\\s":]+(?:/[^/\\s":]+)*?/node_modules/\\.pnpm/[^/\\s":]+/node_modules/(?:@[^/\\s":]+/)?[^/\\s":]+/)')
                def pBak = java.util.regex.Pattern.compile('(\\.dir\\\\)([A-Za-z]_\\\\[^\\\\\\s":]+(?:\\\\[^\\\\\\s":]+)*?\\\\node_modules\\\\\\.pnpm\\\\[^\\\\\\s":]+\\\\node_modules\\\\(?:@[^\\\\\\s":]+\\\\)?[^\\\\\\s":]+\\\\)')
                cxxRoot.eachFileRecurse(groovy.io.FileType.FILES) { f ->
                    if (f.name != "build.ninja") return
                    def raw = f.getText("UTF-8")
                    def next = raw
                    def m1 = pFwd.matcher(raw)
                    def seenFwd = new LinkedHashSet<String>()
                    while (m1.find()) { seenFwd.add(m1.group(2)) }
                    seenFwd.each { seg ->
                        def hex = String.format("%08x", seg.replace("\\", "/").hashCode()).substring(0, 6)
                        next = next.replace(".dir/" + seg, ".dir/s" + hex + "/")
                    }
                    def m2 = pBak.matcher(next)
                    def seenBak = new LinkedHashSet<String>()
                    while (m2.find()) { seenBak.add(m2.group(2)) }
                    seenBak.each { seg ->
                        def hex = String.format("%08x", seg.replace("\\", "/").hashCode()).substring(0, 6)
                        next = next.replace(".dir\\" + seg, ".dir\\s" + hex + "\\")
                    }
                    if (next != raw) {
                        f.setText(next, "UTF-8")
                    }
                }
            }
        }
    }
}
'@.Replace("__CXX_ROOT__", $ShortCxxRootGroovy).Replace("__NODE_GUARD__", $NodeExitGuardGroovy)
    Set-Content -LiteralPath $ShortCxxInitGradle -Value $InitGradleContent -Encoding ASCII

    [System.Environment]::SetEnvironmentVariable("NODE_ENV", "production", "Process")
    $GradleRebuildArgs = if ($NeedsPrebuild) { @("--rerun-tasks", "--no-build-cache") } else { @() }
    Push-Location $AndroidDir
    $PriorGradleErrorAction = $ErrorActionPreference
    try {
        $ErrorActionPreference = "Continue"
        & ".\gradlew.bat" ":app:assembleRelease" `
            @GradleRebuildArgs `
            "--init-script" $ShortCxxInitGradle `
            "-x" "lintVitalAnalyzeRelease" `
            "-x" "lintVitalRelease" `
            "-PreactNativeArchitectures=$AndroidAbis" `
            "--no-daemon" `
            "--stacktrace" `
            "--console=plain" 2>&1 | ForEach-Object {
                $Line = $_.ToString()
                Write-Host $Line
                $Milestone = switch -Regex ($Line) {
                    '^> Task :app:(preReleaseBuild|generateReleaseBuildConfig)\b' { @(22, "准备 Release 编译"); break }
                    '^> Task :app:createBundleReleaseJsAndAssets\b' { @(35, "编译应用代码与资源"); break }
                    '^> Task :app:(processReleaseResources|mergeReleaseResources)\b' { @(45, "处理 Android 资源"); break }
                    '^> Task .*:(configureCMake|buildCMake|compileReleaseKotlin|compileReleaseJavaWithJavac)' { @(58, "编译 Android 代码"); break }
                    '^> Task :app:(merge.*ReleaseDex|mergeReleaseNativeLibs|stripReleaseDebugSymbols)\b' { @(72, "合并编译产物"); break }
                    '^> Task :app:packageRelease\b' { @(82, "生成 Release APK"); break }
                }
                if ($null -ne $Milestone -and $Milestone[0] -gt $BuildProgressPercent) {
                    Send-BuildProgress $Milestone[0] $Milestone[1]
                }
            }
        if ($LASTEXITCODE -ne 0) {
            throw "Gradle :app:assembleRelease 失败，退出码：$LASTEXITCODE"
        }
        } finally {
            $ErrorActionPreference = $PriorGradleErrorAction
            Pop-Location
        }
    }

    Send-BuildProgress 85 "核对 Release APK"
    Write-Host "[4/4] 正在对齐、签名并校验 Release APK..." -ForegroundColor Cyan
    $ApkOutDir = Join-Path $AndroidDir "app\build\outputs\apk\release"
    $RawApk = ""
    foreach ($Name in @("app-release.apk", "app-release-unsigned.apk")) {
        $Candidate = Join-Path $ApkOutDir $Name
        if (Test-Path -LiteralPath $Candidate -PathType Leaf) {
            $RawApk = $Candidate
            break
        }
    }
    if ([string]::IsNullOrWhiteSpace($RawApk)) {
        $AnyApk = Get-ChildItem -LiteralPath $ApkOutDir -Filter "*.apk" -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($null -ne $AnyApk) { $RawApk = $AnyApk.FullName }
    }
    if ([string]::IsNullOrWhiteSpace($RawApk) -or -not (Test-Path -LiteralPath $RawApk -PathType Leaf)) {
        throw "Gradle 完成但未在 $ApkOutDir 中找到输出 APK。"
    }

    $BuildToolsDir = Get-ChildItem -LiteralPath (Join-Path $ResolvedAndroidSdk "build-tools") -Directory |
        Sort-Object Name -Descending |
        Select-Object -First 1
    if ($null -eq $BuildToolsDir) {
        throw "未在 $ResolvedAndroidSdk\build-tools 中找到可用工具目录。"
    }
    $ZipalignBin = Join-Path $BuildToolsDir.FullName "zipalign.exe"
    $ApksignerBin = Join-Path $BuildToolsDir.FullName "apksigner.bat"
    $Aapt2Bin = Join-Path $BuildToolsDir.FullName "aapt2.exe"
    $KeytoolBin = Join-Path $ResolvedJavaHome "bin\keytool.exe"

    $RawBadging = Assert-ApkBadgingVersion `
        -ApkPath $RawApk `
        -Aapt2Bin $Aapt2Bin `
        -ExpectedVersionName $ResolvedVersion `
        -ExpectedVersionCode $ResolvedVersionCode `
        -ExpectedPackageId $PackageId `
        -ReusedExistingApk:$SkipGradle
    Write-Host "  APK 版本校验通过：package=$($RawBadging.PackageName) | versionName=$($RawBadging.VersionName) | versionCode=$($RawBadging.VersionCode)" -ForegroundColor DarkGray

    New-Item -ItemType Directory -Path $WorkDir -Force | Out-Null
    $UnsignedApk = Join-Path $WorkDir "glimmer-unsigned.apk"
    $AlignedApk = Join-Path $WorkDir "glimmer-aligned.apk"

    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    Copy-Item -LiteralPath $RawApk -Destination $UnsignedApk -Force
    $ZipArchive = [System.IO.Compression.ZipFile]::Open($UnsignedApk, [System.IO.Compression.ZipArchiveMode]::Update)
    try {
        $ToRemove = @($ZipArchive.Entries | Where-Object { $_.FullName -match '^META-INF/([^/]+\.(SF|RSA|DSA|EC)|MANIFEST\.MF)$' })
        foreach ($Entry in $ToRemove) {
            $Entry.Delete()
        }
    } finally {
        $ZipArchive.Dispose()
    }

    Send-BuildProgress 90 "对齐、签名并校验 APK"
    & $ZipalignBin -f -P 16 4 $UnsignedApk $AlignedApk
    if ($LASTEXITCODE -ne 0) { throw "zipalign 失败，退出码：$LASTEXITCODE" }
    & $ZipalignBin -c -P 16 4 $AlignedApk
    if ($LASTEXITCODE -ne 0) { throw "zipalign 16KB 校验失败，退出码：$LASTEXITCODE" }

    $SigningConfig = Resolve-AndroidSigningConfig `
        -KeystorePath $KeystorePath `
        -KeyAlias $KeyAlias `
        -CustomHomeDir $CustomHomeDir `
        -KeytoolBin $KeytoolBin
    $SigningKeystore = $SigningConfig.KeystorePath
    $SigningAlias = $SigningConfig.KeyAlias
    [System.Environment]::SetEnvironmentVariable("SIGN_KEYSTORE_PASSWORD", $SigningConfig.StorePassword, "Process")
    [System.Environment]::SetEnvironmentVariable("SIGN_KEY_PASSWORD", $SigningConfig.KeyPassword, "Process")
    Write-Host "  签名模式：$($SigningConfig.ModeDescription)"

    $OutDir = Split-Path -Path $ResolvedOutApk -Parent
    if (-not [string]::IsNullOrWhiteSpace($OutDir) -and -not (Test-Path -LiteralPath $OutDir -PathType Container)) {
        New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
    }
    if (Test-Path -LiteralPath $ResolvedOutApk -PathType Leaf) {
        Remove-Item -LiteralPath $ResolvedOutApk -Force
    }

    & $ApksignerBin sign `
        --ks $SigningKeystore `
        --ks-key-alias $SigningAlias `
        --ks-pass env:SIGN_KEYSTORE_PASSWORD `
        --key-pass env:SIGN_KEY_PASSWORD `
        --v1-signing-enabled true `
        --v2-signing-enabled true `
        --v3-signing-enabled true `
        --out $ResolvedOutApk `
        $AlignedApk
    if ($LASTEXITCODE -ne 0) { throw "apksigner sign 失败，退出码：$LASTEXITCODE" }

    $PrevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $VerifyOut = (& $ApksignerBin verify --verbose --print-certs $ResolvedOutApk 2>&1 | Out-String)
        $VerifyExit = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $PrevEap
    }
    if ($VerifyExit -ne 0) { throw "apksigner verify 失败：$VerifyOut" }
    if ($VerifyOut -notmatch 'Verified using v2 scheme \(APK Signature Scheme v2\): true' -or
        $VerifyOut -notmatch 'Verified using v3 scheme \(APK Signature Scheme v3\): true') {
        throw "APK v2/v3 签名校验未通过：$VerifyOut"
    }

    $CheckZip = [System.IO.Compression.ZipFile]::OpenRead($ResolvedOutApk)
    try {
        $HasBundle = $null -ne ($CheckZip.Entries | Where-Object { $_.FullName -eq "assets/index.android.bundle" } | Select-Object -First 1)
        if (-not $HasBundle) {
            throw "输出 APK 缺少 assets/index.android.bundle"
        }
    } finally {
        $CheckZip.Dispose()
    }

    $FinalBadging = Assert-ApkBadgingVersion `
        -ApkPath $ResolvedOutApk `
        -Aapt2Bin $Aapt2Bin `
        -ExpectedVersionName $ResolvedVersion `
        -ExpectedVersionCode $ResolvedVersionCode `
        -ExpectedPackageId $PackageId `
        -ReusedExistingApk:$SkipGradle
    $Badging = $FinalBadging.Summary
    if (-not $SkipGradle) {
        Set-Content -LiteralPath $FingerprintPath -Value (Get-AndroidNativeFingerprint) -NoNewline -Encoding ASCII
    }
    $TotalTimer.Stop()
    $FinalItem = Get-Item -LiteralPath $ResolvedOutApk
    Write-Host ""
    Write-Host ("[完成] 微光 Android APK 本地构建成功：{0} ({1:N2} MB，耗时 {2:N1} 秒)" -f $FinalItem.FullName, ($FinalItem.Length / 1MB), $TotalTimer.Elapsed.TotalSeconds) -ForegroundColor Green
    Write-Host "  $Badging"
    Send-BuildProgress 100 "打包完成" "succeeded"
} catch {
    Send-BuildProgress $BuildProgressPercent "打包失败" "failed"
    throw
} finally {
    foreach ($Key in $EnvKeys) {
        [System.Environment]::SetEnvironmentVariable($Key, $OriginalEnv[$Key], "Process")
    }
    if (Test-Path -LiteralPath $WorkDir) {
        Remove-Item -LiteralPath $WorkDir -Recurse -Force -ErrorAction SilentlyContinue
    }
    if ($CleanAndroid -and (Test-Path -LiteralPath $AndroidDir)) {
        Remove-Item -LiteralPath $AndroidDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
