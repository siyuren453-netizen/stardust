import { describe, expect, it } from "vite-plus/test";

import {
  buildSparklinePaths,
  buildSystemMetricsUrl,
  formatHostUptime,
  formatMetricBytes,
  formatNetworkSpeed,
  formatPercent,
  formatPlatformLabel,
  formatTemperature,
  parseSystemMetricsPayload,
  resolveDiskSeverity,
  resolveTemperatureSeverity,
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
