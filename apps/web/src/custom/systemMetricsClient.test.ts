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
    resolveWebCustomApiTarget: (environmentId?: EnvironmentId | null) =>
      actual.resolveWebCustomApiTarget(environmentId, customApiHarness.overrides ?? undefined),
    fetchWebCustomApi: vi.fn((path: string, options?: FetchWebCustomApiOptions) => {
      customApiHarness.calls.push({ path, options });
      return actual.fetchWebCustomApi(path, {
        ...options,
        ...customApiHarness.overrides,
      });
    }),
  };
});

import {
  buildSparklinePaths,
  buildSystemMetricsUrl,
  fetchSystemMetrics,
  formatHostUptime,
  formatMetricBytes,
  formatNetworkSpeed,
  formatPercent,
  formatPlatformLabel,
  formatTemperature,
  parseSystemMetricsPayload,
  resolveDiskSeverity,
  resolveTemperatureSeverity,
  subscribeSystemMetrics,
  type SystemMetricsConnectionState,
  type SystemMetricsPayload,
} from "./systemMetricsClient";

describe("systemMetricsClient pure helpers", () => {
  it("formats byte sizes, network speeds, percentages, and uptimes", () => {
    expect(formatMetricBytes(0)).toBe("0 B");
    expect(formatMetricBytes(-5)).toBe("0 B");
    expect(formatMetricBytes(512)).toBe("512 B");
    expect(formatMetricBytes(1536)).toBe("1.5 KB");
    expect(formatMetricBytes(640 * 1024 * 1024)).toBe("640 MB");
    expect(formatMetricBytes(16.5 * 1024 * 1024 * 1024)).toBe("16.5 GB");

    expect(formatNetworkSpeed(0)).toBe("0 B/s");
    expect(formatNetworkSpeed(256 * 1024)).toBe("256 KB/s");
    expect(formatNetworkSpeed(4.5 * 1024 * 1024)).toBe("4.5 MB/s");

    expect(formatPercent(0)).toBe("0%");
    expect(formatPercent(41.24)).toBe("41.2%");
    expect(formatPercent(100)).toBe("100%");
    expect(formatPercent(120)).toBe("100%");

    expect(formatHostUptime(30, "zh-CN")).toBe("不足 1 分钟");
    expect(formatHostUptime(18 * 60, "zh-CN")).toBe("18 分钟");
    expect(formatHostUptime(3 * 3600 + 25 * 60, "zh-CN")).toBe("3 小时 25 分钟");
    expect(formatHostUptime(2 * 86400 + 5 * 3600, "zh-CN")).toBe("2 天 5 小时");
    expect(formatHostUptime(2 * 86400 + 5 * 3600, "en")).toBe("2d 5h");

    expect(formatPlatformLabel("win32")).toBe("Windows");
    expect(formatPlatformLabel("darwin")).toBe("macOS");
    expect(formatPlatformLabel("linux")).toBe("Linux");
  });

  it("classifies disk usage warning thresholds accurately", () => {
    expect(resolveDiskSeverity(60)).toBe("normal");
    expect(resolveDiskSeverity(85)).toBe("normal");
    expect(resolveDiskSeverity(85.1)).toBe("warning");
    expect(resolveDiskSeverity(92)).toBe("warning");
    expect(resolveDiskSeverity(92.1)).toBe("critical");
  });

  it("formats temperatures and classifies CPU/GPU thermal severities accurately", () => {
    expect(formatTemperature(null)).toBe("--");
    expect(formatTemperature(Number.NaN)).toBe("--");
    expect(formatTemperature(Number.POSITIVE_INFINITY)).toBe("--");
    expect(formatTemperature(62)).toBe("62°C");
    expect(formatTemperature(62.4)).toBe("62°C");
    expect(formatTemperature(62.6)).toBe("63°C");
    expect(formatTemperature(-0.2)).toBe("0°C");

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

  it("builds valid SVG sparkline line and area paths", () => {
    expect(buildSparklinePaths({ values: [], width: 200, height: 100 })).toEqual({
      linePath: "",
      areaPath: "",
      lastPoint: null,
    });

    const single = buildSparklinePaths({ values: [50], width: 200, height: 100, padding: 10 });
    expect(single.linePath).toMatch(/^M 10 50 L 190 50$/);
    expect(single.areaPath).toContain("Z");
    expect(single.lastPoint).toEqual({ x: 190, y: 50 });

    const multi = buildSparklinePaths({
      values: [0, 50, 100],
      width: 220,
      height: 120,
      padding: 10,
      maxValue: 100,
    });
    expect(multi.linePath).toBe("M 10 110 L 110 60 L 210 10");
    expect(multi.areaPath).toBe("M 10 110 L 110 60 L 210 10 L 210 110 L 10 110 Z");
    expect(multi.lastPoint).toEqual({ x: 210, y: 10 });

    const sparse = buildSparklinePaths({
      values: [null, 25, null, 75],
      width: 100,
      height: 100,
      padding: 0,
      maxValue: 100,
    });
    expect(sparse.linePath).toBe("M 33.3 75 L 100 25");
  });

  it("parses server payloads and resolves URLs safely", () => {
    expect(buildSystemMetricsUrl("/api/custom/system-metrics", "http://127.0.0.1:3773")).toBe(
      "http://127.0.0.1:3773/api/custom/system-metrics",
    );
    expect(parseSystemMetricsPayload(null)).toBeNull();
    expect(parseSystemMetricsPayload({ snapshot: {} })).toBeNull();

    const parsed = parseSystemMetricsPayload({
      snapshot: {
        sampledAt: "2026-11-29T12:00:00.000Z",
        hostname: "dev-box",
        platform: "win32",
        uptimeSec: 3600,
        cpu: {
          model: "Intel i9",
          logicalCores: 32,
          physicalCores: 24,
          usagePercent: 42.5,
        },
        memory: {
          totalBytes: 16_000_000_000,
          usedBytes: 8_000_000_000,
          freeBytes: 8_000_000_000,
          usagePercent: 50,
          glimmerBytes: 512_000_000,
          glimmerProcessCount: 4,
        },
        gpu: null,
        disks: [
          {
            mount: "C:",
            label: "Windows",
            totalBytes: 500_000_000_000,
            usedBytes: 430_000_000_000,
            freeBytes: 70_000_000_000,
            usagePercent: 86,
          },
        ],
        network: {
          rxBytesPerSec: 2048,
          txBytesPerSec: 1024,
          totalRxBytes: 100_000,
          totalTxBytes: 50_000,
        },
        topProcesses: [
          { pid: 100, name: "Glimmer", cpuPercent: 5.2, memoryBytes: 400_000_000, isGlimmer: true },
        ],
      },
      history: [
        {
          ts: 1_760_000_000_000,
          cpuPercent: 42.5,
          memoryPercent: 50,
          gpuPercent: null,
          rxBytesPerSec: 2048,
          txBytesPerSec: 1024,
        },
      ],
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.snapshot.cpu.physicalCores).toBe(24);
    expect(parsed?.snapshot.cpu.temperatureC).toBeNull();
    expect(parsed?.snapshot.cpu.temperatureSource).toBeNull();
    expect(parsed?.snapshot.gpu).toBeNull();
    expect(parsed?.snapshot.disks[0]?.mount).toBe("C:");
    expect(parsed?.snapshot.topProcesses[0]?.isGlimmer).toBe(true);
    expect(parsed?.history).toHaveLength(1);
    expect(parsed?.history[0]?.cpuTempC).toBeNull();
    expect(parsed?.history[0]?.gpuTempC).toBeNull();

    const withTemps = parseSystemMetricsPayload({
      snapshot: {
        sampledAt: "2026-11-29T12:00:02.000Z",
        hostname: "dev-box",
        platform: "win32",
        uptimeSec: 3602,
        cpu: {
          model: "Intel i9",
          logicalCores: 32,
          physicalCores: 24,
          usagePercent: 45,
          temperatureC: 63.4,
          temperatureSource: "thermal_zone",
        },
        memory: {
          totalBytes: 16_000_000_000,
          usedBytes: 8_000_000_000,
          freeBytes: 8_000_000_000,
          usagePercent: 50,
          glimmerBytes: 512_000_000,
          glimmerProcessCount: 4,
        },
        gpu: {
          name: "RTX 4060",
          utilizationPercent: 30,
          memoryUsedBytes: 2_000_000_000,
          memoryTotalBytes: 8_000_000_000,
          memoryUsagePercent: 25,
          temperatureC: 54,
        },
        disks: [],
        network: { rxBytesPerSec: 0, txBytesPerSec: 0, totalRxBytes: 0, totalTxBytes: 0 },
        topProcesses: [],
      },
      history: [
        {
          ts: 1_760_000_002_000,
          cpuPercent: 45,
          memoryPercent: 50,
          gpuPercent: 30,
          rxBytesPerSec: 0,
          txBytesPerSec: 0,
          cpuTempC: 63.4,
          gpuTempC: 54,
        },
      ],
    });
    expect(withTemps?.snapshot.cpu.temperatureC).toBe(63.4);
    expect(withTemps?.snapshot.cpu.temperatureSource).toBe("thermal_zone");
    expect(withTemps?.snapshot.gpu?.temperatureC).toBe(54);
    expect(withTemps?.history[0]?.cpuTempC).toBe(63.4);
    expect(withTemps?.history[0]?.gpuTempC).toBe(54);
  });
});

const ENV_PRIMARY = EnvironmentId.make("env-metrics-primary");
const ENV_RELAY = EnvironmentId.make("env-metrics-relay");

function makeRelayConnection(accessToken = "dpop-metrics-token-1"): PreparedConnection {
  return {
    environmentId: ENV_RELAY,
    label: "Remote Metrics Host",
    httpBaseUrl: "https://env-metrics-relay.connect.t3.codes",
    socketUrl: "wss://env-metrics-relay.connect.t3.codes/ws",
    httpAuthorization: {
      _tag: "Dpop",
      accessToken,
      expiresAtEpochMs: Date.parse("2026-12-31T00:00:00.000Z"),
    },
    target: new RelayConnectionTarget({
      environmentId: ENV_RELAY,
      label: "Remote Metrics Host",
    }),
  };
}

function makeRawMetricsResponsePayload(cpuUsagePercent = 37.5) {
  return {
    ok: true,
    snapshot: {
      sampledAt: "2026-11-30T00:00:00.000Z",
      hostname: "relay-host",
      platform: "linux",
      uptimeSec: 7200,
      cpu: {
        model: "AMD EPYC",
        logicalCores: 16,
        physicalCores: 8,
        usagePercent: cpuUsagePercent,
      },
      memory: {
        totalBytes: 32_000_000_000,
        usedBytes: 12_000_000_000,
        freeBytes: 20_000_000_000,
        usagePercent: 37.5,
        glimmerBytes: 256_000_000,
        glimmerProcessCount: 3,
      },
      gpu: null,
      disks: [],
      network: {
        rxBytesPerSec: 1024,
        txBytesPerSec: 512,
        totalRxBytes: 10_000,
        totalTxBytes: 5_000,
      },
      topProcesses: [],
    },
    history: [
      {
        ts: Date.parse("2026-11-30T00:00:00.000Z"),
        cpuPercent: cpuUsagePercent,
        memoryPercent: 37.5,
        gpuPercent: null,
        rxBytesPerSec: 1024,
        txBytesPerSec: 512,
      },
    ],
  };
}

function installMockDocument(initialState: DocumentVisibilityState = "visible") {
  let visibilityState: DocumentVisibilityState = initialState;
  const listeners = new Set<() => void>();
  vi.stubGlobal("document", {
    get visibilityState() {
      return visibilityState;
    },
    addEventListener(type: string, listener: () => void) {
      if (type === "visibilitychange") {
        listeners.add(listener);
      }
    },
    removeEventListener(type: string, listener: () => void) {
      if (type === "visibilitychange") {
        listeners.delete(listener);
      }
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

function createSseStreamResponse(frames: readonly string[], keepOpen = true) {
  const encoder = new TextEncoder();
  let streamController!: ReadableStreamDefaultController<Uint8Array>;
  let closed = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
      for (const frame of frames) {
        controller.enqueue(encoder.encode(frame));
      }
      if (!keepOpen) {
        closed = true;
        controller.close();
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
    push(frame: string) {
      streamController.enqueue(encoder.encode(frame));
    },
    isClosed: () => closed,
    close() {
      if (!closed) {
        closed = true;
        streamController.close();
      }
    },
  };
}

function snapshotFrame(cpu: number) {
  return `event: snapshot\ndata: ${JSON.stringify(makeRawMetricsResponsePayload(cpu))}\n\n`;
}

async function flushMicrotasks(rounds = 40): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

describe("systemMetricsClient DPoP auth via fetchWebCustomApi & 401 storm protection", () => {
  const unsubscribers: Array<() => void> = [];
  const openStreams: Array<{ close: () => void }> = [];
  let initialLocale = "en";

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

  it("routes fetchSystemMetrics through fetchWebCustomApi with DPoP 401 single refresh retry and forwards environmentId & signal", async () => {
    const seenRequests: Array<{
      readonly url: string;
      readonly auth: string | undefined;
      readonly dpop: string | undefined;
      readonly signal: AbortSignal | null | undefined;
    }> = [];
    const fetchSpy = vi.fn<typeof fetch>(async (input, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenRequests.push({
        url: String(input),
        auth: headers.Authorization,
        dpop: headers.DPoP,
        signal: init?.signal,
      });
      if (seenRequests.length === 1) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
      }
      return new Response(JSON.stringify(makeRawMetricsResponsePayload(55.2)), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const refreshSpy = vi.fn(
      async (target: WebCustomApiTarget, rejected?: string): Promise<WebCustomApiTarget | null> => {
        expect(rejected).toBe("dpop-metrics-token-1");
        return {
          ...target,
          httpAuthorization: {
            _tag: "Dpop",
            accessToken: "dpop-metrics-token-2",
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

    const controller = new AbortController();
    const result = await fetchSystemMetrics({
      environmentId: ENV_RELAY,
      forceRefresh: true,
      signal: controller.signal,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.snapshot.cpu.usagePercent).toBe(55.2);
    }
    expect(customApiHarness.calls).toHaveLength(1);
    expect(customApiHarness.calls[0]?.path).toBe("/api/custom/system-metrics?refresh=1");
    expect(customApiHarness.calls[0]?.options?.environmentId).toBe(ENV_RELAY);
    expect(customApiHarness.calls[0]?.options?.signal).toBe(controller.signal);
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(seenRequests).toHaveLength(2);
    expect(seenRequests[0]).toMatchObject({
      url: "https://env-metrics-relay.connect.t3.codes/api/custom/system-metrics?refresh=1",
      auth: "DPoP dpop-metrics-token-1",
      dpop: "GET:https://env-metrics-relay.connect.t3.codes/api/custom/system-metrics?refresh=1:dpop-metrics-token-1",
      signal: controller.signal,
    });
    expect(seenRequests[1]).toMatchObject({
      url: "https://env-metrics-relay.connect.t3.codes/api/custom/system-metrics?refresh=1",
      auth: "DPoP dpop-metrics-token-2",
      dpop: "GET:https://env-metrics-relay.connect.t3.codes/api/custom/system-metrics?refresh=1:dpop-metrics-token-2",
      signal: controller.signal,
    });
  });

  it("stops the 2s polling storm after DPoP 401 retry stays unauthorized, exposes Chinese auth error, and recovers when visible again", async () => {
    const doc = installMockDocument("visible");
    let allowAuthorized = false;

    const fetchSpy = vi.fn<typeof fetch>(async () => {
      if (!allowAuthorized) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
      }
      const stream = createSseStreamResponse([snapshotFrame(61.5)]);
      openStreams.push(stream);
      return stream.response;
    });
    const refreshSpy = vi.fn(async (target: WebCustomApiTarget) => ({
      ...target,
      httpAuthorization: {
        _tag: "Dpop" as const,
        accessToken: "dpop-metrics-token-2",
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

    const states: SystemMetricsConnectionState[] = [];
    const errors: string[] = [];
    const snapshots: SystemMetricsPayload[] = [];

    unsubscribers.push(
      subscribeSystemMetrics({
        environmentId: ENV_RELAY,
        onSnapshot: (payload) => snapshots.push(payload),
        onStateChange: (state) => states.push(state),
        onError: (message) => errors.push(message),
      }),
    );

    await flushMicrotasks();

    // 1 initial SSE call + 1 DPoP refresh retry inside fetchWebCustomApi -> 2 raw fetches total.
    expect(customApiHarness.calls).toHaveLength(1);
    expect(customApiHarness.calls[0]?.path).toBe("/api/custom/system-metrics/events");
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(states).toEqual(["paused"]);
    expect(states).not.toContain("polling");
    expect(errors).toEqual(["当前连接鉴权已失效，请重新连接后再试。"]);

    // Advancing 30s must NOT trigger 2s fallback polling or 10s SSE retries.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(customApiHarness.calls).toHaveLength(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Returning to visibility recovers SSE streaming cleanly.
    allowAuthorized = true;
    doc.setVisibilityState("hidden");
    doc.dispatchVisibilityChange();
    expect(states.at(-1)).toBe("hidden");

    doc.setVisibilityState("visible");
    doc.dispatchVisibilityChange();
    await flushMicrotasks();

    expect(customApiHarness.calls).toHaveLength(2);
    expect(states.at(-1)).toBe("live");
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]?.snapshot.cpu.usagePercent).toBe(61.5);
  });

  it("halts fallback polling immediately on 403 and resumes when manual refresh succeeds or user resubscribes", async () => {
    installMockDocument("visible");
    let sseMode: 404 | "live" = 404;
    let pollStatus: 403 | 200 = 403;

    const fetchSpy = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes("/events")) {
        if (sseMode === 404) {
          return new Response(null, { status: 404 });
        }
        const stream = createSseStreamResponse([snapshotFrame(48)]);
        openStreams.push(stream);
        return stream.response;
      }
      if (pollStatus === 403) {
        return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 });
      }
      return new Response(JSON.stringify(makeRawMetricsResponsePayload(44)), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    customApiHarness.overrides = {
      fetchImpl: fetchSpy,
      nowMs: () => Date.parse("2026-11-30T00:00:00.000Z"),
      readPrimaryEnvId: () => ENV_PRIMARY,
      readConnection: (id) => (id === ENV_RELAY ? makeRelayConnection() : null),
      createDpopProof: async ({ accessToken }) => `proof:${accessToken}`,
    };

    const states: SystemMetricsConnectionState[] = [];
    const errors: string[] = [];
    const snapshots: SystemMetricsPayload[] = [];

    const unsubscribe = subscribeSystemMetrics({
      environmentId: ENV_RELAY,
      onSnapshot: (payload) => snapshots.push(payload),
      onStateChange: (state) => states.push(state),
      onError: (message) => errors.push(message),
    });
    unsubscribers.push(unsubscribe);

    await flushMicrotasks();

    expect(states).toEqual(["polling", "paused"]);
    expect(errors).toEqual(["当前连接鉴权已失效，请重新连接后再试。"]);
    const callsAfter403 = fetchSpy.mock.calls.length;
    expect(callsAfter403).toBe(2);

    await vi.advanceTimersByTimeAsync(25_000);
    expect(fetchSpy).toHaveBeenCalledTimes(callsAfter403);

    // User triggers manual refresh once reconnected -> succeeds and automatically resumes SSE subscription.
    sseMode = "live";
    pollStatus = 200;
    const refreshResult = await fetchSystemMetrics({
      environmentId: ENV_RELAY,
      forceRefresh: true,
    });
    expect(refreshResult.ok).toBe(true);
    await flushMicrotasks();

    expect(states.at(-1)).toBe("live");
    expect(snapshots.at(-1)?.snapshot.cpu.usagePercent).toBe(48);

    // Unsubscribing and resubscribing also works cleanly after an auth failure.
    unsubscribe();
    const resubSnapshots: SystemMetricsPayload[] = [];
    unsubscribers.push(
      subscribeSystemMetrics({
        environmentId: ENV_RELAY,
        onSnapshot: (payload) => resubSnapshots.push(payload),
      }),
    );
    await flushMicrotasks();
    expect(resubSnapshots).toHaveLength(1);
    expect(resubSnapshots[0]?.snapshot.cpu.usagePercent).toBe(48);
  });

  it("delivers full snapshots directly and closes the reader when hidden or unsubscribed", async () => {
    const doc = installMockDocument("hidden");
    const streams: ReturnType<typeof createSseStreamResponse>[] = [];
    const fetchSpy = vi.fn<typeof fetch>(async () => {
      const stream = createSseStreamResponse([": connected\n\n"]);
      openStreams.push(stream);
      streams.push(stream);
      return stream.response;
    });
    customApiHarness.overrides = { fetchImpl: fetchSpy };
    const onSnapshot = vi.fn();
    const onStateChange = vi.fn();
    const unsubscribe = subscribeSystemMetrics({ onSnapshot, onStateChange });
    unsubscribers.push(unsubscribe);
    expect(fetchSpy).not.toHaveBeenCalled();

    doc.setVisibilityState("visible");
    doc.dispatchVisibilityChange();
    await flushMicrotasks();
    const frame = snapshotFrame(30);
    streams[0]?.push(frame.slice(0, 24));
    streams[0]?.push(frame.slice(24));
    await vi.advanceTimersByTimeAsync(2_000);
    streams[0]?.push(snapshotFrame(40));
    await flushMicrotasks();

    expect(customApiHarness.calls.map(({ path }) => path)).toEqual([
      "/api/custom/system-metrics/events",
    ]);
    expect(onSnapshot.mock.calls.map(([payload]) => payload)).toEqual(
      [30, 40].map((cpu) => parseSystemMetricsPayload(makeRawMetricsResponsePayload(cpu))),
    );
    expect(onStateChange).toHaveBeenLastCalledWith("live");

    doc.setVisibilityState("hidden");
    doc.dispatchVisibilityChange();
    expect(onStateChange).toHaveBeenLastCalledWith("hidden");
    expect(customApiHarness.calls[0]?.options?.signal?.aborted).toBe(true);
    expect(streams[0]?.isClosed()).toBe(true);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    doc.setVisibilityState("visible");
    doc.dispatchVisibilityChange();
    await flushMicrotasks();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    unsubscribe();
    expect(streams[1]?.isClosed()).toBe(true);
  });

  it("backs off on transient errors and resets after receiving a snapshot", async () => {
    installMockDocument();
    const fetchSpy = vi
      .fn<typeof fetch>(async () => new Response(null, { status: 503 }))
      .mockImplementationOnce(async () => createSseStreamResponse([], false).response)
      .mockImplementationOnce(async () => new Response(null, { status: 503 }))
      .mockImplementationOnce(
        async () => createSseStreamResponse([snapshotFrame(40)], false).response,
      );
    customApiHarness.overrides = { fetchImpl: fetchSpy };
    const onStateChange = vi.fn();
    unsubscribers.push(subscribeSystemMetrics({ onSnapshot: vi.fn(), onStateChange }));
    await flushMicrotasks();
    expect(onStateChange).toHaveBeenLastCalledWith("reconnecting");
    await vi.advanceTimersByTimeAsync(1_500);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2_999);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(fetchSpy).toHaveBeenCalledTimes(4);
    expect(customApiHarness.calls.every(({ path }) => path.endsWith("/events"))).toBe(true);
  });
});
