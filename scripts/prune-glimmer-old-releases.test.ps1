#requires -Version 5.1
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Root = Join-Path ([IO.Path]::GetTempPath()) ("glimmer-prune-test-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Root | Out-Null
try {
    $Files = @(
        'Glimmer-Android-v2.7.1.apk', 'Glimmer-Android-v2.7.4.apk', 'Glimmer-Android-v2.7.8.apk',
        'Glimmer-Android-v2.7.8.apk.idsig', 'Glimmer-Android-v2.7.9.apk', 'Glimmer-Android-v2.10.0.apk',
        'Glimmer-iOS-v2.7.1.ipa', 'Glimmer-iOS-v2.7.9.ipa',
        'Glimmer-Windows-v2.7.8-x64-Setup.exe', 'Glimmer-Windows-v2.7.9-x64-Setup.exe',
        'Glimmer-Windows-v2.8.0-x64-Setup.exe', 'Glimmer-Windows-v2.8.1-x64-Setup.exe',
        'SurgeVerge-Android-v0.8.101-arm64.apk', 'SurgeVerge-Android-融合配置.yaml',
        'ClaudeGuard-v3.6.0-Windows-x64.zip', 'ClaudeGuard-v3.6.1-Windows-x64.zip',
        'ClaudeGuard-v3.6.2-Windows-x64.zip', 'ClaudeGuard-v3.5.5-Windows-x64.zip'
    )
    foreach ($Name in $Files) { [IO.File]::WriteAllText((Join-Path $Root $Name), 'x') }

    & (Join-Path $PSScriptRoot 'prune-glimmer-old-releases.ps1') -OldDir $Root -KeepVersions 3 | Out-Null

    $Left = @(Get-ChildItem -LiteralPath $Root -File | ForEach-Object Name | Sort-Object)
    $Expected = @(
        'ClaudeGuard-v3.6.0-Windows-x64.zip', 'ClaudeGuard-v3.6.1-Windows-x64.zip', 'ClaudeGuard-v3.6.2-Windows-x64.zip',
        'Glimmer-Android-v2.10.0.apk', 'Glimmer-Android-v2.7.8.apk', 'Glimmer-Android-v2.7.8.apk.idsig',
        'Glimmer-Android-v2.7.9.apk', 'Glimmer-iOS-v2.7.1.ipa', 'Glimmer-iOS-v2.7.9.ipa',
        'Glimmer-Windows-v2.7.9-x64-Setup.exe', 'Glimmer-Windows-v2.8.0-x64-Setup.exe',
        'Glimmer-Windows-v2.8.1-x64-Setup.exe',
        'SurgeVerge-Android-v0.8.101-arm64.apk', 'SurgeVerge-Android-融合配置.yaml'
    ) | Sort-Object
    $Diff = Compare-Object $Expected $Left
    if ($Diff) {
        throw "旧版归档清理结果不对，应只按「软件 + 平台」各留最近 3 个版本：`n$($Diff | Out-String)"
    }
} finally {
    Remove-Item -LiteralPath $Root -Recurse -Force
}
Write-Host '旧版归档按软件和平台各留最近 3 个版本，检查通过。'
