#requires -Version 5.1
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'glimmer-release-common.ps1')

function Assert-Fails {
    param([scriptblock]$Action, [string]$Message)
    try { & $Action | Out-Null } catch { return }
    throw $Message
}

$Root = Join-Path ([IO.Path]::GetTempPath()) ("glimmer-release-test-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Root | Out-Null
try {
    $Manifest = Join-Path $Root 'stardust.version.json'
    [IO.File]::WriteAllText($Manifest, '{"version":"2.7.8","channel":"stable"}')
    if ((Get-GlimmerVersion $Root) -cne '2.7.8' -or (Get-GlimmerVersion $Root '2.7.9') -cne '2.7.9') {
        throw '发版版本没有正确读取。'
    }
    foreach ($Invalid in @('v2.7.9', '0.7.9', '2.7', '2.7.9-rc.1', '2.07.9', '2.7.9 ', '2.7.65536', '2.7.九')) {
        Assert-Fails { Get-GlimmerVersion $Root $Invalid } "接受了无效版本 $Invalid。"
    }
    [IO.File]::WriteAllText($Manifest, '{"version":"1.2"}')
    Assert-Fails { Get-GlimmerVersion $Root } '接受了无效的版本清单。'
} finally {
    Remove-Item -LiteralPath $Manifest
    Remove-Item -LiteralPath $Root
}

$Header = '## v2.7.9（2026-12-04）'
$Content = @($Header, '', '### 桌面端', '', '- 修好了更新。') -join [Environment]::NewLine
$Changelog = @('# 微光更新记录', '', $Content, '', '---', '', '## v2.7.8（2026-12-03）', '', '- 旧版。') -join [Environment]::NewLine
if ((Get-GlimmerReleaseNotes $Changelog '2.7.9') -cne $Content) { throw '提取的更新记录文字不一致。' }
if ((Get-GlimmerReleaseNotes ($Content -replace '\r\n', [char]10) '2.7.9') -cne ($Content -replace '\r\n', [char]10)) {
    throw '无法提取仅有一条且使用 LF 的更新记录。'
}
Assert-Fails { Get-GlimmerReleaseNotes $Changelog '2.7.8' } '旧条目不能用来发版。'
Assert-Fails { Get-GlimmerReleaseNotes ($Content -replace '2026-12-04', '2026-02-30') '2.7.9' } '接受了无效日期。'
Assert-Fails { Get-GlimmerReleaseNotes $Header '2.7.9' } '接受了只有标题的更新记录。'

$Names = Get-GlimmerAssetNames '2.7.9'
if ($Names.win -cne 'Glimmer-Windows-v2.7.9-x64-Setup.exe' -or
    $Names.mac -cne 'Glimmer-macOS-v2.7.9-arm64.dmg' -or
    $Names.android -cne 'Glimmer-Android-v2.7.9.apk' -or $Names.ios -cne 'Glimmer-iOS-v2.7.9.ipa') {
    throw '安装包命名不符合约定。'
}
$Windows = @{ name = $Names.win; size = 1024; state = 'uploaded'; digest = ('sha256:' + ('a' * 64)) }
$Hash = 'A' * 64
if (-not (Test-GlimmerLatest $Windows '2.7.9' $Hash 'v2.7.8')) {
    throw '已核对 Windows 包的新版应当可设为最新。'
}
if (-not (Test-GlimmerLatest $Windows '2.7.9' $Hash 'v2.7.9')) {
    throw '只补传手机包时，已带核对过的 Windows 包的本版发布应保持最新。'
}
if (-not (Test-GlimmerLatest $Windows '2.7.9' '' 'v2.7.9')) { throw '移动端补发不应降级已有最新版本。' }
if ((Test-GlimmerLatest $Windows '2.7.9' '' 'v2.7.8') -or
    (Test-GlimmerLatest $null '2.7.9' $Hash) -or
    (Test-GlimmerLatest $null '2.7.9' '') -or
    (Test-GlimmerLatest $Windows '2.7.9' ('B' * 64)) -or
    (Test-GlimmerLatest $Windows '2.7.9' $Hash 'v2.7.10')) {
    throw '错误地将缺少本版 Windows 包、校验失败或较旧的发布设为最新。'
}
$Windows.state = 'starter'
if (Test-GlimmerLatest $Windows '2.7.9' $Hash) { throw '未上传完整的包不能用来设为最新。' }
$Windows.state = 'uploaded'
$Windows.size = 0
if (Test-GlimmerLatest $Windows '2.7.9' $Hash) { throw '空包不能用来设为最新。' }

$Allowed = @('GLIMMER_CHANGELOG.md', 'stardust.version.json')
if ((Get-GlimmerReleaseDirtyFiles '' $Allowed).Count -ne 0) { throw '干净工作区不应返回改动文件。' }
$Unstaged = Get-GlimmerReleaseDirtyFiles " M GLIMMER_CHANGELOG.md`r`n" $Allowed
if ($Unstaged.Count -ne 1 -or $Unstaged[0] -cne 'GLIMMER_CHANGELOG.md') { throw '未暂存的更新记录被误判。' }
$Both = Get-GlimmerReleaseDirtyFiles "M  GLIMMER_CHANGELOG.md`n M stardust.version.json" $Allowed
if ($Both.Count -ne 2 -or $Both[1] -cne 'stardust.version.json') { throw '多行工作区改动没有正确解析。' }
Assert-Fails { Get-GlimmerReleaseDirtyFiles " M README.md" $Allowed } '放行了非发版文件的修改。'
Assert-Fails { Get-GlimmerReleaseDirtyFiles " D GLIMMER_CHANGELOG.md" $Allowed } '放行了发版文件的删除。'
Assert-Fails { Get-GlimmerReleaseDirtyFiles "?? extra.txt" $Allowed } '放行了未跟踪文件。'

if (-not (Test-GlimmerMissingResponse "gh: Not Found (HTTP 404)")) { throw '未识别标准 gh 404 响应。' }
if (-not (Test-GlimmerMissingResponse "gh.exe : gh: Not Found (HTTP 404)`r`nAt line:1")) { throw '未识别 PowerShell 5.1 包装后的 gh 404 响应。' }
if (Test-GlimmerMissingResponse "gh.exe : gh: Internal Server Error (HTTP 500)") { throw '将 500 错误误判为资源不存在。' }

if ((Resolve-GlimmerSafeTempDir 'C:\Users\HP\AppData\Local\Temp' 'D:\Temp') -cne 'C:\Users\HP\AppData\Local\Temp') {
    throw '正常的临时目录被不必要地替换。'
}
if ((Resolve-GlimmerSafeTempDir 'C:\Users\HP\.stardust-custom\userdata\tmp' 'C:\Users\HP\AppData\Local\Temp') -cne 'C:\Users\HP\AppData\Local\Temp') {
    throw '带隐藏目录段的临时路径没有切换到安全回退目录。'
}

foreach ($ScriptName in @('release-glimmer.ps1', 'build-win-custom.ps1', 'update-local-glimmer.ps1', 'glimmer-release-common.ps1', 'prune-glimmer-old-releases.ps1')) {
    $ScriptPath = Join-Path $PSScriptRoot $ScriptName
    $ParseErrors = $null
    $null = [Management.Automation.Language.Parser]::ParseFile($ScriptPath, [ref]$null, [ref]$ParseErrors)
    if ($ParseErrors -and $ParseErrors.Count -gt 0) {
        throw "$ScriptName 存在 PowerShell 语法错误：$($ParseErrors[0].Message)"
    }
    $RawText = Get-Content -LiteralPath $ScriptPath -Raw -Encoding UTF8
    if ($RawText -match '(?<!\$)\(if\s*\(') {
        throw "$ScriptName 在参数括号中直接写了 if，PowerShell 5.1 会把 if 当成命令名，请先赋给变量或改用 `$(if (...) ...)。"
    }
}

$ReleaseScript = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'release-glimmer.ps1') -Raw -Encoding UTF8
$BranchPush = $ReleaseScript.IndexOf('"HEAD:refs/heads/$Branch"')
$WindowsBuild = $ReleaseScript.IndexOf('-Target nsis-with-unpacked')
$IosDownload = $ReleaseScript.IndexOf("'run', 'download'")
$LocalTag = $ReleaseScript.IndexOf("'tag', " + '$Tag, $Head')
$TagPush = $ReleaseScript.IndexOf('"refs/tags/$Tag") }')
$Publish = $ReleaseScript.IndexOf("'release', 'create'")
if (-not (0 -le $BranchPush -and $BranchPush -lt $WindowsBuild -and $BranchPush -lt $IosDownload -and
    [Math]::Max($WindowsBuild, $IosDownload) -lt $LocalTag -and $LocalTag -lt $TagPush -and $TagPush -lt $Publish)) {
    throw '发版必须先推送分支，再完成各平台打包，然后才能创建标签和发布。'
}
if ([regex]::Matches($ReleaseScript, "'build-win-custom.ps1'").Count -ne 1) {
    throw 'Windows 便携版和安装包应共用一次构建。'
}
if ($ReleaseScript -notmatch '\$LocalAndroid' -or
    $ReleaseScript -notmatch 'glimmer-android-apk\.yml' -or
    $ReleaseScript -notmatch 'Glimmer-Android-apk' -or
    $ReleaseScript -notmatch 'glimmer-macos-dmg\.yml' -or
    $ReleaseScript -notmatch 'Glimmer-macOS-dmg') {
    throw '发版脚本缺少 macOS/Android 云端打包或 -LocalAndroid 本地回退支持。'
}
$MacWorkflowPath = Join-Path (Split-Path $PSScriptRoot -Parent) '.github\workflows\glimmer-macos-dmg.yml'
$MacWorkflowText = Get-Content -LiteralPath $MacWorkflowPath -Raw -Encoding UTF8
if ($MacWorkflowText -notmatch 'run-name:\s*Glimmer macOS ' -or
    $MacWorkflowText -notmatch 'Glimmer-macOS-v\$\{RESOLVED_APP_VERSION\}-arm64\.dmg') {
    throw 'macOS 云端工作流缺少按版本命名的 run-name 或标准 DMG 产物命名。'
}
$AndroidWorkflowPath = Join-Path (Split-Path $PSScriptRoot -Parent) '.github\workflows\glimmer-android-apk.yml'
$AndroidWorkflowText = Get-Content -LiteralPath $AndroidWorkflowPath -Raw -Encoding UTF8
if ($AndroidWorkflowText -notmatch 'run-name:\s*Glimmer Android ' -or
    $AndroidWorkflowText -notmatch 'java-version:\s*21') {
    throw 'Android 云端工作流缺少按版本命名的 run-name 或未对齐 Java 21。'
}

$UpdateSource = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'update-local-glimmer.ps1') -Raw -Encoding UTF8
$GentleClose = $UpdateSource.IndexOf('CloseMainWindow()')
$TrayQuitSignal = $UpdateSource.IndexOf('--glimmer-quit')
$TaskkillGentle = $UpdateSource.IndexOf('taskkill.exe /PID')
$ForceClose = $UpdateSource.IndexOf('Stop-Process -Force')
if ($GentleClose -lt 0 -or $GentleClose -ge $ForceClose) {
    throw '本机更新必须先尝试正常关闭窗口，再强制关闭未退出的进程。'
}
if ($TrayQuitSignal -lt 0 -or $TrayQuitSignal -ge $ForceClose -or $TaskkillGentle -lt 0 -or $TaskkillGentle -ge $ForceClose) {
    throw '本机更新在托盘场景下必须先尝试温和退出信号（--glimmer-quit / taskkill），再强杀未退出进程。'
}

$TestStageRoot = Join-Path ([IO.Path]::GetTempPath()) ("glimmer-stage-test-" + [guid]::NewGuid().ToString('N'))
$Sha = 'f' * 40
$StageNames = @("glimmer-1.2.1-$Sha", "glimmer-1.2.2-$Sha", "glimmer-1.2.3-$Sha", 'glimmer-unrelated')
New-Item -ItemType Directory -Path $TestStageRoot | Out-Null
try {
    for ($Index = 0; $Index -lt $StageNames.Count; $Index++) {
        $Stage = New-Item -ItemType Directory -Path (Join-Path $TestStageRoot $StageNames[$Index])
        $Stage.LastWriteTimeUtc = [datetime]::UtcNow.AddDays($Index)
    }
    Remove-GlimmerOldStageDirectories $TestStageRoot
    if (Test-Path -LiteralPath (Join-Path $TestStageRoot $StageNames[0])) { throw '没有清理过期暂存目录。' }
    foreach ($StageName in ($StageNames | Select-Object -Skip 1)) {
        if (-not (Test-Path -LiteralPath (Join-Path $TestStageRoot $StageName))) { throw "误删了 $StageName。" }
    }
} finally {
    foreach ($StageName in $StageNames) {
        Remove-Item -LiteralPath (Join-Path $TestStageRoot $StageName) -ErrorAction SilentlyContinue
    }
    Remove-Item -LiteralPath $TestStageRoot
}

& {
    function New-CimInstance {
        param($ClassName, [switch]$ClientOnly, $Property)
        if ($ClassName -ne 'Win32_ProcessStartup' -or -not $ClientOnly -or $Property.ShowWindow -ne 0) {
            throw '后台更新没有隐藏窗口。'
        }
        return @{ startup = $true }
    }
    function Invoke-CimMethod {
        param($ClassName, $MethodName, $Arguments)
        if ($ClassName -ne 'Win32_Process' -or $MethodName -ne 'Create' -or
            $Arguments.CurrentDirectory -ne 'C:\Glimmer Release' -or -not $Arguments.ProcessStartupInformation.startup) {
            throw '没有通过 WMI 创建独立的更新进程。'
        }
        if ($Arguments.CommandLine -notmatch '-EncodedCommand ([A-Za-z0-9+/=]+)$') {
            throw '后台更新命令没有正确编码。'
        }
        $Command = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($Matches[1]))
        if ($Command -cne "& 'C:\Glimmer''s Release\update-local-glimmer.ps1' -ExpectedVersion '3.0.0' -Restart *> 'C:\Glimmer Release\update.log'") {
            throw '后台更新命令丢失了日志重定向或路径转义。'
        }
        return @{ ReturnValue = $WmiResult; ProcessId = 123 }
    }
    $WmiResult = 0
    $UpdateScript = "C:\Glimmer's Release\update-local-glimmer.ps1"
    Start-GlimmerDetachedUpdate $UpdateScript 'C:\Glimmer Release' '3.0.0' 'C:\Glimmer Release\update.log'
    $WmiResult = 2
    Assert-Fails {
        Start-GlimmerDetachedUpdate $UpdateScript 'C:\Glimmer Release' '3.0.0' 'C:\Glimmer Release\update.log'
    } '没有报告 WMI 启动失败。'
}

$SyncRoot = Join-Path ([IO.Path]::GetTempPath()) ("glimmer-sync-test-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $SyncRoot | Out-Null
try {
    # 1. Normal atomic directory swap
    $Target1 = Join-Path $SyncRoot 'live1'
    $Source1 = Join-Path $SyncRoot 'next1'
    $Backup1 = Join-Path $SyncRoot 'backup1'
    New-Item -ItemType Directory -Path $Target1, $Source1 | Out-Null
    [IO.File]::WriteAllText((Join-Path $Target1 'app.bin'), 'old')
    [IO.File]::WriteAllText((Join-Path $Source1 'app.bin'), 'new')
    $Mode1 = Sync-GlimmerPortableDirectory -SourceDir $Source1 -TargetDir $Target1 -BackupDir $Backup1 -MoveRetries 1 -RetryDelaySeconds 0
    if ($Mode1 -cne 'swapped' -or (Get-Content -LiteralPath (Join-Path $Target1 'app.bin') -Raw) -cne 'new' -or -not (Test-Path -LiteralPath $Backup1)) {
        throw "常规整目录切换验证失败（mode=$Mode1）。"
    }

    # 2. Locked identical native file falls back to hash-verified in-place overlay
    $Target2 = Join-Path $SyncRoot 'live2'
    $Source2 = Join-Path $SyncRoot 'next2'
    $Backup2 = Join-Path $SyncRoot 'backup2'
    New-Item -ItemType Directory -Path (Join-Path $Target2 'native'), (Join-Path $Source2 'native') | Out-Null
    $LockedIdentical = Join-Path $Target2 'native\ffi.node'
    [IO.File]::WriteAllText($LockedIdentical, 'same-native-bytes')
    [IO.File]::WriteAllText((Join-Path $Target2 'app.bin'), 'old-app')
    [IO.File]::WriteAllText((Join-Path $Target2 'obsolete.bin'), 'drop-me')
    [IO.File]::WriteAllText((Join-Path $Source2 'native\ffi.node'), 'same-native-bytes')
    [IO.File]::WriteAllText((Join-Path $Source2 'app.bin'), 'new-app')
    $LockHandle = [IO.File]::Open($LockedIdentical, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    try {
        $Mode2 = Sync-GlimmerPortableDirectory -SourceDir $Source2 -TargetDir $Target2 -BackupDir $Backup2 -MoveRetries 1 -RetryDelaySeconds 0
        if ($Mode2 -cne 'overlay') { throw "预期文件锁场景走原地覆盖，实际为 $Mode2。" }
        if ((Get-Content -LiteralPath (Join-Path $Target2 'app.bin') -Raw) -cne 'new-app') { throw '原地覆盖未更新已变更文件。' }
        if (Test-Path -LiteralPath (Join-Path $Target2 'obsolete.bin')) { throw '原地覆盖未清理已废弃文件。' }
        if (Test-Path -LiteralPath $Source2) { throw '原地覆盖后未清理待更新目录。' }
    } finally {
        $LockHandle.Dispose()
    }

    # 3. Locked changed file must fail instead of leaving mixed binaries
    $Target3 = Join-Path $SyncRoot 'live3'
    $Source3 = Join-Path $SyncRoot 'next3'
    $Backup3 = Join-Path $SyncRoot 'backup3'
    New-Item -ItemType Directory -Path $Target3, $Source3 | Out-Null
    $LockedChanged = Join-Path $Target3 'changed.dll'
    [IO.File]::WriteAllText($LockedChanged, 'old-dll')
    [IO.File]::WriteAllText((Join-Path $Source3 'changed.dll'), 'new-dll')
    $LockHandle3 = [IO.File]::Open($LockedChanged, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    try {
        Assert-Fails {
            Sync-GlimmerPortableDirectory -SourceDir $Source3 -TargetDir $Target3 -BackupDir $Backup3 -MoveRetries 1 -RetryDelaySeconds 0
        } '已变更的目标文件被锁时应报错阻止混合版本。'
    } finally {
        $LockHandle3.Dispose()
    }

    # 4. Mid-overlay lock failure must transactionally roll back replaced files and newly added files/dirs
    $Target4 = Join-Path $SyncRoot 'live4'
    $Source4 = Join-Path $SyncRoot 'next4'
    $Backup4 = Join-Path $SyncRoot 'backup4'
    New-Item -ItemType Directory -Path $Target4, $Source4, (Join-Path $Source4 '02-newdir') | Out-Null
    [IO.File]::WriteAllText((Join-Path $Target4 '00-first.bin'), 'old-first')
    $KeptLocked = Join-Path $Target4 '01-kept.bin'
    [IO.File]::WriteAllText($KeptLocked, 'same-bytes')
    [IO.File]::WriteAllText((Join-Path $Target4 'obsolete.bin'), 'keep-on-rollback')
    $MidLockedChanged = Join-Path $Target4 'zz-locked.dll'
    [IO.File]::WriteAllText($MidLockedChanged, 'old-locked-dll')

    [IO.File]::WriteAllText((Join-Path $Source4 '00-first.bin'), 'new-first')
    [IO.File]::WriteAllText((Join-Path $Source4 '01-kept.bin'), 'same-bytes')
    [IO.File]::WriteAllText((Join-Path $Source4 '02-newdir\added.bin'), 'added-in-new-release')
    [IO.File]::WriteAllText((Join-Path $Source4 'zz-locked.dll'), 'new-locked-dll')

    $LockHandle4A = [IO.File]::Open($KeptLocked, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    $LockHandle4B = [IO.File]::Open($MidLockedChanged, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    try {
        Assert-Fails {
            Sync-GlimmerPortableDirectory -SourceDir $Source4 -TargetDir $Target4 -BackupDir $Backup4 -MoveRetries 1 -RetryDelaySeconds 0
        } '原地覆盖中途遇到锁定文件时应报错并触发事务回滚。'
        if ((Get-Content -LiteralPath (Join-Path $Target4 '00-first.bin') -Raw) -cne 'old-first') {
            throw '原地覆盖失败后未把先替换的旧文件回滚还原。'
        }
        if (Test-Path -LiteralPath (Join-Path $Target4 '02-newdir\added.bin')) {
            throw '原地覆盖失败后未清理中途新建的文件。'
        }
        if (Test-Path -LiteralPath (Join-Path $Target4 '02-newdir')) {
            throw '原地覆盖失败后未清理中途新建的空目录。'
        }
        if ((Get-Content -LiteralPath (Join-Path $Target4 'obsolete.bin') -Raw) -cne 'keep-on-rollback') {
            throw '原地覆盖失败后误删了旧版本文件。'
        }
        if (-not (Test-Path -LiteralPath $Source4 -PathType Container)) {
            throw '原地覆盖失败后误删了待更新源目录。'
        }
        $LeftoverRollbacks = @(Get-ChildItem -LiteralPath $SyncRoot -Directory -Force -Filter '.glimmer-overlay-rollback-*')
        if ($LeftoverRollbacks.Count -ne 0) {
            throw '回滚成功后未清理临时回滚目录。'
        }
    } finally {
        $LockHandle4B.Dispose()
        $LockHandle4A.Dispose()
    }
    if ((Get-Content -LiteralPath $MidLockedChanged -Raw) -cne 'old-locked-dll') {
        throw '锁定的旧文件不应被半残改写。'
    }
} finally {
    Remove-Item -LiteralPath $SyncRoot -Recurse -Force -ErrorAction SilentlyContinue
}

& (Join-Path $PSScriptRoot 'prune-glimmer-old-releases.test.ps1')
Write-Host '微光发版版本、更新记录、安装包命名和最新发布检查通过。'
