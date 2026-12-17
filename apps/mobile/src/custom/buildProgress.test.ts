vi.mock("./customEventsClient", async (importOriginal) => {
  const original = await importOriginal<typeof import("./customEventsClient")>();
  return {
    ...original,
    subscribeCustomEvents: original.createCustomEventsClient({
      open: null,
      active: () => true,
      onActiveChange: () => () => {},
    }),
  };
});
import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  createBuildProgressStore,
  buildProgressItemsForThread,
  formatBuildProgressEta,
  formatBuildProgressPlatform,
  shouldPollBuildProgress,
  smoothBuildProgressEta,
  type BuildProgressItem,
  type BuildProgressFetchResult,
} from "./buildProgress";
import type { CustomServerConnection } from "./customHttp";

const environmentId = EnvironmentId.make("build-host");
const connection = { httpBaseUrl: "https://build.example", bearerToken: "test-bearer" };

function job(overrides: Partial<BuildProgressItem["job"]> = {}): BuildProgressItem["job"] {
  return {
    jobId: "build-1",
    project: "Glimmer",
    platform: "ios",
    version: "1.0.0",
    stage: "编译中",
    percent: 42,
    status: "running",
    startedAtMs: 1_000,
    updatedAtMs: 2_000,
    estimatedTotalMs: 65_000,
    estimatedRemainingMs: 64_000,
    ...overrides,
  };
}

describe("mobile build progress", () => {
  it("keeps unowned and historical jobs in the global list only", () => {
    const items = [
      { job: job({ jobId: "legacy" }), eta: null },
      { job: job({ jobId: "current", sourceThreadId: "thread-current" }), eta: null },
      { job: job({ jobId: "other", sourceThreadId: "thread-other" }), eta: null },
    ];
    expect(
      buildProgressItemsForThread(items, "thread-current").map(({ job: item }) => item.jobId),
    ).toEqual(["current"]);
    expect(buildProgressItemsForThread(items, null)).toBe(items);
  });

  it("smooths a changed estimate against the elapsed time and formats it in Chinese", () => {
    const initial = smoothBuildProgressEta(70_000, 1_000, null);
    const smoothed = smoothBuildProgressEta(84_000, 5_000, initial);
    expect(smoothed).toEqual({ remainingMs: 72_300, sampledAtMs: 5_000 });
    expect(formatBuildProgressEta(smoothed)).toBe("约 1 分 13 秒");
    expect(formatBuildProgressEta(smoothBuildProgressEta(0, 6_000, smoothed))).toBe("即将完成");
    expect(formatBuildProgressEta(smoothBuildProgressEta(-1, 6_000, smoothed))).toBe("估算中");
    expect(formatBuildProgressEta(smoothBuildProgressEta(3_660_000, 0, null))).toBe(
      "约 1 小时 1 分",
    );
    expect(["IOS", "android", "win32", "darwin", "other"].map(formatBuildProgressPlatform)).toEqual(
      ["iOS", "Android", "Windows", "macOS", "other"],
    );
  });

  it("requires the app, route, and connection to be active", () => {
    const enabled = { appActive: true, focused: true, visible: true, hasConnection: true };
    expect(shouldPollBuildProgress(enabled)).toBe(true);
    for (const key of ["appActive", "focused", "visible", "hasConnection"] as const) {
      expect(shouldPollBuildProgress({ ...enabled, [key]: false })).toBe(false);
    }
  });

  it("shares a poller, switches cadence as jobs start or finish, and aborts on the last unsubscribe", async () => {
    vi.useFakeTimers();
    try {
      const pending = Promise.withResolvers<BuildProgressFetchResult>();
      const fetchStatus = vi
        .fn<
          (
            _connection: CustomServerConnection,
            signal: AbortSignal,
          ) => Promise<BuildProgressFetchResult>
        >()
        .mockResolvedValueOnce({ jobs: [], history: [] })
        .mockResolvedValueOnce({ jobs: [job()], history: [] })
        .mockResolvedValueOnce({ jobs: [job({ status: "succeeded" })], history: [] })
        .mockReturnValueOnce(pending.promise);
      const store = createBuildProgressStore({
        fetchStatus,
        dismissJob: vi.fn(),
        now: () => 5_000,
      });
      const stopHome = store.subscribe(environmentId, { connection, onChange: vi.fn() });
      const stopThread = store.subscribe(environmentId, { connection, onChange: vi.fn() });
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchStatus).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(7_999);
      expect(fetchStatus).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchStatus).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(2_499);
      expect(fetchStatus).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchStatus).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(7_999);
      expect(fetchStatus).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(1);
      const signal = fetchStatus.mock.lastCall?.[1];
      expect(fetchStatus).toHaveBeenCalledTimes(4);
      stopHome();
      expect(signal?.aborted).toBe(false);
      stopThread();
      expect(signal?.aborted).toBe(true);
      pending.resolve({ jobs: [job()], history: [] });
      await vi.advanceTimersByTimeAsync(8_000);
      expect(store.getSnapshot(environmentId)).toEqual([]);
      expect(fetchStatus).toHaveBeenCalledTimes(4);
      expect(vi.getTimerCount()).toBe(0);

      fetchStatus.mockResolvedValueOnce({ jobs: [], history: [] });
      const stopOnResume = store.subscribe(environmentId, { connection, onChange: vi.fn() });
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchStatus).toHaveBeenCalledTimes(5);
      expect(vi.getTimerCount()).toBe(1);
      stopOnResume();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("orders active jobs first and removes only successfully dismissed results over the authenticated API", async () => {
    vi.useFakeTimers();
    try {
      const old = job({ jobId: "old", status: "succeeded", finishedAtMs: 9_000 });
      const failed = job({
        jobId: "failed/android",
        status: "failed",
        finishedAtMs: 12_000,
        estimatedRemainingMs: null,
        estimatedTotalMs: null,
      });
      const running = job();
      const response = (jobs: readonly BuildProgressItem["job"][]) =>
        Response.json({
          ok: true,
          jobs,
          historyAvgDurationMs: {},
          serverNowMs: 13_000,
          updatedAt: "now",
        });
      const latePoll = Promise.withResolvers<Response>();
      using fetch = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(response([old, running, failed]))
        .mockResolvedValueOnce(new Response(null, { status: 500 }))
        .mockReturnValueOnce(latePoll.promise)
        .mockResolvedValueOnce(new Response(null, { status: 204 }))
        .mockResolvedValueOnce(response([running, old]));
      const store = createBuildProgressStore();
      const stop = store.subscribe(environmentId, { connection, onChange: vi.fn() });
      const ids = () => store.getSnapshot(environmentId).map((item) => item.job.jobId);
      await vi.advanceTimersByTimeAsync(0);
      expect(ids()).toEqual([running.jobId, failed.jobId, old.jobId]);
      expect(fetch).toHaveBeenCalledWith(
        "https://build.example/api/custom/build-progress/status",
        expect.objectContaining({
          method: "GET",
          headers: expect.objectContaining({ Authorization: "Bearer test-bearer" }),
        }),
      );
      expect(await store.dismiss(environmentId, running.jobId)).toBe(false);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(await store.dismiss(environmentId, failed.jobId)).toBe(false);
      expect(ids()).toContain(failed.jobId);
      await vi.advanceTimersByTimeAsync(2_500);
      const staleSignal = fetch.mock.lastCall?.[1]?.signal;
      expect(await store.dismiss(environmentId, failed.jobId)).toBe(true);
      expect(fetch).toHaveBeenNthCalledWith(
        4,
        "https://build.example/api/custom/build-progress/jobs/failed%2Fandroid",
        expect.objectContaining({ method: "DELETE" }),
      );
      expect(staleSignal?.aborted).toBe(true);
      latePoll.resolve(response([old, running, failed]));
      await vi.advanceTimersByTimeAsync(0);
      expect(ids()).toEqual([running.jobId, old.jobId]);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps completed history out of a thread view and can send a finished artifact to file transfer", async () => {
    vi.useFakeTimers();
    try {
      const historical = job({
        jobId: "history-1",
        status: "succeeded",
        finishedAtMs: 12_000,
        artifactPath: "/Volumes/SSD/Releases/Glimmer.apk",
      });
      const fetchStatus = vi.fn().mockResolvedValue({ jobs: [], history: [historical] });
      const pushTransfer = vi.fn(async () => undefined);
      const store = createBuildProgressStore({
        fetchStatus,
        dismissJob: vi.fn(),
        pushTransfer,
        now: () => 13_000,
      });
      const stop = store.subscribe(environmentId, { connection, onChange: vi.fn() });
      await vi.advanceTimersByTimeAsync(0);
      expect(store.getSnapshot(environmentId)).toEqual([
        { job: historical, eta: null, historical: true },
      ]);
      expect(
        buildProgressItemsForThread(store.getSnapshot(environmentId), "thread-current"),
      ).toEqual([]);
      expect(await store.pushTransfer(environmentId, historical.jobId)).toBe(true);
      expect(pushTransfer).toHaveBeenCalledWith(
        connection,
        historical.jobId,
        expect.any(AbortSignal),
      );
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
