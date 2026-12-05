import * as NodeCrypto from "node:crypto";

import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts";
import { verifyDpopProof } from "@t3tools/shared/dpop";
import { normalizeDpopHtu } from "@t3tools/shared/dpopCommon";

import {
  __resetCustomHttpAuthCacheForTests,
  __setDefaultDpopTokenRefresherForTests,
  resolveCustomServerConnectionFromPrepared,
  type CustomDpopProofGenerator,
  type CustomServerConnection,
} from "./customHttp";
import {
  MOBILE_DOWNLOADED_FILES_DIR_NAME,
  MOBILE_DOWNLOADED_FILE_META_NAME,
  MOBILE_LEGACY_DOWNLOADED_FILES_DIR_NAME,
  parseDownloadedFileMetadata,
} from "./downloadedFiles";
import {
  MOBILE_FILE_TRANSFER_MAX_BYTES,
  MOBILE_HOST_FS_MAX_UPLOAD_BYTES,
  buildFileTransferDownloadPath,
  buildFileTransferDownloadUrl,
  buildFileTransferImageSourceAsync,
  buildFileTransferTextPath,
  buildFileTransferUploadPath,
  buildHostFsDownloadPath,
  buildHostFsListPath,
  buildHostFsUploadPath,
  buildPersistentDownloadBucketPath,
  clearMobileFileTransferItems,
  deleteMobileFileTransferItem,
  downloadMobileFileTransferItem,
  downloadMobileHostFsFile,
  fetchMobileFileTransferItemText,
  fetchMobileHostFsRoots,
  formatFileTransferExpiry,
  formatFileTransferSize,
  formatFileTransferSourceLabel,
  formatFileTransferTime,
  formatHostFsModifiedTime,
  listMobileFileTransferItems,
  listMobileHostFsDirectory,
  needsFileTransferFullText,
  parseFileTransferItem,
  resolveMobileFileTransferConnection,
  resolveMobileSourceClient,
  runFileDownloadWithExpoFs,
  runFileUploadWithExpoFs,
  sanitizeFileTransferLocalName,
  sendMobileFileTransferText,
  startMobileHostFsRead,
  uploadMobileFileTransferItem,
  uploadMobileHostFsFile,
  waitForMobileFileTransferChange,
  type MobileFileTransferProgress,
  type NativeUploadFileLike,
  type NativeUploadFsModuleLike,
  type PersistentDownloadDirectoryLike,
  type PersistentDownloadFileLike,
  type PersistentDownloadFsModuleLike,
} from "./fileTransfer";

const ENV_ID = EnvironmentId.make("env-file-transfer-test");

afterEach(() => {
  __setDefaultDpopTokenRefresherForTests(null);
  __resetCustomHttpAuthCacheForTests();
});

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

it("ignores a late initial directory after navigating to a different root", async () => {
  const connection = { httpBaseUrl: "https://host.test", bearerToken: "test-token" };
  const current: { current: AbortController | null } = { current: null };
  const lateResponse = Promise.withResolvers<Response>();
  const started = Promise.withResolvers<void>();
  const fetchImpl = vi.fn<typeof fetch>().mockImplementationOnce(() => {
    started.resolve();
    return lateResponse.promise;
  });
  fetchImpl.mockResolvedValueOnce(makeJsonResponse({ ok: true, path: "/new", entries: [] }));
  let visiblePath: string | null = null;
  const read = async (path: string) => {
    const signal = startMobileHostFsRead(current);
    const result = await listMobileHostFsDirectory({ connection, path, signal, fetchImpl });
    if (!signal.aborted && result.ok) visiblePath = result.path;
  };

  const initial = read("/initial");
  await started.promise;
  await read("/new");
  expect(visiblePath).toBe("/new");

  lateResponse.resolve(makeJsonResponse({ ok: true, path: "/initial", entries: [] }));
  await initial;
  expect(visiblePath).toBe("/new");
});

function createTestDpopSigner(fixedEpochSeconds: number): {
  readonly createDpopProof: CustomDpopProofGenerator;
  readonly verify: (input: {
    readonly proof: string;
    readonly method: string;
    readonly url: string;
    readonly accessToken: string;
  }) => ReturnType<typeof verifyDpopProof>;
} {
  const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const publicJwk = publicKey.export({ format: "jwk" }) as {
    kty: "EC";
    crv: "P-256";
    x: string;
    y: string;
  };
  const encodeB64UrlJson = (value: unknown) =>
    Buffer.from(JSON.stringify(value), "utf8").toString("base64url");

  const createDpopProof: CustomDpopProofGenerator = async ({ method, url, accessToken }) => {
    const htu = normalizeDpopHtu(url);
    if (htu === null) {
      throw new Error("Invalid DPoP URL");
    }
    const header = encodeB64UrlJson({
      typ: "dpop+jwt",
      alg: "ES256",
      jwk: { kty: "EC", crv: "P-256", x: publicJwk.x, y: publicJwk.y },
    });
    const ath = NodeCrypto.createHash("sha256").update(accessToken, "utf8").digest("base64url");
    const payload = encodeB64UrlJson({
      htm: method.toUpperCase(),
      htu,
      jti: NodeCrypto.randomUUID(),
      iat: fixedEpochSeconds,
      ath,
    });
    const signature = NodeCrypto.sign("sha256", Buffer.from(`${header}.${payload}`, "utf8"), {
      key: privateKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
    return `${header}.${payload}.${signature}`;
  };

  const verify = (input: {
    readonly proof: string;
    readonly method: string;
    readonly url: string;
    readonly accessToken: string;
  }) =>
    verifyDpopProof({
      proof: input.proof,
      method: input.method,
      url: input.url,
      nowEpochSeconds: fixedEpochSeconds,
      expectedAccessToken: input.accessToken,
    });

  return { createDpopProof, verify };
}

describe("fileTransfer helpers", () => {
  it("formats sizes, expiries, relative times, source labels and local filenames", () => {
    expect(formatFileTransferSize(0)).toBe("0 B");
    expect(formatFileTransferSize(512)).toBe("512 B");
    expect(formatFileTransferSize(1536)).toBe("1.5 KB");
    expect(formatFileTransferSize(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatFileTransferSize(1.5 * 1024 * 1024 * 1024)).toBe("1.50 GB");

    const nowMs = Date.parse("2026-11-29T12:00:00.000Z");
    expect(formatFileTransferExpiry("2026-11-29T11:59:00.000Z", nowMs)).toBe("已过期");
    expect(formatFileTransferExpiry("2026-11-29T12:00:30.000Z", nowMs)).toBe("剩余不足 1 分钟");
    expect(formatFileTransferExpiry("2026-11-29T12:45:00.000Z", nowMs)).toBe("剩余 45 分钟");
    expect(formatFileTransferExpiry("2026-11-29T20:00:00.000Z", nowMs)).toBe("剩余 8 小时");
    expect(formatFileTransferExpiry("2026-12-03T12:00:00.000Z", nowMs)).toBe("剩余 4 天");

    expect(formatFileTransferTime("2026-11-29T11:59:40.000Z", nowMs)).toBe("刚刚");
    expect(formatFileTransferTime("2026-11-29T11:42:00.000Z", nowMs)).toBe("18 分钟前");

    expect(resolveMobileSourceClient("ios")).toBe("ios");
    expect(resolveMobileSourceClient("android")).toBe("android");
    expect(resolveMobileSourceClient("web")).toBe("unknown");

    expect(
      formatFileTransferSourceLabel({ sourceClient: "windows-desktop", sourceLabel: "" }),
    ).toBe("Windows 桌面端");
    expect(
      formatFileTransferSourceLabel({ sourceClient: "ios", sourceLabel: "思宇的 iPhone" }),
    ).toBe("思宇的 iPhone");

    expect(sanitizeFileTransferLocalName("../dir/报告 [v2]%#?.pdf")).toBe("报告 _v2_.pdf");
    expect(sanitizeFileTransferLocalName("   ", "fallback.bin")).toBe("fallback.bin");
  });

  it("constructs upload and download paths/URLs safely", () => {
    const uploadPath = buildFileTransferUploadPath({
      name: "周报 2026.pdf",
      sourceClient: "ios",
      mimeType: "application/pdf",
    });
    expect(uploadPath).toBe(
      "/api/custom/file-transfer/upload?name=%E5%91%A8%E6%8A%A5+2026.pdf&sourceClient=ios&mimeType=application%2Fpdf",
    );

    expect(buildFileTransferDownloadPath("item/1")).toBe(
      "/api/custom/file-transfer/items/item%2F1/download",
    );
    expect(buildFileTransferDownloadPath("item-9", { inline: true })).toBe(
      "/api/custom/file-transfer/items/item-9/download?inline=1",
    );
    expect(
      buildFileTransferDownloadUrl({ httpBaseUrl: "https://desktop.tail.ts.net/" }, "item-9", {
        inline: true,
      }),
    ).toBe("https://desktop.tail.ts.net/api/custom/file-transfer/items/item-9/download?inline=1");
  });

  it("parses valid items and attaches a DPoP refresher for prepared DPoP connections", () => {
    expect(parseFileTransferItem(null)).toBeNull();
    expect(parseFileTransferItem({ id: "" })).toBeNull();

    const parsed = parseFileTransferItem({
      id: "ft-1",
      kind: "file",
      name: "photo.png",
      mimeType: "image/png",
      sizeBytes: 2048,
      isImage: true,
      sourceClient: "windows-desktop",
      sourceLabel: "Windows 主机",
      createdAt: "2026-11-29T10:00:00.000Z",
      expiresAt: "2026-12-06T10:00:00.000Z",
    });
    expect(parsed).toMatchObject({
      id: "ft-1",
      kind: "file",
      name: "photo.png",
      isImage: true,
      sizeBytes: 2048,
      sourceClient: "windows-desktop",
    });

    const fixedEpochMs = Date.parse("2026-11-29T10:00:00.000Z");
    const dpopConn = resolveMobileFileTransferConnection({
      environmentId: ENV_ID,
      httpBaseUrl: "https://desktop.tail.ts.net",
      httpAuthorization: {
        _tag: "Dpop",
        accessToken: "dpop-tok-1",
        expiresAtEpochMs: fixedEpochMs + 60_000,
      },
    });
    expect(dpopConn?.dpop?.accessToken).toBe("dpop-tok-1");
    expect(typeof dpopConn?.refreshDpopToken).toBe("function");

    const bearerConn = resolveMobileFileTransferConnection({
      httpBaseUrl: "http://192.168.1.10:3773",
      httpAuthorization: { _tag: "Bearer", token: "lan-tok" },
    });
    expect(bearerConn).toEqual({
      httpBaseUrl: "http://192.168.1.10:3773",
      bearerToken: "lan-tok",
    });
  });
});

describe("fileTransfer API calls & DPoP 401 refresh", () => {
  it("lists, sends text, deletes, clears, and waits with valid DPoP proofs and 401 retry", async () => {
    const fixedEpochMs = Date.parse("2026-11-29T10:00:00.000Z");
    const fixedEpochSeconds = Math.floor(fixedEpochMs / 1_000);
    const signer = createTestDpopSigner(fixedEpochSeconds);

    const prepared = resolveCustomServerConnectionFromPrepared({
      environmentId: ENV_ID,
      httpBaseUrl: "https://desktop.tail.ts.net",
      httpAuthorization: {
        _tag: "Dpop",
        accessToken: "expired-dpop-token",
        expiresAtEpochMs: Date.parse("2099-01-01T00:00:00.000Z"),
      },
    })!;

    const refreshCalls: string[] = [];
    const connection: CustomServerConnection = {
      ...prepared,
      createDpopProof: signer.createDpopProof,
      refreshDpopToken: async ({ rejectedAccessToken }) => {
        refreshCalls.push(rejectedAccessToken);
        return { accessToken: "fresh-dpop-token" };
      },
    };

    const seenRequests: Array<{ method: string; url: string; auth: string; dpop: string }> = [];
    let listAttempt = 0;

    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      const auth = headers.get("Authorization") ?? "";
      const dpop = headers.get("DPoP") ?? "";
      seenRequests.push({ method, url, auth, dpop });

      const token = auth.replace(/^DPoP\s+/iu, "");
      const verified = signer.verify({ proof: dpop, method, url, accessToken: token });
      expect(verified.ok).toBe(true);

      if (url.endsWith("/items")) {
        listAttempt += 1;
        if (listAttempt === 1) {
          return makeJsonResponse({ ok: false, error: "expired" }, 401);
        }
        return makeJsonResponse({
          ok: true,
          version: 3,
          retentionDays: 7,
          maxFileBytes: MOBILE_FILE_TRANSFER_MAX_BYTES,
          items: [
            {
              id: "t-1",
              kind: "text",
              name: "短文本",
              mimeType: "text/plain",
              sizeBytes: 12,
              textContent: "hello glimmer",
              textPreview: "hello glimmer",
              isImage: false,
              sourceClient: "windows-desktop",
              sourceLabel: "Windows 电脑",
              createdAt: "2026-11-29T09:50:00.000Z",
              expiresAt: "2026-12-06T09:50:00.000Z",
            },
          ],
        });
      }

      if (url.endsWith("/text")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        expect(body.text).toBe("同步给电脑");
        expect(body.sourceClient).toBe("ios");
        return makeJsonResponse(
          {
            ok: true,
            version: 4,
            item: {
              id: "t-2",
              kind: "text",
              name: "同步给电脑",
              mimeType: "text/plain",
              sizeBytes: 15,
              textContent: "同步给电脑",
              textPreview: "同步给电脑",
              isImage: false,
              sourceClient: "ios",
              sourceLabel: "iOS",
              createdAt: "2026-11-29T10:00:00.000Z",
              expiresAt: "2026-12-06T10:00:00.000Z",
            },
          },
          201,
        );
      }

      if (url.includes("/items/t-2/delete")) {
        return makeJsonResponse({ ok: true, version: 5, deletedId: "t-2" });
      }

      if (url.endsWith("/clear")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        expect(body.scope).toBe("expired");
        return makeJsonResponse({ ok: true, version: 6, deletedCount: 2, remainingCount: 1 });
      }

      if (url.includes("/wait?")) {
        expect(url).toContain("sinceVersion=6");
        expect(url).toContain("timeoutMs=25000");
        return makeJsonResponse({ ok: true, changed: true, version: 7 });
      }

      return makeJsonResponse({ ok: false }, 404);
    }) as unknown as typeof fetch;

    const listResult = await listMobileFileTransferItems({ connection, fetchImpl });
    expect(listResult.ok).toBe(true);
    if (listResult.ok) {
      expect(listResult.version).toBe(3);
      expect(listResult.items).toHaveLength(1);
      expect(listResult.items[0]?.textContent).toBe("hello glimmer");
    }
    expect(refreshCalls).toEqual(["expired-dpop-token"]);
    expect(seenRequests[0]?.auth).toBe("DPoP expired-dpop-token");
    expect(seenRequests[1]?.auth).toBe("DPoP fresh-dpop-token");

    const emptyTextResult = await sendMobileFileTransferText({
      connection,
      text: "   ",
      fetchImpl,
    });
    expect(emptyTextResult.ok).toBe(false);

    const textResult = await sendMobileFileTransferText({
      connection,
      text: "同步给电脑",
      sourceClient: "ios",
      fetchImpl,
    });
    expect(textResult.ok).toBe(true);
    if (textResult.ok) {
      expect(textResult.version).toBe(4);
      expect(textResult.item.id).toBe("t-2");
    }

    const deleteResult = await deleteMobileFileTransferItem({
      connection,
      id: "t-2",
      fetchImpl,
    });
    expect(deleteResult).toEqual({ ok: true, version: 5, deletedId: "t-2" });

    const clearResult = await clearMobileFileTransferItems({
      connection,
      scope: "expired",
      fetchImpl,
    });
    expect(clearResult).toEqual({ ok: true, version: 6, deletedCount: 2, remainingCount: 1 });

    const waitResult = await waitForMobileFileTransferChange({
      connection,
      sinceVersion: 6,
      fetchImpl,
    });
    expect(waitResult).toEqual({ ok: true, changed: true, version: 7 });

    const imageSource = await buildFileTransferImageSourceAsync(connection, "img-1");
    expect(imageSource).not.toBeNull();
    expect(imageSource?.uri).toBe(
      "https://desktop.tail.ts.net/api/custom/file-transfer/items/img-1/download?inline=1",
    );
    expect(imageSource?.headers.Accept).toBe("image/*,*/*;q=0.8");
    // Image thumbnail automatically reuses the cached renewed token after the earlier 401 refresh.
    const imageProofCheck = signer.verify({
      proof: imageSource!.headers.DPoP!,
      method: "GET",
      url: imageSource!.uri,
      accessToken: "fresh-dpop-token",
    });
    expect(imageProofCheck.ok).toBe(true);

    // Host-fs list path encodes pagination limit & offset parameters.
    expect(
      buildHostFsListPath({
        path: "D:\\Downloads",
        sort: "mtime",
        limit: 150,
        offset: 300,
      }),
    ).toBe(
      "/api/custom/file-transfer/host-fs/list?path=D%3A%5CDownloads&sort=mtime&limit=150&offset=300",
    );
  });

  it("enforces 500 MB upload cap and supports streaming upload with progress and 401 DPoP refresh", async () => {
    const fixedEpochMs = Date.parse("2026-11-29T10:00:00.000Z");
    const signer = createTestDpopSigner(Math.floor(fixedEpochMs / 1_000));

    const connection: CustomServerConnection = {
      httpBaseUrl: "https://desktop.tail.ts.net",
      authorizationHeader: "DPoP stale-token",
      dpop: { accessToken: "stale-token", environmentId: ENV_ID },
      createDpopProof: signer.createDpopProof,
      refreshDpopToken: async ({ rejectedAccessToken }) => {
        expect(rejectedAccessToken).toBe("stale-token");
        return { accessToken: "renewed-token" };
      },
    };

    const transportMock = vi.fn();
    const oversizedResult = await uploadMobileFileTransferItem({
      connection,
      fileUri: "file:///cache/huge.zip",
      name: "huge.zip",
      sizeBytes: MOBILE_FILE_TRANSFER_MAX_BYTES + 1,
      sourceClient: "android",
      transport: transportMock,
    });
    expect(oversizedResult.ok).toBe(false);
    if (!oversizedResult.ok) {
      expect(oversizedResult.statusCode).toBe(413);
      expect(oversizedResult.error).toContain("500 MB");
    }
    expect(transportMock).not.toHaveBeenCalled();

    let attempt = 0;
    const progressEvents: MobileFileTransferProgress[] = [];
    const uploadResult = await uploadMobileFileTransferItem({
      connection,
      fileUri: "file:///cache/demo.pdf",
      name: "demo.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1024,
      sourceClient: "ios",
      onProgress: (progress) => progressEvents.push(progress),
      transport: async ({ url, headers, onProgress }) => {
        attempt += 1;
        expect(headers["Content-Type"]).toBe("application/octet-stream");
        const token = (headers.Authorization ?? "").replace(/^DPoP\s+/iu, "");
        expect(
          signer.verify({ proof: headers.DPoP ?? "", method: "POST", url, accessToken: token }).ok,
        ).toBe(true);

        if (attempt === 1) {
          expect(token).toBe("stale-token");
          return { status: 401, body: JSON.stringify({ ok: false, error: "unauthorized" }) };
        }
        expect(token).toBe("renewed-token");
        onProgress?.({ bytesTransferred: 512, totalBytes: 1024, fraction: 0.5 });
        onProgress?.({ bytesTransferred: 1024, totalBytes: 1024, fraction: 1 });
        return {
          status: 201,
          body: JSON.stringify({
            ok: true,
            version: 11,
            item: {
              id: "file-11",
              kind: "file",
              name: "demo.pdf",
              mimeType: "application/pdf",
              sizeBytes: 1024,
              isImage: false,
              sourceClient: "ios",
              sourceLabel: "iOS",
              createdAt: "2026-11-29T10:00:00.000Z",
              expiresAt: "2026-12-06T10:00:00.000Z",
            },
          }),
        };
      },
    });

    expect(uploadResult.ok).toBe(true);
    if (uploadResult.ok) {
      expect(uploadResult.version).toBe(11);
      expect(uploadResult.item.id).toBe("file-11");
    }
    expect(attempt).toBe(2);
    expect(progressEvents).toHaveLength(2);
    expect(progressEvents[1]?.fraction).toBe(1);
  });

  it("downloads files with progress, cancellation, and 401 DPoP refresh retry", async () => {
    const fixedEpochMs = Date.parse("2026-11-29T10:00:00.000Z");
    const signer = createTestDpopSigner(Math.floor(fixedEpochMs / 1_000));

    const connection: CustomServerConnection = {
      httpBaseUrl: "https://desktop.tail.ts.net",
      authorizationHeader: "DPoP stale-dl-token",
      dpop: { accessToken: "stale-dl-token", environmentId: ENV_ID },
      createDpopProof: signer.createDpopProof,
      refreshDpopToken: async () => ({ accessToken: "fresh-dl-token" }),
    };

    let attempt = 0;
    const dlProgress: MobileFileTransferProgress[] = [];
    const dlResult = await downloadMobileFileTransferItem({
      connection,
      item: { id: "f-22", name: "报告 [最终版].docx" },
      onProgress: (p) => dlProgress.push(p),
      transport: async ({ url, fileName, headers, onProgress }) => {
        attempt += 1;
        expect(fileName).toBe("报告 _最终版_.docx");
        const token = (headers.Authorization ?? "").replace(/^DPoP\s+/iu, "");
        expect(
          signer.verify({ proof: headers.DPoP ?? "", method: "GET", url, accessToken: token }).ok,
        ).toBe(true);
        if (attempt === 1) {
          throw new Error("UnableToDownloadException: server returned HTTP 401");
        }
        expect(token).toBe("fresh-dl-token");
        onProgress?.({ bytesTransferred: 4096, totalBytes: 4096, fraction: 1 });
        return { localUri: `file:///cache/file-transfer/f-22/${fileName}` };
      },
    });

    expect(dlResult).toEqual({
      ok: true,
      localUri: "file:///cache/file-transfer/f-22/报告 _最终版_.docx",
      fileName: "报告 _最终版_.docx",
    });
    expect(attempt).toBe(2);
    expect(dlProgress).toHaveLength(1);

    const abortController = new AbortController();
    abortController.abort();
    const abortedResult = await downloadMobileFileTransferItem({
      connection,
      item: { id: "f-23", name: "video.mp4" },
      signal: abortController.signal,
      transport: async () => {
        const err = new Error("Download cancelled");
        err.name = "AbortError";
        throw err;
      },
    });
    expect(abortedResult.ok).toBe(false);
    if (!abortedResult.ok) {
      expect(abortedResult.aborted).toBe(true);
    }
  });

  it("browses host-fs roots/directories, streams downloads, and uploads with DPoP 401 refresh and rename notice", async () => {
    const fixedEpochMs = Date.parse("2026-11-29T10:00:00.000Z");
    const signer = createTestDpopSigner(Math.floor(fixedEpochMs / 1_000));

    expect(buildHostFsListPath({ path: "C:\\Users\\HP\\Downloads", q: "ipa", sort: "mtime" })).toBe(
      "/api/custom/file-transfer/host-fs/list?path=C%3A%5CUsers%5CHP%5CDownloads&q=ipa&sort=mtime",
    );
    expect(buildHostFsDownloadPath("C:\\Users\\HP\\Downloads\\app.ipa")).toBe(
      "/api/custom/file-transfer/host-fs/download?path=C%3A%5CUsers%5CHP%5CDownloads%5Capp.ipa",
    );
    expect(buildHostFsUploadPath({ dir: "D:\\文档", name: "报告.pdf" })).toBe(
      "/api/custom/file-transfer/host-fs/upload?dir=D%3A%5C%E6%96%87%E6%A1%A3&name=%E6%8A%A5%E5%91%8A.pdf",
    );
    expect(formatHostFsModifiedTime(fixedEpochMs - 15_000, fixedEpochMs)).toBe("刚刚");
    expect(MOBILE_HOST_FS_MAX_UPLOAD_BYTES).toBe(2 * 1024 * 1024 * 1024);

    const connection: CustomServerConnection = {
      httpBaseUrl: "https://desktop.tail.ts.net",
      authorizationHeader: "DPoP stale-host-token",
      dpop: { accessToken: "stale-host-token", environmentId: ENV_ID },
      createDpopProof: signer.createDpopProof,
      refreshDpopToken: async () => ({ accessToken: "fresh-host-token" }),
    };

    let rootsAttempt = 0;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      const token = (headers.get("Authorization") ?? "").replace(/^DPoP\s+/iu, "");
      expect(
        signer.verify({ proof: headers.get("DPoP") ?? "", method, url, accessToken: token }).ok,
      ).toBe(true);

      if (url.endsWith("/host-fs/roots")) {
        rootsAttempt += 1;
        if (rootsAttempt === 1) {
          return makeJsonResponse({ ok: false, error: "expired" }, 401);
        }
        return makeJsonResponse({
          ok: true,
          defaultPath: "C:\\Users\\HP\\Downloads",
          roots: [
            { id: "downloads", label: "下载", path: "C:\\Users\\HP\\Downloads", kind: "shortcut" },
            { id: "drive-c", label: "C:", path: "C:\\", kind: "drive" },
          ],
        });
      }

      if (url.includes("/host-fs/list?")) {
        expect(new URL(url).searchParams.get("cursor")).toBe("current-page");
        return makeJsonResponse({
          ok: true,
          path: "C:\\Users\\HP\\Downloads",
          parentPath: "C:\\Users\\HP",
          breadcrumbs: [
            { name: "C:", path: "C:\\" },
            { name: "Downloads", path: "C:\\Users\\HP\\Downloads" },
          ],
          entries: [
            {
              name: "T3Code.ipa",
              path: "C:\\Users\\HP\\Downloads\\T3Code.ipa",
              kind: "file",
              size: 42_000_000,
              mtimeMs: fixedEpochMs - 10_000,
              isImage: false,
            },
          ],
          totalCount: 1,
          skippedCount: 0,
          effectiveSort: "name",
          nextCursor: "next-page",
        });
      }

      return makeJsonResponse({ ok: false }, 404);
    }) as unknown as typeof fetch;

    const rootsRes = await fetchMobileHostFsRoots({ connection, fetchImpl });
    expect(rootsRes.ok).toBe(true);
    if (rootsRes.ok) {
      expect(rootsRes.defaultPath).toBe("C:\\Users\\HP\\Downloads");
      expect(rootsRes.roots).toHaveLength(2);
    }
    expect(rootsAttempt).toBe(2);

    const listRes = await listMobileHostFsDirectory({
      connection,
      path: "C:\\Users\\HP\\Downloads",
      sort: "mtime",
      cursor: "current-page",
      fetchImpl,
    });
    expect(listRes.ok).toBe(true);
    if (listRes.ok) {
      expect(listRes.entries[0]?.name).toBe("T3Code.ipa");
      expect(listRes.effectiveSort).toBe("name");
      expect(listRes.nextCursor).toBe("next-page");
      expect(listRes.parentPath).toBe("C:\\Users\\HP");
    }

    // Download with 401 DPoP retry.
    let dlAttempt = 0;
    const dlRes = await downloadMobileHostFsFile({
      connection,
      filePath: "C:\\Users\\HP\\Downloads\\T3Code.ipa",
      fileName: "T3Code.ipa",
      transport: async ({ url, fileName, headers, onProgress }) => {
        dlAttempt += 1;
        const token = (headers.Authorization ?? "").replace(/^DPoP\s+/iu, "");
        expect(
          signer.verify({ proof: headers.DPoP ?? "", method: "GET", url, accessToken: token }).ok,
        ).toBe(true);
        if (dlAttempt === 1) {
          throw new Error("Server returned HTTP 401");
        }
        onProgress?.({ bytesTransferred: 1024, totalBytes: 1024, fraction: 1 });
        return { localUri: `file:///cache/file-transfer/host/${fileName}` };
      },
    });
    expect(dlRes).toEqual({
      ok: true,
      localUri: "file:///cache/file-transfer/host/T3Code.ipa",
      fileName: "T3Code.ipa",
    });
    expect(dlAttempt).toBe(2);

    // Upload with 401 DPoP retry and renamedFrom response.
    let ulAttempt = 0;
    const ulRes = await uploadMobileHostFsFile({
      connection,
      dir: "C:\\Users\\HP\\Downloads",
      fileUri: "file:///cache/report.pdf",
      name: "report.pdf",
      sizeBytes: 2048,
      transport: async ({ url, headers, onProgress }) => {
        ulAttempt += 1;
        const token = (headers.Authorization ?? "").replace(/^DPoP\s+/iu, "");
        expect(
          signer.verify({ proof: headers.DPoP ?? "", method: "POST", url, accessToken: token }).ok,
        ).toBe(true);
        if (ulAttempt === 1) {
          return { status: 401, body: JSON.stringify({ ok: false, error: "unauthorized" }) };
        }
        onProgress?.({ bytesTransferred: 2048, totalBytes: 2048, fraction: 1 });
        return {
          status: 201,
          body: JSON.stringify({
            ok: true,
            renamedFrom: "report.pdf",
            entry: {
              name: "report (1).pdf",
              path: "C:\\Users\\HP\\Downloads\\report (1).pdf",
              kind: "file",
              size: 2048,
              mtimeMs: fixedEpochMs,
              isImage: false,
            },
          }),
        };
      },
    });
    expect(ulRes.ok).toBe(true);
    if (ulRes.ok) {
      expect(ulRes.entry.name).toBe("report (1).pdf");
      expect(ulRes.renamedFrom).toBe("report.pdf");
    }
    expect(ulAttempt).toBe(2);

    // Enforces 2 GB max upload cap before touching transport.
    const capRes = await uploadMobileHostFsFile({
      connection,
      dir: "C:\\Users\\HP\\Downloads",
      fileUri: "file:///cache/giant.iso",
      name: "giant.iso",
      sizeBytes: MOBILE_HOST_FS_MAX_UPLOAD_BYTES + 1,
      transport: vi.fn(),
    });
    expect(capRes.ok).toBe(false);
    if (!capRes.ok) {
      expect(capRes.statusCode).toBe(413);
    }
  });

  it("saves downloads under persistent Paths.document/glimmer-downloads with metadata, isolates same-named files, and cleans up legacy cache or partial failures", async () => {
    const dirs = new Set<string>(["file:///doc", "file:///cache"]);
    const files = new Map<string, { size: number; content: string }>();

    const joinParts = (
      parts: ReadonlyArray<string | PersistentDownloadDirectoryLike | PersistentDownloadFileLike>,
    ): string =>
      parts
        .map((part) => (typeof part === "string" ? part : part.uri))
        .map((segment, index) =>
          index === 0 ? segment.replace(/\/+$/u, "") : segment.replace(/^\/+|\/+$/gu, ""),
        )
        .filter((segment) => segment.length > 0)
        .join("/");

    class FakeDirectory implements PersistentDownloadDirectoryLike {
      readonly uri: string;
      constructor(...uris: ReadonlyArray<string | PersistentDownloadDirectoryLike>) {
        this.uri = joinParts(uris);
      }
      get exists(): boolean {
        return dirs.has(this.uri);
      }
      create(): void {
        dirs.add(this.uri);
      }
      delete(): void {
        const prefix = `${this.uri}/`;
        for (const key of dirs) {
          if (key === this.uri || key.startsWith(prefix)) dirs.delete(key);
        }
        for (const key of files.keys()) {
          if (key.startsWith(prefix)) files.delete(key);
        }
      }
    }

    let nextDownloadBehavior: "ok" | "fail" = "ok";

    class FakeFile implements PersistentDownloadFileLike {
      readonly uri: string;
      constructor(
        ...uris: ReadonlyArray<
          string | PersistentDownloadDirectoryLike | PersistentDownloadFileLike
        >
      ) {
        this.uri = joinParts(uris);
      }
      get exists(): boolean {
        return files.has(this.uri);
      }
      get size(): number {
        return files.get(this.uri)?.size ?? 0;
      }
      create(): void {
        if (!files.has(this.uri)) {
          files.set(this.uri, { size: 0, content: "" });
        }
      }
      write(content: string): void {
        files.set(this.uri, { size: Buffer.byteLength(content, "utf8"), content });
      }
      delete(): void {
        files.delete(this.uri);
      }
      static createDownloadTask(
        _url: string,
        destination: PersistentDownloadFileLike,
        options: {
          onProgress?:
            | ((progress: { bytesWritten: number | bigint; totalBytes: number | bigint }) => void)
            | undefined;
        },
      ) {
        return {
          downloadAsync: async () => {
            if (nextDownloadBehavior === "fail") {
              files.set(destination.uri, { size: 128, content: "partial" });
              throw new Error("network reset");
            }
            files.set(destination.uri, { size: 4096, content: "binary-payload" });
            options.onProgress?.({ bytesWritten: 4096n, totalBytes: 4096n });
            return destination;
          },
          release: () => undefined,
        };
      }
    }

    const fakeExpoFs: PersistentDownloadFsModuleLike = {
      Paths: {
        document: new FakeDirectory("file:///doc"),
        cache: new FakeDirectory("file:///cache"),
      },
      Directory: FakeDirectory,
      File: FakeFile,
    };

    // Seed a legacy cache bucket to confirm re-downloading migrates cleanly.
    const legacyBucket = `file:///cache/${MOBILE_LEGACY_DOWNLOADED_FILES_DIR_NAME}/item-1`;
    dirs.add(legacyBucket);
    files.set(`${legacyBucket}/report.pdf`, { size: 1024, content: "old" });

    expect(buildPersistentDownloadBucketPath("item-1")).toEqual({
      rootDirName: MOBILE_DOWNLOADED_FILES_DIR_NAME,
      bucketId: "item-1",
    });

    const first = await runFileDownloadWithExpoFs(
      fakeExpoFs,
      {
        url: "https://host.local/download/1",
        itemId: "item-1",
        fileName: "report.pdf",
        headers: {},
        source: "dropbox",
        originalName: "项目报告.pdf",
        sourceLabel: "Windows 桌面端",
        mimeType: "application/pdf",
      },
      1_760_000_111_000,
    );
    expect(first.localUri).toBe(
      `file:///doc/${MOBILE_DOWNLOADED_FILES_DIR_NAME}/item-1/report.pdf`,
    );
    expect(dirs.has(legacyBucket)).toBe(false);

    const firstMeta = parseDownloadedFileMetadata(
      files.get(
        `file:///doc/${MOBILE_DOWNLOADED_FILES_DIR_NAME}/item-1/${MOBILE_DOWNLOADED_FILE_META_NAME}`,
      )?.content ?? null,
    );
    expect(firstMeta).toEqual({
      version: 1,
      bucketId: "item-1",
      fileName: "report.pdf",
      originalName: "项目报告.pdf",
      source: "dropbox",
      sourceLabel: "Windows 桌面端",
      mimeType: "application/pdf",
      sizeBytes: 4096,
      downloadedAtMs: 1_760_000_111_000,
    });

    // Downloading a second file with the exact same fileName into a different bucket does not overwrite the first.
    const second = await runFileDownloadWithExpoFs(
      fakeExpoFs,
      {
        url: "https://host.local/download/2",
        itemId: "host-abcd1234",
        fileName: "report.pdf",
        headers: {},
        source: "host-fs",
        originPath: "D:\\Docs\\report.pdf",
        originalName: "report.pdf",
      },
      1_760_000_222_000,
    );
    expect(second.localUri).toBe(
      `file:///doc/${MOBILE_DOWNLOADED_FILES_DIR_NAME}/host-abcd1234/report.pdf`,
    );
    expect(files.has(first.localUri)).toBe(true);
    expect(files.has(second.localUri)).toBe(true);

    // Partial file is cleaned up when native download throws.
    nextDownloadBehavior = "fail";
    await expect(
      runFileDownloadWithExpoFs(fakeExpoFs, {
        url: "https://host.local/download/3",
        itemId: "item-fail",
        fileName: "broken.apk",
        headers: {},
      }),
    ).rejects.toThrow("network reset");
    expect(files.has(`file:///doc/${MOBILE_DOWNLOADED_FILES_DIR_NAME}/item-fail/broken.apk`)).toBe(
      false,
    );

    // Host-fs downloads of same-named APKs from distinct paths receive distinct bucket ids and APK mime type.
    const capturedBuckets: Array<{
      itemId: string;
      fileName: string;
      mimeType?: string | undefined;
      originPath?: string | undefined;
      source?: string | undefined;
    }> = [];
    const connection: CustomServerConnection = {
      httpBaseUrl: "http://192.168.1.5:3773",
      bearerToken: "tok",
    };
    await downloadMobileHostFsFile({
      connection,
      filePath: "C:\\Builds\\v1\\Glimmer.apk",
      fileName: "Glimmer.apk",
      transport: async (input) => {
        capturedBuckets.push({
          itemId: input.itemId,
          fileName: input.fileName,
          mimeType: input.mimeType,
          originPath: input.originPath,
          source: input.source,
        });
        return { localUri: `file:///doc/glimmer-downloads/${input.itemId}/${input.fileName}` };
      },
    });
    await downloadMobileHostFsFile({
      connection,
      filePath: "D:\\Builds\\v2\\Glimmer.apk",
      fileName: "Glimmer.apk",
      transport: async (input) => {
        capturedBuckets.push({
          itemId: input.itemId,
          fileName: input.fileName,
          mimeType: input.mimeType,
          originPath: input.originPath,
          source: input.source,
        });
        return { localUri: `file:///doc/glimmer-downloads/${input.itemId}/${input.fileName}` };
      },
    });
    expect(capturedBuckets).toHaveLength(2);
    expect(capturedBuckets[0]?.itemId).not.toBe(capturedBuckets[1]?.itemId);
    expect(capturedBuckets[0]?.fileName).toBe("Glimmer.apk");
    expect(capturedBuckets[0]?.mimeType).toBe("application/vnd.android.package-archive");
    expect(capturedBuckets[0]?.source).toBe("host-fs");
    expect(capturedBuckets[0]?.originPath).toBe("C:\\Builds\\v1\\Glimmer.apk");
    expect(capturedBuckets[1]?.originPath).toBe("D:\\Builds\\v2\\Glimmer.apk");
  });

  it("publishes Android downloads into Download/Glimmer via publicStorage, cleans staging cache, and rolls back on failure", async () => {
    const dirs = new Set<string>(["file:///doc", "file:///cache"]);
    const files = new Map<string, { size: number; content: string }>();
    let failMetadataWrite = false;

    const joinParts = (
      parts: ReadonlyArray<string | PersistentDownloadDirectoryLike | PersistentDownloadFileLike>,
    ): string =>
      parts
        .map((part) => (typeof part === "string" ? part : part.uri))
        .map((segment, index) =>
          index === 0 ? segment.replace(/\/+$/u, "") : segment.replace(/^\/+|\/+$/gu, ""),
        )
        .filter((segment) => segment.length > 0)
        .join("/");

    class FakeDirectory implements PersistentDownloadDirectoryLike {
      readonly uri: string;
      constructor(...uris: ReadonlyArray<string | PersistentDownloadDirectoryLike>) {
        this.uri = joinParts(uris);
      }
      get exists(): boolean {
        return dirs.has(this.uri);
      }
      create(): void {
        dirs.add(this.uri);
      }
      delete(): void {
        const prefix = `${this.uri}/`;
        for (const key of dirs) {
          if (key === this.uri || key.startsWith(prefix)) dirs.delete(key);
        }
        for (const key of files.keys()) {
          if (key.startsWith(prefix)) files.delete(key);
        }
      }
    }

    class FakeFile implements PersistentDownloadFileLike {
      readonly uri: string;
      constructor(
        ...uris: ReadonlyArray<
          string | PersistentDownloadDirectoryLike | PersistentDownloadFileLike
        >
      ) {
        this.uri = joinParts(uris);
      }
      get exists(): boolean {
        return files.has(this.uri);
      }
      get size(): number {
        return files.get(this.uri)?.size ?? 0;
      }
      create(): void {
        if (!files.has(this.uri)) {
          files.set(this.uri, { size: 0, content: "" });
        }
      }
      write(content: string): void {
        if (failMetadataWrite && this.uri.endsWith(MOBILE_DOWNLOADED_FILE_META_NAME)) {
          throw new Error("disk full while writing index");
        }
        files.set(this.uri, { size: Buffer.byteLength(content, "utf8"), content });
      }
      delete(): void {
        files.delete(this.uri);
      }
      static createDownloadTask(
        _url: string,
        destination: PersistentDownloadFileLike,
        options: {
          onProgress?:
            | ((progress: { bytesWritten: number | bigint; totalBytes: number | bigint }) => void)
            | undefined;
        },
      ) {
        return {
          downloadAsync: async () => {
            files.set(destination.uri, { size: 8192, content: "apk-bytes" });
            options.onProgress?.({ bytesWritten: 8192n, totalBytes: 8192n });
            return destination;
          },
          release: () => undefined,
        };
      }
    }

    const fakeExpoFs: PersistentDownloadFsModuleLike = {
      Paths: {
        document: new FakeDirectory("file:///doc"),
        cache: new FakeDirectory("file:///cache"),
      },
      Directory: FakeDirectory,
      File: FakeFile,
    };

    const saveFileToPublicDownloads = vi.fn(
      async (sourceUri: string, fileName: string, mimeType: string) => {
        expect(sourceUri).toBe(`file:///cache/public-uuid-1/${fileName}`);
        expect(mimeType).toBe("application/vnd.android.package-archive");
        return {
          uri: "content://media/external_primary/downloads/501",
          displayName: "Glimmer (1).apk",
          relativePath: "Download/Glimmer/",
          sizeBytes: 8192,
        };
      },
    );
    const deletePublicDownload = vi.fn(async () => true);

    const saved = await runFileDownloadWithExpoFs(
      fakeExpoFs,
      {
        url: "https://host.local/download/apk",
        itemId: "host-apk-1",
        fileName: "Glimmer.apk",
        headers: {},
        source: "host-fs",
        originPath: "D:\\Builds\\Glimmer.apk",
        originalName: "Glimmer.apk",
        mimeType: "application/vnd.android.package-archive",
      },
      1_760_000_777_000,
      {
        id: "public-uuid-1",
        saveFileToPublicDownloads,
        deletePublicDownload,
      },
    );

    expect(saved).toEqual({
      localUri: "content://media/external_primary/downloads/501",
      fileName: "Glimmer (1).apk",
    });
    // Staging cache directory is always removed after publishing.
    expect(dirs.has("file:///cache/public-uuid-1")).toBe(false);
    expect(files.has("file:///cache/public-uuid-1/Glimmer.apk")).toBe(false);
    expect(deletePublicDownload).not.toHaveBeenCalled();

    const metaUri = `file:///doc/${MOBILE_DOWNLOADED_FILES_DIR_NAME}/public-uuid-1/${MOBILE_DOWNLOADED_FILE_META_NAME}`;
    expect(parseDownloadedFileMetadata(files.get(metaUri)?.content ?? null)).toEqual({
      version: 1,
      bucketId: "host-apk-1",
      fileName: "Glimmer (1).apk",
      originalName: "Glimmer.apk",
      source: "host-fs",
      originPath: "D:\\Builds\\Glimmer.apk",
      mimeType: "application/vnd.android.package-archive",
      sizeBytes: 8192,
      downloadedAtMs: 1_760_000_777_000,
      publicDownloadUri: "content://media/external_primary/downloads/501",
    });

    // Both dropbox and host-fs downloads propagate renamed filenames and content:// URIs from transport.
    const connection: CustomServerConnection = {
      httpBaseUrl: "http://192.168.1.5:3773",
      bearerToken: "tok",
    };
    const dropboxRenamed = await downloadMobileFileTransferItem({
      connection,
      item: { id: "ft-55", name: "report.pdf", mimeType: "application/pdf" },
      transport: async () => ({
        localUri: "content://media/external_primary/downloads/502",
        fileName: "report (1).pdf",
      }),
    });
    expect(dropboxRenamed).toEqual({
      ok: true,
      localUri: "content://media/external_primary/downloads/502",
      fileName: "report (1).pdf",
    });

    const hostRenamed = await downloadMobileHostFsFile({
      connection,
      filePath: "D:\\Docs\\report.pdf",
      fileName: "report.pdf",
      transport: async () => ({
        localUri: "content://media/external_primary/downloads/503",
        fileName: "report (2).pdf",
      }),
    });
    expect(hostRenamed).toEqual({
      ok: true,
      localUri: "content://media/external_primary/downloads/503",
      fileName: "report (2).pdf",
    });

    // When writing the index fails after saving to public Downloads, the public file and directories are rolled back.
    failMetadataWrite = true;
    await expect(
      runFileDownloadWithExpoFs(
        fakeExpoFs,
        {
          url: "https://host.local/download/apk",
          itemId: "host-apk-2",
          fileName: "Glimmer.apk",
          headers: {},
          mimeType: "application/vnd.android.package-archive",
        },
        1_760_000_888_000,
        {
          id: "public-uuid-2",
          saveFileToPublicDownloads: async () => ({
            uri: "content://media/external_primary/downloads/504",
            displayName: "Glimmer (2).apk",
            relativePath: "Download/Glimmer/",
            sizeBytes: 8192,
          }),
          deletePublicDownload,
        },
      ),
    ).rejects.toThrow("disk full while writing index");

    expect(deletePublicDownload).toHaveBeenCalledExactlyOnceWith(
      "content://media/external_primary/downloads/504",
    );
    expect(dirs.has("file:///cache/public-uuid-2")).toBe(false);
    expect(dirs.has(`file:///doc/${MOBILE_DOWNLOADED_FILES_DIR_NAME}/public-uuid-2`)).toBe(false);
  });

  it("always releases native upload task handles on success, network failure, and user abort", async () => {
    const releaseMock = vi.fn();
    let behavior: "ok" | "network-error" | "abort" = "ok";

    class FakeUploadFile implements NativeUploadFileLike {
      readonly uri: string;
      constructor(uri: string) {
        this.uri = uri;
      }
      createUploadTask(
        _url: string,
        options: {
          signal?: AbortSignal | undefined;
          onProgress?:
            | ((progress: { bytesSent: number | bigint; totalBytes: number | bigint }) => void)
            | undefined;
        },
      ) {
        return {
          uploadAsync: async () => {
            if (behavior === "network-error") {
              throw new Error("socket hang up");
            }
            if (behavior === "abort") {
              const abortError = new Error("Upload cancelled by user");
              abortError.name = "AbortError";
              throw abortError;
            }
            expect(options.signal?.aborted).toBe(false);
            options.onProgress?.({ bytesSent: 512n, totalBytes: 1024n });
            options.onProgress?.({ bytesSent: 1024n, totalBytes: 1024n });
            return { status: 201, body: JSON.stringify({ ok: true }) };
          },
          release: releaseMock,
        };
      }
    }

    const fakeExpoFs: NativeUploadFsModuleLike = {
      UploadType: { BINARY_CONTENT: 0 },
      File: FakeUploadFile,
    };

    const progressEvents: MobileFileTransferProgress[] = [];
    const okController = new AbortController();
    const okResult = await runFileUploadWithExpoFs(fakeExpoFs, {
      url: "https://host.local/api/custom/file-transfer/upload?name=video.mp4",
      fileUri: "file:///cache/video.mp4",
      headers: { Authorization: "Bearer tok" },
      signal: okController.signal,
      onProgress: (progress) => progressEvents.push(progress),
    });
    expect(okResult).toEqual({ status: 201, body: JSON.stringify({ ok: true }) });
    expect(progressEvents).toHaveLength(2);
    expect(progressEvents[0]?.fraction).toBe(0.5);
    expect(releaseMock).toHaveBeenCalledTimes(1);

    behavior = "network-error";
    await expect(
      runFileUploadWithExpoFs(fakeExpoFs, {
        url: "https://host.local/api/custom/file-transfer/upload?name=video.mp4",
        fileUri: "file:///cache/video.mp4",
        headers: {},
      }),
    ).rejects.toThrow("socket hang up");
    expect(releaseMock).toHaveBeenCalledTimes(2);

    behavior = "abort";
    const abortController = new AbortController();
    abortController.abort();
    await expect(
      runFileUploadWithExpoFs(fakeExpoFs, {
        url: "https://host.local/api/custom/file-transfer/upload?name=video.mp4",
        fileUri: "file:///cache/video.mp4",
        headers: {},
        signal: abortController.signal,
      }),
    ).rejects.toThrow("Upload cancelled by user");
    expect(releaseMock).toHaveBeenCalledTimes(3);
  });

  it("supports lightweight long-text items with hasFullText and fetches full text on demand", async () => {
    expect(buildFileTransferTextPath("item/9")).toBe(
      "/api/custom/file-transfer/items/item%2F9/text",
    );

    const lightweightItem = parseFileTransferItem({
      id: "txt-long-1",
      kind: "text",
      name: "超长日志",
      mimeType: "text/plain; charset=utf-8",
      sizeBytes: 120_000,
      textPreview: "日志开头预览…",
      hasFullText: true,
      isImage: false,
      sourceClient: "windows-desktop",
      sourceLabel: "Windows 桌面",
      createdAt: "2026-11-29T10:00:00.000Z",
      expiresAt: "2026-12-06T10:00:00.000Z",
    });
    expect(lightweightItem).not.toBeNull();
    expect(lightweightItem?.hasFullText).toBe(true);
    expect(lightweightItem?.textContent).toBeUndefined();
    expect(needsFileTransferFullText(lightweightItem!)).toBe(true);

    const inlineItem = parseFileTransferItem({
      id: "txt-short-1",
      kind: "text",
      name: "短文本",
      mimeType: "text/plain",
      sizeBytes: 12,
      textContent: "完整短内容",
      hasFullText: true,
      isImage: false,
      sourceClient: "ios",
      sourceLabel: "iOS",
      createdAt: "2026-11-29T10:00:00.000Z",
      expiresAt: "2026-12-06T10:00:00.000Z",
    });
    expect(needsFileTransferFullText(inlineItem!)).toBe(false);

    const connection: CustomServerConnection = {
      httpBaseUrl: "http://192.168.1.5:3773",
      bearerToken: "tok",
    };
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/items/txt-long-1/text")) {
        return makeJsonResponse({
          ok: true,
          id: "txt-long-1",
          textContent: "这是完整的超长文本内容\n第二行",
        });
      }
      if (url.endsWith("/items/txt-plain/text")) {
        return new Response("纯文本响应内容", {
          status: 200,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      }
      return makeJsonResponse({ ok: false, error: "记录不存在" }, 404);
    }) as unknown as typeof fetch;

    const jsonRes = await fetchMobileFileTransferItemText({
      connection,
      id: "txt-long-1",
      fetchImpl,
    });
    expect(jsonRes).toEqual({
      ok: true,
      id: "txt-long-1",
      textContent: "这是完整的超长文本内容\n第二行",
    });

    const plainRes = await fetchMobileFileTransferItemText({
      connection,
      id: "txt-plain",
      fetchImpl,
    });
    expect(plainRes).toEqual({
      ok: true,
      id: "txt-plain",
      textContent: "纯文本响应内容",
    });

    const missingRes = await fetchMobileFileTransferItemText({
      connection,
      id: "txt-missing",
      fetchImpl,
    });
    expect(missingRes.ok).toBe(false);
    if (!missingRes.ok) {
      expect(missingRes.statusCode).toBe(404);
      expect(missingRes.error).toBe("记录不存在");
    }
  });

  it("reads removedCount with deletedCount fallback when clearing transfer items and extends wait timeout by 10s", async () => {
    const connection: CustomServerConnection = {
      httpBaseUrl: "http://127.0.0.1:3773",
      bearerToken: "tok",
    };

    const removedRes = await clearMobileFileTransferItems({
      connection,
      scope: "all",
      fetchImpl: vi.fn(async () =>
        makeJsonResponse({ ok: true, version: 9, removedCount: 5, remainingCount: 0 }),
      ) as unknown as typeof fetch,
    });
    expect(removedRes).toEqual({ ok: true, version: 9, deletedCount: 5, remainingCount: 0 });

    const legacyDeletedRes = await clearMobileFileTransferItems({
      connection,
      scope: "expired",
      fetchImpl: vi.fn(async () =>
        makeJsonResponse({ ok: true, version: 10, deletedCount: 3, remainingCount: 2 }),
      ) as unknown as typeof fetch,
    });
    expect(legacyDeletedRes).toEqual({
      ok: true,
      version: 10,
      deletedCount: 3,
      remainingCount: 2,
    });

    vi.useFakeTimers();
    try {
      let observedSignal: AbortSignal | undefined;
      const hungWaitFetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        observedSignal = init?.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) => {
          observedSignal?.addEventListener(
            "abort",
            () => {
              reject(observedSignal?.reason ?? new DOMException("Aborted", "AbortError"));
            },
            { once: true },
          );
        });
      }) as unknown as typeof fetch;

      const waitPromise = waitForMobileFileTransferChange({
        connection,
        sinceVersion: 10,
        timeoutMs: 25_000,
        fetchImpl: hungWaitFetch,
      });

      // Must NOT time out at default 15s or serverTimeoutMs (25s).
      await vi.advanceTimersByTimeAsync(25_000);
      expect(observedSignal?.aborted).toBe(false);

      // Must abort once serverTimeoutMs + 10_000 (35s) elapses.
      await vi.advanceTimersByTimeAsync(10_000);
      const result = await waitPromise;
      expect(observedSignal?.aborted).toBe(true);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.aborted).toBe(true);
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
