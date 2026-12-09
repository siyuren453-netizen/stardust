import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo-haptics", () => ({ selectionAsync: vi.fn().mockResolvedValue(undefined) }));
vi.mock("react-native", () => ({
  Pressable: () => null,
  StyleSheet: { hairlineWidth: 0.5 },
  View: () => null,
}));
vi.mock("react-native-svg", () => ({ default: () => null, Path: () => null }));
vi.mock("../../components/ProviderIcon", () => ({
  ProviderIcon: () => null,
  resolveAgentProductName: (provider: string) => provider,
}));
vi.mock("../../components/ui/AppText", () => ({ AppText: () => null }));
vi.mock("../../custom/codexQuotaPool", () => ({ isChineseLocale: () => true }));
vi.mock("../../lib/glimmerDepthSurface", () => ({
  GLIMMER_TABULAR_NUM_STYLE: {},
  getGlimmerDepthTokens: () => ({}),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light" }),
}));

import { computeUsageWindowMetrics } from "./UsageV3LimitsCard";

describe("computeUsageWindowMetrics", () => {
  it("flags windows whose used percentage exceeds the steady pace reference", () => {
    const overPace = computeUsageWindowMetrics({
      key: "5h",
      label: "5 小时窗口",
      percent: 32,
      resetsInMs: 2.1 * 60 * 60_000,
    });
    expect(overPace.usedPercent).toBe(68);
    expect(overPace.pacePercent).toBe(58);
    expect(overPace.overPace).toBe(true);

    const healthy = computeUsageWindowMetrics({
      key: "7d",
      label: "7 天窗口",
      percent: 56,
      resetsInMs: 3.5 * 24 * 60 * 60_000,
    });
    expect(healthy.usedPercent).toBe(44);
    expect(healthy.pacePercent).toBe(50);
    expect(healthy.overPace).toBe(false);
  });
});
