import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { getGlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import { describe, expect, it, vi } from "vite-plus/test";

const { togglePress } = vi.hoisted(() => ({ togglePress: vi.fn() }));

vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("react-native", () => ({
  Pressable: ({
    accessibilityLabel,
    onPress,
  }: {
    accessibilityLabel?: string;
    onPress?: () => void;
  }) => {
    if (accessibilityLabel === "Pause" || accessibilityLabel === "Resume") togglePress(onPress);
    return createElement("button", { "aria-label": accessibilityLabel });
  },
  ScrollView: () => null,
  StyleSheet: { hairlineWidth: 0.5 },
  View: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("react-native-svg", () => ({
  default: () => null,
  Circle: () => null,
  Line: () => null,
  Path: () => null,
  Polyline: () => null,
  Rect: () => null,
  Text: () => null,
}));
vi.mock("../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../components/ui/AppText", () => ({ AppText: () => null }));
vi.mock("../components/ui/Notice", () => ({ Notice: () => null }));
vi.mock("../components/ui/RefreshControl", () => ({ RefreshControl: () => null }));
vi.mock("../components/ui/ScreenScrollView", () => ({ ScreenScrollView: () => null }));
vi.mock("../features/layout/workspace/WorkspacePageBar", () => ({
  WorkspacePageBar: ({ trailing }: { trailing?: ReactNode }) => trailing,
}));
vi.mock("../native/StackHeader", () => ({ NativeStackScreenOptions: () => null }));
vi.mock("./HeavyLoadQueueSettingsCard", () => ({ HeavyLoadQueueSettingsCard: () => null }));
vi.mock("./SystemMetricsCards", () => ({ DiskItemRow: () => null, ProcessItemRow: () => null }));
vi.mock("./systemMetrics", () => ({
  formatHostUptime: () => "",
  formatMetricBytes: () => "",
  formatNetworkSpeed: () => "",
  formatPercent: () => "",
  formatPlatformLabel: () => "",
  resolveTemperatureSeverity: () => "normal",
}));

import { buildMetricsChartSeries, RainySystemMetricsView } from "./RainySystemMetricsView";

describe("buildMetricsChartSeries", () => {
  it("maps 0–100 percentages cleanly into the 60s core load SVG coordinate box", () => {
    const series = buildMetricsChartSeries({
      values: [0, 50, 100],
      xStart: 36,
      xEnd: 317,
      yTop: 12,
      yBottom: 122,
      maxValue: 100,
    });
    expect(series.polylinePoints).toBe("36,122 176.5,67 317,12");
    expect(series.lastPoint).toEqual({ x: 317, y: 12 });
    expect(series.areaPath).toContain("L317 122 L36 122 Z");
  });

  it("handles single-sample and empty histories without NaN", () => {
    const single = buildMetricsChartSeries({
      values: [64.6],
      xStart: 36,
      xEnd: 317,
      yTop: 12,
      yBottom: 122,
      maxValue: 100,
    });
    expect(single.polylinePoints).toContain("36,");
    expect(single.polylinePoints).toContain("317,");
    expect(single.lastPoint?.x).toBe(317);

    const empty = buildMetricsChartSeries({
      values: [null, null],
      xStart: 36,
      xEnd: 317,
      yTop: 12,
      yBottom: 122,
      maxValue: 100,
    });
    expect(empty.polylinePoints).toBe("");
    expect(empty.lastPoint).toBeNull();
  });
});

it.each([
  { paused: false, label: "Pause" },
  { paused: true, label: "Resume" },
])("offers $label from the system metrics toolbar", ({ paused, label }) => {
  togglePress.mockClear();
  const handleTogglePause = vi.fn();
  const markup = renderToStaticMarkup(
    createElement(RainySystemMetricsView, {
      props: { appearance: "light" } as Parameters<typeof RainySystemMetricsView>[0]["props"],
      rainyTokens: getGlimmerDepthTokens("light"),
      colors: {} as Parameters<typeof RainySystemMetricsView>[0]["colors"],
      bottomPadding: 0,
      isConnected: true,
      paused,
      errorMessage: null,
      snapshot: null,
      history: [],
      manualRefreshing: false,
      initialLoading: false,
      handleTogglePause,
      handleManualRefresh: async () => {},
      hasGpuHistory: false,
      hasTemperatureData: false,
      hasCpuTemp: false,
      hasGpuTemp: false,
      connection: null,
    }),
  );
  expect(markup).toContain(`aria-label="${label}"`);
  const [onPress] = togglePress.mock.lastCall!;
  onPress();
  expect(handleTogglePause).toHaveBeenCalledOnce();
});
