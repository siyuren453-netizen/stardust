import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";
import type { ThreadQuotaProviderCard } from "../../custom/threadQuota";
import { HomeCommandDeck } from "./HomeCommandDeck";

const harness = vi.hoisted(() => ({
  press: undefined as (() => void) | undefined,
  cards: [] as ReadonlyArray<Partial<ThreadQuotaProviderCard>>,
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
vi.mock("../../lib/clock", () => ({ useNowMinuteMs: () => 0 }));
vi.mock("../../state/use-composer-drafts", () => ({
  useStickyComposerModelSelection: () => null,
  setStickyComposerModelSelection: vi.fn(),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => new Map() }));
vi.mock("../../state/presentation", () => ({ environmentPresentations: {} }));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeId: "t3-code" }),
}));
vi.mock("../../custom/codexQuotaPool", () => ({
  isChineseLocale: () => false,
  useCodexQuotaPoolText: () => (text: string) => text,
}));
vi.mock("../../custom/customApiBalanceStore", () => ({
  useMobileCustomApiBalances: () => ({ summary: { sites: [] } }),
}));
vi.mock("../../custom/threadQuota", () => ({
  buildThreadQuotaOverview: () => ({ cards: harness.cards }),
}));

describe("HomeCommandDeck quota", () => {
  it("opens Usage from the shared three-column bar and hides it when quota is unavailable", () => {
    const onOpenUsage = vi.fn();
    const render = () =>
      renderToStaticMarkup(
        <HomeCommandDeck
          appearance="dark"
          isRainyWindow={false}
          visible
          selectedEnvironmentId={null}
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

    harness.cards = [
      { id: "claude-null", driver: "claudeAgent", headlinePercent: null, primaryWindows: [] },
      { id: "claude", driver: "claudeAgent", headlinePercent: 93, primaryWindows: [] },
      { id: "codex", driver: "codex", headlinePercent: 80, primaryWindows: [] },
      { id: "gemini", driver: "antigravity", headlinePercent: 81, primaryWindows: [] },
      { id: "grok", driver: "grok", headlinePercent: 20, primaryWindows: [] },
    ];
    const html = render();
    expect(html.match(/<button /g)).toHaveLength(1);
    expect(html).toContain('aria-label="Remaining quota, Claude 93%, Codex 80%, Gemini 81%"');
    expect(html).not.toContain("grok");
    harness.press?.();
    expect(onOpenUsage).toHaveBeenCalledOnce();
    harness.cards = [];
    expect(render()).not.toContain("<button");
  });
});
