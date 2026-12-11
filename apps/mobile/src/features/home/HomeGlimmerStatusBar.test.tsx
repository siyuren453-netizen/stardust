import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { act, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
import { makeThreadShellFixture } from "../../test-fixtures";
import { HomeGlimmerHeroSection } from "./HomeGlimmerHeroSection";
import { HomeGlimmerStatusBar, type HomeGlimmerStatusBarProps } from "./HomeGlimmerStatusBar";

const harness = vi.hoisted(() => ({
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
    accessibilityState?: { selected: boolean };
    onPress?: () => void;
    onLongPress?: () => void;
    disabled?: boolean;
  }) => (
    <button
      aria-label={accessibilityLabel}
      disabled={disabled}
      aria-pressed={accessibilityState?.selected}
      onClick={onPress}
      onContextMenu={onLongPress}
    >
      {children}
    </button>
  ),
}));
vi.mock("react-native-svg", () => ({
  default: () => null,
  Defs: () => null,
  LinearGradient: () => null,
  Rect: () => null,
  Stop: () => null,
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
  const container = document.createElement("div");
  const root = createRoot(container);
  return {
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
            appearance="light"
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
      act(() => button("Review approval").click());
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
