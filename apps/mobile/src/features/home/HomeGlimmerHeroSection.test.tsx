import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  getGlimmerDepthTokens: vi.fn(() => ({
    isDark: true,
    line: "#2B2D32",
    accent: "#7CC4FF",
    ok: "#4CC38A",
    warn: "#F0B44C",
    bad: "#F87171",
    t1: "#F4F6FA",
    t2: "#C2C9D6",
    t3: "#8E97A8",
  })),
}));

vi.mock("../../lib/glimmerDepthSurface", () => ({
  getGlimmerDepthTokens: harness.getGlimmerDepthTokens,
  GLIMMER_TABULAR_NUM_STYLE: { fontVariant: ["tabular-nums"] },
}));

import type { MobileThemeVariables } from "../../lib/mobileTheme";
import { makeThreadShellFixture } from "../../test-fixtures";
import {
  buildThreadListV2ListItems,
  threadListV2ListItemsAreEqual,
  type ThreadListV2ListItem,
} from "../threads/threadListV2";
import {
  buildHomeDisplayListItems,
  resolveHomeQuotaThemeColors,
  resolveHomeRowGroupPosition,
  selectCompactHomeQuotaRing,
} from "./glimmerHomeHero";

const FIXED_NOW_MS = Date.parse("2026-06-01T00:05:00.000Z");

describe("Recent rows and quota colors", () => {
  beforeEach(() => {
    harness.getGlimmerDepthTokens.mockClear();
  });

  it("drops empty working shelf headers when hero is active and recomputes trailing dividers for non-rainy themes", () => {
    const envId = EnvironmentId.make("env-1");
    const projectId = ProjectId.make("proj-1");
    const heroThread = makeThreadShellFixture({
      environmentId: envId,
      projectId,
      id: ThreadId.make("hero-1"),
    });
    const threadA = makeThreadShellFixture({
      environmentId: envId,
      projectId,
      id: ThreadId.make("a"),
    });
    const threadB = makeThreadShellFixture({
      environmentId: envId,
      projectId,
      id: ThreadId.make("b"),
    });

    const makeCard = (
      thread: EnvironmentThreadShell,
      showTrailingDivider: boolean,
    ): ThreadListV2ListItem => ({
      type: "v2-thread",
      key: `v2-thread:${thread.environmentId}:${thread.id}`,
      item: {
        thread,
        variant: "card",
        snoozed: false,
        pinned: false,
        wokeAt: null,
        isLast: false,
      },
      snoozeWakeLabelText: undefined,
      timeLabel: "1m",
      snoozePresetMinute: undefined,
      showTrailingDivider,
      hasQueuedMessages: false,
      canMoveUp: false,
      canMoveDown: false,
    });

    const items: ThreadListV2ListItem[] = [
      {
        type: "v2-working-shelf",
        key: "v2-working-shelf",
        count: 1,
        expanded: true,
        disabled: false,
      },
      makeCard(heroThread, true),
      makeCard(threadA, false),
      makeCard(threadB, true),
    ];

    const displayed = buildHomeDisplayListItems({
      items,
      heroThreadKeys: new Set([`${envId}:${heroThread.id}`]),
      showGlimmerHero: true,
      isRainyWindow: false,
      nowMs: FIXED_NOW_MS,
    });

    expect(displayed.map((entry) => entry.key)).toEqual([
      `v2-thread:${envId}:${threadA.id}`,
      `v2-thread:${envId}:${threadB.id}`,
    ]);
    expect(displayed[0]?.type === "v2-thread" && displayed[0].showTrailingDivider).toBe(true);
    expect(displayed[1]?.type === "v2-thread" && displayed[1].showTrailingDivider).toBe(false);
  });

  it("groups by local midnight, keeps pins first and updates recycled headings after midnight", () => {
    const times = [
      new Date(2026, 1, 25),
      new Date(2026, 2, 1, 23, 59),
      new Date(2026, 2, 2),
      new Date(2026, 2, 2, 0, 1),
      new Date(2026, 1, 28, 23, 59),
    ];
    const items = buildThreadListV2ListItems({
      items: times.map((time, index) => ({
        thread: makeThreadShellFixture({
          id: ThreadId.make(String(index)),
          latestUserMessageAt: time.toISOString(),
        }),
        pinned: index === 0,
        snoozed: false,
        variant: "card",
        wokeAt: null,
        isLast: false,
      })),
      pendingTasks: [],
    });
    const display = (day: number, showGlimmerHero = true) =>
      buildHomeDisplayListItems({
        items,
        heroThreadKeys: new Set(),
        showGlimmerHero,
        isRainyWindow: false,
        nowMs: new Date(2026, 2, day, 1).getTime(),
      });
    const today = display(2);
    expect(today).toMatchObject([
      { item: { pinned: true }, groupPosition: "solo", showTrailingDivider: false },
      { dayHeading: "today", groupPosition: "first", showTrailingDivider: true },
      { groupPosition: "last", showTrailingDivider: false },
      { dayHeading: "yesterday", groupPosition: "solo", showTrailingDivider: false },
      { dayHeading: "earlier", groupPosition: "solo", showTrailingDivider: false },
    ]);
    expect(today[2]).not.toHaveProperty("dayHeading", "today");
    expect(display(2, false).some((item) => item.type === "v2-thread" && item.dayHeading)).toBe(
      false,
    );
    const tomorrow = display(3);
    expect(tomorrow[1]).toMatchObject({ dayHeading: "yesterday" });
    const row = today[1]!;
    if (row.type !== "v2-thread") throw new Error("Expected a conversation");
    expect(threadListV2ListItemsAreEqual(row, { ...row, dayHeading: "yesterday" })).toBe(false);
  });

  it("gates Glimmer depth tokens to rainy-window in resolveHomeQuotaThemeColors", () => {
    const themeVariables = {
      "--color-foreground": "#111111",
      "--color-foreground-secondary": "#333333",
      "--color-foreground-muted": "#666666",
      "--color-border": "#dddddd",
      "--color-primary": "#0055ff",
      "--color-warning-foreground": "#cc7700",
      "--color-danger-foreground": "#cc2222",
    } as unknown as MobileThemeVariables;

    const semanticColors = resolveHomeQuotaThemeColors({
      appearance: "light",
      isRainyWindow: false,
      themeVariables,
    });
    expect(harness.getGlimmerDepthTokens).not.toHaveBeenCalled();
    expect(semanticColors.t1).toBe("#111111");
    expect(semanticColors.mutedDot).toBe("#dddddd");
    expect(semanticColors.accent).toBe("#0055ff");

    const rainyColors = resolveHomeQuotaThemeColors({
      appearance: "dark",
      isRainyWindow: true,
      themeVariables,
    });
    expect(harness.getGlimmerDepthTokens).toHaveBeenCalledTimes(1);
    expect(rainyColors.t1).toBe("#F4F6FA");
    expect(rainyColors.accent).toBe("#7CC4FF");
  });

  it("selects the lowest quota and computes grouped row positions", () => {
    expect(
      selectCompactHomeQuotaRing([
        { id: "c", kind: "claude", label: "Claude", percent: 10 },
        { id: "x", kind: "codex", label: "Codex", percent: 44 },
        { id: "g", kind: "gemini", label: "Gemini", percent: 85 },
      ]),
    ).toEqual({
      ring: { id: "c", kind: "claude", label: "Claude", percent: 10 },
      isAlert: true,
    });
    expect(
      selectCompactHomeQuotaRing([
        { id: "c", kind: "claude", label: "Claude", percent: 70 },
        { id: "x", kind: "codex", label: "Codex", percent: 44 },
      ]),
    ).toEqual({
      ring: { id: "x", kind: "codex", label: "Codex", percent: 44 },
      isAlert: false,
    });
    expect(selectCompactHomeQuotaRing([])).toBeNull();

    const envId = EnvironmentId.make("env-1");
    const projectId = ProjectId.make("proj-1");
    const makeRow = (id: string, variant: "card" | "slim" = "card"): ThreadListV2ListItem => ({
      type: "v2-thread",
      key: `v2-thread:${envId}:${id}`,
      item: {
        thread: makeThreadShellFixture({ environmentId: envId, projectId, id: ThreadId.make(id) }),
        variant,
        snoozed: false,
        pinned: false,
        wokeAt: null,
        isLast: false,
      },
      snoozeWakeLabelText: undefined,
      timeLabel: "1m",
      snoozePresetMinute: undefined,
      showTrailingDivider: false,
      hasQueuedMessages: false,
      canMoveUp: false,
      canMoveDown: false,
    });

    const list: ThreadListV2ListItem[] = [
      makeRow("a"),
      makeRow("b"),
      makeRow("c"),
      {
        type: "v2-settled-shelf",
        key: "v2-settled-shelf",
        count: 1,
        expanded: true,
        disabled: false,
      },
      makeRow("d", "slim"),
    ];
    const createdAt = new Date(FIXED_NOW_MS).toISOString();
    const drafts = buildThreadListV2ListItems({
      items: [],
      pendingTasks: ["first", "second"].map((key) => ({
        kind: "draft",
        key,
        environmentId: envId,
        projectId,
        projectTitle: undefined,
        projectCwd: undefined,
        title: key,
        createdAt,
        draftKey: key,
        draft: {
          text: key,
          attachments: [],
          project: { environmentId: envId, projectId, createdAt },
        },
      })),
    });
    const withDrafts = buildHomeDisplayListItems({
      items: [...drafts, ...list],
      heroThreadKeys: new Set(),
      showGlimmerHero: true,
      isRainyWindow: false,
      nowMs: FIXED_NOW_MS,
    });
    expect(withDrafts.slice(0, 3)).toMatchObject([
      { type: "v2-pending", groupPosition: "first", showTrailingDivider: true },
      { type: "v2-pending", groupPosition: "last", showTrailingDivider: false },
      { type: "v2-thread", groupPosition: "first", showActiveDivider: true },
    ]);
    expect(resolveHomeRowGroupPosition(list, 0)).toBe("first");
    expect(resolveHomeRowGroupPosition(list, 1)).toBe("middle");
    expect(resolveHomeRowGroupPosition(list, 2)).toBe("last");
    expect(resolveHomeRowGroupPosition(list, 3)).toBeUndefined();
    expect(resolveHomeRowGroupPosition(list, 4)).toBe("solo");
  });
});
