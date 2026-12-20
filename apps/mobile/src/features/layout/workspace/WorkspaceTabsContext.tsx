import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { Platform } from "react-native";
import { AsyncResult, Atom } from "effect/reactivity";
import { createContext, use, useState, type Dispatch, type ReactNode } from "react";

import { useMailButlerUnreadCount } from "../../../custom/useMailButlerBadge";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../state/preferences";
import { useAtomCommand } from "../../../state/use-atom-command";
import {
  isSharedSlotTab,
  workspaceNavigationTabs,
  type NavigationTab,
} from "./navigation-tab-order";
import { optionalFeaturesAtom } from "./optional-features-atom";
import { useWorkspaceTabBadges as useExistingTabBadges } from "./useWorkspaceTabBadges";
import type { ConnectedFeatures } from "./optional-features";
import {
  initialWorkspaceTabsState,
  workspaceTabsReducer,
  type WorkspaceSearchTab,
  type WorkspaceTab,
  type WorkspaceTabsAction,
  type WorkspaceTabsState,
} from "./workspace-tabs-state";

export const WorkspaceTabsContext = createContext<{
  readonly state: WorkspaceTabsState;
  readonly dispatch: Dispatch<WorkspaceTabsAction>;
  readonly isTabActive: (tab: WorkspaceTab) => boolean;
  readonly bottomClearance: number;
  readonly settingsOpen: boolean;
  readonly getScrollOffset: (tab: WorkspaceSearchTab) => number;
  readonly recordScrollOffset: (tab: WorkspaceSearchTab, offset: number) => void;
  /** Leaves search and returns the list to where it was when search began. */
  readonly cancelSearch: (tab: WorkspaceSearchTab) => void;
} | null>(null);

export function useWorkspaceTabs() {
  return use(WorkspaceTabsContext);
}

export function useWorkspaceTabBadges(tabs: readonly (NavigationTab | "settings")[]) {
  const badges = useExistingTabBadges(tabs);
  const mail = useMailButlerUnreadCount(tabs.includes("mail"));
  return { ...badges, mail };
}

type MobilePreferencesResult = Atom.Type<typeof mobilePreferencesAtom>;

/** Moves the selection off a tab the user has hidden or that no longer exists. */
function resolveWorkspaceTabsSelection(
  state: WorkspaceTabsState,
  preferences: MobilePreferencesResult,
  features: ConnectedFeatures,
): WorkspaceTabsState {
  if (Platform.OS === "android" && !isSharedSlotTab(state.selectedTab)) return state;
  const saved = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  const { enabled } = workspaceNavigationTabs(saved, state.selectedTab, features);
  const selected = enabled.includes(state.selectedTab) ? state.selectedTab : enabled[0];
  return selected && selected !== state.selectedTab
    ? workspaceTabsReducer(state, { type: "select", tab: selected })
    : state;
}

// One model per provider. Handlers on frozen screens keep stale closures, so
// they read the current selection from the registry at call time.
function createWorkspaceTabsModel(selectedTab?: WorkspaceTab) {
  const stored = Atom.make(initialWorkspaceTabsState(selectedTab));
  const scrollOffsets: Record<WorkspaceSearchTab, number> = {
    threads: 0,
    assistants: 0,
    pullRequests: 0,
    issues: 0,
    workflows: 0,
    usage: 0,
    aiGuard: 0,
    fileTransfer: 0,
    mail: 0,
    systemMetrics: 0,
    settings: 0,
  };
  return {
    stored,
    resolved: Atom.make((get) =>
      resolveWorkspaceTabsSelection(
        get(stored),
        get(mobilePreferencesAtom),
        get(optionalFeaturesAtom),
      ),
    ),
    getScrollOffset: (tab: WorkspaceSearchTab) => scrollOffsets[tab],
    recordScrollOffset: (tab: WorkspaceSearchTab, offset: number) => {
      scrollOffsets[tab] = offset;
    },
  };
}

export function WorkspaceTabsProvider(props: {
  readonly children: ReactNode;
  readonly settingsOpen?: boolean;
  readonly initialTab?: WorkspaceTab;
}) {
  const registry = use(RegistryContext);
  const [model] = useState(() => createWorkspaceTabsModel(props.initialTab));
  const state = useAtomValue(model.resolved);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const dispatch = (action: WorkspaceTabsAction) => {
    registry.set(model.stored, workspaceTabsReducer(registry.get(model.resolved), action));
    if (action.type === "select" && isSharedSlotTab(action.tab))
      void savePreferences({ sharedSlotTab: action.tab });
  };
  const context = {
    state,
    dispatch,
    isTabActive: (tab: WorkspaceTab) => registry.get(model.resolved).selectedTab === tab,
    bottomClearance: 0,
    settingsOpen: props.settingsOpen ?? false,
    getScrollOffset: model.getScrollOffset,
    recordScrollOffset: model.recordScrollOffset,
    cancelSearch: (tab: WorkspaceSearchTab) => {
      model.recordScrollOffset(tab, registry.get(model.resolved).tabs[tab].searchEntryOffset);
      dispatch({ type: "cancel", tab });
    },
  };
  return <WorkspaceTabsContext value={context}>{props.children}</WorkspaceTabsContext>;
}
