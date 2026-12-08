import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  pressHandlers: [] as Array<() => void>,
  getGlimmerDepthTokens: vi.fn(() => ({
    isDark: true,
    line: "#2B2D32",
    accent: "#7CC4FF",
    ok: "#4CC38A",
    warn: "#F0B44C",
    bad: "#F87171",
    statusLiveColor: "#4CC38A",
    t1: "#F4F6FA",
    t2: "#C2C9D6",
    t3: "#8E97A8",
  })),
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  TextInput: ({ placeholder }: { placeholder?: string }) => <input placeholder={placeholder} />,
  ActivityIndicator: () => <span data-spinner="true" />,
  Pressable: ({ children, onPress }: { children?: ReactNode; onPress?: () => void }) => {
    if (onPress) harness.pressHandlers.push(onPress);
    return <button type="button">{children}</button>;
  },
}));
vi.mock("react-native-svg", () => ({
  default: ({ children }: { children?: ReactNode }) => <svg>{children}</svg>,
  Defs: ({ children }: { children?: ReactNode }) => <defs>{children}</defs>,
  RadialGradient: ({ children }: { children?: ReactNode }) => (
    <radialGradient>{children}</radialGradient>
  ),
  Rect: () => <rect />,
  Stop: () => <stop />,
}));
vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn(),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: (props: { name: string }) => <span data-symbol={props.name} />,
}));
vi.mock("../../components/ui/RunningStatusRing", () => ({
  RunningStatusRing: () => <span data-ring="running" />,
}));
vi.mock("../../lib/glimmerDepthSurface", () => ({
  getGlimmerDepthTokens: harness.getGlimmerDepthTokens,
  GLIMMER_TABULAR_NUM_STYLE: { fontVariant: ["tabular-nums"] },
}));

import type { MobileThemeVariables } from "../../lib/mobileTheme";
import { makeThreadShellFixture } from "../../test-fixtures";
import type { ThreadListV2ListItem } from "../threads/threadListV2";
import {
  buildHomeDisplayListItems,
  formatHomeHeroElapsed,
  resolveCompactQuotaShortCode,
  resolveHomeGlimmerHeroSubtitle,
  resolveHomeHeroPreviewText,
  resolveHomeQuotaThemeColors,
  resolveHomeRowGroupPosition,
  selectCompactHomeQuotaRing,
} from "./glimmerHomeHero";
import { HomeGlimmerHeroSection } from "./HomeGlimmerHeroSection";

const FIXED_NOW_MS = Date.parse("2026-06-01T00:05:00.000Z");

function makeProject(
  input: Partial<EnvironmentProject> & Pick<EnvironmentProject, "environmentId" | "id" | "title">,
): EnvironmentProject {
  return {
    workspaceRoot: `/workspaces/${input.id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    ...input,
  };
}

describe("HomeGlimmerHeroSection, glimmerHomeHero & quota theme colors", () => {
  beforeEach(() => {
    harness.pressHandlers = [];
    harness.getGlimmerDepthTokens.mockClear();
  });

  it("renders project name, localized No project for scratch, and multi-host label without calling Glimmer tokens on non-rainy themes", () => {
    const envMac = EnvironmentId.make("env-mac");
    const envWin = EnvironmentId.make("env-win");
    const realProjectId = ProjectId.make("proj-real");
    const scratchProjectId = ProjectId.make("proj-scratch");

    const projects = [
      makeProject({ environmentId: envMac, id: realProjectId, title: "Stardust" }),
      makeProject({
        environmentId: envWin,
        id: scratchProjectId,
        title: "Scratch",
        isScratch: true,
      }),
    ];
    const attentionThread = makeThreadShellFixture({
      environmentId: envMac,
      projectId: realProjectId,
      id: ThreadId.make("t-1"),
      title: "Fix mobile layout",
      hasPendingApprovals: true,
    });
    const runningThread = makeThreadShellFixture({
      environmentId: envWin,
      projectId: scratchProjectId,
      id: ThreadId.make("t-2"),
      title: "Quick check",
    });

    const onSelectThread = vi.fn();
    const html = renderToStaticMarkup(
      <HomeGlimmerHeroSection
        appearance="light"
        isRainyWindow={false}
        attentionThreads={[attentionThread]}
        runningThreads={[runningThread]}
        projects={projects}
        environmentLabelById={
          new Map([
            [String(envMac), "Mac Studio"],
            [String(envWin), "Win Desk"],
          ])
        }
        hasMultipleEnvironments
        onSelectThread={onSelectThread}
      />,
    );

    expect(html).toContain("Fix mobile layout");
    expect(html).toContain("Stardust · Mac Studio");
    expect(html).toContain("Quick check");
    expect(html).toContain("No project · Win Desk");
    expect(harness.getGlimmerDepthTokens).not.toHaveBeenCalled();

    expect(harness.pressHandlers).toHaveLength(2);
    harness.pressHandlers[0]!();
    expect(onSelectThread).toHaveBeenCalledWith(attentionThread);
  });

  it("resolves single-host hero subtitles without appending host name", () => {
    const envId = EnvironmentId.make("env-1");
    const projectId = ProjectId.make("proj-1");
    const thread = makeThreadShellFixture({ environmentId: envId, projectId });
    expect(
      resolveHomeGlimmerHeroSubtitle({
        thread,
        project: { title: "Glimmer", isScratch: false },
        environmentLabelById: new Map([[String(envId), "MacBook"]]),
        hasMultipleEnvironments: false,
      }),
    ).toBe("Glimmer");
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

  it("renders live preview text and quick-reply pill when active, and renders idle stage card when idle", () => {
    const envId = EnvironmentId.make("env-1");
    const projectId = ProjectId.make("proj-1");
    const runningThread = makeThreadShellFixture({
      environmentId: envId,
      projectId,
      id: ThreadId.make("t-live"),
      title: "寻找更多优化机会",
      assistantReply: {
        text: "先查一下目录结构\n\n正在打磨手机端会话首页的主视觉与信息层级。",
        updatedAt: "2026-06-01T00:04:00.000Z",
      },
    });
    const onSelectThread = vi.fn();
    const onQuickReplyThread = vi.fn();

    const activeHtml = renderToStaticMarkup(
      <HomeGlimmerHeroSection
        appearance="light"
        isRainyWindow={false}
        attentionThreads={[]}
        runningThreads={[runningThread]}
        projects={[makeProject({ environmentId: envId, id: projectId, title: "stardust" })]}
        onSelectThread={onSelectThread}
        onQuickReplyThread={onQuickReplyThread}
      />,
    );

    expect(activeHtml).toContain("寻找更多优化机会");
    expect(activeHtml).toContain("正在打磨手机端会话首页的主视觉与信息层级。");
    expect(activeHtml).toContain("Open conversation");
    expect(activeHtml).toContain("Add a note");
    expect(activeHtml).toContain("stardust");

    harness.pressHandlers = [];
    const onStartNewTask = vi.fn();
    const onOpenAssistants = vi.fn();
    const idleHtml = renderToStaticMarkup(
      <HomeGlimmerHeroSection
        appearance="light"
        isRainyWindow={false}
        attentionThreads={[]}
        runningThreads={[]}
        idleProjectLabel="stardust"
        hostOnline
        onSelectThread={onSelectThread}
        onStartNewTask={onStartNewTask}
        onOpenAssistants={onOpenAssistants}
      />,
    );

    expect(idleHtml).toContain("Host ready");
    expect(idleHtml).toContain("Ready for what&#x27;s next");
    expect(idleHtml).toContain("New session");
    expect(idleHtml).toContain("View Assistants");
    expect(idleHtml).toContain("stardust");
    expect(harness.pressHandlers).toHaveLength(2);
    harness.pressHandlers[0]!();
    harness.pressHandlers[1]!();
    expect(onStartNewTask).toHaveBeenCalledTimes(1);
    expect(onOpenAssistants).toHaveBeenCalledTimes(1);
  });

  it("extracts latest preview prose, formats elapsed clocks, maps compact ring codes, and computes Apple grouped row positions", () => {
    expect(
      resolveCompactQuotaShortCode({ id: "c", kind: "claude", label: "Claude", percent: 10 }),
    ).toBe("C");
    expect(
      resolveCompactQuotaShortCode({ id: "x", kind: "codex", label: "Codex", percent: 44 }),
    ).toBe("X");
    expect(
      resolveCompactQuotaShortCode({ id: "g", kind: "gemini", label: "Gemini", percent: 85 }),
    ).toBe("G");
    expect(
      resolveCompactQuotaShortCode({ id: "o", kind: "other", label: "Kiro", percent: 50 }),
    ).toBe("K");
    expect(
      resolveHomeHeroPreviewText({
        assistantReply: {
          text: "## 进度\n\n- 已完成 **顶栏对齐** 与 `Hero` 升级",
          updatedAt: "2026-06-01T00:04:00.000Z",
        },
      }),
    ).toBe("已完成 顶栏对齐 与 Hero 升级");
    expect(resolveHomeHeroPreviewText({ assistantReply: undefined })).toBeNull();

    expect(formatHomeHeroElapsed(0)).toBe("00:00");
    expect(formatHomeHeroElapsed(252_000)).toBe("04:12");
    expect(formatHomeHeroElapsed(3_725_000)).toBe("1:02:05");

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
    expect(resolveHomeRowGroupPosition(list, 0)).toBe("first");
    expect(resolveHomeRowGroupPosition(list, 1)).toBe("middle");
    expect(resolveHomeRowGroupPosition(list, 2)).toBe("last");
    expect(resolveHomeRowGroupPosition(list, 3)).toBeUndefined();
    expect(resolveHomeRowGroupPosition(list, 4)).toBe("solo");
  });
});
