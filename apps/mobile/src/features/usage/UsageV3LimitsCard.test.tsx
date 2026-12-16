import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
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
  Circle: ({ r }: { r: number }) => <circle r={r} />,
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
import { UsageDualRingSummaryCard } from "./UsageDualRingSummaryCard";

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

it("shows remaining quota in the card and disambiguates same-name accounts", () => {
  const markup = renderCard(
    [
      account("a", "Antigravity", 100, "Mac Mini"),
      account("b", "Antigravity", 99, "DESKTOP-GKL51MT"),
    ],
    "antigravity",
  );
  expect(markup).toContain("80% left");
  expect(markup).not.toContain("20% left");
  expect(markup).toContain("100% left");
  expect(markup).toContain("99% left");
  expect(markup).toContain("Antigravity · Mac Mini");
  expect(markup).toContain("Antigravity · DESKTOP-GKL51MT");
});

it.each([4, 5, 6])("keeps the full list accessible with %i accounts in the grid", (count) => {
  const markup = renderCard(
    Array.from({ length: count }, (_, index) =>
      account(String(index), `Account ${index + 1}`, 100),
    ),
  );
  const rows = Math.ceil(count / 2);
  expect(markup.match(/data-testid="usage-account-grid-row"><button/g)).toHaveLength(rows);
  expect(markup.match(/data-testid="usage-account-grid-cell"/g)).toHaveLength(rows * 2);
  expect(markup.match(/Account details/g)).toHaveLength(1);
  expect(markup).toContain(`Account ${count}`);
});

it("previews the first five accounts in a larger pool", () => {
  const markup = renderCard(
    Array.from({ length: 7 }, (_, index) => account(String(index), `Account ${index + 1}`, 100)),
  );
  expect(markup.match(/data-testid="usage-account-grid-cell"/g)).toHaveLength(6);
  expect(markup).toContain("All 7 accounts");
  expect(markup).not.toContain("Account 6");
});

it("draws the weekly ring only when reported and opens the matching detail", () => {
  pressable.mockClear();
  const claude = account("a", "Claude", 80);
  const openDetail = vi.fn();
  const revealCard = vi.fn();
  const markup = renderToStaticMarkup(
    <UsageDualRingSummaryCard
      cards={[
        {
          id: "claude",
          driver: "claudeAgent",
          title: "Claude",
          accounts: [claude],
          badges: [],
          windows: [
            { key: "weekly", label: "Weekly", percent: 69, resetsInMs: null },
            sessionWindow,
          ],
        },
        {
          id: "codex",
          driver: "codex",
          title: "Codex",
          accounts: [account("b", "Primary", 100), account("c", "Secondary", 100)],
          badges: [],
          windows: [{ ...sessionWindow, percent: 100 }],
        },
      ]}
      environmentIds={null}
      onOpenDetail={openDetail}
      onRevealCard={revealCard}
    />,
  );
  expect(markup).toContain("80%");
  expect(markup).toContain("100%");
  expect(markup).toContain("Week 69% left");
  expect(markup.match(/<circle r="27"/g)).toHaveLength(2);
  pressable.mock.calls[0]?.[0]();
  pressable.mock.calls[1]?.[0]();
  expect(openDetail).toHaveBeenCalledWith(claude.detailTarget);
  expect(revealCard).toHaveBeenCalledWith("codex");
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

it("keeps missing quota distinct from a reported zero in the overview", () => {
  const render = (percent: number | null) =>
    renderToStaticMarkup(
      <UsageDualRingSummaryCard
        cards={[
          {
            id: "codex",
            driver: "codex",
            title: "Codex",
            accounts: [],
            badges: [],
            windows: [{ ...sessionWindow, percent }],
          },
        ]}
        environmentIds={null}
        onOpenDetail={vi.fn()}
        onRevealCard={vi.fn()}
      />,
    );
  expect(render(null)).not.toContain("<circle");
  expect(render(null)).not.toContain("0%");
  expect(render(0)).toContain("0%");
  expect(render(0)).toContain("<circle");
});

it("keeps secondary windows visible for pooled accounts without a detail route", () => {
  const markup = renderCard(
    ["one", "two"].map((name, index) => ({
      ...account(name, name, 30),
      detailTarget: undefined,
      windows: [
        sessionWindow,
        { key: "weekly", label: "Weekly", percent: 45 + index, resetsInMs: null },
      ],
    })),
  );
  expect(markup).toContain("45% left");
  expect(markup).toContain("46% left");
});
