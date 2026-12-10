import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

const { pressable } = vi.hoisted(() => ({ pressable: vi.fn() }));

vi.mock("expo-haptics", () => ({ selectionAsync: vi.fn().mockResolvedValue(undefined) }));
vi.mock("react-native", () => ({
  Pressable: ({ children, onPress }: { children?: ReactNode; onPress?: () => void }) => {
    pressable(onPress);
    return <button>{children}</button>;
  },
  StyleSheet: { hairlineWidth: 0.5 },
  View: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("react-native-svg", () => ({ default: () => null, Path: () => null }));
vi.mock("../../components/ProviderIcon", () => ({
  ProviderIcon: () => null,
  resolveAgentProductName: ({ provider }: { provider: string }) => provider,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("../../custom/codexQuotaPool", () => ({ isChineseLocale: () => true }));
vi.mock("../../lib/glimmerDepthSurface", () => ({
  GLIMMER_TABULAR_NUM_STYLE: {},
  getGlimmerDepthTokens: () => ({}),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light" }),
}));

import {
  computeUsageWindowMetrics,
  UsageAccountNavigationContext,
  UsageV3LimitsCard,
} from "./UsageV3LimitsCard";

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

it("shows the reported plan and opens the single account on the selected computer", () => {
  pressable.mockClear();
  const detailTarget = { accountKey: "account", windowId: "weekly", windowKind: "weekly" } as const;
  const environmentIds = [EnvironmentId.make("computer")];
  const pushAccount = vi.fn();
  const fallback = vi.fn();
  const markup = renderToStaticMarkup(
    <UsageAccountNavigationContext.Provider value={pushAccount}>
      <UsageV3LimitsCard
        card={{
          id: "codex",
          driver: "codex",
          title: "Codex",
          windows: [],
          badges: [],
          accounts: [
            {
              key: "account",
              name: "Example",
              plan: "Pro",
              usable: false,
              dotTone: "critical",
              statusLabel: "Exhausted",
              isErrorStatus: true,
              windows: [],
              detailTarget,
            },
          ],
        }}
        environmentIds={environmentIds}
        onOpenDetail={fallback}
      />
    </UsageAccountNavigationContext.Provider>,
  );
  expect(markup).toContain("<button>");
  expect(markup).toContain("Pro");
  expect(markup).toContain("Exhausted");
  const [onPress] = pressable.mock.lastCall!;
  onPress();
  expect(pushAccount).toHaveBeenCalledWith(detailTarget, environmentIds);
  expect(fallback).not.toHaveBeenCalled();
});
