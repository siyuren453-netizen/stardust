import { expect, it, vi } from "vite-plus/test";
import { resumableUpload } from "./resumableUpload";
import type { fetchCustomApi } from "./customHttp";
import { uploadMobileFileTransferItem } from "./fileTransfer";

const { fetchUpload, uploadDirect } = vi.hoisted(() => ({
  fetchUpload: vi.fn<typeof fetch>(),
  uploadDirect: vi.fn(),
}));

vi.mock("expo/fetch", () => ({ fetch: fetchUpload }));
vi.mock("expo-sqlite/kv-store", () => ({ default: { getItem: async () => null } }));
vi.mock("expo-file-system", () => ({
  File: class {
    readonly modificationTime = 1;
    createUploadTask = () => ({ uploadAsync: uploadDirect, release: () => {} });
  },
  UploadType: { BINARY_CONTENT: 0 },
}));

function setup() {
  let saved: string | null = null;
  const source = {
    revision: 1,
    get: async () => saved,
    set: async (_key: string, id: string) => {
      saved = id;
    },
    remove: async () => {
      saved = null;
    },
    read: vi.fn(async (offset: number, length: number) =>
      Uint8Array.from({ length }, (_, i) => offset + i),
    ),
  };
  let acknowledged = 0;
  const received: number[] = [];
  const state = () =>
    Response.json({ ok: true, uploadId: "id", chunkSize: 3, uploadedBytes: acknowledged });
  const request = vi.fn<typeof fetchCustomApi>(async ({ method, pathname, headers, body }) => {
    if (pathname.endsWith("/init") || method === "GET") return state();
    if (method === "PUT") {
      const offset = Number(new URLSearchParams(pathname.split("?")[1]).get("offset"));
      expect(new Headers(headers).get("x-upload-offset")).toBe(String(offset));
      expect(offset).toBe(acknowledged);
      const bytes = new Uint8Array(body as unknown as ArrayBuffer);
      received.push(...bytes);
      acknowledged += bytes.length;
      return state();
    }
    return Response.json({ ok: true });
  });
  const controller = new AbortController();
  const input = {
    connection: { httpBaseUrl: "https://host.test" },
    metadata: { name: "movie", sizeBytes: 8 },
    fileUri: "file:///movie",
    signal: controller.signal,
    onProgress: vi.fn(),
  };
  return {
    source,
    request,
    received,
    input,
    controller,
    run: () => resumableUpload(input, source, request),
  };
}
it("sends exact byte ranges and reports server-confirmed progress", async () => {
  const f = setup();
  expect((await f.run())?.ok).toBe(true);
  expect(f.received).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  expect(f.input.onProgress.mock.calls.flat()).toEqual([0, 3, 6, 8]);
  expect(f.request.mock.lastCall?.[0].pathname).toMatch(/\/complete$/);
  expect(await f.source.get()).toBeNull();
});
it("queries the confirmed offset after a lost acknowledgement and survives relaunch", async () => {
  const f = setup();
  const send = f.request.getMockImplementation()!;
  let offline = false;
  f.request.mockImplementation(async (req) => {
    if (offline) throw new Error("offline");
    const res = await send(req);
    if (req.method === "PUT") {
      offline = true;
      throw new Error("lost acknowledgement");
    }
    return res;
  });
  await expect(f.run()).rejects.toThrow("offline");
  expect(await f.source.get()).toBe("id");
  f.request.mockImplementation(send);
  await f.run();
  expect(f.request.mock.calls.map(([r]) => r.method)).toEqual([
    "POST",
    "PUT",
    "GET",
    "GET",
    "PUT",
    "PUT",
    "POST",
  ]);
  expect(f.received).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
});
it("continues automatically when connectivity recovers on the first status query", async () => {
  const f = setup();
  const send = f.request.getMockImplementation()!;
  let lost = false;
  f.request.mockImplementation(async (req) => {
    const response = await send(req);
    if (!lost && req.method === "PUT") {
      lost = true;
      throw new Error("lost");
    }
    return response;
  });
  expect((await f.run())?.ok).toBe(true);
  expect(f.received).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
});
it("cancels the remote session with a fresh signal", async () => {
  const f = setup();
  f.input.onProgress.mockImplementation((offset: number) => {
    if (offset === 3) f.controller.abort();
  });
  await expect(f.run()).rejects.toMatchObject({ aborted: true });
  expect(f.request.mock.lastCall?.[0]).toMatchObject({
    method: "DELETE",
    pathname: "/api/custom/file-transfer/upload/id",
    signal: undefined,
  });
  expect(await f.source.get()).toBeNull();
});
it("targets a custom base path for host directory uploads", async () => {
  const f = setup();
  const base = "/api/custom/file-transfer/host-fs/upload";
  const res = await resumableUpload(
    {
      ...f.input,
      basePath: base,
      metadata: { dir: "D:\\repo", name: "movie", sizeBytes: 8 },
    },
    f.source,
    f.request,
  );
  expect(res?.ok).toBe(true);
  expect(f.request.mock.calls.map(([r]) => r.pathname)).toEqual([
    `${base}/init`,
    `${base}/id/chunk?offset=0`,
    `${base}/id/chunk?offset=3`,
    `${base}/id/chunk?offset=6`,
    `${base}/id/complete`,
  ]);
});
it("selects the legacy transport only for an unsupported init", async () => {
  const f = setup();
  f.request.mockResolvedValueOnce(new Response(null, { status: 404 }));
  expect(await f.run()).toBeNull();
  expect(f.source.read).not.toHaveBeenCalled();
  f.request.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await expect(f.run()).rejects.toMatchObject({ status: 403 });
});

it("falls back to native direct upload when the host lacks the resumable endpoint", async () => {
  const sizeBytes = 9 * 1024 * 1024;
  fetchUpload.mockResolvedValueOnce(new Response(null, { status: 404 }));
  uploadDirect.mockResolvedValueOnce({
    status: 201,
    body: JSON.stringify({
      ok: true,
      version: 7,
      item: {
        id: "file-1",
        name: "video.mp4",
        kind: "file",
        sizeBytes,
        mimeType: "video/mp4",
        isImage: false,
        sourceClient: "android",
        sourceLabel: "Android",
        createdAt: "2026-12-01T00:00:00Z",
        expiresAt: "2026-12-08T00:00:00Z",
      },
    }),
  });

  await expect(
    uploadMobileFileTransferItem({
      connection: { httpBaseUrl: "https://host.test" },
      fileUri: "file:///video.mp4",
      name: "video.mp4",
      sizeBytes,
      sourceClient: "android",
    }),
  ).resolves.toMatchObject({ ok: true, version: 7, item: { id: "file-1" } });
  expect(fetchUpload).toHaveBeenCalledExactlyOnceWith(
    "https://host.test/api/custom/file-transfer/upload/init",
    expect.objectContaining({ method: "POST" }),
  );
  expect(uploadDirect).toHaveBeenCalledOnce();
});
