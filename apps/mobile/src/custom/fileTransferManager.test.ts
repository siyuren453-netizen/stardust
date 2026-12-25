import { EnvironmentId } from "@t3tools/contracts";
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
  __setFileTransferSandboxCleanupForTests,
  applyFileTransferCompletionToDropboxStates,
  cancelActiveFileTransfer,
  clearFileTransferNotice,
  dismissFailedFileTransfer,
  doesFileTransferCompletionMatchHost,
  getFileTransferLifecycleSnapshot,
  getFileTransferLifecycleSnapshotForHost,
  getFileTransferManagerSnapshot,
  getFileTransferManagerSnapshotForHost,
  resolveFileTransferHostKey,
  resumeInterruptedUploadsForHost,
  retryFailedFileTransfer,
  startDropboxDownload,
  startDropboxUploadBatch,
  startHostFsDownload,
  startHostFsUploadBatch,
  subscribeFileTransferCompletion,
  subscribeFileTransferLifecycle,
  subscribeFileTransferLifecycleForHost,
  subscribeFileTransferManager,
  subscribeFileTransferManagerForHost,
  type FileTransferCompletionEvent,
  type ScopedDropboxStateMap,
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
    let now = 1_000_000;
    __setFileTransferManagerClockForTests(() => now);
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
    now += FILE_TRANSFER_PROGRESS_THROTTLE_MS;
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
    now += FILE_TRANSFER_PROGRESS_THROTTLE_MS;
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
      message: "Uploaded “demo-video.mp4” to the inbox.",
    });

    // Dismissing notice cleans up lastNotice.
    clearFileTransferNotice();
    expect(getFileTransferManagerSnapshot().lastNotice).toBeNull();
  });

  it("resumes live download progress after re-entering screen and notifies downloads listener on completion", async () => {
    let now = 2_000_000;
    __setFileTransferManagerClockForTests(() => now);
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

    now += FILE_TRANSFER_PROGRESS_THROTTLE_MS;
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
    expect(outcome.notice.message).toBe("Uploaded 1 file to D:\\Uploads. The rest were cancelled.");
    expect(completions).toHaveLength(1);
    expect(getFileTransferManagerSnapshot().activeTask).toBeNull();
    expect(cancelActiveFileTransfer()).toBe(false);

    unsubCompletion();
  });

  it("retains a failed download across transfers and retries the same remote file", async () => {
    const hostKey = resolveFileTransferHostKey(null, CONNECTION);
    const transport = vi
      .fn(async (_input: MobileFileTransferDownloadTransportInput) => ({
        localUri: "file:///doc/glimmer-downloads/missing-1/expired.zip",
      }))
      .mockRejectedValueOnce(new Error("Server returned HTTP 404"))
      .mockRejectedValueOnce(new Error("Network unavailable"));
    const failedStart = startDropboxDownload({
      connection: CONNECTION,
      item: makeDropboxFileItem({ id: "missing-1", name: "expired.zip" }),
      transport,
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
    const [firstFailure] = getFileTransferLifecycleSnapshotForHost(hostKey).failedTransfers;
    expect(firstFailure).toMatchObject({
      direction: "download",
      fileName: "expired.zip",
      reason: "文件已不存在或已过期清理。",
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
    expect(getFileTransferLifecycleSnapshotForHost(hostKey).failedTransfers).toEqual([
      firstFailure,
    ]);

    await retryFailedFileTransfer(hostKey, firstFailure!.id, CONNECTION)!.promise;
    expect(getFileTransferLifecycleSnapshotForHost(hostKey).failedTransfers).toMatchObject([
      { id: firstFailure!.id, fileName: "expired.zip" },
    ]);
    const retry = retryFailedFileTransfer(hostKey, firstFailure!.id, CONNECTION);
    expect((await retry!.promise).refreshDownloads).toBe(true);
    const [originalInput, secondInput, thirdInput] = transport.mock.calls.map(([input]) => input);
    expect(secondInput?.url).toBe(originalInput?.url);
    expect(thirdInput?.url).toBe(originalInput?.url);
    expect(getFileTransferLifecycleSnapshotForHost(hostKey).failedTransfers).toEqual([]);
  });

  it("retries only the failed uploads in a mixed batch with their original local files", async () => {
    const hostKey = resolveFileTransferHostKey(null, CONNECTION);
    const seen: string[] = [];
    const start = startHostFsUploadBatch({
      connection: CONNECTION,
      targetDir: "D:\\Uploads",
      entries: [
        { uri: "file:///cache/sent.pdf", name: "sent.pdf" },
        { uri: "file:///cache/retry.pdf", name: "retry.pdf" },
        { uri: "file:///cache/ignore.pdf", name: "ignore.pdf" },
      ],
      transport: async ({ fileUri }) => {
        const firstAttempt = !seen.includes(fileUri);
        seen.push(fileUri);
        if (firstAttempt && !fileUri.endsWith("sent.pdf")) {
          const error = new Error("Transfer interrupted");
          error.name = "AbortError";
          throw error;
        }
        const name = fileUri.split("/").at(-1)!;
        return {
          status: 201,
          body: JSON.stringify({
            ok: true,
            entry: {
              name,
              path: `D:\\Uploads\\${name}`,
              kind: "file",
              size: 1024,
              mtimeMs: 1_760_000_000_000,
              isImage: false,
            },
          }),
        };
      },
    });
    expect(await start!.promise).toMatchObject({ status: "failed", refreshHostDir: "D:\\Uploads" });
    const [retry, ignore] = getFileTransferLifecycleSnapshotForHost(hostKey).failedTransfers;
    expect(retry).toMatchObject({
      direction: "upload",
      fileName: "retry.pdf",
      reason: "Upload interrupted. Try again.",
    });

    dismissFailedFileTransfer(hostKey, ignore!.id);
    expect(getFileTransferLifecycleSnapshotForHost(hostKey).failedTransfers).toEqual([retry]);
    const retried = retryFailedFileTransfer(hostKey, retry!.id, CONNECTION);
    expect(await retried!.promise).toMatchObject({
      status: "completed",
      refreshHostDir: "D:\\Uploads",
    });
    expect(seen).toEqual([
      "file:///cache/sent.pdf",
      "file:///cache/retry.pdf",
      "file:///cache/ignore.pdf",
      "file:///cache/retry.pdf",
    ]);
    expect(getFileTransferLifecycleSnapshotForHost(hostKey).failedTransfers).toEqual([]);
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

    // Even a >= 1% jump stays throttled while elapsedMs < FILE_TRANSFER_PROGRESS_THROTTLE_MS.
    now += 15;
    capturedInput!.onProgress?.({
      bytesTransferred: 20_000,
      totalBytes: 1_000_000,
      fraction: 0.02,
    });
    expect(snapshotListener).toHaveBeenCalledTimes(2);
    expect(getFileTransferManagerSnapshot().activeTask?.bytesTransferred).toBe(3_500);

    // Once the throttle window elapses, the updated percentage emits.
    now += FILE_TRANSFER_PROGRESS_THROTTLE_MS;
    capturedInput!.onProgress?.({
      bytesTransferred: 20_000,
      totalBytes: 1_000_000,
      fraction: 0.02,
    });
    expect(snapshotListener).toHaveBeenCalledTimes(3);
    expect(getFileTransferManagerSnapshot().activeTask?.percent).toBe(2);
    expect(lifecycleListener).toHaveBeenCalledTimes(1);

    // Reaching 100% flushes immediately even inside the throttle window.
    now += 10;
    capturedInput!.onProgress?.({
      bytesTransferred: 1_000_000,
      totalBytes: 1_000_000,
      fraction: 1,
    });
    expect(snapshotListener).toHaveBeenCalledTimes(4);
    expect(getFileTransferManagerSnapshot().activeTask?.percent).toBe(100);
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
    expect(snapshotListener).toHaveBeenCalledTimes(5);
    expect(lifecycleListener).toHaveBeenCalledTimes(2);
    expect(getFileTransferLifecycleSnapshot().busy).toBe(false);
    expect(getFileTransferLifecycleSnapshot().lastNotice?.status).toBe("completed");

    unsubSnapshot();
    unsubLifecycle();
  });

  it("isolates upload progress, notices, and dropbox list/revision updates by environmentId when switching from host A to host B", async () => {
    let now = 3_000_000;
    __setFileTransferManagerClockForTests(() => now);
    const envA = EnvironmentId.make("env-host-a");
    const envB = EnvironmentId.make("env-host-b");
    const connA: CustomServerConnection = {
      httpBaseUrl: "http://192.168.1.10:3773",
      bearerToken: "token-a",
    };
    const connB: CustomServerConnection = {
      httpBaseUrl: "http://192.168.1.20:3773",
      bearerToken: "token-b",
    };
    const hostKeyA = resolveFileTransferHostKey(envA, connA)!;
    const hostKeyB = resolveFileTransferHostKey(envB, connB)!;

    const itemA0 = makeDropboxFileItem({ id: "item-a-0", name: "existing-a.txt" });
    const itemB0 = makeDropboxFileItem({ id: "item-b-0", name: "existing-b.txt" });
    let dropboxStateByHost: ScopedDropboxStateMap = {
      [hostKeyA]: {
        hostKey: hostKeyA,
        environmentId: envA,
        version: 5,
        retentionDays: 7,
        maxFileBytes: 500 * 1024 * 1024,
        items: [itemA0],
        loaded: true,
        error: null,
      },
      [hostKeyB]: {
        hostKey: hostKeyB,
        environmentId: envB,
        version: 2,
        retentionDays: 7,
        maxFileBytes: 500 * 1024 * 1024,
        items: [itemB0],
        loaded: true,
        error: null,
      },
    };
    const initialHostBState = dropboxStateByHost[hostKeyB]!;

    const deferredA = createDeferred<MobileFileTransferUploadTransportOutput>();
    let capturedInputA: MobileFileTransferUploadTransportInput | null = null;

    const hostAListener = vi.fn();
    const hostBListener = vi.fn();
    const hostBLifecycleListener = vi.fn();
    const completionEvents: FileTransferCompletionEvent[] = [];

    const unsubA = subscribeFileTransferManagerForHost(hostKeyA, hostAListener);
    const unsubB = subscribeFileTransferManagerForHost(hostKeyB, hostBListener);
    const unsubBLifecycle = subscribeFileTransferLifecycleForHost(hostKeyB, hostBLifecycleListener);
    const unsubCompletion = subscribeFileTransferCompletion((event) => {
      completionEvents.push(event);
      dropboxStateByHost = applyFileTransferCompletionToDropboxStates(dropboxStateByHost, event, {
        fallbackRetentionDays: 7,
        fallbackMaxFileBytes: 500 * 1024 * 1024,
      }).nextByHost;
    });

    // 1. Start uploading to host A.
    const startedA = startDropboxUploadBatch({
      connection: connA,
      environmentId: envA,
      entries: [
        {
          uri: "file:///cache/photo-a.jpg",
          name: "photo-a.jpg",
          mimeType: "image/jpeg",
          sizeBytes: 10_000,
        },
      ],
      maxFileBytes: 500 * 1024 * 1024,
      sourceClient: "ios",
      transport: async (input) => {
        capturedInputA = input;
        return await deferredA.promise;
      },
    });
    expect(startedA).not.toBeNull();
    expect(getFileTransferManagerSnapshotForHost(hostKeyA).activeTask).toMatchObject({
      environmentId: envA,
      hostKey: hostKeyA,
      fileName: "photo-a.jpg",
    });
    expect(getFileTransferLifecycleSnapshotForHost(hostKeyA).busy).toBe(true);

    // 2. Switch UI to host B while host A upload is still in progress.
    expect(getFileTransferManagerSnapshotForHost(hostKeyB).activeTask).toBeNull();
    expect(getFileTransferLifecycleSnapshotForHost(hostKeyB).busy).toBe(false);
    expect(hostBListener).not.toHaveBeenCalled();
    expect(hostBLifecycleListener).not.toHaveBeenCalled();

    await vi.waitFor(() => {
      expect(capturedInputA).not.toBeNull();
    });

    // Host A progress updates only notify host A, never host B.
    now += FILE_TRANSFER_PROGRESS_THROTTLE_MS;
    capturedInputA!.onProgress?.({
      bytesTransferred: 5_000,
      totalBytes: 10_000,
      fraction: 0.5,
    });
    expect(getFileTransferManagerSnapshotForHost(hostKeyA).activeTask?.percent).toBe(50);
    expect(getFileTransferManagerSnapshotForHost(hostKeyB).activeTask).toBeNull();
    expect(hostBListener).not.toHaveBeenCalled();

    // Cancelling on host B must NOT abort host A's transfer.
    expect(cancelActiveFileTransfer(hostKeyB)).toBe(false);
    expect(capturedInputA!.signal?.aborted).toBe(false);

    // 3. Host A finishes while user is still viewing host B.
    const uploadedItemA = makeDropboxFileItem({
      id: "item-a-6",
      name: "photo-a.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 10_000,
      isImage: true,
      sourceClient: "ios",
      sourceLabel: "iOS",
    });
    deferredA.resolve({
      status: 201,
      body: JSON.stringify({
        ok: true,
        version: 19,
        item: uploadedItemA,
      }),
    });

    const outcomeA = await startedA!.promise;
    expect(outcomeA.environmentId).toBe(envA);
    expect(outcomeA.hostKey).toBe(hostKeyA);
    expect(completionEvents).toHaveLength(1);
    expect(doesFileTransferCompletionMatchHost(outcomeA, hostKeyB, envB)).toBe(false);
    expect(doesFileTransferCompletionMatchHost(outcomeA, hostKeyA, envA)).toBe(true);

    // Host B's dropbox list, version, active task, and notice are completely untouched.
    expect(dropboxStateByHost[hostKeyB]).toBe(initialHostBState);
    expect(dropboxStateByHost[hostKeyB]?.items).toEqual([itemB0]);
    expect(dropboxStateByHost[hostKeyB]?.version).toBe(2);
    expect(getFileTransferManagerSnapshotForHost(hostKeyB).lastNotice).toBeNull();
    expect(hostBListener).not.toHaveBeenCalled();

    // 4. Switching back to host A reveals host A's uploaded file, revision, and notice.
    expect(dropboxStateByHost[hostKeyA]?.items.map((item) => item.id)).toEqual([
      "item-a-6",
      "item-a-0",
    ]);
    expect(dropboxStateByHost[hostKeyA]?.version).toBe(19);
    expect(getFileTransferManagerSnapshotForHost(hostKeyA).activeTask).toBeNull();
    expect(getFileTransferManagerSnapshotForHost(hostKeyA).lastNotice).toMatchObject({
      environmentId: envA,
      hostKey: hostKeyA,
      status: "completed",
      fileName: "photo-a.jpg",
    });

    // Clearing notice on host B does not erase host A's notice.
    clearFileTransferNotice(hostKeyB);
    expect(getFileTransferManagerSnapshotForHost(hostKeyA).lastNotice).not.toBeNull();

    unsubA();
    unsubB();
    unsubBLifecycle();
    unsubCompletion();
  });

  it("keeps host-fs uploads isolated across environments sharing the same folder path", async () => {
    const envA = EnvironmentId.make("env-pc-a");
    const envB = EnvironmentId.make("env-pc-b");
    const connA: CustomServerConnection = {
      httpBaseUrl: "http://192.168.1.30:3773",
      bearerToken: "token-a",
    };
    const connB: CustomServerConnection = {
      httpBaseUrl: "http://192.168.1.40:3773",
      bearerToken: "token-b",
    };
    const hostKeyB = resolveFileTransferHostKey(envB, connB)!;

    const deferredA = createDeferred<MobileFileTransferUploadTransportOutput>();
    const deferredB = createDeferred<MobileFileTransferUploadTransportOutput>();

    const startedA = startHostFsUploadBatch({
      connection: connA,
      environmentId: envA,
      targetDir: "D:\\Downloads",
      entries: [{ uri: "file:///cache/a.bin", name: "a.bin", sizeBytes: 512 }],
      transport: async () => await deferredA.promise,
    });
    // Starting an upload on host B while host A is active succeeds independently.
    const startedB = startHostFsUploadBatch({
      connection: connB,
      environmentId: envB,
      targetDir: "D:\\Downloads",
      entries: [{ uri: "file:///cache/b.bin", name: "b.bin", sizeBytes: 512 }],
      transport: async () => await deferredB.promise,
    });
    expect(startedA).not.toBeNull();
    expect(startedB).not.toBeNull();

    // Same-host duplicate start is still rejected.
    expect(
      startHostFsUploadBatch({
        connection: connA,
        environmentId: envA,
        targetDir: "D:\\Downloads",
        entries: [{ uri: "file:///cache/a2.bin", name: "a2.bin", sizeBytes: 512 }],
      }),
    ).toBeNull();

    deferredA.resolve({
      status: 201,
      body: JSON.stringify({
        ok: true,
        entry: {
          name: "a.bin",
          path: "D:\\Downloads\\a.bin",
          kind: "file",
          size: 512,
          mtimeMs: 1_760_000_000_000,
          isImage: false,
        },
      }),
    });

    const outcomeA = await startedA!.promise;
    expect(outcomeA.refreshHostDir).toBe("D:\\Downloads");
    expect(outcomeA.notice.message).toBe("Uploaded “a.bin” to D:\\Downloads.");
    expect(outcomeA.environmentId).toBe(envA);
    expect(doesFileTransferCompletionMatchHost(outcomeA, hostKeyB, envB)).toBe(false);
    // Host B transfer remains active and untouched.
    expect(getFileTransferManagerSnapshotForHost(hostKeyB).activeTask?.fileName).toBe("b.bin");

    deferredB.resolve({
      status: 201,
      body: JSON.stringify({
        ok: true,
        entry: {
          name: "b.bin",
          path: "D:\\Downloads\\b.bin",
          kind: "file",
          size: 512,
          mtimeMs: 1_760_000_001_000,
          isImage: false,
        },
      }),
    });

    const outcomeB = await startedB!.promise;
    expect(outcomeB.environmentId).toBe(envB);
    expect(doesFileTransferCompletionMatchHost(outcomeB, hostKeyB, envB)).toBe(true);
    expect(getFileTransferManagerSnapshotForHost(hostKeyB).activeTask).toBeNull();
  });

  it("auto-cleans DocumentPicker sandbox copies on upload success and failure dismissal while preserving failed files for retry", async () => {
    const cleanedUris: string[] = [];
    __setFileTransferSandboxCleanupForTests((uri) => {
      cleanedUris.push(uri);
      return true;
    });
    const hostKey = resolveFileTransferHostKey(null, CONNECTION);

    const started = startHostFsUploadBatch({
      connection: CONNECTION,
      targetDir: "D:\\Uploads",
      entries: [
        {
          uri: "file:///sandbox/Caches/DocumentPicker/ok.zip",
          name: "ok.zip",
          cleanupAfterUpload: true,
        },
        {
          uri: "file:///sandbox/Caches/DocumentPicker/fail.zip",
          name: "fail.zip",
          cleanupAfterUpload: true,
        },
      ],
      transport: async ({ fileUri }) => {
        if (fileUri.endsWith("fail.zip")) {
          return { status: 500, body: JSON.stringify({ error: "disk full" }) };
        }
        return {
          status: 201,
          body: JSON.stringify({
            ok: true,
            entry: {
              name: "ok.zip",
              path: "D:\\Uploads\\ok.zip",
              kind: "file",
              size: 1024,
              mtimeMs: 1_760_000_000_000,
              isImage: false,
            },
          }),
        };
      },
    });

    await started!.promise;
    // Successful upload cleaned immediately; failed upload kept on disk so user can retry.
    expect(cleanedUris).toEqual(["file:///sandbox/Caches/DocumentPicker/ok.zip"]);

    const [failed] = getFileTransferLifecycleSnapshotForHost(hostKey).failedTransfers;
    expect(failed?.fileName).toBe("fail.zip");
    const retry = retryFailedFileTransfer(hostKey, failed!.id, CONNECTION);
    expect(cancelActiveFileTransfer(hostKey)).toBe(true);
    expect((await retry!.promise).status).toBe("cancelled");
    expect(getFileTransferLifecycleSnapshotForHost(hostKey).failedTransfers).toEqual([failed]);
    expect(cleanedUris).toEqual(["file:///sandbox/Caches/DocumentPicker/ok.zip"]);
    dismissFailedFileTransfer(hostKey, failed!.id);
    expect(cleanedUris).toEqual([
      "file:///sandbox/Caches/DocumentPicker/ok.zip",
      "file:///sandbox/Caches/DocumentPicker/fail.zip",
    ]);
  });

  it("queues rapid transfer taps serially on the same host and deduplicates repeated downloads", async () => {
    const hostKey = resolveFileTransferHostKey(null, CONNECTION)!;
    const firstDeferred = createDeferred<MobileFileTransferDownloadTransportOutput>();
    const secondDeferred = createDeferred<MobileFileTransferDownloadTransportOutput>();
    const startedOrder: string[] = [];

    const first = startDropboxDownload({
      connection: CONNECTION,
      item: makeDropboxFileItem({ id: "q-1", name: "first.pdf" }),
      queueWhenBusy: true,
      transport: async () => {
        startedOrder.push("q-1");
        return await firstDeferred.promise;
      },
    });
    const duplicate = startDropboxDownload({
      connection: CONNECTION,
      item: makeDropboxFileItem({ id: "q-1", name: "first.pdf" }),
      queueWhenBusy: true,
      transport: async () => {
        startedOrder.push("q-1-dup");
        return { localUri: "file:///dup" };
      },
    });
    const second = startDropboxDownload({
      connection: CONNECTION,
      item: makeDropboxFileItem({ id: "q-2", name: "second.pdf" }),
      queueWhenBusy: true,
      transport: async () => {
        startedOrder.push("q-2");
        return await secondDeferred.promise;
      },
    });

    expect(first).not.toBeNull();
    expect(duplicate).toBeNull();
    expect(second).not.toBeNull();
    expect(getFileTransferManagerSnapshotForHost(hostKey).queuedCount).toBe(1);
    expect(getFileTransferLifecycleSnapshotForHost(hostKey).queuedCount).toBe(1);

    await vi.waitFor(() => expect(startedOrder).toEqual(["q-1"]));
    firstDeferred.resolve({ localUri: "file:///cache/first.pdf" });
    const firstOutcome = await first!.promise;
    expect(firstOutcome.status).toBe("completed");

    await vi.waitFor(() => expect(startedOrder).toEqual(["q-1", "q-2"]));
    expect(getFileTransferManagerSnapshotForHost(hostKey).queuedCount).toBe(0);
    secondDeferred.resolve({ localUri: "file:///cache/second.pdf" });
    const secondOutcome = await second!.promise;
    expect(secondOutcome.status).toBe("completed");
    expect(getFileTransferManagerSnapshotForHost(hostKey).activeTask).toBeNull();
  });

  it("resumes interrupted chunked uploads automatically when returning to foreground", async () => {
    const hostKey = resolveFileTransferHostKey(null, CONNECTION)!;
    let attempt = 0;
    const initial = startDropboxUploadBatch({
      connection: CONNECTION,
      entries: [
        {
          uri: "file:///cache/big-recording.mov",
          name: "big-recording.mov",
          mimeType: "video/quicktime",
          sizeBytes: 12 * 1024 * 1024,
        },
      ],
      maxFileBytes: 500 * 1024 * 1024,
      sourceClient: "ios",
      transport: async () => {
        attempt += 1;
        if (attempt === 1) {
          const error = new Error("Connection lost in background");
          error.name = "AbortError";
          throw error;
        }
        return {
          status: 201,
          body: JSON.stringify({
            ok: true,
            version: 9,
            item: {
              id: "mov-9",
              kind: "file",
              name: "big-recording.mov",
              mimeType: "video/quicktime",
              sizeBytes: 12 * 1024 * 1024,
              isImage: false,
              sourceClient: "ios",
              sourceLabel: "iOS",
              createdAt: "2026-12-20T00:00:00.000Z",
              expiresAt: "2026-12-27T00:00:00.000Z",
            },
          }),
        };
      },
    });

    const firstOutcome = await initial!.promise;
    expect(firstOutcome.status).toBe("failed");
    expect(getFileTransferLifecycleSnapshotForHost(hostKey).failedTransfers).toHaveLength(1);

    const resumedCount = resumeInterruptedUploadsForHost(hostKey, CONNECTION);
    expect(resumedCount).toBe(1);
    await vi.waitFor(() => {
      expect(getFileTransferManagerSnapshotForHost(hostKey).activeTask).toBeNull();
      expect(getFileTransferLifecycleSnapshotForHost(hostKey).failedTransfers).toEqual([]);
    });
    expect(attempt).toBe(2);
  });
});
