// @effect-diagnostics nodeBuiltinImport:off -- Starts the Windows installer after Electron exits.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { StardustUpdateError } from "../updates/stardustUpdate.ts";
import {
  describe,
  makeStardustUpdater,
  stardustUpdaterLayer,
  type StardustUpdaterDeps,
} from "./StardustUpdater.ts";

export const WINDOWS_INSTALLER_TIMEOUT_MS = 5 * 60 * 1000;
export const WINDOWS_INSTALL_ERROR_FILE = "last-install-error.json";

interface StardustWindowsUpdaterDeps extends StardustUpdaterDeps {
  readonly localAppData: string;
  readonly currentExecutable: string;
  readonly pid: number;
  readonly installerTimeoutMs?: number;
  /** Settles when the helper process is running, or rejects when it could not start. */
  readonly spawnInstaller: (script: string, logPath: string) => void | Promise<void>;
}

const psLiteral = (value: string): string => "'" + value.replaceAll("'", "''") + "'";

const NOT_WRITABLE_ERROR_CODES = new Set(["EACCES", "EPERM", "EROFS"]);

function errorCodeOf(cause: unknown): string | undefined {
  return typeof cause === "object" && cause !== null && "code" in cause
    ? typeof (cause as { code?: unknown }).code === "string"
      ? (cause as { code: string }).code
      : undefined
    : undefined;
}

function buildWindowsInstallScript(options: {
  readonly pid: number;
  readonly currentExecutable: string;
  readonly installer: string;
  readonly version: string;
  readonly sha256: string;
  readonly logPath: string;
  readonly errorPath: string;
  readonly installerTimeoutMs: number;
  readonly relaunch: boolean;
}): string {
  const installerTimeoutMs = Math.max(1_000, Math.floor(options.installerTimeoutMs));
  return `
$ErrorActionPreference = 'Stop'
$exe = ${psLiteral(options.currentExecutable)}
$setup = ${psLiteral(options.installer)}
$log = ${psLiteral(options.logPath)}
$errorPath = ${psLiteral(options.errorPath)}
$targetVersion = ${psLiteral(options.version)}
$installerTimeoutMs = ${installerTimeoutMs}
$dir = Split-Path -Parent $exe
$previousBackup = "$dir.update-previous"
$backup = "$previousBackup-$(New-Guid)"
$ready = $false
$copyStarted = $false
$relaunch = ${options.relaunch ? "$true" : "$false"}
# NSIS reads everything after /D= as the folder, so it stays last and unquoted.
$setupArguments = "/S --updated /currentuser /D=$dir"
function Write-UpdateLog([string] $text) {
  Add-Content -LiteralPath $log -Value "$(Get-Date -Format o) $text" -Encoding UTF8
}
function Write-InstallError([string] $reason, [bool] $rolledBack, [string] $backupPath) {
  try {
    $payload = [ordered]@{
      targetVersion = $targetVersion
      reason = $reason
      rolledBack = $rolledBack
      backupPath = $backupPath
    } | ConvertTo-Json -Compress
    Set-Content -LiteralPath $errorPath -Value $payload -Encoding UTF8
  } catch {}
}
function Wait-InstallProcesses {
  $prefix = $dir.TrimEnd('\\') + '\\'
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    $holders = @(Get-Process | Where-Object {
      $_.Path -and $_.Path.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)
    })
    if ($holders.Count -eq 0) { return }
    Start-Sleep -Milliseconds 500
  }
  throw "Processes are still running from $dir."
}
function Invoke-WithFileRetries([scriptblock] $operation) {
  for ($attempt = 1; ; $attempt++) {
    try {
      & $operation
      return
    } catch {
      if ($attempt -ge 10) { throw }
      Start-Sleep -Milliseconds 500
    }
  }
}
try {
  Remove-Item -LiteralPath $errorPath -Force -ErrorAction SilentlyContinue
  $running = Get-Process -Id ${options.pid} -ErrorAction SilentlyContinue
  if ($running -and -not $running.WaitForExit(60000)) {
    throw 'Stardust did not quit within 60 seconds.'
  }
  if ((Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash -ne ${psLiteral(options.sha256)}) {
    Remove-Item -LiteralPath $setup -Force
    throw 'The installer changed after downloading.'
  }
  Wait-InstallProcesses
  $copyStarted = $true
  Copy-Item -LiteralPath $dir -Destination $backup -Recurse -Force
  Wait-InstallProcesses
  $ready = $true
  $result = Start-Process -FilePath $setup -ArgumentList $setupArguments -PassThru
  if (-not $result.WaitForExit($installerTimeoutMs)) {
    $timeoutSeconds = [Math]::Ceiling($installerTimeoutMs / 1000)
    try { Stop-Process -Id $result.Id -Force -ErrorAction SilentlyContinue } catch {}
    throw "Installer timed out after $timeoutSeconds seconds (blocked by antivirus or locked files)."
  }
  if ($result.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $exe -PathType Leaf)) {
    throw "Setup failed with exit code $($result.ExitCode)."
  }
  $metadataPath = Join-Path $dir 'resources/stardust-build.json'
  if (-not (Test-Path -LiteralPath $metadataPath -PathType Leaf)) {
    throw "Setup did not install into $dir."
  }
  $metadata = Get-Content -LiteralPath $metadataPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $installedVersion = ([string] $metadata.communityVersion).Trim().TrimStart('v')
  if ($installedVersion -ne $targetVersion) {
    throw "Setup installed $installedVersion instead of $targetVersion."
  }
  $ready = $false
  Write-UpdateLog 'Installation completed.'
  Remove-Item -LiteralPath $errorPath -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $backup, $previousBackup -Recurse -Force -ErrorAction SilentlyContinue
  $backupName = Split-Path -Leaf $previousBackup
  Get-ChildItem -LiteralPath (Split-Path -Parent $dir) -Directory -ErrorAction SilentlyContinue |
    Where-Object {
      $_.Name -match ('^' + [regex]::Escape($backupName) + '-[0-9a-f-]{36}$') -and
      -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint)
    } | ForEach-Object {
      Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
    }
  Remove-Item -LiteralPath $setup -Force -ErrorAction SilentlyContinue
} catch {
  $failureReason = $_.Exception.Message
  Write-UpdateLog $failureReason
  $rolledBack = $false
  $savedBackup = $null
  if ($ready) {
    try {
      Wait-InstallProcesses
      Invoke-WithFileRetries {
        if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
      }
      Invoke-WithFileRetries { Move-Item -LiteralPath $backup -Destination $dir }
      $rolledBack = $true
      Write-UpdateLog 'Restored the previous installation files.'
    } catch {
      $savedBackup = $backup
      $rollbackError = $_.Exception.Message
      Write-UpdateLog "Rollback failed. The previous files are at $backup. $rollbackError"
      Write-InstallError "$failureReason (Rollback also failed: $rollbackError)" $false $savedBackup
      exit 1
    }
  } elseif ($copyStarted) {
    Remove-Item -LiteralPath $backup -Recurse -Force -ErrorAction SilentlyContinue
  }
  Write-InstallError $failureReason $rolledBack $savedBackup
  if ($relaunch -and (Test-Path -LiteralPath $exe -PathType Leaf) -and -not ($running -and -not $running.HasExited)) {
    Start-Process -FilePath $exe
  }
  exit 1
}
if ($relaunch) { Start-Process -FilePath $exe }
`;
}

async function readWindowsInstallErrorFile(
  errorPath: string,
  expectedVersion?: string,
): Promise<string | null> {
  let raw: string;
  try {
    raw = await NodeFS.promises.readFile(errorPath, "utf8");
  } catch {
    return null;
  }
  await NodeFS.promises.rm(errorPath, { force: true }).catch(() => {});
  if (expectedVersion === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(raw.replace(/^\uFEFF/, ""));
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    if (record.targetVersion !== expectedVersion) return null;
    const reason = typeof record.reason === "string" ? record.reason.trim() : "";
    if (!reason) return null;
    const formatted =
      record.rolledBack === true
        ? `${reason.endsWith(".") ? reason : `${reason}.`} Previous version was restored.`
        : reason;
    return formatted.slice(0, 500);
  } catch {
    return null;
  }
}

export function makeStardustWindowsUpdater(deps: StardustWindowsUpdaterDeps) {
  const cacheRoot = NodePath.join(deps.localAppData, "Stardust", "updates");
  const logPath = NodePath.join(cacheRoot, "update.log");
  const errorPath = NodePath.join(cacheRoot, WINDOWS_INSTALL_ERROR_FILE);
  const installerTimeoutMs = deps.installerTimeoutMs ?? WINDOWS_INSTALLER_TIMEOUT_MS;
  return makeStardustUpdater(deps, {
    target: "Windows-x64",
    installBeforeQuit: true,
    cacheRoot,
    beforeDownload: async () => (payloadPath) => Promise.resolve(payloadPath),
    readLastInstallError: (expectedVersion) =>
      readWindowsInstallErrorFile(errorPath, expectedVersion),
    start: async (update, relaunch) => {
      try {
        NodeFS.accessSync(NodePath.dirname(deps.currentExecutable), NodeFS.constants.W_OK);
      } catch (cause) {
        const detail = describe(cause);
        const code = errorCodeOf(cause);
        if (code !== undefined && NOT_WRITABLE_ERROR_CODES.has(code)) {
          throw new StardustUpdateError(
            "not-writable",
            detail,
            `Stardust can’t replace itself in this folder (${detail}). Move it to a writable folder, then try again.`,
          );
        }
        throw new StardustUpdateError(
          "install-failed",
          detail,
          `Couldn’t start the update installer (${detail}). Your current version is unchanged.`,
        );
      }
      try {
        await NodeFS.promises.rm(errorPath, { force: true }).catch(() => {});
        const script = buildWindowsInstallScript({
          pid: deps.pid,
          currentExecutable: deps.currentExecutable,
          installer: update.payloadPath,
          version: update.release.version,
          sha256: update.release.asset.sha256,
          logPath,
          errorPath,
          installerTimeoutMs,
          relaunch,
        });
        await deps.spawnInstaller(script, logPath);
      } catch (cause) {
        const detail = describe(cause);
        throw new StardustUpdateError(
          "install-failed",
          detail,
          `Couldn’t start the update installer (${detail}). Your current version is unchanged.`,
        );
      }
    },
  });
}

export const layer = (deps: StardustWindowsUpdaterDeps) =>
  stardustUpdaterLayer(() => makeStardustWindowsUpdater(deps));
