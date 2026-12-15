import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  EnvironmentId,
  PHONE_LOCAL_ENV_ID,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { act, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
import { HomeGlimmerQuotaSummary } from "./HomeGlimmerQuotaCard";
import { HomeCommandDeck } from "./HomeCommandDeck";
import { makeMagpieQuotaFixture, makeThreadShellFixture } from "../../test-fixtures";
import { HomeGlimmerHeroSection } from "./HomeGlimmerHeroSection";
import { HomeGlimmerStatusBar, type HomeGlimmerStatusBarProps } from "./HomeGlimmerStatusBar";

const harness = vi.hoisted(() => ({
  presentations: new Map(),
  updateQuota: () => {},
  refresh: vi.fn(),
  changeModel: vi.fn(),
  models: [] as { selection: { instanceId: string; model: string }; label: string }[],
  platform:
    process.env.T3_MOBILE_TEST_PLATFORM === "android" ? ("android" as const) : ("ios" as const),
  changeText: (_text: string) => {},
  providerListeners: new Set<() => void>(),
  providers: [] as readonly { enabled: boolean; models: readonly string[] }[],
  settings: { localRuntimeEnabled: false, remoteControlEnabled: false, emergencyStopped: false },
  bridge: { activeHostCount: 0 },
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
  TextInput: ({
    placeholder,
    onChangeText,
  }: {
    placeholder?: string;
    onChangeText: (text: string) => void;
  }) => {
    harness.changeText = onChangeText;
    return <input placeholder={placeholder} />;
  },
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
vi.mock("../../components/ui/GlimmerLampDot", () => ({ GlimmerLampDot: () => null }));
vi.mock("../../custom/phoneControl/phoneControlSettings", () => ({
  getPhoneControlSettings: () => harness.settings,
  subscribePhoneControlSettings: () => () => undefined,
}));
vi.mock("../../custom/phoneControl/phoneControlBridge", () => ({
  getPhoneControlBridgeStatus: () => harness.bridge,
  subscribePhoneControlBridgeStatus: () => () => undefined,
}));
vi.mock("../../custom/phoneLocal/phoneLocalDb", () => ({
  getLocalProvidersSnapshot: () => harness.providers,
  subscribeLocalProviders: (listener: () => void) => {
    harness.providerListeners.add(listener);
    return () => harness.providerListeners.delete(listener);
  },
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
    useAtomValue: () => useSyncExternalStore(subscribe, () => harness.presentations),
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

const phoneDevice = harness.platform === "android" ? "Android" : "iPhone";
const mac = EnvironmentId.make("mac");
const windows = EnvironmentId.make("windows");
const environments = [
  { environmentId: mac, label: "Mac Mini", connectionState: "connected" },
  { environmentId: windows, label: "Windows", connectionState: "connected" },
] satisfies HomeGlimmerStatusBarProps["environments"];

function TestDevices(props: Partial<HomeGlimmerStatusBarProps>) {
  const [selected, setSelected] = useState<EnvironmentId | null>(null);
  return (
    <HomeGlimmerStatusBar
      appearance="light"
      environments={environments}
      runningThreads={[]}
      attentionThreads={[]}
      {...props}
      selectedEnvironmentId={selected}
      onEnvironmentChange={(environment) => {
        setSelected(environment);
        props.onEnvironmentChange?.(environment);
      }}
    />
  );
}

function setup() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.providers = [];
  harness.models = [];
  harness.changeModel.mockClear();
  const container = document.createElement("div");
  const root = createRoot(container);
  return {
    root,
    container,
    render: (props: Partial<HomeGlimmerStatusBarProps>) =>
      act(() => root.render(<TestDevices {...props} />)),
    button: (label: string) =>
      container.querySelector<HTMLButtonElement>(`button[aria-label^="${label},"]`)!,
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
}

describe("HomeGlimmerStatusBar", () => {
  it("shows real device activity, switches filters and clears the selected device on a second tap", () => {
    using screen = setup();
    const onEnvironmentChange = vi.fn();
    const onOpenEnvironments = vi.fn();
    screen.render({
      onEnvironmentChange,
      onOpenEnvironments,
      runningThreads: [makeThreadShellFixture({ environmentId: mac })],
      attentionThreads: [
        makeThreadShellFixture({ environmentId: windows, hasPendingApprovals: true }),
      ],
    });

    const macButton = screen.button("Mac Mini");
    const windowsButton = screen.button("Windows");
    expect(macButton.textContent).toContain("1 in progress");
    expect(windowsButton.textContent).toContain("Needs approval");
    act(() => macButton.click());
    expect(macButton.getAttribute("aria-pressed")).toBe("true");
    act(() => windowsButton.click());
    expect(macButton.getAttribute("aria-pressed")).toBe("false");
    expect(windowsButton.getAttribute("aria-pressed")).toBe("true");
    act(() => windowsButton.click());
    expect(windowsButton.getAttribute("aria-pressed")).toBe("false");
    expect(onEnvironmentChange.mock.calls).toEqual([[mac], [windows], [null]]);
    act(() => macButton.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })));
    expect(onOpenEnvironments).toHaveBeenCalledOnce();

    screen.render({
      environments: environments.map((entry) => ({ ...entry, connectionState: "reconnecting" })),
    });
    expect(screen.button("Mac Mini").textContent).toContain("Reconnecting");

    screen.render({
      environments: environments.map((entry) => ({ ...entry, connectionState: "offline" })),
      onOpenEnvironments,
      onEnvironmentChange,
    });
    act(() => screen.button("Mac Mini").click());
    expect(onOpenEnvironments).toHaveBeenCalledTimes(2);
    expect(onEnvironmentChange).toHaveBeenCalledTimes(3);
  });

  it("opens local setup without an enabled model and starts a local chat after configuration", () => {
    using screen = setup();
    const onOpenPhoneLocalControl = vi.fn();
    const onStartPhoneLocalChat = vi.fn();
    const props = { onOpenPhoneLocalControl, onStartPhoneLocalChat };
    screen.render(props);
    expect(screen.button(phoneDevice).textContent).toContain("Quick setup");
    act(() => screen.button(phoneDevice).click());
    expect(onOpenPhoneLocalControl).toHaveBeenCalledOnce();
    expect(onStartPhoneLocalChat).not.toHaveBeenCalled();

    act(() => {
      harness.providers = [{ enabled: true, models: ["local-model"] }];
      for (const listener of harness.providerListeners) listener();
    });
    expect(screen.button(phoneDevice).textContent).toContain("Chat locally");
    act(() => screen.button(phoneDevice).click());
    expect(onStartPhoneLocalChat).toHaveBeenCalledOnce();
    act(() =>
      screen.button(phoneDevice).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })),
    );
    expect(onOpenPhoneLocalControl).toHaveBeenCalledTimes(2);
  });
  it("keeps all paired computers and the local chip in the scrollable strip", () => {
    using screen = setup();
    screen.render({
      environments: [
        ...environments,
        { environmentId: EnvironmentId.make("linux"), label: "Linux", connectionState: "offline" },
      ],
      onOpenPhoneLocalControl: vi.fn(),
    });

    expect(screen.container.querySelectorAll("[data-horizontal] button")).toHaveLength(4);
    expect(screen.button("Linux").textContent).toContain("Offline");
    expect(screen.button(phoneDevice).textContent).toContain("Quick setup");
  });
});
describe("HomeGlimmerHeroSection", () => {
  it("prioritizes approval, expands the running rows, and sends a note from the activity card", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    const root = createRoot(container);
    const attentionThread = makeThreadShellFixture({
      id: ThreadId.make("waiting"),
      title: "Review mobile layout",
      hasPendingApprovals: true,
    });
    const runningThread = makeThreadShellFixture({
      id: ThreadId.make("running"),
      title: "Check device list",
    });
    const onSelectThread = vi.fn();
    const onQuickReplyThread = vi.fn();
    const render = (
      attentionThreads: EnvironmentThreadShell[],
      runningThreads: EnvironmentThreadShell[],
    ) => {
      act(() =>
        root.render(
          <HomeGlimmerHeroSection
            visible={false}
            attentionThreads={attentionThreads}
            runningThreads={runningThreads}
            getThreadSubtitle={() => "Stardust · Mac Mini"}
            onSelectThread={onSelectThread}
            onQuickReplyThread={onQuickReplyThread}
          />,
        ),
      );
    };
    const button = (label: string) =>
      [...container.querySelectorAll("button")].find(
        (button) => button.textContent === label || button.getAttribute("aria-label") === label,
      )!;
    try {
      render([attentionThread], [runningThread]);
      expect(container.textContent).toContain("Waiting for approval");
      expect(container.textContent).toContain("Stardust · Mac Mini");
      expect(container.textContent).not.toContain("Check device list");
      expect(container.textContent).toContain("1 in progress");
      expect(container.querySelectorAll("button")).toHaveLength(2);
      act(() => container.querySelector("button")!.click());
      expect(onSelectThread).toHaveBeenCalledWith(attentionThread);
      act(() => button("1 more active conversation").click());
      expect(container.textContent).toContain("Thinking");
      expect(container.textContent).toContain("Check device list");
      act(() => button("Add a note").click());
      expect(container.querySelector("input")).not.toBeNull();
      expect(button("Send quick reply").disabled).toBe(true);
      act(() => harness.changeText("  Keep the existing filters.  "));
      act(() => button("Send quick reply").click());
      expect(onQuickReplyThread).toHaveBeenCalledWith(runningThread, "Keep the existing filters.");
      expect(container.querySelector("input")).toBeNull();

      act(() => button("Show fewer active conversations").click());
      expect(container.textContent).not.toContain("Check device list");
      render([], [runningThread, makeThreadShellFixture({ id: ThreadId.make("second") })]);
      expect(container.textContent).toContain("2 in progress");
      render([], [runningThread]);
      expect(container.textContent).toContain("Check device list");
      expect(container.textContent).not.toContain("Review approval");
      render([], []);
      expect(container.innerHTML).toBe("");
    } finally {
      act(() => root.unmount());
    }
  });
});

describe("HomeCommandDeck quota", () => {
  it("identifies the computer behind a pooled reading when no host filter is set", () => {
    using screen = setup();
    const { providers, usageLimitSources } = makeMagpieQuotaFixture();
    harness.presentations = new Map([
      [mac, { connection: { phase: "connected" }, serverConfig: { providers, usageLimitSources } }],
      [windows, { connection: { phase: "connected" }, serverConfig: { providers: [] } }],
    ]);
    const render = (selected: EnvironmentId | null) =>
      act(() =>
        screen.root.render(
          <HomeCommandDeck
            appearance="light"
            isRainyWindow={false}
            visible
            selectedEnvironmentId={selected}
            devices={{
              environments,
              attentionThreads: [],
              runningThreads: [],
              onEnvironmentChange: vi.fn(),
            }}
            activity={{
              attentionThreads: [],
              runningThreads: [],
              getThreadSubtitle: () => "",
              onSelectThread: vi.fn(),
            }}
          />,
        ),
      );
    render(null);
    const summary = () =>
      screen.container.querySelector<HTMLButtonElement>('button[aria-label^="Remaining quota"]')!;
    expect(summary().textContent).toContain("Mac Mini");
    expect(summary().textContent).toContain("70%");
    render(windows);
    expect(screen.container.textContent).not.toContain("70%");
    expect(summary().textContent).toContain("No limits available");
  });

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

  it("expands readings for one host, opens its limits and pauses refresh while hidden or offline", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    const root = createRoot(container);
    using _cleanup = { [Symbol.dispose]: () => act(() => root.unmount()) };
    const onOpenUsage = vi.fn();
    const summary = () => container.querySelector("button")!;
    const render = (selected: EnvironmentId | null = null, visible = true) =>
      act(() => {
        harness.updateQuota();
        root.render(
          <HomeCommandDeck
            appearance="dark"
            isRainyWindow={false}
            visible={visible}
            selectedEnvironmentId={selected}
            devices={{
              environments: [],
              runningThreads: [],
              attentionThreads: [],
              onEnvironmentChange: vi.fn(),
            }}
            activity={{
              attentionThreads: [],
              runningThreads: [],
              getThreadSubtitle: () => "",
              onSelectThread: vi.fn(),
            }}
            onOpenUsage={onOpenUsage}
          />,
        );
      });

    const { providers, usageLimitSources } = makeMagpieQuotaFixture();
    const first = EnvironmentId.make("mac-mini");
    harness.presentations = new Map([
      [
        first,
        {
          connection: { phase: "connected" },
          serverConfig: { providers, usageLimitSources },
        },
      ],
    ]);
    render();
    expect(summary().getAttribute("aria-expanded")).toBe("false");
    expect(summary().textContent).toContain("Codex");
    expect(summary().textContent).toContain("70%");
    expect(container.textContent).not.toContain("96%");
    expect(harness.refresh).toHaveBeenLastCalledWith("mac-mini");
    act(() => summary().click());
    expect(onOpenUsage).not.toHaveBeenCalled();
    expect(summary().getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("96%");
    act(() => container.querySelectorAll("button")[1]!.click());
    expect(onOpenUsage).toHaveBeenCalledOnce();
    expect(onOpenUsage).toHaveBeenLastCalledWith(first);
    act(() => summary().click());
    expect(container.textContent).not.toContain("96%");

    render(first, false);
    expect(harness.refresh).toHaveBeenLastCalledWith("");
    render(EnvironmentId.make(PHONE_LOCAL_ENV_ID));
    expect(summary()).toBeNull();
    expect(harness.refresh).toHaveBeenLastCalledWith("");

    const second = EnvironmentId.make("second");
    render(second);
    expect(summary()).toBeNull();
    expect(harness.refresh).toHaveBeenLastCalledWith("");
    harness.presentations = new Map(harness.presentations).set(second, {
      connection: { phase: "connected" },
      serverConfig: { providers: [] },
    });
    render(second);
    expect(summary().textContent).toContain("No limits available");
    expect(summary().hasAttribute("aria-expanded")).toBe(false);
    expect(container.textContent).not.toContain("70%");
    expect(harness.refresh).toHaveBeenLastCalledWith("second");
    act(() => summary().click());
    expect(onOpenUsage).toHaveBeenCalledTimes(2);
    expect(onOpenUsage).toHaveBeenLastCalledWith(second);

    harness.presentations = new Map(harness.presentations).set(first, {
      connection: { phase: "reconnecting" },
      serverConfig: { providers, usageLimitSources },
    });
    render(first);
    expect(summary().textContent).toContain("Reconnecting");
    expect(container.textContent).not.toContain("70%");
    expect(harness.refresh).toHaveBeenLastCalledWith("");

    harness.presentations = new Map(harness.presentations).set(first, {
      connection: { phase: "offline" },
      serverConfig: { providers, usageLimitSources },
    });
    render(first);
    expect(summary().textContent).toContain("Offline");
    expect(summary().getAttribute("aria-label")).not.toContain("70%");
    expect(container.textContent).not.toContain("70%");
    expect(harness.refresh).toHaveBeenLastCalledWith("");
    act(() => summary().click());
    expect(container.textContent).toContain("Offline");
    expect(container.textContent).toContain("70%");
    act(() => container.querySelectorAll("button")[1]!.click());
    expect(onOpenUsage).toHaveBeenCalledTimes(3);
    expect(onOpenUsage).toHaveBeenLastCalledWith(first);

    harness.presentations = new Map(harness.presentations).set(second, {
      connection: { phase: "connected" },
      serverConfig: { providers, usageLimitSources },
    });
    render(second);
    expect(summary().getAttribute("aria-expanded")).toBe("false");

    harness.presentations = new Map();
    render();
    expect(summary()).toBeNull();
  });
});
