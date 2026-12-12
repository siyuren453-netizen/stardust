import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts";

import type {
  FileTransferItem,
  FileTransferUploadHandle,
  FileTransferUploadProgress,
  FileTransferUploadResult,
  HostFsDownloadHandle,
  HostFsDownloadProgress,
  HostFsDownloadResult,
  HostFsEntry,
  HostFsUploadHandle,
  HostFsUploadResult,
} from "./fileTransferClient";
import {
  WEB_TRANSFER_PROGRESS_THROTTLE_MS,
  __resetWebFileTransferManagerForTests,
  cancelOrDismissWebDropboxUpload,
  cancelOrDismissWebHostUpload,
  cancelWebHostDownload,
  dismissWebHostDownloadError,
  enqueueWebDropboxUploads,
  enqueueWebHostUploads,
  getWebFileTransferBadgeSnapshot,
  getWebFileTransferSnapshot,
  retryWebDropboxUpload,
  retryWebHostUpload,
  setWebFileTransferNotifier,
  startWebHostDownload,
  subscribeWebFileTransferBadge,
  subscribeWebFileTransferCompletion,
  subscribeWebFileTransferManager,
  type WebFileTransferCompletionEvent,
  type WebFileTransferNotice,
} from "./webFileTransferManager";

interface DeferredUpload<TResult> {
  readonly file: File;
  readonly emitProgress: (progress: FileTransferUploadProgress) => void;
  readonly resolve: (result: TResult) => void;
  readonly cancelSpy: ReturnType<typeof vi.fn>;
}

function makeDropboxItem(name: string): FileTransferItem {
  return {
    id: `item-${name}`,
    kind: "file",
    name,
    mimeType: "application/octet-stream",
    sizeBytes: 1_000,
    isImage: false,
    sourceClient: "web",
    sourceLabel: "网页端",
    createdAt: "2026-11-30T00:00:00.000Z",
    expiresAt: "2026-12-07T00:00:00.000Z",
  };
}

function makeHostEntry(name: string, dir = "D:\\Uploads"): HostFsEntry {
  return {
    name,
    path: `${dir}\\${name}`,
    kind: "file",
    size: 1_000,
    mtimeMs: Date.parse("2026-11-30T00:00:00.000Z"),
    isImage: false,
  };
}

function createControlledDropboxUpload() {
  const handles: Array<DeferredUpload<FileTransferUploadResult>> = [];
  const uploadImpl = vi.fn(
    (
      file: File,
      options?: {
        readonly onProgress?: ((progress: FileTransferUploadProgress) => void) | undefined;
      },
    ): FileTransferUploadHandle => {
      let resolvePromise!: (result: FileTransferUploadResult) => void;
      const promise = new Promise<FileTransferUploadResult>((resolve) => {
        resolvePromise = resolve;
      });
      const cancelSpy = vi.fn(() => {
        resolvePromise({ ok: false, aborted: true, error: "已取消上传" });
      });
      handles.push({
        file,
        emitProgress: (progress) => options?.onProgress?.(progress),
        resolve: resolvePromise,
        cancelSpy,
      });
      return { promise, cancel: cancelSpy };
    },
  );
  return { uploadImpl, handles };
}

function createControlledHostUpload() {
  const handles: Array<DeferredUpload<HostFsUploadResult>> = [];
  const uploadImpl = vi.fn(
    (
      file: File,
      options: {
        readonly onProgress?: ((progress: FileTransferUploadProgress) => void) | undefined;
      },
    ): HostFsUploadHandle => {
      let resolvePromise!: (result: HostFsUploadResult) => void;
      const promise = new Promise<HostFsUploadResult>((resolve) => {
        resolvePromise = resolve;
      });
      const cancelSpy = vi.fn(() => {
        resolvePromise({ ok: false, aborted: true, error: "已取消上传" });
      });
      handles.push({
        file,
        emitProgress: (progress) => options.onProgress?.(progress),
        resolve: resolvePromise,
        cancelSpy,
      });
      return { promise, cancel: cancelSpy };
    },
  );
  return { uploadImpl, handles };
}

function createControlledHostDownload() {
  const handles: Array<{
    readonly emitProgress: (progress: HostFsDownloadProgress) => void;
    readonly resolve: (result: HostFsDownloadResult) => void;
    readonly cancelSpy: ReturnType<typeof vi.fn>;
  }> = [];
  const downloadImpl = vi.fn(
    (
      _entry: Pick<HostFsEntry, "path" | "name" | "size">,
      options?: {
        readonly onProgress?: ((progress: HostFsDownloadProgress) => void) | undefined;
      },
    ): HostFsDownloadHandle => {
      let resolvePromise!: (result: HostFsDownloadResult) => void;
      const promise = new Promise<HostFsDownloadResult>((resolve) => {
        resolvePromise = resolve;
      });
      const cancelSpy = vi.fn(() => {
        resolvePromise({ ok: false, aborted: true, error: "已取消下载" });
      });
      handles.push({
        emitProgress: (progress) => options?.onProgress?.(progress),
        resolve: resolvePromise,
        cancelSpy,
      });
      return { promise, cancel: cancelSpy };
    },
  );
  return { downloadImpl, handles };
}

async function flushMicrotasks(rounds = 12): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await Promise.resolve();
  }
}

describe("webFileTransferManager", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T00:00:00.000Z"));
    __resetWebFileTransferManagerForTests();
  });

  afterEach(() => {
    __resetWebFileTransferManagerForTests();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("keeps background uploads running after page listeners unsubscribe and notifies completion", async () => {
    const notices: WebFileTransferNotice[] = [];
    const completions: WebFileTransferCompletionEvent[] = [];
    setWebFileTransferNotifier((notice) => notices.push(notice));

    const { uploadImpl, handles } = createControlledDropboxUpload();
    const pageListener = vi.fn();
    const unsubPage = subscribeWebFileTransferManager(pageListener);
    const unsubCompletion = subscribeWebFileTransferCompletion((event) => completions.push(event));

    const file = new File(["0123456789"], "report.pdf", { type: "application/pdf" });
    const environmentId = EnvironmentId.make("host-a");
    enqueueWebDropboxUploads([file], { environmentId, uploadImpl });

    expect(handles).toHaveLength(1);
    expect(getWebFileTransferSnapshot().dropboxUploads[0]).toMatchObject({ environmentId });
    expect(getWebFileTransferBadgeSnapshot()).toEqual({
      activeCount: 1,
      progressPercent: 0,
      hasError: false,
    });

    // Simulate navigating away from FileTransferPage: page unsubscribes, but transfer keeps running.
    unsubPage();
    unsubCompletion();
    expect(handles[0]!.cancelSpy).not.toHaveBeenCalled();

    handles[0]!.emitProgress({ loaded: 5, total: 10, percent: 50 });
    expect(getWebFileTransferBadgeSnapshot()).toEqual({
      activeCount: 1,
      progressPercent: 50,
      hasError: false,
    });

    handles[0]!.resolve({ ok: true, version: 7, item: makeDropboxItem("report.pdf") });
    await flushMicrotasks();

    expect(getWebFileTransferSnapshot().dropboxUploads).toHaveLength(0);
    expect(getWebFileTransferBadgeSnapshot()).toEqual({
      activeCount: 0,
      progressPercent: null,
      hasError: false,
    });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ type: "success", environmentId });
    expect(completions).toHaveLength(0);
  });

  it("identifies the host that completed an upload even after another host starts one", async () => {
    const { uploadImpl, handles } = createControlledDropboxUpload();
    const hostA = EnvironmentId.make("host-a");
    const hostB = EnvironmentId.make("host-b");
    const completed = vi.fn<(event: WebFileTransferCompletionEvent) => void>();
    const unsubscribe = subscribeWebFileTransferCompletion(completed);
    try {
      enqueueWebDropboxUploads([new File(["a"], "a.txt")], { uploadImpl, environmentId: hostA });
      enqueueWebDropboxUploads([new File(["b"], "b.txt")], { uploadImpl, environmentId: hostB });
      handles[0]!.resolve({ ok: true, version: 7, item: makeDropboxItem("a.txt") });
      handles[1]!.resolve({ ok: false, error: "上传失败" });
      await flushMicrotasks();

      expect(completed.mock.calls.map(([event]) => [event.environmentId, event.status])).toEqual([
        [hostA, "completed"],
        [hostB, "failed"],
      ]);
    } finally {
      unsubscribe();
    }
  });

  it("throttles rapid sub-1% progress ticks to 120ms while emitting >=1% jumps and lifecycle edges immediately", async () => {
    const { uploadImpl, handles } = createControlledDropboxUpload();
    const stateListener = vi.fn();
    const badgeListener = vi.fn();
    const unsubState = subscribeWebFileTransferManager(stateListener);
    const unsubBadge = subscribeWebFileTransferBadge(badgeListener);

    const file = new File([new Uint8Array(10_000)], "video.mp4", { type: "video/mp4" });
    enqueueWebDropboxUploads([file], { uploadImpl });
    stateListener.mockClear();
    badgeListener.mockClear();

    // First progress tick emits immediately.
    handles[0]!.emitProgress({ loaded: 10, total: 10_000, percent: 0 });
    expect(stateListener).toHaveBeenCalledTimes(1);
    expect(badgeListener).toHaveBeenCalledTimes(0);

    // Burst of 5 sub-1% updates within 40ms must NOT spam subscribers.
    vi.advanceTimersByTime(10);
    handles[0]!.emitProgress({ loaded: 20, total: 10_000, percent: 0 });
    vi.advanceTimersByTime(10);
    handles[0]!.emitProgress({ loaded: 30, total: 10_000, percent: 0 });
    vi.advanceTimersByTime(10);
    handles[0]!.emitProgress({ loaded: 45, total: 10_000, percent: 0 });
    expect(stateListener).toHaveBeenCalledTimes(1);

    // After the 120ms throttle window elapses, trailing flush emits the latest byte count once.
    vi.advanceTimersByTime(WEB_TRANSFER_PROGRESS_THROTTLE_MS);
    expect(stateListener).toHaveBeenCalledTimes(2);
    expect(getWebFileTransferSnapshot().dropboxUploads[0]?.loadedBytes).toBe(45);

    // A >=1% change within 15ms emits immediately and notifies the badge subscriber.
    vi.advanceTimersByTime(15);
    handles[0]!.emitProgress({ loaded: 200, total: 10_000, percent: 2 });
    expect(stateListener).toHaveBeenCalledTimes(3);
    expect(badgeListener).toHaveBeenCalledTimes(1);
    expect(getWebFileTransferBadgeSnapshot()).toEqual({
      activeCount: 1,
      progressPercent: 2,
      hasError: false,
    });

    // Completion clears immediately regardless of throttle timers.
    handles[0]!.resolve({ ok: true, version: 2, item: makeDropboxItem("video.mp4") });
    await flushMicrotasks();
    expect(getWebFileTransferBadgeSnapshot()).toEqual({
      activeCount: 0,
      progressPercent: null,
      hasError: false,
    });

    unsubState();
    unsubBadge();
  });

  it("enforces max concurrency of 2, aggregates multi-transfer badge progress, and tracks errors until dismissed", async () => {
    const dropbox = createControlledDropboxUpload();
    const host = createControlledHostUpload();
    const download = createControlledHostDownload();

    const files = [
      new File([new Uint8Array(100)], "a.bin"),
      new File([new Uint8Array(100)], "b.bin"),
      new File([new Uint8Array(100)], "c.bin"),
    ];
    const dropboxTasks = enqueueWebDropboxUploads(files, { uploadImpl: dropbox.uploadImpl });
    expect(dropboxTasks).toHaveLength(3);
    expect(dropbox.handles).toHaveLength(2);

    const hostTasks = enqueueWebHostUploads([new File([new Uint8Array(100)], "host.bin")], {
      targetDir: "D:\\Uploads",
      uploadImpl: host.uploadImpl,
    });
    expect(hostTasks).toHaveLength(1);
    expect(host.handles).toHaveLength(1);

    startWebHostDownload(
      { path: "D:\\Videos\\clip.mp4", name: "clip.mp4", size: 100 },
      { downloadImpl: download.downloadImpl },
    );
    expect(download.handles).toHaveLength(1);

    // 3 dropbox + 1 host upload + 1 active download = 5 active tasks.
    dropbox.handles[0]!.emitProgress({ loaded: 50, total: 100, percent: 50 });
    host.handles[0]!.emitProgress({ loaded: 100, total: 100, percent: 100 });
    download.handles[0]!.emitProgress({ loaded: 50, total: 100, percent: 50 });

    // Loaded: 50 + 0 + 0 + 100 + 50 = 200 out of 500 bytes => 40%.
    expect(getWebFileTransferBadgeSnapshot()).toEqual({
      activeCount: 5,
      progressPercent: 40,
      hasError: false,
    });

    // Fail first dropbox upload -> advances queued 3rd file and flips hasError = true.
    dropbox.handles[0]!.resolve({ ok: false, error: "磁盘空间不足" });
    await flushMicrotasks();
    expect(dropbox.handles).toHaveLength(3);
    expect(getWebFileTransferBadgeSnapshot().hasError).toBe(true);
    expect(getWebFileTransferBadgeSnapshot().activeCount).toBe(4);

    // Cancel remaining uploads and download.
    cancelOrDismissWebDropboxUpload(dropboxTasks[1]!.id);
    cancelOrDismissWebDropboxUpload(dropboxTasks[2]!.id);
    cancelOrDismissWebHostUpload(hostTasks[0]!.id);
    cancelWebHostDownload();
    await flushMicrotasks();

    expect(getWebFileTransferBadgeSnapshot()).toEqual({
      activeCount: 0,
      progressPercent: null,
      hasError: true,
    });

    // Dismissing the failed upload clears hasError cleanly.
    cancelOrDismissWebDropboxUpload(dropboxTasks[0]!.id);
    expect(dropbox.handles[0]!.cancelSpy).toHaveBeenCalledTimes(1);
    expect(getWebFileTransferBadgeSnapshot()).toEqual({
      activeCount: 0,
      progressPercent: null,
      hasError: false,
    });
  });

  it("emits host upload completion with targetDir and tracks/dismisses download failure state", async () => {
    const completions: WebFileTransferCompletionEvent[] = [];
    const unsub = subscribeWebFileTransferCompletion((event) => completions.push(event));
    const host = createControlledHostUpload();
    const download = createControlledHostDownload();

    enqueueWebHostUploads([new File(["abc"], "doc.txt")], {
      targetDir: "D:\\Docs",
      uploadImpl: host.uploadImpl,
    });
    host.handles[0]!.resolve({
      ok: true,
      entry: makeHostEntry("doc (1).txt", "D:\\Docs"),
      renamedFrom: "doc.txt",
    });
    await flushMicrotasks();

    expect(completions).toHaveLength(1);
    expect(completions[0]).toMatchObject({
      kind: "host-upload",
      status: "completed",
      targetDir: "D:\\Docs",
      fileName: "doc (1).txt",
      renamedFrom: "doc.txt",
    });

    const hostA = EnvironmentId.make("host-a");
    const hostB = EnvironmentId.make("host-b");
    const firstDownloadId = startWebHostDownload(
      { path: "D:\\Docs\\missing.zip", name: "missing.zip", size: 500 },
      { downloadImpl: download.downloadImpl, environmentId: hostA },
    );
    download.handles[0]!.resolve({ ok: false, error: "文件不存在" });
    await flushMicrotasks();

    expect(completions[1]).toMatchObject({ environmentId: hostA, status: "failed" });
    expect(getWebFileTransferSnapshot().hostDownloadErrors[0]).toMatchObject({
      environmentId: hostA,
      name: "missing.zip",
      error: "文件不存在",
    });
    expect(getWebFileTransferBadgeSnapshot()).toEqual({
      activeCount: 0,
      progressPercent: null,
      hasError: true,
    });

    const secondDownloadId = startWebHostDownload(
      { path: "D:\\Docs\\missing.zip", name: "missing.zip", size: 500 },
      { downloadImpl: download.downloadImpl, environmentId: hostB },
    );
    download.handles[1]!.resolve({ ok: false, error: "网络断开" });
    await flushMicrotasks();
    dismissWebHostDownloadError(secondDownloadId);
    expect(getWebFileTransferSnapshot().hostDownloadErrors.map((error) => error.id)).toEqual([
      firstDownloadId,
    ]);
    dismissWebHostDownloadError(firstDownloadId);
    expect(getWebFileTransferBadgeSnapshot()).toEqual({
      activeCount: 0,
      progressPercent: null,
      hasError: false,
    });

    unsub();
  });

  it("emits host download terminal state only once across manual cancel, async abort settlement, and immediate next download", async () => {
    const completions: WebFileTransferCompletionEvent[] = [];
    const notices: WebFileTransferNotice[] = [];
    const unsub = subscribeWebFileTransferCompletion((event) => completions.push(event));
    setWebFileTransferNotifier((notice) => notices.push(notice));

    const download = createControlledHostDownload();

    const firstTaskId = startWebHostDownload(
      { path: "D:\\Videos\\first.mp4", name: "first.mp4", size: 1_000 },
      { downloadImpl: download.downloadImpl },
    );
    download.handles[0]!.emitProgress({ loaded: 300, total: 1_000, percent: 30 });

    // Manual cancel settles task 1 immediately and calls handle.cancel() (which schedules async abort resolution).
    cancelWebHostDownload();
    // Repeated manual cancel must be a complete no-op.
    cancelWebHostDownload();

    expect(download.handles[0]!.cancelSpy).toHaveBeenCalledTimes(1);
    expect(getWebFileTransferSnapshot().activeHostDownload).toBeNull();
    expect(completions).toEqual([
      {
        kind: "host-download",
        taskId: firstTaskId,
        status: "cancelled",
        path: "D:\\Videos\\first.mp4",
        fileName: "first.mp4",
      },
    ]);

    // Immediately start a second download before task 1's async abort microtask runs.
    const secondTaskId = startWebHostDownload(
      { path: "D:\\Videos\\second.mp4", name: "second.mp4", size: 2_000 },
      { downloadImpl: download.downloadImpl },
    );
    expect(secondTaskId).not.toBe(firstTaskId);

    // Flushing task 1's async abort settlement must NOT emit a duplicate cancel or disturb task 2.
    await flushMicrotasks();
    expect(completions).toHaveLength(1);
    expect(getWebFileTransferSnapshot().activeHostDownload).toMatchObject({
      id: secondTaskId,
      path: "D:\\Videos\\second.mp4",
      name: "second.mp4",
    });

    // Task 2 progresses and completes independently, emitting its own terminal event exactly once.
    download.handles[1]!.emitProgress({ loaded: 1_000, total: 2_000, percent: 50 });
    expect(getWebFileTransferSnapshot().activeHostDownload?.progress.percent).toBe(50);

    download.handles[1]!.resolve({ ok: true });
    await flushMicrotasks();

    expect(getWebFileTransferSnapshot().activeHostDownload).toBeNull();
    expect(notices).toHaveLength(0);
    expect(completions).toEqual([
      {
        kind: "host-download",
        taskId: firstTaskId,
        status: "cancelled",
        path: "D:\\Videos\\first.mp4",
        fileName: "first.mp4",
      },
      {
        kind: "host-download",
        taskId: secondTaskId,
        status: "completed",
        path: "D:\\Videos\\second.mp4",
        fileName: "second.mp4",
      },
    ]);

    unsub();
  });

  it("runs consecutive host downloads concurrently without cancelling previous ones and ignores late resolution after explicit cancel", async () => {
    const completions: WebFileTransferCompletionEvent[] = [];
    const notices: WebFileTransferNotice[] = [];
    const unsub = subscribeWebFileTransferCompletion((event) => completions.push(event));
    setWebFileTransferNotifier((notice) => notices.push(notice));

    const resolvers: Array<(result: HostFsDownloadResult) => void> = [];
    const cancelSpies: Array<ReturnType<typeof vi.fn>> = [];
    const downloadImpl = vi.fn((): HostFsDownloadHandle => {
      let resolvePromise!: (result: HostFsDownloadResult) => void;
      const promise = new Promise<HostFsDownloadResult>((resolve) => {
        resolvePromise = resolve;
      });
      const cancelSpy = vi.fn();
      resolvers.push(resolvePromise);
      cancelSpies.push(cancelSpy);
      return { promise, cancel: cancelSpy };
    });

    const firstTaskId = startWebHostDownload(
      { path: "D:\\Docs\\a.zip", name: "a.zip", size: 500 },
      { downloadImpl },
    );
    const secondTaskId = startWebHostDownload(
      { path: "D:\\Docs\\b.zip", name: "b.zip", size: 600 },
      { downloadImpl },
    );

    // Starting task 2 must NOT cancel task 1.
    expect(cancelSpies[0]).not.toHaveBeenCalled();
    expect(completions).toHaveLength(0);
    expect(getWebFileTransferSnapshot().activeHostDownloads.map((item) => item.id)).toEqual([
      firstTaskId,
      secondTaskId,
    ]);
    expect(getWebFileTransferBadgeSnapshot().activeCount).toBe(2);

    // Explicitly cancelling only task 1 leaves task 2 running untouched.
    cancelWebHostDownload(firstTaskId);
    expect(cancelSpies[0]).toHaveBeenCalledTimes(1);
    expect(cancelSpies[1]).not.toHaveBeenCalled();
    expect(completions).toHaveLength(1);
    expect(completions[0]).toMatchObject({ taskId: firstTaskId, status: "cancelled" });

    // Even if task 1 later resolves with an error, it must be completely ignored.
    resolvers[0]!({ ok: false, error: "迟到的网络错误" });
    await flushMicrotasks();

    expect(completions).toHaveLength(1);
    expect(notices).toHaveLength(0);
    expect(getWebFileTransferSnapshot().hostDownloadErrors).toHaveLength(0);
    expect(getWebFileTransferSnapshot().activeHostDownloads.map((item) => item.id)).toEqual([
      secondTaskId,
    ]);

    resolvers[1]!({ ok: true });
    await flushMicrotasks();

    expect(completions).toHaveLength(2);
    expect(completions[1]).toMatchObject({ taskId: secondTaskId, status: "completed" });
    expect(getWebFileTransferSnapshot().activeHostDownloads).toEqual([]);
    unsub();
  });

  it("retries failed dropbox and host uploads in place and cleans up retained entries on dismiss", async () => {
    const dropboxUpload = createControlledDropboxUpload();
    const hostUpload = createControlledHostUpload();

    const [dropboxTask] = enqueueWebDropboxUploads(
      [new File(["x".repeat(120)], "notes.txt", { type: "text/plain" })],
      { uploadImpl: dropboxUpload.uploadImpl },
    );
    const [hostTask] = enqueueWebHostUploads(
      [new File(["y".repeat(240)], "report.pdf", { type: "application/pdf" })],
      { targetDir: "D:\\Inbox", uploadImpl: hostUpload.uploadImpl },
    );

    dropboxUpload.handles[0]!.resolve({ ok: false, error: "临时网络故障" });
    hostUpload.handles[0]!.resolve({ ok: false, error: "主机繁忙" });
    await flushMicrotasks();

    expect(getWebFileTransferSnapshot().dropboxUploads[0]?.status).toBe("error");
    expect(getWebFileTransferSnapshot().hostUploads[0]?.status).toBe("error");

    expect(retryWebDropboxUpload(dropboxTask!.id)).toBe(true);
    expect(retryWebHostUpload(hostTask!.id)).toBe(true);
    expect(dropboxUpload.uploadImpl).toHaveBeenCalledTimes(2);
    expect(hostUpload.uploadImpl).toHaveBeenCalledTimes(2);
    expect(getWebFileTransferSnapshot().dropboxUploads[0]?.status).toBe("uploading");
    expect(getWebFileTransferSnapshot().hostUploads[0]?.status).toBe("uploading");

    dropboxUpload.handles[1]!.resolve({
      ok: true,
      version: 2,
      item: {
        id: "item-notes",
        kind: "file",
        name: "notes.txt",
        mimeType: "text/plain",
        sizeBytes: 120,
        createdAt: "2026-12-07T00:00:00.000Z",
        expiresAt: "2026-12-10T00:00:00.000Z",
        isImage: false,
        sourceClient: "web",
        sourceLabel: "Web",
      },
    });
    hostUpload.handles[1]!.resolve({
      ok: true,
      entry: {
        name: "report.pdf",
        path: "D:\\Inbox\\report.pdf",
        kind: "file",
        size: 240,
        mtimeMs: 1_700_000_000_000,
        isImage: false,
      },
    });
    await flushMicrotasks();

    expect(getWebFileTransferSnapshot().dropboxUploads).toHaveLength(0);
    expect(getWebFileTransferSnapshot().hostUploads).toHaveLength(0);
    expect(retryWebDropboxUpload(dropboxTask!.id)).toBe(false);
    expect(retryWebHostUpload(hostTask!.id)).toBe(false);
  });
});
