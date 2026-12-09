import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { act, type ReactNode } from "react";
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
  Modal: (props: { visible?: boolean; children?: ReactNode }) =>
    props.visible ? <div data-testid="modal-root">{props.children}</div> : null,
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
  ScrollView: (props: { children?: ReactNode }) => <div>{props.children}</div>,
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

import { ThreadQuotaBar } from "./ThreadQuotaBar";

describe("ThreadQuotaBar", () => {
  it("always renders on thread screen even without host limits and opens detail sheet on tap", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      act(() => {
        root.render(
          <ThreadQuotaBar
            environmentId={EnvironmentId.make("env-1")}
            serverConfig={null}
            activeSelection={null}
            connected={false}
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
      const sheet = container.querySelector('[data-testid="quota-detail-sheet"]');
      expect(sheet).not.toBeNull();
      expect(sheet?.textContent).toContain("Subscription quota");
      expect(sheet?.textContent).toContain("Claude");
      expect(sheet?.textContent).toContain("Codex");
      expect(sheet?.textContent).toContain("Gemini");
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it("highlights over-pace providers in red and renders permanent bar directly in ThreadDetailScreen", () => {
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
      expect(bar.textContent).toContain("78%");
      expect(bar.textContent).toContain("42%");
      // Check over-pace red text (#B91C1C -> rgb(185, 28, 28) in jsdom)
      const spans = Array.from(bar.querySelectorAll("span"));
      const claudePctSpan = spans.find((s) => s.textContent?.includes("78%"));
      expect(claudePctSpan?.style.color).toBe("rgb(185, 28, 28)");

      // Verify ThreadDetailScreen always mounts ThreadQuotaBar directly beneath ThreadFloatingHeader
      const detailSource = NodeFS.readFileSync(
        NodePath.resolve(__dirname, "../features/threads/ThreadDetailScreen.tsx"),
        "utf8",
      );
      const headerIdx = detailSource.indexOf("<ThreadFloatingHeader");
      const quotaIdx = detailSource.indexOf("<ThreadQuotaBar");
      expect(headerIdx).toBeGreaterThan(-1);
      expect(quotaIdx).toBeGreaterThan(headerIdx);
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });
});
