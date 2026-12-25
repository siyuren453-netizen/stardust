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
  DEFAULT_SERVER_SETTINGS,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { HttpRouter } from "effect/http";
import * as TestClock from "effect/testing/TestClock";
import { afterEach, describe } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { makeFileTransferRoutes } from "./fileTransferRoute.ts";
import { createFileTransferUploadSessions } from "./fileTransferUploadSessions.ts";
import {
  FILE_TRANSFER_DOWNLOAD_TICKET_MAX_USES,
  FILE_TRANSFER_DOWNLOAD_TICKET_TTL_MS,
  FILE_TRANSFER_INLINE_TEXT_MAX_BYTES,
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
  layer as fileTransferLayer,
  makeFileTransferServiceForDir,
  resolveFileMimeAndPreviewability,
  sanitizeFileTransferFileName,
} from "./fileTransferService.ts";

const decodeInit = Schema.decodeUnknownEffect(
  Schema.Struct({
    ok: Schema.Boolean,
    uploadId: Schema.String,
    uploadedBytes: Schema.Int,
    chunkSize: Schema.Int,
  }),
);
const FIXED_START_MS = 1_760_000_000_000;
const SAMPLE_UUID = "11111111-2222-4333-8444-555555555555";

it.effect("resumes HTTP uploads after restart and publishes one complete file", () =>
  Effect.gen(function* () {
    const dir = yield* Effect.promise(makeTempStateDir);
    const connect = Effect.fn("FileTransferTest.connect")(function* () {
      const service = yield* makeFileTransferServiceForDir(dir, {
        maxFileBytes: 8,
        enableBackgroundCleanup: false,
      });
      const app = yield* Effect.acquireRelease(
        Effect.sync(() => buildTestHandler(service, "operate")),
        (app) => Effect.promise(app.dispose),
      );
      const send = (method: string, path: string, body?: string, offset?: number) =>
        Effect.promise(() =>
          app.handler(
            new Request("http://localhost/api/custom/file-transfer/upload" + path, {
              method,
              ...(body === undefined ? {} : { body }),
              ...(offset === undefined ? {} : { headers: { "x-upload-offset": String(offset) } }),
            }),
          ),
        );
      return { service, send };
    });
    const first = yield* connect();
    expect(
      (yield* first.send("POST", "/init", JSON.stringify({ name: "note", sizeBytes: 9 }))).status,
    ).toBe(413);
    const opened = yield* first.send(
      "POST",
      "/init",
      JSON.stringify({ name: "note.txt", sizeBytes: 5, chunkSize: 3, sourceLabel: "平板" }),
    );
    expect(opened.status).toBe(200);
    const init = yield* Effect.promise(() => opened.json()).pipe(Effect.flatMap(decodeInit));
    expect(init).toMatchObject({ ok: true, uploadedBytes: 0, chunkSize: 3 });
    const path = "/" + init.uploadId;
    expect((yield* first.send("PUT", path + "/chunk?offset=1", "x")).status).toBe(400);
    expect((yield* first.send("PUT", path + "/chunk?offset=0", "four")).status).toBe(413);
    expect((yield* first.send("PUT", path + "/chunk", "abc", 0)).status).toBe(200);
    expect((yield* first.send("POST", path + "/complete")).status).toBe(400);
    const next = yield* connect();
    const status = yield* next.send("GET", path);
    expect(yield* Effect.promise(() => status.json())).toMatchObject({
      uploadedBytes: 3,
      complete: false,
    });
    expect((yield* next.send("PUT", path + "/chunk?offset=0", "abc")).status).toBe(200);
    expect((yield* next.send("PUT", path + "/chunk?offset=0", "xyz")).status).toBe(400);
    expect((yield* next.send("PUT", path + "/chunk?offset=3", "def")).status).toBe(400);
    const last = yield* next.send("PUT", path + "/chunk?offset=3", "de");
    expect(yield* Effect.promise(() => last.json())).toMatchObject({
      uploadedBytes: 5,
      complete: true,
    });
    const changes: string[] = [];
    yield* Effect.acquireRelease(
      Effect.sync(() => next.service.subscribe((e) => changes.push(e.reason))),
      (off) => Effect.sync(off),
    );
    const complete = yield* next.send("POST", path + "/complete");
    expect(yield* Effect.promise(() => complete.json())).toMatchObject({
      ok: true,
      item: { name: "note.txt", sizeBytes: 5, sourceLabel: "平板" },
    });
    expect((yield* next.send("POST", path + "/complete")).status).toBe(200);
    expect(changes).toEqual(["upload"]);
    const file = yield* next.service.resolveDownloadFile(init.uploadId);
    expect(yield* Effect.promise(() => NodeFSP.readFile(file.filePath, "utf8"))).toBe("abcde");
    expect((yield* next.service.listItems).items).toHaveLength(1);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("cancels unfinished uploads and reclaims expired staging directories on restart", () =>
  Effect.gen(function* () {
    const dir = yield* Effect.promise(makeTempStateDir);
    const open = makeFileTransferServiceForDir(dir, { enableBackgroundCleanup: false });
    const service = yield* open;
    const first = yield* service.initUpload({ name: "first", sizeBytes: 1 });
    yield* service.cancelUpload(first.uploadId);
    expect((yield* Effect.flip(service.readUpload(first.uploadId)))._tag).toBe(
      "FileTransferNotFoundError",
    );
    const second = yield* service.initUpload({ name: "second", sizeBytes: 1 });
    yield* TestClock.adjust("6 hours");
    expect((yield* Effect.flip(service.readUpload(second.uploadId)))._tag).toBe(
      "FileTransferNotFoundError",
    );
    yield* open;
    expect(
      yield* Effect.promise(() => NodeFSP.readdir(NodePath.join(dir, "file-transfer", "uploads"))),
    ).toEqual([]);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "isolates corrupt and unreadable upload manifests during sweep without aborting cleanup of remaining expired uploads",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(FIXED_START_MS);
      const dir = yield* Effect.promise(makeTempStateDir);
      const baseDir = NodePath.join(dir, "file-transfer");
      const uploadsDir = NodePath.join(baseDir, "uploads");
      const filesDir = NodePath.join(baseDir, "files");

      const service = yield* makeFileTransferServiceForDir(dir, {
        enableBackgroundCleanup: false,
      });
      const existingFile = yield* service.uploadFileStream({
        name: "keep-me.txt",
        stream: Stream.make(new TextEncoder().encode("safe")),
      });

      const corruptId = "00000000-0000-4000-8000-000000000001";
      const unreadableId = "00000000-0000-4000-8000-000000000002";
      const expiredId = "00000000-0000-4000-8000-000000000003";
      const activeId = "00000000-0000-4000-8000-000000000004";

      const expiredIso = DateTime.formatIso(DateTime.makeUnsafe(FIXED_START_MS - 60_000));
      const futureIso = DateTime.formatIso(DateTime.makeUnsafe(FIXED_START_MS + 3_600_000));

      yield* Effect.promise(async () => {
        // 1. Corrupt manifest JSON sorted first lexicographically.
        await NodeFSP.mkdir(NodePath.join(uploadsDir, corruptId), { recursive: true });
        await NodeFSP.writeFile(NodePath.join(uploadsDir, corruptId, "manifest.json"), "{broken");
        await NodeFSP.writeFile(NodePath.join(uploadsDir, corruptId, "data.part"), "partial");

        // 2. Non-ENOENT unreadable manifest (directory where manifest.json is expected).
        await NodeFSP.mkdir(NodePath.join(uploadsDir, unreadableId, "manifest.json"), {
          recursive: true,
        });

        // 3. Valid expired upload sorted after corrupt & unreadable entries.
        await NodeFSP.mkdir(NodePath.join(uploadsDir, expiredId), { recursive: true });
        await NodeFSP.writeFile(
          NodePath.join(uploadsDir, expiredId, "manifest.json"),
          JSON.stringify({
            name: "old.bin",
            sizeBytes: 4,
            chunkSize: 4,
            expiresAt: expiredIso,
          }),
        );
        await NodeFSP.writeFile(NodePath.join(uploadsDir, expiredId, "data.part"), "1234");
        await NodeFSP.writeFile(NodePath.join(filesDir, `${expiredId}.bin`), "orphan");

        // 4. Valid unexpired active upload.
        await NodeFSP.mkdir(NodePath.join(uploadsDir, activeId), { recursive: true });
        await NodeFSP.writeFile(
          NodePath.join(uploadsDir, activeId, "manifest.json"),
          JSON.stringify({
            name: "fresh.bin",
            sizeBytes: 4,
            chunkSize: 4,
            expiresAt: futureIso,
          }),
        );
        await NodeFSP.writeFile(NodePath.join(uploadsDir, activeId, "data.part"), "ab");
      });

      // Sweep must succeed without throwing, clean corrupt & expired uploads, skip unreadable, and preserve active upload & existing files.
      yield* service.clearItems("expired");

      const remainingUploadDirs = (yield* Effect.promise(() =>
        NodeFSP.readdir(uploadsDir),
      )).toSorted();
      expect(remainingUploadDirs).toEqual([unreadableId, activeId].toSorted());

      const expiredTargetExists = yield* Effect.promise(() =>
        NodeFSP.stat(NodePath.join(filesDir, `${expiredId}.bin`))
          .then(() => true)
          .catch(() => false),
      );
      expect(expiredTargetExists).toBe(false);

      const activeProgress = yield* service.readUpload(activeId);
      expect(activeProgress).toMatchObject({
        uploadId: activeId,
        uploadedBytes: 2,
        complete: false,
      });

      const existingDownload = yield* service.resolveDownloadFile(existingFile.item.id);
      expect(yield* Effect.promise(() => NodeFSP.readFile(existingDownload.filePath, "utf8"))).toBe(
        "safe",
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "scopes chunk upload locks per uploadId so concurrent uploads do not contend on global stateLock or deadlock with cleanup",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(FIXED_START_MS);
      const dir = yield* Effect.promise(makeTempStateDir);
      const baseDir = NodePath.join(dir, "file-transfer");
      const filesDirResolved = NodePath.resolve(baseDir, "files");
      const stateLock = yield* Semaphore.make(1);
      const sessions = createFileTransferUploadSessions({
        baseDir,
        filesDirResolved,
        requireIndex: Effect.void,
        maxFileBytes: 1024,
        renameImpl: NodeFSP.rename,
        renameRetryDelaysMs: [],
        stateLock,
        getItems: () => [],
        getVersion: () => 0,
        registerFile: () => Effect.die("unused"),
      });

      // Hold global stateLock completely; initUpload, writeChunk, and readUpload must finish immediately without waiting.
      yield* stateLock.withPermit(
        Effect.gen(function* () {
          const [u1, u2] = yield* Effect.all(
            [
              sessions.initUpload({ name: "alpha.txt", sizeBytes: 6, chunkSize: 3 }),
              sessions.initUpload({ name: "beta.txt", sizeBytes: 6, chunkSize: 3 }),
            ],
            { concurrency: "unbounded" },
          );
          const encoder = new TextEncoder();
          const [p1, p2] = yield* Effect.all(
            [
              sessions.writeChunk(u1.uploadId, 0, encoder.encode("abc")),
              sessions.writeChunk(u2.uploadId, 0, encoder.encode("123")),
            ],
            { concurrency: "unbounded" },
          );
          expect(p1.uploadedBytes).toBe(3);
          expect(p2.uploadedBytes).toBe(3);

          const [r1, r2] = yield* Effect.all(
            [sessions.readUpload(u1.uploadId), sessions.readUpload(u2.uploadId)],
            { concurrency: "unbounded" },
          );
          expect(r1.uploadedBytes).toBe(3);
          expect(r2.uploadedBytes).toBe(3);
        }),
      );

      // End-to-end service concurrency: interleaved multi-upload chunks, listItems, createTextItem, completeUpload, and expired sweep never deadlock.
      const serviceDir = yield* Effect.promise(makeTempStateDir);
      const service = yield* makeFileTransferServiceForDir(serviceDir, {
        enableBackgroundCleanup: false,
      });
      const [upA, upB] = yield* Effect.all(
        [
          service.initUpload({ name: "a.txt", sizeBytes: 6, chunkSize: 3 }),
          service.initUpload({ name: "b.txt", sizeBytes: 6, chunkSize: 3 }),
        ],
        { concurrency: "unbounded" },
      );
      const enc = new TextEncoder();
      yield* Effect.all(
        [
          service
            .writeChunk(upA.uploadId, 0, enc.encode("aaa"))
            .pipe(
              Effect.andThen(service.writeChunk(upA.uploadId, 3, enc.encode("AAA"))),
              Effect.andThen(service.completeUpload(upA.uploadId)),
            ),
          service
            .writeChunk(upB.uploadId, 0, enc.encode("bbb"))
            .pipe(
              Effect.andThen(service.writeChunk(upB.uploadId, 3, enc.encode("BBB"))),
              Effect.andThen(service.completeUpload(upB.uploadId)),
            ),
          service.listItems,
          service.createTextItem({ text: "concurrent note" }),
          service.clearItems("expired"),
        ],
        { concurrency: "unbounded" },
      );

      const fileA = yield* service.resolveDownloadFile(upA.uploadId);
      const fileB = yield* service.resolveDownloadFile(upB.uploadId);
      expect(yield* Effect.promise(() => NodeFSP.readFile(fileA.filePath, "utf8"))).toBe("aaaAAA");
      expect(yield* Effect.promise(() => NodeFSP.readFile(fileB.filePath, "utf8"))).toBe("bbbBBB");
    }).pipe(Effect.provide(NodeServices.layer)),
);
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
  it.effect("keeps an unreadable or corrupt index and its files intact", () =>
    Effect.gen(function* () {
      for (const contents of [null, "{", '{"version":4,"items":[null]}']) {
        const stateDir = yield* Effect.promise(makeTempStateDir);
        const base = NodePath.join(stateDir, "file-transfer");
        const index = NodePath.join(base, "index.json");
        const part = NodePath.join(base, "files", "unfinished.part");
        yield* Effect.promise(async () => {
          await NodeFSP.mkdir(NodePath.dirname(part), { recursive: true });
          await NodeFSP.writeFile(part, "keep");
          if (contents === null) await NodeFSP.mkdir(index);
          else await NodeFSP.writeFile(index, contents);
        });
        const service = yield* makeFileTransferServiceForDir(stateDir, {
          enableBackgroundCleanup: false,
        });
        const api = yield* Effect.acquireRelease(
          Effect.sync(() => buildTestHandler(service, "read")),
          (api) => Effect.promise(() => api.dispose()),
        );
        const response = yield* Effect.promise(() =>
          api.handler(new Request("http://127.0.0.1/api/custom/file-transfer/items")),
        );
        expect(response.status).toBe(503);
        expect(yield* Effect.promise(() => response.json())).toMatchObject({
          ok: false,
          errorCode: "storage_error",
          message: expect.stringContaining("原文件已保留"),
        });
        expect(yield* Effect.flip(service.createTextItem({ text: "new" }))).toBeInstanceOf(
          FileTransferStorageError,
        );
        expect(yield* Effect.flip(service.clearItems("all"))).toBeInstanceOf(
          FileTransferStorageError,
        );
        expect(yield* Effect.promise(() => NodeFSP.readFile(part, "utf8"))).toBe("keep");
        if (contents === null) {
          expect((yield* Effect.promise(() => NodeFSP.stat(index))).isDirectory()).toBe(true);
        } else {
          expect(yield* Effect.promise(() => NodeFSP.readFile(index, "utf8"))).toBe(contents);
        }
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps failed deletes visible across a restart and allows retry", () =>
    Effect.gen(function* () {
      const stateDir = yield* Effect.promise(makeTempStateDir);
      const options = { enableBackgroundCleanup: false, retentionMs: 1_000 };
      const service = yield* makeFileTransferServiceForDir(stateDir, options);
      const { item } = yield* service.uploadFileStream({
        name: "file.bin",
        stream: Stream.make(new Uint8Array([1])),
      });
      const { filePath } = yield* service.resolveDownloadFile(item.id);
      yield* Effect.promise(async () => {
        await NodeFSP.unlink(filePath);
        await NodeFSP.mkdir(filePath);
      });
      const api = yield* Effect.acquireRelease(
        Effect.sync(() => buildTestHandler(service, "operate")),
        (api) => Effect.promise(() => api.dispose()),
      );
      const response = yield* Effect.promise(() =>
        api.handler(
          new Request(`http://127.0.0.1/api/custom/file-transfer/items/${item.id}/delete`, {
            method: "POST",
          }),
        ),
      );
      expect(response.status).toBe(500);
      expect(yield* Effect.promise(() => response.json())).toMatchObject({
        ok: false,
        errorCode: "storage_error",
        message: expect.stringContaining("再重试"),
      });
      const restarted = yield* makeFileTransferServiceForDir(stateDir, options);
      expect((yield* restarted.listItems).items.map((entry) => entry.id)).toEqual([item.id]);
      yield* restarted.createTextItem({ text: "clear this one" });
      expect(yield* Effect.flip(restarted.clearItems("all"))).toBeInstanceOf(
        FileTransferStorageError,
      );
      yield* TestClock.adjust(Duration.seconds(2));
      expect(yield* Effect.flip(restarted.clearItems("expired"))).toBeInstanceOf(
        FileTransferStorageError,
      );
      expect((yield* restarted.listItems).items.map((entry) => entry.id)).toEqual([item.id]);
      yield* Effect.promise(() => NodeFSP.rmdir(filePath));
      expect((yield* restarted.deleteItem(item.id)).deleted).toBe(true);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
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

        const waitingForBody = yield* Deferred.make<void>();
        const disconnected = yield* Effect.forkChild(
          service.uploadFileStream({
            name: "disconnected.bin",
            stream: Stream.concat(
              Stream.make(new Uint8Array([1, 2, 3])),
              Stream.fromEffect(
                Deferred.succeed(waitingForBody, undefined).pipe(Effect.andThen(Effect.never)),
              ),
            ),
          }),
        );
        yield* Deferred.await(waitingForBody);
        yield* Fiber.interrupt(disconnected);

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

  it.effect(
    "keeps a streamed upload indexed if the request disconnects during the final rename",
    () =>
      Effect.gen(function* () {
        const stateDir = yield* Effect.promise(makeTempStateDir);
        const renameStarted = yield* Deferred.make<void>();
        const finishRename = Promise.withResolvers<void>();
        const options = { enableBackgroundCleanup: false };
        const service = yield* makeFileTransferServiceForDir(stateDir, {
          ...options,
          renameImpl: async (partPath, targetPath) => {
            await NodeFSP.rename(partPath, targetPath);
            Deferred.doneUnsafe(renameStarted, Effect.void);
            await finishRename.promise;
          },
        });
        const chunk = Buffer.alloc(256 * 1024, 0x5a);
        const chunks = Array.from({ length: 20 }, () => chunk);
        const upload = yield* Effect.forkChild(
          service.uploadFileStream({ name: "upload.bin", stream: Stream.fromIterable(chunks) }),
        );
        yield* Deferred.await(renameStarted);
        upload.interruptUnsafe();
        finishRename.resolve();
        yield* Fiber.await(upload);

        const restarted = yield* makeFileTransferServiceForDir(stateDir, options);
        const { items } = yield* restarted.listItems;
        expect(items).toMatchObject([{ name: "upload.bin", sizeBytes: 5 * 1024 * 1024 }]);
        const file = yield* restarted.resolveDownloadFile(items[0]!.id);
        expect(
          yield* Effect.promise(() => NodeFSP.readdir(NodePath.dirname(file.filePath))),
        ).toEqual([NodePath.basename(file.filePath)]);
        const bytes = yield* Effect.promise(() => NodeFSP.readFile(file.filePath));
        expect(bytes.equals(Buffer.concat(chunks))).toBe(true);
      }).pipe(Effect.provide(NodeServices.layer)),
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

  it.live("finishes a large resumable upload when a temporary file lock delays promotion", () =>
    Effect.gen(function* () {
      const stateDir = yield* Effect.promise(makeTempStateDir);
      let renameAttempts = 0;
      const service = yield* makeFileTransferServiceForDir(stateDir, {
        enableBackgroundCleanup: false,
        renameRetryDelaysMs: [1],
        renameImpl: async (oldPath, newPath) => {
          renameAttempts += 1;
          if (renameAttempts === 1) {
            throw Object.assign(new Error("temporary file lock"), { code: "EBUSY" });
          }
          await NodeFSP.rename(oldPath, newPath);
        },
      });
      const chunkSize = 4 * 1024 * 1024;
      const chunks = [
        Buffer.alloc(chunkSize, 1),
        Buffer.alloc(chunkSize, 2),
        Buffer.alloc(chunkSize, 3),
      ];
      const sizeBytes = chunkSize * chunks.length;
      const { uploadId } = yield* service.initUpload({ name: "large.bin", sizeBytes, chunkSize });
      for (const [index, chunk] of chunks.entries()) {
        yield* service.writeChunk(uploadId, index * chunkSize, chunk);
      }

      const saved = yield* service.completeUpload(uploadId);
      expect(renameAttempts).toBe(2);
      expect(yield* service.completeUpload(uploadId)).toEqual(saved);
      const file = yield* service.resolveDownloadFile(uploadId);
      const bytes = yield* Effect.promise(() => NodeFSP.readFile(file.filePath));
      expect(bytes.equals(Buffer.concat(chunks))).toBe(true);
    }).pipe(Effect.provide(NodeServices.layer)),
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

  it.effect(
    "splits >4KB text into standalone .txt files, serves /items/:id/text on demand, keeps short text inline, and cleans up .txt on delete/clear/expire",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(FIXED_START_MS);
        expect(FILE_TRANSFER_INLINE_TEXT_MAX_BYTES).toBe(4 * 1024);

        const stateDir = yield* Effect.promise(() => makeTempStateDir());
        const service = yield* makeFileTransferServiceForDir(stateDir, {
          enableBackgroundCleanup: false,
        });
        const unauth = buildTestHandler(service, "none");
        const readOnly = buildTestHandler(service, "read");
        const operator = buildTestHandler(service, "operate");
        yield* Effect.addFinalizer(() =>
          Effect.promise(async () => {
            await unauth.dispose();
            await readOnly.dispose();
            await operator.dispose();
          }),
        );

        const shortText = "短文本直接内联兼容移动端与旧客户端";
        const longText = `长文本首行标题\n${"一二三四五六七八九十".repeat(250)}\n结尾校验标记`;
        expect(Buffer.byteLength(shortText, "utf8")).toBeLessThanOrEqual(
          FILE_TRANSFER_INLINE_TEXT_MAX_BYTES,
        );
        expect(Buffer.byteLength(longText, "utf8")).toBeGreaterThan(
          FILE_TRANSFER_INLINE_TEXT_MAX_BYTES,
        );

        const rShort = yield* Effect.promise(() =>
          operator.handler(
            new Request("http://127.0.0.1/api/custom/file-transfer/text", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ text: shortText, sourceClient: "web" }),
            }),
          ),
        );
        expect(rShort.status).toBe(201);
        const shortJson = (yield* Effect.promise(() => rShort.json())) as {
          readonly item: {
            readonly id: string;
            readonly textContent?: string;
            readonly textPreview?: string;
            readonly textSizeBytes?: number;
            readonly hasFullText?: boolean;
          };
        };
        expect(shortJson.item.textContent).toBe(shortText);
        expect(shortJson.item.textSizeBytes).toBe(Buffer.byteLength(shortText, "utf8"));
        expect(shortJson.item.hasFullText).toBe(true);

        const rLong = yield* Effect.promise(() =>
          operator.handler(
            new Request("http://127.0.0.1/api/custom/file-transfer/text", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ text: longText, title: "会议纪要", sourceClient: "ios" }),
            }),
          ),
        );
        expect(rLong.status).toBe(201);
        const longJson = (yield* Effect.promise(() => rLong.json())) as {
          readonly item: {
            readonly id: string;
            readonly textContent?: string;
            readonly textPreview?: string;
            readonly textSizeBytes?: number;
            readonly hasFullText?: boolean;
          };
        };
        expect(longJson.item.textContent).toBeUndefined();
        expect(longJson.item.textPreview?.startsWith("长文本首行标题")).toBe(true);
        expect(longJson.item.textSizeBytes).toBe(Buffer.byteLength(longText, "utf8"));
        expect(longJson.item.hasFullText).toBe(true);

        // index.json must NOT embed the >4KB full text body; .txt file exists in files/.
        const filesDir = NodePath.resolve(stateDir, "file-transfer", "files");
        const indexRaw = yield* Effect.promise(() =>
          NodeFSP.readFile(NodePath.resolve(stateDir, "file-transfer", "index.json"), "utf8"),
        );
        expect(indexRaw).not.toContain("结尾校验标记");
        expect(indexRaw).toContain(`${longJson.item.id}.txt`);
        const txtOnDisk = yield* Effect.promise(() =>
          NodeFSP.readFile(NodePath.join(filesDir, `${longJson.item.id}.txt`), "utf8"),
        );
        expect(txtOnDisk).toBe(longText);

        // GET /items omits textContent for long text while preserving textContent for short text.
        const rList = yield* Effect.promise(() =>
          readOnly.handler(new Request("http://127.0.0.1/api/custom/file-transfer/items")),
        );
        expect(rList.status).toBe(200);
        const listBody = (yield* Effect.promise(() => rList.json())) as {
          readonly items: ReadonlyArray<{
            readonly id: string;
            readonly textContent?: string;
            readonly textPreview?: string;
            readonly textSizeBytes?: number;
            readonly hasFullText?: boolean;
          }>;
        };
        const listedLong = listBody.items.find((entry) => entry.id === longJson.item.id);
        const listedShort = listBody.items.find((entry) => entry.id === shortJson.item.id);
        expect(listedLong?.textContent).toBeUndefined();
        expect(listedLong?.hasFullText).toBe(true);
        expect(listedLong?.textSizeBytes).toBe(Buffer.byteLength(longText, "utf8"));
        expect(listedShort?.textContent).toBe(shortText);

        // GET /items/:id/text requires auth, returns full text for both long & short text, rejects file items with 400.
        const rUnauthText = yield* Effect.promise(() =>
          unauth.handler(
            new Request(`http://127.0.0.1/api/custom/file-transfer/items/${longJson.item.id}/text`),
          ),
        );
        expect(rUnauthText.status).toBe(401);

        const rFullLong = yield* Effect.promise(() =>
          readOnly.handler(
            new Request(`http://127.0.0.1/api/custom/file-transfer/items/${longJson.item.id}/text`),
          ),
        );
        expect(rFullLong.status).toBe(200);
        expect(rFullLong.headers.get("cache-control")).toBe("no-store");
        const fullLongJson = (yield* Effect.promise(() => rFullLong.json())) as {
          readonly ok: boolean;
          readonly textContent: string;
          readonly textSizeBytes: number;
        };
        expect(fullLongJson.ok).toBe(true);
        expect(fullLongJson.textContent).toBe(longText);
        expect(fullLongJson.textSizeBytes).toBe(Buffer.byteLength(longText, "utf8"));

        const rFullShort = yield* Effect.promise(() =>
          readOnly.handler(
            new Request(
              `http://127.0.0.1/api/custom/file-transfer/items/${shortJson.item.id}/text`,
            ),
          ),
        );
        expect(rFullShort.status).toBe(200);
        expect(
          ((yield* Effect.promise(() => rFullShort.json())) as { readonly textContent: string })
            .textContent,
        ).toBe(shortText);

        const rFileUpload = yield* Effect.promise(() =>
          operator.handler(
            new Request("http://127.0.0.1/api/custom/file-transfer/upload?name=binary.bin", {
              method: "POST",
              body: new Uint8Array([1, 2, 3]),
            }),
          ),
        );
        expect(rFileUpload.status).toBe(201);
        const fileCreated = (yield* Effect.promise(() => rFileUpload.json())) as {
          readonly item: { readonly id: string };
        };
        const rTextOnFile = yield* Effect.promise(() =>
          readOnly.handler(
            new Request(
              `http://127.0.0.1/api/custom/file-transfer/items/${fileCreated.item.id}/text`,
            ),
          ),
        );
        expect(rTextOnFile.status).toBe(400);

        // Reloading from disk preserves split text item and still serves full text on demand.
        const reloaded = yield* makeFileTransferServiceForDir(stateDir, {
          enableBackgroundCleanup: false,
        });
        const reloadedFull = yield* reloaded.getTextContent(longJson.item.id);
        expect(reloadedFull.textContent).toBe(longText);

        // Deleting long text removes its .txt file from disk.
        yield* service.deleteItem(longJson.item.id);
        const existsAfterDelete = yield* Effect.promise(() =>
          NodeFSP.stat(NodePath.join(filesDir, `${longJson.item.id}.txt`))
            .then(() => true)
            .catch(() => false),
        );
        expect(existsAfterDelete).toBe(false);

        // Clearing all also removes backing .txt files for remaining long text entries.
        const secondLong = yield* service.createTextItem({ text: longText });
        yield* service.clearItems("all");
        const remainingFiles = yield* Effect.promise(() => NodeFSP.readdir(filesDir));
        expect(remainingFiles).toEqual([]);
        const missingSecond = yield* service.getTextContent(secondLong.item.id).pipe(Effect.flip);
        expect(missingSecond).toBeInstanceOf(FileTransferNotFoundError);
      }),
  );

  it.effect(
    "expires download tickets after 90s TTL, revokes dropbox tickets on delete, migrates legacy >4KB inline text, and removes split .txt files on 7-day expiry",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(FIXED_START_MS);
        const stateDir = yield* Effect.promise(() => makeTempStateDir());
        const service = yield* makeFileTransferServiceForDir(stateDir, {
          enableBackgroundCleanup: false,
          downloadTicketTtlMs: 90_000,
          downloadTicketMaxUses: 2,
        });

        const longText = `过期清理测试\n${"甲乙丙丁戊己庚辛".repeat(260)}`;
        const createdLong = yield* service.createTextItem({ text: longText });
        const filesDir = NodePath.resolve(stateDir, "file-transfer", "files");
        const txtFilePath = NodePath.join(filesDir, `${createdLong.item.id}.txt`);
        expect(
          yield* Effect.promise(() =>
            NodeFSP.stat(txtFilePath)
              .then(() => true)
              .catch(() => false),
          ),
        ).toBe(true);

        const uploaded = yield* service.uploadFileStream({
          name: "revoke-me.bin",
          stream: Stream.make(new Uint8Array([1, 2, 3, 4])),
        });
        const dropboxTicket = yield* service.issueDownloadTicket({
          kind: "dropbox",
          itemId: uploaded.item.id,
        });
        const hostTicket = yield* service.issueDownloadTicket({
          kind: "host-fs",
          path: txtFilePath,
        });

        // Deleting the dropbox item immediately revokes its ticket.
        yield* service.deleteItem(uploaded.item.id);
        expect(
          yield* service.consumeDownloadTicket({
            token: dropboxTicket.ticket,
            kind: "dropbox",
            target: uploaded.item.id,
            consume: true,
          }),
        ).toBe(false);

        // Host ticket is valid before 90s and automatically rejected after 90s.
        yield* TestClock.adjust(Duration.seconds(89));
        expect(
          yield* service.consumeDownloadTicket({
            token: hostTicket.ticket,
            kind: "host-fs",
            target: txtFilePath,
            consume: false,
          }),
        ).toBe(true);

        yield* TestClock.adjust(Duration.seconds(2));
        expect(
          yield* service.consumeDownloadTicket({
            token: hostTicket.ticket,
            kind: "host-fs",
            target: txtFilePath,
            consume: true,
          }),
        ).toBe(false);

        // Advancing past 7-day retention cleans up expired split .txt files.
        yield* TestClock.adjust(Duration.millis(FILE_TRANSFER_RETENTION_MS));
        const listAfterExpiry = yield* service.listItems;
        expect(listAfterExpiry.items).toEqual([]);
        expect(
          yield* Effect.promise(() =>
            NodeFSP.stat(txtFilePath)
              .then(() => true)
              .catch(() => false),
          ),
        ).toBe(false);

        // Legacy index.json with inline >4KB text auto-migrates to standalone .txt on load.
        const legacyDir = yield* Effect.promise(() => makeTempStateDir());
        const legacyTransferDir = NodePath.join(legacyDir, "file-transfer");
        yield* Effect.promise(() => NodeFSP.mkdir(legacyTransferDir, { recursive: true }));
        yield* Effect.promise(() =>
          NodeFSP.writeFile(
            NodePath.join(legacyTransferDir, "index.json"),
            JSON.stringify({
              version: 3,
              items: [
                {
                  id: SAMPLE_UUID,
                  kind: "text",
                  name: "旧版长文本",
                  mimeType: "text/plain; charset=utf-8",
                  sizeBytes: Buffer.byteLength(longText, "utf8"),
                  textContent: longText,
                  textPreview: "旧版预览",
                  isImage: false,
                  sourceClient: "web",
                  sourceLabel: "网页端",
                  createdAt: DateTime.formatIso(DateTime.makeUnsafe(FIXED_START_MS)),
                  expiresAt: DateTime.formatIso(
                    DateTime.makeUnsafe(FIXED_START_MS + FILE_TRANSFER_RETENTION_MS * 2),
                  ),
                },
              ],
            }),
            "utf8",
          ),
        );
        const migratedService = yield* makeFileTransferServiceForDir(legacyDir, {
          enableBackgroundCleanup: false,
        });
        const migratedList = yield* migratedService.listItems;
        expect(migratedList.items).toHaveLength(1);
        expect(migratedList.items[0]?.textContent).toBeUndefined();
        expect(migratedList.items[0]?.hasFullText).toBe(true);
        const migratedFull = yield* migratedService.getTextContent(SAMPLE_UUID);
        expect(migratedFull.textContent).toBe(longText);
      }),
  );

  it.effect(
    "mints short-lived bounded download tickets and streams dropbox + host-fs downloads as attachment without cookies/headers",
    () =>
      Effect.gen(function* () {
        expect(FILE_TRANSFER_DOWNLOAD_TICKET_TTL_MS).toBe(90_000);
        expect(FILE_TRANSFER_DOWNLOAD_TICKET_MAX_USES).toBe(3);

        const stateDir = yield* Effect.promise(() => makeTempStateDir());
        const hostDir = yield* Effect.promise(() => makeTempStateDir());
        const hostFilePath = NodePath.join(hostDir, "大安装包 2026.bin");
        const hostFilePayload = "HOST-FS-STREAM-PAYLOAD-0123456789";
        yield* Effect.promise(() => NodeFSP.writeFile(hostFilePath, hostFilePayload, "utf8"));
        const otherHostFile = NodePath.join(hostDir, "other.bin");
        yield* Effect.promise(() => NodeFSP.writeFile(otherHostFile, "SECRET", "utf8"));

        const service = yield* makeFileTransferServiceForDir(stateDir, {
          enableBackgroundCleanup: false,
          downloadTicketMaxUses: 2,
          downloadTicketTtlMs: 90_000,
        });
        const unauth = buildTestHandler(service, "none");
        const readOnly = buildTestHandler(service, "read");
        const operator = buildTestHandler(service, "operate");
        yield* Effect.addFinalizer(() =>
          Effect.promise(async () => {
            await unauth.dispose();
            await readOnly.dispose();
            await operator.dispose();
          }),
        );

        const rUpload1 = yield* Effect.promise(() =>
          operator.handler(
            new Request(
              "http://127.0.0.1/api/custom/file-transfer/upload?name=photo.png&mimeType=image%2Fpng",
              {
                method: "POST",
                body: new TextEncoder().encode("PNG-STREAM-BYTES-1234"),
              },
            ),
          ),
        );
        expect(rUpload1.status).toBe(201);
        const uploaded = (yield* Effect.promise(() => rUpload1.json())) as {
          readonly item: { readonly id: string };
        };

        const rUpload2 = yield* Effect.promise(() =>
          operator.handler(
            new Request("http://127.0.0.1/api/custom/file-transfer/upload?name=other.bin", {
              method: "POST",
              body: new TextEncoder().encode("OTHER"),
            }),
          ),
        );
        expect(rUpload2.status).toBe(201);
        const secondFile = (yield* Effect.promise(() => rUpload2.json())) as {
          readonly item: { readonly id: string };
        };

        // 1) Issuing ticket requires authentication.
        const rUnauthMint = yield* Effect.promise(() =>
          unauth.handler(
            new Request("http://127.0.0.1/api/custom/file-transfer/download-ticket", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ kind: "dropbox", itemId: uploaded.item.id }),
            }),
          ),
        );
        expect(rUnauthMint.status).toBe(401);

        // 2) Read-only session can mint dropbox ticket.
        const rMintDropbox = yield* Effect.promise(() =>
          readOnly.handler(
            new Request("http://127.0.0.1/api/custom/file-transfer/download-ticket", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ kind: "dropbox", itemId: uploaded.item.id }),
            }),
          ),
        );
        expect(rMintDropbox.status).toBe(200);
        const dropboxTicket = (yield* Effect.promise(() => rMintDropbox.json())) as {
          readonly ok: boolean;
          readonly ticket: string;
          readonly expiresInMs: number;
          readonly downloadUrl: string;
        };
        expect(dropboxTicket.ok).toBe(true);
        expect(dropboxTicket.ticket.length).toBeGreaterThanOrEqual(32);
        expect(dropboxTicket.expiresInMs).toBe(90_000);

        // Unauthenticated client can HEAD & GET with valid ticket, always as attachment even with inline=1.
        const rDropboxHead = yield* Effect.promise(() =>
          unauth.handler(
            new Request(`http://127.0.0.1${dropboxTicket.downloadUrl}`, { method: "HEAD" }),
          ),
        );
        expect(rDropboxHead.status).toBe(200);
        expect(rDropboxHead.headers.get("content-disposition")).toMatch(/^attachment;/u);

        const rDropboxDownload1 = yield* Effect.promise(() =>
          unauth.handler(new Request(`http://127.0.0.1${dropboxTicket.downloadUrl}&inline=1`)),
        );
        expect(rDropboxDownload1.status).toBe(200);
        expect(rDropboxDownload1.headers.get("content-disposition")).toMatch(/^attachment;/u);
        expect(yield* Effect.promise(() => rDropboxDownload1.text())).toBe("PNG-STREAM-BYTES-1234");

        // Wrong itemId or wrong kind (dropbox ticket on host-fs) must be rejected with 401.
        const rWrongItem = yield* Effect.promise(() =>
          unauth.handler(
            new Request(
              `http://127.0.0.1/api/custom/file-transfer/items/${secondFile.item.id}/download?ticket=${encodeURIComponent(dropboxTicket.ticket)}`,
            ),
          ),
        );
        expect(rWrongItem.status).toBe(401);

        const rCrossKind = yield* Effect.promise(() =>
          unauth.handler(
            new Request(
              `http://127.0.0.1/api/custom/file-transfer/host-fs/download?path=${encodeURIComponent(hostFilePath)}&ticket=${encodeURIComponent(dropboxTicket.ticket)}`,
            ),
          ),
        );
        expect(rCrossKind.status).toBe(401);

        // Second GET uses remaining budget (maxUses=2); third GET fails with 401.
        const rDropboxDownload2 = yield* Effect.promise(() =>
          unauth.handler(
            new Request(`http://127.0.0.1${dropboxTicket.downloadUrl}`, {
              headers: { range: "bytes=0-2" },
            }),
          ),
        );
        expect(rDropboxDownload2.status).toBe(206);
        expect(yield* Effect.promise(() => rDropboxDownload2.text())).toBe("PNG");

        const rDropboxExhausted = yield* Effect.promise(() =>
          unauth.handler(new Request(`http://127.0.0.1${dropboxTicket.downloadUrl}`)),
        );
        expect(rDropboxExhausted.status).toBe(401);

        // 3) Host-fs ticket mint validates path & streams via unauthenticated GET with attachment disposition.
        const rMintDir = yield* Effect.promise(() =>
          readOnly.handler(
            new Request("http://127.0.0.1/api/custom/file-transfer/download-ticket", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ kind: "host-fs", path: hostDir }),
            }),
          ),
        );
        expect(rMintDir.status).toBe(400);

        const rMintHost = yield* Effect.promise(() =>
          readOnly.handler(
            new Request("http://127.0.0.1/api/custom/file-transfer/download-ticket", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ kind: "host-fs", path: hostFilePath }),
            }),
          ),
        );
        expect(rMintHost.status).toBe(200);
        const hostTicket = (yield* Effect.promise(() => rMintHost.json())) as {
          readonly ok: boolean;
          readonly ticket: string;
          readonly downloadUrl: string;
        };
        expect(hostTicket.ok).toBe(true);

        const rHostInlineBlocked = yield* Effect.promise(() =>
          unauth.handler(new Request(`http://127.0.0.1${hostTicket.downloadUrl}&inline=1`)),
        );
        expect(rHostInlineBlocked.status).toBe(400);

        const rHostWrongPath = yield* Effect.promise(() =>
          unauth.handler(
            new Request(
              `http://127.0.0.1/api/custom/file-transfer/host-fs/download?path=${encodeURIComponent(otherHostFile)}&ticket=${encodeURIComponent(hostTicket.ticket)}`,
            ),
          ),
        );
        expect(rHostWrongPath.status).toBe(401);

        const rHostDownload1 = yield* Effect.promise(() =>
          unauth.handler(new Request(`http://127.0.0.1${hostTicket.downloadUrl}`)),
        );
        expect(rHostDownload1.status).toBe(200);
        expect(rHostDownload1.headers.get("content-disposition")).toMatch(/^attachment;/u);
        expect(yield* Effect.promise(() => rHostDownload1.text())).toBe(hostFilePayload);

        const rHostDownload2 = yield* Effect.promise(() =>
          unauth.handler(
            new Request(`http://127.0.0.1${hostTicket.downloadUrl}`, {
              headers: { range: "bytes=0-3" },
            }),
          ),
        );
        expect(rHostDownload2.status).toBe(206);
        expect(yield* Effect.promise(() => rHostDownload2.text())).toBe("HOST");

        const rHostExhausted = yield* Effect.promise(() =>
          unauth.handler(new Request(`http://127.0.0.1${hostTicket.downloadUrl}`)),
        );
        expect(rHostExhausted.status).toBe(401);
      }),
  );
});

describe("FileTransferService heavyDataDir integration & total disk quota", () => {
  it.effect(
    "enforces configurable total disk quota across stream upload, resumable upload, and text items, and reclaims expired space first",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(FIXED_START_MS);
        const dir = yield* Effect.promise(makeTempStateDir);
        const service = yield* makeFileTransferServiceForDir(dir, {
          maxFileBytes: 100,
          maxTextBytes: 100,
          maxTotalBytes: 20,
          retentionMs: 60_000,
          enableBackgroundCleanup: false,
        });

        const first = yield* service.uploadFileStream({
          name: "a.bin",
          stream: Stream.make(new TextEncoder().encode("1234567890")),
        });
        expect(first.item.sizeBytes).toBe(10);

        // Stream upload exceeding total quota (10 + 11 > 20) fails with a clear quota message.
        const streamErr = yield* service
          .uploadFileStream({
            name: "b.bin",
            expectedBytes: 11,
            stream: Stream.make(new TextEncoder().encode("12345678901")),
          })
          .pipe(Effect.flip);
        expect(streamErr).toBeInstanceOf(FileTransferTooLargeError);
        expect(streamErr.message).toContain("配额");
        if (streamErr._tag === "FileTransferTooLargeError") {
          expect(streamErr.maxBytes).toBe(20);
        }

        // Resumable upload exceeding total quota is rejected during initUpload.
        const initErr = yield* service
          .initUpload({ name: "chunked.bin", sizeBytes: 11 })
          .pipe(Effect.flip);
        expect(initErr).toBeInstanceOf(FileTransferTooLargeError);
        expect(initErr.message).toContain("配额");

        // Text item exceeding total quota is rejected before persistence.
        const textErr = yield* service.createTextItem({ text: "12345678901" }).pipe(Effect.flip);
        expect(textErr).toBeInstanceOf(FileTransferTooLargeError);
        expect(textErr.message).toContain("配额");

        // A 10-byte text item fits exactly (10 + 10 = 20).
        const okText = yield* service.createTextItem({ text: "0123456789" });
        expect(okText.item.sizeBytes).toBe(10);

        // After retention expires, uploading a new 15-byte file automatically reclaims expired entries and succeeds.
        yield* TestClock.adjust("2 minutes");
        const afterExpiry = yield* service.uploadFileStream({
          name: "fresh.bin",
          stream: Stream.make(new TextEncoder().encode("123456789012345")),
        });
        expect(afterExpiry.item.sizeBytes).toBe(15);
        expect((yield* service.listItems).items.map((item) => item.name)).toEqual(["fresh.bin"]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "uses mounted heavyDataDir and ServerSettings.fileTransferMaxBytes, and safely falls back to stateDir when heavyDataDir is unavailable",
    () =>
      Effect.gen(function* () {
        const stateDir = yield* Effect.promise(makeTempStateDir);
        const heavyDir = yield* Effect.promise(makeTempStateDir);

        // 1) Mounted heavyDataDir stores files there and enforces ServerSettings.fileTransferMaxBytes.
        const mountedLayer = fileTransferLayer.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(ServerConfig.ServerConfig, {
                stateDir,
              } as ServerConfig.ServerConfig["Service"]),
              Layer.mock(ServerSettingsService)({
                getSettings: Effect.succeed({
                  ...DEFAULT_SERVER_SETTINGS,
                  heavyDataDir: heavyDir,
                  fileTransferMaxBytes: 12,
                }),
              }),
              NodeServices.layer,
            ),
          ),
        );
        yield* Effect.gen(function* () {
          const service = yield* FileTransferService;
          const saved = yield* service.uploadFileStream({
            name: "ssd.txt",
            stream: Stream.make(new TextEncoder().encode("hello")),
          });
          const resolved = yield* service.resolveDownloadFile(saved.item.id);
          const realHeavy = yield* Effect.promise(() => NodeFSP.realpath(heavyDir));
          expect(resolved.filePath.startsWith(NodePath.join(realHeavy, "file-transfer"))).toBe(
            true,
          );
          const overQuota = yield* service
            .uploadFileStream({
              name: "too-much.txt",
              stream: Stream.make(new TextEncoder().encode("12345678")),
            })
            .pipe(Effect.flip);
          expect(overQuota._tag).toBe("FileTransferTooLargeError");
        }).pipe(Effect.provide(mountedLayer));

        // 2) Unavailable heavyDataDir (e.g. unmounted path / relative path) safely falls back to stateDir.
        const fallbackLayer = fileTransferLayer.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(ServerConfig.ServerConfig, {
                stateDir,
              } as ServerConfig.ServerConfig["Service"]),
              Layer.mock(ServerSettingsService)({
                getSettings: Effect.succeed({
                  ...DEFAULT_SERVER_SETTINGS,
                  heavyDataDir: "/Volumes/DefinitelyNotMountedExternalDisk/stardust",
                  fileTransferMaxBytes: 64,
                }),
              }),
              NodeServices.layer,
            ),
          ),
        );
        yield* Effect.gen(function* () {
          const service = yield* FileTransferService;
          const saved = yield* service.uploadFileStream({
            name: "local.txt",
            stream: Stream.make(new TextEncoder().encode("fallback")),
          });
          const resolved = yield* service.resolveDownloadFile(saved.item.id);
          expect(resolved.filePath.startsWith(NodePath.join(stateDir, "file-transfer"))).toBe(true);
        }).pipe(Effect.provide(fallbackLayer));
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
