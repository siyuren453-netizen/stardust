// @effect-diagnostics nodeBuiltinImport:off -- File-transfer tests require temporary state directories and filesystem assertions.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
} from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { HttpRouter } from "effect/http";
import * as TestClock from "effect/testing/TestClock";
import { afterEach, describe } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { makeFileTransferRoutes } from "./fileTransferRoute.ts";
import {
  FILE_TRANSFER_MAX_FILE_BYTES,
  FILE_TRANSFER_MAX_TEXT_BYTES,
  FILE_TRANSFER_RETENTION_DAYS,
  FILE_TRANSFER_RETENTION_MS,
  FILE_TRANSFER_WAIT_MAX_MS,
  FILE_TRANSFER_WAIT_MIN_MS,
  FileTransferNotFoundError,
  FileTransferRevealError,
  FileTransferService,
  FileTransferStorageError,
  FileTransferTooLargeError,
  FileTransferValidationError,
  UPLOAD_RENAME_RETRY_DELAYS_MS,
  clampFileTransferWaitTimeoutMs,
  extractSafeFileExtension,
  isValidFileTransferId,
  makeFileTransferServiceForDir,
  resolveFileMimeAndPreviewability,
  sanitizeFileTransferFileName,
} from "./fileTransferService.ts";

const FIXED_START_MS = 1_760_000_000_000;
const SAMPLE_UUID = "11111111-2222-4333-8444-555555555555";
const tempDirs: string[] = [];

async function makeTempStateDir(): Promise<string> {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "stardust-file-transfer-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});

function buildTestHandler(
  service: FileTransferService["Service"],
  credential: "operate" | "read" | "none",
) {
  const authLayer = Layer.mock(EnvironmentAuth.EnvironmentAuth)({
    authenticateHttpRequest: () =>
      credential === "none"
        ? Effect.fail(new EnvironmentAuth.ServerAuthInvalidCredentialError({}))
        : Effect.succeed({
            sessionId: AuthSessionId.make("file-transfer-test"),
            subject: "test",
            method: "browser-session-cookie",
            scopes:
              credential === "operate"
                ? [AuthOrchestrationReadScope, AuthOrchestrationOperateScope]
                : [AuthOrchestrationReadScope],
          } as EnvironmentAuth.AuthenticatedSession),
  });
  const services = Layer.mergeAll(
    Layer.succeed(FileTransferService, service),
    authLayer,
    NodeServices.layer,
    NodeHttpPlatform.layer,
  );
  return HttpRouter.toWebHandler(
    makeFileTransferRoutes().pipe(HttpRouter.provideRequest(services)),
    { disableLogger: true },
  );
}

describe("File transfer security helpers", () => {
  it("validates strict UUID v4 IDs and rejects traversal or control characters", () => {
    expect(isValidFileTransferId(SAMPLE_UUID)).toBe(true);
    expect(isValidFileTransferId("AAAAAAAA-BBBB-4CCC-9DDD-EEEEEEEEEEEE")).toBe(true);
    const invalidIds = [
      "",
      "not-a-uuid",
      "../etc/passwd",
      "..\\windows\\system32",
      `${SAMPLE_UUID}/extra`,
      `${SAMPLE_UUID}\\extra`,
      `${SAMPLE_UUID}\u0000`,
      `${SAMPLE_UUID}\n`,
      "11111111-2222-4333-8444-55555555555g",
    ];
    for (const candidate of invalidIds) {
      expect(isValidFileTransferId(candidate)).toBe(false);
    }
  });

  it("sanitizes filenames, enforces safe extensions, and blocks SVG inline preview", () => {
    expect(sanitizeFileTransferFileName("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFileTransferFileName("C:\\Users\\demo\\报告.pdf")).toBe("报告.pdf");
    expect(sanitizeFileTransferFileName("...hidden.png")).toBe("hidden.png");
    expect(sanitizeFileTransferFileName("../..")).toBe("unnamed-file");
    expect(sanitizeFileTransferFileName("\u0000\r\n   ")).toBe("unnamed-file");

    const veryLong = `${"a".repeat(260)}.png`;
    const sanitizedLong = sanitizeFileTransferFileName(veryLong);
    expect(sanitizedLong.length).toBeLessThanOrEqual(200);
    expect(sanitizedLong.endsWith(".png")).toBe(true);

    expect(extractSafeFileExtension("photo.PNG")).toBe(".png");
    expect(extractSafeFileExtension("archive.tar.gz")).toBe(".gz");
    expect(extractSafeFileExtension("bad.ext$1")).toBe("");
    expect(extractSafeFileExtension("bad.waytoolongextension")).toBe("");
    expect(extractSafeFileExtension(".env")).toBe("");

    expect(resolveFileMimeAndPreviewability("photo.png", "image/png")).toEqual({
      mimeType: "image/png",
      isImage: true,
    });
    expect(resolveFileMimeAndPreviewability("pic.jpg", "application/octet-stream")).toEqual({
      mimeType: "image/jpeg",
      isImage: true,
    });
    expect(resolveFileMimeAndPreviewability("anim.avif", "image/avif")).toEqual({
      mimeType: "image/avif",
      isImage: true,
    });
    expect(resolveFileMimeAndPreviewability("icon.svg", "image/svg+xml").isImage).toBe(false);
    expect(resolveFileMimeAndPreviewability("spoof.svg", "image/png").isImage).toBe(false);
    expect(resolveFileMimeAndPreviewability("page.html", "image/png").isImage).toBe(false);
    expect(resolveFileMimeAndPreviewability("raw", "image/svg+xml").isImage).toBe(false);

    expect(clampFileTransferWaitTimeoutMs(100)).toBe(FILE_TRANSFER_WAIT_MIN_MS);
    expect(clampFileTransferWaitTimeoutMs(999_999)).toBe(FILE_TRANSFER_WAIT_MAX_MS);
    expect(clampFileTransferWaitTimeoutMs(5_000)).toBe(5_000);
    expect(FILE_TRANSFER_MAX_FILE_BYTES).toBe(500 * 1024 * 1024);
    expect(FILE_TRANSFER_MAX_TEXT_BYTES).toBe(1 * 1024 * 1024);
    expect(FILE_TRANSFER_RETENTION_DAYS).toBe(7);
    expect(FILE_TRANSFER_RETENTION_MS).toBe(7 * 24 * 60 * 60 * 1000);
  });
});

describe("FileTransferService streaming, limits, expiry, clear & notifications", () => {
  it.effect(
    "streams uploads to disk, enforces max size and stream errors without leaving .part files",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(FIXED_START_MS);
        const stateDir = yield* Effect.promise(() => makeTempStateDir());
        const service = yield* makeFileTransferServiceForDir(stateDir, {
          maxFileBytes: 16,
          enableBackgroundCleanup: false,
        });

        const uploaded = yield* service.uploadFileStream({
          name: "../../nested/测试图片.png",
          mimeType: "image/png",
          sourceClient: "windows-desktop",
          stream: Stream.make(new Uint8Array([1, 2, 3, 4]), new Uint8Array([5, 6, 7, 8])),
        });
        expect(uploaded.version).toBe(1);
        expect(uploaded.item.kind).toBe("file");
        expect(uploaded.item.name).toBe("测试图片.png");
        expect(uploaded.item.mimeType).toBe("image/png");
        expect(uploaded.item.sizeBytes).toBe(8);
        expect(uploaded.item.isImage).toBe(true);
        expect(uploaded.item.sourceClient).toBe("windows-desktop");
        expect(uploaded.item.sourceLabel).toBe("Windows 桌面");
        expect(uploaded.item.textContent).toBeUndefined();
        expect(uploaded.item.textPreview).toBeUndefined();

        const resolved = yield* service.resolveDownloadFile(uploaded.item.id);
        const filesDir = NodePath.resolve(stateDir, "file-transfer", "files");
        expect(resolved.filePath.startsWith(`${filesDir}${NodePath.sep}`)).toBe(true);
        expect(resolved.sizeBytes).toBe(8);

        // Over-limit stream fails with FileTransferTooLargeError and leaves no .part file.
        const tooLargeErr = yield* service
          .uploadFileStream({
            name: "oversized.bin",
            mimeType: "application/octet-stream",
            sourceClient: "web",
            stream: Stream.make(new Uint8Array(10), new Uint8Array(10)),
          })
          .pipe(Effect.flip);
        expect(tooLargeErr).toBeInstanceOf(FileTransferTooLargeError);
        expect(tooLargeErr._tag).toBe("FileTransferTooLargeError");
        if (tooLargeErr._tag === "FileTransferTooLargeError") {
          expect(tooLargeErr.maxBytes).toBe(16);
        }

        // Aborted/failing stream fails with FileTransferStorageError and leaves no .part file.
        const brokenStreamErr = yield* service
          .uploadFileStream({
            name: "interrupted.bin",
            mimeType: "application/octet-stream",
            sourceClient: "ios",
            stream: Stream.concat(
              Stream.make(new Uint8Array([1, 2, 3])),
              Stream.fail(new Error("client disconnected")),
            ),
          })
          .pipe(Effect.flip);
        expect(brokenStreamErr).toBeInstanceOf(FileTransferStorageError);

        const filesOnDisk = yield* Effect.promise(() => NodeFSP.readdir(filesDir));
        expect(filesOnDisk.filter((name) => name.endsWith(".part"))).toEqual([]);
        expect(filesOnDisk.length).toBe(1);

        // Reloading from disk preserves persisted items and version.
        const reloaded = yield* makeFileTransferServiceForDir(stateDir, {
          maxFileBytes: 16,
          enableBackgroundCleanup: false,
        });
        const list = yield* reloaded.listItems;
        expect(list.version).toBe(1);
        expect(list.items.length).toBe(1);
        expect(list.items[0]?.id).toBe(uploaded.item.id);
      }),
  );

  it.effect("enforces text validation, 1 MB UTF-8 cap, delete, clear, and reveal", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(FIXED_START_MS);
      const stateDir = yield* Effect.promise(() => makeTempStateDir());
      const revealedPaths: string[] = [];
      let failReveal = false;

      const service = yield* makeFileTransferServiceForDir(stateDir, {
        enableBackgroundCleanup: false,
        revealFileImpl: (filePath) =>
          failReveal
            ? Effect.fail(
                new FileTransferRevealError({
                  id: SAMPLE_UUID,
                  cause: new Error("explorer failed"),
                }),
              )
            : Effect.sync(() => {
                revealedPaths.push(filePath);
              }),
      });

      const emptyErr = yield* service.createTextItem({ text: "   \n\t  " }).pipe(Effect.flip);
      expect(emptyErr).toBeInstanceOf(FileTransferValidationError);

      const oversizedText = "中".repeat(Math.floor(FILE_TRANSFER_MAX_TEXT_BYTES / 3) + 2);
      const tooLargeErr = yield* service.createTextItem({ text: oversizedText }).pipe(Effect.flip);
      expect(tooLargeErr).toBeInstanceOf(FileTransferTooLargeError);

      const longLine = `第一行标题 ${"A".repeat(260)}\n第二行正文`;
      const textCreated = yield* service.createTextItem({
        text: longLine,
        sourceClient: "ios",
      });
      expect(textCreated.item.kind).toBe("text");
      expect(textCreated.item.sourceClient).toBe("ios");
      expect(textCreated.item.sourceLabel).toBe("iPhone");
      expect(textCreated.item.isImage).toBe(false);
      expect(textCreated.item.textContent).toBe(longLine);
      expect((textCreated.item.textPreview ?? "").length).toBeLessThanOrEqual(240);
      expect(textCreated.item.name.endsWith("…")).toBe(true);

      // Reveal on text item fails validation.
      const revealTextErr = yield* service.revealItem(textCreated.item.id).pipe(Effect.flip);
      expect(revealTextErr).toBeInstanceOf(FileTransferValidationError);

      const fileCreated = yield* service.uploadFileStream({
        name: "notes.txt",
        mimeType: "text/plain",
        sourceClient: "android",
        stream: Stream.make(new TextEncoder().encode("hello transfer")),
      });
      expect(fileCreated.item.sourceLabel).toBe("Android");

      const revealed = yield* service.revealItem(fileCreated.item.id);
      expect(revealedPaths).toEqual([revealed.localPath]);

      failReveal = true;
      const revealFailedErr = yield* service.revealItem(fileCreated.item.id).pipe(Effect.flip);
      expect(revealFailedErr).toBeInstanceOf(FileTransferRevealError);
      failReveal = false;

      // Delete removes both metadata and physical file.
      const deleted = yield* service.deleteItem(fileCreated.item.id);
      expect(deleted.deleted).toBe(true);
      const missingAfterDelete = yield* service
        .resolveDownloadFile(fileCreated.item.id)
        .pipe(Effect.flip);
      expect(missingAfterDelete).toBeInstanceOf(FileTransferNotFoundError);

      // Plant an orphan .part file and verify clear("all") removes both items and orphan parts.
      const filesDir = NodePath.resolve(stateDir, "file-transfer", "files");
      const orphanPart = NodePath.join(filesDir, "orphan.part");
      yield* Effect.promise(() => NodeFSP.writeFile(orphanPart, "stale", "utf8"));

      const cleared = yield* service.clearItems("all");
      expect(cleared.scope).toBe("all");
      expect(cleared.removedCount).toBe(1);
      expect(cleared.removedOrphanParts).toBe(1);
      expect((yield* service.listItems).items).toEqual([]);
      const remainingFiles = yield* Effect.promise(() => NodeFSP.readdir(filesDir));
      expect(remainingFiles).toEqual([]);
    }),
  );

  it.effect(
    "automatically expires items after 7 days via periodic cleanup and on-demand reads",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(FIXED_START_MS);
        const stateDir = yield* Effect.promise(() => makeTempStateDir());
        const service = yield* makeFileTransferServiceForDir(stateDir, {
          cleanupInterval: Duration.days(1),
        });

        const fileItem = yield* service.uploadFileStream({
          name: "week-old.bin",
          mimeType: "application/octet-stream",
          sourceClient: "desktop",
          stream: Stream.make(new Uint8Array([9, 8, 7, 6])),
        });
        expect(fileItem.item.sourceLabel).toBe("桌面端");

        const resolvedBefore = yield* service.resolveDownloadFile(fileItem.item.id);
        const existsBefore = yield* Effect.promise(() =>
          NodeFSP.stat(resolvedBefore.filePath)
            .then(() => true)
            .catch(() => false),
        );
        expect(existsBefore).toBe(true);

        // Just before 7 days, item is still active.
        yield* TestClock.adjust(Duration.millis(FILE_TRANSFER_RETENTION_MS - 1_000));
        expect((yield* service.listItems).items.length).toBe(1);

        // Add a fresh text item right before the first item expires.
        const freshText = yield* service.createTextItem({
          text: "fresh note",
          title: "Fresh",
          sourceClient: "web",
        });

        // Advance across the 7-day boundary so the periodic cleanup sweep removes only the expired file.
        yield* TestClock.adjust(Duration.days(1));

        const afterList = yield* service.listItems;
        expect(afterList.items.map((item) => item.id)).toEqual([freshText.item.id]);

        const existsAfter = yield* Effect.promise(() =>
          NodeFSP.stat(resolvedBefore.filePath)
            .then(() => true)
            .catch(() => false),
        );
        expect(existsAfter).toBe(false);

        const expiredDownloadErr = yield* service
          .resolveDownloadFile(fileItem.item.id)
          .pipe(Effect.flip);
        expect(expiredDownloadErr).toBeInstanceOf(FileTransferNotFoundError);
      }),
  );

  it.effect("notifies waiters via waitForChange immediately on mutations and on timeout", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(FIXED_START_MS);
      const stateDir = yield* Effect.promise(() => makeTempStateDir());
      const service = yield* makeFileTransferServiceForDir(stateDir, {
        enableBackgroundCleanup: false,
      });

      const initialVersion = yield* service.getVersion;
      const waiterFiber = yield* Effect.forkChild(service.waitForChange(initialVersion, 10_000));
      yield* Effect.yieldNow;

      const created = yield* service.createTextItem({
        text: "ping waiter",
        sourceClient: "web",
      });
      const wokeResult = yield* Fiber.join(waiterFiber);
      expect(wokeResult).toEqual({ changed: true, version: created.version });

      // Stale sinceVersion returns immediately without waiting.
      const immediate = yield* service.waitForChange(0, 10_000);
      expect(immediate).toEqual({ changed: true, version: created.version });

      // Timeout resolves cleanly with changed: false when TestClock advances.
      const timeoutFiber = yield* Effect.forkChild(service.waitForChange(created.version, 1_000));
      yield* Effect.yieldNow;
      yield* TestClock.adjust(Duration.millis(1_000));
      const timedOut = yield* Fiber.join(timeoutFiber);
      expect(timedOut).toEqual({ changed: false, version: created.version });
    }),
  );

  it.live(
    "retries transient Windows EPERM/EACCES/EBUSY rename locks up to 4 times with 50/100/200/400ms backoff and cleans up on fatal errors",
    () =>
      Effect.gen(function* () {
        expect(UPLOAD_RENAME_RETRY_DELAYS_MS).toEqual([50, 100, 200, 400]);

        const stateDir = yield* Effect.promise(() => makeTempStateDir());
        const transientCodes = ["EPERM", "EACCES", "EBUSY", "EPERM"] as const;
        let renameAttempts = 0;

        const flakyService = yield* makeFileTransferServiceForDir(stateDir, {
          enableBackgroundCleanup: false,
          renameImpl: async (oldPath, newPath) => {
            renameAttempts += 1;
            const code = transientCodes[renameAttempts - 1];
            if (code !== undefined) {
              throw Object.assign(new Error(`locked (${code})`), { code });
            }
            await NodeFSP.rename(oldPath, newPath);
          },
        });

        const saved = yield* flakyService.uploadFileStream({
          name: "defender-scanned.bin",
          mimeType: "application/octet-stream",
          sourceClient: "windows-desktop",
          stream: Stream.make(new TextEncoder().encode("locked-then-ready")),
        });
        expect(renameAttempts).toBe(5);
        expect(saved.item.name).toBe("defender-scanned.bin");
        expect(saved.item.sizeBytes).toBe(17);

        const download = yield* flakyService.resolveDownloadFile(saved.item.id);
        expect(yield* Effect.promise(() => NodeFSP.readFile(download.filePath, "utf8"))).toBe(
          "locked-then-ready",
        );

        // Exhausting all 4 retries fails with FileTransferStorageError and removes the .part file.
        let alwaysLockedAttempts = 0;
        const alwaysLockedService = yield* makeFileTransferServiceForDir(stateDir, {
          enableBackgroundCleanup: false,
          renameRetryDelaysMs: [5, 10, 20, 40],
          renameImpl: async () => {
            alwaysLockedAttempts += 1;
            throw Object.assign(new Error("still locked"), { code: "EPERM" });
          },
        });
        const exhaustedErr = yield* alwaysLockedService
          .uploadFileStream({
            name: "stuck.bin",
            stream: Stream.make(new Uint8Array([1, 2, 3])),
          })
          .pipe(Effect.flip);
        expect(exhaustedErr).toBeInstanceOf(FileTransferStorageError);
        expect(alwaysLockedAttempts).toBe(5);

        // Non-retryable errors fail on the very first attempt without waiting.
        let fatalAttempts = 0;
        const fatalService = yield* makeFileTransferServiceForDir(stateDir, {
          enableBackgroundCleanup: false,
          renameImpl: async () => {
            fatalAttempts += 1;
            throw Object.assign(new Error("missing target dir"), { code: "ENOENT" });
          },
        });
        const fatalErr = yield* fatalService
          .uploadFileStream({
            name: "fatal.bin",
            stream: Stream.make(new Uint8Array([4, 5])),
          })
          .pipe(Effect.flip);
        expect(fatalErr).toBeInstanceOf(FileTransferStorageError);
        expect(fatalAttempts).toBe(1);

        const filesDir = NodePath.resolve(stateDir, "file-transfer", "files");
        const remaining = yield* Effect.promise(() => NodeFSP.readdir(filesDir));
        expect(remaining.filter((name) => name.endsWith(".part"))).toEqual([]);
      }),
  );
});

describe("File transfer HTTP routes auth, range download, SVG guard & SSE", () => {
  it.effect("enforces 401/403 scopes, UTF-8 attachment download, Range 206, SVG guard & SSE", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(FIXED_START_MS);
      const stateDir = yield* Effect.promise(() => makeTempStateDir());
      const revealed: string[] = [];
      const sharedService = yield* makeFileTransferServiceForDir(stateDir, {
        maxFileBytes: 64,
        enableBackgroundCleanup: false,
        revealFileImpl: (filePath) =>
          Effect.sync(() => {
            revealed.push(filePath);
          }),
      });

      const unauth = buildTestHandler(sharedService, "none");
      const readOnly = buildTestHandler(sharedService, "read");
      const operator = buildTestHandler(sharedService, "operate");
      yield* Effect.addFinalizer(() =>
        Effect.promise(async () => {
          await unauth.dispose();
          await readOnly.dispose();
          await operator.dispose();
        }),
      );

      // 1) Unauthenticated -> 401 on read and write endpoints.
      const rUnauthList = yield* Effect.promise(() =>
        unauth.handler(new Request("http://127.0.0.1/api/custom/file-transfer/items")),
      );
      expect(rUnauthList.status).toBe(401);
      expect(rUnauthList.headers.get("cache-control")).toBe("no-store");

      const rUnauthUpload = yield* Effect.promise(() =>
        unauth.handler(
          new Request("http://127.0.0.1/api/custom/file-transfer/upload?name=a.txt", {
            method: "POST",
            body: "abc",
          }),
        ),
      );
      expect(rUnauthUpload.status).toBe(401);

      const rUnauthHead = yield* Effect.promise(() =>
        unauth.handler(
          new Request(`http://127.0.0.1/api/custom/file-transfer/items/${SAMPLE_UUID}/download`, {
            method: "HEAD",
          }),
        ),
      );
      expect(rUnauthHead.status).toBe(401);

      // 2) Read-only scope can list, wait, download, but gets 403 on write endpoints.
      const rReadList = yield* Effect.promise(() =>
        readOnly.handler(new Request("http://127.0.0.1/api/custom/file-transfer/items")),
      );
      expect(rReadList.status).toBe(200);
      const initialList = (yield* Effect.promise(() => rReadList.json())) as Record<
        string,
        unknown
      >;
      expect(initialList.ok).toBe(true);
      expect(initialList.retentionDays).toBe(7);
      expect(initialList.maxFileBytes).toBe(64);
      expect(initialList.items).toEqual([]);

      const rReadText = yield* Effect.promise(() =>
        readOnly.handler(
          new Request("http://127.0.0.1/api/custom/file-transfer/text", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ text: "blocked" }),
          }),
        ),
      );
      expect(rReadText.status).toBe(403);

      const rReadDelete = yield* Effect.promise(() =>
        readOnly.handler(
          new Request(`http://127.0.0.1/api/custom/file-transfer/items/${SAMPLE_UUID}`, {
            method: "DELETE",
          }),
        ),
      );
      expect(rReadDelete.status).toBe(403);

      const rReadClear = yield* Effect.promise(() =>
        readOnly.handler(
          new Request("http://127.0.0.1/api/custom/file-transfer/clear", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ scope: "all" }),
          }),
        ),
      );
      expect(rReadClear.status).toBe(403);

      // 3) Illegal/traversal IDs rejected with 400.
      const rTraversalDownload = yield* Effect.promise(() =>
        readOnly.handler(
          new Request(
            "http://127.0.0.1/api/custom/file-transfer/items/..%2F..%2Fetc%2Fpasswd/download",
          ),
        ),
      );
      expect(rTraversalDownload.status).toBe(400);

      // 4) Upload UTF-8 named file and test full download, HEAD, and Range 206.
      const payload = "0123456789ABCDEF";
      const rUpload = yield* Effect.promise(() =>
        operator.handler(
          new Request(
            `http://127.0.0.1/api/custom/file-transfer/upload?name=${encodeURIComponent("中文报告 2026.txt")}&mimeType=text%2Fplain&sourceClient=web`,
            {
              method: "POST",
              body: payload,
            },
          ),
        ),
      );
      expect(rUpload.status).toBe(201);
      const uploadedJson = (yield* Effect.promise(() => rUpload.json())) as {
        readonly ok: boolean;
        readonly version: number;
        readonly item: { readonly id: string; readonly name: string; readonly isImage: boolean };
      };
      expect(uploadedJson.ok).toBe(true);
      expect(uploadedJson.item.name).toBe("中文报告 2026.txt");
      expect(uploadedJson.item.isImage).toBe(false);

      const itemId = uploadedJson.item.id;
      const rHead = yield* Effect.promise(() =>
        readOnly.handler(
          new Request(`http://127.0.0.1/api/custom/file-transfer/items/${itemId}/download`, {
            method: "HEAD",
          }),
        ),
      );
      expect(rHead.status).toBe(200);
      expect(rHead.headers.get("accept-ranges")).toBe("bytes");
      expect(rHead.headers.get("content-length")).toBe(String(payload.length));
      expect(rHead.headers.get("x-content-type-options")).toBe("nosniff");
      expect(rHead.headers.get("content-disposition")).toContain("filename*=UTF-8''");
      expect(yield* Effect.promise(() => rHead.text())).toBe("");

      const rFull = yield* Effect.promise(() =>
        readOnly.handler(
          new Request(`http://127.0.0.1/api/custom/file-transfer/items/${itemId}/download`),
        ),
      );
      expect(rFull.status).toBe(200);
      expect(rFull.headers.get("accept-ranges")).toBe("bytes");
      expect(rFull.headers.get("content-disposition")).toContain("filename*=UTF-8''");
      expect(yield* Effect.promise(() => rFull.text())).toBe(payload);

      const rRange = yield* Effect.promise(() =>
        readOnly.handler(
          new Request(`http://127.0.0.1/api/custom/file-transfer/items/${itemId}/download`, {
            headers: { range: "bytes=4-9" },
          }),
        ),
      );
      expect(rRange.status).toBe(206);
      expect(rRange.headers.get("content-range")).toBe("bytes 4-9/16");
      expect(rRange.headers.get("content-length")).toBe("6");
      expect(yield* Effect.promise(() => rRange.text())).toBe("456789");

      const rBadRange = yield* Effect.promise(() =>
        readOnly.handler(
          new Request(`http://127.0.0.1/api/custom/file-transfer/items/${itemId}/download`, {
            headers: { range: "bytes=100-200" },
          }),
        ),
      );
      expect(rBadRange.status).toBe(416);
      expect(rBadRange.headers.get("content-range")).toBe("bytes */16");

      // 5) Safe PNG allows inline=1 preview; SVG refuses inline preview and forces attachment + octet-stream.
      const rPng = yield* Effect.promise(() =>
        operator.handler(
          new Request(
            "http://127.0.0.1/api/custom/file-transfer/upload?name=shot.png&mimeType=image%2Fpng",
            {
              method: "POST",
              body: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
            },
          ),
        ),
      );
      expect(rPng.status).toBe(201);
      const pngItem = (
        (yield* Effect.promise(() => rPng.json())) as {
          readonly item: { readonly id: string; readonly isImage: boolean };
        }
      ).item;
      expect(pngItem.isImage).toBe(true);

      const rPngInline = yield* Effect.promise(() =>
        readOnly.handler(
          new Request(
            `http://127.0.0.1/api/custom/file-transfer/items/${pngItem.id}/download?inline=1`,
          ),
        ),
      );
      expect(rPngInline.status).toBe(200);
      expect(rPngInline.headers.get("content-type")).toBe("image/png");
      expect(rPngInline.headers.get("content-disposition")).toMatch(/^inline/u);
      expect(rPngInline.headers.get("x-content-type-options")).toBe("nosniff");

      const rSvg = yield* Effect.promise(() =>
        operator.handler(
          new Request(
            "http://127.0.0.1/api/custom/file-transfer/upload?name=evil.svg&mimeType=image%2Fsvg%2Bxml",
            {
              method: "POST",
              body: "<svg onload=alert(1)></svg>",
            },
          ),
        ),
      );
      expect(rSvg.status).toBe(201);
      const svgItem = (
        (yield* Effect.promise(() => rSvg.json())) as {
          readonly item: { readonly id: string; readonly isImage: boolean };
        }
      ).item;
      expect(svgItem.isImage).toBe(false);

      const rSvgInline = yield* Effect.promise(() =>
        readOnly.handler(
          new Request(
            `http://127.0.0.1/api/custom/file-transfer/items/${svgItem.id}/download?inline=1`,
          ),
        ),
      );
      expect(rSvgInline.status).toBe(200);
      expect(rSvgInline.headers.get("content-type")).toBe("application/octet-stream");
      expect(rSvgInline.headers.get("content-disposition")).toMatch(/^attachment/u);
      expect(rSvgInline.headers.get("x-content-type-options")).toBe("nosniff");

      // 6) Oversized upload -> 413 and zero leftover .part files.
      const rTooLarge = yield* Effect.promise(() =>
        operator.handler(
          new Request("http://127.0.0.1/api/custom/file-transfer/upload?name=huge.bin", {
            method: "POST",
            body: new Uint8Array(80),
          }),
        ),
      );
      expect(rTooLarge.status).toBe(413);
      const filesDir = NodePath.resolve(stateDir, "file-transfer", "files");
      const filesAfterTooLarge = yield* Effect.promise(() => NodeFSP.readdir(filesDir));
      expect(filesAfterTooLarge.filter((name) => name.endsWith(".part"))).toEqual([]);

      // 7) Reveal, wait, SSE, delete (POST + DELETE), and clear.
      const rReveal = yield* Effect.promise(() =>
        operator.handler(
          new Request(`http://127.0.0.1/api/custom/file-transfer/items/${itemId}/reveal`, {
            method: "POST",
          }),
        ),
      );
      expect(rReveal.status).toBe(200);
      const revealJson = (yield* Effect.promise(() => rReveal.json())) as {
        readonly ok: boolean;
        readonly localPath: string;
      };
      expect(revealJson.ok).toBe(true);
      expect(revealed).toEqual([revealJson.localPath]);

      const rWaitImmediate = yield* Effect.promise(() =>
        readOnly.handler(
          new Request(
            "http://127.0.0.1/api/custom/file-transfer/wait?sinceVersion=0&timeoutMs=500",
          ),
        ),
      );
      expect(rWaitImmediate.status).toBe(200);
      const waitJson = (yield* Effect.promise(() => rWaitImmediate.json())) as {
        readonly ok: boolean;
        readonly changed: boolean;
        readonly version: number;
      };
      expect(waitJson.ok).toBe(true);
      expect(waitJson.changed).toBe(true);
      expect(waitJson.version).toBeGreaterThan(0);

      // SSE emits ready first and then change on new text item.
      const rEvents = yield* Effect.promise(() =>
        readOnly.handler(new Request("http://127.0.0.1/api/custom/file-transfer/events")),
      );
      expect(rEvents.status).toBe(200);
      expect(rEvents.headers.get("content-type")).toContain("text/event-stream");
      expect(rEvents.headers.get("cache-control")).toBe("no-cache, no-transform");
      expect(rEvents.headers.get("x-accel-buffering")).toBe("no");

      const reader = rEvents.body?.getReader();
      expect(reader).toBeDefined();
      const decoder = new TextDecoder();
      const readyChunk = yield* Effect.promise(() => reader!.read());
      expect(readyChunk.done).toBe(false);
      expect(decoder.decode(readyChunk.value)).toContain("event: ready");

      const rTextCreate = yield* Effect.promise(() =>
        operator.handler(
          new Request("http://127.0.0.1/api/custom/file-transfer/text", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              text: "来自手机的剪贴板文本",
              title: "剪贴板",
              sourceClient: "ios",
            }),
          }),
        ),
      );
      expect(rTextCreate.status).toBe(201);

      const changeChunk = yield* Effect.promise(() => reader!.read());
      expect(changeChunk.done).toBe(false);
      expect(decoder.decode(changeChunk.value)).toContain("event: change");
      yield* Effect.promise(() => reader!.cancel());

      const rDeletePost = yield* Effect.promise(() =>
        operator.handler(
          new Request(`http://127.0.0.1/api/custom/file-transfer/items/${itemId}/delete`, {
            method: "POST",
          }),
        ),
      );
      expect(rDeletePost.status).toBe(200);

      const rDeleteMethod = yield* Effect.promise(() =>
        operator.handler(
          new Request(`http://127.0.0.1/api/custom/file-transfer/items/${pngItem.id}`, {
            method: "DELETE",
          }),
        ),
      );
      expect(rDeleteMethod.status).toBe(200);

      const rClearAll = yield* Effect.promise(() =>
        operator.handler(
          new Request("http://127.0.0.1/api/custom/file-transfer/clear", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ scope: "all" }),
          }),
        ),
      );
      expect(rClearAll.status).toBe(200);
      const clearJson = (yield* Effect.promise(() => rClearAll.json())) as {
        readonly ok: boolean;
        readonly removedCount: number;
      };
      expect(clearJson.ok).toBe(true);
      expect(clearJson.removedCount).toBe(2);
    }),
  );
});
