import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts";
import { makeMagpieQuotaFixture } from "../../test-fixtures";
import { HomeCommandDeck } from "./HomeCommandDeck";

const harness = vi.hoisted(() => ({
  press: undefined as (() => void) | undefined,
  presentations: new Map(),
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
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => harness.presentations }));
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

    const { providers, usageLimitSources } = makeMagpieQuotaFixture();
    harness.presentations = new Map([
      [
        EnvironmentId.make("mac-mini"),
        {
          connection: { phase: "connected" },
          serverConfig: { providers, usageLimitSources },
        },
      ],
    ]);
    const html = render();
    expect(html.match(/<button /g)).toHaveLength(1);
    expect(html).toContain('aria-label="Remaining quota, Codex 70%, Gemini 96%"');
    harness.press?.();
    expect(onOpenUsage).toHaveBeenCalledOnce();

    harness.presentations.set(EnvironmentId.make("mac-mini"), {
      connection: { phase: "offline" },
      serverConfig: { providers, usageLimitSources },
    });
    const offline = render();
    expect(offline).toContain('aria-label="Remaining quota, Offline, Codex 70%, Gemini 96%"');
    expect(offline).toContain(">Offline</span>");
    harness.presentations = new Map();
    expect(render()).not.toContain("<button");
  });
});
