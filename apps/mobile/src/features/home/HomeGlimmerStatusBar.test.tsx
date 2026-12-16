import { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
import { HomeGlimmerQuotaSummary } from "./HomeGlimmerQuotaCard";
import { HomeAttentionCard } from "./HomeAttentionCard";
import { makeThreadShellFixture, makeMagpieQuotaFixture } from "../../test-fixtures";

const harness = vi.hoisted(() => ({
  respond: vi.fn(),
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
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  ScrollView: ({ children }: { children?: ReactNode }) => <div data-horizontal>{children}</div>,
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
vi.mock("expo-haptics", () => ({ selectionAsync: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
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

const mac = EnvironmentId.make("mac");
function setup() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.models = [];
  harness.changeModel.mockClear();
  const container = document.createElement("div");
  const root = createRoot(container);
  return {
    root,
    container,
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
}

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

vi.mock("../../lib/useGlimmerDepthTokens", () => ({ useGlimmerDepthTokens: () => ({}) }));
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
    expect(harness.respond).not.toHaveBeenCalled();
  });
});
