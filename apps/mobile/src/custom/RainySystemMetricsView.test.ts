import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { WorkspacePageBarProps } from "../features/layout/workspace/WorkspacePageBar";
import { getGlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import { describe, expect, it, vi } from "vite-plus/test";

const { toolbar } = vi.hoisted(() => ({
  toolbar: vi.fn<(props: WorkspacePageBarProps) => void>(),
}));

vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("react-native", () => ({
  Pressable: () => null,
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
  WorkspacePageBar: (props: WorkspacePageBarProps) => {
    toolbar(props);
    return null;
  },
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
  { paused: false, isConnected: true, label: "Pause", disabled: false },
  { paused: false, isConnected: false, label: "Pause", disabled: true },
  { paused: true, isConnected: false, label: "Resume", disabled: false },
])(
  "offers $label on the toolbar (connected: $isConnected)",
  ({ paused, isConnected, label, disabled }) => {
    toolbar.mockClear();
    const handleTogglePause = vi.fn();
    renderToStaticMarkup(
      createElement(RainySystemMetricsView, {
        props: { appearance: "light" } as Parameters<typeof RainySystemMetricsView>[0]["props"],
        rainyTokens: getGlimmerDepthTokens("light"),
        colors: {} as Parameters<typeof RainySystemMetricsView>[0]["colors"],
        bottomPadding: 0,
        isConnected,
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
    const action = toolbar.mock.lastCall?.[0].actions?.find(
      (item) => item.accessibilityLabel === label,
    );
    expect(action?.disabled).toBe(disabled);
    if (!disabled) {
      action?.onPress();
      expect(handleTogglePause).toHaveBeenCalledOnce();
    }
  },
);
