#requires -Version 5.1
[CmdletBinding()]
param(
    [string]$Version,
    [string[]]$Platforms = @('win', 'mac', 'android', 'ios'),
    [switch]$DryRun,
    [switch]$UpdateLocal,
    [switch]$SkipTests,
    [switch]$LocalAndroid
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'glimmer-release-common.ps1')

$Root = Split-Path $PSScriptRoot -Parent
$ReleaseDir = Join-Path $Root 'release\Glimmer'
$MobileDir = Join-Path $Root 'release\mobile'

$Branch = 'my-custom'
$CloudWorkflows = @{
    mac     = @{
        Workflow     = 'glimmer-macos-dmg.yml'
        TitlePrefix  = 'Glimmer macOS'
        ArtifactName = 'Glimmer-macOS-dmg'
        Label        = 'macOS'
    }
    android = @{
        Workflow     = 'glimmer-android-apk.yml'
        TitlePrefix  = 'Glimmer Android release'
        ArtifactName = 'Glimmer-Android-apk-release'
        Label        = 'Android'
    }
    ios     = @{
        Workflow     = 'glimmer-ios-ipa.yml'
        TitlePrefix  = 'Glimmer iOS release'
        ArtifactName = 'Glimmer-iOS-unsigned-release'
        Label        = 'iOS'
    }
}

function Invoke-ReleaseCommand {
    param([string]$Command, [string[]]$Arguments, [switch]$AllowMissing)
    $ErrorActionPreference = 'Continue'
    $Lines = & $Command @Arguments 2>&1
    if ($LASTEXITCODE -ne 0) {
        $Message = ($Lines | Out-String).Trim()
        if ($AllowMissing -and (Test-GlimmerMissingResponse $Message)) { return }
        throw "$Command 执行失败（退出码 $LASTEXITCODE）。$Message"
    }
    return ($Lines | Where-Object { $_ -isnot [Management.Automation.ErrorRecord] } | Out-String).Trim([char]13, [char]10)
}

function Read-GitHub {
    param([string]$Endpoint, [switch]$AllowMissing)
    $Json = Invoke-ReleaseCommand gh @('api', "repos/$Repository/$Endpoint") -AllowMissing:$AllowMissing
    if ($Json) { return ($Json | ConvertFrom-Json) }
}

function Start-GlimmerCloudRun {
    param([hashtable]$Spec, [string]$Version, [string]$Head)
    $DisplayTitle = "$($Spec.TitlePrefix) $Version"
    $RunListArgs = @('run', 'list', '-R', $Repository, '-w', $Spec.Workflow, '-b', $Branch,
        '-c', $Head, '-e', 'workflow_dispatch', '-L', '30', '--json', 'databaseId,status,conclusion,displayTitle')
    $Run = (Invoke-ReleaseCommand gh $RunListArgs | ConvertFrom-Json) |
        Where-Object displayTitle -CEQ $DisplayTitle |
        Select-Object -First 1
    if ($Run -and $Run.conclusion -eq 'success') {
        $Artifacts = Read-GitHub "actions/runs/$($Run.databaseId)/artifacts?name=$($Spec.ArtifactName)"
        if (-not ($Artifacts.artifacts | Where-Object { -not $_.expired })) { $Run = $null }
    }
    if ($Run) {
        if ($Run.status -eq 'completed' -and $Run.conclusion -ne 'success') {
            $null = Invoke-ReleaseCommand gh @('run', 'rerun', "$($Run.databaseId)", '-R', $Repository)
        }
        return [string]$Run.databaseId
    }
    $DispatchArgs = @('workflow', 'run', $Spec.Workflow, '-R', $Repository, '--ref', $Branch, '-f', "app_version=$Version")
    if ($Spec.Label -ne 'macOS') { $DispatchArgs += @('-f', 'production=true') }
    $Dispatch = Invoke-ReleaseCommand gh $DispatchArgs
    if ($Dispatch -match '/actions/runs/([0-9]+)') { return [string]$Matches[1] }
    for ($Attempt = 0; $Attempt -lt 12; $Attempt++) {
        Start-Sleep -Seconds 5
        $Run = (Invoke-ReleaseCommand gh $RunListArgs | ConvertFrom-Json) |
            Where-Object displayTitle -CEQ $DisplayTitle |
            Select-Object -First 1
        if ($Run) { return [string]$Run.databaseId }
    }
    throw "GitHub 尚未显示 $($Spec.Label) 打包任务。任务出现后原样重跑即可接着等。"
}

function Wait-GlimmerCloudRun {
    param([string]$RunId, [hashtable]$Spec, [string]$Version)
    $Label = $Spec.Label
    Write-Host "[微光] 等待 $Label 打包任务 $RunId 完成。"
    $TransientFailures = 0
    while ($true) {
        try {
            $RunDetails = Read-GitHub "actions/runs/$RunId"
            $TransientFailures = 0
        } catch {
            $TransientFailures++
            if ($TransientFailures -ge 6) { throw }
            Write-Host "[微光] 查询 $Label 打包状态遇到临时网络波动，15 秒后自动重试（第 $TransientFailures 次）。"
            Start-Sleep -Seconds 15
            continue
        }
        if ($RunDetails.status -eq 'completed') {
            if ($RunDetails.event -cne 'workflow_dispatch' -or $RunDetails.head_branch -cne $Branch -or
                $RunDetails.display_title -cne "$($Spec.TitlePrefix) $Version" -or
                $RunDetails.path -cne ".github/workflows/$($Spec.Workflow)") {
                throw "云端工作流身份与当前发布不匹配。"
            }
            return $RunDetails
        }
        Start-Sleep -Seconds 15
    }
}

function Copy-ReleaseArtifact {
    param([string]$Source, [string]$Destination)
    if ((Test-Path -LiteralPath $Destination -PathType Leaf) -and
        (Get-FileHash -LiteralPath $Source).Hash -eq (Get-FileHash -LiteralPath $Destination).Hash) { return }
    Copy-Item -LiteralPath $Source -Destination "$Destination.partial" -Force
    Move-Item -LiteralPath "$Destination.partial" -Destination $Destination -Force
}

function Move-OldArtifacts {
    param([string]$Directory, [string]$CurrentName)
    $Pattern = switch -Wildcard ($CurrentName) {
        '*-Windows-*' { '^Glimmer-Windows-v(?<version>[0-9]+\.[0-9]+\.[0-9]+)-x64-Setup\.exe$' }
        '*.zip' { '^Glimmer-macOS-v(?<version>[0-9]+\.[0-9]+\.[0-9]+)-arm64\.zip$' }
        '*.dmg' { '^Glimmer-macOS-v(?<version>[0-9]+\.[0-9]+\.[0-9]+)-arm64\.dmg$' }
        '*.apk' { '^Glimmer-Android-v(?<version>[0-9]+\.[0-9]+\.[0-9]+)\.apk(?:\.idsig)?$' }
        '*.ipa' { '^Glimmer-iOS-v(?<version>[0-9]+\.[0-9]+\.[0-9]+)\.ipa$' }
    }
    $Old = Join-Path $Directory 'old'
    Get-ChildItem -LiteralPath $Directory -File -Filter 'Glimmer-*' | ForEach-Object {
        if ($_.Name -match $Pattern -and [version]$Matches.version -lt [version]$Version) {
            New-Item -ItemType Directory -Path $Old -Force | Out-Null
            $Destination = Join-Path $Old $_.Name
            if (Test-Path -LiteralPath $Destination) {
                $Destination = Join-Path $Old ($_.BaseName + '-' + [guid]::NewGuid().ToString('N') + $_.Extension)
            }
            Move-Item -LiteralPath $_.FullName -Destination $Destination
        }
    }
}

function Invoke-TransferRequest {
    param([string]$Method, [string]$Route, [string]$Path)
    $Runtime = Get-GlimmerLocalRuntime
    $Request = [Net.HttpWebRequest]::Create("http://127.0.0.1:$($Runtime.Port)/api/custom/file-transfer/$Route")
    $Request.Proxy = $null
    $Request.AllowAutoRedirect = $false
    $Request.Method = $Method
    $Request.Headers['Authorization'] = "Bearer $Token"
    try {
        if ($Path) {
            $InputStream = [IO.File]::OpenRead($Path)
            try {
                $Request.ContentLength = $InputStream.Length
                $Request.ContentType = 'application/octet-stream'
                $Request.AllowWriteStreamBuffering = $false
                $OutputStream = $Request.GetRequestStream()
                try { $InputStream.CopyTo($OutputStream) } finally { $OutputStream.Dispose() }
            } finally { $InputStream.Dispose() }
        }
        $Response = $Request.GetResponse()
        try {
            if ([int]$Response.StatusCode -notin @(200, 201)) { throw '中转站返回了意外状态。' }
            $Reader = New-Object IO.StreamReader($Response.GetResponseStream())
            try { $Result = $Reader.ReadToEnd() | ConvertFrom-Json }
            catch { throw '中转站返回的内容无法读取。' }
            finally { $Reader.Dispose() }
            if (-not $Result.ok) { throw '中转站没有确认操作成功。' }
            return $Result
        } finally { $Response.Dispose() }
    } catch [Net.WebException] {
        if ($_.Exception.Response) {
            $Status = [int]$_.Exception.Response.StatusCode
            $_.Exception.Response.Dispose()
            if ($Status -eq 401) { throw '中转站返回 401。请恢复公共本地会话令牌后原样重跑。' }
            if ($Status -eq 404 -and $Method -eq 'DELETE') { return }
            throw "中转站返回 HTTP $Status。"
        }
        throw '连接本机微光中转站失败，请确认微光正在运行。'
    }
}

$Step = '检查发版参数和更新记录'
$Lock = $null
$OldPath = $env:PATH
$OldConsoleEncoding = [Console]::OutputEncoding
$OldReuseResourceMonitor = $env:T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR
$OldDesktopVersion = $env:T3CODE_DESKTOP_VERSION
$OldTemp = $env:TEMP
$OldTmp = $env:TMP
Push-Location $Root
try {
    $Platforms = @(($Platforms -join ',') -split ',' | ForEach-Object { $_.Trim().ToLowerInvariant() } | Select-Object -Unique)
    if ($Platforms | Where-Object { $_ -notin @('win', 'mac', 'android', 'ios') }) {
        throw '发版平台必须是 win、mac、android 或 ios，可以用逗号分隔。'
    }
    if ($UpdateLocal -and 'win' -notin $Platforms) { throw '-UpdateLocal 需要同时选择 win。' }
    $VersionFile = Join-Path $Root 'stardust.version.json'
    $CurrentVersion = Get-GlimmerVersion $Root
    $Version = Get-GlimmerVersion $Root $Version
    if ([version]$Version -lt [version]$CurrentVersion) { throw "发版版本不能低于版本清单中的 $CurrentVersion。" }
    $Notes = Get-GlimmerReleaseNotes (Get-Content -LiteralPath 'GLIMMER_CHANGELOG.md' -Raw -Encoding UTF8) $Version
    $Names = Get-GlimmerAssetNames $Version
    $Tag = "v$Version"
    $Title = "微光 $Tag"
    $Origin = Invoke-ReleaseCommand git @('remote', 'get-url', 'origin')
    $PushOrigin = Invoke-ReleaseCommand git @('remote', 'get-url', '--push', 'origin')
    if ($Origin -cne $PushOrigin -or $Origin -notmatch '^(?:https://github\.com/|git@github\.com:)([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+?)(?:\.git)?$') {
        throw '请把 origin 的读取和推送地址设为同一个 GitHub 仓库。'
    }
    $Repository = $Matches[1]
    $CurrentBranch = Invoke-ReleaseCommand git @('branch', '--show-current')
    $Bin = Join-Path $Root 'node_modules\.bin'
    $ReleaseFiles = @('stardust.version.json', 'GLIMMER_CHANGELOG.md', 'apps/server/package.json',
        'apps/desktop/package.json', 'apps/web/package.json', 'packages/contracts/package.json')
    $ManifestMismatches = @($ReleaseFiles | Where-Object { $_ -like '*/package.json' } |
        Where-Object { (Get-Content -LiteralPath $_ -Raw -Encoding UTF8 | ConvertFrom-Json).version -ne $Version })
    $MissingTools = @(foreach ($ToolName in @('node', 'gh')) {
        if (-not (Get-Command $ToolName -ErrorAction SilentlyContinue)) { $ToolName }
    })
    if (-not (Test-Path -LiteralPath (Join-Path $Bin 'vp.cmd'))) { $MissingTools += 'node_modules\.bin\vp.cmd' }
    if ($DryRun -and $CurrentVersion -ne $Version) { Write-Host "版本将从 $CurrentVersion 更新到 $Version。" }

    if ($DryRun) {
        Write-Host "[试运行] $Title ｜ $($Platforms -join '、') ｜ $Repository"
        Write-Host "已找到 v$Version 的最新更新记录。将同步版本号，$($ManifestMismatches.Count) 个发布清单需要修改。"
        if ($CurrentBranch -ne $Branch) { Write-Warning "实际发版请在 $Branch 分支运行。当前分支为 $CurrentBranch。" }
        if ($MissingTools.Count) { Write-Warning "实际发版前请准备：$($MissingTools -join '、')。" }
        if (-not $SkipTests) { Write-Host '将运行发版脚本测试。' }
        Write-Host "将提交版本和更新记录并推送 $Branch。所选安装包核对完成后再推送 $Tag 标签。"
        foreach ($Platform in $Platforms) { Write-Host "将构建或复用 $($Names[$Platform])。" }
        if ('win' -in $Platforms) { Write-Host '将生成 release\custom-win-next，校验安装包上传成功后才设为最新发布。' }
        else { Write-Host '这次不包含 Windows 包；本版发布里已有核对过的 Windows 安装包时保持最新，否则不设为最新。' }
        if ('mac' -in $Platforms) { Write-Host '将触发 macOS (arm64) 云端打包并下载 DMG 安装镜像。' }
        if ('android' -in $Platforms) {
            if ($LocalAndroid) { Write-Host '将在本机编译并签名 Android 安装包。' }
            else { Write-Host '将触发 Android 云端打包并下载固定签名产物。' }
        }
        if ('ios' -in $Platforms) { Write-Host '将触发 iOS 打包并下载产物，截图流程独立运行。' }
        Write-Host "将以「$Title」发布，使用本版更新记录，并把产物存入 $ReleaseDir。"
        if ($Platforms | Where-Object { $_ -in @('android', 'ios') }) {
            Write-Host "将同步手机包到 $MobileDir 和文件中转站，再归档或清理对应平台的旧包。"
        }
        Write-Host '旧版归档每个软件的每个平台只留最近 3 个版本。'
        if ($UpdateLocal) { Write-Host '发布完成后将重启并更新本机微光。' }
        Write-Host '试运行结束，未改版本、打包、推送或上传。'
        return
    }

    if ($CurrentBranch -ne $Branch) { throw "请切换到 $Branch 后重跑。" }
    if ($LocalAndroid -and 'android' -in $Platforms -and ($env:GLIMMER_ANDROID_CERT_SHA256 -replace ':','') -notmatch '^[0-9a-f]{64}$') {
        throw '本地正式打包前需用 GLIMMER_ANDROID_CERT_SHA256 指定可信的签名证书指纹。'
    }
    if ($MissingTools.Count) { throw "请先准备：$($MissingTools -join '、')。" }
    [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
    $env:PATH = "$Bin;$OldPath"
    $env:T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR = 'true'
    $env:T3CODE_DESKTOP_VERSION = $Version
    $FallbackTemp = if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Temp' } else { '' }
    $SafeTemp = Resolve-GlimmerSafeTempDir $env:TEMP $FallbackTemp
    if ($SafeTemp -and $SafeTemp -ne $env:TEMP) {
        New-Item -ItemType Directory -Path $SafeTemp -Force | Out-Null
        $env:TEMP = $SafeTemp
        $env:TMP = $SafeTemp
    }

    $Step = '检查仓库状态和发布权限'
    Write-Host "[微光] $Step"
    $null = Invoke-ReleaseCommand gh @('api', "repos/$Repository")
    New-Item -ItemType Directory -Path $ReleaseDir -Force | Out-Null
    try {
        $Lock = [IO.File]::Open((Join-Path $ReleaseDir '.release-lock-v2'), 'CreateNew', 'ReadWrite', 'None')
    } catch [IO.IOException] {
        throw '已有其他微光发版正在进行，请等它完成后重跑。'
    }
    $Dirty = Get-GlimmerReleaseDirtyFiles (Invoke-ReleaseCommand git @('status', '--porcelain', '--untracked-files=all')) $ReleaseFiles
    $RemoteTag = Invoke-ReleaseCommand git @('ls-remote', '--tags', 'origin', "refs/tags/$Tag", "refs/tags/$Tag^{}")
    $LocalTag = Invoke-ReleaseCommand git @('tag', '--list', $Tag)
    $Head = Invoke-ReleaseCommand git @('rev-parse', 'HEAD')
    if ($LocalTag -and (Invoke-ReleaseCommand git @('rev-parse', "$Tag^{}")) -cne $Head) {
        throw "$Tag 已指向另一个提交。请在原发版提交重跑，或使用新版本号。"
    }
    if ($RemoteTag) {
        $TagLines = @($RemoteTag -split '\r?\n')
        $TagLine = $TagLines | Where-Object { $_.EndsWith("^{}") } | Select-Object -First 1
        if (-not $TagLine) { $TagLine = $TagLines[0] }
        if (($TagLine -split "\t")[0] -cne $Head) {
            throw "远端 $Tag 已指向另一个提交，请使用新版本号。"
        }
    }
    if (($LocalTag -or $RemoteTag) -and ($Dirty.Count -or $CurrentVersion -ne $Version -or $ManifestMismatches.Count)) {
        throw "$Tag 已标记当前提交。修改已标记的发版内容需要新版本号。"
    }

    if (-not $SkipTests) {
        $Step = '运行发版脚本测试'
        Write-Host "[微光] $Step"
        & (Join-Path $PSScriptRoot 'release-glimmer.test.ps1')
        Invoke-ReleaseCommand vp @('test', 'run', 'scripts/build-desktop-artifact.test.ts',
            'scripts/update-release-package-versions.test.ts') | Write-Host
    }

    $Step = '同步版本、提交并推送分支'
    Write-Host "[微光] $Step"
    if ($Version -ne $CurrentVersion) {
        $Manifest = Get-Content -LiteralPath $VersionFile -Raw -Encoding UTF8 | ConvertFrom-Json
        $Manifest.version = $Version
        [IO.File]::WriteAllText($VersionFile, (($Manifest | ConvertTo-Json -Depth 10) + [char]10))
    }
    if ($ManifestMismatches.Count) {
        $null = Invoke-ReleaseCommand node @('scripts/update-release-package-versions.ts', $Version)
    }
    if (Invoke-ReleaseCommand git (@('status', '--porcelain', '--') + $ReleaseFiles)) {
        $null = Invoke-ReleaseCommand git (@('add', '--') + $ReleaseFiles)
        $null = Invoke-ReleaseCommand git (@('commit', '-m', "chore(glimmer): 发布 $Tag", '--') + $ReleaseFiles)
        $Head = Invoke-ReleaseCommand git @('rev-parse', 'HEAD')
    }
    $null = Invoke-ReleaseCommand git @('push', 'origin', "HEAD:refs/heads/$Branch")

    $StageDir = Join-Path $Root "release\glimmer-$Version-$Head"
    New-Item -ItemType Directory -Path $StageDir -Force | Out-Null
    (Get-Item -LiteralPath $StageDir).LastWriteTimeUtc = [datetime]::UtcNow
    $Names['macZip'] = [IO.Path]::ChangeExtension($Names.mac, '.zip')
    $AssetKeys = @($Platforms)
    if ('mac' -in $Platforms) { $AssetKeys += 'macZip' }
    $Assets = @{}
    $Hashes = @{}
    foreach ($Platform in $AssetKeys) {
        $Name = $Names[$Platform]
        $Assets[$Platform] = Join-Path $ReleaseDir $Name
        if ($Platform -in @('android', 'ios')) { continue }
        $Receipt = Join-Path $StageDir "$Name.release-v2.sha256"
        if ((Test-Path -LiteralPath $Receipt -PathType Leaf) -and (Test-Path -LiteralPath $Assets[$Platform] -PathType Leaf) -and
            (Get-Item -LiteralPath $Assets[$Platform]).Length -gt 0) {
            $Actual = (Get-FileHash -LiteralPath $Assets[$Platform]).Hash
            if ($Actual -ceq (Get-Content -LiteralPath $Receipt -Raw).Trim()) {
                $Hashes[$Platform] = $Actual
                Write-Host "[微光] 复用已核对的 $Name。"
            }
        }
    }

    if ('mac' -in $Platforms -and -not $Hashes.ContainsKey('macZip')) {
        $Hashes.Remove('mac')
    }
    $CloudRunIds = @{}
    foreach ($CloudPlatform in @('mac', 'android', 'ios')) {
        if ($CloudPlatform -eq 'android' -and $LocalAndroid) { continue }
        if ($CloudPlatform -in $Platforms -and -not $Hashes.ContainsKey($CloudPlatform)) {
            $Spec = $CloudWorkflows[$CloudPlatform]
            $Step = "启动或续跑 $($Spec.Label) 云端打包"
            Write-Host "[微光] $Step"
            $CloudRunIds[$CloudPlatform] = Start-GlimmerCloudRun $Spec $Version $Head
        }
    }

    foreach ($Platform in $Platforms) {
        $Name = $Names[$Platform]
        $BuiltArtifact = Join-Path $StageDir $Name
        if ($Platform -eq 'win') {
            $NextDir = Join-Path $Root 'release\custom-win-next'
            $NextExe = Join-Path $NextDir 'win-unpacked\Glimmer.exe'
            $LiveExe = Join-Path $Root 'release\custom-win\win-unpacked\Glimmer.exe'
            $PortableReceipt = Join-Path $StageDir 'portable.sha256'
            $Ready = $false
            if (Test-Path -LiteralPath $PortableReceipt -PathType Leaf) {
                $PortableHash = (Get-Content -LiteralPath $PortableReceipt -Raw).Trim()
                foreach ($Exe in @($NextExe, $LiveExe)) {
                    if ((Test-GlimmerPortableVersion $Exe $Version) -and
                        (Get-FileHash -LiteralPath $Exe).Hash -ceq $PortableHash) { $Ready = $true; break }
                }
            }
            if ($Ready -and $Hashes.ContainsKey($Platform) -and
                (Test-GlimmerPortableVersion $Assets[$Platform] $Version)) { continue }

            $Step = '构建 Windows 便携版和安装包'
            Write-Host "[微光] $Step"
            & (Join-Path $PSScriptRoot 'build-win-custom.ps1') -Target nsis-with-unpacked -OutputDir $NextDir
            if (-not (Test-GlimmerPortableVersion $NextExe $Version)) { throw "便携版版本与 $Tag 不符。" }
            (Get-FileHash -LiteralPath $NextExe).Hash | Set-Content -LiteralPath $PortableReceipt -Encoding ASCII
            $Installer = Join-Path $NextDir "Stardust-v$Version-Windows-x64-Setup.exe"
            if (-not (Test-GlimmerPortableVersion $Installer $Version)) { throw "Windows 安装包版本与 $Tag 不符。" }
            Move-Item -LiteralPath $Installer -Destination $BuiltArtifact -Force
        } elseif ($Hashes.ContainsKey($Platform)) { continue }

        if ($Platform -ne 'win') {
            $Step = "构建或下载 $Name"
            Write-Host "[微光] $Step"
        }
        switch ($Platform) {
            'mac' {
                $Spec = $CloudWorkflows['mac']
                $RunId = $CloudRunIds['mac']
                $RunDetails = Wait-GlimmerCloudRun $RunId $Spec $Version
                if ($RunDetails.head_sha -cne $Head -or $RunDetails.conclusion -cne 'success') {
                    throw "macOS 云端打包任务 $RunId 未成功或与当前发版提交不符（状态：$($RunDetails.conclusion)）。"
                }
                $DownloadDir = Join-Path $StageDir ("mac-" + [guid]::NewGuid().ToString('N'))
                $null = Invoke-ReleaseCommand gh @('run', 'download', "$RunId", '-R', $Repository, '-n', $Spec.ArtifactName, '-D', $DownloadDir)
                $BuiltArtifact = Join-Path $DownloadDir $Name
                $BuiltZip = Join-Path $DownloadDir $Names.macZip
                if (-not (Test-Path -LiteralPath $BuiltZip -PathType Leaf) -or
                    (Get-Item -LiteralPath $BuiltZip).Length -le 0) {
                    throw "没有找到有效的 macOS 更新包：$BuiltZip"
                }
                $Hashes.macZip = (Get-FileHash -LiteralPath $BuiltZip).Hash
                Copy-ReleaseArtifact $BuiltZip $Assets.macZip
                if ((Get-FileHash -LiteralPath $Assets.macZip).Hash -cne $Hashes.macZip) {
                    throw '保存后的 macOS 更新包校验值与原产物不符。'
                }
                $Hashes.macZip | Set-Content -LiteralPath (Join-Path $StageDir "$($Names.macZip).release-v2.sha256") -Encoding ASCII
            }
            'android' {
                if ($LocalAndroid) {
                    & (Join-Path $PSScriptRoot 'build-android-custom.ps1') -Version $Version -OutApk $BuiltArtifact
                } else {
                    $Spec = $CloudWorkflows['android']
                    $RunId = $CloudRunIds['android']
                    $RunDetails = Wait-GlimmerCloudRun $RunId $Spec $Version
                    if ($RunDetails.head_sha -cne $Head -or $RunDetails.conclusion -cne 'success') {
                        throw "Android 云端打包任务 $RunId 未成功或与当前发版提交不符（状态：$($RunDetails.conclusion)）。"
                    }
                    $DownloadDir = Join-Path $StageDir ("android-" + [guid]::NewGuid().ToString('N'))
                    $null = Invoke-ReleaseCommand gh @('run', 'download', "$RunId", '-R', $Repository, '-n', $Spec.ArtifactName, '-D', $DownloadDir)
                    $BuiltArtifact = Join-Path $DownloadDir $Name
                }
            }
            'ios' {
                $Spec = $CloudWorkflows['ios']
                $RunId = $CloudRunIds['ios']
                $RunDetails = Wait-GlimmerCloudRun $RunId $Spec $Version
                if ($RunDetails.head_sha -cne $Head -or $RunDetails.conclusion -cne 'success') {
                    throw "iOS 打包任务 $RunId 未成功或与当前发版提交不符（状态：$($RunDetails.conclusion)）。"
                }
                $DownloadDir = Join-Path $StageDir ("ios-" + [guid]::NewGuid().ToString('N'))
                $null = Invoke-ReleaseCommand gh @('run', 'download', "$RunId", '-R', $Repository, '-n', $Spec.ArtifactName, '-D', $DownloadDir)
                $BuiltArtifact = Join-Path $DownloadDir $Name
            }
        }
        $Step = "校验并保存 $Name"
        Write-Host "[微光] $Step"
        if (-not (Test-Path -LiteralPath $BuiltArtifact -PathType Leaf) -or (Get-Item -LiteralPath $BuiltArtifact).Length -le 0) {
            throw "没有找到有效的安装包：$BuiltArtifact"
        }
        if ($Platform -eq 'ios' -or ($Platform -eq 'android' -and -not $LocalAndroid)) {
            $null = Invoke-ReleaseCommand node @('.github/scripts/glimmer-mobile-artifact.mjs', 'verify', $Platform, $BuiltArtifact, $Version, $Head)
        }
        $Hashes[$Platform] = (Get-FileHash -LiteralPath $BuiltArtifact).Hash
        Copy-ReleaseArtifact $BuiltArtifact $Assets[$Platform]
        if ((Get-FileHash -LiteralPath $Assets[$Platform]).Hash -cne $Hashes[$Platform]) {
            throw "保存后的 $Name 校验值与原产物不符。"
        }
        if ($Platform -notin @('android', 'ios')) {
            $Hashes[$Platform] | Set-Content -LiteralPath (Join-Path $StageDir "$Name.release-v2.sha256") -Encoding ASCII
        }
    }

    $Step = '推送已核对产物的发版标签'
    Write-Host "[微光] $Step"
    if (-not $LocalTag) { $null = Invoke-ReleaseCommand git @('tag', $Tag, $Head) }
    if (-not $RemoteTag) { $null = Invoke-ReleaseCommand git @('push', 'origin', "refs/tags/$Tag") }

    $Step = '创建 GitHub 发布并校验上传的安装包'
    Write-Host "[微光] $Step"
    $NotesFile = Join-Path $StageDir 'release-notes.md'
    [IO.File]::WriteAllText($NotesFile, $Notes + [char]10)
    $ReleaseOptions = @('-R', $Repository, '--title', $Title, '--notes-file', $NotesFile)
    $Release = Read-GitHub "releases/tags/$Tag" -AllowMissing
    if (-not $Release) {
        # GitHub's tag lookup may only return published releases.
        $DraftQuery = '.[] | select(.draft and .tag_name == "TAG")'.Replace('TAG', $Tag)
        $DraftArgs = @('api', "repos/$Repository/releases?per_page=100", '--paginate', '--jq', $DraftQuery.Replace('"', '\"'))
        $Draft = Invoke-ReleaseCommand gh $DraftArgs
        if ($Draft) { $Release = $Draft | ConvertFrom-Json }
        else {
            $null = Invoke-ReleaseCommand gh (@('release', 'create', $Tag, '--draft', '--verify-tag', '--latest=false') + $ReleaseOptions)
            $ReleaseId = Invoke-ReleaseCommand gh @('release', 'view', $Tag, '-R', $Repository, '--json', 'databaseId', '--jq', '.databaseId')
            $Release = Read-GitHub "releases/$ReleaseId"
        }
    }
    foreach ($Platform in $AssetKeys) {
        $Name = $Names[$Platform]
        $Asset = $Release.assets | Where-Object { $_.name -ceq $Name } | Select-Object -First 1
        if (Test-GlimmerUploadedAsset $Asset $Name $Hashes[$Platform]) { continue }
        if ($Asset -and $Asset.state -eq 'uploaded') {
            throw "GitHub 上的 $Name 与本地文件不同。请核对已有安装包，或使用新版本号。"
        }
        $UploadArgs = @('release', 'upload', $Tag, $Assets[$Platform], '-R', $Repository)
        if ($Asset) { $UploadArgs += '--clobber' }
        $null = Invoke-ReleaseCommand gh $UploadArgs
    }
    $Release = Read-GitHub "releases/$($Release.id)"
    foreach ($Platform in $AssetKeys) {
        $Name = $Names[$Platform]
        $Asset = $Release.assets | Where-Object { $_.name -ceq $Name } | Select-Object -First 1
        if (-not (Test-GlimmerUploadedAsset $Asset $Name $Hashes[$Platform])) { throw "GitHub 尚未确认 $Name 的校验值。" }
    }
    $LatestRelease = Read-GitHub 'releases/latest' -AllowMissing
    $LatestTag = if ($LatestRelease) { $LatestRelease.tag_name } else { '' }
    $WindowsAsset = $Release.assets | Where-Object { $_.name -ceq $Names.win } | Select-Object -First 1
    # A mobile-only follow-up keeps the release latest when this version's verified Windows build is already on it.
    $WindowsReceipt = Join-Path $StageDir "$($Names.win).release-v2.sha256"
    $WindowsHash = ''
    if ($Hashes.ContainsKey('win')) { $WindowsHash = $Hashes['win'] }
    elseif (Test-Path -LiteralPath $WindowsReceipt -PathType Leaf) { $WindowsHash = (Get-Content -LiteralPath $WindowsReceipt -Raw).Trim() }
    $MakeLatest = Test-GlimmerLatest $WindowsAsset $Version $WindowsHash $LatestTag
    $LatestOption = if ($MakeLatest) { '--latest=true' } else { '--latest=false' }
    if ($Release.draft -or $Release.prerelease -or $Release.name -cne $Title -or ([string]$Release.body).Trim() -cne $Notes.Trim() -or
        ($MakeLatest -and $LatestTag -cne $Tag) -or (-not $MakeLatest -and $LatestTag -ceq $Tag)) {
        $null = Invoke-ReleaseCommand gh (@('release', 'edit', $Tag, '--draft=false', '--prerelease=false', $LatestOption) + $ReleaseOptions)
    }
    if ($MakeLatest -and (Read-GitHub 'releases/latest').tag_name -cne $Tag) { throw 'GitHub 还没有把本版设为最新发布。' }
    if (-not $MakeLatest) {
        $VerifiedLatest = Read-GitHub 'releases/latest' -AllowMissing
        if ($VerifiedLatest -and $VerifiedLatest.tag_name -ceq $Tag) {
            throw 'GitHub 仍将本版列为最新发布，请检查发布设置。'
        }
    }

    $MobilePlatforms = @($Platforms | Where-Object { $_ -in @('android', 'ios') })
    if ($MobilePlatforms.Count) {
        $Step = '同步手机包到文件中转站'
        Write-Host "[微光] $Step"
        New-Item -ItemType Directory -Path $MobileDir -Force | Out-Null
        try {
            $Token = (Get-Content -LiteralPath (Join-Path (Join-Path (Get-GlimmerHome) "userdata") "secrets\agent-shared-session.json") -Raw -Encoding UTF8 | ConvertFrom-Json).token
            if ($Token -cnotmatch '\A[A-Za-z0-9._~+/=-]+\z') { throw '令牌字段无效。' }
        } catch { throw '无法读取公共本地会话令牌，请核对令牌文件。' }
        $Items = (Invoke-TransferRequest GET 'items').items
        foreach ($Platform in $MobilePlatforms) {
            $Name = $Names[$Platform]
            Copy-ReleaseArtifact $Assets[$Platform] (Join-Path $MobileDir $Name)
            $Size = (Get-Item -LiteralPath $Assets[$Platform]).Length
            if (-not ($Items | Where-Object { $_.kind -eq 'file' -and $_.name -ceq $Name -and $_.sizeBytes -eq $Size })) {
                $Uploaded = (Invoke-TransferRequest POST ('upload?name=' + [uri]::EscapeDataString($Name)) $Assets[$Platform]).item
                if ($Uploaded.name -cne $Name -or $Uploaded.sizeBytes -ne $Size) {
                    throw "中转站没有确认完整保存 $Name。"
                }
            }
        }
        foreach ($Item in $Items) {
            if ($Item.kind -eq 'file' -and $Item.name -cmatch '^Glimmer-(?<platform>Android|iOS)-v(?<version>[0-9]+\.[0-9]+\.[0-9]+)\.(?<ext>apk|ipa)$' -and
                $Matches.platform.ToLowerInvariant() -in $MobilePlatforms -and
                $Matches.ext -ceq $(if ($Matches.platform -eq 'Android') { 'apk' } else { 'ipa' }) -and
                [version]$Matches.version -lt [version]$Version) {
                $null = Invoke-TransferRequest DELETE ('items/' + [uri]::EscapeDataString($Item.id))
            }
        }
    }

    $Step = '归档本地旧版安装包'
    Write-Host "[微光] $Step"
    foreach ($Platform in $AssetKeys) { Move-OldArtifacts $ReleaseDir $Names[$Platform] }
    foreach ($Platform in $MobilePlatforms) { Move-OldArtifacts $MobileDir $Names[$Platform] }
    $Prune = Join-Path $PSScriptRoot 'prune-glimmer-old-releases.ps1'
    & $Prune -OldDir (Join-Path $ReleaseDir 'old')
    if ($MobilePlatforms.Count) { & $Prune -OldDir (Join-Path $MobileDir 'old') }
    Remove-GlimmerOldStageDirectories (Join-Path $Root 'release')
    if ($UpdateLocal) {
        $Step = '更新并重启本机微光'
        Write-Host "[微光] $Step"
        # Run detached: this script usually runs inside Glimmer and is killed with it.
        $UpdateLog = Join-Path $Root 'release\update-local-glimmer.log'
        Start-GlimmerDetachedUpdate (Join-Path $PSScriptRoot 'update-local-glimmer.ps1') $Root $Version $UpdateLog
        Write-Host "已在后台更新本机微光，几秒后会重新打开。出错时看 $UpdateLog。"
    }
    Write-Host "[微光] $Title 发布完成。https://github.com/$Repository/releases/tag/$Tag"
} catch {
    $Retry = ".\scripts\release-glimmer.ps1"
    if ($Version) { $Retry += " -Version $Version" }
    $Retry += " -Platforms $($Platforms -join ',')"
    if ($DryRun) { $Retry += ' -DryRun' }
    if ($UpdateLocal) { $Retry += ' -UpdateLocal' }
    if ($SkipTests) { $Retry += ' -SkipTests' }
    if ($LocalAndroid) { $Retry += ' -LocalAndroid' }
    throw "微光发版在「$Step」失败。$($_.Exception.Message) 修好后可原样重跑：$Retry"
} finally {
    if ($Lock) {
        $Lock.Dispose()
        [IO.File]::Delete((Join-Path $ReleaseDir '.release-lock-v2'))
    }
    $env:PATH = $OldPath
    [Console]::OutputEncoding = $OldConsoleEncoding
    $env:T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR = $OldReuseResourceMonitor
    $env:T3CODE_DESKTOP_VERSION = $OldDesktopVersion
    $env:TEMP = $OldTemp
    $env:TMP = $OldTmp
    Pop-Location
}
