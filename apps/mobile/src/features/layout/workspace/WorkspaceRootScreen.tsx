import { WorkspaceExtraTab } from "./WorkspaceExtraTab";
import { WorkspaceSettingsList } from "../../settings/SettingsRouteScreen";
import { useGT } from "gt-react-native";
import { use } from "react";
import { View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";

import { NativeStackScreenOptions } from "../../../native/StackHeader";
import {
  NativePrimaryColumnContext,
  NativeWorkspaceTabActivityContext,
} from "../../../native/v5-workspace-context";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../native/native-glass";
import { useDeviceType, useNativeLayoutMetrics } from "../../../native/native-layout-metrics";
import { HomeRouteScreen } from "../../home/HomeRouteScreen";
import { useAdaptiveWorkspaceLayout } from "../AdaptiveWorkspaceLayout";
import { PullRequestsScreen } from "../../pull-requests/PullRequestsScreen";
import { IssuesScreen } from "../../issues/IssuesScreen";
import {
  WorkspaceTabsContext,
  WorkspaceTabsProvider,
  useWorkspaceTabs,
} from "./WorkspaceTabsContext";
import { V3PageTopBar } from "./WorkspaceDrawerContext";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { WorkspaceThreadSidebar } from "./WorkspaceThreadSidebar";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";

function WorkspaceRootContent() {
  const gt = useGT();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const { layout } = useAdaptiveWorkspaceLayout();
  const selectTab = useSelectWorkspaceTab();
  const primaryColumn = use(NativePrimaryColumnContext);
  const nativeMetrics = useNativeLayoutMetrics();
  const deviceType = useDeviceType();
  const sidebarNavigation =
    primaryColumn !== null &&
    (layout.usesSplitView ||
      deviceType === "pad" ||
      (nativeMetrics !== null && nativeMetrics.verticalBarEdge !== "none"));
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardState((keyboard) => keyboard.height);
  const workspace = useWorkspaceTabs()!;
  const { state } = workspace;
  const settingsOpen = workspace.settingsOpen;
  const headerOnly = use(NativeWorkspaceTabActivityContext)?.headerOnly === true;
  const bottomClearance = Math.max(insets.bottom, keyboardHeight) + 16;
  const context = { ...workspace, bottomClearance };

  // On iPad / Duo split views, the primary column renders the unified v3 sidebar for threads.
  if (sidebarNavigation && !settingsOpen && state.selectedTab === "threads") {
    return (
      <WorkspaceTabsContext value={context}>
        <View className="flex-1 bg-drawer">
          <NativeStackScreenOptions
            optionsVersion={[sidebarNavigation, themeId, themeAppearance]}
            options={{ headerShown: false }}
          />
          <WorkspaceThreadSidebar />
        </View>
      </WorkspaceTabsContext>
    );
  }

  return (
    <WorkspaceTabsContext value={context}>
      <View className="flex-1 bg-screen">
        <NativeStackScreenOptions
          optionsVersion={[
            settingsOpen,
            state.selectedTab,
            sidebarNavigation,
            themeId,
            themeAppearance,
          ]}
          options={{
            title: settingsOpen ? gt("Settings") : "",
            headerShown: settingsOpen,
            headerTransparent: NATIVE_LIQUID_GLASS_SUPPORTED,
            headerStyle: NATIVE_LIQUID_GLASS_SUPPORTED
              ? { backgroundColor: "transparent" }
              : undefined,
            unstable_headerLeftItems: () =>
              settingsOpen && sidebarNavigation
                ? [
                    {
                      type: "button",
                      label: gt("Back"),
                      icon: { type: "sfSymbol", name: "chevron.left" },
                      onPress: () => selectTab("threads"),
                    },
                  ]
                : [],
          }}
        />
        <SafeAreaInsetsContext value={insets}>
          {headerOnly && (settingsOpen || state.selectedTab !== "usage") ? null : settingsOpen ? (
            <WorkspaceSettingsList />
          ) : state.selectedTab === "threads" ? (
            <HomeRouteScreen />
          ) : state.selectedTab === "pullRequests" ? (
            <View className="flex-1 bg-screen">
              <V3PageTopBar title={gt("Pull requests")} />
              <View className="flex-1">
                <PullRequestsScreen />
              </View>
            </View>
          ) : state.selectedTab === "issues" ? (
            <View className="flex-1 bg-screen">
              <V3PageTopBar title={gt("Issues", { $context: "screen title, list of issues" })} />
              <View className="flex-1">
                <IssuesScreen />
              </View>
            </View>
          ) : (
            <WorkspaceExtraTab tab={state.selectedTab} />
          )}
        </SafeAreaInsetsContext>
      </View>
    </WorkspaceTabsContext>
  );
}

export function WorkspaceRootScreen() {
  const workspace = useWorkspaceTabs();
  return workspace ? (
    <WorkspaceRootContent />
  ) : (
    <WorkspaceTabsProvider>
      <WorkspaceRootContent />
    </WorkspaceTabsProvider>
  );
}
