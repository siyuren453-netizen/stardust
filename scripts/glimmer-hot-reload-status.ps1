#requires -Version 5.1

. (Join-Path $PSScriptRoot "glimmer-release-common.ps1")

function Get-HotReloadStatus {
    param([string]$Path, [string]$Token, [int]$Port)

    $request = [Net.HttpWebRequest][Net.WebRequest]::Create("http://127.0.0.1:$Port$Path")
    $request.Proxy = $null
    $request.AllowAutoRedirect = $false
    $request.Timeout = 5000
    $request.ReadWriteTimeout = 5000
    $request.Headers["Authorization"] = "Bearer $Token"
    $request.Headers["x-t3-orchestration-protocol"] = "2"

    $response = $request.GetResponse()
    try {
        if ($response.StatusCode -ne [Net.HttpStatusCode]::OK) {
            throw "微光状态接口返回 $($response.StatusCode)。"
        }
        $reader = New-Object IO.StreamReader($response.GetResponseStream())
        try {
            ConvertFrom-Json -InputObject ($reader.ReadToEnd())
        } finally {
            $reader.Dispose()
        }
    } finally {
        $response.Dispose()
    }
}

function Assert-HotReloadIdle {
    param([object[]]$Targets)

    if ($Targets.Count -eq 0) { return }

    try {
        $runtime = Get-GlimmerLocalRuntime
        $listeners = @(Get-NetTCPConnection -LocalPort $runtime.Port -State Listen | Where-Object {
            $_.LocalAddress -in @("127.0.0.1", "0.0.0.0", "::")
        })
        if ($listeners.Count -eq 0 -or @($listeners | Where-Object {
            $_.OwningProcess -notin $Targets.ProcessId
        }).Count -gt 0) {
            throw "$($runtime.Port) 端口未由本次更新的微光进程提供。"
        }

        $sessionPath = Join-Path $runtime.StateDir "secrets\agent-shared-session.json"
        $session = Get-Content -LiteralPath $sessionPath -Raw | ConvertFrom-Json
        if ([string]::IsNullOrWhiteSpace($session.token)) {
            throw "缺少本地会话凭据。"
        }

        $shell = Get-HotReloadStatus -Path "/api/orchestration/shell" -Token $session.token -Port $runtime.Port
        $builds = Get-HotReloadStatus -Path "/api/custom/build-progress/status" -Token $session.token -Port $runtime.Port
        if ($shell.threads -isnot [array] -or $shell.archivedThreads -isnot [array] -or
            $builds.ok -ne $true -or $builds.jobs -isnot [array]) {
            throw "微光状态接口返回了无法识别的数据。"
        }

        $activeStatuses = @("preparing", "queued", "starting", "running", "waiting")
        $activeTasks = @(@($shell.threads) + @($shell.archivedThreads) | Where-Object {
            $_.status -in $activeStatuses -or ($_.PSObject.Properties["activityRunStatus"] -and $_.activityRunStatus -in $activeStatuses) -or
            $null -ne $_.activeRunId
        }).Count
        $activeBuilds = @($builds.jobs | Where-Object { $_.status -eq "running" }).Count
    } catch {
        throw "无法确认本机微光的活跃任务状态，已取消热更新。$($_.Exception.Message)"
    }
    if ($activeTasks -gt 0 -or $activeBuilds -gt 0) {
        throw "本机微光还有 $activeTasks 个会话任务和 $activeBuilds 个构建正在运行，已取消热更新。"
    }
}

function Stop-GlimmerForHotReload {
    param([Parameter(Mandatory)][string]$Executable)

    $targets = @(Get-CimInstance Win32_Process -Filter "Name='Glimmer.exe'" | Where-Object {
        [string]::Equals($_.ExecutablePath, $Executable, [StringComparison]::OrdinalIgnoreCase)
    })
    if ($targets.Count -eq 0) { return }
    Assert-HotReloadIdle -Targets $targets
    $main = @($targets | Where-Object { $_.ParentProcessId -notin $targets.ProcessId })
    if ($main.Count -ne 1) { throw "无法确定唯一的微光主窗口，已取消热更新。" }
    $process = Get-Process -Id $main[0].ProcessId -ErrorAction Stop
    try {
        if (-not [string]::Equals($process.Path, $Executable, [StringComparison]::OrdinalIgnoreCase) -or
            -not $process.CloseMainWindow() -or -not $process.WaitForExit(25000)) {
            throw "微光尚未正常退出。请在托盘菜单中退出微光后重试。"
        }
    } finally {
        $process.Dispose()
    }
    $remaining = @(Get-CimInstance Win32_Process -Filter "Name='Glimmer.exe'" | Where-Object {
        [string]::Equals($_.ExecutablePath, $Executable, [StringComparison]::OrdinalIgnoreCase)
    })
    if ($remaining.Count) { throw "旧版微光仍有进程运行，本次保留现有安装。" }
}
