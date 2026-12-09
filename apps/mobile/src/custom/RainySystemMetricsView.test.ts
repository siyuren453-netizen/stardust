import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("react-native", () => ({
  Pressable: () => null,
  ScrollView: () => null,
  StyleSheet: { hairlineWidth: 0.5 },
  View: () => null,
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
vi.mock("../features/layout/workspace/WorkspaceDrawerContext", () => ({
  V3PageTopBar: () => null,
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

import { buildMetricsChartSeries } from "./RainySystemMetricsView";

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
