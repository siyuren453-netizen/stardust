import { useAtomValue } from "@effect/atom-react";
import { msg } from "gt-react-native";
import { AsyncResult } from "effect/reactivity";
import { Platform } from "react-native";
import {
  NAVIGATION_TAB_LABELS,
  PRIMARY_TAB_COUNT,
  navigationCustomizationAvailable,
  resolveStoredHiddenNavigationTabs,
  enabledNavigationTabs,
  sharedSlotAbsentee,
  usesJsOnlyNativeDockTab,
  type NavigationTab,
} from "./navigation-tab-order";
import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import { mobilePreferencesAtom } from "../../../state/preferences";
import { PullRequestGlyph } from "../../pull-requests/pullRequestGlyphs";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";
import { useEnvironments } from "../../../state/environments";
import { resolveWorkspaceTabOrder } from "./workspace-tabs-state";

export const WORKSPACE_TAB_LABELS = {
  ...NAVIGATION_TAB_LABELS,
  ...(Platform.OS === "ios"
    ? {
        threads: msg("Chats", { $context: "navigation tab, list of chat threads" }),
        pullRequests: msg("PRs", { $context: "navigation tab, pull requests" }),
      }
    : {}),
};

export const NAVIGATION_TAB_ICONS = {
  threads: "text.bubble",
  assistants: "star",
  pullRequests: PullRequestGlyph.pullRequest,
  issues: "git.issue",
  workflows: "point.3.connected.trianglepath.dotted",
  usage: "chart.bar.xaxis",
  aiGuard: "checkmark.shield",
  fileTransfer: "arrow.left.arrow.right",
  systemMetrics: "desktopcomputer",
} as const satisfies Readonly<Record<NavigationTab, AppSymbolName>>;

export function useNavigationTabOrder() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const saved = AsyncResult.isSuccess(preferences)
    ? preferences.value.workspaceTabOrder
    : undefined;
  return resolveWorkspaceTabOrder(saved);
}

export function useHiddenNavigationTabs() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const selected = useWorkspaceTabs()?.state.selectedTab ?? "threads";
  const saved = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  return [
    ...(navigationCustomizationAvailable()
      ? resolveStoredHiddenNavigationTabs(saved?.hiddenWorkspaceTabs)
      : []),
    sharedSlotAbsentee(selected, saved?.sharedSlotTab),
  ];
}

export function useEnabledNavigationTabs() {
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  const { environments } = useEnvironments();
  const connected = environments.filter(
    (environment) => environment.connection.phase === "connected",
  );
  const optional = {
    pullRequestsEnabled: connected.some(
      (environment) => environment.serverConfig?.settings.pullRequestsEnabled === true,
    ),
    issuesEnabled: connected.some(
      (environment) => environment.serverConfig?.settings.issuesEnabled === true,
    ),
  };
  return enabledNavigationTabs(order, hidden, optional);
}

export function usePrimaryWorkspaceTabs() {
  const workspace = useWorkspaceTabs();
  const { layout } = useAdaptiveWorkspaceLayout();
  const enabled = useEnabledNavigationTabs();
  return workspace && (Platform.OS !== "android" || !layout.usesSplitView)
    ? enabled.slice(0, PRIMARY_TAB_COUNT)
    : [];
}

export function useHasJsOnlyPrimaryNavigationTab() {
  const enabled = useEnabledNavigationTabs();
  return usesJsOnlyNativeDockTab(enabled.slice(0, PRIMARY_TAB_COUNT));
}
