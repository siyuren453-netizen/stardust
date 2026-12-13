#requires -Version 5.1

function Get-GlimmerHome {
    $configured = @($env:T3CODE_HOME, $env:STARDUST_CUSTOM_HOME) |
        Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Select-Object -First 1
    if (-not $configured) { return (Join-Path $HOME '.stardust-custom') }
    $configured = $configured.Trim()
    if ($configured -eq '~') { return $HOME }
    if ($configured -match '^~[/\\]') { return (Join-Path $HOME $configured.Substring(2)) }
    return [IO.Path]::GetFullPath($configured)
}

function Get-GlimmerLocalRuntime {
    $stateDir = Join-Path (Get-GlimmerHome) 'userdata'
    $runtime = Get-Content -LiteralPath (Join-Path $stateDir 'server-runtime.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($runtime.port -isnot [ValueType] -or $runtime.port -ne [int]$runtime.port -or $runtime.port -lt 1 -or $runtime.port -gt 65535) {
        throw '微光运行记录缺少有效端口。'
    }
    return [pscustomobject]@{ StateDir = $stateDir; Port = [int]$runtime.port }
}

function Get-GlimmerVersion {
    param([string]$Root, [string]$Version)
    if (-not $Version) {
        $Version = (Get-Content -LiteralPath (Join-Path $Root 'stardust.version.json') -Raw -Encoding UTF8 |
            ConvertFrom-Json).version
    }
    if ($Version -cnotmatch '\A[1-9][0-9]{0,4}\.(?:0|[1-9][0-9]{0,4})\.(?:0|[1-9][0-9]{0,4})\z' -or
        ($Version.Split('.') | Where-Object { [int]$_ -gt 65535 })) {
        throw '版本号必须是三段数字，例如 2.7.9，第一段须大于零，每段最多 65535，且不能有前导零。'
    }
    return $Version
}

function Get-GlimmerReleaseNotes {
    param([string]$Changelog, [string]$Version)
    $Headings = [regex]::Matches($Changelog, '(?m)^##[ \t]+.+\r?$')
    $Pattern = '^## v' + [regex]::Escape($Version) + '（(?<date>[0-9]{4}-[0-9]{2}-[0-9]{2})）[ \t]*\r?$'
    $Date = [datetime]::MinValue
    if ($Headings.Count -eq 0 -or $Headings[0].Value -cnotmatch $Pattern -or
        -not [datetime]::TryParseExact($Matches.date, 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture,
            [Globalization.DateTimeStyles]::None, [ref]$Date)) {
        throw "请先在 GLIMMER_CHANGELOG.md 最上方写好 ## v$Version（年-月-日）和本版更新内容。"
    }
    $Start = $Headings[0].Index
    $End = if ($Headings.Count -gt 1) { $Headings[1].Index } else { $Changelog.Length }
    $Notes = $Changelog.Substring($Start, $End - $Start).Trim()
    $Notes = ($Notes -replace '\r?\n[ \t]*---[ \t]*\z', '').TrimEnd()
    if ($Notes -notmatch '(?m)^[-*][ \t]+\S') {
        throw "请在 GLIMMER_CHANGELOG.md 的 v$Version 条目下写明使用者能看到的变化。"
    }
    return $Notes
}

function Get-GlimmerAssetNames {
    param([string]$Version)
    return @{
        win = "Glimmer-Windows-v$Version-x64-Setup.exe"
        mac = "Glimmer-macOS-v$Version-arm64.dmg"
        android = "Glimmer-Android-v$Version.apk"
        ios = "Glimmer-iOS-v$Version.ipa"
    }
}

function Test-GlimmerUploadedAsset {
    param($Asset, [string]$Name, [string]$Hash)
    return ($null -ne $Asset -and $Asset.name -ceq $Name -and $Asset.state -ceq 'uploaded' -and
        $Asset.size -gt 0 -and $Asset.digest -ceq "sha256:$($Hash.ToLowerInvariant())" -and
        $Hash -match '\A[0-9a-f]{64}\z')
}

function Test-GlimmerLatest {
    param($WindowsAsset, [string]$Version, [string]$WindowsHash, [string]$CurrentLatestTag)
    if (-not $WindowsHash -and $CurrentLatestTag -ceq "v$Version") { return $true }
    if (-not (Test-GlimmerUploadedAsset $WindowsAsset (Get-GlimmerAssetNames $Version).win $WindowsHash)) {
        return $false
    }
    return ($CurrentLatestTag -notmatch '^v([0-9]+\.[0-9]+\.[0-9]+)$' -or
        [version]$Matches[1] -le [version]$Version)
}

function Test-GlimmerPortableVersion {
    param([string]$ExePath, [string]$Version)
    return ((Test-Path -LiteralPath $ExePath -PathType Leaf) -and
        (Get-Item -LiteralPath $ExePath).VersionInfo.ProductVersion -in @($Version, "$Version.0"))
}

function Get-GlimmerReleaseDirtyFiles {
    param([string]$PorcelainOutput, [string[]]$AllowedFiles)
    $Files = @()
    foreach ($Line in @($PorcelainOutput.Trim([char]13, [char]10) -split '\r?\n' | Where-Object { $_ })) {
        if ($Line.Length -lt 4 -or $Line.Substring(0, 2) -match '[DRCU?!]' -or $Line.Substring(3) -cnotin $AllowedFiles) {
            throw '工作区还有其他改动，请先保存到独立提交，再发版。'
        }
        $Files += $Line.Substring(3)
    }
    return ,$Files
}

function Test-GlimmerMissingResponse {
    param([string]$Message)
    return ($Message -match '(?m)^(?:gh(?:\.exe)?\s*:\s*)?gh:\s.+\(HTTP 404\)\s*$')
}

function Resolve-GlimmerSafeTempDir {
    param([string]$CurrentTemp, [string]$FallbackTemp)
    # @electron/asar minimatch skips unpack globs when any ancestor directory starts with '.'.
    if ($CurrentTemp -and ($CurrentTemp -notmatch '(?:^|[\\/])\.[^\\/]+')) {
        return $CurrentTemp
    }
    if ($FallbackTemp -and ($FallbackTemp -notmatch '(?:^|[\\/])\.[^\\/]+')) {
        return $FallbackTemp
    }
    return $CurrentTemp
}

function Remove-GlimmerOldStageDirectories {
    param([string]$ReleaseRoot)
    $Parent = (Resolve-Path -LiteralPath $ReleaseRoot).ProviderPath.TrimEnd('\') + '\'
    Get-ChildItem -LiteralPath $Parent -Directory -Filter 'glimmer-*' |
        Where-Object { $_.Name -cmatch '^glimmer-[0-9]+\.[0-9]+\.[0-9]+-[0-9a-f]{40}$' -and
            -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) } |
        Sort-Object LastWriteTimeUtc -Descending |
        Select-Object -Skip 2 |
        ForEach-Object {
            $Resolved = (Resolve-Path -LiteralPath $_.FullName).ProviderPath
            if ([IO.Path]::GetDirectoryName($Resolved) -eq $Parent.TrimEnd('\')) {
                Remove-Item -LiteralPath $Resolved -Recurse -Force
            }
        }
}

function Start-GlimmerDetachedUpdate {
    param([string]$ScriptPath, [string]$WorkingDirectory, [string]$Version, [string]$LogPath)
    $Command = "& '$($ScriptPath.Replace("'", "''"))' -ExpectedVersion '$Version' -Restart *> '$($LogPath.Replace("'", "''"))'"
    $EncodedCommand = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($Command))
    $PowerShell = Join-Path $PSHOME 'powershell.exe'
    $Startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }
    $Process = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
        CommandLine = ('"{0}" -NoProfile -ExecutionPolicy Bypass -EncodedCommand {1}' -f $PowerShell, $EncodedCommand)
        CurrentDirectory = $WorkingDirectory
        ProcessStartupInformation = $Startup
    }
    if ($Process.ReturnValue -ne 0 -or -not $Process.ProcessId) {
        throw "启动本机更新失败（Windows 返回 $($Process.ReturnValue)）。"
    }
}

function Sync-GlimmerPortableDirectory {
    param(
        [string]$SourceDir,
        [string]$TargetDir,
        [string]$BackupDir,
        [int]$MoveRetries = 5,
        [int]$RetryDelaySeconds = 1
    )
    $HasTarget = Test-Path -LiteralPath $TargetDir -PathType Container
    if (-not $HasTarget) {
        if ([IO.Path]::GetPathRoot($SourceDir) -ieq [IO.Path]::GetPathRoot($TargetDir)) {
            [IO.Directory]::Move($SourceDir, $TargetDir)
        } else {
            Move-Item -LiteralPath $SourceDir -Destination $TargetDir
        }
        return 'moved'
    }
    if ($BackupDir -and (Test-Path -LiteralPath $BackupDir)) {
        Remove-Item -LiteralPath $BackupDir -Recurse -Force -ErrorAction SilentlyContinue
    }
    # Use Win32 atomic Directory.Move instead of PowerShell Move-Item, which can partially relocate
    # unlocked files into BackupDir before failing on a locked sibling file.
    $MovedTarget = $false
    for ($Attempt = 1; $Attempt -le $MoveRetries; $Attempt++) {
        try {
            [IO.Directory]::Move($TargetDir, $BackupDir)
            $MovedTarget = $true
            break
        } catch {
            if ($Attempt -lt $MoveRetries) { Start-Sleep -Seconds $RetryDelaySeconds }
        }
    }
    if ($MovedTarget) {
        try {
            if ([IO.Path]::GetPathRoot($SourceDir) -ieq [IO.Path]::GetPathRoot($TargetDir)) {
                [IO.Directory]::Move($SourceDir, $TargetDir)
            } else {
                Move-Item -LiteralPath $SourceDir -Destination $TargetDir
            }
            return 'swapped'
        } catch {
            if (-not (Test-Path -LiteralPath $TargetDir) -and (Test-Path -LiteralPath $BackupDir)) {
                [IO.Directory]::Move($BackupDir, $TargetDir)
            }
            throw
        }
    }

    # Anti-cheat or antivirus tools (e.g. SGuard64.exe) can keep read handles on unchanged native
    # DLL/.node files. Fall back to a hash-verified transactional in-place overlay so identical
    # locked files stay intact while any mid-update failure rolls back every previous write.
    $SourceResolved = (Resolve-Path -LiteralPath $SourceDir).ProviderPath.TrimEnd('\')
    $TargetResolved = (Resolve-Path -LiteralPath $TargetDir).ProviderPath.TrimEnd('\')
    $RollbackDir = Join-Path ([IO.Path]::GetDirectoryName($TargetResolved)) ('.glimmer-overlay-rollback-' + [guid]::NewGuid().ToString('N'))
    $SourceFiles = @(Get-ChildItem -LiteralPath $SourceResolved -Recurse -File | Sort-Object FullName)
    $ExpectedRelative = @{}
    $BackedUpFiles = New-Object 'System.Collections.Generic.List[object]'
    $CreatedFiles = New-Object 'System.Collections.Generic.List[string]'
    $CreatedDirs = New-Object 'System.Collections.Generic.List[string]'

    try {
        foreach ($File in $SourceFiles) {
            $Relative = $File.FullName.Substring($SourceResolved.Length + 1)
            $ExpectedRelative[$Relative.ToLowerInvariant()] = $true
            $Destination = Join-Path $TargetResolved $Relative
            $ParentDir = [IO.Path]::GetDirectoryName($Destination)
            if (-not (Test-Path -LiteralPath $ParentDir)) {
                $MissingDirs = New-Object 'System.Collections.Generic.List[string]'
                $Cursor = $ParentDir
                while ($Cursor -and -not (Test-Path -LiteralPath $Cursor) -and $Cursor.Length -gt $TargetResolved.Length) {
                    $MissingDirs.Add($Cursor)
                    $Cursor = [IO.Path]::GetDirectoryName($Cursor)
                }
                for ($Index = $MissingDirs.Count - 1; $Index -ge 0; $Index--) {
                    $DirToCreate = $MissingDirs[$Index]
                    New-Item -ItemType Directory -Path $DirToCreate -Force | Out-Null
                    $CreatedDirs.Add($DirToCreate)
                }
            }
            $ExistedBefore = Test-Path -LiteralPath $Destination -PathType Leaf
            if ($ExistedBefore) {
                $SourceHash = (Get-FileHash -LiteralPath $File.FullName).Hash
                $TargetHash = (Get-FileHash -LiteralPath $Destination).Hash
                if ($SourceHash -ceq $TargetHash) { continue }

                $BackupPath = Join-Path $RollbackDir $Relative
                $BackupParent = [IO.Path]::GetDirectoryName($BackupPath)
                if (-not (Test-Path -LiteralPath $BackupParent)) {
                    New-Item -ItemType Directory -Path $BackupParent -Force | Out-Null
                }
                Copy-Item -LiteralPath $Destination -Destination $BackupPath -Force
                $BackedUpFiles.Add(@{
                    Destination = $Destination
                    Backup = $BackupPath
                    OriginalHash = $TargetHash
                })
            } else {
                $CreatedFiles.Add($Destination)
            }
            try {
                Copy-Item -LiteralPath $File.FullName -Destination $Destination -Force
            } catch {
                throw "目标文件被外部程序占用且内容已变更，无法安全原地更新：$Relative（$($_.Exception.Message)）"
            }
        }
    } catch {
        $OriginalError = $_.Exception.Message
        $RollbackErrors = New-Object 'System.Collections.Generic.List[string]'
        for ($Index = $BackedUpFiles.Count - 1; $Index -ge 0; $Index--) {
            $Entry = $BackedUpFiles[$Index]
            try {
                if (Test-Path -LiteralPath $Entry.Destination -PathType Leaf) {
                    $CurrentHash = (Get-FileHash -LiteralPath $Entry.Destination).Hash
                    if ($CurrentHash -ceq $Entry.OriginalHash) { continue }
                }
                Copy-Item -LiteralPath $Entry.Backup -Destination $Entry.Destination -Force
            } catch {
                $RollbackErrors.Add("$($Entry.Destination): $($_.Exception.Message)")
            }
        }
        for ($Index = $CreatedFiles.Count - 1; $Index -ge 0; $Index--) {
            $CreatedPath = $CreatedFiles[$Index]
            if (Test-Path -LiteralPath $CreatedPath -PathType Leaf) {
                try {
                    Remove-Item -LiteralPath $CreatedPath -Force
                } catch {
                    $RollbackErrors.Add("${CreatedPath}: $($_.Exception.Message)")
                }
            }
        }
        for ($Index = $CreatedDirs.Count - 1; $Index -ge 0; $Index--) {
            $CreatedDir = $CreatedDirs[$Index]
            if (Test-Path -LiteralPath $CreatedDir -PathType Container) {
                try {
                    $Remaining = @(Get-ChildItem -LiteralPath $CreatedDir -Force)
                    if ($Remaining.Count -eq 0) {
                        Remove-Item -LiteralPath $CreatedDir -Force
                    }
                } catch {
                    $RollbackErrors.Add("${CreatedDir}: $($_.Exception.Message)")
                }
            }
        }
        if ($RollbackErrors.Count -eq 0) {
            if (Test-Path -LiteralPath $RollbackDir) {
                Remove-Item -LiteralPath $RollbackDir -Recurse -Force -ErrorAction SilentlyContinue
            }
            throw "$OriginalError；已自动回滚本次原地更新的全部变更。"
        }
        throw "$OriginalError；自动回滚部分失败（旧文件备份保留在 $RollbackDir）：$($RollbackErrors -join '; ')"
    }

    if (Test-Path -LiteralPath $RollbackDir) {
        Remove-Item -LiteralPath $RollbackDir -Recurse -Force -ErrorAction SilentlyContinue
    }
    foreach ($Existing in @(Get-ChildItem -LiteralPath $TargetResolved -Recurse -File)) {
        $Relative = $Existing.FullName.Substring($TargetResolved.Length + 1).ToLowerInvariant()
        if (-not $ExpectedRelative.ContainsKey($Relative)) {
            Remove-Item -LiteralPath $Existing.FullName -Force -ErrorAction SilentlyContinue
        }
    }
    Remove-Item -LiteralPath $SourceDir -Recurse -Force -ErrorAction SilentlyContinue
    return 'overlay'
}
