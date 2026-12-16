import { useGT } from "gt-react-native";
import { NAVIGATION_TAB_ORDER, isSharedSlotTab } from "./navigation-tab-order";
import { useEnabledNavigationTabs } from "./navigation-tabs";
import { AndroidWorkspaceNavigation } from "./AndroidWorkspaceNavigation.android";
import { WorkspaceExtraTab } from "./WorkspaceExtraTab";
import type { ReactNode } from "react";
import { View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { HomeRouteScreen } from "../../home/HomeRouteScreen";
import { PullRequestsScreen } from "../../pull-requests/PullRequestsScreen";
import { IssuesScreen } from "../../issues/IssuesScreen";
import { useAdaptiveWorkspaceLayout } from "../AdaptiveWorkspaceLayout";
import { WorkspaceSettledContentWidthContext } from "../workspace-content-width";
import { WorkspaceTabsContext, useWorkspaceTabs } from "./WorkspaceTabsContext";
import { WorkspaceTabPanes } from "./WorkspaceTabPanes";
import { WorkspaceAppBarScope } from "../../../components/ui/WorkspaceAppBar.android";
import { usePaneRole } from "../../../components/ui/Pane";
import { AndroidWorkspaceSidebar } from "./AndroidWorkspaceSidebar.android";
import { V3PageTopBar } from "./WorkspaceDrawerContext";
import { isSinglePageWorkspaceTab, type WorkspaceTab } from "./workspace-tabs-state";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { useHardwareBack } from "../../../lib/backHandler";

const TABS: readonly WorkspaceTab[] = NAVIGATION_TAB_ORDER;

export function WorkspaceRootScreen() {
  return usePaneRole() === "sidebar" ? <AndroidWorkspaceSidebar /> : <WorkspaceRoot />;
}

function WorkspaceRoot() {
  const gt = useGT();
  const { layout, workspacePageWidth, startNewTask } = useAdaptiveWorkspaceLayout();
  const workspace = useWorkspaceTabs()!;
  const insets = useSafeAreaInsets();
  const context = {
    ...workspace,
    bottomClearance: layout.usesSplitView ? workspace.bottomClearance : Math.max(insets.bottom, 16),
  };
  const tab = workspace.state.selectedTab;
  const enabledTabs = useEnabledNavigationTabs();
  const selectTab = useSelectWorkspaceTab();
  // Tabs are panes of Home, not routes, so Back has nothing to pop and would leave the app.
  // An open search keeps Back for itself.
  useHardwareBack(tab !== "threads" && workspace.state.tabs[tab].searchMode === "resting", () => {
    selectTab("threads");
    return true;
  });

  return (
    <WorkspaceTabsContext value={context}>
      <View className="flex-1 bg-screen">
        <NativeStackScreenOptions options={{ headerShown: false }} />
        <SafeAreaInsetsContext value={insets}>
          <WorkspaceAppBarScope enabled={!layout.usesSplitView}>
            <WorkspaceTabPanes
              tabs={TABS.filter(
                (candidate) => !isSharedSlotTab(candidate) || enabledTabs.includes(candidate),
              )}
              selected={tab}
              renderTab={(activeTab) =>
                activeTab === "threads" ? (
                  <HomeRouteScreen />
                ) : isSinglePageWorkspaceTab(activeTab) ? (
                  <WorkspacePageFrame width={workspacePageWidth ?? null}>
                    <WorkspaceExtraTab tab={activeTab} />
                  </WorkspacePageFrame>
                ) : activeTab === "issues" ? (
                  <IssuesScreen
                    renderFrame={(_filters, list) => (
                      <View className="flex-1 bg-screen">
                        <V3PageTopBar
                          title={gt("Issues", { $context: "screen title, list of issues" })}
                        />
                        <ScreenContent>{list}</ScreenContent>
                      </View>
                    )}
                  />
                ) : (
                  <PullRequestsScreen
                    renderFrame={(_filters, list) => (
                      <View className="flex-1 bg-screen">
                        <V3PageTopBar title={gt("Pull requests")} />
                        <ScreenContent>{list}</ScreenContent>
                      </View>
                    )}
                  />
                )
              }
            />
          </WorkspaceAppBarScope>
        </SafeAreaInsetsContext>
        {!layout.usesSplitView && <AndroidWorkspaceNavigation onNewThread={startNewTask} />}
      </View>
    </WorkspaceTabsContext>
  );
}

// Hidden, the page sits in the narrower pane beside the list; laying it out at the width it opens
// at keeps measured bars and breakpoints from catching up a frame after it appears.
function WorkspacePageFrame(props: {
  readonly width: number | null;
  readonly children: ReactNode;
}) {
  if (props.width === null) return props.children;
  return (
    <WorkspaceSettledContentWidthContext value={props.width}>
      <View style={{ flex: 1, width: props.width }}>{props.children}</View>
    </WorkspaceSettledContentWidthContext>
  );
}
