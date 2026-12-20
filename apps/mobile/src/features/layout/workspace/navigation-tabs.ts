import { useAtomValue } from "@effect/atom-react";
import { msg } from "gt-react-native";
import { AsyncResult } from "effect/reactivity";
import { Platform } from "react-native";
import {
  NAVIGATION_TAB_LABELS,
  PRIMARY_TAB_COUNT,
  workspaceNavigationTabs,
  usesJsOnlyNativeDockTab,
  type NavigationTab,
} from "./navigation-tab-order";
import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import { mobilePreferencesAtom } from "../../../state/preferences";
import { PullRequestGlyph } from "../../pull-requests/pullRequestGlyphs";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";
import { optionalFeaturesAtom } from "./optional-features-atom";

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
  mail: "envelope.badge",
  systemMetrics: "desktopcomputer",
} as const satisfies Readonly<Record<NavigationTab, AppSymbolName>>;

export function useWorkspaceNavigationTabs() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const selected = useWorkspaceTabs()?.state.selectedTab ?? "threads";
  const saved = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  const features = useAtomValue(optionalFeaturesAtom);
  return { ...workspaceNavigationTabs(saved, selected, features), features };
}

export function useEnabledNavigationTabs() {
  return useWorkspaceNavigationTabs().enabled;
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
