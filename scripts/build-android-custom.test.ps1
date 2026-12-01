#requires -Version 5.1
$ErrorActionPreference = "Stop"

$Tokens = $null
$ParseErrors = $null
$Source = [Management.Automation.Language.Parser]::ParseFile(
    (Join-Path $PSScriptRoot "build-android-custom.ps1"), [ref]$Tokens, [ref]$ParseErrors
)
if ($ParseErrors.Count) { throw ($ParseErrors -join "`n") }
$Functions = $Source.FindAll({
    param($Node)
    $Node -is [Management.Automation.Language.FunctionDefinitionAst] -and
        $Node.Name -in @("Get-AndroidNativeFingerprint", "Set-AndroidGradleVersion")
}, $false)
foreach ($Definition in $Functions) { . ([scriptblock]::Create($Definition.Extent.Text)) }

$RepoRoot = Join-Path ([IO.Path]::GetTempPath()) ("glimmer-android-test-" + [guid]::NewGuid())
$MobileDir = Join-Path $RepoRoot "apps\mobile"
$AndroidDir = Join-Path $MobileDir "android"
$PackageId = "com.siyu.glimmer"
$Abi = "arm64-v8a"
$ResolvedVersion = "2.6.2"
$ResolvedVersionCode = 20702

try {
    New-Item -ItemType Directory (Join-Path $AndroidDir "app") | Out-Null
    New-Item -ItemType Directory (Join-Path $MobileDir "plugins") | Out-Null
    New-Item -ItemType Directory (Join-Path $MobileDir "assets") | Out-Null
    $Gradle = Join-Path $AndroidDir "app\build.gradle"
    Set-Content -LiteralPath $Gradle -Value @("    versionCode 20701", '    versionName "2.6.1"')
    $Original = Get-AndroidNativeFingerprint
    if ($Original -cnotmatch '^[0-9a-f]{64}$') { throw "Invalid SHA-256 fingerprint." }
    Set-AndroidGradleVersion
    $Text = Get-Content -LiteralPath $Gradle -Raw
    if ($Text -notmatch 'versionCode 20702' -or $Text -notmatch 'versionName "2\.6\.2"') {
        throw "The incremental build did not synchronize both version fields."
    }
    if ((Get-AndroidNativeFingerprint) -cne $Original) { throw "A version-only update changed the fingerprint." }

    foreach ($Path in @("app.config.ts", "package.json", "plugins\native.js", "assets\icon.png", "android\gradle.properties")) {
        $Before = Get-AndroidNativeFingerprint
        Set-Content -LiteralPath (Join-Path $MobileDir $Path) -Value "native input change"
        if ((Get-AndroidNativeFingerprint) -ceq $Before) { throw "The fingerprint missed $Path." }
    }
} finally {
    $ResolvedFixture = [IO.Path]::GetFullPath($RepoRoot)
    if ($ResolvedFixture.StartsWith([IO.Path]::GetTempPath(), [StringComparison]::OrdinalIgnoreCase) -and
        [IO.Path]::GetFileName($ResolvedFixture) -like "glimmer-android-test-*") {
        Remove-Item -LiteralPath $ResolvedFixture -Recurse -Force
    }
}
Write-Host "Android 原生指纹和版本同步检查通过。"
