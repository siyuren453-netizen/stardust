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
        $Node.Name -in @("Get-AndroidNativeFingerprint", "Set-AndroidGradleVersion", "Assert-ToolFiles", "Resolve-GradleUserHome")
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
    $GradleHomeFixture = Join-Path $RepoRoot "gradle cache"
    if ((Resolve-GradleUserHome "" $GradleHomeFixture (Join-Path $RepoRoot "unused")) -ne $GradleHomeFixture) {
        throw "GRADLE_USER_HOME was ignored."
    }
    $OccupiedPath = Join-Path $RepoRoot "file-instead-of-cache"
    Set-Content -LiteralPath $OccupiedPath -Value "fixture"
    try {
        Resolve-GradleUserHome $OccupiedPath $GradleHomeFixture $GradleHomeFixture
        throw "Accepted a file as a Gradle cache directory."
    } catch {
        if ($_.Exception.Message -notlike "*$OccupiedPath*") { throw }
    }
    try {
        Assert-ToolFiles $RepoRoot "JDK" @("bin\java.exe")
        throw "Accepted a JDK directory without java.exe."
    } catch {
        if ($_.Exception.Message -notlike "*bin\java.exe*") { throw }
    }

    $GuardAssignment = $Source.Find({
        param($Node)
        $Node -is [Management.Automation.Language.AssignmentStatementAst] -and
            $Node.Left.Extent.Text -eq '$NodeExitGuardContent'
    }, $true)
    $GuardPath = Join-Path $RepoRoot "guard.cjs"
    $ChildPath = Join-Path $RepoRoot "child.cjs"
    Set-Content -LiteralPath $GuardPath -Value $GuardAssignment.Right.Expression.Value -Encoding ASCII
    Set-Content -LiteralPath (Join-Path $RepoRoot "sync-bundle-write.cjs") -Value "" -Encoding ASCII
    Set-Content -LiteralPath $ChildPath -Value @'
if (process.argv.includes("--recover") && !process.argv.includes("--reset-cache")) process.exit(0);
process.exit(process.argv.includes("--crash") ? 0xc0000005 : 7);
'@ -Encoding ASCII
    & node.exe $GuardPath $ChildPath
    if ($LASTEXITCODE -ne 7) { throw "The guard swallowed a regular nonzero exit." }
    & node.exe $GuardPath $ChildPath export:embed --reset-cache --crash
    if ($LASTEXITCODE -notin @(3221225477, -1073741819)) { throw "The guard swallowed a persistent crash." }
    & node.exe $GuardPath $ChildPath export:embed --reset-cache --crash --recover
    if ($LASTEXITCODE -ne 0) { throw "The guard rejected a successful retry." }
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
Write-Host "Android build script tests passed."
