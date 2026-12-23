import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { UsageDualRingSummaryCard } from "./UsageDualRingSummaryCard";
import { themeColorContrastRatio } from "../../lib/mobileTheme";
import type { UnifiedQuotaCardModel } from "../../custom/codexQuotaPool";

const { pressable } = vi.hoisted(() => ({ pressable: vi.fn() }));

vi.mock("expo-haptics", () => ({ selectionAsync: vi.fn().mockResolvedValue(undefined) }));
vi.mock("react-native", () => ({
  Pressable: ({
    children,
    onPress,
    testID,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    testID?: string;
  }) => {
    pressable(onPress);
    return <button data-testid={testID}>{children}</button>;
  },
  StyleSheet: { hairlineWidth: 0.5, create: (styles: unknown) => styles },
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) => (
    <div data-testid={testID}>{children}</div>
  ),
}));
vi.mock("react-native-svg", () => ({
  default: ({ children }: { children?: ReactNode }) => <svg>{children}</svg>,
  Path: () => null,
  Circle: ({ r, stroke }: { r: number; stroke: string }) => <circle r={r} stroke={stroke} />,
}));
vi.mock("../../components/ProviderIcon", () => ({
  ProviderIcon: () => null,
  resolveAgentProductName: ({ provider }: { provider: string }) => provider,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("../../custom/codexQuotaPool", () => ({ isChineseLocale: () => true }));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light" }),
}));

import {
  computeUsageWindowMetrics,
  UsageAccountNavigationContext,
  UsageV3LimitsCard,
} from "./UsageV3LimitsCard";

describe("computeUsageWindowMetrics", () => {
  it("flags windows whose remaining quota falls below the steady pace reference", () => {
    const overPace = computeUsageWindowMetrics({
      key: "5h",
      label: "5 小时窗口",
      percent: 32,
      resetsInMs: 2.1 * 60 * 60_000,
    });
    expect(overPace.remainingPercent).toBe(32);
    expect(overPace.expectedRemainingPercent).toBe(42);
    expect(overPace.overPace).toBe(true);

    const healthy = computeUsageWindowMetrics({
      key: "7d",
      label: "7 天窗口",
      percent: 56,
      resetsInMs: 3.5 * 24 * 60 * 60_000,
    });
    expect(healthy.remainingPercent).toBe(56);
    expect(healthy.expectedRemainingPercent).toBe(50);
    expect(healthy.overPace).toBe(false);
  });
});

const sessionWindow = { key: "session", label: "5h", percent: 80, resetsInMs: 4.5 * 60 * 60_000 };

function account(key: string, name: string, percent: number, environmentLabel?: string) {
  return {
    key,
    name,
    environmentLabel,
    plan: null,
    usable: true,
    dotTone: "healthy",
    statusLabel: "Ready",
    isErrorStatus: false,
    windows: [{ ...sessionWindow, percent }],
    detailTarget: { accountKey: key, windowId: "session", windowKind: "session" },
  } as const;
}

function renderCard(accounts: UnifiedQuotaCardModel["accounts"], driver = "codex") {
  return renderToStaticMarkup(
    <UsageV3LimitsCard
      expanded={false}
      onToggle={vi.fn()}
      card={{
        id: driver,
        driver,
        title: driver,
        windows: [sessionWindow],
        badges: [],
        accounts,
      }}
      environmentIds={null}
      onOpenDetail={vi.fn()}
    />,
  );
}

it("keeps individual identities collapsed while reporting availability", () => {
  const markup = renderCard([
    account("a", "Account A", 80),
    { ...account("b", "Account B", 0), usable: false },
  ]);
  expect(markup).toContain("80%");
  expect(markup).toContain("2 accounts, 1 available");
  expect(markup).not.toContain("Account A");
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
        expanded={false}
        onToggle={vi.fn()}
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

it("keeps missing quota distinct from a reported zero", () => {
  const render = (percent: number | null) =>
    renderToStaticMarkup(
      <UsageV3LimitsCard
        expanded={false}
        onToggle={vi.fn()}
        card={{
          id: "codex",
          driver: "codex",
          title: "Codex",
          accounts: [],
          badges: [],
          windows: [{ ...sessionWindow, percent }],
        }}
        environmentIds={null}
        onOpenDetail={vi.fn()}
      />,
    );
  expect(render(null)).not.toContain("0%");
  expect(render(0)).toContain("0%");
});

it("keeps both tracks, counts every account, and opens the pool instead of its first account", () => {
  const reveal = vi.fn();
  const open = vi.fn();
  const card = {
    id: "pool",
    driver: "codex",
    title: "Codex",
    badges: [],
    windows: [
      { ...sessionWindow, percent: 100, resetsInMs: null },
      { key: "weekly", label: "Weekly", percent: 60, resetsInMs: null },
    ],
    accounts: [account("a", "A", 100), account("b", "B", 80), account("c", "C", 75)],
  };
  const render = (value: UnifiedQuotaCardModel) =>
    renderToStaticMarkup(
      <UsageDualRingSummaryCard
        cards={[value]}
        environmentIds={null}
        onRevealCard={reveal}
        onOpenDetail={open}
      />,
    );
  const html = render(card);
  expect(html).toContain("3 accounts · Week 60%");
  expect(html).toContain("100%");
  const inner = [...html.matchAll(/<circle r="27" stroke="([^"]+)"/g)];
  expect(inner).toHaveLength(2);
  expect(themeColorContrastRatio(inner[1]![1]!, "#FFFFFF")).toBeGreaterThanOrEqual(3);
  pressable.mock.lastCall![0]();
  expect(reveal).toHaveBeenCalledWith("pool");
  expect(open).not.toHaveBeenCalled();
  const empty = render({ ...card, windows: card.windows.map((w) => ({ ...w, percent: null })) });
  expect(empty.match(/<circle/g)).toHaveLength(2);
  const target = { quotaSourceKey: "mac:pool" };
  const aggregate = render({
    ...card,
    magpie: { available: 4, total: 5, pending: 0 },
    accounts: [{ ...card.accounts[0]!, detailTarget: target }],
  });
  expect(aggregate).toContain("5 accounts · Week 60%");
  pressable.mock.lastCall![0]();
  expect(open).toHaveBeenCalledWith(target);
});
