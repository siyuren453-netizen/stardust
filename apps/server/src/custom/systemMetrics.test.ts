import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
} from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import * as TestClock from "effect/testing/TestClock";
import { describe } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { makeSystemMetricsRoutes } from "./systemMetricsRoute.ts";
import {
  SYSTEM_METRICS_HISTORY_LIMIT,
  SYSTEM_METRICS_POLL_LEASE_MS,
  SYSTEM_METRICS_SAMPLE_INTERVAL_MS,
  SystemMetricsService,
  classifyLinuxHwmonChip,
  computeCpuUsagePercent,
  computeNetworkSpeed,
  isGlimmerProcess,
  makeSystemMetricsService,
  parseLinuxProcNetDev,
  parseLinuxTemperatureReadings,
  parseNvidiaSmiOutput,
  parsePosixPsOutput,
  parseWindowsProbeOutput,
  type CpuTimesSample,
  type GpuProbeResult,
  type HostBasicInfoSample,
  type OsProbeSampleResult,
  type SystemDiskMetrics,
  type SystemMetricsPayload,
} from "./systemMetricsService.ts";

const FIXED_START_MS = 1_760_000_000_000;

function makeCpuSample(busyTicks: number, idleTicks: number, cores = 4): CpuTimesSample[] {
  return Array.from({ length: cores }, () => ({
    user: busyTicks,
    nice: 0,
    sys: 0,
    idle: idleTicks,
    irq: 0,
  }));
}

function makeFakeHostReader() {
  let step = 0;
  return (): HostBasicInfoSample => {
    step += 1;
    return {
      hostname: "glimmer-host",
      platform: "win32",
      uptimeSec: 7_200 + step * 2,
      cpuModel: "13th Gen Intel(R) Core(TM) i9-13900HX",
      cpuTimes: makeCpuSample(step * 400, step * 600, 32),
      totalMemBytes: 32 * 1024 * 1024 * 1024,
      freeMemBytes: 12 * 1024 * 1024 * 1024,
      selfRssBytes: 180 * 1024 * 1024,
      serverPid: 4000,
      serverPpid: 3000,
    };
  };
}

function buildTestHandler(
  service: SystemMetricsService["Service"],
  credential: "read" | "wrong-scope" | "none",
) {
  const authLayer = Layer.mock(EnvironmentAuth.EnvironmentAuth)({
    authenticateHttpRequest: () =>
      credential === "none"
        ? Effect.fail(new EnvironmentAuth.ServerAuthInvalidCredentialError({}))
        : Effect.succeed({
            sessionId: AuthSessionId.make("system-metrics-test"),
            subject: "test",
            method: "browser-session-cookie",
            scopes:
              credential === "read"
                ? [AuthOrchestrationReadScope]
                : [AuthOrchestrationOperateScope],
          } as EnvironmentAuth.AuthenticatedSession),
  });
  const services = Layer.mergeAll(
    Layer.succeed(SystemMetricsService, service),
    authLayer,
    NodeServices.layer,
    NodeHttpPlatform.layer,
  );
  return HttpRouter.toWebHandler(
    makeSystemMetricsRoutes().pipe(HttpRouter.provideRequest(services)),
    { disableLogger: true },
  );
}

describe("SystemMetrics pure parsers and calculators", () => {
  it("computes accurate CPU usage percentage from tick deltas", () => {
    const t0 = makeCpuSample(100, 300, 4);
    const t1 = makeCpuSample(150, 350, 4);
    expect(computeCpuUsagePercent(t0, t1)).toBe(50);
    expect(computeCpuUsagePercent(null, t1)).toBe(0);
    expect(computeCpuUsagePercent(t1, t1)).toBe(0);
  });

  it("computes network throughput and clamps counter wraps or resets to zero", () => {
    const first = computeNetworkSpeed(null, {
      totalRxBytes: 10_000,
      totalTxBytes: 5_000,
      tsMs: 1_000,
    });
    expect(first.rxBytesPerSec).toBe(0);
    expect(first.txBytesPerSec).toBe(0);

    const second = computeNetworkSpeed(
      { totalRxBytes: 10_000, totalTxBytes: 5_000, tsMs: 1_000 },
      { totalRxBytes: 30_000, totalTxBytes: 9_000, tsMs: 3_000 },
    );
    expect(second.rxBytesPerSec).toBe(10_000);
    expect(second.txBytesPerSec).toBe(2_000);

    const wrapped = computeNetworkSpeed(
      { totalRxBytes: 30_000, totalTxBytes: 9_000, tsMs: 3_000 },
      { totalRxBytes: 500, totalTxBytes: 100, tsMs: 5_000 },
    );
    expect(wrapped.rxBytesPerSec).toBe(0);
    expect(wrapped.txBytesPerSec).toBe(0);
  });

  it("parses nvidia-smi CSV output and handles N/A fields", () => {
    const parsed = parseNvidiaSmiOutput("NVIDIA GeForce RTX 4060 Laptop GPU, 41, 1774, 8188, 50\n");
    expect(parsed).toEqual({
      name: "NVIDIA GeForce RTX 4060 Laptop GPU",
      utilizationPercent: 41,
      memoryUsedBytes: 1774 * 1024 * 1024,
      memoryTotalBytes: 8188 * 1024 * 1024,
      memoryUsagePercent: 21.7,
      temperatureC: 50,
    });

    const partial = parseNvidiaSmiOutput("Tesla T4, [N/A], 512, 4096, [Not Supported]\n");
    expect(partial?.utilizationPercent).toBe(0);
    expect(partial?.temperatureC).toBeNull();
    expect(partial?.memoryUsagePercent).toBe(12.5);

    expect(parseNvidiaSmiOutput("")).toBeNull();
  });

  it("parses Windows probe JSON, Linux /proc/net/dev, POSIX ps output, and Glimmer flags", () => {
    expect(isGlimmerProcess("Glimmer", 123, 4000, 3000)).toBe(true);
    expect(isGlimmerProcess("electron.exe", 124, 4000, 3000)).toBe(true);
    expect(isGlimmerProcess("node", 4000, 4000, 3000)).toBe(true);
    expect(isGlimmerProcess("chrome", 999, 4000, 3000)).toBe(false);

    const win = parseWindowsProbeOutput(
      JSON.stringify({
        rx: 123456,
        tx: 654321,
        gMem: 900_000_000,
        gCnt: 6,
        pCores: 24,
        drives: [
          { d: "C:", l: "Windows" },
          { d: "D:", l: "Data" },
        ],
        procs: [
          { p: 4000, n: "Glimmer", m: 500_000_000, c: 12.5, g: true },
          { p: 9001, n: "Code", m: 400_000_000, c: 3.1, g: false },
        ],
      }),
      4000,
      3000,
    );
    expect(win?.physicalCores).toBe(24);
    expect(win?.driveLabels).toEqual({ "C:": "Windows", "D:": "Data" });
    expect(win?.processes).toHaveLength(2);
    expect(win?.processes[0]?.isGlimmer).toBe(true);

    const procNet = parseLinuxProcNetDev(
      [
        "Inter-|   Receive                                                |  Transmit",
        " face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets",
        "    lo: 999999  100 0 0 0 0 0 0 999999 100 0 0 0 0 0 0",
        "  eth0: 50000   100 0 0 0 0 0 0 25000  100 0 0 0 0 0 0",
      ].join("\n"),
    );
    expect(procNet).toEqual({ totalRxBytes: 50000, totalTxBytes: 25000 });

    const ps = parsePosixPsOutput(
      "  4000  12.4 204800 node\n  9001   3.2 102400 vim\n",
      4000,
      3000,
    );
    expect(ps.glimmerProcessCount).toBe(1);
    expect(ps.glimmerBytes).toBe(204800 * 1024);
    expect(ps.processes[0]?.name).toBe("node");
  });

  it("parses Windows CPU temperatures and guards invalid ranges or sources", () => {
    const sensor = parseWindowsProbeOutput(
      JSON.stringify({
        rx: 100,
        tx: 50,
        gMem: 0,
        gCnt: 0,
        procs: [],
        cTemp: 64.46,
        cTempSrc: "cpu_sensor",
      }),
      4000,
      3000,
    );
    expect(sensor?.cpuTemperatureC).toBe(64.5);
    expect(sensor?.cpuTemperatureSource).toBe("cpu_sensor");

    const thermal = parseWindowsProbeOutput(
      JSON.stringify({
        rx: 100,
        tx: 50,
        gMem: 0,
        gCnt: 0,
        procs: [],
        cTemp: 52.3,
        cTempSrc: "thermal_zone",
      }),
      4000,
      3000,
    );
    expect(thermal?.cpuTemperatureC).toBe(52.3);
    expect(thermal?.cpuTemperatureSource).toBe("thermal_zone");

    const outOfRange = parseWindowsProbeOutput(
      JSON.stringify({
        rx: 100,
        tx: 50,
        gMem: 0,
        gCnt: 0,
        procs: [],
        cTemp: 140,
        cTempSrc: "cpu_sensor",
      }),
      4000,
      3000,
    );
    expect(outOfRange?.cpuTemperatureC).toBeNull();
    expect(outOfRange?.cpuTemperatureSource).toBeNull();

    const tooLow = parseWindowsProbeOutput(
      JSON.stringify({
        rx: 100,
        tx: 50,
        gMem: 0,
        gCnt: 0,
        procs: [],
        cTemp: 10,
        cTempSrc: "thermal_zone",
      }),
      4000,
      3000,
    );
    expect(tooLow?.cpuTemperatureC).toBeNull();
    expect(tooLow?.cpuTemperatureSource).toBeNull();

    const legacy = parseWindowsProbeOutput(
      JSON.stringify({ rx: 100, tx: 50, gMem: 0, gCnt: 0, procs: [] }),
      4000,
      3000,
    );
    expect(legacy?.cpuTemperatureC).toBeNull();
    expect(legacy?.cpuTemperatureSource).toBeNull();
  });

  it("classifies Linux hwmon chips and parses Linux millidegree readings accurately", () => {
    expect(classifyLinuxHwmonChip("coretemp")).toBe("cpu_sensor");
    expect(classifyLinuxHwmonChip("k10temp")).toBe("cpu_sensor");
    expect(classifyLinuxHwmonChip("zenpower")).toBe("cpu_sensor");
    expect(classifyLinuxHwmonChip("cpu_thermal")).toBe("cpu_sensor");
    expect(classifyLinuxHwmonChip("x86_pkg_temp")).toBe("cpu_sensor");
    expect(classifyLinuxHwmonChip("acpitz")).toBe("thermal_zone");
    expect(classifyLinuxHwmonChip("nvme")).toBeNull();
    expect(classifyLinuxHwmonChip("")).toBeNull();

    expect(
      parseLinuxTemperatureReadings([
        { raw: "48500\n", source: "cpu_sensor" },
        { raw: "63260\n", source: "cpu_sensor" },
        { raw: "71000\n", source: "thermal_zone" },
        { raw: "200000\n", source: "cpu_sensor" },
        { raw: "5000\n", source: "cpu_sensor" },
        { raw: "invalid", source: "cpu_sensor" },
      ]),
    ).toEqual({ temperatureC: 63.3, source: "cpu_sensor" });

    expect(
      parseLinuxTemperatureReadings([
        { raw: "0\n", source: "cpu_sensor" },
        { raw: "54200\n", source: "thermal_zone" },
        { raw: "58840\n", source: "thermal_zone" },
      ]),
    ).toEqual({ temperatureC: 58.8, source: "thermal_zone" });

    expect(parseLinuxTemperatureReadings([{ raw: "5000" }, { raw: "130000" }])).toBeNull();
    expect(parseLinuxTemperatureReadings([])).toBeNull();
  });
});

describe("SystemMetricsService strict on-demand lifecycle", () => {
  it.effect(
    "starts completely idle with zero probes, samples while subscribed, and stops immediately on unsubscribe",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(FIXED_START_MS);
        let osProbeCalls = 0;
        let gpuProbeCalls = 0;
        let diskReads = 0;
        let totalRx = 10_000;
        let totalTx = 5_000;

        const service = yield* makeSystemMetricsService({
          readHostBasicInfo: makeFakeHostReader(),
          probeOsMetrics: async ({ includeMetadata }): Promise<OsProbeSampleResult> => {
            osProbeCalls += 1;
            totalRx += 4_000;
            totalTx += 2_000;
            return {
              totalRxBytes: totalRx,
              totalTxBytes: totalTx,
              glimmerBytes: 640 * 1024 * 1024,
              glimmerProcessCount: 5,
              processes: [
                {
                  pid: 4000,
                  name: "Glimmer",
                  memoryBytes: 512 * 1024 * 1024,
                  cpuSeconds: osProbeCalls * 0.8,
                  isGlimmer: true,
                },
              ],
              ...(includeMetadata
                ? { physicalCores: 24, driveLabels: { "C:": "System", "D:": "Data" } }
                : {}),
              cpuTemperatureC: 61.5,
              cpuTemperatureSource: "cpu_sensor",
            };
          },
          probeGpuMetrics: async (): Promise<GpuProbeResult> => {
            gpuProbeCalls += 1;
            return {
              status: "ok",
              gpu: {
                name: "NVIDIA GeForce RTX 4060 Laptop GPU",
                utilizationPercent: 35,
                memoryUsedBytes: 2 * 1024 * 1024 * 1024,
                memoryTotalBytes: 8 * 1024 * 1024 * 1024,
                memoryUsagePercent: 25,
                temperatureC: 48,
              },
            };
          },
          readDisks: (labels): ReadonlyArray<SystemDiskMetrics> => {
            diskReads += 1;
            return [
              {
                mount: "C:",
                label: labels["C:"] ?? "",
                totalBytes: 500 * 1024 * 1024 * 1024,
                usedBytes: 300 * 1024 * 1024 * 1024,
                freeBytes: 200 * 1024 * 1024 * 1024,
                usagePercent: 60,
              },
            ];
          },
        });

        // 1. Completely idle at startup, even after time passes.
        yield* TestClock.adjust(Duration.seconds(30));
        const idleState = yield* service.getRuntimeState;
        expect(idleState.samplingActive).toBe(false);
        expect(idleState.subscriberCount).toBe(0);
        expect(idleState.sampleCount).toBe(0);
        expect(osProbeCalls).toBe(0);
        expect(gpuProbeCalls).toBe(0);
        expect(diskReads).toBe(0);

        // 2. Subscribing starts sampling and emits snapshots every 2s.
        const received: SystemMetricsPayload[] = [];
        const unsubscribe = yield* service.subscribe((payload) => {
          received.push(payload);
        });

        // Let forked fiber perform its immediate initial sample.
        yield* TestClock.adjust(Duration.millis(0));
        expect(received.length).toBe(1);
        expect(received[0]?.snapshot.cpu.physicalCores).toBe(24);
        expect(received[0]?.snapshot.cpu.temperatureC).toBe(61.5);
        expect(received[0]?.snapshot.cpu.temperatureSource).toBe("cpu_sensor");
        expect(received[0]?.snapshot.disks[0]?.label).toBe("System");
        expect(received[0]?.snapshot.gpu?.temperatureC).toBe(48);
        expect(received[0]?.history[0]?.cpuTempC).toBe(61.5);
        expect(received[0]?.history[0]?.gpuTempC).toBe(48);

        const activeState = yield* service.getRuntimeState;
        expect(activeState.samplingActive).toBe(true);
        expect(activeState.subscriberCount).toBe(1);
        expect(activeState.gpuAvailable).toBe(true);

        yield* TestClock.adjust(Duration.millis(SYSTEM_METRICS_SAMPLE_INTERVAL_MS));
        yield* TestClock.adjust(Duration.millis(SYSTEM_METRICS_SAMPLE_INTERVAL_MS));
        expect(received.length).toBe(3);
        expect(received[2]?.snapshot.network.rxBytesPerSec).toBe(2_000);
        expect(received[2]?.snapshot.network.txBytesPerSec).toBe(1_000);
        // Disk cache avoids re-reading within 10s TTL.
        expect(diskReads).toBe(1);

        // 3. Unsubscribing immediately stops sampling; advancing time triggers 0 extra samples.
        yield* unsubscribe;
        const stoppedState = yield* service.getRuntimeState;
        expect(stoppedState.samplingActive).toBe(false);
        expect(stoppedState.subscriberCount).toBe(0);
        const samplesAtStop = osProbeCalls;

        yield* TestClock.adjust(Duration.seconds(60));
        expect(osProbeCalls).toBe(samplesAtStop);
        expect(gpuProbeCalls).toBe(samplesAtStop);
        expect((yield* service.getRuntimeState).samplingActive).toBe(false);
      }),
  );

  it.effect("auto-expires the 12s poll lease and caps history at 30 points", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(FIXED_START_MS);
      let osProbeCalls = 0;

      const service = yield* makeSystemMetricsService({
        readHostBasicInfo: makeFakeHostReader(),
        probeOsMetrics: async (): Promise<OsProbeSampleResult> => {
          osProbeCalls += 1;
          return {
            totalRxBytes: osProbeCalls * 1_000,
            totalTxBytes: osProbeCalls * 500,
            glimmerBytes: 300 * 1024 * 1024,
            glimmerProcessCount: 3,
            processes: [],
          };
        },
        probeGpuMetrics: async (): Promise<GpuProbeResult> => ({ status: "missing", gpu: null }),
        readDisks: () => [],
      });

      const first = yield* service.getMetrics();
      expect(first.snapshot.gpu).toBeNull();
      expect(first.snapshot.cpu.temperatureC).toBeNull();
      expect(first.snapshot.cpu.temperatureSource).toBeNull();
      expect(first.history).toHaveLength(1);
      expect(first.history[0]?.cpuTempC).toBeNull();
      expect(first.history[0]?.gpuTempC).toBeNull();

      const duringLease = yield* service.getRuntimeState;
      expect(duringLease.samplingActive).toBe(true);
      expect(duringLease.pollLeaseActive).toBe(true);
      expect(duringLease.pollLeaseExpiresAtMs).toBe(FIXED_START_MS + SYSTEM_METRICS_POLL_LEASE_MS);

      // Advance past the 12s poll lease.
      for (let tick = 0; tick < 6; tick += 1) {
        yield* TestClock.adjust(Duration.millis(SYSTEM_METRICS_SAMPLE_INTERVAL_MS));
      }

      const expiredState = yield* service.getRuntimeState;
      expect(expiredState.samplingActive).toBe(false);
      expect(expiredState.pollLeaseActive).toBe(false);
      const countAfterExpiry = osProbeCalls;
      expect(countAfterExpiry).toBe(6);

      // Advancing another 30s does not collect any additional samples.
      yield* TestClock.adjust(Duration.seconds(30));
      expect(osProbeCalls).toBe(countAfterExpiry);

      // Verify history is capped at SYSTEM_METRICS_HISTORY_LIMIT (30).
      const unsubscribe = yield* service.subscribe(() => {});
      yield* TestClock.adjust(Duration.millis(0));
      for (let tick = 0; tick < SYSTEM_METRICS_HISTORY_LIMIT + 5; tick += 1) {
        yield* TestClock.adjust(Duration.millis(SYSTEM_METRICS_SAMPLE_INTERVAL_MS));
      }
      const stateAfterLongRun = yield* service.getRuntimeState;
      expect(stateAfterLongRun.historyLength).toBe(SYSTEM_METRICS_HISTORY_LIMIT);
      yield* unsubscribe;
    }),
  );

  it.effect("handles missing nvidia-smi gracefully with cooldown and never spams spawns", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(FIXED_START_MS);
      let gpuCalls = 0;

      const service = yield* makeSystemMetricsService({
        gpuMissingCooldownMs: 60_000,
        readHostBasicInfo: makeFakeHostReader(),
        probeOsMetrics: async (): Promise<OsProbeSampleResult> => ({
          totalRxBytes: 0,
          totalTxBytes: 0,
          glimmerBytes: 100 * 1024 * 1024,
          glimmerProcessCount: 1,
          processes: [],
        }),
        probeGpuMetrics: async (): Promise<GpuProbeResult> => {
          gpuCalls += 1;
          return { status: "missing", gpu: null };
        },
        readDisks: () => [],
      });

      const unsubscribe = yield* service.subscribe(() => {});
      yield* TestClock.adjust(Duration.millis(0));
      expect(gpuCalls).toBe(1);
      expect((yield* service.getRuntimeState).gpuAvailable).toBe(false);

      // Next 5 ticks (10s) stay inside 60s cooldown and must not re-spawn nvidia-smi.
      for (let tick = 0; tick < 5; tick += 1) {
        yield* TestClock.adjust(Duration.millis(SYSTEM_METRICS_SAMPLE_INTERVAL_MS));
      }
      expect(gpuCalls).toBe(1);

      yield* unsubscribe;
    }),
  );
});

describe("SystemMetrics HTTP routes auth & SSE", () => {
  it.effect("rejects unauthenticated requests with 401 and missing-scope requests with 403", () =>
    Effect.gen(function* () {
      const service = yield* makeSystemMetricsService({
        readHostBasicInfo: makeFakeHostReader(),
        probeOsMetrics: async (): Promise<OsProbeSampleResult> => ({
          totalRxBytes: 100,
          totalTxBytes: 50,
          glimmerBytes: 100 * 1024 * 1024,
          glimmerProcessCount: 1,
          processes: [],
        }),
        probeGpuMetrics: async (): Promise<GpuProbeResult> => ({ status: "missing", gpu: null }),
        readDisks: () => [],
      });

      const unauth = buildTestHandler(service, "none");
      try {
        const resSnapshot = yield* Effect.promise(() =>
          unauth.handler(new Request("http://localhost/api/custom/system-metrics")),
        );
        expect(resSnapshot.status).toBe(401);

        const resSse = yield* Effect.promise(() =>
          unauth.handler(new Request("http://localhost/api/custom/system-metrics/events")),
        );
        expect(resSse.status).toBe(401);
      } finally {
        yield* Effect.promise(() => unauth.dispose());
      }

      const wrongScope = buildTestHandler(service, "wrong-scope");
      try {
        const resSnapshot = yield* Effect.promise(() =>
          wrongScope.handler(new Request("http://localhost/api/custom/system-metrics")),
        );
        expect(resSnapshot.status).toBe(403);

        const resSse = yield* Effect.promise(() =>
          wrongScope.handler(new Request("http://localhost/api/custom/system-metrics/events")),
        );
        expect(resSse.status).toBe(403);
      } finally {
        yield* Effect.promise(() => wrongScope.dispose());
      }

      // Failed auth checks must NEVER start sampling!
      const stateAfterRejected = yield* service.getRuntimeState;
      expect(stateAfterRejected.samplingActive).toBe(false);
      expect(stateAfterRejected.sampleCount).toBe(0);

      // Authorized read session succeeds with snapshot + history + no-store header.
      const authorized = buildTestHandler(service, "read");
      try {
        const res = yield* Effect.promise(() =>
          authorized.handler(new Request("http://localhost/api/custom/system-metrics")),
        );
        expect(res.status).toBe(200);
        expect(res.headers.get("cache-control")).toBe("no-store");
        const body = (yield* Effect.promise(() => res.json())) as {
          readonly ok: boolean;
          readonly snapshot: { readonly hostname: string; readonly gpu: null };
          readonly history: ReadonlyArray<unknown>;
        };
        expect(body.ok).toBe(true);
        expect(body.snapshot.hostname).toBe("glimmer-host");
        expect(body.snapshot.gpu).toBeNull();
        expect(body.history).toHaveLength(1);
      } finally {
        yield* Effect.promise(() => authorized.dispose());
      }
    }),
  );
});
