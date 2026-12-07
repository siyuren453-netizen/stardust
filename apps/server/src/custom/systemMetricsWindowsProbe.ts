// @effect-diagnostics nodeBuiltinImport:off -- Windows sampling uses a persistent PowerShell child process.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  type OsProbeSampleResult,
  type OsProcessSampleRaw,
  type SystemCpuTemperatureSource,
  type WindowsProbeChildProcessLike,
} from "./systemMetricsTypes.ts";
import { execFileBounded, isGlimmerProcess, nonNegativeInt } from "./systemMetricsHostProbe.ts";
export const DEFAULT_OS_PROBE_TIMEOUT_MS = 4_500;

const OSH_REDISCOVERY_MS = 5 * 60_000;

const OSH_MISSING_COOLDOWN_MS = 30 * 60_000;

const OSH_MAX_SAMPLE_AGE_MS = 30_000;

const WINDOWS_TEMP_REDISCOVER_INTERVAL_MS = 10 * 60_000;

const WINDOWS_WORKER_GRACEFUL_EXIT_MS = 500;

const WINDOWS_WORKER_MAX_BUFFER_CHARS = 2 * 1024 * 1024;

export const WINDOWS_PROBE_LINE_PREFIX = "__GLIMMER_METRICS__:";

export function parseWindowsProbeOutput(
  stdout: string,
  serverPid: number,
  serverPpid: number,
): OsProbeSampleResult | null {
  const trimmed = stdout.trim();
  if (trimmed.length === 0) return null;
  const jsonStart = trimmed.indexOf("{");
  if (jsonStart === -1) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed.slice(jsonStart));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const root = parsed as Record<string, unknown>;
  const totalRxBytes = nonNegativeInt(typeof root.rx === "number" ? root.rx : 0);
  const totalTxBytes = nonNegativeInt(typeof root.tx === "number" ? root.tx : 0);
  const glimmerBytes = nonNegativeInt(typeof root.gMem === "number" ? root.gMem : 0);
  const glimmerProcessCount = nonNegativeInt(typeof root.gCnt === "number" ? root.gCnt : 0);
  // Windows ACPI/Perf thermal zones frequently report hardcoded BIOS dummy constants (e.g. 301K = 27.85°C);
  // only accept genuine hardware CPU sensors on Windows.
  const hasRealCpuSensor = root.cTempSrc === "cpu_sensor";
  const cpuTemperatureC =
    hasRealCpuSensor &&
    typeof root.cTemp === "number" &&
    Number.isFinite(root.cTemp) &&
    root.cTemp >= 15 &&
    root.cTemp <= 125
      ? Math.round(root.cTemp * 10) / 10
      : null;
  const cpuTemperatureSource: SystemCpuTemperatureSource | null =
    cpuTemperatureC !== null ? "cpu_sensor" : null;

  const rawProcs = Array.isArray(root.procs)
    ? root.procs
    : root.procs && typeof root.procs === "object"
      ? [root.procs]
      : [];
  const processes: OsProcessSampleRaw[] = [];
  for (const item of rawProcs) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    const pid = typeof entry.p === "number" && Number.isFinite(entry.p) ? Math.trunc(entry.p) : -1;
    const name = typeof entry.n === "string" ? entry.n.trim() : "";
    const memoryBytes = nonNegativeInt(typeof entry.m === "number" ? entry.m : 0);
    const cpuSeconds =
      typeof entry.c === "number" && Number.isFinite(entry.c) && entry.c >= 0 ? entry.c : 0;
    if (pid < 0 || name.length === 0) continue;
    const isGlimmer = entry.g === true || isGlimmerProcess(name, pid, serverPid, serverPpid);
    processes.push({
      pid,
      name,
      memoryBytes,
      cpuSeconds,
      isGlimmer,
    });
  }

  let physicalCores: number | null | undefined;
  if (typeof root.pCores === "number" && Number.isFinite(root.pCores) && root.pCores > 0) {
    physicalCores = Math.trunc(root.pCores);
  }

  let driveLabels: Record<string, string> | undefined;
  if (Array.isArray(root.drives) || (root.drives && typeof root.drives === "object")) {
    const rawDrives = Array.isArray(root.drives) ? root.drives : [root.drives];
    driveLabels = {};
    for (const entry of rawDrives) {
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
      const record = entry as Record<string, unknown>;
      const mount =
        typeof record.d === "string"
          ? record.d
              .trim()
              .replace(/[\\/]+$/u, "")
              .toUpperCase()
          : "";
      const label = typeof record.l === "string" ? record.l.trim() : "";
      if (mount.length >= 2) {
        driveLabels[mount] = label;
      }
    }
  }

  return {
    totalRxBytes,
    totalTxBytes,
    glimmerBytes,
    glimmerProcessCount,
    processes,
    ...(physicalCores !== undefined ? { physicalCores } : {}),
    ...(driveLabels !== undefined ? { driveLabels } : {}),
    cpuTemperatureC,
    cpuTemperatureSource,
  };
}

export function parseWindowsWorkerOutputLine(
  line: string,
  serverPid: number,
  serverPpid: number,
): { readonly seq: number; readonly result: OsProbeSampleResult | null } | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith(WINDOWS_PROBE_LINE_PREFIX)) {
    return null;
  }
  const rest = trimmed.slice(WINDOWS_PROBE_LINE_PREFIX.length);
  const sepIndex = rest.indexOf(":");
  if (sepIndex <= 0) {
    return null;
  }
  const seqText = rest.slice(0, sepIndex);
  if (!/^\d+$/u.test(seqText)) {
    return null;
  }
  const seq = Number.parseInt(seqText, 10);
  if (!Number.isSafeInteger(seq) || seq <= 0) {
    return null;
  }
  const payload = rest.slice(sepIndex + 1).trim();
  if (payload.length === 0 || payload === "null") {
    return { seq, result: null };
  }
  return {
    seq,
    result: parseWindowsProbeOutput(payload, serverPid, serverPpid),
  };
}

export function buildWindowsPersistentProbeScript(input: {
  readonly serverPid: number;
  readonly serverPpid: number;
  readonly tempRediscoverIntervalMs?: number | undefined;
}): string {
  const rediscoverMs = Math.max(
    5_000,
    Math.trunc(input.tempRediscoverIntervalMs ?? WINDOWS_TEMP_REDISCOVER_INTERVAL_MS),
  );
  const safeServerPid = Math.trunc(input.serverPid);
  const safeServerPpid = Math.trunc(input.serverPpid);

  return `
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$serverPid = ${safeServerPid}
$serverPpid = ${safeServerPpid}
$tempClock = [System.Diagnostics.Stopwatch]::StartNew()
$tempSource = $null
$tempMisses = 0
$lastTempDiscoveryMs = -${rediscoverMs}L
$tempRediscoverMs = ${rediscoverMs}L
$sensorPriority = @('CPU Package', 'Core Max', 'Core Average', 'Tctl', 'Tdie', 'CPU')

function Find-HwMonitorNamespaces {
  $found = New-Object System.Collections.Generic.HashSet[string]([System.StringComparer]::OrdinalIgnoreCase)
  $searcher = $null
  $results = $null
  try {
    $searcher = New-Object System.Management.ManagementObjectSearcher('root', "SELECT Name FROM __Namespace WHERE Name = 'LibreHardwareMonitor' OR Name = 'OpenHardwareMonitor'")
    $results = $searcher.Get()
    foreach ($obj in $results) {
      try {
        $n = [string]$obj['Name']
        if ($n.Length -gt 0) { [void]$found.Add($n) }
      } finally {
        try { $obj.Dispose() } catch {}
      }
    }
  } catch {} finally {
    if ($null -ne $results) { try { $results.Dispose() } catch {} }
    if ($null -ne $searcher) { try { $searcher.Dispose() } catch {} }
  }
  return $found
}

function Read-HwMonitorTemp([string]$ns) {
  $searcher = $null
  $results = $null
  try {
    $searcher = New-Object System.Management.ManagementObjectSearcher($ns, "SELECT Name, Identifier, Value FROM Sensor WHERE SensorType = 'Temperature'")
    $results = $searcher.Get()
    $valid = New-Object System.Collections.Generic.List[object]
    foreach ($obj in $results) {
      try {
        $val = $obj['Value']
        if ($null -ne $val) {
          $v = [double]$val
          if ($v -ge 15 -and $v -le 125) {
            $valid.Add([pscustomobject]@{ Name=[string]$obj['Name']; Id=[string]$obj['Identifier']; Val=$v })
          }
        }
      } finally {
        try { $obj.Dispose() } catch {}
      }
    }
    if ($valid.Count -gt 0) {
      foreach ($pat in $sensorPriority) {
        $hit = $valid | Where-Object { $_.Name -match [regex]::Escape($pat) } | Select-Object -First 1
        if ($hit) { return [math]::Round($hit.Val, 1) }
      }
      $cpuVals = @($valid | Where-Object { $_.Id -match 'cpu' } | ForEach-Object { $_.Val })
      if ($cpuVals.Count -gt 0) {
        return [math]::Round(($cpuVals | Measure-Object -Maximum).Maximum, 1)
      }
    }
  } catch {} finally {
    if ($null -ne $results) { try { $results.Dispose() } catch {} }
    if ($null -ne $searcher) { try { $searcher.Dispose() } catch {} }
  }
  return $null
}

function Read-CachedCpuTemp {
  if ($script:tempSource -eq 'disabled') {
    return @($null, $null)
  } elseif ($script:tempSource -eq 'lhm') {
    $v = Read-HwMonitorTemp 'root\\LibreHardwareMonitor'
    if ($null -ne $v) { return @($v, 'cpu_sensor') }
    $script:tempSource = $null
  } elseif ($script:tempSource -eq 'ohm') {
    $v = Read-HwMonitorTemp 'root\\OpenHardwareMonitor'
    if ($null -ne $v) { return @($v, 'cpu_sensor') }
    $script:tempSource = $null
  } elseif ($script:tempSource -eq 'none') {
    $elapsed = $script:tempClock.ElapsedMilliseconds
    if (($elapsed - $script:lastTempDiscoveryMs) -lt $script:tempRediscoverMs) {
      return @($null, $null)
    }
  }

  $script:lastTempDiscoveryMs = $script:tempClock.ElapsedMilliseconds
  $namespaces = Find-HwMonitorNamespaces
  if ($namespaces.Contains('LibreHardwareMonitor')) {
    $v = Read-HwMonitorTemp 'root\\LibreHardwareMonitor'
    if ($null -ne $v) { $script:tempSource = 'lhm'; $script:tempMisses = 0; return @($v, 'cpu_sensor') }
  }
  if ($namespaces.Contains('OpenHardwareMonitor')) {
    $v = Read-HwMonitorTemp 'root\\OpenHardwareMonitor'
    if ($null -ne $v) { $script:tempSource = 'ohm'; $script:tempMisses = 0; return @($v, 'cpu_sensor') }
  }
  $script:tempMisses += 1
  if ($script:tempMisses -ge 2) {
    $script:tempSource = 'disabled'
  } else {
    $script:tempSource = 'none'
  }
  return @($null, $null)
}

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $trimmed = $line.Trim()
  if ($trimmed.Length -eq 0) { continue }
  if ($trimmed -eq 'EXIT') { break }
  $parts = $trimmed -split '\\s+'
  if ($parts.Length -lt 2 -or $parts[0] -ne 'SAMPLE') { continue }
  $seq = $parts[1]
  $incMeta = ($parts.Length -ge 3 -and $parts[2] -eq '1')
  try {
    $rx = 0L; $tx = 0L
    foreach ($ni in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
      try {
        if ($ni.OperationalStatus -eq 'Up' -and $ni.NetworkInterfaceType -ne 'Loopback' -and $ni.NetworkInterfaceType -ne 'Tunnel') {
          $st = $ni.GetIPStatistics()
          $rx += [int64]$st.BytesReceived
          $tx += [int64]$st.BytesSent
        }
      } catch {}
    }
    $gMem = 0L; $gCnt = 0
    $rows = New-Object System.Collections.Generic.List[object]
    $allProcs = [System.Diagnostics.Process]::GetProcesses()
    $top = @()
    try {
      foreach ($p in $allProcs) {
        try {
          $ws = [int64]$p.WorkingSet64
          $name = [string]$p.ProcessName
          $id = [int]$p.Id
          $isG = ($id -eq $serverPid) -or ($serverPpid -gt 1 -and $id -eq $serverPpid) -or ($name -match '^(Glimmer|t3|T3[-_\\s]?Code|Stardust|electron)$')
          if ($isG) { $gMem += $ws; $gCnt++ }
          $rows.Add([pscustomobject]@{ p=$id; n=$name; m=$ws; g=$isG; ref=$p })
        } catch {}
      }
      $top = @($rows | Sort-Object m -Descending | Select-Object -First 16 | ForEach-Object {
        $cpu = 0.0
        try { $cpu = [double]$_.ref.TotalProcessorTime.TotalSeconds } catch {}
        [pscustomobject]@{ p=$_.p; n=$_.n; m=$_.m; c=[math]::Round($cpu,3); g=$_.g }
      })
    } finally {
      foreach ($p in $allProcs) {
        try { $p.Dispose() } catch {}
      }
      $rows = $null
      $allProcs = $null
    }
    $tempPair = Read-CachedCpuTemp
    $result = [ordered]@{ rx=$rx; tx=$tx; gMem=$gMem; gCnt=$gCnt; procs=$top; cTemp=$tempPair[0]; cTempSrc=$tempPair[1] }
    if ($incMeta) {
      $pCores = $null
      $cpuSearcher = $null
      $cpuResults = $null
      try {
        $cpuSearcher = New-Object System.Management.ManagementObjectSearcher('root\\cimv2', 'SELECT NumberOfCores FROM Win32_Processor')
        $cpuResults = $cpuSearcher.Get()
        $coreSum = 0
        foreach ($cpuObj in $cpuResults) {
          try {
            $n = $cpuObj['NumberOfCores']
            if ($null -ne $n) { $coreSum += [int]$n }
          } finally {
            try { $cpuObj.Dispose() } catch {}
          }
        }
        if ($coreSum -gt 0) { $pCores = $coreSum }
      } catch {} finally {
        if ($null -ne $cpuResults) { try { $cpuResults.Dispose() } catch {} }
        if ($null -ne $cpuSearcher) { try { $cpuSearcher.Dispose() } catch {} }
      }
      $drives = New-Object System.Collections.Generic.List[object]
      foreach ($dr in [System.IO.DriveInfo]::GetDrives()) {
        try {
          if ($dr.IsReady -and ($dr.DriveType -eq 'Fixed' -or $dr.DriveType -eq 'Removable')) {
            $drives.Add([pscustomobject]@{ d=$dr.Name.TrimEnd('\\'); l=[string]$dr.VolumeLabel })
          }
        } catch {}
      }
      $result['pCores'] = $pCores
      $result['drives'] = $drives
    }
    $json = $result | ConvertTo-Json -Compress -Depth 4
    [Console]::Out.WriteLine("${WINDOWS_PROBE_LINE_PREFIX}\${seq}:\${json}")
    [Console]::Out.Flush()
  } catch {
    [Console]::Out.WriteLine("${WINDOWS_PROBE_LINE_PREFIX}\${seq}:null")
    [Console]::Out.Flush()
  }
}
`.trim();
}

function defaultSpawnWindowsProbeChild(encodedScript: string): WindowsProbeChildProcessLike {
  return NodeChildProcess.spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-InputFormat",
      "None",
      "-ExecutionPolicy",
      "Bypass",
      "-EncodedCommand",
      encodedScript,
    ],
    {
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
    },
  );
}

interface PendingWindowsProbeRequest {
  readonly seq: number;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly resolve: (result: OsProbeSampleResult | null) => void;
}

interface WindowsProbeWorker {
  readonly probe: (input: {
    readonly serverPid: number;
    readonly serverPpid: number;
    readonly includeMetadata: boolean;
  }) => Promise<OsProbeSampleResult | null>;
  readonly dispose: () => void;
  readonly isRunning: () => boolean;
}

export function createWindowsProbeWorker(options: {
  readonly timeoutMs: number;
  readonly startupTimeoutMs?: number | undefined;
  readonly gracefulExitMs?: number | undefined;
  readonly spawnChild?: ((encodedScript: string) => WindowsProbeChildProcessLike) | undefined;
}): WindowsProbeWorker {
  const timeoutMs = Math.max(50, Math.trunc(options.timeoutMs));
  const gracefulExitMs = Math.max(
    10,
    Math.trunc(options.gracefulExitMs ?? WINDOWS_WORKER_GRACEFUL_EXIT_MS),
  );
  const spawnChild = options.spawnChild ?? defaultSpawnWindowsProbeChild;

  let activeChild: WindowsProbeChildProcessLike | null = null;
  let activeServerPid = 0;
  let activeServerPpid = 0;
  let stdoutBuffer = "";
  let nextSeq = 0;
  let inFlight: PendingWindowsProbeRequest | null = null;
  let detachListeners: (() => void) | null = null;

  const settleInFlight = (result: OsProbeSampleResult | null) => {
    const pending = inFlight;
    if (pending === null) return;
    inFlight = null;
    clearTimeout(pending.timer);
    pending.resolve(result);
  };

  const tearDownChild = (mode: "graceful" | "force") => {
    const child = activeChild;
    const detach = detachListeners;
    activeChild = null;
    detachListeners = null;
    stdoutBuffer = "";
    detach?.();
    settleInFlight(null);

    if (child === null || child.killed || child.exitCode !== null) {
      return;
    }

    if (mode === "force") {
      try {
        child.kill();
      } catch {
        // Ignore already-exited child errors.
      }
      return;
    }

    let exited = false;
    const onExit = () => {
      exited = true;
      clearTimeout(killTimer);
    };
    child.once("exit", onExit);
    // @effect-diagnostics-next-line globalTimers:off -- Bounded fallback kill timer guarantees no orphan PowerShell worker survives graceful EXIT timeout.
    const killTimer = setTimeout(() => {
      child.off("exit", onExit);
      if (exited || child.killed || child.exitCode !== null) {
        return;
      }
      try {
        child.kill();
      } catch {
        // Ignore already-exited child errors.
      }
    }, gracefulExitMs);
    killTimer.unref?.();

    try {
      if (child.stdin && !child.stdin.destroyed) {
        child.stdin.write("EXIT\n");
        child.stdin.end();
      } else {
        child.kill();
      }
    } catch {
      try {
        child.kill();
      } catch {
        // Ignore already-exited child errors.
      }
    }
  };

  const ensureChildStarted = (
    serverPid: number,
    serverPpid: number,
  ): WindowsProbeChildProcessLike | null => {
    if (
      activeChild !== null &&
      !activeChild.killed &&
      activeChild.exitCode === null &&
      activeServerPid === serverPid &&
      activeServerPpid === serverPpid
    ) {
      return activeChild;
    }

    if (activeChild !== null) {
      tearDownChild("graceful");
    }

    const script = buildWindowsPersistentProbeScript({ serverPid, serverPpid });
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    let child: WindowsProbeChildProcessLike;
    try {
      child = spawnChild(encoded);
    } catch {
      return null;
    }

    if (!child.stdin || !child.stdout) {
      try {
        child.kill();
      } catch {
        // Ignore cleanup errors.
      }
      return null;
    }

    activeChild = child;
    activeServerPid = serverPid;
    activeServerPpid = serverPpid;
    stdoutBuffer = "";

    const handleStdoutChunk = (chunk: string | Buffer) => {
      if (activeChild !== child) return;
      stdoutBuffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      if (stdoutBuffer.length > WINDOWS_WORKER_MAX_BUFFER_CHARS) {
        tearDownChild("force");
        return;
      }
      for (;;) {
        const newlineIndex = stdoutBuffer.indexOf("\n");
        if (newlineIndex === -1) break;
        const line = stdoutBuffer.slice(0, newlineIndex);
        stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
        const parsed = parseWindowsWorkerOutputLine(line, activeServerPid, activeServerPpid);
        if (parsed !== null && inFlight !== null && parsed.seq === inFlight.seq) {
          settleInFlight(parsed.result);
        }
      }
    };

    const handleTermination = () => {
      if (activeChild !== child) return;
      tearDownChild("force");
    };

    child.stdout.setEncoding?.("utf8");
    child.stdout.on("data", handleStdoutChunk);
    child.stdout.on("end", handleTermination);
    child.stdout.on("error", handleTermination);
    child.once("exit", handleTermination);
    child.once("error", handleTermination);

    detachListeners = () => {
      child.stdout?.off("data", handleStdoutChunk);
      child.stdout?.off("end", handleTermination);
      child.stdout?.off("error", handleTermination);
      child.off("exit", handleTermination);
      child.off("error", handleTermination);
    };

    return child;
  };

  return {
    probe: ({ serverPid, serverPpid, includeMetadata }) => {
      if (inFlight !== null) {
        return Promise.resolve(null);
      }
      const previousChild = activeChild;
      const child = ensureChildStarted(serverPid, serverPpid);
      if (child === null || child.stdin === null) {
        return Promise.resolve(null);
      }

      nextSeq += 1;
      const seq = nextSeq;
      const commandLine = `SAMPLE ${seq} ${includeMetadata ? 1 : 0}\n`;
      const sampleTimeoutMs =
        child === previousChild ? timeoutMs : (options.startupTimeoutMs ?? timeoutMs);

      return new Promise<OsProbeSampleResult | null>((resolve) => {
        // @effect-diagnostics-next-line globalTimers:off -- Per-sample timeout resets a hung PowerShell worker so sampling degrades cleanly and self-heals on the next tick.
        const timer = setTimeout(() => {
          if (inFlight?.seq !== seq) return;
          tearDownChild("force");
        }, sampleTimeoutMs);
        timer.unref?.();

        inFlight = { seq, timer, resolve };
        try {
          child.stdin!.write(commandLine);
        } catch {
          tearDownChild("force");
        }
      });
    },
    dispose: () => {
      tearDownChild("graceful");
    },
    isRunning: () => activeChild !== null && !activeChild.killed && activeChild.exitCode === null,
  };
}

async function discoverOshTaskDirectories(timeoutMs: number): Promise<string[]> {
  const task = await execFileBounded(
    "schtasks.exe",
    ["/Query", "/TN", "OmenSuperHub_Logon", "/XML"],
    timeoutMs,
  );
  if (!task.ok || task.stdout.trim().length === 0) {
    return [];
  }
  const readPath = (tag: string) =>
    new RegExp(`<${tag}>([^<]+)</${tag}>`, "iu")
      .exec(task.stdout)?.[1]
      ?.trim()
      .replace(/&quot;/gu, '"')
      .replace(/&amp;/gu, "&")
      .replace(/^"|"$/gu, "")
      .replace(/%([^%]+)%/gu, (name, key: string) => process.env[key] ?? name);
  const command = readPath("Command");
  return [readPath("WorkingDirectory"), command && NodePath.win32.dirname(command)].filter(
    (dir): dir is string => dir !== undefined && NodePath.win32.isAbsolute(dir),
  );
}

export function makeOshTemperatureReader({
  overrideDir = process.env.GLIMMER_OSH_DIR?.trim(),
  defaultDir,
  discoverTaskDirectories = () => discoverOshTaskDirectories(DEFAULT_OS_PROBE_TIMEOUT_MS),
  missingCooldownMs = OSH_MISSING_COOLDOWN_MS,
}: {
  overrideDir?: string | undefined;
  defaultDir?: string | undefined;
  discoverTaskDirectories?: () => Promise<string[]>;
  missingCooldownMs?: number | undefined;
} = {}) {
  const safeMissingCooldownMs = Math.max(1_000, Math.trunc(missingCooldownMs));
  let cachedPaths: string[] = [];
  let nextDiscoveryMs = -Infinity;
  let missingUntilMs = -Infinity;
  const readSample = async (path: string, nowMs: number) => {
    try {
      const stat = await NodeFSP.stat(path);
      const ageMs = nowMs - stat.mtimeMs;
      if (!stat.isFile() || stat.size > 64 || ageMs < -2_000 || ageMs > OSH_MAX_SAMPLE_AGE_MS) {
        return null;
      }
      const raw = (await NodeFSP.readFile(path, "utf8")).trim();
      const match = /^(\d+(?:[.,]\d+)?)\s*(?:°?C)?$/iu.exec(raw);
      const value = Number(match?.[1]?.replace(",", "."));
      return value >= 10 && value <= 120 ? Math.round(value * 10) / 10 : null;
    } catch {
      return null;
    }
  };
  const directoryExists = async (dir: string): Promise<boolean> => {
    try {
      return (await NodeFSP.stat(dir)).isDirectory();
    } catch {
      return false;
    }
  };

  return async (nowMs: number): Promise<number | null> => {
    const configuredDirs = [overrideDir?.trim(), defaultDir?.trim()].filter(
      (dir): dir is string => dir !== undefined && dir.length > 0,
    );
    if (!overrideDir?.trim()) return null;
    if (nowMs < missingUntilMs) return null;

    for (const dir of configuredDirs) {
      const temperature = await readSample(NodePath.join(dir, "cpu_temp.txt"), nowMs);
      if (temperature !== null) return temperature;
    }
    if (nowMs >= nextDiscoveryMs) {
      const discovered = await discoverTaskDirectories().catch(() => []);
      cachedPaths = [...new Set(discovered)].map((dir) => NodePath.join(dir, "cpu_temp.txt"));
      nextDiscoveryMs =
        nowMs + (cachedPaths.length > 0 ? OSH_REDISCOVERY_MS : safeMissingCooldownMs);
      if (cachedPaths.length === 0) {
        const anyConfiguredDirExists = (
          await Promise.all(configuredDirs.map((dir) => directoryExists(dir)))
        ).some(Boolean);
        if (!anyConfiguredDirExists) {
          missingUntilMs = nowMs + safeMissingCooldownMs;
          return null;
        }
      }
    }
    for (const path of cachedPaths) {
      const temperature = await readSample(path, nowMs);
      if (temperature !== null) return temperature;
    }
    return null;
  };
}
