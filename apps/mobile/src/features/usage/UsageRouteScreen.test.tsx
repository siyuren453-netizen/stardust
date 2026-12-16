import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EnvironmentId, DEFAULT_SERVER_SETTINGS, USAGE_CONTRACT_VERSION } from "@t3tools/contracts";
import { mergeUsage } from "@t3tools/shared/usageMerge";
import { expect, it, vi } from "vite-plus/test";
import { makeMagpieQuotaFixture } from "../../test-fixtures";
import { UsageRouteScreen } from "./UsageRouteScreen";

const state = vi.hoisted(() => ({
  params: undefined as { tab: string; environmentId: string } | undefined,
  hosts: new Map(),
  load: vi.fn(),
  limits: vi.fn(),
  refresh: vi.fn(),
  width: 390,
  press: undefined as (() => void) | undefined,
}));
function Box({ children, testID }: { children?: ReactNode; testID?: string }) {
  return <div data-testid={testID}>{children}</div>;
}
vi.mock("react-native", () => ({
  View: Box,
  Pressable: Box,
  StyleSheet: { hairlineWidth: 0.5, create: (v: unknown) => v },
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: Box },
  FadeIn: { duration: () => ({ reduceMotion: () => null }) },
  ReduceMotion: { System: 0 },
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("react-native-svg", () => ({ default: () => null, Path: () => null, Circle: () => null }));
vi.mock("expo-haptics", () => ({}));
vi.mock("@react-navigation/native", () => ({
  useRoute: () => ({ params: state.params }),
  useNavigation: () => ({}),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => state.hosts }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Box }));
vi.mock("../../components/ui/AppText", () => ({ AppText: Box }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/RefreshControl", () => ({ RefreshControl: () => null }));
vi.mock("../../components/ui/Menu", () => ({ Menu: Box }));
vi.mock("../../components/ui/SegmentedControl", () => ({
  SegmentedControl: () => <div data-testid="window-selector" />,
}));
vi.mock("../layout/workspace/useWorkspaceScrollInsets", () => ({
  useWorkspaceScrollInsets: () => ({}),
}));
vi.mock("../../components/ProviderIcon", () => ({
  ProviderIcon: () => null,
  resolveAgentProductName: ({ provider }: { provider: string }) => provider,
}));
vi.mock("../../lib/appState", () => ({ useReduceMotionEnabled: () => true }));
vi.mock("../../lib/useTabScreenActive", () => ({ useTabScreenActive: () => true }));
vi.mock("../../lib/modelOptions", () => ({ formatMobileModelDisplayName: String }));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenExternalUrl: vi.fn() }));
vi.mock("../../i18n/I18nProvider", () => ({ useFormattingLocale: () => "en" }));
vi.mock("../../native/v5-workspace-context", async () => ({
  NativeWorkspaceTabActivityContext: (await import("react")).createContext(null),
}));
vi.mock("../../state/workspace", () => ({
  useWorkspaceEnvironments: () => [
    {
      environmentId: "mac",
      label: "Mac Mini",
      serverConfig: { environment: { platform: { os: "darwin" } } },
    },
  ],
}));
vi.mock("../../state/presentation", () => ({ environmentPresentations: {} }));
vi.mock("../../state/usage", () => ({ useUsage: state.load }));
vi.mock("../layout/workspace-content-width", () => ({
  useWorkspaceSettledContentWidth: () => state.width,
}));
vi.mock("../layout/workspace/WorkspaceTabsContext", () => ({ useWorkspaceTabs: () => null }));
vi.mock("../layout/workspace/WorkspacePageBar", () => ({
  WorkspacePageBar: ({ actions }: { actions: { onPress: () => void }[] }) => {
    state.press = actions[0]!.onPress;
    return null;
  },
}));
vi.mock("../settings/components/SettingsScreen", () => ({ SettingsScreen: Box }));
vi.mock("../settings/components/SettingsSection", () => ({ SettingsSection: Box }));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light" }),
}));
vi.mock("./ChatGptUsageSummary", () => ({ ChatGptUsageSummary: () => null }));
vi.mock("./UsageDailyChart", () => ({ UsageDailyChart: () => null }));
vi.mock("./UsageCustomApiBalancesSection", () => ({ UsageCustomApiBalancesSection: () => null }));
vi.mock("./MagpieQuotaDetailScreen", () => ({ MagpieQuotaDetailScreen: () => null }));
vi.mock("./UsageLimitsSection", () => ({
  useRefreshLimits: state.limits,
  ResetCredits: () => null,
}));

it.each(["workspace", "linked"])(
  "opens %s limits and refreshes only the displayed computer without loading bills",
  (mode) => {
    state.width = 390;
    const mac = EnvironmentId.make("mac");
    const pc = EnvironmentId.make("pc");
    const selected = mode === "workspace" ? mac : pc;
    const fixture = makeMagpieQuotaFixture();
    state.params = mode === "linked" ? { tab: "limits", environmentId: pc } : undefined;
    for (const id of [mac, pc])
      state.hosts.set(id, {
        entry: { target: { label: id } },
        connection: { phase: "connected" },
        serverConfig: {
          settings: DEFAULT_SERVER_SETTINGS,
          providers: id === selected ? [fixture.providers[1]] : [],
          usageLimitSources: id === selected ? [] : fixture.usageLimitSources,
        },
      });
    state.load.mockReturnValue({
      merged: { daily: [], hourly: [] },
      environments: [{ environmentId: mac }, { environmentId: pc }],
      selectedEnvironments: [
        { environmentId: selected, label: selected, summary: null, isPending: true, error: null },
      ],
    });
    state.limits.mockReturnValue({
      now: fixture.now,
      failedLabels: [],
      hasConnectedEnvironments: true,
      refresh: state.refresh,
    });
    state.refresh.mockClear();
    const html = renderToStaticMarkup(<UsageRouteScreen workspace />);
    expect(html).toContain("usage-dual-ring-summary");
    expect(html).toContain("96%");
    expect(html).not.toContain("Business");
    expect(state.load).toHaveBeenLastCalledWith(expect.anything(), new Set([selected]), false);
    expect(state.limits).toHaveBeenLastCalledWith(new Set([selected]), true);
    state.press!();
    expect(state.refresh).toHaveBeenCalledOnce();
  },
);

it.each(["tokens", "cost"])(
  "keeps the time selector and shows a failed %s read instead of zero totals on wide screens",
  (tab) => {
    const environment = {
      environmentId: EnvironmentId.make("mac"),
      label: "Mac mini",
      isConnected: true,
      canReadDiagnostics: true,
      error: "Unable to read usage",
      summary: null,
      isPending: false,
    };
    state.width = 768;
    state.params = { tab, environmentId: environment.environmentId };
    state.limits.mockReturnValue({ failedLabels: [] });
    state.load.mockReturnValue({
      environments: [environment],
      selectedEnvironments: [environment],
      merged: mergeUsage([], USAGE_CONTRACT_VERSION),
      isPending: false,
    });

    const html = renderToStaticMarkup(<UsageRouteScreen workspace />);
    expect(html).toContain("window-selector");
    expect(html).toContain(environment.error);
    expect(html).toContain("Retry");
    expect(html).not.toContain("No activity in this window.");
  },
);

it.each(["tokens", "cost"])("distinguishes empty, unpriced and free usage on %s", (tab) => {
  const environment = {
    environmentId: EnvironmentId.make("mac"),
    label: "Mac",
    isConnected: true,
    canReadDiagnostics: true,
    error: null,
    summary: { contractVersion: USAGE_CONTRACT_VERSION, sources: [] },
    isPending: false,
  };
  state.width = 320;
  state.params = { tab, environmentId: environment.environmentId };
  state.limits.mockReturnValue({ failedLabels: [] });
  const empty = mergeUsage([], USAGE_CONTRACT_VERSION);
  const render = (records: number, unpricedRecords: number) => {
    state.load.mockReturnValue({
      environments: [environment],
      selectedEnvironments: [environment],
      merged: {
        ...empty,
        records,
        totalTokens: records * 500,
        costQuality: { ...empty.costQuality, unpricedShare: unpricedRecords },
        providers: records
          ? [
              {
                provider: "codex",
                records,
                totalTokens: 500,
                tokenShare: 1,
                costUsd: 0,
                costShare: 0,
              },
            ]
          : [],
        models: records
          ? [
              {
                provider: "codex",
                model: "model-a",
                records,
                unpricedRecords,
                totalTokens: 500,
                tokenShare: 1,
                costUsd: 0,
                costShare: 0,
              },
            ]
          : [],
      },
    });
    return renderToStaticMarkup(<UsageRouteScreen workspace />);
  };
  const blank = render(0, 0);
  expect(blank).toContain("No activity in this window.");
  expect(blank).not.toContain("$0.00");
  const unpriced = render(1, 1);
  expect(unpriced).toContain("model-a");
  expect(unpriced).toContain("500");
  expect(unpriced).not.toContain("$0.00");
  expect(render(1, 0)).toContain("$0.00");
});
