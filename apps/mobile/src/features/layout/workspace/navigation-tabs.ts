import { msg } from "gt-react-native";
import { useState } from "react";
import { Platform } from "react-native";
import {
  NAVIGATION_TAB_LABELS,
  NAVIGATION_TAB_ORDER,
  type NavigationTab,
} from "./navigation-tab-order";
import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import { PullRequestGlyph } from "../../pull-requests/pullRequestGlyphs";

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
  board: "square.grid.2x2",
  pullRequests: PullRequestGlyph.pullRequest,
  issues: "git.issue",
  workflows: "point.3.connected.trianglepath.dotted",
  usage: "chart.bar.xaxis",
  fileTransfer: "arrow.left.arrow.right",
  systemMetrics: "desktopcomputer",
} as const satisfies Readonly<Record<NavigationTab, AppSymbolName>>;

const EMPTY_HIDDEN_TABS: readonly NavigationTab[] = [];

export function useNavigationTabOrder(): readonly NavigationTab[] {
  const [order] = useState<readonly NavigationTab[]>(NAVIGATION_TAB_ORDER);
  return order;
}

export function useHiddenNavigationTabs(): readonly NavigationTab[] {
  const [hidden] = useState<readonly NavigationTab[]>(EMPTY_HIDDEN_TABS);
  return hidden;
}

export function useEnabledNavigationTabs(): readonly NavigationTab[] {
  const [enabled] = useState<readonly NavigationTab[]>(NAVIGATION_TAB_ORDER);
  return enabled;
}

export function useHasJsOnlyPrimaryNavigationTab(): boolean {
  const [hasJsOnly] = useState(false);
  return hasJsOnly;
}
