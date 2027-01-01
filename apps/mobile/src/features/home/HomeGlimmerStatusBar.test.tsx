import { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
import { deriveDualArcQuotaMetrics, HomeGlimmerQuotaSummary } from "./HomeGlimmerQuotaCard";
import { HomeGlimmerBentoRow } from "./HomeGlimmerBentoRow";
import { HomeGlimmerStatusBar } from "./HomeGlimmerStatusBar";
import { HomeAttentionCard } from "./HomeAttentionCard";
import { HomeGlimmerHeroSection } from "./HomeGlimmerHeroSection";
import { makeThreadShellFixture, makeMagpieQuotaFixture } from "../../test-fixtures";

const harness = vi.hoisted(() => ({
  respond: vi.fn(),
  quickReply: vi.fn(),
  canOperate: true,
  requests: {} as object,
  children: [] as object[],
  presentations: new Map(),
  updateQuota: () => {},
  refresh: vi.fn(),
  changeModel: vi.fn(),
  models: [] as { selection: { instanceId: string; model: string }; label: string }[],
  platform:
    process.env.T3_MOBILE_TEST_PLATFORM === "android" ? ("android" as const) : ("ios" as const),
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return harness.platform;
    },
    select: (values: { ios: string; android: string }) => values[harness.platform],
  },
  StyleSheet: { hairlineWidth: 0.5 },
  LayoutAnimation: { configureNext: vi.fn(), Presets: { easeInEaseOut: {} } },
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  View: ({
    children,
    style,
  }: {
    children?: ReactNode;
    style?:
      | {
          backgroundColor?: string;
          width?: number | string;
          height?: number | string;
          borderRadius?: number;
        }
      | ReadonlyArray<unknown>;
  }) => {
    const flat = Array.isArray(style)
      ? Object.assign(
          {},
          ...style.filter((entry): entry is Record<string, unknown> => Boolean(entry)),
        )
      : (style ?? {});
    const css: Record<string, string | number> = {};
    if (flat.backgroundColor) css.backgroundColor = flat.backgroundColor as string;
    if (typeof flat.width === "number") css.width = `${flat.width}px`;
    else if (typeof flat.width === "string") css.width = flat.width;
    if (typeof flat.height === "number") css.height = `${flat.height}px`;
    if (typeof flat.borderRadius === "number") css.borderRadius = `${flat.borderRadius}px`;
    return <div style={Object.keys(css).length > 0 ? css : undefined}>{children}</div>;
  },
  ScrollView: ({ children }: { children?: ReactNode }) => <div data-horizontal>{children}</div>,
  TextInput: ({
    value,
    onChangeText,
    onSubmitEditing,
    accessibilityLabel,
    editable,
  }: {
    value?: string;
    onChangeText?: (value: string) => void;
    onSubmitEditing?: () => void;
    accessibilityLabel?: string;
    editable?: boolean;
  }) => (
    <input
      aria-label={accessibilityLabel}
      value={value}
      disabled={editable === false}
      onChange={(event) => onChangeText?.(event.currentTarget.value)}
      onInput={(event) => onChangeText?.(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") onSubmitEditing?.();
      }}
    />
  ),
  Pressable: ({
    children,
    accessibilityLabel,
    accessibilityState,
    onPress,
    onLongPress,
    disabled,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
    accessibilityState?: { selected?: boolean; expanded?: boolean };
    onPress?: () => void;
    onLongPress?: () => void;
    disabled?: boolean;
  }) => (
    <button
      aria-label={accessibilityLabel}
      disabled={disabled}
      aria-pressed={accessibilityState?.selected}
      aria-expanded={accessibilityState?.expanded}
      onClick={onPress}
      onContextMenu={onLongPress}
    >
      {children}
    </button>
  ),
}));
vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn().mockResolvedValue(undefined),
  impactAsync: vi.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: "light" },
}));
vi.mock("react-native-reanimated", () => ({
  default: {
    View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  },
  ReduceMotion: { System: "system" },
  useSharedValue: (initial: number) => ({ value: initial, set: () => {} }),
  useAnimatedStyle: () => ({}),
  withSpring: (value: number) => value,
}));
vi.mock("react-native-svg", () => ({
  default: ({ children }: { children?: ReactNode }) => <svg>{children}</svg>,
  Defs: ({ children }: { children?: ReactNode }) => <defs>{children}</defs>,
  LinearGradient: ({ children }: { children?: ReactNode }) => (
    <linearGradient>{children}</linearGradient>
  ),
  RadialGradient: ({ children }: { children?: ReactNode }) => (
    <radialGradient>{children}</radialGradient>
  ),
  Rect: () => <rect />,
  Circle: () => <circle />,
  Stop: () => <stop />,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("@tabler/icons-react-native/IconActivity", () => ({ default: () => null }));
vi.mock("@tabler/icons-react-native/IconSunrise", () => ({ default: () => null }));
vi.mock("@t3tools/client-runtime/clock", () => ({
  toServerClock: (_id: unknown, now: number) => now,
}));
vi.mock("@t3tools/client-runtime/operations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/operations")>()),
  displayThreadTitle: (title: string) => title,
}));
vi.mock("@t3tools/client-runtime/state/models", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/state/models")>()),
  resolveThreadWorkingStartedAt: () => "2026-06-01T00:00:00.000Z",
}));
vi.mock("../../components/ui/Menu", () => ({ Menu: () => null }));
vi.mock("../../components/ProviderIcon", () => ({ ProviderIcon: () => null }));
vi.mock("../../lib/modelOptions", () => ({ buildModelOptions: () => harness.models }));
vi.mock("../../lib/appState", () => ({ useAppActive: () => true }));
vi.mock("../../lib/clock", () => ({ useNowMinuteMs: () => makeMagpieQuotaFixture().now }));
vi.mock("../../state/use-composer-drafts", () => ({
  useStickyComposerModelSelection: () => null,
  setStickyComposerModelSelection: harness.changeModel,
}));
vi.mock("@effect/atom-react", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    harness.updateQuota = listener;
    return () => {
      harness.updateQuota = () => {};
    };
  };
  return {
    useAtomValue: (atom: unknown) =>
      useSyncExternalStore(subscribe, () =>
        atom === "requests"
          ? harness.requests
          : atom === "children"
            ? harness.children
            : harness.presentations,
      ),
    useAtomMount: vi.fn(),
  };
});
vi.mock("../usage/usageLimitsRefresh", () => ({ limitsAutoRefreshSetAtom: harness.refresh }));
vi.mock("../../state/presentation", () => ({ environmentPresentations: {} }));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeId: "t3-code" }),
}));
vi.mock("../../custom/codexQuotaPool", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../custom/codexQuotaPool")>()),
  useCodexQuotaPoolText: () => (text: string) => text,
}));
vi.mock("../../custom/customApiBalanceStore", () => ({
  useMobileCustomApiBalances: () => ({ summary: { sites: [] } }),
}));
vi.mock("../../custom/fileTransferManager", () => ({
  useFileTransferManagerSnapshot: () => ({ activeTask: null, queuedCount: 0 }),
}));
vi.mock("../../custom/useFileTransferBadge", () => ({
  useUnreadFileTransferCount: () => 0,
}));

const mac = EnvironmentId.make("mac");
function setup() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.models = [];
  harness.requests = { approvals: [], userInputs: [] };
  harness.children = [];
  harness.changeModel.mockClear();
  harness.quickReply.mockReset();
  const container = document.createElement("div");
  const root = createRoot(container);
  return {
    root,
    container,
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
}

describe("Home quick replies", () => {
  it("keeps the reply until durable enqueue succeeds and leaves it for retry after failure", async () => {
    let resolve: (() => void) | undefined;
    using screen = setup();
    harness.quickReply.mockImplementationOnce(
      () =>
        new Promise<void>((res) => {
          resolve = res;
        }),
    );
    const thread = makeThreadShellFixture({ title: "Running task" });
    act(() =>
      screen.root.render(
        <HomeGlimmerHeroSection
          nowMs={Date.parse("2026-06-01T00:03:00.000Z")}
          getModel={() => "Model"}
          attentionThreads={[]}
          runningThreads={[thread]}
          getProject={() => "Project"}
          getMachineLabel={() => "Mac"}
          onSelectThread={vi.fn()}
          onQuickReplyThread={harness.quickReply}
        />,
      ),
    );
    const row = [...screen.container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Running task"),
    )!;
    act(() => {
      row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    const input = () => screen.container.querySelector("input") as HTMLInputElement | null;
    const setDraft = (value: string) => {
      act(() => {
        const element = input()!;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(element, value);
        element.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    setDraft("Keep this text");
    expect(input()?.value).toBe("Keep this text");
    const send = () =>
      screen.container.querySelector('button[aria-label="Send quick reply"]') as HTMLButtonElement;
    if (!input()) throw new Error(screen.container.innerHTML);
    await act(async () => send().click());
    expect(input()?.value).toBe("Keep this text");
    expect(send().disabled).toBe(true);
    await act(async () => resolve?.());
    expect(input()).toBeNull();

    const retryRow = [...screen.container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Running task"),
    )!;
    act(() => {
      retryRow.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    setDraft("Retry this text");
    harness.quickReply.mockRejectedValueOnce(new Error("write failed"));
    await act(async () =>
      (
        screen.container.querySelector('button[aria-label="Send quick reply"]') as HTMLButtonElement
      ).click(),
    );
    expect(screen.container.textContent).toContain("Failed to save the queued message.");
    expect(input()?.value).toBe("Retry this text");
    expect(screen.container.querySelector('button[aria-label="Try again"]')).toBeDefined();
  });
});

describe("Account quotas", () => {
  it("opens the limits for the same pooled account shown in settings", () => {
    using screen = setup();
    const { providers, usageLimitSources } = makeMagpieQuotaFixture();
    const open = vi.fn();
    harness.presentations = new Map([
      [mac, { connection: { phase: "connected" }, serverConfig: { providers, usageLimitSources } }],
    ]);
    act(() =>
      screen.root.render(
        <HomeGlimmerQuotaSummary
          accounts
          appearance="dark"
          selectedEnvironmentId={mac}
          visible
          onOpenUsage={open}
        />,
      ),
    );
    const codex = [...screen.container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Codex"),
    )!;
    expect(codex.textContent).toContain("70%");
    act(() => codex.click());
    expect(open).toHaveBeenCalledWith(mac);
  });

  it("does not assign another account's measured quota to a selected account with no reading", () => {
    using screen = setup();
    const { providers } = makeMagpieQuotaFixture();
    const codex = providers[0]!;
    const backup = {
      ...codex,
      instanceId: ProviderInstanceId.make("codex-backup"),
      displayName: "Backup",
      usageLimits: {
        checkedAt: codex.usageLimits.checkedAt,
        windows: [{ id: "primary", kind: "session", label: "Session", usedPercent: 10 }],
      },
    };
    harness.presentations = new Map([
      [mac, { connection: { phase: "connected" }, serverConfig: { providers: [codex, backup] } }],
    ]);
    act(() =>
      screen.root.render(
        <HomeGlimmerQuotaSummary
          accounts
          appearance="light"
          selectedEnvironmentId={mac}
          visible
          onOpenUsage={vi.fn()}
        />,
      ),
    );
    const account = [...screen.container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Codex"),
    )!;
    expect(account.textContent).toContain("Unavailable");
    expect(account.textContent).not.toContain("90%");

    const lowAccount = {
      ...codex,
      usageLimits: {
        checkedAt: codex.usageLimits.checkedAt,
        windows: [{ id: "primary", kind: "session", label: "Session", usedPercent: 95 }],
      },
    };
    harness.models = [lowAccount, backup].map(({ instanceId }) => ({
      selection: { instanceId, model: "same-model" },
      label: "Same model",
    }));
    act(() => {
      harness.presentations = new Map([
        [
          mac,
          { connection: { phase: "connected" }, serverConfig: { providers: [lowAccount, backup] } },
        ],
      ]);
      harness.updateQuota();
    });
    expect(account.textContent).toContain("5%");
    act(() => account.click());
    expect(harness.changeModel).toHaveBeenCalledWith({
      instanceId: backup.instanceId,
      model: "same-model",
    });
  });
});

vi.mock("../../lib/useGlimmerDepthTokens", () => ({
  useGlimmerDepthTokens: () => ({
    ok: "#10b981",
    warn: "#f59e0b",
    bad: "#e11d48",
    t2: "#6b7280",
    t3: "#9ca3af",
    line: "#e5e7eb",
  }),
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => harness.canOperate }));
vi.mock("../../state/threads", () => ({
  threadEnvironment: { respondToApproval: {} },
  environmentThreadDetails: { pendingRequestsAtom: () => "requests" },
  childThreadApprovalsAtom: () => "children",
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => harness.respond }));

describe("Home requests", () => {
  const approval = {
    requestId: "request-a",
    createdAt: "2026-06-01T00:00:00Z",
    detail: "git status",
    requestKind: "command",
    responseCapability: "live",
  };
  const thread = makeThreadShellFixture({ hasPendingApprovals: true });
  function renderRequest(screen: ReturnType<typeof setup>, shell = thread) {
    const onOpen = vi.fn();
    act(() =>
      screen.root.render(
        <HomeAttentionCard
          thread={shell}
          model="Opus"
          nowMs={Date.parse("2026-06-01T00:03:00Z")}
          onOpen={onOpen}
        />,
      ),
    );
    return {
      onOpen,
      button: (text: string) =>
        [...screen.container.querySelectorAll("button")].find((b) => b.textContent === text),
    };
  }

  it("submits only the displayed request once, allows retry after failure, and keeps View separate", async () => {
    using screen = setup();
    harness.canOperate = true;
    harness.requests = { approvals: [approval] };
    harness.respond
      .mockReset()
      .mockResolvedValueOnce({ _tag: "Failure" })
      .mockResolvedValueOnce({ _tag: "Success" });
    const { button, onOpen } = renderRequest(screen);
    expect(screen.container.textContent).toContain("git status");
    act(() => button("View")!.click());
    expect(onOpen).toHaveBeenCalledOnce();
    expect(harness.respond).not.toHaveBeenCalled();
    await act(async () => button("Approve")!.click());
    expect(harness.respond).toHaveBeenCalledWith({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, requestId: approval.requestId, decision: "accept" },
    });
    expect(screen.container.textContent).toContain("Failed to submit approval decision.");
    await act(async () => button("Approve")!.click());
    expect(button("Approve")!.disabled).toBe(true);
    expect(screen.container.textContent).not.toContain("Failed to submit approval decision.");
  });
  it("directs the approval to the requesting child, not the parent", async () => {
    using screen = setup();
    harness.canOperate = true;
    const target = { environmentId: thread.environmentId, threadId: "child" };
    harness.children = [{ thread: target, title: "Child", approval }];
    harness.respond.mockReset().mockResolvedValueOnce({ _tag: "Success" });
    const { button } = renderRequest(
      screen,
      makeThreadShellFixture({ pendingSubagentRequest: "approval" }),
    );
    await act(async () => button("Approve")!.click());
    expect(harness.respond).toHaveBeenCalledWith({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, requestId: approval.requestId, decision: "accept" },
    });
  });
  it.each([
    { canOperate: false, change: {} },
    { canOperate: true, change: { responseCapability: "not_resumable" } },
    { canOperate: true, change: { options: [{ decision: "acceptAlways" }] } },
    { canOperate: true, change: { detail: "command".repeat(100) } },
  ])(
    "does not approve without permission, a live single-use decision and complete detail ($change)",
    ({ canOperate, change }) => {
      using screen = setup();
      harness.canOperate = canOperate;
      harness.requests = { approvals: [{ ...approval, ...change }] };
      const { button } = renderRequest(screen);
      expect(button("Approve")).toBeUndefined();
      expect(button("View")).toBeDefined();
    },
  );
  it("opens questions for an answer without sending an approval", () => {
    using screen = setup();
    harness.requests = { userInputs: [{ questions: [{ question: "Which project?" }] }] };
    harness.respond.mockReset();
    const { button, onOpen } = renderRequest(
      screen,
      makeThreadShellFixture({ hasPendingUserInput: true }),
    );
    expect(screen.container.textContent).toContain("Which project?");
    act(() => button("Answer")!.click());
    expect(onOpen).toHaveBeenCalledOnce();
    act(() => button("View")!.click());
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(harness.respond).not.toHaveBeenCalled();
  });
  it("shows safe single-select answers on the home card and submits only once", async () => {
    using screen = setup();
    harness.canOperate = true;
    harness.requests = {
      userInputs: [
        {
          requestId: "question-a",
          responseCapability: "live",
          questions: [
            {
              id: "choice",
              header: "Choice",
              question: "Which one?",
              options: [
                { label: "Use current", description: "Use current" },
                { label: "Start fresh", description: "Start fresh" },
              ],
              multiSelect: false,
              allowCustomAnswer: false,
            },
          ],
        },
      ],
    };
    harness.respond.mockReset().mockResolvedValueOnce({ _tag: "Success" });
    const { button, onOpen } = renderRequest(
      screen,
      makeThreadShellFixture({ hasPendingUserInput: true }),
    );
    expect(button("Use current")).toBeDefined();
    act(() => button("Answer")!.click());
    expect(onOpen).toHaveBeenCalledOnce();
    await act(async () => button("Use current")!.click());
    expect(harness.respond).toHaveBeenCalledWith({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        requestId: "question-a",
        answers: { choice: "Use current" },
      },
    });
    expect(button("Use current")!.disabled).toBe(true);
  });
});

describe("HomeGlimmerStatusBar single-line pulse and connection honesty", () => {
  it.each(["connecting", "reconnecting"] as const)(
    "renders amber Reconnecting state with circular 7px dots and no redundant Overview heading while %s",
    (connectionState) => {
      using screen = setup();
      act(() => {
        screen.root.render(
          <HomeGlimmerStatusBar
            visible
            appearance="light"
            selectedEnvironmentId={null}
            environments={[
              {
                environmentId: mac,
                label: "Mac Mini",
                connectionState,
              } as Parameters<typeof HomeGlimmerStatusBar>[0]["environments"][number],
            ]}
          />,
        );
      });
      expect(screen.container.textContent).not.toContain("Overview");
      const statusButton = screen.container.querySelector("button")!;
      expect(statusButton.getAttribute("aria-label")).toBe("Mac Mini, Reconnecting…");
      expect(statusButton.textContent).toContain("Mac Mini");
      expect(statusButton.textContent).toContain("Reconnecting…");
      expect(statusButton.textContent).not.toContain("Offline");
      const dot = statusButton.querySelector("div") as HTMLElement | null;
      expect(dot?.style.backgroundColor).toBe("rgb(245, 158, 11)");
      expect(dot?.style.width).toBe("7px");
      expect(dot?.style.height).toBe("7px");
      expect(dot?.style.borderRadius).toBe("3.5px");
    },
  );

  it("renders concise live pulse counts when tasks are active and Ready when idle", () => {
    using screen = setup();
    const connectedEnv = {
      environmentId: mac,
      label: "Mac Studio",
      connectionState: "connected",
    } as Parameters<typeof HomeGlimmerStatusBar>[0]["environments"][number];

    act(() => {
      screen.root.render(
        <HomeGlimmerStatusBar
          visible
          appearance="dark"
          selectedEnvironmentId={mac}
          runningCount={2}
          attentionCount={1}
          environments={[connectedEnv]}
        />,
      );
    });
    expect(screen.container.textContent).toContain("2 active · 1 waiting");
    expect(screen.container.textContent).not.toContain("Overview");

    act(() => {
      screen.root.render(
        <HomeGlimmerStatusBar
          visible
          appearance="light"
          selectedEnvironmentId={mac}
          runningCount={0}
          attentionCount={0}
          environments={[connectedEnv]}
        />,
      );
    });
    expect(screen.container.textContent).toContain("Ready");
    expect(screen.container.textContent).toContain("Mac Studio");
  });
});

describe("Glimmer focal command card and precision bento instruments", () => {
  it("renders real-time running focal card with Open thread, Quick reply, subagent summary, and zero fake progress bar", () => {
    using screen = setup();
    const onSelectThread = vi.fn();
    const onStartNewTask = vi.fn();
    const thread = makeThreadShellFixture({ title: "Refactor mobile overview" });
    const subagentSummaryByParentKey = new Map([
      [`${thread.environmentId}:${thread.id}`, { total: 3, running: 2, failed: 0 }],
    ]);

    act(() =>
      screen.root.render(
        <HomeGlimmerHeroSection
          nowMs={Date.parse("2026-06-01T00:04:00.000Z")}
          appearance="light"
          getModel={() => "GPT 6.3"}
          attentionThreads={[]}
          runningThreads={[thread]}
          subagentSummaryByParentKey={subagentSummaryByParentKey}
          getProject={() => "Stardust"}
          getMachineLabel={() => "Mac Studio"}
          onSelectThread={onSelectThread}
          onQuickReplyThread={harness.quickReply}
        />,
      ),
    );
    expect(screen.container.textContent).toContain("GPT 6.3");
    expect(screen.container.textContent).toContain("Subagents 3 · 2 running");
    const openBtn = screen.container.querySelector(
      'button[aria-label="Open thread"]',
    ) as HTMLButtonElement | null;
    expect(openBtn).not.toBeNull();
    act(() => openBtn!.click());
    expect(onSelectThread).toHaveBeenCalledWith(thread);

    const quickReplyBtn = screen.container.querySelector(
      'button[aria-label="Quick reply"]',
    ) as HTMLButtonElement | null;
    expect(quickReplyBtn).not.toBeNull();
    act(() => quickReplyBtn!.click());
    expect(screen.container.querySelector('input[aria-label="Add a note"]')).not.toBeNull();

    // Attention-only state skips the idle standby card so approvals sit immediately at top.
    const attentionThread = makeThreadShellFixture({
      title: "Approve migration",
      hasPendingApprovals: true,
    });
    act(() =>
      screen.root.render(
        <HomeGlimmerHeroSection
          nowMs={Date.parse("2026-06-01T00:04:00.000Z")}
          appearance="light"
          hostLabel="Mac Studio"
          getModel={() => "GPT 6.3"}
          attentionThreads={[attentionThread]}
          runningThreads={[]}
          getProject={() => "Stardust"}
          getMachineLabel={() => "Mac Studio"}
          onSelectThread={vi.fn()}
          onStartNewTask={onStartNewTask}
        />,
      ),
    );
    expect(screen.container.textContent).toContain("Needs attention");
    expect(screen.container.textContent).not.toContain("Ready for your next task");

    act(() =>
      screen.root.render(
        <HomeGlimmerHeroSection
          nowMs={Date.parse("2026-06-01T00:04:00.000Z")}
          appearance="dark"
          hostLabel="Mac Studio"
          getModel={() => "GPT 6.3"}
          attentionThreads={[]}
          runningThreads={[]}
          getProject={() => "Stardust"}
          getMachineLabel={() => "Mac Studio"}
          onSelectThread={vi.fn()}
          onStartNewTask={onStartNewTask}
        />,
      ),
    );
    expect(screen.container.textContent).toContain("Ready for your next task");
    const newTaskBtn = screen.container.querySelector(
      'button[aria-label="New task"]',
    ) as HTMLButtonElement | null;
    expect(newTaskBtn).not.toBeNull();
    act(() => newTaskBtn!.click());
    expect(onStartNewTask).toHaveBeenCalledOnce();

    // Returning users with existing conversations skip the idle standby hero so threads sit immediately at top.
    act(() =>
      screen.root.render(
        <HomeGlimmerHeroSection
          nowMs={Date.parse("2026-06-01T00:04:00.000Z")}
          appearance="dark"
          hostLabel="Mac Studio"
          hasConversations
          getModel={() => "GPT 6.3"}
          attentionThreads={[]}
          runningThreads={[]}
          getProject={() => "Stardust"}
          getMachineLabel={() => "Mac Studio"}
          onSelectThread={vi.fn()}
          onStartNewTask={onStartNewTask}
        />,
      ),
    );
    expect(screen.container.textContent).not.toContain("Ready for your next task");
  });

  it("renders equal-height precision bento cards with linear quota tracks and zero SVG ring", () => {
    using screen = setup();
    const { providers, usageLimitSources } = makeMagpieQuotaFixture();
    harness.presentations = new Map([
      [mac, { connection: { phase: "connected" }, serverConfig: { providers, usageLimitSources } }],
    ]);
    const onOpenUsage = vi.fn();
    const onOpenFileTransfer = vi.fn();

    act(() =>
      screen.root.render(
        <HomeGlimmerBentoRow
          visible
          appearance="light"
          selectedEnvironmentId={mac}
          environments={[
            {
              environmentId: mac,
              label: "Mac Studio",
              connectionState: "connected",
            } as Parameters<typeof HomeGlimmerBentoRow>[0]["environments"][number],
          ]}
          onOpenUsage={onOpenUsage}
          onOpenFileTransfer={onOpenFileTransfer}
        />,
      ),
    );

    expect(screen.container.querySelector("circle")).toBeNull();
    expect(screen.container.textContent).toContain("Quota");
    expect(screen.container.textContent).toContain("70%");
    expect(screen.container.textContent).toContain("File Transfer");
    const buttons = [...screen.container.querySelectorAll("button")];
    expect(buttons).toHaveLength(2);
    act(() => buttons[0]!.click());
    expect(onOpenUsage).toHaveBeenCalledWith(mac);
    act(() => buttons[1]!.click());
    expect(onOpenFileTransfer).toHaveBeenCalledOnce();
  });

  it("extracts weekly and 5h dual-arc quota metrics with pool account summary", () => {
    const metrics = deriveDualArcQuotaMetrics({
      cards: [
        {
          id: "codex-pool",
          providerKey: "codex",
          driver: "codex",
          instanceIds: [],
          title: "Codex",
          shortLabel: "Codex",
          accountCount: 3,
          usableCount: 2,
          isPooled: true,
          isActive: true,
          headlinePercent: 64,
          tone: "healthy",
          soonestResetMs: null,
          statusText: null,
          primaryWindows: [
            { key: "weekly:7d", label: "7d", percent: 82, resetsInMs: null },
            { key: "session:5h", label: "5h", percent: 64, resetsInMs: null },
          ],
          secondaryWindows: [],
        },
      ],
    });
    expect(metrics).toMatchObject({
      outerLabel: "7d",
      outerPercent: 82,
      innerLabel: "5h",
      innerPercent: 64,
      headlinePercent: 64,
      poolSummary: "2/3",
      activeProviderLabel: "Codex",
    });
  });
});
