import { act, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts";

vi.mock("expo-haptics", () => ({ selectionAsync: vi.fn().mockResolvedValue(undefined) }));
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
  Platform: { OS: "ios" },
  Pressable: (props: {
    testID?: string;
    accessibilityLabel?: string;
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
vi.mock("@effect/atom-react", async () => {
  const React = await import("react");
  return {
    RegistryContext: React.createContext(null),
    useAtomValue: () => false,
  };
});
vi.mock("../features/usage/usageLimitsRefresh", () => ({
  limitsRefreshingAnyAtom: () => ({}),
  refreshEnvironmentLimits: vi.fn(),
}));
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

import { ThreadQuotaBar } from "./ThreadQuotaBar";

describe("ThreadQuotaBar", () => {
  it("opens native quota details without host limits, handles dismissal and switches models", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    const onOpenModelPicker = vi.fn();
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
      const sheet = container.querySelector('[role="dialog"]');
      expect(sheet).not.toBeNull();
      expect(sheet?.textContent).toContain("Subscription quota");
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
});
