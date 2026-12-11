// @effect-diagnostics nodeBuiltinImport:off -- Exercises partial file resume against temporary directories.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { it } from "@effect/vitest";
import { afterEach, describe, expect } from "vite-plus/test";

import {
  STARDUST_LATEST_RELEASE_API,
  StardustUpdateError,
  type ActiveWorkSummary,
} from "../updates/stardustUpdate.ts";
import {
  makeStardustUpdater,
  parseContentRange,
  type StardustFetchResponse,
} from "./StardustUpdater.ts";

const temporaryDirs: string[] = [];
afterEach(() => {
  for (const dir of temporaryDirs.splice(0)) {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

const ASSET_NAME = "Stardust-v2.7.0-Windows-x64-Setup.exe";
const FULL_PAYLOAD = Buffer.from("0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ");
const FULL_SHA256 = NodeCrypto.createHash("sha256").update(FULL_PAYLOAD).digest("hex");

function makeReleaseJson(overrides?: {
  readonly version?: string;
  readonly assetName?: string;
  readonly size?: number;
  readonly sha256?: string;
}) {
  const version = overrides?.version ?? "2.7.0";
  const assetName = overrides?.assetName ?? `Stardust-v${version}-Windows-x64-Setup.exe`;
  return {
    tag_name: `v${version}`,
    name: `Stardust v${version}`,
    draft: false,
    prerelease: false,
    published_at: "2026-12-01T00:00:00Z",
    body: `# v${version}`,
    assets: [
      {
        name: assetName,
        state: "uploaded",
        size: overrides?.size ?? FULL_PAYLOAD.length,
        digest: `sha256:${overrides?.sha256 ?? FULL_SHA256}`,
      },
    ],
  };
}

function makeJsonResponse(body: unknown, status = 200): StardustFetchResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    body: null,
    json: async () => body,
  };
}

function makeStreamResponse(options: {
  readonly status?: number;
  readonly headers?: Record<string, string>;
  readonly chunks: ReadonlyArray<Buffer | Uint8Array>;
  readonly failAfterChunks?: Error;
  readonly beforeChunk?: () => void;
}): StardustFetchResponse {
  const status = options.status ?? 200;
  const headerMap = new Map(
    Object.entries(options.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
  );
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < options.chunks.length) {
        const chunk = options.chunks[index]!;
        index += 1;
        options.beforeChunk?.();
        controller.enqueue(new Uint8Array(chunk));
        return;
      }
      if (options.failAfterChunks) {
        controller.error(options.failAfterChunks);
        return;
      }
      controller.close();
    },
  });
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headerMap.get(name.toLowerCase()) ?? null },
    body,
    json: async () => {
      throw new Error("not json");
    },
  };
}

function extractStardustError(exit: Exit.Exit<unknown, unknown>): StardustUpdateError | null {
  if (!Exit.isFailure(exit)) return null;
  const error = (exit.cause as unknown as { reasons: Array<{ error?: { cause?: unknown } }> })
    .reasons[0]?.error?.cause;
  return error instanceof StardustUpdateError ? error : null;
}

function findDownloadedAsset(cacheRoot: string, assetName: string): string {
  const candidates = NodeFS.readdirSync(cacheRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => NodePath.join(cacheRoot, entry.name, assetName))
    .filter((candidate) => NodeFS.existsSync(candidate))
    .sort((left, right) => NodeFS.statSync(right).mtimeMs - NodeFS.statSync(left).mtimeMs);
  if (candidates.length === 0) throw new Error(`no downloaded asset under ${cacheRoot}`);
  return candidates[0]!;
}

function findAllDownloadedAssets(cacheRoot: string, assetName: string): string[] {
  return NodeFS.readdirSync(cacheRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => NodePath.join(cacheRoot, entry.name, assetName))
    .filter((candidate) => NodeFS.existsSync(candidate));
}

function findDownloadedPart(cacheRoot: string, assetName: string): string {
  const candidates = NodeFS.readdirSync(cacheRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => NodePath.join(cacheRoot, entry.name, `${assetName}.part`))
    .filter((candidate) => NodeFS.existsSync(candidate));
  if (candidates.length === 0) throw new Error(`no partial asset under ${cacheRoot}`);
  return candidates[0]!;
}

function createUpdaterFixture(options: {
  readonly cacheRoot?: string;
  readonly handleDownload: (
    url: string,
    headers: Record<string, string>,
    attempt: number,
  ) => Promise<StardustFetchResponse>;
  readonly releaseJson?: () => unknown;
  readonly checkActiveWork?: () => Promise<ActiveWorkSummary>;
  readonly now?: () => number;
}) {
  const cacheRoot =
    options.cacheRoot ?? NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "stardust-updater-"));
  if (options.cacheRoot === undefined) temporaryDirs.push(cacheRoot);
  const sleeps: number[] = [];
  const requestHeaders: Array<Record<string, string>> = [];
  const progressEvents: Array<{
    percent: number;
    transferred: number;
    total: number;
    bytesPerSecond: number;
  }> = [];
  let downloadAttempt = 0;
  let quitCount = 0;
  let startCount = 0;

  const { service, dispose } = makeStardustUpdater(
    {
      buildInfo: { communityVersion: "2.6.0", customBuild: null },
      fetch: async (url, init) => {
        if (url === STARDUST_LATEST_RELEASE_API) {
          return makeJsonResponse(options.releaseJson ? options.releaseJson() : makeReleaseJson());
        }
        downloadAttempt += 1;
        requestHeaders.push({ ...init.headers });
        return options.handleDownload(url, init.headers, downloadAttempt);
      },
      quitApp: () => {
        quitCount += 1;
      },
      onWillQuit: () => () => {},
      now: options.now ?? (() => 1_000),
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      ...(options.checkActiveWork ? { checkActiveWork: options.checkActiveWork } : {}),
    },
    {
      target: "Windows-x64",
      cacheRoot,
      beforeDownload: async () => async (payloadPath) => payloadPath,
      start: async () => {
        startCount += 1;
      },
    },
  );

  return {
    cacheRoot,
    service,
    dispose,
    sleeps,
    requestHeaders,
    progressEvents,
    quitCount: () => quitCount,
    startCount: () => startCount,
    downloadAttempts: () => downloadAttempt,
    subscribeProgress: service.on(
      "download-progress",
      (progress: (typeof progressEvents)[number]) => {
        progressEvents.push(progress);
      },
    ),
  };
}

describe("StardustUpdater resilience and active-work protection", () => {
  it.effect(
    "rechecks the complete cached installer after restart and downloads again if corrupted",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const handleDownload = async () => makeStreamResponse({ chunks: [FULL_PAYLOAD] });
          const first = createUpdaterFixture({ handleDownload });
          yield* first.service.checkForUpdates;
          yield* first.service.downloadUpdate;
          first.dispose();

          const restarted = createUpdaterFixture({ cacheRoot: first.cacheRoot, handleDownload });
          yield* restarted.service.checkForUpdates;
          const downloads: string[] = [];
          yield* restarted.service.on("update-downloaded", (info: { downloadedFile: string }) => {
            downloads.push(info.downloadedFile);
          });
          yield* restarted.service.downloadUpdate;
          expect(restarted.downloadAttempts()).toBe(0);
          expect(downloads.length).toBe(1);
          expect(NodeFS.readFileSync(downloads[0]!)).toEqual(FULL_PAYLOAD);
          restarted.dispose();

          for (const reusedPath of findAllDownloadedAssets(first.cacheRoot, ASSET_NAME)) {
            NodeFS.writeFileSync(reusedPath, Buffer.alloc(FULL_PAYLOAD.length, 7));
          }
          const corrupted = createUpdaterFixture({ cacheRoot: first.cacheRoot, handleDownload });
          yield* corrupted.service.checkForUpdates;
          yield* Effect.all([corrupted.service.downloadUpdate, corrupted.service.downloadUpdate], {
            concurrency: "unbounded",
          });
          expect(corrupted.downloadAttempts()).toBe(1);
          expect(NodeFS.readFileSync(findDownloadedAsset(first.cacheRoot, ASSET_NAME))).toEqual(
            FULL_PAYLOAD,
          );
          corrupted.dispose();
        }),
      ),
  );

  it("parses valid Content-Range headers and rejects malformed ones", () => {
    expect(parseContentRange("bytes 10-61/62")).toEqual({ start: 10, end: 61, total: 62 });
    expect(parseContentRange("bytes 0-9/*")).toEqual({ start: 0, end: 9, total: null });
    expect(parseContentRange("bytes 20-10/62")).toBeNull();
    expect(parseContentRange("items 0-9/10")).toBeNull();
    expect(parseContentRange(null)).toBeNull();
  });

  it.effect("preserves partial download on interruption and resumes via HTTP 206 Range", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const splitAt = 24;
        const fixture = createUpdaterFixture({
          handleDownload: async (_url, headers, attempt) => {
            if (attempt === 1) {
              return makeStreamResponse({
                status: 200,
                chunks: [
                  FULL_PAYLOAD.subarray(0, splitAt - 1),
                  FULL_PAYLOAD.subarray(splitAt - 1, splitAt),
                ],
                failAfterChunks: new Error("ECONNRESET"),
              });
            }
            expect(headers.Range).toBe(`bytes=${splitAt}-`);
            return makeStreamResponse({
              status: 206,
              headers: {
                "Content-Range": `bytes ${splitAt}-${FULL_PAYLOAD.length - 1}/${FULL_PAYLOAD.length}`,
              },
              chunks: [FULL_PAYLOAD.subarray(splitAt)],
            });
          },
        });
        yield* Effect.addFinalizer(() => Effect.sync(fixture.dispose));
        yield* fixture.subscribeProgress;

        yield* fixture.service.checkForUpdates;
        yield* fixture.service.downloadUpdate;

        expect(fixture.downloadAttempts()).toBe(2);
        expect(fixture.sleeps).toEqual([1_000]);
        expect(fixture.requestHeaders[0]?.Range).toBeUndefined();
        expect(fixture.requestHeaders[1]?.Range).toBe(`bytes=${splitAt}-`);
        expect(fixture.progressEvents.map((p) => p.transferred)).toEqual([
          0,
          splitAt - 1,
          splitAt,
          splitAt,
          FULL_PAYLOAD.length,
        ]);
        expect(fixture.progressEvents.at(-1)?.percent).toBe(100);

        const finalFile = findDownloadedAsset(fixture.cacheRoot, ASSET_NAME);
        expect(NodeFS.readFileSync(finalFile)).toEqual(FULL_PAYLOAD);
        expect(NodeFS.existsSync(`${finalFile}.part`)).toBe(false);
        expect(NodeFS.existsSync(`${finalFile}.part.meta.json`)).toBe(false);
      }),
    ),
  );

  it.effect("overwrites from byte 0 when the server ignores Range and responds with 200 OK", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const splitAt = 20;
        const fixture = createUpdaterFixture({
          handleDownload: async (_url, headers, attempt) => {
            if (attempt === 1) {
              return makeStreamResponse({
                status: 200,
                chunks: [FULL_PAYLOAD.subarray(0, splitAt)],
              });
            }
            expect(headers.Range).toBe(`bytes=${splitAt}-`);
            return makeStreamResponse({
              status: 200,
              chunks: [FULL_PAYLOAD.subarray(0, 30), FULL_PAYLOAD.subarray(30)],
            });
          },
        });
        yield* Effect.addFinalizer(() => Effect.sync(fixture.dispose));
        yield* fixture.subscribeProgress;

        yield* fixture.service.checkForUpdates;
        yield* fixture.service.downloadUpdate;

        expect(fixture.downloadAttempts()).toBe(2);
        expect(fixture.sleeps).toEqual([1_000]);
        expect(fixture.progressEvents.map(({ transferred }) => transferred)).toEqual([
          0,
          splitAt,
          30,
          FULL_PAYLOAD.length,
        ]);
        const finalFile = findDownloadedAsset(fixture.cacheRoot, ASSET_NAME);
        expect(NodeFS.readFileSync(finalFile)).toEqual(FULL_PAYLOAD);
        expect(fixture.progressEvents.at(-1)).toMatchObject({
          percent: 100,
          transferred: FULL_PAYLOAD.length,
          total: FULL_PAYLOAD.length,
        });
      }),
    ),
  );

  it.effect(
    "coalesces 2816 chunks into 11 progress events and completes with the verified file",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const payload = Buffer.alloc(2816, 97);
          const sha256 = NodeCrypto.createHash("sha256").update(payload).digest("hex");
          const chunks = Array.from(payload, (byte) => Uint8Array.of(byte));
          let now = 0;
          const fixture = createUpdaterFixture({
            releaseJson: () => makeReleaseJson({ size: payload.length, sha256 }),
            now: () => now,
            handleDownload: async () =>
              makeStreamResponse({
                chunks,
                beforeChunk: () => {
                  now += 1_000;
                },
              }),
          });
          yield* Effect.addFinalizer(() => Effect.sync(fixture.dispose));
          yield* fixture.subscribeProgress;
          const downloaded: string[] = [];
          yield* fixture.service.on("update-downloaded", (info: { downloadedFile: string }) => {
            expect(fixture.progressEvents.at(-1)?.percent).toBe(100);
            downloaded.push(info.downloadedFile);
          });

          yield* fixture.service.checkForUpdates;
          yield* fixture.service.downloadUpdate;

          expect(fixture.progressEvents.map(({ percent }) => Math.floor(percent / 10))).toEqual(
            Array.from({ length: 11 }, (_, index) => index),
          );
          expect(fixture.progressEvents[0]).toMatchObject({ transferred: 0, bytesPerSecond: 0 });
          expect(fixture.progressEvents.at(-1)).toMatchObject({
            transferred: payload.length,
            bytesPerSecond: 1,
          });
          expect(downloaded).toHaveLength(1);
          expect(
            NodeCrypto.createHash("sha256")
              .update(NodeFS.readFileSync(downloaded[0]!))
              .digest("hex"),
          ).toBe(sha256);
        }),
      ),
  );

  it.effect("reports the last block but never completes an update with a bad digest", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = createUpdaterFixture({
          handleDownload: async () =>
            makeStreamResponse({ chunks: [Buffer.alloc(FULL_PAYLOAD.length)] }),
        });
        yield* Effect.addFinalizer(() => Effect.sync(fixture.dispose));
        yield* fixture.subscribeProgress;
        let completed = false;
        yield* fixture.service.on("update-downloaded", () => {
          completed = true;
        });
        yield* fixture.service.checkForUpdates;
        const result = yield* Effect.exit(fixture.service.downloadUpdate);
        expect(extractStardustError(result)?.code).toBe("digest-mismatch");
        expect(fixture.progressEvents.map(({ percent }) => percent)).toEqual([0, 100]);
        expect(completed).toBe(false);
        expect(findAllDownloadedAssets(fixture.cacheRoot, ASSET_NAME)).toEqual([]);
      }),
    ),
  );

  it.effect(
    "removes a stale .part file on 416 Range Not Satisfiable and retries full download",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const versionDir = NodePath.join(
            NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "stardust-416-")),
            "2.7.0",
          );
          const cacheRoot = NodePath.dirname(versionDir);
          temporaryDirs.push(cacheRoot);
          NodeFS.mkdirSync(versionDir, { recursive: true });
          const partialPath = NodePath.join(versionDir, `${ASSET_NAME}.part`);
          NodeFS.writeFileSync(partialPath, FULL_PAYLOAD.subarray(0, 16));
          NodeFS.writeFileSync(
            `${partialPath}.meta.json`,
            JSON.stringify({
              version: "2.7.0",
              assetName: ASSET_NAME,
              sha256: FULL_SHA256,
              expectedSize: FULL_PAYLOAD.length,
            }),
          );

          const requestRanges: Array<string | undefined> = [];
          const sleeps: number[] = [];
          const { service, dispose } = makeStardustUpdater(
            {
              buildInfo: { communityVersion: "2.6.0", customBuild: null },
              fetch: async (url, init) => {
                if (url === STARDUST_LATEST_RELEASE_API) {
                  return makeJsonResponse(makeReleaseJson());
                }
                requestRanges.push(init.headers.Range);
                if (requestRanges.length === 1) {
                  return {
                    ok: false,
                    status: 416,
                    headers: { get: () => null },
                    body: null,
                    json: async () => ({}),
                  };
                }
                return makeStreamResponse({ status: 200, chunks: [FULL_PAYLOAD] });
              },
              quitApp: () => {},
              onWillQuit: () => () => {},
              now: () => 1_000,
              sleep: async (ms) => {
                sleeps.push(ms);
              },
            },
            {
              target: "Windows-x64",
              cacheRoot,
              beforeDownload: async () => async (payloadPath) => payloadPath,
              start: async () => {},
            },
          );
          yield* Effect.addFinalizer(() => Effect.sync(dispose));

          yield* service.checkForUpdates;
          yield* service.downloadUpdate;

          expect(requestRanges).toEqual(["bytes=16-", undefined]);
          expect(sleeps).toEqual([]);
          expect(NodeFS.readFileSync(findDownloadedAsset(cacheRoot, ASSET_NAME))).toEqual(
            FULL_PAYLOAD,
          );
        }),
      ),
  );

  it.effect(
    "retries transient network/5xx errors with 1s/2s/4s exponential backoff (up to 3 retries) and preserves .part if exhausted",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          // Succeeds on the 4th attempt (after 3 retries).
          const recovering = createUpdaterFixture({
            handleDownload: async (_url, headers, attempt) => {
              if (attempt === 1) {
                return makeStreamResponse({
                  status: 200,
                  chunks: [FULL_PAYLOAD.subarray(0, 10)],
                  failAfterChunks: new Error("socket hang up"),
                });
              }
              if (attempt === 2) {
                return {
                  ok: false,
                  status: 503,
                  headers: { get: () => null },
                  body: null,
                  json: async () => ({}),
                };
              }
              if (attempt === 3) {
                throw new Error("ETIMEDOUT");
              }
              expect(headers.Range).toBe("bytes=10-");
              return makeStreamResponse({
                status: 206,
                headers: {
                  "Content-Range": `bytes 10-${FULL_PAYLOAD.length - 1}/${FULL_PAYLOAD.length}`,
                },
                chunks: [FULL_PAYLOAD.subarray(10)],
              });
            },
          });
          yield* Effect.addFinalizer(() => Effect.sync(recovering.dispose));
          yield* recovering.service.checkForUpdates;
          yield* recovering.service.downloadUpdate;
          expect(recovering.downloadAttempts()).toBe(4);
          expect(recovering.sleeps).toEqual([1_000, 2_000, 4_000]);

          // Exhausting 3 retries keeps the .part file intact so a later download resumes seamlessly.
          let allowResume = false;
          const persistent = createUpdaterFixture({
            handleDownload: async (_url, headers, attempt) => {
              if (!allowResume) {
                if (attempt === 1) {
                  return makeStreamResponse({
                    status: 200,
                    chunks: [FULL_PAYLOAD.subarray(0, 12)],
                    failAfterChunks: new Error("stream reset"),
                  });
                }
                return {
                  ok: false,
                  status: 502,
                  headers: { get: () => null },
                  body: null,
                  json: async () => ({}),
                };
              }
              expect(headers.Range).toBe("bytes=12-");
              return makeStreamResponse({
                status: 206,
                headers: {
                  "Content-Range": `bytes 12-${FULL_PAYLOAD.length - 1}/${FULL_PAYLOAD.length}`,
                },
                chunks: [FULL_PAYLOAD.subarray(12)],
              });
            },
          });
          yield* Effect.addFinalizer(() => Effect.sync(persistent.dispose));
          yield* persistent.service.checkForUpdates;
          const firstExit = yield* persistent.service.downloadUpdate.pipe(Effect.exit);
          expect(extractStardustError(firstExit)?.code).toBe("network");
          expect(persistent.downloadAttempts()).toBe(4);
          expect(persistent.sleeps).toEqual([1_000, 2_000, 4_000]);

          const partialPath = findDownloadedPart(persistent.cacheRoot, ASSET_NAME);
          expect(NodeFS.statSync(partialPath).size).toBe(12);

          // A subsequent download reuses the persisted .part file.
          allowResume = true;
          yield* persistent.service.downloadUpdate;
          expect(persistent.downloadAttempts()).toBe(5);
          expect(NodeFS.existsSync(NodePath.dirname(partialPath))).toBe(false);
          expect(
            NodeFS.readFileSync(findDownloadedAsset(persistent.cacheRoot, ASSET_NAME)),
          ).toEqual(FULL_PAYLOAD);
        }),
      ),
  );

  it.effect("does not retry non-retryable 4xx errors", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = createUpdaterFixture({
          handleDownload: async () => ({
            ok: false,
            status: 404,
            headers: { get: () => null },
            body: null,
            json: async () => ({}),
          }),
        });
        yield* Effect.addFinalizer(() => Effect.sync(fixture.dispose));
        yield* fixture.service.checkForUpdates;
        const exit = yield* fixture.service.downloadUpdate.pipe(Effect.exit);
        expect(extractStardustError(exit)?.code).toBe("network");
        expect(fixture.downloadAttempts()).toBe(1);
        expect(fixture.sleeps).toEqual([]);
      }),
    ),
  );

  it.effect("discards mismatched sha256 partial files when the asset changes", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const otherPayload = Buffer.from("completely-different-asset-payload-for-v270");
        const otherSha = NodeCrypto.createHash("sha256").update(otherPayload).digest("hex");
        let useNewAsset = false;

        const fixture = createUpdaterFixture({
          releaseJson: () =>
            useNewAsset
              ? makeReleaseJson({ size: otherPayload.length, sha256: otherSha })
              : makeReleaseJson(),
          handleDownload: async (_url, headers) => {
            if (!useNewAsset) {
              return makeStreamResponse({
                status: 200,
                chunks: [FULL_PAYLOAD.subarray(0, 10)],
                failAfterChunks: new Error("aborted"),
              });
            }
            expect(headers.Range).toBeUndefined();
            return makeStreamResponse({ status: 200, chunks: [otherPayload] });
          },
        });
        yield* Effect.addFinalizer(() => Effect.sync(fixture.dispose));

        yield* fixture.service.checkForUpdates;
        expect(Exit.isFailure(yield* fixture.service.downloadUpdate.pipe(Effect.exit))).toBe(true);

        useNewAsset = true;
        yield* fixture.service.checkForUpdates;
        yield* fixture.service.downloadUpdate;
        expect(NodeFS.readFileSync(findDownloadedAsset(fixture.cacheRoot, ASSET_NAME))).toEqual(
          otherPayload,
        );
      }),
    ),
  );

  it.effect("blocks quitAndInstall when active tasks or builds exist unless force is true", () =>
    Effect.scoped(
      Effect.gen(function* () {
        let activeWork: ActiveWorkSummary = {
          activeTaskCount: 2,
          activeBuildCount: 1,
          activeBuildLabels: ["微光 (windows)"],
        };
        const fixture = createUpdaterFixture({
          handleDownload: async () => makeStreamResponse({ status: 200, chunks: [FULL_PAYLOAD] }),
          checkActiveWork: async () => activeWork,
        });
        yield* Effect.addFinalizer(() => Effect.sync(fixture.dispose));

        yield* fixture.service.checkForUpdates;
        yield* fixture.service.downloadUpdate;

        const blockedExit = yield* fixture.service
          .quitAndInstall({ isSilent: true, isForceRunAfter: true })
          .pipe(Effect.exit);
        const error = extractStardustError(blockedExit);
        expect(error?.code).toBe("active-work");
        expect(error?.message).toContain("2 active tasks");
        expect(error?.message).toContain("1 running build");
        expect(fixture.startCount()).toBe(0);
        expect(fixture.quitCount()).toBe(0);

        // force: true bypasses the active-work check and starts installer + quits app.
        const forcedExit = yield* fixture.service
          .quitAndInstall({ isSilent: true, isForceRunAfter: true, force: true })
          .pipe(Effect.exit);
        expect(Exit.isSuccess(forcedExit)).toBe(true);
        expect(fixture.startCount()).toBe(1);
        expect(fixture.quitCount()).toBe(1);

        // Reset active work check sanity
        activeWork = { activeTaskCount: 0, activeBuildCount: 0 };
        expect(activeWork.activeTaskCount).toBe(0);
      }),
    ),
  );
});
