// @effect-diagnostics nodeBuiltinImport:off -- Writes and hashes the downloaded release asset.
// @effect-diagnostics globalTimers:off -- Abort the network stream on idle.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  STARDUST_BUILD_INFO_FILE,
  STARDUST_LATEST_RELEASE_API,
  StardustUpdateError,
  formatActiveWorkWarning,
  hasActiveWork,
  isStardustUpgrade,
  parseStardustVersion,
  parseStardustBuildInfo,
  parseStardustRelease,
  stardustReleaseVersion,
  verifyFileSha256,
  type ActiveWorkSummary,
  type StardustBuildInfo,
  type StardustRelease,
  type StardustUpdateTarget,
} from "../updates/stardustUpdate.ts";
import {
  ElectronUpdater,
  ElectronUpdaterCheckForUpdatesError,
  ElectronUpdaterDownloadUpdateError,
  ElectronUpdaterQuitAndInstallError,
} from "./ElectronUpdater.ts";

export { type ActiveWorkSummary } from "../updates/stardustUpdate.ts";

const CHANNEL = "stardust";
const METADATA_TIMEOUT_MS = 20_000;
const DOWNLOAD_IDLE_TIMEOUT_MS = 60_000;
const DOWNLOAD_MAX_RETRIES = 3;
const DOWNLOAD_RETRY_BASE_DELAY_MS = 1_000;

export const downloadProgressMilestone = (percent: number) => Math.floor(percent / 10) * 10;

export interface StardustFetchResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  readonly body: ReadableStream<Uint8Array> | null;
  json(): Promise<unknown>;
}

export interface StardustUpdaterDeps {
  readonly buildInfo: StardustBuildInfo;
  readonly fetch: (
    url: string,
    init: { readonly headers: Record<string, string>; readonly signal: AbortSignal },
  ) => Promise<StardustFetchResponse>;
  readonly quitApp: () => void;
  readonly onWillQuit: (listener: () => void) => () => void;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly checkActiveWork?: () => Promise<ActiveWorkSummary>;
}

interface PreparedUpdate {
  readonly release: StardustRelease;
  readonly payloadPath: string;
  readonly versionDir: string;
}

interface PartialDownloadMeta {
  readonly version: string;
  readonly assetName: string;
  readonly sha256: string;
  readonly expectedSize: number;
}

interface ParsedContentRange {
  readonly start: number;
  readonly end: number;
  readonly total: number | null;
}

interface DownloadAttemptFailure {
  readonly error: StardustUpdateError;
  readonly retryable: boolean;
  readonly resetPartial: boolean;
  readonly immediateRetry: boolean;
}

interface StardustInstaller {
  readonly target: StardustUpdateTarget;
  readonly cacheRoot: string;
  readonly beforeDownload: (
    release: StardustRelease,
  ) => Promise<(payloadPath: string, versionDir: string) => Promise<string>>;
  /** May settle once the installer process is confirmed running; the app quits only after that. */
  readonly start: (update: PreparedUpdate, relaunch: boolean) => void | Promise<void>;
  readonly installBeforeQuit?: boolean;
  readonly onRegularQuit?: () => Promise<void>;
  readonly readLastInstallError?: (expectedVersion?: string) => Promise<string | null>;
}

async function createDownloadDirectory(
  installer: StardustInstaller,
  version: string,
  runningVersion: string,
): Promise<string> {
  const { cacheRoot, target } = installer;
  const prefix = target === "Windows-x64" ? "win" : "mac";
  for (const entry of await NodeFS.promises.readdir(cacheRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const cachedVersion =
      entry.name.match(/^(?:mac|win)-(\d+\.\d+\.\d+)-[A-Za-z0-9]{6}$/)?.[1] ?? entry.name;
    // Another updater may still be using a newer payload. Only prune installed or older versions,
    // and let a fresh download proceed if those directories are busy.
    if (!parseStardustVersion(cachedVersion) || isStardustUpgrade(cachedVersion, runningVersion)) {
      continue;
    }
    await NodeFS.promises
      .rm(NodePath.join(cacheRoot, entry.name), { recursive: true, force: true, maxRetries: 2 })
      .catch(() => {});
  }
  return NodeFS.promises.mkdtemp(NodePath.join(cacheRoot, `${prefix}-${version}-`));
}

export function describe(cause: unknown): string {
  return (cause instanceof Error ? cause.message : String(cause)).slice(0, 500);
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export function parseContentRange(header: string | null): ParsedContentRange | null {
  if (!header) return null;
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(header.trim());
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = match[3] === "*" ? null : Number(match[3]);
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end < start ||
    (total !== null && (!Number.isSafeInteger(total) || total <= end))
  ) {
    return null;
  }
  return { start, end, total };
}

function getHeaderCaseInsensitive(
  headers: StardustFetchResponse["headers"],
  name: string,
): string | null {
  return headers.get(name) ?? headers.get(name.toLowerCase()) ?? headers.get(name.toUpperCase());
}

function isRetryableHttpStatus(status: number): boolean {
  return status >= 500 || status === 408 || status === 429;
}

async function readExistingFileSize(filePath: string): Promise<number> {
  try {
    const stat = await NodeFS.promises.lstat(filePath);
    return stat.isFile() ? stat.size : 0;
  } catch {
    return 0;
  }
}

async function hasVerifiedAsset(assetPath: string, release: StardustRelease): Promise<boolean> {
  if ((await readExistingFileSize(assetPath)) !== release.asset.size) return false;
  try {
    await verifyFileSha256(assetPath, release.asset.sha256);
    return true;
  } catch {
    return false;
  }
}

async function readPartialMeta(metaPath: string): Promise<PartialDownloadMeta | null> {
  try {
    const raw = await NodeFS.promises.readFile(metaPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    if (
      typeof record.version !== "string" ||
      typeof record.assetName !== "string" ||
      typeof record.sha256 !== "string" ||
      typeof record.expectedSize !== "number" ||
      !Number.isSafeInteger(record.expectedSize) ||
      record.expectedSize <= 0
    ) {
      return null;
    }
    return {
      version: record.version,
      assetName: record.assetName,
      sha256: record.sha256,
      expectedSize: record.expectedSize,
    };
  } catch {
    return null;
  }
}

function matchesPartialMeta(meta: PartialDownloadMeta | null, release: StardustRelease): boolean {
  return (
    meta !== null &&
    meta.version === release.version &&
    meta.assetName === release.asset.name &&
    meta.sha256 === release.asset.sha256 &&
    meta.expectedSize === release.asset.size
  );
}

async function writePartialMeta(metaPath: string, release: StardustRelease): Promise<void> {
  const payload: PartialDownloadMeta = {
    version: release.version,
    assetName: release.asset.name,
    sha256: release.asset.sha256,
    expectedSize: release.asset.size,
  };
  await NodeFS.promises.writeFile(metaPath, JSON.stringify(payload), "utf8");
}

interface DownloadProgress {
  readonly percent: number;
  readonly transferred: number;
  readonly total: number;
  readonly bytesPerSecond: number;
}

async function downloadAttempt(options: {
  readonly fetch: StardustUpdaterDeps["fetch"];
  readonly url: string;
  readonly filePath: string;
  readonly expectedSize: number;
  readonly onProgress: (progress: DownloadProgress, boundary?: boolean) => void;
  readonly now: () => number;
}): Promise<DownloadAttemptFailure | null> {
  const existingBytes = await readExistingFileSize(options.filePath);
  if (existingBytes > options.expectedSize) {
    return {
      error: new StardustUpdateError("digest-mismatch", "partial download exceeds release asset"),
      retryable: true,
      resetPartial: true,
      immediateRetry: true,
    };
  }
  if (existingBytes === options.expectedSize && options.expectedSize > 0) {
    options.onProgress(
      { percent: 100, transferred: existingBytes, total: options.expectedSize, bytesPerSecond: 0 },
      true,
    );
    return null;
  }

  const controller = new AbortController();
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const armIdleTimer = () => {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => controller.abort(), DOWNLOAD_IDLE_TIMEOUT_MS);
  };
  armIdleTimer();

  const requestingRange = existingBytes > 0 && existingBytes < options.expectedSize;
  const headers: Record<string, string> = { Accept: "application/octet-stream" };
  if (requestingRange) {
    headers.Range = `bytes=${existingBytes}-`;
  }

  let output: NodeFS.WriteStream | undefined;
  let closed: Promise<void> | undefined;
  let lastChunk: DownloadProgress | undefined;
  try {
    let response: StardustFetchResponse;
    try {
      response = await options.fetch(options.url, {
        headers,
        signal: controller.signal,
      });
    } catch (cause) {
      return {
        error: new StardustUpdateError("network", describe(cause)),
        retryable: true,
        resetPartial: false,
        immediateRetry: false,
      };
    }

    if (response.status === 416) {
      await response.body?.cancel().catch(() => {});
      return {
        error: new StardustUpdateError("network", `download HTTP ${response.status}`),
        retryable: requestingRange,
        resetPartial: true,
        immediateRetry: requestingRange,
      };
    }

    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {});
      return {
        error: new StardustUpdateError("network", `download HTTP ${response.status}`),
        retryable: !response.ok ? isRetryableHttpStatus(response.status) : true,
        resetPartial: false,
        immediateRetry: false,
      };
    }

    let startOffset = 0;
    let writeFlags: "a" | "w" = "w";
    if (requestingRange && response.status === 206) {
      const contentRangeHeader = getHeaderCaseInsensitive(response.headers, "Content-Range");
      const parsedRange = parseContentRange(contentRangeHeader);
      if (
        !parsedRange ||
        parsedRange.start !== existingBytes ||
        (parsedRange.total !== null && parsedRange.total !== options.expectedSize)
      ) {
        await response.body.cancel().catch(() => {});
        return {
          error: new StardustUpdateError(
            "network",
            `unexpected Content-Range: ${contentRangeHeader ?? "(missing)"}`,
          ),
          retryable: true,
          resetPartial: true,
          immediateRetry: true,
        };
      }
      startOffset = existingBytes;
      writeFlags = "a";
    } else if (response.status === 200 || !requestingRange) {
      startOffset = 0;
      writeFlags = "w";
    }

    output = NodeFS.createWriteStream(options.filePath, { flags: writeFlags });
    closed = new Promise<void>((resolve, reject) => {
      output!.on("close", resolve);
      output!.on("error", reject);
    });
    void closed.catch(() => {});

    const total = options.expectedSize;
    const startedAt = options.now();
    let received = 0;
    let transferred = startOffset;
    options.onProgress(
      { percent: (startOffset / total) * 100, transferred: startOffset, total, bytesPerSecond: 0 },
      true,
    );
    const reader = response.body.getReader();
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (cause) {
        return {
          error: new StardustUpdateError("network", describe(cause)),
          retryable: true,
          resetPartial: false,
          immediateRetry: false,
        };
      }
      if (chunk.done) break;
      armIdleTimer();
      received += chunk.value.byteLength;
      transferred = startOffset + received;
      if (transferred > total) {
        return {
          error: new StardustUpdateError(
            "digest-mismatch",
            "download is larger than the release asset",
          ),
          retryable: false,
          resetPartial: true,
          immediateRetry: false,
        };
      }
      await new Promise<void>((resolve, reject) =>
        output!.write(chunk.value, (error) => (error ? reject(error) : resolve())),
      );
      const elapsedSeconds = Math.max(0.001, (options.now() - startedAt) / 1000);
      lastChunk = {
        percent: (transferred / total) * 100,
        transferred,
        total,
        bytesPerSecond: Math.round(received / elapsedSeconds),
      };
      options.onProgress(lastChunk);
    }
    if (transferred !== total) {
      return {
        error: new StardustUpdateError(
          "network",
          `download ended at ${transferred} of ${total} bytes`,
        ),
        retryable: true,
        resetPartial: false,
        immediateRetry: false,
      };
    }
    return null;
  } finally {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    controller.abort();
    if (output) {
      output.end();
      if (lastChunk) options.onProgress(lastChunk, true);
      await closed;
    }
  }
}

async function downloadToFile(options: {
  readonly fetch: StardustUpdaterDeps["fetch"];
  readonly url: string;
  readonly filePath: string;
  readonly expectedSize: number;
  readonly onProgress: (progress: DownloadProgress) => void;
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
}): Promise<void> {
  let retryCount = 0;
  let backoffCount = 0;
  let published: DownloadProgress | undefined;
  const onProgress = (progress: DownloadProgress, boundary = false) => {
    // A retried response can start over when the server ignores Range.
    if (published) {
      if (progress === published || progress.transferred < published.transferred) return;
      if (
        !boundary &&
        downloadProgressMilestone(progress.percent) === downloadProgressMilestone(published.percent)
      ) {
        return;
      }
    }
    published = progress;
    options.onProgress(progress);
  };
  for (;;) {
    const failure = await downloadAttempt({ ...options, onProgress });
    if (!failure) return;
    if (failure.resetPartial) {
      await NodeFS.promises.rm(options.filePath, { force: true }).catch(() => {});
    }
    if (!failure.retryable || retryCount >= DOWNLOAD_MAX_RETRIES) {
      throw failure.error;
    }
    retryCount += 1;
    if (!failure.immediateRetry) {
      const delayMs = DOWNLOAD_RETRY_BASE_DELAY_MS * 2 ** backoffCount;
      backoffCount += 1;
      await options.sleep(delayMs);
    }
  }
}

/** @public */
export function makeStardustUpdater(deps: StardustUpdaterDeps, installer: StardustInstaller) {
  const events = new NodeEvents.EventEmitter();
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? defaultSleep;
  const runningVersion = deps.buildInfo.communityVersion;
  let latest: StardustRelease | null = null;
  let prepared: PreparedUpdate | null = null;
  let autoInstallOnAppQuit = false;
  let installerLaunch: Promise<string> | undefined;

  const updateInfo = (release: StardustRelease) => ({
    version: release.version,
    releaseName: release.releaseName ?? release.tag,
    releaseNotes: release.releaseNotes ?? undefined,
    ...(release.releaseDate ? { releaseDate: release.releaseDate } : {}),
  });

  const check = async (): Promise<void> => {
    latest = null;
    events.emit("checking-for-update");
    let response: StardustFetchResponse;
    try {
      response = await deps.fetch(STARDUST_LATEST_RELEASE_API, {
        headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
        signal: AbortSignal.timeout(METADATA_TIMEOUT_MS),
      });
    } catch (cause) {
      throw new StardustUpdateError("network", describe(cause));
    }
    if (!response.ok) {
      throw new StardustUpdateError(
        response.status === 403 || response.status === 429 ? "rate-limited" : "network",
        `releases/latest HTTP ${response.status}`,
      );
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch (cause) {
      throw new StardustUpdateError("invalid-release", describe(cause));
    }
    const version = stardustReleaseVersion(body);
    if (!isStardustUpgrade(version, runningVersion)) {
      events.emit("update-not-available", { version });
      return;
    }
    const release = parseStardustRelease(body, installer.target);
    latest = release;
    events.emit("update-available", updateInfo(release));
  };

  const download = async (): Promise<void> => {
    const release = latest;
    if (!release)
      throw new StardustUpdateError("no-download", "no release found by the last check");
    if (
      prepared?.release.version === release.version &&
      prepared.release.asset.sha256 === release.asset.sha256 &&
      prepared.release.asset.name === release.asset.name &&
      (await hasVerifiedAsset(NodePath.join(prepared.versionDir, release.asset.name), release)) &&
      NodeFS.existsSync(prepared.payloadPath)
    ) {
      events.emit("update-downloaded", {
        ...updateInfo(release),
        downloadedFile: prepared.payloadPath,
      });
      return;
    }
    const prepare = await installer.beforeDownload(release);
    prepared = null;
    await NodeFS.promises.mkdir(installer.cacheRoot, { recursive: true });
    const versionDir = await createDownloadDirectory(installer, release.version, runningVersion);
    const assetPath = NodePath.join(versionDir, release.asset.name);
    const entries = await NodeFS.promises.readdir(installer.cacheRoot, { withFileTypes: true });
    const attemptPrefix = NodePath.basename(versionDir).slice(0, -6);
    for (const entry of entries.reverse()) {
      if (
        !entry.isDirectory() ||
        !(entry.name === release.version || entry.name.startsWith(attemptPrefix))
      )
        continue;
      const previousDir = NodePath.join(installer.cacheRoot, entry.name);
      const previous = NodePath.join(previousDir, release.asset.name);
      if (previous === assetPath) continue;
      try {
        if (await hasVerifiedAsset(previous, release)) {
          await NodeFS.promises.rename(previous, assetPath);
        } else if (
          matchesPartialMeta(await readPartialMeta(`${previous}.part.meta.json`), release) &&
          (await readExistingFileSize(`${previous}.part`)) > 0
        ) {
          await writePartialMeta(`${assetPath}.part.meta.json`, release);
          await NodeFS.promises.rename(`${previous}.part`, `${assetPath}.part`);
        } else {
          continue;
        }
      } catch {
        continue;
      }
      await NodeFS.promises.rm(previousDir, { recursive: true, force: true }).catch(() => {});
      break;
    }
    const hasCachedAsset = await hasVerifiedAsset(assetPath, release);
    try {
      if (!hasCachedAsset) {
        const partialPath = `${assetPath}.part`;
        const partialMetaPath = `${partialPath}.meta.json`;
        const existingMeta = await readPartialMeta(partialMetaPath);
        const existingSize = await readExistingFileSize(partialPath);
        const canKeepPartial =
          existingSize > 0 &&
          existingSize <= release.asset.size &&
          matchesPartialMeta(existingMeta, release);
        if (canKeepPartial) {
          await NodeFS.promises.rm(assetPath, { force: true });
        } else {
          await NodeFS.promises.rm(versionDir, { recursive: true, force: true });
          await NodeFS.promises.mkdir(versionDir, { recursive: true });
          await writePartialMeta(partialMetaPath, release);
        }
        await downloadToFile({
          fetch: deps.fetch,
          url: release.asset.url,
          filePath: partialPath,
          expectedSize: release.asset.size,
          now,
          sleep,
          onProgress: (progress) => events.emit("download-progress", progress),
        });
        await verifyFileSha256(partialPath, release.asset.sha256);
        await NodeFS.promises.rename(partialPath, assetPath);
        await NodeFS.promises.rm(partialMetaPath, { force: true }).catch(() => {});
      }
      const payloadPath = await prepare(assetPath, versionDir);
      prepared = { release, payloadPath, versionDir };
    } catch (error) {
      const keepPartial =
        error instanceof StardustUpdateError &&
        (error.code === "network" || error.code === "rate-limited");
      if (!keepPartial) {
        await NodeFS.promises.rm(versionDir, { recursive: true, force: true }).catch(() => {});
      }
      throw error;
    }
    events.emit("update-downloaded", {
      ...updateInfo(release),
      downloadedFile: prepared.payloadPath,
    });
  };

  let inFlightDownload: Promise<void> | undefined;
  const downloadOnce = () =>
    (inFlightDownload ??= download().finally(() => {
      inFlightDownload = undefined;
    }));

  const startInstaller = (relaunch: boolean) =>
    (installerLaunch ??= (async () => {
      const update = prepared;
      if (!update || !NodeFS.existsSync(update.payloadPath)) {
        throw new StardustUpdateError("no-download");
      }
      await installer.start(update, relaunch);
      return update.release.version;
    })().catch((error) => {
      installerLaunch = undefined;
      throw error;
    }));

  const removeWillQuit = deps.onWillQuit(() => {
    if (installerLaunch) return;
    try {
      if (!installer.installBeforeQuit && autoInstallOnAppQuit && prepared) {
        // Nothing to report at quit; the download stays and the next session offers it again.
        startInstaller(false).catch(() => {});
        return;
      }
      if (!prepared) void installer.onRegularQuit?.().catch(() => {});
    } catch {
      // Nothing to report at quit; the download stays and the next session offers it again.
    }
  });

  const ignored = (name: string) =>
    Effect.fn(`StardustUpdater.${name}`)(function (_value: unknown) {
      return Effect.void;
    });
  const service = ElectronUpdater.of({
    setFeedURL: ignored("setFeedURL"),
    setAutoDownload: ignored("setAutoDownload"),
    setAutoInstallOnAppQuit: Effect.fn("StardustUpdater.setAutoInstallOnAppQuit")(function (value) {
      return Effect.sync(() => {
        autoInstallOnAppQuit = value;
      });
    }),
    setChannel: ignored("setChannel"),
    setAllowPrerelease: ignored("setAllowPrerelease"),
    // Downgrades are never allowed: an older build can lack migrations this one ran.
    allowDowngrade: Effect.succeed(false),
    setAllowDowngrade: ignored("setAllowDowngrade"),
    setFullChangelog: ignored("setFullChangelog"),
    setDisableDifferentialDownload: ignored("setDisableDifferentialDownload"),
    checkForUpdates: Effect.tryPromise({
      try: check,
      catch: (cause) => new ElectronUpdaterCheckForUpdatesError({ channel: CHANNEL, cause }),
    }),
    downloadUpdate: Effect.tryPromise({
      try: downloadOnce,
      catch: (cause) => new ElectronUpdaterDownloadUpdateError({ channel: CHANNEL, cause }),
    }),
    ...(installer.installBeforeQuit
      ? {
          prepareInstallOnQuit: Effect.tryPromise({
            try: async () => {
              if (!autoInstallOnAppQuit || !prepared || installerLaunch) return null;
              if (deps.checkActiveWork && hasActiveWork(await deps.checkActiveWork())) return null;
              return startInstaller(false);
            },
            catch: (cause) =>
              new ElectronUpdaterQuitAndInstallError({
                channel: CHANNEL,
                isSilent: true,
                isForceRunAfter: false,
                cause,
              }),
          }),
        }
      : {}),
    quitAndInstall: Effect.fn("StardustUpdater.quitAndInstall")(function ({
      isSilent,
      isForceRunAfter,
      force,
    }) {
      // Quit only once the installer is running, so a failed launch leaves the app open to report it.
      return Effect.tryPromise({
        try: async () => {
          if (force !== true && deps.checkActiveWork) {
            const activeWork = await deps.checkActiveWork();
            if (hasActiveWork(activeWork)) {
              const detail = `activeTasks=${activeWork.activeTaskCount}, activeBuilds=${activeWork.activeBuildCount}`;
              throw new StardustUpdateError(
                "active-work",
                detail,
                formatActiveWorkWarning(activeWork),
              );
            }
          }
          await startInstaller(true);
          deps.quitApp();
        },
        catch: (cause) =>
          new ElectronUpdaterQuitAndInstallError({
            channel: CHANNEL,
            isSilent,
            isForceRunAfter,
            cause,
          }),
      });
    }),
    ...(deps.checkActiveWork
      ? {
          checkActiveWork: Effect.tryPromise({
            try: () => deps.checkActiveWork!(),
            catch: () => ({ activeTaskCount: 0, activeBuildCount: 0 }),
          }).pipe(Effect.orElseSucceed(() => ({ activeTaskCount: 0, activeBuildCount: 0 }))),
        }
      : {}),
    ...(installer.readLastInstallError
      ? {
          readLastInstallError: Effect.fn("StardustUpdater.readLastInstallError")(function (
            expectedVersion?: string,
          ) {
            return Effect.tryPromise({
              try: () => installer.readLastInstallError!(expectedVersion),
              catch: () => null,
            }).pipe(Effect.orElseSucceed(() => null));
          }),
        }
      : {}),
    on: Effect.fn("StardustUpdater.on")(function (eventName, listener) {
      const untyped = listener as unknown as (...args: Array<unknown>) => void;
      return Effect.acquireRelease(
        Effect.sync(() => {
          events.on(eventName, untyped);
        }),
        () =>
          Effect.sync(() => {
            events.removeListener(eventName, untyped);
          }),
      ).pipe(Effect.asVoid);
    }),
    stardustFeed: {
      runningVersion,
      customBuild: deps.buildInfo.customBuild,
    },
  });
  return { service, dispose: removeWillQuit };
}

/** Only branded packaged builds opt in to the fork feed. */
export function readStardustBuildInfo(options: {
  readonly platform: NodeJS.Platform;
  readonly isPackaged: boolean;
  readonly resourcesPath: string;
}): StardustBuildInfo | null {
  if (!options.isPackaged || (options.platform !== "darwin" && options.platform !== "win32"))
    return null;
  try {
    return parseStardustBuildInfo(
      NodeFS.readFileSync(NodePath.join(options.resourcesPath, STARDUST_BUILD_INFO_FILE), "utf8"),
    );
  } catch {
    return null;
  }
}

export const stardustUpdaterLayer = (make: () => ReturnType<typeof makeStardustUpdater>) =>
  Layer.effect(
    ElectronUpdater,
    Effect.acquireRelease(Effect.sync(make), ({ dispose }) => Effect.sync(dispose)).pipe(
      Effect.map(({ service }) => service),
    ),
  );
