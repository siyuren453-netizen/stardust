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
vi.mock("../features/layout/workspace/useWorkspaceScrollInsets", () => ({
  useWorkspaceScrollInsets: () => ({}),
}));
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
      timestamps: [0, 30_000, 60_000],
      xStart: 36,
      xEnd: 317,
      yTop: 12,
      yBottom: 122,
      maxValue: 100,
    });
    expect(series.linePath).toBe("M36 122 L176.5 67 L317 12");
    expect(series.dots.at(-1)).toEqual({ x: 317, y: 12 });
    expect(series.areaPath).toContain("L317 122 L36 122 Z");
  });

  it("handles single-sample and empty histories without NaN", () => {
    const single = buildMetricsChartSeries({
      values: [64.6],
      timestamps: [1000],
      xStart: 36,
      xEnd: 317,
      yTop: 12,
      yBottom: 122,
      maxValue: 100,
    });
    expect(single.linePath).toBe("");
    expect(single.areaPath).toBe("");
    expect(single.dots.at(-1)?.x).toBe(317);

    const empty = buildMetricsChartSeries({
      values: [null, null],
      timestamps: [0, 2000],
      xStart: 36,
      xEnd: 317,
      yTop: 12,
      yBottom: 122,
      maxValue: 100,
    });
    expect(empty.linePath).toBe("");
    expect(empty.dots).toEqual([]);
  });

  it("keeps gaps and positions partial histories by the actual sampling times", () => {
    const partial = buildMetricsChartSeries({
      values: [100, 20, 0, null, 50],
      timestamps: [0, 65_000, 67_000, 69_000, 70_000],
      xStart: 0,
      xEnd: 60,
      yTop: 0,
      yBottom: 100,
      maxValue: 100,
    });
    expect(partial.linePath).toBe("M55 80 L57 100");
    expect(partial.dots).toEqual([
      { x: 57, y: 100 },
      { x: 60, y: 50 },
    ]);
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
        isConnected,
        paused,
        errorMessage: null,
        snapshot: null,
        history: [],
        manualRefreshing: false,
        initialLoading: false,
        handleTogglePause,
        handleManualRefresh: async () => {},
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
