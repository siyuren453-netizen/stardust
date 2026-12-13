import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, PHONE_LOCAL_ENV_ID } from "@t3tools/contracts";
import { makeMagpieQuotaFixture } from "../../test-fixtures";
import { HomeCommandDeck } from "./HomeCommandDeck";

const harness = vi.hoisted(() => ({
  press: undefined as (() => void) | undefined,
  presentations: new Map(),
  refresh: vi.fn(),
}));

vi.mock("react-native", () => ({
  StyleSheet: { hairlineWidth: 0.5 },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  Pressable: ({
    children,
    accessibilityLabel,
    onPress,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
    onPress?: () => void;
  }) => {
    harness.press = onPress;
    return <button aria-label={accessibilityLabel}>{children}</button>;
  },
}));
vi.mock("react-native-svg", () => ({
  default: () => null,
  Circle: () => null,
  Defs: () => null,
  LinearGradient: () => null,
  Rect: () => null,
  Stop: () => null,
}));
vi.mock("expo-haptics", () => ({ selectionAsync: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./HomeGlimmerStatusBar", () => ({ HomeGlimmerStatusBar: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Menu", () => ({ Menu: () => null }));
vi.mock("../../components/ProviderIcon", () => ({ ProviderIcon: () => null }));
vi.mock("../../lib/modelOptions", () => ({ buildModelOptions: () => [] }));
vi.mock("../../lib/appState", () => ({ useAppActive: () => true }));
vi.mock("../../lib/clock", () => ({ useNowMinuteMs: () => makeMagpieQuotaFixture().now }));
vi.mock("../../state/use-composer-drafts", () => ({
  useStickyComposerModelSelection: () => null,
  setStickyComposerModelSelection: vi.fn(),
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => harness.presentations,
  useAtomMount: vi.fn(),
}));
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
describe("HomeCommandDeck quota", () => {
  it("opens limits for the displayed computer even without readings and refreshes only while online", () => {
    const onOpenUsage = vi.fn();
    const render = (selected: EnvironmentId | null = null, visible = true) =>
      renderToStaticMarkup(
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
    const html = render();
    expect(html.match(/<button /g)).toHaveLength(1);
    expect(html).toContain('aria-label="Remaining quota, Codex 70%, Gemini 96%"');
    expect(html).toContain(">Remaining quota<");
    expect(harness.refresh).toHaveBeenLastCalledWith("mac-mini");
    harness.press?.();
    expect(onOpenUsage).toHaveBeenCalledOnce();
    expect(onOpenUsage).toHaveBeenLastCalledWith(first);

    render(first, false);
    expect(harness.refresh).toHaveBeenLastCalledWith("");
    expect(render(EnvironmentId.make(PHONE_LOCAL_ENV_ID))).not.toContain("<button");
    expect(harness.refresh).toHaveBeenLastCalledWith("");

    const second = EnvironmentId.make("second");
    expect(render(second)).not.toContain("<button");
    expect(harness.refresh).toHaveBeenLastCalledWith("");
    harness.presentations.set(second, {
      connection: { phase: "connected" },
      serverConfig: { providers: [] },
    });
    const empty = render(second);
    expect(empty).toContain("No limits available");
    expect(empty).not.toContain("70%");
    expect(harness.refresh).toHaveBeenLastCalledWith("second");
    harness.press?.();
    expect(onOpenUsage).toHaveBeenCalledTimes(2);
    expect(onOpenUsage).toHaveBeenLastCalledWith(second);

    harness.presentations.set(first, {
      connection: { phase: "offline" },
      serverConfig: { providers, usageLimitSources },
    });
    const offline = render(first);
    expect(offline).toContain('aria-label="Remaining quota, Offline, Codex 70%, Gemini 96%"');
    expect(offline).toContain(">Offline</span>");
    expect(harness.refresh).toHaveBeenLastCalledWith("");
    harness.press?.();
    expect(onOpenUsage).toHaveBeenCalledTimes(3);
    expect(onOpenUsage).toHaveBeenLastCalledWith(first);

    harness.presentations = new Map();
    expect(render()).not.toContain("<button");
  });
});
