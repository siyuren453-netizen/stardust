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
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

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

  it("polls every 2s while active, stops immediately on pause/dispose, and cleans up timers", async () => {
    vi.useFakeTimers();
    let fetchCalls = 0;
    const receivedSnapshots: number[] = [];

    const mockFetch: typeof fetch = async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify(SAMPLE_RESPONSE), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const poller = createMobileSystemMetricsPoller({
      connection: {
        httpBaseUrl: "http://127.0.0.1:3773",
        bearerToken: "secret-token",
      },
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

    // Pausing stops polling immediately; advancing time makes 0 extra fetches.
    poller.pause();
    expect(poller.isRunning()).toBe(false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchCalls).toBe(3);

    // Resuming restarts polling cleanly.
    poller.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchCalls).toBe(4);

    // Disposing tears down completely; resume afterwards is a no-op.
    poller.dispose();
    expect(poller.isRunning()).toBe(false);
    poller.resume();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchCalls).toBe(4);
  });
});
