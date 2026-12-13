import { RelayConnectionTarget, type PreparedConnection } from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { readCustomLocale, syncCustomLocale } from "../i18n/customLocale";
import type { FetchWebCustomApiOptions, WebCustomApiTarget } from "./customHttpClient";

const customApiHarness = vi.hoisted(() => ({
  overrides: null as Partial<FetchWebCustomApiOptions> | null,
  calls: [] as Array<{
    readonly path: string;
    readonly options: FetchWebCustomApiOptions | undefined;
  }>,
}));

vi.mock("./customHttpClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./customHttpClient")>();
  return {
    ...actual,
    resolveWebCustomApiTarget: (id?: EnvironmentId | null) =>
      actual.resolveWebCustomApiTarget(id, customApiHarness.overrides ?? undefined),
    fetchWebCustomApi: vi.fn((path: string, options?: FetchWebCustomApiOptions) => {
      customApiHarness.calls.push({ path, options });
      const mergedOptions: FetchWebCustomApiOptions | undefined = customApiHarness.overrides
        ? {
            ...customApiHarness.overrides,
            ...options,
            ...(customApiHarness.overrides.fetchImpl !== undefined &&
            options?.fetchImpl === undefined
              ? { fetchImpl: customApiHarness.overrides.fetchImpl }
              : {}),
          }
        : options;
      return actual.fetchWebCustomApi(path, mergedOptions);
    }),
  };
});

import {
  DEFAULT_HOST_FS_MAX_UPLOAD_BYTES,
  DEFAULT_MAX_FILE_BYTES,
  buildFileTransferDownloadUrl,
  buildFileTransferTextUrl,
  buildFileTransferUploadUrl,
  buildFileTransferUrl,
  buildHostFsDownloadUrl,
  buildHostFsListUrl,
  createHostFsFolder,
  previewHostFsText,
  renameHostFsEntry,
  searchHostFs,
  buildHostFsRootsUrl,
  buildHostFsUploadUrl,
  detectFileTransferSourceClient,
  downloadFileTransferItem,
  downloadHostFsFile,
  extractClipboardTransferPayload,
  fetchFileTransferItemText,
  formatFileTransferBytes,
  formatFileTransferRemainingExpiry,
  formatFileTransferSourceLabel,
  formatFileTransferTime,
  formatHostFsModifiedTime,
  listFileTransferItems,
  parseSseFrames,
  subscribeFileTransferEvents,
  uploadFileTransferFile,
  uploadHostFsFile,
  type FileTransferConnectionState,
  type FileTransferSseEvent,
} from "./fileTransferClient";

import { __resetDesktopPrimaryAuthForTests } from "../environments/primary/desktopAuth";

const FIXED_NOW_MS = Date.parse("2026-11-29T12:00:00.000Z");

describe("fileTransferClient pure logic", () => {
  describe("detectFileTransferSourceClient", () => {
    it("identifies Windows desktop via desktopBridge platform", () => {
      expect(
        detectFileTransferSourceClient({
          hasDesktopBridge: true,
          desktopPlatform: "win32",
        }),
      ).toBe("windows-desktop");
    });

    it("falls back to userAgent when desktop platform is empty", () => {
      expect(
        detectFileTransferSourceClient({
          hasDesktopBridge: true,
          desktopPlatform: "",
          userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Electron/34.0",
        }),
      ).toBe("windows-desktop");
    });

    it("identifies non-Windows desktop clients", () => {
      expect(
        detectFileTransferSourceClient({
          hasDesktopBridge: true,
          desktopPlatform: "darwin",
        }),
      ).toBe("desktop");
      expect(
        detectFileTransferSourceClient({
          hasDesktopBridge: true,
          desktopPlatform: "linux",
        }),
      ).toBe("desktop");
    });

    it("identifies browser clients when desktopBridge is absent", () => {
      expect(
        detectFileTransferSourceClient({
          hasDesktopBridge: false,
          desktopPlatform: "win32",
        }),
      ).toBe("web");
    });
  });

  describe("formatFileTransferBytes", () => {
    it("formats byte counts across units cleanly", () => {
      expect(formatFileTransferBytes(0)).toBe("0 B");
      expect(formatFileTransferBytes(-12)).toBe("0 B");
      expect(formatFileTransferBytes(512)).toBe("512 B");
      expect(formatFileTransferBytes(1536)).toBe("1.5 KB");
      expect(formatFileTransferBytes(12.5 * 1024 * 1024)).toBe("12.5 MB");
      expect(formatFileTransferBytes(DEFAULT_MAX_FILE_BYTES)).toBe("500 MB");
      expect(formatFileTransferBytes(1.25 * 1024 * 1024 * 1024)).toBe("1.25 GB");
    });
  });

  describe("formatFileTransferRemainingExpiry", () => {
    it("formats expired, soon, hourly, and multi-day labels in zh-CN and en", () => {
      expect(
        formatFileTransferRemainingExpiry("2026-11-29T11:59:00.000Z", FIXED_NOW_MS, "zh-CN"),
      ).toEqual({
        label: "已过期",
        expired: true,
        soon: true,
      });

      expect(
        formatFileTransferRemainingExpiry("2026-11-29T12:03:00.000Z", FIXED_NOW_MS, "zh-CN"),
      ).toEqual({
        label: "即将自动清理",
        expired: false,
        soon: true,
      });

      expect(
        formatFileTransferRemainingExpiry("2026-11-29T12:25:00.000Z", FIXED_NOW_MS, "zh-CN"),
      ).toEqual({
        label: "约 25 分钟后自动清理",
        expired: false,
        soon: true,
      });

      expect(
        formatFileTransferRemainingExpiry("2026-11-29T17:30:00.000Z", FIXED_NOW_MS, "zh-CN"),
      ).toEqual({
        label: "约 6 小时后自动清理",
        expired: false,
        soon: true,
      });

      expect(
        formatFileTransferRemainingExpiry("2026-12-05T15:00:00.000Z", FIXED_NOW_MS, "zh-CN"),
      ).toEqual({
        label: "6 天后自动清理",
        expired: false,
        soon: false,
      });

      expect(
        formatFileTransferRemainingExpiry("2026-12-05T15:00:00.000Z", FIXED_NOW_MS, "en"),
      ).toEqual({
        label: "Expires in 6d",
        expired: false,
        soon: false,
      });

      expect(formatFileTransferRemainingExpiry("not-a-date", FIXED_NOW_MS, "zh-CN")).toEqual({
        label: "",
        expired: false,
        soon: false,
      });
    });
  });

  describe("formatFileTransferTime & formatFileTransferSourceLabel", () => {
    it("formats relative times and source labels", () => {
      expect(formatFileTransferTime("2026-11-29T11:59:40.000Z", FIXED_NOW_MS, "zh-CN")).toBe(
        "刚刚",
      );
      expect(formatFileTransferTime("2026-11-29T11:42:00.000Z", FIXED_NOW_MS, "zh-CN")).toBe(
        "18 分钟前",
      );
      expect(formatFileTransferTime("2026-11-29T08:00:00.000Z", FIXED_NOW_MS, "zh-CN")).toBe(
        "4 小时前",
      );
      expect(formatFileTransferTime("2026-11-27T08:00:00.000Z", FIXED_NOW_MS, "zh-CN")).toMatch(
        /^\d{2}-\d{2} \d{2}:\d{2}$/,
      );

      expect(formatFileTransferSourceLabel("windows-desktop", "", "zh-CN")).toBe("Windows 桌面");
      expect(formatFileTransferSourceLabel("web", "", "zh-CN")).toBe("网页端");
      expect(formatFileTransferSourceLabel("ios", "", "zh-CN")).toBe("iPhone");
      expect(formatFileTransferSourceLabel("android", "", "zh-CN")).toBe("Android");
      expect(formatFileTransferSourceLabel("unknown", "iPad Safari", "zh-CN")).toBe("iPad Safari");
      expect(formatFileTransferSourceLabel("unknown", "", "zh-CN")).toBe("其他设备");
    });
  });

  describe("URL builders", () => {
    it("builds upload and download URLs with encoded parameters and base URL resolution", () => {
      expect(buildFileTransferUrl("/api/custom/file-transfer/items", "http://127.0.0.1:3773")).toBe(
        "http://127.0.0.1:3773/api/custom/file-transfer/items",
      );

      const uploadUrl = buildFileTransferUploadUrl({
        fileName: "测试 报告#1.pdf",
        mimeType: "application/pdf",
        sourceClient: "windows-desktop",
        httpBaseUrl: "https://example.test:8443/prefix/",
      });
      const parsed = new URL(uploadUrl);
      expect(parsed.origin).toBe("https://example.test:8443");
      expect(parsed.pathname).toBe("/api/custom/file-transfer/upload");
      expect(parsed.searchParams.get("name")).toBe("测试 报告#1.pdf");
      expect(parsed.searchParams.get("sourceClient")).toBe("windows-desktop");
      expect(parsed.searchParams.get("mimeType")).toBe("application/pdf");

      expect(buildFileTransferDownloadUrl("item/1", { inline: true })).toBe(
        "/api/custom/file-transfer/items/item%2F1/download?inline=1",
      );
      expect(
        buildFileTransferDownloadUrl("item-2", {
          ticket: "tok_abc123",
          httpBaseUrl: "http://127.0.0.1:3773",
        }),
      ).toBe(
        "http://127.0.0.1:3773/api/custom/file-transfer/items/item-2/download?ticket=tok_abc123",
      );
      expect(buildFileTransferTextUrl("item-2", { httpBaseUrl: "http://127.0.0.1:3773" })).toBe(
        "http://127.0.0.1:3773/api/custom/file-transfer/items/item-2/text",
      );
    });
  });

  describe("parseSseFrames", () => {
    it("parses complete frames, ignores comments, joins multi-line data, and preserves partial carry", () => {
      const first = parseSseFrames(
        ': keep-alive\r\n\r\nevent: ready\r\ndata: {"version":3}\r\n\r\nevent: change\nid: 4\ndata: {"version":',
      );
      expect(first.events).toEqual([{ event: "ready", data: '{"version":3}' }]);
      expect(first.rest).toBe('event: change\nid: 4\ndata: {"version":');

      const second = parseSseFrames("4}\ndata: extra\n\n", first.rest);
      expect(second.events).toEqual([
        {
          event: "change",
          id: "4",
          data: '{"version":4}\nextra',
        },
      ]);
      expect(second.rest).toBe("");
    });
  });

  describe("extractClipboardTransferPayload", () => {
    it("deduplicates clipboard files, renames generic screenshots, and reads plain text", () => {
      const screenshot = new File(["png-bytes"], "image.png", {
        type: "image/png",
        lastModified: FIXED_NOW_MS,
      });
      const documentFile = new File(["hello"], "notes.txt", {
        type: "text/plain",
        lastModified: FIXED_NOW_MS,
      });

      const payload = extractClipboardTransferPayload(
        {
          items: [
            { kind: "file", type: "image/png", getAsFile: () => screenshot },
            { kind: "string", type: "text/plain", getAsFile: () => null },
          ],
          files: [screenshot, documentFile],
          getData: (format) => (format === "text/plain" ? "copied snippet" : ""),
        },
        FIXED_NOW_MS,
      );

      expect(payload.text).toBe("copied snippet");
      expect(payload.files).toHaveLength(2);
      expect(payload.files[0]?.name).toMatch(/^screenshot-\d{8}-\d{6}\.png$/);
      expect(payload.files[1]?.name).toBe("notes.txt");
    });

    it("handles null clipboard data safely", () => {
      expect(extractClipboardTransferPayload(null, FIXED_NOW_MS)).toEqual({
        files: [],
        text: "",
      });
    });
  });

  describe("uploadFileTransferFile pre-flight size check", () => {
    it("rejects files larger than maxFileBytes before making any network request", async () => {
      const oversized = new File(["1234567890"], "huge.bin", { type: "application/octet-stream" });
      const handle = uploadFileTransferFile(oversized, { maxFileBytes: 5 });
      const result = await handle.promise;
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.status).toBe(413);
        expect(result.error).toContain("huge.bin");
      }
    });
  });

  describe("host-fs client URL builders, formatting, and upload cap", () => {
    it("builds host-fs roots, list, download, and upload URLs with encoded query params", () => {
      expect(buildHostFsRootsUrl({ httpBaseUrl: "http://127.0.0.1:3773" })).toBe(
        "http://127.0.0.1:3773/api/custom/file-transfer/host-fs/roots",
      );

      const listUrl = buildHostFsListUrl({
        path: "C:\\Users\\HP\\Downloads",
        q: "ipa",
        sort: "mtime",
        cursor: "next-page",
        httpBaseUrl: "https://desktop.example.test",
      });
      const parsedList = new URL(listUrl);
      expect(parsedList.pathname).toBe("/api/custom/file-transfer/host-fs/list");
      expect(parsedList.searchParams.get("path")).toBe("C:\\Users\\HP\\Downloads");
      expect(parsedList.searchParams.get("q")).toBe("ipa");
      expect(parsedList.searchParams.get("sort")).toBe("mtime");
      expect(parsedList.searchParams.get("cursor")).toBe("next-page");

      const downloadUrl = buildHostFsDownloadUrl("C:\\Users\\HP\\Downloads\\微光.ipa", {
        inline: true,
        ticket: "host_tok_1",
        httpBaseUrl: "https://desktop.example.test",
      });
      const parsedDownload = new URL(downloadUrl);
      expect(parsedDownload.pathname).toBe("/api/custom/file-transfer/host-fs/download");
      expect(parsedDownload.searchParams.get("path")).toBe("C:\\Users\\HP\\Downloads\\微光.ipa");
      expect(parsedDownload.searchParams.get("inline")).toBe("1");
      expect(parsedDownload.searchParams.get("ticket")).toBe("host_tok_1");

      const uploadUrl = buildHostFsUploadUrl({
        dir: "D:\\文档",
        fileName: "报告 (1).pdf",
        httpBaseUrl: "https://desktop.example.test",
      });
      const parsedUpload = new URL(uploadUrl);
      expect(parsedUpload.pathname).toBe("/api/custom/file-transfer/host-fs/upload");
      expect(parsedUpload.searchParams.get("dir")).toBe("D:\\文档");
      expect(parsedUpload.searchParams.get("name")).toBe("报告 (1).pdf");
    });

    it("formats host-fs modified timestamps and enforces pre-flight max upload cap", async () => {
      expect(formatHostFsModifiedTime(0, FIXED_NOW_MS, "zh-CN")).toBe("");
      expect(formatHostFsModifiedTime(FIXED_NOW_MS - 30_000, FIXED_NOW_MS, "zh-CN")).toBe("刚刚");
      expect(DEFAULT_HOST_FS_MAX_UPLOAD_BYTES).toBe(2 * 1024 * 1024 * 1024);

      const oversized = new File(["1234567890"], "big.ipa", {
        type: "application/octet-stream",
      });
      const handle = uploadHostFsFile(oversized, {
        dir: "C:\\Users\\HP\\Downloads",
        maxFileBytes: 4,
      });
      const result = await handle.promise;
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.status).toBe(413);
        expect(result.error).toContain("big.ipa");
      }
    });
  });

  describe("ticketed streaming downloads & on-demand full text loading", () => {
    const originalWindow = globalThis.window;
    const originalDocument = globalThis.document;
    const originalFetch = globalThis.fetch;

    afterEach(() => {
      __resetDesktopPrimaryAuthForTests();
      vi.restoreAllMocks();
      Object.defineProperty(globalThis, "window", {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, "document", {
        value: originalDocument,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, "fetch", {
        value: originalFetch,
        configurable: true,
        writable: true,
      });
    });

    function installMockDomAndDesktopBridge(options?: { readonly showSaveFilePicker?: unknown }) {
      const clickedAnchors: Array<{ readonly href: string; readonly download: string }> = [];
      const mockDocument = {
        createElement: () => {
          const anchor = {
            href: "",
            download: "",
            rel: "",
            style: { display: "" },
            click: () => {
              clickedAnchors.push({ href: anchor.href, download: anchor.download });
            },
            remove: () => {},
          };
          return anchor;
        },
        body: {
          appendChild: () => {},
        },
      };
      const mockWindow = {
        location: { href: "http://127.0.0.1:3773/" },
        desktopBridge: {
          getClientPlatform: () => "win32",
          getLocalEnvironmentBearerToken: async () => "desktop-bearer-token",
        },
        ...(options?.showSaveFilePicker !== undefined
          ? { showSaveFilePicker: options.showSaveFilePicker }
          : {}),
      };
      Object.defineProperty(globalThis, "document", {
        value: mockDocument,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, "window", {
        value: mockWindow,
        configurable: true,
        writable: true,
      });
      return { clickedAnchors };
    }

    it("downloads >50MB desktop dropbox files via short-lived ticket without Blob buffering or 50MB refusal", async () => {
      const { clickedAnchors } = installMockDomAndDesktopBridge();
      const fetchCalls: Array<{
        readonly url: string;
        readonly method: string;
        readonly body?: string;
      }> = [];

      Object.defineProperty(globalThis, "fetch", {
        value: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = typeof input === "string" ? input : input.toString();
          fetchCalls.push({
            url,
            method: init?.method ?? "GET",
            ...(typeof init?.body === "string" ? { body: init.body } : {}),
          });
          return new Response(
            JSON.stringify({
              ok: true,
              ticket: "dropbox-ticket-xyz",
              downloadUrl:
                "/api/custom/file-transfer/items/11111111-2222-4333-8444-555555555555/download?ticket=dropbox-ticket-xyz",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }),
        configurable: true,
        writable: true,
      });

      const result = await downloadFileTransferItem({
        id: "11111111-2222-4333-8444-555555555555",
        kind: "file",
        name: "huge-installer.exe",
        mimeType: "application/octet-stream",
        sizeBytes: 320 * 1024 * 1024,
        isImage: false,
        sourceClient: "windows-desktop",
        sourceLabel: "Windows 桌面",
        createdAt: "2026-11-29T12:00:00.000Z",
        expiresAt: "2026-12-06T12:00:00.000Z",
      });

      expect(result).toEqual({ ok: true });
      expect(fetchCalls).toHaveLength(1);
      expect(fetchCalls[0]?.url).toBe("/api/custom/file-transfer/download-ticket");
      expect(fetchCalls[0]?.method).toBe("POST");
      expect(JSON.parse(fetchCalls[0]?.body ?? "{}")).toEqual({
        kind: "dropbox",
        itemId: "11111111-2222-4333-8444-555555555555",
      });
      expect(clickedAnchors).toEqual([
        {
          href: "/api/custom/file-transfer/items/11111111-2222-4333-8444-555555555555/download?ticket=dropbox-ticket-xyz",
          download: "huge-installer.exe",
        },
      ]);
    });

    it("downloads host-fs files via ticketed native stream when showSaveFilePicker is unavailable, and streams to disk when picker is available", async () => {
      const { clickedAnchors } = installMockDomAndDesktopBridge();

      Object.defineProperty(globalThis, "fetch", {
        value: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = typeof input === "string" ? input : input.toString();
          expect(url).toBe("/api/custom/file-transfer/download-ticket");
          expect(init?.method).toBe("POST");
          expect(JSON.parse(String(init?.body ?? "{}"))).toEqual({
            kind: "host-fs",
            path: "D:\\Videos\\demo.mp4",
          });
          return new Response(
            JSON.stringify({
              ok: true,
              ticket: "host-ticket-999",
              downloadUrl:
                "/api/custom/file-transfer/host-fs/download?path=D%3A%5CVideos%5Cdemo.mp4&ticket=host-ticket-999",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }),
        configurable: true,
        writable: true,
      });

      const nativeHandle = downloadHostFsFile({
        path: "D:\\Videos\\demo.mp4",
        name: "demo.mp4",
        size: 800 * 1024 * 1024,
      });
      expect(await nativeHandle.promise).toEqual({ ok: true });
      expect(clickedAnchors).toEqual([
        {
          href: "/api/custom/file-transfer/host-fs/download?path=D%3A%5CVideos%5Cdemo.mp4&ticket=host-ticket-999",
          download: "demo.mp4",
        },
      ]);

      // When showSaveFilePicker is available for >=256MB files, stream directly to writable with progress.
      const writtenChunks: Uint8Array[] = [];
      let closed = false;
      installMockDomAndDesktopBridge({
        showSaveFilePicker: async () => ({
          createWritable: async () => ({
            write: async (chunk: Uint8Array) => {
              writtenChunks.push(chunk);
            },
            close: async () => {
              closed = true;
            },
            abort: async () => {},
          }),
        }),
      });
      Object.defineProperty(globalThis, "fetch", {
        value: vi.fn(async () => {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new Uint8Array([1, 2, 3, 4]));
              controller.enqueue(new Uint8Array([5, 6]));
              controller.close();
            },
          });
          return new Response(stream, {
            status: 200,
            headers: { "content-length": "6" },
          });
        }),
        configurable: true,
        writable: true,
      });

      const progressUpdates: number[] = [];
      const pickerHandle = downloadHostFsFile(
        {
          path: "D:\\Videos\\large.iso",
          name: "large.iso",
          size: 300 * 1024 * 1024,
        },
        {
          onProgress: (p) => {
            progressUpdates.push(p.loaded);
          },
        },
      );
      expect(await pickerHandle.promise).toEqual({ ok: true });
      expect(closed).toBe(true);
      expect(writtenChunks.map((c) => c.byteLength)).toEqual([4, 2]);
      expect(progressUpdates).toEqual([4, 6]);
    });

    it("parses split long text metadata in listFileTransferItems and fetches full text via fetchFileTransferItemText", async () => {
      installMockDomAndDesktopBridge();
      Object.defineProperty(globalThis, "fetch", {
        value: vi.fn(async (input: RequestInfo | URL) => {
          const url = typeof input === "string" ? input : input.toString();
          if (url.endsWith("/items")) {
            return new Response(
              JSON.stringify({
                ok: true,
                version: 5,
                retentionDays: 7,
                maxFileBytes: DEFAULT_MAX_FILE_BYTES,
                items: [
                  {
                    id: "aaaaaaaa-bbbb-4ccc-9ddd-eeeeeeeeeeee",
                    kind: "text",
                    name: "长日志",
                    mimeType: "text/plain; charset=utf-8",
                    sizeBytes: 12_345,
                    textPreview: "前 240 字预览…",
                    textSizeBytes: 12_345,
                    hasFullText: true,
                    isImage: false,
                    sourceClient: "ios",
                    sourceLabel: "iPhone",
                    createdAt: "2026-11-29T12:00:00.000Z",
                    expiresAt: "2026-12-06T12:00:00.000Z",
                  },
                ],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response(
            JSON.stringify({
              ok: true,
              id: "aaaaaaaa-bbbb-4ccc-9ddd-eeeeeeeeeeee",
              name: "长日志",
              textContent: "完整长正文内容",
              textSizeBytes: 21,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }),
        configurable: true,
        writable: true,
      });

      const listResult = await listFileTransferItems();
      expect(listResult.ok).toBe(true);
      if (listResult.ok) {
        const item = listResult.data.items[0]!;
        expect(item.textContent).toBeUndefined();
        expect(item.textPreview).toBe("前 240 字预览…");
        expect(item.textSizeBytes).toBe(12_345);
        expect(item.hasFullText).toBe(true);
      }

      const fullTextResult = await fetchFileTransferItemText(
        "aaaaaaaa-bbbb-4ccc-9ddd-eeeeeeeeeeee",
      );
      expect(fullTextResult).toEqual({
        ok: true,
        id: "aaaaaaaa-bbbb-4ccc-9ddd-eeeeeeeeeeee",
        textContent: "完整长正文内容",
        textSizeBytes: 21,
      });
    });
  });

  describe("DPoP auth unification via fetchWebCustomApi & SSE 401/403 pause/recovery", () => {
    const ENV_PRIMARY = EnvironmentId.make("env-ft-primary");
    const ENV_RELAY = EnvironmentId.make("env-ft-relay");
    const unsubscribers: Array<() => void> = [];
    const openStreams: Array<{ close: () => void }> = [];
    let initialLocale = "en";

    function makeRelayConnection(accessToken = "dpop-ft-token-1"): PreparedConnection {
      return {
        environmentId: ENV_RELAY,
        label: "Remote FileTransfer Host",
        httpBaseUrl: "https://env-ft-relay.connect.t3.codes",
        socketUrl: "wss://env-ft-relay.connect.t3.codes/ws",
        httpAuthorization: {
          _tag: "Dpop",
          accessToken,
          expiresAtEpochMs: Date.parse("2026-12-31T00:00:00.000Z"),
        },
        target: new RelayConnectionTarget({
          environmentId: ENV_RELAY,
          label: "Remote FileTransfer Host",
        }),
      };
    }

    function installMockVisibilityDocument(initialState: DocumentVisibilityState = "visible") {
      let visibilityState: DocumentVisibilityState = initialState;
      const listeners = new Set<() => void>();
      vi.stubGlobal("document", {
        get visibilityState() {
          return visibilityState;
        },
        addEventListener(type: string, listener: () => void) {
          if (type === "visibilitychange") listeners.add(listener);
        },
        removeEventListener(type: string, listener: () => void) {
          if (type === "visibilitychange") listeners.delete(listener);
        },
      });
      return {
        setVisibilityState(next: DocumentVisibilityState) {
          visibilityState = next;
        },
        dispatchVisibilityChange() {
          for (const listener of Array.from(listeners)) {
            listener();
          }
        },
      };
    }

    function createSseResponse(frames: readonly string[]) {
      const encoder = new TextEncoder();
      let streamController!: ReadableStreamDefaultController<Uint8Array>;
      let closed = false;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller;
          for (const frame of frames) {
            controller.enqueue(encoder.encode(frame));
          }
        },
        cancel() {
          closed = true;
        },
      });
      return {
        response: new Response(stream, {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        }),
        close() {
          if (!closed) {
            closed = true;
            streamController.close();
          }
        },
      };
    }

    async function flushMicrotasks(rounds = 40): Promise<void> {
      for (let index = 0; index < rounds; index += 1) {
        await Promise.resolve();
      }
    }

    beforeEach(() => {
      initialLocale = readCustomLocale();
      syncCustomLocale("zh-CN");
      customApiHarness.overrides = null;
      customApiHarness.calls = [];
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-11-30T00:00:00.000Z"));
    });

    afterEach(() => {
      for (const unsubscribe of unsubscribers.splice(0)) {
        unsubscribe();
      }
      for (const stream of openStreams.splice(0)) {
        stream.close();
      }
      syncCustomLocale(initialLocale);
      customApiHarness.overrides = null;
      customApiHarness.calls = [];
      vi.useRealTimers();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it("retries listFileTransferItems once after refreshing an expired DPoP token via fetchWebCustomApi", async () => {
      const seenAuth: Array<string | undefined> = [];
      const fetchSpy = vi.fn<typeof fetch>(async (_input, init) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        seenAuth.push(headers.Authorization);
        if (seenAuth.length === 1) {
          return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
        }
        return new Response(
          JSON.stringify({
            ok: true,
            version: 3,
            retentionDays: 7,
            maxFileBytes: DEFAULT_MAX_FILE_BYTES,
            items: [],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      });
      const refreshSpy = vi.fn(
        async (target: WebCustomApiTarget, rejected?: string): Promise<WebCustomApiTarget> => {
          expect(rejected).toBe("dpop-ft-token-1");
          return {
            ...target,
            httpAuthorization: {
              _tag: "Dpop",
              accessToken: "dpop-ft-token-2",
              expiresAtEpochMs: Date.parse("2026-12-31T01:00:00.000Z"),
            },
          };
        },
      );

      customApiHarness.overrides = {
        fetchImpl: fetchSpy,
        nowMs: () => Date.parse("2026-11-30T00:00:00.000Z"),
        readPrimaryEnvId: () => ENV_PRIMARY,
        readConnection: (id) => (id === ENV_RELAY ? makeRelayConnection() : null),
        createDpopProof: async ({ method, url, accessToken }) => `${method}:${url}:${accessToken}`,
        refreshDpopTarget: refreshSpy,
      };

      const result = await listFileTransferItems({ environmentId: ENV_RELAY });
      expect(result.ok).toBe(true);
      expect(refreshSpy).toHaveBeenCalledTimes(1);
      expect(seenAuth).toEqual(["DPoP dpop-ft-token-1", "DPoP dpop-ft-token-2"]);
    });

    it("routes XHR file uploads through fetchWebCustomApi and retries once on DPoP 401", async () => {
      const xhrRequests: Array<{
        readonly auth: string | undefined;
        readonly dpop: string | undefined;
      }> = [];

      class MockXMLHttpRequest {
        status = 0;
        responseText = "";
        withCredentials = false;
        upload: { onprogress: ((event: ProgressEvent) => void) | null } = { onprogress: null };
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        onabort: (() => void) | null = null;
        private headers: Record<string, string> = {};

        open() {}
        setRequestHeader(name: string, value: string) {
          this.headers[name] = value;
        }
        getResponseHeader(name: string) {
          return name.toLowerCase() === "content-type" ? "application/json" : null;
        }
        abort() {
          this.onabort?.();
        }
        send() {
          xhrRequests.push({ auth: this.headers.Authorization, dpop: this.headers.DPoP });
          if (xhrRequests.length === 1) {
            this.status = 401;
            this.responseText = JSON.stringify({ error: "Unauthorized" });
            this.onload?.();
            return;
          }
          this.upload.onprogress?.({
            lengthComputable: true,
            loaded: 4,
            total: 4,
          } as ProgressEvent);
          this.status = 200;
          this.responseText = JSON.stringify({
            ok: true,
            version: 9,
            item: {
              id: "item-uploaded-1",
              kind: "file",
              name: "note.txt",
              mimeType: "text/plain",
              sizeBytes: 4,
              isImage: false,
              sourceClient: "web",
              sourceLabel: "网页端",
              createdAt: "2026-11-30T00:00:00.000Z",
              expiresAt: "2026-12-07T00:00:00.000Z",
            },
          });
          this.onload?.();
        }
      }

      vi.stubGlobal("XMLHttpRequest", MockXMLHttpRequest);

      const refreshSpy = vi.fn(async (target: WebCustomApiTarget) => ({
        ...target,
        httpAuthorization: {
          _tag: "Dpop" as const,
          accessToken: "dpop-ft-token-2",
          expiresAtEpochMs: Date.parse("2026-12-31T01:00:00.000Z"),
        },
      }));

      customApiHarness.overrides = {
        nowMs: () => Date.parse("2026-11-30T00:00:00.000Z"),
        readPrimaryEnvId: () => ENV_PRIMARY,
        readConnection: (id) => (id === ENV_RELAY ? makeRelayConnection() : null),
        createDpopProof: async ({ accessToken }) => `proof:${accessToken}`,
        refreshDpopTarget: refreshSpy,
      };

      const seenPercents: number[] = [];
      const handle = uploadFileTransferFile(
        new File(["test"], "note.txt", { type: "text/plain" }),
        {
          environmentId: ENV_RELAY,
          sourceClient: "web",
          onProgress: (p) => seenPercents.push(p.percent),
        },
      );

      const result = await handle.promise;
      expect(result.ok).toBe(true);
      expect(refreshSpy).toHaveBeenCalledTimes(1);
      expect(xhrRequests).toEqual([
        { auth: "DPoP dpop-ft-token-1", dpop: "proof:dpop-ft-token-1" },
        { auth: "DPoP dpop-ft-token-2", dpop: "proof:dpop-ft-token-2" },
      ]);
      expect(seenPercents).toContain(100);
    });

    it("pauses file-transfer SSE on 401/403 without reconnect storms and resumes after auth recovery", async () => {
      installMockVisibilityDocument("visible");
      let authorized = false;

      const fetchSpy = vi.fn<typeof fetch>(async (input) => {
        const url = String(input);
        if (url.includes("/events")) {
          if (!authorized) {
            return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
          }
          const stream = createSseResponse([
            'event: file-transfer\ndata: {"topic":"file-transfer","kind":"snapshot","payload":{"version":11},"timestamp":1}\n\n',
          ]);
          openStreams.push(stream);
          return stream.response;
        }
        return new Response(
          JSON.stringify({
            ok: true,
            version: 11,
            retentionDays: 7,
            maxFileBytes: DEFAULT_MAX_FILE_BYTES,
            items: [],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      });

      const refreshSpy = vi.fn(async (target: WebCustomApiTarget) => ({
        ...target,
        httpAuthorization: {
          _tag: "Dpop" as const,
          accessToken: "dpop-ft-token-2",
          expiresAtEpochMs: Date.parse("2026-12-31T01:00:00.000Z"),
        },
      }));

      customApiHarness.overrides = {
        fetchImpl: fetchSpy,
        nowMs: () => Date.parse("2026-11-30T00:00:00.000Z"),
        readPrimaryEnvId: () => ENV_PRIMARY,
        readConnection: (id) => (id === ENV_RELAY ? makeRelayConnection() : null),
        createDpopProof: async ({ accessToken }) => `proof:${accessToken}`,
        refreshDpopTarget: refreshSpy,
      };

      const states: FileTransferConnectionState[] = [];
      const errors: string[] = [];
      const events: FileTransferSseEvent[] = [];

      unsubscribers.push(
        subscribeFileTransferEvents({
          environmentId: ENV_RELAY,
          onStateChange: (state) => states.push(state),
          onError: (msg) => errors.push(msg),
          onChange: (event) => events.push(event),
        }),
      );

      await flushMicrotasks();

      // 1 initial SSE + 1 DPoP refresh retry = 2 fetches, then immediately paused (no reconnect loop).
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(states).toEqual(["paused"]);
      expect(errors).toEqual(["当前连接鉴权已失效，请重新连接后再试。"]);

      // Advancing 60s must NOT trigger any reconnect attempts.
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      // Once auth recovers and a manual list fetch succeeds, the paused SSE subscription resumes automatically.
      authorized = true;
      const listRes = await listFileTransferItems({ environmentId: ENV_RELAY });
      expect(listRes.ok).toBe(true);
      await flushMicrotasks();

      expect(states.at(-1)).toBe("connected");
      expect(events).toHaveLength(1);
      expect(events[0]?.version).toBe(11);
    });
  });

  describe("host-fs preview, recursive search, mkdir, and rename", () => {
    afterEach(() => {
      customApiHarness.overrides = null;
      customApiHarness.calls.length = 0;
      vi.unstubAllGlobals();
    });

    it("calls preview, recursive search, mkdir, and rename endpoints with expected contracts", async () => {
      const fetchSpy = vi.fn<typeof fetch>(async (input, init) => {
        const url = new URL(
          typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url,
          "http://127.0.0.1:3773",
        );
        if (url.pathname === "/api/custom/file-transfer/host-fs/preview") {
          expect(url.searchParams.get("path")).toBe("D:\\repo\\README.md");
          expect(url.searchParams.get("mode")).toBe("text");
          return Response.json({
            ok: true,
            kind: "text",
            content: "# Glimmer",
            truncated: false,
            sizeBytes: 9,
            mimeType: "text/markdown",
          });
        }
        if (url.pathname === "/api/custom/file-transfer/host-fs/search") {
          expect(url.searchParams.get("root")).toBe("D:\\repo");
          expect(url.searchParams.get("q")).toBe("readme");
          expect(url.searchParams.get("recursive")).toBe("1");
          return Response.json({
            ok: true,
            root: "D:\\repo",
            q: "readme",
            recursive: true,
            truncated: false,
            entries: [
              {
                name: "README.md",
                path: "D:\\repo\\docs\\README.md",
                relativePath: "docs/README.md",
                kind: "file",
                size: 9,
                modifiedAtMs: 1_700_000_000_000,
                extension: ".md",
                isImage: false,
              },
            ],
          });
        }
        if (url.pathname === "/api/custom/file-transfer/host-fs/mkdir") {
          expect(init?.method).toBe("POST");
          expect(JSON.parse(String(init?.body))).toEqual({
            parentPath: "D:\\repo",
            name: "reports",
          });
          return Response.json(
            {
              ok: true,
              entry: {
                name: "reports",
                path: "D:\\repo\\reports",
                kind: "directory",
                size: 0,
                modifiedAtMs: 1_700_000_000_000,
                extension: "",
                isImage: false,
              },
            },
            { status: 201 },
          );
        }
        if (url.pathname === "/api/custom/file-transfer/host-fs/rename") {
          expect(init?.method).toBe("POST");
          expect(JSON.parse(String(init?.body))).toEqual({
            path: "D:\\repo\\README.md",
            newName: "GUIDE.md",
          });
          return Response.json({
            ok: true,
            entry: {
              name: "GUIDE.md",
              path: "D:\\repo\\GUIDE.md",
              kind: "file",
              size: 9,
              modifiedAtMs: 1_700_000_000_000,
              extension: ".md",
              isImage: false,
            },
          });
        }
        return new Response(null, { status: 404 });
      });

      customApiHarness.overrides = {
        fetchImpl: fetchSpy,
        readPrimaryEnvId: () => EnvironmentId.make("env-primary"),
        readConnection: () => null,
      };
      vi.stubGlobal("window", {
        location: { href: "http://127.0.0.1:3773/" },
      });

      const previewRes = await previewHostFsText({
        path: "D:\\repo\\README.md",
      });
      expect(previewRes.ok).toBe(true);
      if (previewRes.ok) {
        expect(previewRes.data.content).toBe("# Glimmer");
        expect(previewRes.data.truncated).toBe(false);
      }

      const searchRes = await searchHostFs({
        root: "D:\\repo",
        q: "readme",
        recursive: true,
      });
      expect(searchRes.ok).toBe(true);
      if (searchRes.ok) {
        expect(searchRes.data.entries).toHaveLength(1);
        expect(searchRes.data.entries[0]?.relativePath).toBe("docs/README.md");
      }

      const mkdirRes = await createHostFsFolder({
        parentPath: "D:\\repo",
        name: "reports",
      });
      expect(mkdirRes.ok).toBe(true);
      if (mkdirRes.ok) {
        expect(mkdirRes.entry.name).toBe("reports");
      }

      const renameRes = await renameHostFsEntry({
        path: "D:\\repo\\README.md",
        newName: "GUIDE.md",
      });
      expect(renameRes.ok).toBe(true);
      if (renameRes.ok) {
        expect(renameRes.entry.name).toBe("GUIDE.md");
      }
    });

    it("filters common build artifact directories from host search results", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          Response.json({
            ok: true,
            truncated: false,
            scannedCount: 6,
            entries: [
              {
                name: "index.ts",
                path: "D:\\repo\\src\\index.ts",
                relativePath: "src/index.ts",
                kind: "file",
                size: 120,
                mtimeMs: 1_700_000_000_000,
                extension: ".ts",
                isHidden: false,
              },
              {
                name: "index.js",
                path: "D:\\repo\\node_modules\\pkg\\index.js",
                relativePath: "node_modules/pkg/index.js",
                kind: "file",
                size: 120,
                mtimeMs: 1_700_000_000_000,
                extension: ".js",
                isHidden: false,
              },
              {
                name: "index.js",
                path: "D:\\repo\\dist\\index.js",
                relativePath: "dist/index.js",
                kind: "file",
                size: 120,
                mtimeMs: 1_700_000_000_000,
                extension: ".js",
                isHidden: false,
              },
              {
                name: "config",
                path: "D:\\repo\\.git\\config",
                relativePath: ".git/config",
                kind: "file",
                size: 120,
                mtimeMs: 1_700_000_000_000,
                extension: "",
                isHidden: true,
              },
              {
                name: "app.rlib",
                path: "D:\\repo\\target\\debug\\app.rlib",
                relativePath: "target/debug/app.rlib",
                kind: "file",
                size: 120,
                mtimeMs: 1_700_000_000_000,
                extension: ".rlib",
                isHidden: false,
              },
              {
                name: "chunk.js",
                path: "D:\\repo\\.next\\static\\chunk.js",
                relativePath: ".next/static/chunk.js",
                kind: "file",
                size: 120,
                mtimeMs: 1_700_000_000_000,
                extension: ".js",
                isHidden: true,
              },
            ],
          }),
        ),
      );

      const result = await searchHostFs({ root: "D:\\repo", q: "index", recursive: true });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.data.entries.map((entry) => entry.relativePath)).toEqual(["src/index.ts"]);
      }
    });
  });

  describe("resumable chunked uploads", () => {
    const HOST_FS_BASE = "/api/custom/file-transfer/host-fs";
    const CHUNK_BYTES = 4 * 1024 * 1024;
    const RESUMABLE_SIZE = 9 * 1024 * 1024;

    const progressBody = (
      uploadId: string,
      sizeBytes: number,
      uploadedBytes: number,
      chunkSize = CHUNK_BYTES,
    ) => ({
      uploadId,
      chunkSize,
      sizeBytes,
      uploadedBytes,
      expiresAt: "2026-12-31T00:00:00.000Z",
      complete: uploadedBytes === sizeBytes,
    });

    const entryBody = (name: string, path: string, size: number) => ({
      ok: true,
      entry: { name, path, kind: "file", size, mtimeMs: 1_700_000_000_000, isImage: false },
    });

    type XhrRequest = {
      readonly method: string;
      readonly url: string;
      readonly headers: Record<string, string>;
      readonly bodySize: number;
    };

    const xhrState = {
      requests: [] as XhrRequest[],
      responder: (_request: XhrRequest, _xhr: MockXMLHttpRequest) => {},
    };

    class MockXMLHttpRequest {
      state = xhrState;
      status = 0;
      responseText = "";
      withCredentials = false;
      upload: { onprogress: ((event: ProgressEvent) => void) | null } = { onprogress: null };
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      private method = "";
      private url = "";
      private reqHeaders: Record<string, string> = {};

      open(method: string, url: string) {
        this.method = method;
        this.url = url;
      }
      setRequestHeader(name: string, value: string) {
        this.reqHeaders[name] = value;
      }
      getResponseHeader(name: string) {
        return name.toLowerCase() === "content-type" ? "application/json" : null;
      }
      abort() {
        this.onabort?.();
      }
      send(body?: unknown) {
        const request: XhrRequest = {
          method: this.method,
          url: this.url,
          headers: { ...this.reqHeaders },
          bodySize: body instanceof Blob ? body.size : 0,
        };
        this.state.requests.push(request);
        this.state.responder(request, this);
      }
    }

    function installPrimaryTarget(fetchSpy: typeof fetch) {
      customApiHarness.overrides = {
        fetchImpl: fetchSpy,
        readPrimaryEnvId: () => EnvironmentId.make("env-primary"),
        readConnection: () => null,
      };
      vi.stubGlobal("window", { location: { href: "http://127.0.0.1:3773/" } });
      xhrState.requests = [];
      vi.stubGlobal("XMLHttpRequest", MockXMLHttpRequest);
    }

    function respondChunk(request: XhrRequest, xhr: MockXMLHttpRequest, sizeBytes: number) {
      const offset = Number(new URL(request.url, "http://127.0.0.1").searchParams.get("offset"));
      xhr.upload.onprogress?.({
        lengthComputable: true,
        loaded: request.bodySize,
        total: request.bodySize,
      } as ProgressEvent);
      xhr.status = 200;
      xhr.responseText = JSON.stringify(
        progressBody("upload-1", sizeBytes, offset + request.bodySize),
      );
      xhr.onload?.();
    }

    it("resumes a dropbox upload after a lost chunk reply and recovers a lost completion reply", async () => {
      const base = "/api/custom/file-transfer/upload";
      const file = new File([new Uint8Array(RESUMABLE_SIZE)], "archive.bin", {
        type: "application/octet-stream",
      });
      const item = {
        id: "upload-1",
        kind: "file",
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        isImage: false,
        sourceClient: "desktop",
        sourceLabel: "Desktop",
        createdAt: "2026-11-30T00:00:00.000Z",
        expiresAt: "2026-12-07T00:00:00.000Z",
      };
      let offline = false;
      let promoted = false;
      installPrimaryTarget(
        vi.fn<typeof fetch>(async (input) => {
          const path = new URL(String(input), "http://127.0.0.1").pathname;
          if (offline) throw new TypeError("offline");
          if (path === base + "/init") return Response.json(progressBody("upload-1", file.size, 0));
          if (path === base + "/upload-1" && !promoted)
            return Response.json(progressBody("upload-1", file.size, CHUNK_BYTES));
          if (path === base + "/upload-1/complete") {
            if (promoted) return Response.json({ ok: true, version: 2, item });
            promoted = true;
            throw new TypeError("response lost");
          }
          return new Response(null, { status: 404 });
        }),
      );
      xhrState.responder = (_request, xhr) => {
        offline = true;
        xhr.onerror?.();
      };
      const upload = () => uploadFileTransferFile(file, { sourceClient: "desktop" }).promise;
      expect((await upload()).ok).toBe(false);
      expect(JSON.parse(String(customApiHarness.calls[0]?.options?.body))).toMatchObject({
        name: file.name,
        sizeBytes: file.size,
        mimeType: file.type,
        sourceClient: "desktop",
      });
      offline = false;
      xhrState.responder = (req, xhr) => respondChunk(req, xhr, file.size);
      expect((await upload()).ok).toBe(false);
      expect(await upload()).toMatchObject({ ok: true, version: 2, item });
      expect(
        xhrState.requests.map((r) => new URL(r.url, "http://127.0.0.1").searchParams.get("offset")),
      ).toEqual(["0", String(CHUNK_BYTES), String(CHUNK_BYTES * 2)]);
      expect(customApiHarness.calls.filter((call) => call.path === base + "/init")).toHaveLength(1);
    });

    it("deletes a session allocated during cancellation without starting its chunks", async () => {
      const started = Promise.withResolvers<void>();
      const init = Promise.withResolvers<Response>();
      const removed = Promise.withResolvers<void>();
      installPrimaryTarget(
        vi.fn<typeof fetch>(async (input, options) => {
          if (String(input).endsWith("/upload/init")) {
            started.resolve();
            return init.promise;
          }
          if (options?.method === "DELETE" && String(input).endsWith("/upload/cancel-id"))
            removed.resolve();
          return Response.json({ ok: true });
        }),
      );
      const file = new File([new Uint8Array(RESUMABLE_SIZE)], "cancel.bin");
      const handle = uploadFileTransferFile(file);
      await started.promise;
      handle.cancel();
      init.resolve(Response.json(progressBody("cancel-id", file.size, 0)));
      expect(await handle.promise).toMatchObject({ ok: false, aborted: true });
      await removed.promise;
      expect(xhrState.requests).toHaveLength(0);
    });

    it("stops checking a large file when cancelled before opening a session", async () => {
      installPrimaryTarget(vi.fn<typeof fetch>());
      const file = new File([new Uint8Array(RESUMABLE_SIZE)], "cancel-check.bin");
      const slices = vi.spyOn(file, "slice");
      const handle = uploadHostFsFile(file, { dir: "/receive" });
      handle.cancel();
      expect(await handle.promise).toMatchObject({ ok: false, aborted: true });
      expect(slices).not.toHaveBeenCalled();
      expect(customApiHarness.calls).toHaveLength(0);
    });

    it("keeps uploads for a disconnected remote off the local host", async () => {
      installPrimaryTarget(vi.fn<typeof fetch>());
      const file = new File(["remote only"], "private.txt");
      const disconnected = await uploadFileTransferFile(file, {
        environmentId: EnvironmentId.make("disconnected-remote"),
      }).promise;
      expect(disconnected.ok).toBe(false);
      expect(customApiHarness.calls).toHaveLength(0);
    });

    afterEach(() => {
      customApiHarness.overrides = null;
      customApiHarness.calls.length = 0;
      vi.unstubAllGlobals();
    });

    it("uploads large files through init, per-offset chunks, and complete", async () => {
      const file = new File([new Uint8Array(RESUMABLE_SIZE)], "big.bin");
      const slices = vi.spyOn(file, "slice");
      const fetchSpy = vi.fn<typeof fetch>(async (input) => {
        const url = new URL(String(input), "http://127.0.0.1");
        if (url.pathname === `${HOST_FS_BASE}/upload/init`) {
          return Response.json(progressBody("upload-1", file.size, 0), { status: 201 });
        }
        if (url.pathname === `${HOST_FS_BASE}/upload/upload-1/complete`) {
          return Response.json(entryBody("big.bin", "D:\\repo\\big.bin", file.size));
        }
        return new Response(null, { status: 404 });
      });
      xhrState.responder = (request, xhr) => respondChunk(request, xhr, file.size);
      installPrimaryTarget(fetchSpy);

      const seenPercents: number[] = [];
      const handle = uploadHostFsFile(file, {
        dir: "D:\\repo",
        onProgress: (progress) => seenPercents.push(progress.percent),
      });
      const result = await handle.promise;

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.entry.name).toBe("big.bin");
        expect(slices).toHaveBeenCalledTimes(3); // no preliminary digest read
      }
      expect(
        customApiHarness.calls.map((call) => `${call.options?.method ?? "GET"} ${call.path}`),
      ).toEqual([
        `POST ${HOST_FS_BASE}/upload/init`,
        `PUT ${HOST_FS_BASE}/upload/upload-1/chunk?offset=0`,
        `PUT ${HOST_FS_BASE}/upload/upload-1/chunk?offset=${CHUNK_BYTES}`,
        `PUT ${HOST_FS_BASE}/upload/upload-1/chunk?offset=${2 * CHUNK_BYTES}`,
        `POST ${HOST_FS_BASE}/upload/upload-1/complete`,
      ]);
      const initBody = JSON.parse(String(customApiHarness.calls[0]?.options?.body));
      expect(initBody).toEqual({
        dir: "D:\\repo",
        name: "big.bin",
        sizeBytes: file.size,
        chunkSize: CHUNK_BYTES,
      });
      expect(
        xhrState.requests.map((request) => [
          request.url.split("offset=")[1],
          request.headers["x-upload-offset"],
        ]),
      ).toEqual([
        ["0", "0"],
        [String(CHUNK_BYTES), String(CHUNK_BYTES)],
        [String(2 * CHUNK_BYTES), String(2 * CHUNK_BYTES)],
      ]);
      expect(xhrState.requests.map((request) => request.bodySize)).toEqual([
        CHUNK_BYTES,
        CHUNK_BYTES,
        RESUMABLE_SIZE - 2 * CHUNK_BYTES,
      ]);
      expect(seenPercents[seenPercents.length - 1]).toBe(100);
    });

    it("falls back to the single-shot upload when the server lacks resumable routes", async () => {
      const file = new File([new Uint8Array(RESUMABLE_SIZE)], "legacy.bin");
      const fetchSpy = vi.fn<typeof fetch>(async (input) => {
        const url = new URL(String(input), "http://127.0.0.1");
        if (url.pathname === `${HOST_FS_BASE}/upload/init`) {
          return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
        }
        return new Response(null, { status: 404 });
      });
      xhrState.responder = (_request, xhr) => {
        xhr.status = 200;
        xhr.responseText = JSON.stringify(
          entryBody("legacy.bin", "D:\\repo\\legacy.bin", file.size),
        );
        xhr.onload?.();
      };
      installPrimaryTarget(fetchSpy);

      const result = await uploadHostFsFile(file, { dir: "D:\\repo" }).promise;
      expect(result.ok).toBe(true);
      expect(
        customApiHarness.calls.map((call) => `${call.options?.method ?? "GET"} ${call.path}`),
      ).toEqual([
        `POST ${HOST_FS_BASE}/upload/init`,
        expect.stringMatching(/^POST \/api\/custom\/file-transfer\/host-fs\/upload\?dir=/),
      ]);
      expect(xhrState.requests).toHaveLength(1);
      expect(new URL(xhrState.requests[0]!.url, "http://127.0.0.1").searchParams.get("name")).toBe(
        "legacy.bin",
      );
    });

    it("re-queries the server offset after a chunk failure and finishes", async () => {
      const file = new File([new Uint8Array(RESUMABLE_SIZE + 7)], "flaky.bin");
      let chunksAccepted = 0;
      const fetchSpy = vi.fn<typeof fetch>(async (input) => {
        const url = new URL(String(input), "http://127.0.0.1");
        if (url.pathname === `${HOST_FS_BASE}/upload/init`) {
          return Response.json(progressBody("upload-1", file.size, 0), { status: 201 });
        }
        if (url.pathname === `${HOST_FS_BASE}/upload/upload-1`) {
          return Response.json(progressBody("upload-1", file.size, chunksAccepted * CHUNK_BYTES));
        }
        if (url.pathname === `${HOST_FS_BASE}/upload/upload-1/complete`) {
          return Response.json(entryBody("flaky.bin", "D:\\repo\\flaky.bin", file.size));
        }
        return new Response(null, { status: 404 });
      });
      xhrState.responder = (request, xhr) => {
        if (xhrState.requests.length === 1) {
          xhr.onerror?.();
          return;
        }
        chunksAccepted += 1;
        respondChunk(request, xhr, file.size);
      };
      installPrimaryTarget(fetchSpy);

      const result = await uploadHostFsFile(file, { dir: "D:\\repo" }).promise;
      expect(result.ok).toBe(true);
      const statusCalls = customApiHarness.calls.filter(
        (call) =>
          call.path === `${HOST_FS_BASE}/upload/upload-1` &&
          (call.options?.method ?? "GET") === "GET",
      );
      expect(statusCalls).toHaveLength(1);
      expect(xhrState.requests[0]?.url).toContain("offset=0");
      expect(xhrState.requests[1]?.url).toContain("offset=0");
    });

    it.each(["same bytes", "different bytes", "different host"] as const)(
      "reselects a host file with identical metadata and %s",
      async (content) => {
        const file = new File([new Uint8Array(RESUMABLE_SIZE + 3)], "retry-" + content + ".bin");
        const state = { confirmed: 0 };
        const fetchSpy = vi.fn<typeof fetch>(async (input) => {
          const url = new URL(String(input), "http://127.0.0.1");
          if (url.pathname === `${HOST_FS_BASE}/upload/init`) {
            return Response.json(progressBody("upload-1", file.size, 0), { status: 201 });
          }
          if (url.pathname === `${HOST_FS_BASE}/upload/upload-1`) {
            return Response.json(progressBody("upload-1", file.size, state.confirmed));
          }
          if (url.pathname === `${HOST_FS_BASE}/upload/upload-1/complete`) {
            return Response.json(entryBody(file.name, "D:\\repo\\" + file.name, file.size));
          }
          return new Response(null, { status: 404 });
        });
        installPrimaryTarget(fetchSpy);

        xhrState.responder = (request, xhr) => {
          if (request.url.includes("offset=0")) {
            xhr.status = 200;
            xhr.responseText = JSON.stringify(progressBody("upload-1", file.size, CHUNK_BYTES));
            xhr.onload?.();
            state.confirmed = CHUNK_BYTES;
            return;
          }
          xhr.onerror?.();
        };
        const first = await uploadHostFsFile(file, { dir: "D:\\repo" }).promise;
        expect(first.ok).toBe(false);

        const callsBeforeRetry = customApiHarness.calls.length;
        xhrState.requests = [];
        xhrState.responder = (request, xhr) => respondChunk(request, xhr, file.size);
        const bytes = new Uint8Array(file.size);
        if (content === "different bytes") bytes[CHUNK_BYTES - 17] = 1;
        if (content === "different host") {
          customApiHarness.overrides = {
            ...customApiHarness.overrides,
            readPrimaryEnvId: () => EnvironmentId.make("other-host"),
          };
        }
        const reselected = new File([bytes], file.name, { lastModified: file.lastModified });
        const second = await uploadHostFsFile(reselected, { dir: "D:\\repo" }).promise;
        expect(second.ok).toBe(true);

        const initCalls = customApiHarness.calls.filter((call) =>
          call.path.endsWith("/upload/init"),
        );
        expect(initCalls).toHaveLength(content === "same bytes" ? 1 : 2);
        const secondRunCalls = customApiHarness.calls.slice(callsBeforeRetry);
        expect(secondRunCalls[0]?.path).toBe(
          `${HOST_FS_BASE}/upload/${content === "same bytes" ? "upload-1" : "init"}`,
        );
        expect(xhrState.requests[0]?.url).toContain(
          `offset=${content === "same bytes" ? CHUNK_BYTES : 0}`,
        );
      },
    );
  });
});
