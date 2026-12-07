import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const appState = vi.hoisted(() => ({
  active: true,
  listeners: new Set<() => void>(),
}));
const nativeFetch = vi.hoisted(() => vi.fn<typeof fetch>());

vi.mock("../lib/appState", () => ({
  isAppActive: () => appState.active,
  subscribeAppState(listener: () => void) {
    appState.listeners.add(listener);
    return () => appState.listeners.delete(listener);
  },
}));
vi.mock("expo/fetch", () => ({ fetch: nativeFetch }));

import {
  buildSparklinePaths,
  createMobileSystemMetricsPoller,
  fetchMobileSystemMetrics,
  formatHostUptime,
  formatMetricBytes,
  formatNetworkSpeed,
  formatPercent,
  formatPlatformLabel,
  formatTemperature,
  parseMobileSystemMetricsPayload,
  resolveDiskSeverity,
  resolveTemperatureSeverity,
} from "./systemMetrics";

const SAMPLE_RESPONSE = {
  ok: true,
  snapshot: {
    sampledAt: "2026-11-29T12:00:00.000Z",
    hostname: "home-pc",
    platform: "win32",
    uptimeSec: 9_600,
    cpu: {
      model: "13th Gen Intel(R) Core(TM) i9-13900HX",
      logicalCores: 32,
      physicalCores: 24,
      usagePercent: 34.5,
    },
    memory: {
      totalBytes: 32 * 1024 * 1024 * 1024,
      usedBytes: 14 * 1024 * 1024 * 1024,
      freeBytes: 18 * 1024 * 1024 * 1024,
      usagePercent: 43.8,
      glimmerBytes: 512 * 1024 * 1024,
      glimmerProcessCount: 5,
    },
    gpu: {
      name: "NVIDIA GeForce RTX 4060 Laptop GPU",
      utilizationPercent: 28,
      memoryUsedBytes: 2 * 1024 * 1024 * 1024,
      memoryTotalBytes: 8 * 1024 * 1024 * 1024,
      memoryUsagePercent: 25,
      temperatureC: 49,
    },
    disks: [
      {
        mount: "C:",
        label: "Windows",
        totalBytes: 500 * 1024 * 1024 * 1024,
        usedBytes: 310 * 1024 * 1024 * 1024,
        freeBytes: 190 * 1024 * 1024 * 1024,
        usagePercent: 62,
      },
    ],
    network: {
      rxBytesPerSec: 128 * 1024,
      txBytesPerSec: 32 * 1024,
      totalRxBytes: 10_000_000,
      totalTxBytes: 4_000_000,
    },
    topProcesses: [
      {
        pid: 4000,
        name: "Glimmer",
        cpuPercent: 4.2,
        memoryBytes: 420 * 1024 * 1024,
        isGlimmer: true,
      },
    ],
  },
  history: [
    {
      ts: 1_760_000_000_000,
      cpuPercent: 34.5,
      memoryPercent: 43.8,
      gpuPercent: 28,
      rxBytesPerSec: 128 * 1024,
      txBytesPerSec: 32 * 1024,
    },
  ],
};

afterEach(() => {
  vi.useRealTimers();
});

describe("mobile systemMetrics formatters and geometry", () => {
  it("formats bytes, speeds, percentages, uptimes, and disk thresholds cleanly", () => {
    expect(formatMetricBytes(0)).toBe("0 B");
    expect(formatMetricBytes(2048)).toBe("2 KB");
    expect(formatMetricBytes(1.5 * 1024 * 1024 * 1024)).toBe("1.5 GB");
    expect(formatNetworkSpeed(512 * 1024)).toBe("512 KB/s");
    expect(formatPercent(43.8)).toBe("43.8%");
    expect(formatPercent(100)).toBe("100%");
    expect(formatHostUptime(45)).toBe("不足 1 分钟");
    expect(formatHostUptime(2 * 3600 + 40 * 60)).toBe("2 小时 40 分钟");
    expect(formatHostUptime(3 * 86400 + 2 * 3600)).toBe("3 天 2 小时");
    expect(formatPlatformLabel("win32")).toBe("Windows");
    expect(resolveDiskSeverity(70)).toBe("normal");
    expect(resolveDiskSeverity(88)).toBe("warning");
    expect(resolveDiskSeverity(95)).toBe("critical");

    expect(formatTemperature(null)).toBe("--");
    expect(formatTemperature(Number.NaN)).toBe("--");
    expect(formatTemperature(58.4)).toBe("58°C");
    expect(formatTemperature(58.6)).toBe("59°C");

    expect(resolveTemperatureSeverity(null, "cpu")).toBe("normal");
    expect(resolveTemperatureSeverity(69.9, "cpu")).toBe("normal");
    expect(resolveTemperatureSeverity(70, "cpu")).toBe("warning");
    expect(resolveTemperatureSeverity(84.9, "cpu")).toBe("warning");
    expect(resolveTemperatureSeverity(85, "cpu")).toBe("critical");

    expect(resolveTemperatureSeverity(null, "gpu")).toBe("normal");
    expect(resolveTemperatureSeverity(69.9, "gpu")).toBe("normal");
    expect(resolveTemperatureSeverity(70, "gpu")).toBe("warning");
    expect(resolveTemperatureSeverity(81.9, "gpu")).toBe("warning");
    expect(resolveTemperatureSeverity(82, "gpu")).toBe("critical");
  });

  it("computes sparkline SVG paths accurately", () => {
    expect(buildSparklinePaths({ values: [], width: 200, height: 80 })).toEqual({
      linePath: "",
      areaPath: "",
      lastPoint: null,
    });

    const single = buildSparklinePaths({ values: [25], width: 100, height: 100, padding: 0 });
    expect(single.linePath).toBe("M 0 75 L 100 75");
    expect(single.lastPoint).toEqual({ x: 100, y: 75 });

    const multi = buildSparklinePaths({
      values: [0, 50, 100],
      width: 200,
      height: 100,
      padding: 0,
      maxValue: 100,
    });
    expect(multi.linePath).toBe("M 0 100 L 100 50 L 200 0");
    expect(multi.areaPath).toBe("M 0 100 L 100 50 L 200 0 L 200 100 L 0 100 Z");
  });

  it("parses valid payloads and rejects malformed payloads", () => {
    expect(parseMobileSystemMetricsPayload(null)).toBeNull();
    const parsed = parseMobileSystemMetricsPayload(SAMPLE_RESPONSE);
    expect(parsed?.snapshot.hostname).toBe("home-pc");
    expect(parsed?.snapshot.cpu.temperatureC).toBeNull();
    expect(parsed?.snapshot.cpu.temperatureSource).toBeNull();
    expect(parsed?.snapshot.gpu?.temperatureC).toBe(49);
    expect(parsed?.history).toHaveLength(1);
    expect(parsed?.history[0]?.cpuTempC).toBeNull();
    expect(parsed?.history[0]?.gpuTempC).toBeNull();

    const withTemps = parseMobileSystemMetricsPayload({
      ...SAMPLE_RESPONSE,
      snapshot: {
        ...SAMPLE_RESPONSE.snapshot,
        cpu: {
          ...SAMPLE_RESPONSE.snapshot.cpu,
          temperatureC: 61.8,
          temperatureSource: "cpu_sensor",
        },
      },
      history: [
        {
          ...SAMPLE_RESPONSE.history[0],
          cpuTempC: 61.8,
          gpuTempC: 49,
        },
      ],
    });
    expect(withTemps?.snapshot.cpu.temperatureC).toBe(61.8);
    expect(withTemps?.snapshot.cpu.temperatureSource).toBe("cpu_sensor");
    expect(withTemps?.history[0]?.cpuTempC).toBe(61.8);
    expect(withTemps?.history[0]?.gpuTempC).toBe(49);
  });
});

describe("mobile systemMetrics fetch & poller lifecycle", () => {
  const connection = {
    httpBaseUrl: "http://127.0.0.1:3773",
    bearerToken: "secret-token",
  };

  afterEach(() => {
    appState.active = true;
    appState.listeners.clear();
    nativeFetch.mockReset();
  });

  function setAppActive(active: boolean) {
    appState.active = active;
    for (const listener of appState.listeners) listener();
  }

  it("fetches metrics with DPoP proof headers and handles 401 errors", async () => {
    const seenHeaders: Array<Record<string, string>> = [];
    const mockFetch: typeof fetch = async (_url, init) => {
      seenHeaders.push((init?.headers ?? {}) as Record<string, string>);
      return new Response(JSON.stringify(SAMPLE_RESPONSE), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const result = await fetchMobileSystemMetrics({
      connection: {
        httpBaseUrl: "https://host.example.test",
        dpop: { accessToken: "tok-1" },
        createDpopProof: async () => "proof-jwt",
      },
      forceRefresh: true,
      fetchImpl: mockFetch,
    });

    expect(result.ok).toBe(true);
    expect(seenHeaders[0]?.Authorization).toBe("DPoP tok-1");
    expect(seenHeaders[0]?.DPoP).toBe("proof-jwt");

    const unauthResult = await fetchMobileSystemMetrics({
      connection: {
        httpBaseUrl: "https://host.example.test",
        bearerToken: "expired",
      },
      fetchImpl: async () =>
        new Response(JSON.stringify({ ok: false, error: "需要登录后才能查看电脑性能。" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        }),
    });
    expect(unauthResult.ok).toBe(false);
    if (!unauthResult.ok) {
      expect(unauthResult.statusCode).toBe(401);
    }
  });

  it("streams complete snapshots through native fetch and disconnects on background or disposal", async () => {
    vi.useFakeTimers();
    const sendFrames: Array<(data: string) => void> = [];
    const cancel = vi.fn();
    nativeFetch.mockImplementation(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              const encoder = new TextEncoder();
              sendFrames.push((data) => controller.enqueue(encoder.encode(data)));
            },
            cancel,
          }),
          { headers: { "content-type": "text/event-stream" } },
        ),
    );
    const onData = vi.fn();
    const poller = createMobileSystemMetricsPoller({ connection, onData });
    poller.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(nativeFetch).toHaveBeenCalledExactlyOnceWith(
      "http://127.0.0.1:3773/api/custom/system-metrics/events",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer secret-token",
          Accept: "text/event-stream",
        }),
      }),
    );
    const push = sendFrames[0]!;
    push(": connected\n\nevent: snapshot\ndata: ");
    push(`${JSON.stringify(SAMPLE_RESPONSE)}\n\n`);
    await vi.advanceTimersByTimeAsync(2_000);
    push(`event: snapshot\ndata: ${JSON.stringify(SAMPLE_RESPONSE)}\n\n`);
    await vi.advanceTimersByTimeAsync(0);
    expect(onData).toHaveBeenCalledTimes(2);
    expect(onData).toHaveBeenLastCalledWith(parseMobileSystemMetricsPayload(SAMPLE_RESPONSE));
    expect(nativeFetch).toHaveBeenCalledTimes(1);

    setAppActive(false);
    expect(nativeFetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(nativeFetch).toHaveBeenCalledTimes(1);

    setAppActive(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(nativeFetch).toHaveBeenCalledTimes(2);
    poller.dispose();
    expect(nativeFetch.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(appState.listeners.size).toBe(0);
  });

  it.each([404, 405, 200])("polls every 2s when SSE is unavailable (HTTP %s)", async (status) => {
    vi.useFakeTimers();
    let fetchCalls = 0;
    const receivedSnapshots: number[] = [];

    const mockFetch: typeof fetch = async (url) => {
      if (String(url).endsWith("/events")) return new Response(null, { status });
      fetchCalls += 1;
      return new Response(JSON.stringify(SAMPLE_RESPONSE), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const poller = createMobileSystemMetricsPoller({
      connection,
      intervalMs: 2_000,
      fetchImpl: mockFetch,
      onData: (payload) => {
        receivedSnapshots.push(payload.snapshot.cpu.usagePercent);
      },
    });

    expect(poller.isRunning()).toBe(false);
    expect(fetchCalls).toBe(0);

    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(poller.isRunning()).toBe(true);
    expect(fetchCalls).toBe(1);
    expect(receivedSnapshots).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetchCalls).toBe(2);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetchCalls).toBe(3);

    setAppActive(false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchCalls).toBe(3);

    setAppActive(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchCalls).toBe(4);

    poller.pause();
    expect(poller.isRunning()).toBe(false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchCalls).toBe(4);

    // Resuming restarts polling cleanly.
    poller.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchCalls).toBe(5);

    // Disposing tears down completely; resume afterwards is a no-op.
    poller.dispose();
    expect(poller.isRunning()).toBe(false);
    poller.resume();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchCalls).toBe(5);
  });

  it.each([
    { status: 401, fallback: false },
    { status: 403, fallback: false },
    { status: 401, fallback: true },
    { status: 403, fallback: true },
  ])("stops after HTTP $status with fallback=$fallback", async ({ status, fallback }) => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn<typeof fetch>(
      async (url) =>
        new Response(null, { status: fallback && String(url).endsWith("/events") ? 404 : status }),
    );
    const onError = vi.fn();
    const poller = createMobileSystemMetricsPoller({
      connection,
      fetchImpl,
      onData: vi.fn(),
      onError,
    });
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(onError).toHaveBeenCalledTimes(1);
    setAppActive(false);
    setAppActive(true);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchImpl).toHaveBeenCalledTimes(fallback ? 2 : 1);
    poller.dispose();
  });
});
