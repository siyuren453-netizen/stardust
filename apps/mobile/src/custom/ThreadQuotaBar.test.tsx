import { RegistryContext } from "@effect/atom-react";
import { Atom, AtomRegistry } from "effect/reactivity";
import { act, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";

vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn().mockResolvedValue(undefined),
  notificationAsync: vi.fn().mockResolvedValue(undefined),
  NotificationFeedbackType: { Success: "success", Warning: "warning" },
}));
vi.mock("react-native-svg", () => ({
  default: (props: { children?: ReactNode }) => <svg>{props.children}</svg>,
  Path: () => <path />,
  Circle: () => <circle />,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 20, left: 0, right: 0 }),
}));
function flattenStyle(style: unknown): Record<string, string | number> | undefined {
  if (!style) return undefined;
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.flat(Infinity).filter(Boolean));
  }
  return style as Record<string, string | number>;
}

vi.mock("react-native", () => ({
  ActivityIndicator: () => null,
  Platform: { OS: "ios" },
  Pressable: (props: {
    testID?: string;
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress?: () => void;
    children?: ReactNode;
    style?: unknown;
  }) => {
    const resolvedStyle =
      typeof props.style === "function" ? props.style({ pressed: false }) : props.style;
    return (
      <button
        data-testid={props.testID}
        aria-label={props.accessibilityLabel}
        disabled={props.disabled}
        style={flattenStyle(resolvedStyle)}
        onClick={props.onPress}
      >
        {props.children}
      </button>
    );
  },
  ScrollView: (props: { children?: ReactNode; testID?: string }) => (
    <div data-testid={props.testID}>{props.children}</div>
  ),
  StyleSheet: { absoluteFill: {}, hairlineWidth: 1 },
  View: (props: { testID?: string; children?: ReactNode; style?: unknown }) => (
    <div data-testid={props.testID} style={flattenStyle(props.style)}>
      {props.children}
    </div>
  ),
}));
vi.mock("../components/ui/AppText", () => ({
  AppText: (props: { testID?: string; children?: ReactNode; style?: unknown }) => (
    <span
      data-testid={props.testID}
      style={
        Array.isArray(props.style)
          ? Object.assign({}, ...props.style)
          : (props.style as Record<string, string | number> | undefined)
      }
    >
      {props.children}
    </span>
  ),
}));
vi.mock("../components/ProviderIcon", () => ({
  ProviderIcon: (props: { provider?: string }) => (
    <span data-testid={`provider-icon-${props.provider ?? "unknown"}`} />
  ),
}));
vi.mock("../native/NativeScrollViewMarker", () => ({
  NativeScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: <T,>(props: {
    data: readonly T[];
    renderItem: (info: { item: T; index: number }) => ReactNode;
    keyExtractor?: (item: T, index: number) => string;
    ListHeaderComponent?: ReactNode;
    ListFooterComponent?: ReactNode;
    ListEmptyComponent?: ReactNode;
    testID?: string;
  }) => (
    <div data-testid={props.testID}>
      {props.ListHeaderComponent}
      {props.data.length === 0
        ? props.ListEmptyComponent
        : props.data.map((item, index) => (
            <div key={props.keyExtractor ? props.keyExtractor(item, index) : String(index)}>
              {props.renderItem({ item, index })}
            </div>
          ))}
      {props.ListFooterComponent}
    </div>
  ),
}));
vi.mock("../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../components/ui/Sheet", () => ({
  Sheet: (props: { children: ReactNode }) => <div role="dialog">{props.children}</div>,
}));
vi.mock("../components/ui/RefreshControl", () => ({ RefreshControl: () => null }));
vi.mock("../i18n/I18nProvider", () => ({ useFormattingLocale: () => "en-US" }));
vi.mock("../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeVariables: {} }),
}));
const refreshing = Atom.make(false);
const failures = Atom.make<readonly string[]>([]);
const updatedAt = Atom.make<number | null>(null);
vi.mock("../features/usage/usageLimitsRefresh", () => ({
  limitsRefreshingAnyAtom: () => refreshing,
  limitsLatestRefreshedAtAtom: () => updatedAt,
  limitsRefreshFailuresAtom: () => failures,
  refreshEnvironmentLimits: vi.fn().mockResolvedValue(true),
}));
const screen = vi.hoisted(() => ({ active: true }));
vi.mock("../lib/useTabScreenActive", () => ({ useTabScreenActive: () => screen.active }));
vi.mock("../lib/clock", () => ({
  useNowMinuteMs: () => Date.parse("2026-12-09T12:00:00.000Z"),
}));
vi.mock("./codexQuotaPool", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./codexQuotaPool")>();
  return {
    ...actual,
    isChineseLocale: () => false,
    useCodexQuotaPoolText: () => actual.codexQuotaPoolText,
  };
});

vi.mock("../components/ui/PaneSheet", () => ({
  PaneSheet: (props: {
    isOpen: boolean;
    onDismiss: () => void;
    onNativeDismiss: () => void;
    children?: ReactNode;
  }) => {
    useEffect(() => {
      if (!props.isOpen) props.onDismiss();
    }, [props.isOpen, props.onDismiss]);
    return props.isOpen ? (
      <div role="dialog">
        {props.children}
        <button data-testid="simulate-native-dismiss" onClick={props.onNativeDismiss} />
      </div>
    ) : null;
  },
}));
vi.mock("../components/ui/SheetHeader", () => ({
  SheetHeader: (props: { title: string }) => <h2>{props.title}</h2>,
}));

import { refreshEnvironmentLimits } from "../features/usage/usageLimitsRefresh";
import * as mobileClock from "../lib/clock";
import { makeMagpieQuotaFixture } from "../test-fixtures";
import { ThreadQuotaPill, useThreadQuotaOverview } from "./ThreadQuotaPill";
import { ThreadQuotaBar } from "./ThreadQuotaBar";

describe("ThreadQuotaBar", () => {
  it("reuses the same overview across unrelated updates and pauses ticks on hidden pages", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using clock = vi.spyOn(mobileClock, "useNowMinuteMs");
    const root = createRoot(document.createElement("div"));
    const values: ReturnType<typeof useThreadQuotaOverview>[] = [];
    function Probe({ label }: { label: string }) {
      const overview = useThreadQuotaOverview({ serverConfig: null, activeSelection: null });
      values.push(overview);
      return <span>{label}</span>;
    }
    try {
      act(() => root.render(<Probe label="active" />));
      expect(clock).toHaveBeenLastCalledWith(true);
      screen.active = false;
      act(() => root.render(<Probe label="hidden" />));
      expect(clock).toHaveBeenLastCalledWith(false);
      expect(values).toHaveLength(2);
      expect(values[1]).toBe(values[0]);
    } finally {
      act(() => root.unmount());
      screen.active = true;
      vi.unstubAllGlobals();
    }
  });
  it("opens native quota details without host limits, handles dismissal and switches models", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    const onOpenModelPicker = vi.fn();
    vi.mocked(refreshEnvironmentLimits).mockClear();
    try {
      act(() => {
        root.render(
          <ThreadQuotaBar
            environmentId={EnvironmentId.make("env-1")}
            serverConfig={null}
            activeSelection={null}
            connected={false}
            onOpenModelPicker={onOpenModelPicker}
            appearance="light"
          />,
        );
      });

      const bar = container.querySelector('[data-testid="thread-quota-bar"]');
      expect(bar).not.toBeNull();
      expect(bar?.querySelector('[data-testid="provider-icon-claudeAgent"]')).not.toBeNull();
      expect(bar?.querySelector('[data-testid="provider-icon-codex"]')).not.toBeNull();
      expect(bar?.querySelector('[data-testid="provider-icon-antigravity"]')).not.toBeNull();

      act(() => {
        (bar as HTMLButtonElement).click();
      });
      expect(refreshEnvironmentLimits).not.toHaveBeenCalled();
      const sheet = container.querySelector('[role="dialog"]');
      expect(sheet).not.toBeNull();
      expect(sheet?.textContent).toContain("Subscription quota");
      expect(sheet?.textContent).toContain("Offline");
      expect(sheet?.textContent).toContain("Claude");
      expect(sheet?.textContent).toContain("Codex");
      expect(sheet?.textContent).toContain("Gemini");
      const nativeDismiss = container.querySelector<HTMLButtonElement>(
        '[data-testid="simulate-native-dismiss"]',
      )!;
      act(() => nativeDismiss.click());
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      expect(onOpenModelPicker).not.toHaveBeenCalled();
      act(() => (bar as HTMLButtonElement).click());
      act(() =>
        container
          .querySelector<HTMLButtonElement>('[data-testid="quota-detail-switch-model"]')!
          .click(),
      );
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      expect(onOpenModelPicker).toHaveBeenCalledOnce();
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it("shows remaining quota in the bar and sheet, highlighting over-pace providers", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      const now = Date.parse("2026-12-09T12:00:00.000Z");
      const serverConfig = {
        providers: [
          {
            instanceId: "claudeAgent",
            driver: "claudeAgent",
            enabled: true,
            status: "ready",
            installed: true,
            auth: { status: "authenticated", type: "subscription" },
            usageLimits: {
              updatedAt: new Date(now).toISOString(),
              windows: [
                {
                  id: "session",
                  kind: "session",
                  label: "5h",
                  usedPercent: 78,
                  remainingPercent: 22,
                  resetsAt: new Date(now + 4 * 3_600_000).toISOString(), // 20% elapsed -> over pace
                },
              ],
            },
          },
          {
            instanceId: "codex",
            driver: "codex",
            enabled: true,
            status: "ready",
            installed: true,
            auth: { status: "authenticated", type: "subscription" },
            usageLimits: {
              updatedAt: new Date(now).toISOString(),
              windows: [
                {
                  id: "session",
                  kind: "session",
                  label: "5h",
                  usedPercent: 42,
                  remainingPercent: 58,
                  resetsAt: new Date(now + 2 * 3_600_000).toISOString(), // 60% elapsed -> normal
                },
              ],
            },
          },
        ],
        usageLimitSources: [],
      };

      act(() => {
        root.render(
          <ThreadQuotaBar
            environmentId={EnvironmentId.make("env-1")}
            serverConfig={serverConfig as never}
            activeSelection={null}
            connected
            appearance="light"
          />,
        );
      });

      const bar = container.querySelector('[data-testid="thread-quota-bar"]')!;
      expect(bar.textContent).toContain("22%");
      expect(bar.textContent).toContain("58%");
      // Check over-pace red text (#B91C1C -> rgb(185, 28, 28) in jsdom)
      const spans = Array.from(bar.querySelectorAll("span"));
      const claudePctSpan = spans.find((s) => s.textContent?.includes("22%"));
      expect(claudePctSpan?.style.color).toBe("rgb(185, 28, 28)");

      act(() => (bar as HTMLButtonElement).click());
      const sheet = container.querySelector('[data-testid="quota-detail-sheet"]');
      expect(sheet?.textContent).toContain("22%Ahead");
      expect(sheet?.textContent).toContain("58%");
      expect(sheet?.textContent).toContain("Resets in ~2h");
      expect(
        sheet?.querySelector<HTMLElement>('[data-testid="quota-remaining-fill-claudeAgent"]')?.style
          .width,
      ).toBe("22%");
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it("shows the selected model first, keeps context and waits for dismissal to switch", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    const { providers, usageLimitSources, now } = makeMagpieQuotaFixture();
    using _clock = vi.spyOn(mobileClock, "useNowMinuteMs").mockReturnValue(now);
    const config = { providers, usageLimitSources };
    const onOpenModelPicker = vi.fn(() =>
      expect(container.querySelector('[role="dialog"]')).toBeNull(),
    );
    const render = (instance: string, model: string, connected = true) => {
      act(() =>
        root.render(
          <ThreadQuotaBar
            environmentId={EnvironmentId.make("env-1")}
            serverConfig={config}
            activeSelection={{ instanceId: ProviderInstanceId.make(instance), model }}
            connected={connected}
            contextDetails={<span>Context 84%</span>}
            appearance="dark"
            onOpenModelPicker={onOpenModelPicker}
          />,
        ),
      );
    };
    const details = () =>
      container.querySelector('[data-testid="quota-detail-sheet"]')!.textContent!;
    try {
      render("codex", "codex/gpt-6.3-astra");
      act(() =>
        container.querySelector<HTMLButtonElement>('[data-testid="thread-quota-bar"]')!.click(),
      );
      expect(details()).toContain("GPT-6.3 Astra");
      expect(details()).toContain("Remaining quota");
      expect(details()).toMatch(/70%.*Resets in.*96%/);
      expect(details()).toContain("Context 84%");
      render("antigravity", "gemini-4-neon", false);
      expect(details()).toMatch(/96%.*70%/);
      expect(details()).toContain("Offline");
      expect(
        container.querySelector<HTMLButtonElement>('[aria-label="Refresh limits"]')?.disabled,
      ).toBe(true);
      render("unknown", "other");
      expect(details()).toContain("No limits yet.");
      act(() =>
        container
          .querySelector<HTMLButtonElement>('[data-testid="quota-detail-switch-model"]')!
          .click(),
      );
      expect(onOpenModelPicker).toHaveBeenCalledOnce();
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it("uses shared refresh state and distinguishes offline, unsupported and failed refreshes", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    const registry = AtomRegistry.make();
    const { providers, instanceId } = makeMagpieQuotaFixture();
    const config = { providers };
    const render = (connected: boolean) => {
      act(() =>
        root.render(
          <RegistryContext value={registry}>
            <ThreadQuotaPill
              environmentId={EnvironmentId.make("env-2")}
              serverConfig={config}
              activeSelection={{ instanceId, model: "gpt-6.2-sol" }}
              connected={connected}
              appearance="light"
            />
          </RegistryContext>,
        ),
      );
    };
    const refresh = () =>
      container.querySelector<HTMLButtonElement>('[aria-label="Refresh limits"]')!;
    vi.mocked(refreshEnvironmentLimits).mockClear();
    try {
      render(false);
      act(() => container.querySelector("button")!.click());
      expect(refreshEnvironmentLimits).not.toHaveBeenCalled();
      expect(refresh().disabled).toBe(true);
      act(() => registry.set(refreshing, true));
      render(true);
      expect(refresh().disabled).toBe(true);
      expect(container.textContent).toContain("Refreshing limits");
      act(() => {
        registry.set(refreshing, false);
        registry.set(failures, ["env-2"]);
      });
      expect(container.textContent).toContain("Could not refresh");
      expect(container.textContent).toContain("doesn’t report subscription limits");
      await act(async () => refresh().click());
      expect(refreshEnvironmentLimits).toHaveBeenCalledOnce();
    } finally {
      act(() => root.unmount());
      registry.dispose();
      vi.unstubAllGlobals();
    }
  });
});
