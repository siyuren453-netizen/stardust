// @effect-diagnostics nodeBuiltinImport:off -- Persistent worker lifecycle tests use Node EventEmitter mocks for child stdio streams.
import * as NodeEvents from "node:events";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scheduler from "effect/Scheduler";
import { HttpRouter } from "effect/http";
import * as TestClock from "effect/testing/TestClock";
import { describe, vi } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { parseDarwinNetstat } from "./systemMetricsHostProbe.ts";
import { makeSystemMetricsRoutes } from "./systemMetricsRoute.ts";
import {
  SYSTEM_METRICS_GPU_IDLE_SHUTDOWN_MS,
  SYSTEM_METRICS_HISTORY_LIMIT,
  SYSTEM_METRICS_POLL_LEASE_MS,
  SYSTEM_METRICS_SAMPLE_INTERVAL_MS,
  SystemMetricsService,
  WINDOWS_PROBE_LINE_PREFIX,
  buildNvidiaSmiStreamArgs,
  buildWindowsPersistentProbeScript,
  classifyLinuxHwmonChip,
  computeCpuUsagePercent,
  computeNetworkSpeed,
  createNvidiaGpuStreamWorker,
  createWindowsProbeWorker,
  isGlimmerProcess,
  makeOshTemperatureReader,
  makeSystemMetricsService,
  parseLinuxProcNetDev,
  parseLinuxTemperatureReadings,
  parseNvidiaSmiOutput,
  parsePosixPsOutput,
  parseWindowsProbeOutput,
  parseWindowsWorkerOutputLine,
  readDisksViaStatfs,
  type CpuTimesSample,
  type GpuProbeResult,
  type HostBasicInfoSample,
  type NvidiaGpuChildProcessLike,
  type OsProbeSampleResult,
  type StatfsLikeResult,
  type SystemDiskMetrics,
  type SystemMetricsPayload,
  type WindowsProbeChildProcessLike,
} from "./systemMetricsService.ts";

it("counts macOS network bytes once per non-loopback link", () => {
  const raw = [
    "Name Mtu Network Address Ipkts Ierrs Ibytes Opkts Oerrs Obytes Coll",
    "lo0 16384 <Link#1> 20 0 1000 20 0 2000 0",
    "en0 1500 <Link#2> 00:11:22:33:44:55 20 0 100 30 0 200 0",
    "en0 1500 192.0.2 192.0.2.8 20 - 100 30 - 200 -",
    "utun0 1500 <Link#3> 10 0 300 20 0 400 0",
  ].join("\n");
  expect(parseDarwinNetstat(raw)).toEqual({ totalRxBytes: 400, totalTxBytes: 600 });
});

const FIXED_START_MS = 1_760_000_000_000;

it("reads fresh OSH temperatures from the override and cached task path", async () => {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "glimmer-osh-test-"));
  const overrideDir = NodePath.join(root, "override");
  const taskDir = NodePath.join(root, "task");
  try {
    const setSample = async (dir: string, value: string, ageMs = 0) => {
      await NodeFSP.mkdir(dir, { recursive: true });
      const path = NodePath.join(dir, "cpu_temp.txt");
      await NodeFSP.writeFile(path, value);
      const mtime = (FIXED_START_MS - ageMs) / 1000;
      await NodeFSP.utimes(path, mtime, mtime);
    };
    const discoverTaskDirectories = vi.fn(async () => [taskDir]);
    const unconfigured = makeOshTemperatureReader({
      overrideDir: "",
      defaultDir: root,
      discoverTaskDirectories,
    });
    expect(await unconfigured(FIXED_START_MS)).toBeNull();
    expect(discoverTaskDirectories).not.toHaveBeenCalled();
    const read = makeOshTemperatureReader({
      overrideDir,
      defaultDir: root,
      discoverTaskDirectories,
    });
    await setSample(overrideDir, "69,4 °C\r\n");
    expect(await read(FIXED_START_MS)).toBe(69.4);
    expect(discoverTaskDirectories).not.toHaveBeenCalled();
    await setSample(overrideDir, "70", 60_000);
    await setSample(taskDir, "83");
    expect(await read(FIXED_START_MS)).toBe(83);
    for (const invalid of ["121", "9", "71 crap", ""]) {
      await setSample(taskDir, invalid);
      expect(await read(FIXED_START_MS)).toBeNull();
    }
    await setSample(taskDir, "120");
    expect(await read(FIXED_START_MS)).toBe(120);
    expect(discoverTaskDirectories).toHaveBeenCalledTimes(1);

    // Without GLIMMER_OSH_DIR or explicit overrideDir, never probes hardcoded personal paths or schtasks.
    const defaultNoEnv = makeOshTemperatureReader({
      overrideDir: undefined,
      discoverTaskDirectories,
    });
    expect(await defaultNoEnv(FIXED_START_MS)).toBeNull();
    expect(discoverTaskDirectories).toHaveBeenCalledTimes(1);

    // Missing override directory + empty task discovery enters cooldown and stops repeating schtasks.
    const missingDiscover = vi.fn(async () => []);
    const missingReader = makeOshTemperatureReader({
      overrideDir: NodePath.join(root, "does-not-exist"),
      discoverTaskDirectories: missingDiscover,
      missingCooldownMs: 60_000,
    });
    expect(await missingReader(FIXED_START_MS)).toBeNull();
    expect(missingDiscover).toHaveBeenCalledTimes(1);
    expect(await missingReader(FIXED_START_MS + 30_000)).toBeNull();
    expect(missingDiscover).toHaveBeenCalledTimes(1);
    expect(await missingReader(FIXED_START_MS + 60_000)).toBeNull();
    expect(missingDiscover).toHaveBeenCalledTimes(2);
  } finally {
    await NodeFSP.rm(root, { recursive: true, force: true });
  }
});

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
  context: Context.Context<never> = Context.empty(),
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
    Layer.mergeAll(
      makeSystemMetricsRoutes().pipe(HttpRouter.provideRequest(services)),
      Layer.succeedContext(context),
    ),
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

    const thermalStub = parseWindowsProbeOutput(
      JSON.stringify({
        rx: 100,
        tx: 50,
        gMem: 0,
        gCnt: 0,
        procs: [],
        cTemp: 27.9,
        cTempSrc: "thermal_zone",
      }),
      4000,
      3000,
    );
    expect(thermalStub?.cpuTemperatureC).toBeNull();
    expect(thermalStub?.cpuTemperatureSource).toBeNull();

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

  it.effect.each(["win32", "linux", "darwin"])(
    "serves a %s sidebar snapshot without starting process sampling",
    (platform) =>
      Effect.gen(function* () {
        const probeOsMetrics = vi.fn(async () => null);
        const probeGpuMetrics = vi.fn(async (): Promise<GpuProbeResult> => ({
          status: "missing",
          gpu: null,
        }));
        const read = makeFakeHostReader();
        const service = yield* makeSystemMetricsService({
          readHostBasicInfo: () => ({ ...read(), platform }),
          probeOsMetrics,
          probeGpuMetrics,
        });
        const { handler, dispose } = buildTestHandler(service, "read");
        yield* Effect.addFinalizer(() => Effect.promise(dispose));
        const response = yield* Effect.promise(() =>
          handler(new Request("http://localhost/api/custom/system-metrics?summary=1")),
        );
        const payload = (yield* Effect.promise(() => response.json())) as SystemMetricsPayload;
        expect(payload.snapshot.platform).toBe(platform);
        expect(payload.snapshot.memory.usagePercent).toBe(62.5);
        expect(payload.history).toEqual([]);

        yield* TestClock.adjust(Duration.seconds(30));
        expect(probeOsMetrics).not.toHaveBeenCalled();
        expect(probeGpuMetrics).not.toHaveBeenCalled();
        expect(yield* service.getRuntimeState).toMatchObject({
          samplingActive: false,
          pollLeaseActive: false,
          sampleCount: 0,
        });
      }),
  );

  it.effect(
    "reuses Windows CPU counters across the sidebar poll and resamples after a long gap",
    () =>
      Effect.gen(function* () {
        const readHostBasicInfo = vi.fn(makeFakeHostReader());
        const service = yield* makeSystemMetricsService({
          readHostBasicInfo,
          probeOsMetrics: async () => null,
          probeGpuMetrics: async () => ({ status: "missing", gpu: null }),
        });
        const summary = service.getMetrics({ summary: true });
        const cold = yield* summary.pipe(Effect.forkChild);
        yield* TestClock.adjust("100 millis");
        expect((yield* Fiber.join(cold)).snapshot.cpu.usagePercent).toBe(40);
        expect(readHostBasicInfo).toHaveBeenCalledTimes(2);

        yield* TestClock.adjust("2 seconds");
        expect((yield* summary).snapshot.cpu.usagePercent).toBe(40);
        expect(readHostBasicInfo).toHaveBeenCalledTimes(3);

        expect((yield* summary).snapshot.cpu.usagePercent).toBe(40);
        expect(readHostBasicInfo).toHaveBeenCalledTimes(4);

        yield* TestClock.adjust("15100 millis");
        expect((yield* summary).snapshot.cpu.usagePercent).toBe(40);
        expect(readHostBasicInfo).toHaveBeenCalledTimes(5);

        yield* TestClock.adjust("61 seconds");
        const stale = yield* summary.pipe(Effect.forkChild);
        yield* TestClock.adjust("100 millis");
        expect((yield* Fiber.join(stale)).snapshot.cpu.usagePercent).toBe(40);
        expect(readHostBasicInfo).toHaveBeenCalledTimes(7);
      }),
  );

  it.effect(
    "keeps warm poll lease past 15s summary ticks without background 2s loop, expires cleanly, and caps history at 30 points",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(FIXED_START_MS);
        let osProbeCalls = 0;

        const service = yield* makeSystemMetricsService({
          readHostBasicInfo: makeFakeHostReader(),
          probeOsMetrics: async (): Promise<OsProbeSampleResult> => {
            osProbeCalls += 1;
            return {
              totalRxBytes: osProbeCalls * 15_000,
              totalTxBytes: osProbeCalls * 7_500,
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

        // Without live subscribers, getMetrics holds a warm worker lease (> 15s) without running a 2s loop.
        const duringLease = yield* service.getRuntimeState;
        expect(duringLease.samplingActive).toBe(false);
        expect(duringLease.pollLeaseActive).toBe(true);
        expect(duringLease.pollLeaseExpiresAtMs).toBe(
          FIXED_START_MS + SYSTEM_METRICS_POLL_LEASE_MS,
        );
        expect(SYSTEM_METRICS_POLL_LEASE_MS).toBeGreaterThan(15_000);

        // Advancing 15s (one summary tick) must trigger zero wasted background samples.
        yield* TestClock.adjust(Duration.seconds(15));
        expect(osProbeCalls).toBe(1);
        expect((yield* service.getRuntimeState).pollLeaseActive).toBe(true);

        // Next 15s summary-triggered poll samples once on demand and computes non-zero network deltas.
        const second = yield* service.getMetrics();
        expect(osProbeCalls).toBe(2);
        expect(second.snapshot.network.rxBytesPerSec).toBe(1_000);
        expect(second.snapshot.network.txBytesPerSec).toBe(500);

        // Advancing past the poll lease cleanly expires it with zero extra samples.
        yield* TestClock.adjust(Duration.millis(SYSTEM_METRICS_POLL_LEASE_MS));
        const expiredState = yield* service.getRuntimeState;
        expect(expiredState.samplingActive).toBe(false);
        expect(expiredState.pollLeaseActive).toBe(false);
        expect(expiredState.pollLeaseExpiresAtMs).toBeNull();
        expect(osProbeCalls).toBe(2);

        // Advancing another 30s does not collect any additional samples.
        yield* TestClock.adjust(Duration.seconds(30));
        expect(osProbeCalls).toBe(2);

        // Live subscription still provides smooth 2s sampling and caps history at SYSTEM_METRICS_HISTORY_LIMIT (30).
        const unsubscribe = yield* service.subscribe(() => {});
        yield* TestClock.adjust(Duration.millis(0));
        for (let tick = 0; tick < SYSTEM_METRICS_HISTORY_LIMIT + 5; tick += 1) {
          yield* TestClock.adjust(Duration.millis(SYSTEM_METRICS_SAMPLE_INTERVAL_MS));
        }
        const stateAfterLongRun = yield* service.getRuntimeState;
        expect(stateAfterLongRun.samplingActive).toBe(true);
        expect(stateAfterLongRun.historyLength).toBe(SYSTEM_METRICS_HISTORY_LIMIT);
        yield* unsubscribe;
        expect((yield* service.getRuntimeState).samplingActive).toBe(false);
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
  it.effect("streams the first snapshot and stops sampling when the last stream closes", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(FIXED_START_MS);
      const context = Context.make(Clock.Clock, yield* Clock.Clock).pipe(
        Context.add(Scheduler.Scheduler, yield* Scheduler.Scheduler),
      );
      const service = yield* makeSystemMetricsService({
        readHostBasicInfo: makeFakeHostReader(),
        probeOsMetrics: async () => null,
        probeGpuMetrics: async (): Promise<GpuProbeResult> => ({ status: "missing", gpu: null }),
        readDisks: () => [],
      });
      const { handler, dispose } = buildTestHandler(service, "read", context);
      const decoder = new TextDecoder();
      const open = Effect.fnUntraced(function* (signal: AbortSignal | null) {
        const response = yield* Effect.promise(() =>
          handler(new Request("http://localhost/api/custom/system-metrics/events", { signal })),
        );
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toContain("text/event-stream");
        if (!response.body) throw new Error("Missing SSE body");
        const reader = response.body.getReader();
        yield* Effect.addFinalizer(() => Effect.promise(() => reader.cancel()));
        const framing = yield* Effect.promise(() => reader.read());
        expect(decoder.decode(framing.value)).toBe(": connected\n\n");
        return reader;
      });
      const readSnapshot = (reader: ReadableStreamDefaultReader<Uint8Array>) =>
        Effect.promise(async () => {
          const chunk = await reader.read();
          const frame = decoder.decode(chunk.value);
          expect(frame).toMatch(/^event: snapshot\ndata: /u);
          return JSON.parse(frame.slice("event: snapshot\ndata: ".length)) as SystemMetricsPayload;
        });

      yield* Effect.addFinalizer(() => Effect.promise(dispose));
      const first = yield* open(null);
      const initial = yield* readSnapshot(first);
      expect(Date.parse(initial.snapshot.sampledAt)).toBe(FIXED_START_MS);
      expect(initial.history).toHaveLength(1);

      // @effect-diagnostics-next-line abortControllerInEffect:off - Simulates a client disconnect while the test observes server cleanup.
      const controller = new AbortController();
      const second = yield* open(controller.signal);
      expect(yield* readSnapshot(second)).toEqual(initial);
      yield* Effect.promise(() => first.cancel());
      expect((yield* service.getRuntimeState).subscriberCount).toBe(1);

      yield* TestClock.adjust(Duration.millis(SYSTEM_METRICS_SAMPLE_INTERVAL_MS - 1));
      expect((yield* service.getRuntimeState).sampleCount).toBe(1);
      yield* TestClock.adjust(Duration.millis(1));
      const updated = yield* readSnapshot(second);
      expect(Date.parse(updated.snapshot.sampledAt)).toBe(
        FIXED_START_MS + SYSTEM_METRICS_SAMPLE_INTERVAL_MS,
      );
      expect(updated.history).toHaveLength(2);

      controller.abort();
      expect((yield* Effect.promise(() => second.read())).done).toBe(true);
      expect(yield* service.getRuntimeState).toMatchObject({
        subscriberCount: 0,
        samplingActive: false,
        sampleCount: 2,
      });
      yield* TestClock.adjust(Duration.seconds(15));
      expect((yield* service.getRuntimeState).sampleCount).toBe(2);
    }),
  );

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

interface FakeWindowsProbeChild extends WindowsProbeChildProcessLike {
  readonly writtenCommands: string[];
  readonly stdinEnded: () => boolean;
  readonly killCount: () => number;
  readonly waitForKill: () => Promise<void>;
  readonly emitStdout: (text: string) => void;
  readonly emitExit: (code?: number | null) => void;
}

function makeFakeWindowsProbeChild(options?: {
  readonly autoExitOnExitCommand?: boolean | undefined;
  readonly onSampleCommand?:
    | ((input: {
        readonly seq: number;
        readonly includeMetadata: boolean;
        readonly emitStdout: (text: string) => void;
        readonly emitExit: (code?: number | null) => void;
      }) => void)
    | undefined;
}): FakeWindowsProbeChild {
  const procEmitter = new NodeEvents.EventEmitter();
  const stdoutEmitter = new NodeEvents.EventEmitter();
  const writtenCommands: string[] = [];
  let ended = false;
  let killed = false;
  let exitCode: number | null = null;
  let killCalls = 0;
  let resolveKilled!: () => void;
  const killedPromise = new Promise<void>((resolve) => {
    resolveKilled = resolve;
  });

  const emitStdout = (text: string) => {
    stdoutEmitter.emit("data", text);
  };

  const emitExit = (code: number | null = 0) => {
    if (exitCode !== null) return;
    exitCode = code;
    stdoutEmitter.emit("end");
    procEmitter.emit("exit", code, null);
  };

  return {
    writtenCommands,
    stdinEnded: () => ended,
    killCount: () => killCalls,
    waitForKill: () => killedPromise,
    emitStdout,
    emitExit,
    get killed() {
      return killed;
    },
    get exitCode() {
      return exitCode;
    },
    stdin: {
      get destroyed() {
        return ended || killed;
      },
      write(chunk: string) {
        writtenCommands.push(chunk);
        const trimmed = chunk.trim();
        if (trimmed === "EXIT") {
          if (options?.autoExitOnExitCommand !== false) {
            queueMicrotask(() => emitExit(0));
          }
          return true;
        }
        const match = /^SAMPLE\s+(\d+)\s+([01])$/u.exec(trimmed);
        if (match && options?.onSampleCommand) {
          const seq = Number.parseInt(match[1]!, 10);
          const includeMetadata = match[2] === "1";
          queueMicrotask(() =>
            options.onSampleCommand!({ seq, includeMetadata, emitStdout, emitExit }),
          );
        }
        return true;
      },
      end() {
        ended = true;
      },
    },
    stdout: {
      setEncoding() {},
      on(event, listener) {
        stdoutEmitter.on(event, listener);
      },
      off(event, listener) {
        stdoutEmitter.off(event, listener);
      },
    },
    kill() {
      killCalls += 1;
      killed = true;
      resolveKilled();
      emitExit(1);
      return true;
    },
    once(event, listener) {
      procEmitter.once(event, listener);
    },
    off(event, listener) {
      procEmitter.off(event, listener);
    },
  };
}

describe("Windows persistent PowerShell probe worker", () => {
  it("builds a persistent stdin/stdout script with temperature source caching and Process Dispose()", () => {
    const script = buildWindowsPersistentProbeScript({
      serverPid: 4000,
      serverPpid: 3000,
      tempRediscoverIntervalMs: 60_000,
    });

    expect(script).toContain("[Console]::In.ReadLine()");
    expect(script).toContain("if ($trimmed -eq 'EXIT') { break }");
    expect(script).toContain(WINDOWS_PROBE_LINE_PREFIX);
    expect(script).toContain("`${seq}`".replaceAll("`", ""));
    expect(script).toContain("tempSource");
    expect(script).toContain("Find-HwMonitorNamespaces");
    expect(script).toContain("SELECT Name FROM __Namespace");
    expect(script).toContain("$script:tempSource = 'disabled'");
    expect(script).toContain("60000L");
    expect(script).toContain("Stopwatch]::StartNew()");
    expect(script).toContain("[System.Diagnostics.Process]::GetProcesses()");
    expect(script).toContain("$p.Dispose()");
    expect(script).not.toContain("OmenSuperHub");
    // Guard against bogus Windows ACPI/Perf thermal zone stubs (e.g. static 27.85°C / 28°C readings).
    expect(script).not.toContain("MSAcpi_ThermalZoneTemperature");
    expect(script).not.toContain("Win32_PerfFormattedData_Counters_ThermalZoneInformation");
  });

  it("parses framed worker output lines and ignores unrelated noise", () => {
    expect(parseWindowsWorkerOutputLine("WARNING: random noise", 4000, 3000)).toBeNull();
    expect(
      parseWindowsWorkerOutputLine(`${WINDOWS_PROBE_LINE_PREFIX}bad:{}`, 4000, 3000),
    ).toBeNull();
    expect(parseWindowsWorkerOutputLine(`${WINDOWS_PROBE_LINE_PREFIX}0:{}`, 4000, 3000)).toBeNull();

    const emptySample = parseWindowsWorkerOutputLine(
      `${WINDOWS_PROBE_LINE_PREFIX}7:null`,
      4000,
      3000,
    );
    expect(emptySample).toEqual({ seq: 7, result: null });

    const validLine = `${WINDOWS_PROBE_LINE_PREFIX}12:${JSON.stringify({
      rx: 1024,
      tx: 2048,
      gMem: 400_000_000,
      gCnt: 4,
      procs: [{ p: 4000, n: "Glimmer", m: 300_000_000, c: 2.5, g: true }],
      cTemp: 58.2,
      cTempSrc: "cpu_sensor",
      pCores: 16,
      drives: [{ d: "C:", l: "OS" }],
    })}`;
    const parsed = parseWindowsWorkerOutputLine(validLine, 4000, 3000);
    expect(parsed?.seq).toBe(12);
    expect(parsed?.result?.totalRxBytes).toBe(1024);
    expect(parsed?.result?.totalTxBytes).toBe(2048);
    expect(parsed?.result?.cpuTemperatureC).toBe(58.2);
    expect(parsed?.result?.cpuTemperatureSource).toBe("cpu_sensor");
    expect(parsed?.result?.physicalCores).toBe(16);
    expect(parsed?.result?.driveLabels).toEqual({ "C:": "OS" });
  });

  it("reuses a single worker across samples, handles timeout/crash recovery, and terminates cleanly on dispose", async () => {
    const children: FakeWindowsProbeChild[] = [];
    let mode: "ok" | "timeout" | "crash" = "ok";

    const worker = createWindowsProbeWorker({
      timeoutMs: 60,
      gracefulExitMs: 40,
      spawnChild: () => {
        const child = makeFakeWindowsProbeChild({
          autoExitOnExitCommand: children.length === 0,
          onSampleCommand: ({ seq, includeMetadata, emitStdout, emitExit }) => {
            if (mode === "timeout") {
              return;
            }
            if (mode === "crash") {
              emitExit(1);
              return;
            }
            emitStdout("CLIXML or stray warning line\r\n");
            emitStdout(
              `${WINDOWS_PROBE_LINE_PREFIX}${seq}:${JSON.stringify({
                rx: seq * 1000,
                tx: seq * 500,
                gMem: 256_000_000,
                gCnt: 2,
                procs: [],
                cTemp: 55.0,
                cTempSrc: "thermal_zone",
                ...(includeMetadata ? { pCores: 8, drives: [{ d: "C:", l: "Sys" }] } : {}),
              })}\r\n`,
            );
          },
        });
        children.push(child);
        return child;
      },
    });

    expect(worker.isRunning()).toBe(false);

    // 1. Multiple consecutive probes reuse the exact same child process.
    const first = await worker.probe({ serverPid: 4000, serverPpid: 3000, includeMetadata: true });
    const second = await worker.probe({
      serverPid: 4000,
      serverPpid: 3000,
      includeMetadata: false,
    });
    expect(children).toHaveLength(1);
    expect(worker.isRunning()).toBe(true);
    expect(first?.physicalCores).toBe(8);
    expect(second?.totalRxBytes).toBe(2000);
    expect(children[0]?.writtenCommands).toEqual(["SAMPLE 1 1\n", "SAMPLE 2 0\n"]);

    // 2. Timeout kills stuck child and next probe spawns a fresh replacement worker.
    mode = "timeout";
    const timedOut = await worker.probe({
      serverPid: 4000,
      serverPpid: 3000,
      includeMetadata: false,
    });
    expect(timedOut).toBeNull();
    expect(children[0]?.killCount()).toBe(1);
    expect(worker.isRunning()).toBe(false);

    mode = "ok";
    const recoveredAfterTimeout = await worker.probe({
      serverPid: 4000,
      serverPpid: 3000,
      includeMetadata: false,
    });
    expect(children).toHaveLength(2);
    expect(recoveredAfterTimeout?.totalRxBytes).toBe(4000);

    // 3. Unexpected mid-sample crash resolves null and self-heals on next probe.
    mode = "crash";
    const crashed = await worker.probe({
      serverPid: 4000,
      serverPpid: 3000,
      includeMetadata: false,
    });
    expect(crashed).toBeNull();
    expect(worker.isRunning()).toBe(false);

    mode = "ok";
    const recoveredAfterCrash = await worker.probe({
      serverPid: 4000,
      serverPpid: 3000,
      includeMetadata: false,
    });
    expect(children).toHaveLength(3);
    expect(recoveredAfterCrash?.totalRxBytes).toBe(6000);

    // 4. dispose() sends EXIT, ends stdin, and force-kills if child refuses to exit.
    const stubbornChild = children[2]!;
    worker.dispose();
    expect(worker.isRunning()).toBe(false);
    expect(stubbornChild.writtenCommands.at(-1)).toBe("EXIT\n");
    expect(stubbornChild.stdinEnded()).toBe(true);

    await stubbornChild.waitForKill();
    expect(stubbornChild.killCount()).toBe(1);
  });

  it.effect(
    "stops and disposes the persistent Windows worker immediately when unsubscribed or when poll lease expires",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(FIXED_START_MS);
        const spawned: FakeWindowsProbeChild[] = [];

        const service = yield* makeSystemMetricsService({
          readHostBasicInfo: makeFakeHostReader(),
          spawnWindowsProbeChild: () => {
            const child = makeFakeWindowsProbeChild({
              autoExitOnExitCommand: true,
              onSampleCommand: ({ seq, includeMetadata, emitStdout }) => {
                emitStdout(
                  `${WINDOWS_PROBE_LINE_PREFIX}${seq}:${JSON.stringify({
                    rx: seq * 2000,
                    tx: seq * 1000,
                    gMem: 300_000_000,
                    gCnt: 3,
                    procs: [{ p: 4000, n: "Glimmer", m: 300_000_000, c: seq * 0.5, g: true }],
                    cTemp: 60.5,
                    cTempSrc: "cpu_sensor",
                    ...(includeMetadata ? { pCores: 24, drives: [{ d: "C:", l: "OS" }] } : {}),
                  })}\n`,
                );
              },
            });
            spawned.push(child);
            return child;
          },
          probeGpuMetrics: async (): Promise<GpuProbeResult> => ({ status: "missing", gpu: null }),
          readDisks: () => [],
        });

        // 0 spawns while idle.
        yield* TestClock.adjust(Duration.seconds(10));
        expect(spawned).toHaveLength(0);

        // Subscribing spawns 1 worker and reuses it across ticks.
        const unsub = yield* service.subscribe(() => {});
        yield* TestClock.adjust(Duration.millis(0));
        yield* TestClock.adjust(Duration.millis(SYSTEM_METRICS_SAMPLE_INTERVAL_MS));
        yield* TestClock.adjust(Duration.millis(SYSTEM_METRICS_SAMPLE_INTERVAL_MS));
        expect(spawned).toHaveLength(1);
        expect(spawned[0]?.writtenCommands).toEqual([
          "SAMPLE 1 1\n",
          "SAMPLE 2 0\n",
          "SAMPLE 3 0\n",
        ]);

        // Unsubscribing immediately sends EXIT and closes stdin.
        yield* unsub;
        expect(spawned[0]?.writtenCommands.at(-1)).toBe("EXIT\n");
        expect(spawned[0]?.stdinEnded()).toBe(true);

        // Poll lease reuses one warm worker across 15s intervals without 2s loop churn, and disposes after lease expiry.
        yield* service.getMetrics({ forceRefresh: true });
        expect(spawned).toHaveLength(2);
        expect(spawned[1]?.writtenCommands).toEqual(["SAMPLE 4 0\n"]);
        yield* TestClock.adjust(Duration.seconds(15));
        expect(spawned[1]?.writtenCommands).toEqual(["SAMPLE 4 0\n"]);
        expect(spawned[1]?.stdinEnded()).toBe(false);

        yield* service.getMetrics();
        expect(spawned).toHaveLength(2);
        expect(spawned[1]?.writtenCommands).toEqual(["SAMPLE 4 0\n", "SAMPLE 5 0\n"]);

        yield* TestClock.adjust(Duration.millis(SYSTEM_METRICS_POLL_LEASE_MS));
        expect((yield* service.getRuntimeState).samplingActive).toBe(false);
        expect((yield* service.getRuntimeState).pollLeaseActive).toBe(false);
        expect(spawned[1]?.writtenCommands.at(-1)).toBe("EXIT\n");
        expect(spawned[1]?.stdinEnded()).toBe(true);
      }),
  );
});

interface FakeNvidiaGpuChild extends NvidiaGpuChildProcessLike {
  readonly args: readonly string[];
  readonly killCount: () => number;
  readonly waitForKill: () => Promise<void>;
  readonly emitStdout: (text: string) => void;
  readonly emitExit: (code?: number | null) => void;
  readonly emitError: (error: NodeJS.ErrnoException) => void;
}

function makeFakeNvidiaGpuChild(args: readonly string[]): FakeNvidiaGpuChild {
  const procEmitter = new NodeEvents.EventEmitter();
  const stdoutEmitter = new NodeEvents.EventEmitter();
  let killed = false;
  let exitCode: number | null = null;
  let killCalls = 0;
  let resolveKilled!: () => void;
  const killedPromise = new Promise<void>((resolve) => {
    resolveKilled = resolve;
  });

  const emitExit = (code: number | null = 0) => {
    if (exitCode !== null) return;
    exitCode = code;
    stdoutEmitter.emit("end");
    procEmitter.emit("exit", code, null);
  };

  return {
    args,
    killCount: () => killCalls,
    waitForKill: () => killedPromise,
    emitStdout: (text: string) => {
      stdoutEmitter.emit("data", text);
    },
    emitExit,
    emitError: (error: NodeJS.ErrnoException) => {
      procEmitter.emit("error", error);
    },
    get killed() {
      return killed;
    },
    get exitCode() {
      return exitCode;
    },
    stdout: {
      setEncoding() {},
      on(event, listener) {
        stdoutEmitter.on(event, listener);
      },
      off(event, listener) {
        stdoutEmitter.off(event, listener);
      },
    },
    kill() {
      killCalls += 1;
      killed = true;
      resolveKilled();
      emitExit(0);
      return true;
    },
    once(event, listener) {
      procEmitter.once(event, listener);
    },
    off(event, listener) {
      procEmitter.off(event, listener);
    },
  };
}

describe("Async disk statfs probing with per-drive timeout isolation", () => {
  it("reads healthy drives concurrently while isolating stalled and failing mounts without blocking", async () => {
    vi.useFakeTimers();
    const probedMounts: string[] = [];
    let resolved = false;
    try {
      const disksPromise = readDisksViaStatfs({
        platform: "win32",
        driveLabels: {
          "D:": "Data",
          "Z:": "OfflineNas",
          "C:": "System",
          "E:": "Unreadable",
        },
        timeoutMs: 1_500,
        statfs: (mountPath): Promise<StatfsLikeResult> => {
          probedMounts.push(mountPath);
          if (mountPath === "C:\\") {
            return Promise.resolve({
              bsize: 4096,
              blocks: 100_000,
              bavail: 40_000,
            });
          }
          if (mountPath === "D:\\") {
            return Promise.resolve().then(() => ({
              bsize: 4096,
              blocks: 200_000,
              bavail: 150_000,
            }));
          }
          if (mountPath === "E:\\") {
            return Promise.reject(Object.assign(new Error("EACCES"), { code: "EACCES" }));
          }
          // Z:\ simulates a sleeping / offline mapped drive that never responds.
          return new Promise<StatfsLikeResult>(() => {});
        },
      }).then((result) => {
        resolved = true;
        return result;
      });

      // All mounts are kicked off concurrently without blocking on the stalled drive.
      expect(probedMounts.toSorted()).toEqual(["C:\\", "D:\\", "E:\\", "Z:\\"]);
      await vi.advanceTimersByTimeAsync(1_499);
      expect(resolved).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      const disks = await disksPromise;
      expect(resolved).toBe(true);
      expect(disks).toEqual([
        {
          mount: "C:",
          label: "System",
          totalBytes: 409_600_000,
          usedBytes: 245_760_000,
          freeBytes: 163_840_000,
          usagePercent: 60,
        },
        {
          mount: "D:",
          label: "Data",
          totalBytes: 819_200_000,
          usedBytes: 204_800_000,
          freeBytes: 614_400_000,
          usagePercent: 25,
        },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Streaming nvidia-smi GPU worker & idle reclamation", () => {
  it("streams CSV lines across chunks on a single child process, handles crashes/ENOENT, and auto-reclaims on idle", async () => {
    const children: FakeNvidiaGpuChild[] = [];
    const worker = createNvidiaGpuStreamWorker({
      intervalSeconds: 2,
      firstSampleTimeoutMs: 120,
      idleShutdownMs: 60,
      spawnChild: (args) => {
        const child = makeFakeNvidiaGpuChild(args);
        children.push(child);
        if (children.length === 1) {
          queueMicrotask(() => {
            child.emitStdout("NVIDIA GeForce RTX 4060 Laptop GPU, 22, ");
            child.emitStdout("1024, 8192, 46\r\n");
          });
        } else if (children.length === 2) {
          queueMicrotask(() => {
            child.emitStdout("NVIDIA GeForce RTX 4060 Laptop GPU, 68, 4096, 8192, 61\n");
          });
        } else if (children.length === 3) {
          queueMicrotask(() => {
            child.emitError(
              Object.assign(new Error("spawn nvidia-smi ENOENT"), { code: "ENOENT" }),
            );
          });
        }
        return child;
      },
    });

    expect(buildNvidiaSmiStreamArgs(2)).toEqual([
      "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu",
      "--format=csv,noheader,nounits",
      "-l",
      "2",
    ]);

    // 1. First probe spawns 1 streaming child and resolves chunked CSV frame.
    const first = await worker.probe();
    expect(children).toHaveLength(1);
    expect(children[0]?.args).toContain("-l");
    expect(children[0]?.args).toContain("2");
    expect(first.status).toBe("ok");
    expect(first.gpu?.utilizationPercent).toBe(22);
    expect(first.gpu?.temperatureC).toBe(46);

    // 2. Subsequent stream updates refresh cached metrics without spawning a new process.
    children[0]?.emitStdout("NVIDIA GeForce RTX 4060 Laptop GPU, 54, 2048, 8192, 55\n");
    const second = await worker.probe();
    expect(children).toHaveLength(1);
    expect(second.status).toBe("ok");
    expect(second.gpu?.utilizationPercent).toBe(54);
    expect(second.gpu?.memoryUsagePercent).toBe(25);
    expect(second.gpu?.temperatureC).toBe(55);

    // 3. Unexpected mid-stream exit reports error once, then next probe recovers with a fresh child.
    children[0]?.emitExit(1);
    expect(worker.isRunning()).toBe(false);
    const crashed = await worker.probe();
    expect(crashed).toEqual({ status: "error", gpu: null });
    expect(children).toHaveLength(1);

    const recovered = await worker.probe();
    expect(children).toHaveLength(2);
    expect(recovered.status).toBe("ok");
    expect(recovered.gpu?.utilizationPercent).toBe(68);
    expect(worker.isRunning()).toBe(true);

    // 4. Built-in idle timeout shuts down the streaming child automatically when no probes arrive.
    await children[1]!.waitForKill();
    expect(worker.isRunning()).toBe(false);
    expect(children[1]?.killCount()).toBe(1);

    // 5. Missing nvidia-smi binary surfaces status "missing".
    const missing = await worker.probe();
    expect(children).toHaveLength(3);
    expect(missing).toEqual({ status: "missing", gpu: null });
    expect(worker.isRunning()).toBe(false);

    worker.dispose();
  });

  it.effect(
    "reuses streaming nvidia-smi across ticks, shuts down after idle window, backs off on crash, and disposes on scope close",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(FIXED_START_MS);
        const spawned: FakeNvidiaGpuChild[] = [];

        const runWithService = Effect.scoped(
          Effect.gen(function* () {
            const service = yield* makeSystemMetricsService({
              gpuIdleShutdownMs: SYSTEM_METRICS_GPU_IDLE_SHUTDOWN_MS,
              gpuErrorBaseCooldownMs: 30_000,
              readHostBasicInfo: makeFakeHostReader(),
              probeOsMetrics: async (): Promise<OsProbeSampleResult> => ({
                totalRxBytes: 1_000,
                totalTxBytes: 500,
                glimmerBytes: 256 * 1024 * 1024,
                glimmerProcessCount: 2,
                processes: [],
              }),
              spawnNvidiaGpuChild: (args) => {
                const child = makeFakeNvidiaGpuChild(args);
                const index = spawned.length;
                spawned.push(child);
                queueMicrotask(() => {
                  child.emitStdout(
                    `NVIDIA GeForce RTX 4060 Laptop GPU, ${30 + index * 10}, 2048, 8192, ${48 + index}\n`,
                  );
                });
                return child;
              },
              readDisks: () => [],
            });

            // 1. Completely idle: 0 nvidia-smi spawns.
            yield* TestClock.adjust(Duration.seconds(10));
            expect(spawned).toHaveLength(0);

            // 2. Active subscription spawns once and consumes streaming updates across multiple ticks.
            const received: SystemMetricsPayload[] = [];
            const unsub1 = yield* service.subscribe((payload) => {
              received.push(payload);
            });
            yield* TestClock.adjust(Duration.millis(0));
            expect(spawned).toHaveLength(1);
            expect(received.at(-1)?.snapshot.gpu?.utilizationPercent).toBe(30);

            spawned[0]?.emitStdout("NVIDIA GeForce RTX 4060 Laptop GPU, 44, 3072, 8192, 52\n");
            yield* TestClock.adjust(Duration.millis(SYSTEM_METRICS_SAMPLE_INTERVAL_MS));
            expect(spawned).toHaveLength(1);
            expect(received.at(-1)?.snapshot.gpu?.utilizationPercent).toBe(44);
            expect(received.at(-1)?.snapshot.gpu?.temperatureC).toBe(52);

            // 3. Unsubscribing keeps worker warm briefly; re-subscribing before idle window reuses it.
            yield* unsub1;
            yield* TestClock.adjust(Duration.seconds(10));
            expect(spawned[0]?.killCount()).toBe(0);

            const unsub2 = yield* service.subscribe((payload) => {
              received.push(payload);
            });
            yield* TestClock.adjust(Duration.millis(0));
            expect(spawned).toHaveLength(1);
            expect(spawned[0]?.killCount()).toBe(0);

            // 4. Staying idle past gpuIdleShutdownMs (25s) terminates nvidia-smi to let dGPU sleep.
            yield* unsub2;
            yield* TestClock.adjust(Duration.millis(SYSTEM_METRICS_GPU_IDLE_SHUTDOWN_MS));
            expect(spawned[0]?.killCount()).toBe(1);

            // 5. Re-subscribing spawns a fresh worker; mid-stream crash degrades with backoff and recovers.
            const unsub3 = yield* service.subscribe((payload) => {
              received.push(payload);
            });
            yield* TestClock.adjust(Duration.millis(0));
            expect(spawned).toHaveLength(2);
            expect(received.at(-1)?.snapshot.gpu?.utilizationPercent).toBe(40);

            spawned[1]?.emitExit(1);
            yield* TestClock.adjust(Duration.millis(SYSTEM_METRICS_SAMPLE_INTERVAL_MS));
            expect(received.at(-1)?.snapshot.gpu).toBeNull();
            expect((yield* service.getRuntimeState).gpuAvailable).toBe(false);

            // Inside 30s backoff: no respawn.
            yield* TestClock.adjust(Duration.seconds(10));
            expect(spawned).toHaveLength(2);

            // Past 30s backoff: respawns and recovers.
            yield* TestClock.adjust(Duration.seconds(22));
            expect(spawned).toHaveLength(3);
            expect(received.at(-1)?.snapshot.gpu?.utilizationPercent).toBe(50);
            expect((yield* service.getRuntimeState).gpuAvailable).toBe(true);

            // Keep unsub3 active so scope close must forcibly dispose the running child.
            void unsub3;
          }),
        );

        yield* runWithService;
        // 6. Server/scope shutdown terminates the running nvidia-smi process immediately.
        expect(spawned[2]?.killCount()).toBe(1);
      }),
  );
});
