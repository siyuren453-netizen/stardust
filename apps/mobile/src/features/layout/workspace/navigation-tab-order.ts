import { msg } from "gt-react-native";

export const PRIMARY_TAB_COUNT = 4;
export const NAVIGATION_TAB_ORDER = [
  "threads",
  "assistants",
  "usage",
  "aiGuard",
  "fileTransfer",
  "pullRequests",
  "issues",
  "systemMetrics",
] as const;
/** Built, but left out of the tab bar while workflows are a soft launch on web. */
type UnlistedTab = "workflows";
export type NavigationTab = (typeof NAVIGATION_TAB_ORDER)[number] | UnlistedTab;

/** Optional utility sections kept hidden by default so the tab bar stays clean until enabled. */
export const DEFAULT_HIDDEN_NAVIGATION_TABS = [
  "systemMetrics",
] as const satisfies readonly NavigationTab[];

const JS_ONLY_NATIVE_DOCK_TABS = new Set<NavigationTab>([
  "aiGuard",
  "fileTransfer",
  "systemMetrics",
]);

/**
 * True when any tab in the visible primary bar is absent from the prebuilt iOS `SidebarTabBar`
 * dictionary and therefore needs the JS-driven native `Tabs.Host` / toolbar icons instead.
 */
export function usesJsOnlyNativeDockTab(tabs: readonly NavigationTab[]): boolean {
  return tabs.some((tab) => JS_ONLY_NATIVE_DOCK_TABS.has(tab));
}

const SHARED_SLOT_TABS = ["pullRequests", "issues"] as const;
export type SharedSlotTab = (typeof SHARED_SLOT_TABS)[number];

export function isSharedSlotTab(value: unknown): value is SharedSlotTab {
  return SHARED_SLOT_TABS.some((tab) => tab === value);
}

/**
 * Pull requests and issues share one slot in the tab bar. The open one holds it, or else the one
 * opened last; this returns the other, which the bar leaves out.
 */
export function sharedSlotAbsentee(selected: NavigationTab, last: unknown): SharedSlotTab {
  const holder = isSharedSlotTab(selected) ? selected : last === "issues" ? last : "pullRequests";
  return holder === "issues" ? "pullRequests" : "issues";
}

export function navigationCustomizationAvailable(
  registeredSections: number = NAVIGATION_TAB_ORDER.length - 1,
) {
  return registeredSections > PRIMARY_TAB_COUNT;
}

export const NAVIGATION_TAB_LABELS: Readonly<Record<NavigationTab, string>> = {
  threads: msg("Threads", { $context: "navigation tab, list of chat threads" }),
  assistants: msg("Assistants", { $context: "navigation tab, AI assistants" }),
  pullRequests: msg("Pulls", { $context: "navigation tab, pull requests" }),
  issues: msg("Issues", { $context: "navigation tab, issues from an issue tracker" }),
  workflows: msg("Workflows", { $context: "navigation tab, durable workflow runs" }),
  usage: msg("Quota", { $context: "navigation tab, provider usage limits" }),
  aiGuard: msg("Guard", { $context: "AI account guard navigation tab" }),
  fileTransfer: msg("Transfer", {
    $context: "navigation tab, phone and computer file transfer",
  }),
  systemMetrics: msg("System Metrics"),
};

function isNavigationTab(value: unknown): value is NavigationTab {
  return NAVIGATION_TAB_ORDER.some((tab) => tab === value);
}

/** Complete older preferences without losing their order or retaining removed sections. */
export function resolveNavigationTabOrder(saved?: readonly unknown[]): readonly NavigationTab[] {
  if (!saved?.length) return NAVIGATION_TAB_ORDER;
  const order = [...new Set(saved.filter(isNavigationTab))];
  return [...new Set([...order, ...NAVIGATION_TAB_ORDER])];
}

export function moveNavigationTab(
  saved: readonly unknown[] | undefined,
  tab: NavigationTab,
  position: number,
): readonly NavigationTab[] {
  const order = [...resolveNavigationTabOrder(saved)];
  const from = order.indexOf(tab);
  const to = Math.max(0, Math.min(order.length - 1, position));
  order.splice(from, 1);
  order.splice(to, 0, tab);
  return order;
}

export function resolveHiddenNavigationTabs(saved?: readonly unknown[]): readonly NavigationTab[] {
  return [...new Set(saved?.filter(isNavigationTab) ?? [])];
}

export function resolveStoredHiddenNavigationTabs(
  saved?: readonly unknown[],
): readonly NavigationTab[] {
  return saved === undefined
    ? [...DEFAULT_HIDDEN_NAVIGATION_TABS]
    : resolveHiddenNavigationTabs(saved).filter((tab) => tab !== "aiGuard");
}

export function toggleNavigationTabVisibility(
  saved: readonly unknown[] | undefined,
  tab: NavigationTab,
) {
  const hidden = resolveStoredHiddenNavigationTabs(saved);
  return hidden.includes(tab) ? hidden.filter((candidate) => candidate !== tab) : [...hidden, tab];
}

export function enabledNavigationTabs(
  saved?: readonly unknown[],
  hidden?: readonly unknown[],
  optional?: { readonly pullRequestsEnabled?: boolean; readonly issuesEnabled?: boolean },
) {
  const excluded = resolveHiddenNavigationTabs(hidden);
  return resolveNavigationTabOrder(saved).filter((tab) => {
    if (excluded.includes(tab)) return false;
    if (optional && tab === "pullRequests" && optional.pullRequestsEnabled !== true) return false;
    if (optional && tab === "issues" && optional.issuesEnabled !== true) return false;
    return true;
  });
}

export function visibleNavigationTabs(
  saved?: readonly unknown[],
  hidden?: readonly unknown[],
  capacity = PRIMARY_TAB_COUNT,
) {
  return enabledNavigationTabs(saved, hidden).slice(0, capacity);
}

export function overflowNavigationTabs(saved?: readonly unknown[], hidden?: readonly unknown[]) {
  return enabledNavigationTabs(saved, hidden).slice(PRIMARY_TAB_COUNT);
}

export function selectedNavigationTab(
  saved: readonly unknown[] | undefined,
  selected: NavigationTab,
  settingsOpen: boolean,
  hidden?: readonly unknown[],
  capacity = PRIMARY_TAB_COUNT,
): NavigationTab | "settings" {
  return settingsOpen || !visibleNavigationTabs(saved, hidden, capacity).includes(selected)
    ? "settings"
    : selected;
}

export function resolveSelectedNavigationTab(
  saved: readonly unknown[] | undefined,
  hidden: readonly unknown[] | undefined,
  selected: NavigationTab,
) {
  const enabled = enabledNavigationTabs(saved, hidden);
  return enabled.includes(selected) ? selected : enabled[0];
}
