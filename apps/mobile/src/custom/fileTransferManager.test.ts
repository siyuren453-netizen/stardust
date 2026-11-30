import { afterEach, describe, expect, it, vi } from "@effect/vitest";

import type { CustomServerConnection } from "./customHttp";
import type {
  FileTransferItem,
  MobileFileTransferDownloadTransportInput,
  MobileFileTransferDownloadTransportOutput,
  MobileFileTransferUploadTransportInput,
  MobileFileTransferUploadTransportOutput,
} from "./fileTransfer";
import {
  FILE_TRANSFER_PROGRESS_THROTTLE_MS,
  __resetFileTransferManagerForTests,
  __setFileTransferManagerClockForTests,
  cancelActiveFileTransfer,
  clearFileTransferNotice,
  getFileTransferLifecycleSnapshot,
  getFileTransferManagerSnapshot,
  startDropboxDownload,
  startDropboxUploadBatch,
  startHostFsDownload,
  startHostFsUploadBatch,
  subscribeFileTransferCompletion,
  subscribeFileTransferLifecycle,
  subscribeFileTransferManager,
  type FileTransferCompletionEvent,
} from "./fileTransferManager";

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const CONNECTION: CustomServerConnection = {
  httpBaseUrl: "http://192.168.1.20:3773",
  bearerToken: "test-token",
};

function makeDropboxFileItem(overrides: Partial<FileTransferItem> = {}): FileTransferItem {
  return {
    id: "item-apk-1",
    kind: "file",
    name: "Glimmer-v1.2.apk",
    mimeType: "application/vnd.android.package-archive",
    sizeBytes: 100 * 1024 * 1024,
    isImage: false,
    sourceClient: "windows-desktop",
    sourceLabel: "Windows 桌面",
    createdAt: "2026-11-29T10:00:00.000Z",
    expiresAt: "2026-12-06T10:00:00.000Z",
    ...overrides,
  };
}

afterEach(() => {
  __resetFileTransferManagerForTests();
});

describe("fileTransferManager", () => {
  it("tracks upload start, progress updates, survives screen unmount, records completion notice, and clears active state", async () => {
    const deferred = createDeferred<MobileFileTransferUploadTransportOutput>();
    let capturedInput: MobileFileTransferUploadTransportInput | null = null;

    const screenStateListener = vi.fn();
    const screenCompletionListener = vi.fn<(event: FileTransferCompletionEvent) => void>();
    const unsubState = subscribeFileTransferManager(screenStateListener);
    const unsubCompletion = subscribeFileTransferCompletion(screenCompletionListener);

    const started = startDropboxUploadBatch({
      connection: CONNECTION,
      entries: [
        {
          uri: "file:///cache/demo-video.mp4",
          name: "demo-video.mp4",
          mimeType: "video/mp4",
          sizeBytes: 200 * 1024 * 1024,
        },
      ],
      maxFileBytes: 500 * 1024 * 1024,
      sourceClient: "ios",
      transport: async (input) => {
        capturedInput = input;
        return await deferred.promise;
      },
    });

    expect(started).not.toBeNull();
    const initial = getFileTransferManagerSnapshot();
    expect(initial.activeTask).toMatchObject({
      direction: "upload",
      scope: "dropbox",
      fileName: "demo-video.mp4",
      bytesTransferred: 0,
      totalBytes: 200 * 1024 * 1024,
      fraction: 0,
      percent: 0,
    });
    expect(initial.lastNotice).toBeNull();
    expect(screenStateListener).toHaveBeenCalledTimes(1);

    // Prevent starting a concurrent second transfer while one is active.
    expect(
      startDropboxDownload({
        connection: CONNECTION,
        item: makeDropboxFileItem(),
      }),
    ).toBeNull();

    // Wait for async header building so transport has been invoked.
    await vi.waitFor(() => {
      expect(capturedInput).not.toBeNull();
    });

    // Progress updates reflect in snapshot while mounted.
    capturedInput!.onProgress?.({
      bytesTransferred: 50 * 1024 * 1024,
      totalBytes: 200 * 1024 * 1024,
      fraction: 0.25,
    });
    expect(getFileTransferManagerSnapshot().activeTask).toMatchObject({
      bytesTransferred: 50 * 1024 * 1024,
      totalBytes: 200 * 1024 * 1024,
      fraction: 0.25,
      percent: 25,
    });

    // Simulate swiping back to Chat (FileTransferScreen unmounts & unsubscribes).
    unsubState();
    unsubCompletion();
    const callsBeforeUnmount = screenStateListener.mock.calls.length;

    // Transfer is NOT aborted on unmount and keeps advancing in background.
    expect(capturedInput!.signal?.aborted).toBe(false);
    capturedInput!.onProgress?.({
      bytesTransferred: 150 * 1024 * 1024,
      totalBytes: 200 * 1024 * 1024,
      fraction: 0.75,
    });
    expect(screenStateListener).toHaveBeenCalledTimes(callsBeforeUnmount);
    expect(getFileTransferManagerSnapshot().activeTask?.percent).toBe(75);

    // Finish upload while screen is still unmounted.
    deferred.resolve({
      status: 201,
      body: JSON.stringify({
        ok: true,
        version: 42,
        item: {
          id: "video-42",
          kind: "file",
          name: "demo-video.mp4",
          mimeType: "video/mp4",
          sizeBytes: 200 * 1024 * 1024,
          isImage: false,
          sourceClient: "ios",
          sourceLabel: "iOS",
          createdAt: "2026-11-29T10:05:00.000Z",
          expiresAt: "2026-12-06T10:05:00.000Z",
        },
      }),
    });

    const completion = await started!.promise;
    expect(completion.status).toBe("completed");
    expect(completion.refreshDropbox).toBe(true);
    expect(completion.addedDropboxItems).toHaveLength(1);
    expect(completion.addedDropboxItems[0]?.item.id).toBe("video-42");
    expect(completion.addedDropboxItems[0]?.version).toBe(42);
    expect(screenCompletionListener).not.toHaveBeenCalled();

    // Returning to FileTransferScreen sees cleaned activeTask and persisted completion notice.
    const afterDone = getFileTransferManagerSnapshot();
    expect(afterDone.activeTask).toBeNull();
    expect(afterDone.lastNotice).toMatchObject({
      tone: "default",
      status: "completed",
      direction: "upload",
      scope: "dropbox",
      fileName: "demo-video.mp4",
      message: "已发送「demo-video.mp4」。",
    });

    // Dismissing notice cleans up lastNotice.
    clearFileTransferNotice();
    expect(getFileTransferManagerSnapshot().lastNotice).toBeNull();
  });

  it("resumes live download progress after re-entering screen and notifies downloads listener on completion", async () => {
    const deferred = createDeferred<MobileFileTransferDownloadTransportOutput>();
    let capturedInput: MobileFileTransferDownloadTransportInput | null = null;

    const firstScreenListener = vi.fn();
    const unsubFirst = subscribeFileTransferManager(firstScreenListener);

    const started = startHostFsDownload({
      connection: CONNECTION,
      entry: {
        kind: "file",
        name: "Glimmer-release.apk",
        path: "D:\\Builds\\Glimmer-release.apk",
        size: 100 * 1024 * 1024,
      },
      transport: async (input) => {
        capturedInput = input;
        return await deferred.promise;
      },
    });
    expect(started).not.toBeNull();

    await vi.waitFor(() => {
      expect(capturedInput).not.toBeNull();
    });

    // Leave screen mid-download.
    unsubFirst();
    expect(capturedInput!.signal?.aborted).toBe(false);

    capturedInput!.onProgress?.({
      bytesTransferred: 60 * 1024 * 1024,
      totalBytes: 100 * 1024 * 1024,
      fraction: 0.6,
    });

    // Re-enter FileTransferScreen before download finishes.
    const reenteredStateListener = vi.fn();
    const reenteredCompletions: FileTransferCompletionEvent[] = [];
    const unsubState2 = subscribeFileTransferManager(reenteredStateListener);
    const unsubCompletion2 = subscribeFileTransferCompletion((event) => {
      reenteredCompletions.push(event);
    });

    expect(getFileTransferManagerSnapshot().activeTask).toMatchObject({
      direction: "download",
      scope: "host-fs",
      hostPath: "D:\\Builds\\Glimmer-release.apk",
      fileName: "Glimmer-release.apk",
      percent: 60,
    });

    deferred.resolve({
      localUri: "file:///doc/glimmer-downloads/host-1234/Glimmer-release.apk",
    });

    const outcome = await started!.promise;
    expect(outcome.status).toBe("completed");
    expect(outcome.refreshDownloads).toBe(true);
    expect(outcome.downloadedFile).toMatchObject({
      localUri: "file:///doc/glimmer-downloads/host-1234/Glimmer-release.apk",
      fileName: "Glimmer-release.apk",
      mimeType: "application/vnd.android.package-archive",
      dialogTitle: "Glimmer-release.apk",
    });
    expect(reenteredCompletions).toHaveLength(1);
    expect(reenteredCompletions[0]?.refreshDownloads).toBe(true);
    expect(getFileTransferManagerSnapshot().activeTask).toBeNull();
    expect(getFileTransferManagerSnapshot().lastNotice?.message).toContain("Glimmer-release.apk");

    unsubState2();
    unsubCompletion2();
  });

  it("aborts only when explicitly cancelled via cancelActiveFileTransfer and stops remaining batch files", async () => {
    expect(cancelActiveFileTransfer()).toBe(false);

    const secondFileDeferred = createDeferred<MobileFileTransferUploadTransportOutput>();
    const seenFiles: string[] = [];
    let secondSignal: AbortSignal | undefined;

    const completions: FileTransferCompletionEvent[] = [];
    const unsubCompletion = subscribeFileTransferCompletion((event) => completions.push(event));

    const started = startHostFsUploadBatch({
      connection: CONNECTION,
      targetDir: "D:\\Uploads",
      entries: [
        { uri: "file:///cache/one.pdf", name: "one.pdf", sizeBytes: 1024 },
        { uri: "file:///cache/two.mp4", name: "two.mp4", sizeBytes: 4096 },
        { uri: "file:///cache/three.zip", name: "three.zip", sizeBytes: 8192 },
      ],
      transport: async (input) => {
        seenFiles.push(input.fileUri);
        if (input.fileUri.endsWith("one.pdf")) {
          return {
            status: 201,
            body: JSON.stringify({
              ok: true,
              entry: {
                name: "one.pdf",
                path: "D:\\Uploads\\one.pdf",
                kind: "file",
                size: 1024,
                mtimeMs: 1_760_000_000_000,
                isImage: false,
              },
            }),
          };
        }
        secondSignal = input.signal;
        input.signal?.addEventListener(
          "abort",
          () => {
            const abortErr = new Error("Aborted");
            abortErr.name = "AbortError";
            secondFileDeferred.reject(abortErr);
          },
          { once: true },
        );
        return await secondFileDeferred.promise;
      },
    });
    expect(started).not.toBeNull();

    await vi.waitFor(() => {
      expect(secondSignal).toBeDefined();
    });
    expect(getFileTransferManagerSnapshot().activeTask).toMatchObject({
      direction: "upload",
      scope: "host-fs",
      fileName: "two.mp4",
      batchIndex: 2,
      batchTotal: 3,
    });
    expect(secondSignal?.aborted).toBe(false);

    // Explicit user cancel aborts the in-flight controller and prevents file 3 from starting.
    expect(cancelActiveFileTransfer()).toBe(true);
    expect(secondSignal?.aborted).toBe(true);

    const outcome = await started!.promise;
    expect(seenFiles).toEqual(["file:///cache/one.pdf", "file:///cache/two.mp4"]);
    expect(outcome.status).toBe("cancelled");
    expect(outcome.refreshHostDir).toBe("D:\\Uploads");
    expect(outcome.notice.tone).toBe("default");
    expect(outcome.notice.message).toBe("已上传 1 个文件，其余已取消。");
    expect(completions).toHaveLength(1);
    expect(getFileTransferManagerSnapshot().activeTask).toBeNull();
    expect(cancelActiveFileTransfer()).toBe(false);

    unsubCompletion();
  });

  it("records danger notice and cleans up active task on transfer failure so next transfer can start", async () => {
    const failedStart = startDropboxDownload({
      connection: CONNECTION,
      item: makeDropboxFileItem({ id: "missing-1", name: "expired.zip" }),
      transport: async () => {
        throw new Error("Server returned HTTP 404");
      },
    });
    expect(failedStart).not.toBeNull();

    const failedOutcome = await failedStart!.promise;
    expect(failedOutcome.status).toBe("failed");
    expect(failedOutcome.refreshDownloads).toBe(false);
    expect(getFileTransferManagerSnapshot().activeTask).toBeNull();
    expect(getFileTransferManagerSnapshot().lastNotice).toMatchObject({
      tone: "danger",
      status: "failed",
      message: "文件已不存在或已过期清理。",
    });

    // A subsequent transfer can start immediately and clears the old failure notice.
    const nextStart = startDropboxDownload({
      connection: CONNECTION,
      item: makeDropboxFileItem({ id: "ok-2", name: "fresh.apk" }),
      transport: async () => ({
        localUri: "file:///doc/glimmer-downloads/ok-2/fresh.apk",
      }),
    });
    expect(nextStart).not.toBeNull();
    expect(getFileTransferManagerSnapshot().lastNotice).toBeNull();
    const nextOutcome = await nextStart!.promise;
    expect(nextOutcome.status).toBe("completed");
    expect(getFileTransferManagerSnapshot().activeTask).toBeNull();
    expect(getFileTransferManagerSnapshot().lastNotice?.tone).toBe("default");
  });

  it("throttles high-frequency progress updates (<1% within 120ms) while keeping lifecycle subscribers isolated and terminal transitions immediate", async () => {
    let now = 1_000_000;
    __setFileTransferManagerClockForTests(() => now);

    const deferred = createDeferred<MobileFileTransferUploadTransportOutput>();
    let capturedInput: MobileFileTransferUploadTransportInput | null = null;

    const snapshotListener = vi.fn();
    const lifecycleListener = vi.fn();
    const unsubSnapshot = subscribeFileTransferManager(snapshotListener);
    const unsubLifecycle = subscribeFileTransferLifecycle(lifecycleListener);

    const started = startDropboxUploadBatch({
      connection: CONNECTION,
      entries: [
        {
          uri: "file:///cache/large-archive.bin",
          name: "large-archive.bin",
          mimeType: "application/octet-stream",
          sizeBytes: 1_000_000,
        },
      ],
      maxFileBytes: 500 * 1024 * 1024,
      sourceClient: "ios",
      transport: async (input) => {
        capturedInput = input;
        return await deferred.promise;
      },
    });
    expect(started).not.toBeNull();
    // Start emits immediately to both snapshot and lifecycle subscribers.
    expect(snapshotListener).toHaveBeenCalledTimes(1);
    expect(lifecycleListener).toHaveBeenCalledTimes(1);
    expect(getFileTransferLifecycleSnapshot().busy).toBe(true);

    await vi.waitFor(() => {
      expect(capturedInput).not.toBeNull();
    });

    // Rapid sub-1% progress updates within the 120ms window are throttled.
    for (let step = 1; step <= 10; step += 1) {
      now += 10; // total +100ms < 120ms
      capturedInput!.onProgress?.({
        bytesTransferred: step * 300, // 0.03%..0.30%, rounds to 0%
        totalBytes: 1_000_000,
        fraction: (step * 300) / 1_000_000,
      });
    }
    expect(snapshotListener).toHaveBeenCalledTimes(1);
    expect(lifecycleListener).toHaveBeenCalledTimes(1);

    // Once >= 120ms elapses, even a sub-1% byte increment emits so transferred bytes keep moving.
    now += FILE_TRANSFER_PROGRESS_THROTTLE_MS;
    capturedInput!.onProgress?.({
      bytesTransferred: 3_500,
      totalBytes: 1_000_000,
      fraction: 0.0035,
    });
    expect(snapshotListener).toHaveBeenCalledTimes(2);
    expect(getFileTransferManagerSnapshot().activeTask?.bytesTransferred).toBe(3_500);
    // Lifecycle subscriber is completely insulated from progress ticks.
    expect(lifecycleListener).toHaveBeenCalledTimes(1);

    // A >= 1% jump emits immediately even inside the 120ms window.
    now += 15;
    capturedInput!.onProgress?.({
      bytesTransferred: 20_000,
      totalBytes: 1_000_000,
      fraction: 0.02,
    });
    expect(snapshotListener).toHaveBeenCalledTimes(3);
    expect(getFileTransferManagerSnapshot().activeTask?.percent).toBe(2);
    expect(lifecycleListener).toHaveBeenCalledTimes(1);

    // Completion flushes immediately to both snapshot and lifecycle subscribers.
    deferred.resolve({
      status: 201,
      body: JSON.stringify({
        ok: true,
        version: 9,
        item: {
          id: "archive-9",
          kind: "file",
          name: "large-archive.bin",
          mimeType: "application/octet-stream",
          sizeBytes: 1_000_000,
          isImage: false,
          sourceClient: "ios",
          sourceLabel: "iOS",
          createdAt: "2026-11-30T02:00:00.000Z",
          expiresAt: "2026-12-07T02:00:00.000Z",
        },
      }),
    });

    await started!.promise;
    expect(snapshotListener).toHaveBeenCalledTimes(4);
    expect(lifecycleListener).toHaveBeenCalledTimes(2);
    expect(getFileTransferLifecycleSnapshot().busy).toBe(false);
    expect(getFileTransferLifecycleSnapshot().lastNotice?.status).toBe("completed");

    unsubSnapshot();
    unsubLifecycle();
  });
});
