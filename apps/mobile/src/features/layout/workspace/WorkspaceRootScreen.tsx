import { WorkspaceNoTabs } from "./WorkspaceNoTabs";
import { isSharedSlotTab } from "./navigation-tab-order";
import { SharedSlotTitle } from "./SharedSlotTitle";
import { WORKSPACE_TAB_LABELS, useEnabledNavigationTabs } from "./navigation-tabs";
import { WorkspaceExtraTab } from "./WorkspaceExtraTab";
import { WorkspaceSettingsList } from "../../settings/SettingsRouteScreen";
import { WorkspaceSectionToolbar } from "./WorkspaceSectionToolbar";
import { useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { use } from "react";
import { View, useWindowDimensions } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";

import { CompactBrandTitle } from "../../../components/CompactBrandTitle";
import { GlimmerHeaderTitle } from "../../../components/ui/GlimmerHeaderTitle";
import { HeaderItemsWidthContext } from "../../../native/header-items-width";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import {
  NativePrimaryColumnContext,
  NativeWorkspaceTabActivityContext,
} from "../../../native/v5-workspace-context";
import { isDuoDevice } from "../../../lib/device-type";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../native/native-glass";
import {
  useDeviceType,
  useNativeColumnLayoutMetrics,
  useNativeLayoutMetrics,
} from "../../../native/native-layout-metrics";
import { HomeRouteScreen } from "../../home/HomeRouteScreen";
import { WorkspaceConnectionTitle } from "../../home/WorkspaceConnectionTitle";
import { useAdaptiveWorkspaceLayout } from "../AdaptiveWorkspaceLayout";
import { PullRequestsScreen } from "../../pull-requests/PullRequestsScreen";
import { IssuesScreen } from "../../issues/IssuesScreen";
import {
  WorkspaceTabsContext,
  WorkspaceTabsProvider,
  useWorkspaceTabs,
} from "./WorkspaceTabsContext";
import { WorkspaceToolbar } from "./WorkspaceToolbar";
import {
  WORKSPACE_DOCK,
  workspaceDockBottomClearance,
  workspaceUsesColumns,
} from "./workspace-tabs-state";
import { WorkspaceTabDock } from "./WorkspaceTabDock";
import {
  useCompactWorkspaceTabs,
  useSidebarWorkspaceTabs,
  useSystemWorkspaceTabBar,
} from "./useSystemWorkspaceTabBar";
import { openSettings } from "../../settings/settings-navigation";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";

const TAB_TITLES = WORKSPACE_TAB_LABELS;
const RAINY_WINDOW_OWNED_HEADER_TABS = new Set(["threads", "assistants", "board"]);

function WorkspaceRootTitle(props: {
  readonly columnWidth: number;
  readonly onOpenEnvironments: () => void;
  readonly sidebar?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const { state, settingsOpen } = useWorkspaceTabs()!;
  const maxWidth = Math.max(0, props.columnWidth - (use(HeaderItemsWidthContext) ?? 160));
  const enabled = useEnabledNavigationTabs();
  const tabTitle = settingsOpen
    ? gt("More")
    : enabled.length
      ? m(TAB_TITLES[state.selectedTab])
      : gt("Navigation", { $context: "screen title when every navigation tab is hidden" });
  const isSharedSlot = !settingsOpen && isSharedSlotTab(state.selectedTab);
  const useRainyHeaderTitle = themeId === "rainy-window" && !props.sidebar && !isSharedSlot;
  const brandName = gt("Glimmer", { $context: "app brand name" });
  const rainyHeaderTitle = settingsOpen
    ? gt("More")
    : state.selectedTab === "threads"
      ? brandName
      : tabTitle;
  return (
    <View
      style={{
        width: maxWidth,
        minHeight: useRainyHeaderTitle ? 38 : 32,
        justifyContent: "center",
      }}
    >
      <WorkspaceConnectionTitle
        brand={
          isSharedSlot ? (
            <SharedSlotTitle tab={state.selectedTab} />
          ) : useRainyHeaderTitle ? (
            <GlimmerHeaderTitle title={rainyHeaderTitle} appearance={themeAppearance} fit />
          ) : (
            <CompactBrandTitle
              accessibilityLabel={gt("{product}, {title}", { product: brandName, title: tabTitle })}
              fit
            />
          )
        }
        maxWidth={maxWidth}
        onPress={props.onOpenEnvironments}
      />
    </View>
  );
}

function WorkspaceRootContent() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const { width: windowWidth } = useWindowDimensions();
  const { layout, startNewTask } = useAdaptiveWorkspaceLayout();
  const primaryColumn = use(NativePrimaryColumnContext);
  const columnMetrics = useNativeColumnLayoutMetrics();
  const nativeMetrics = useNativeLayoutMetrics();
  const deviceType = useDeviceType();
  const systemTabBar = useSystemWorkspaceTabBar();
  const compactTabs = useCompactWorkspaceTabs();
  const enabled = useEnabledNavigationTabs();
  const sidebarTabs = useSidebarWorkspaceTabs();
  const sidebarPicker =
    sidebarTabs === "picker" ||
    (deviceType === "pad" && layout.usesSplitView && sidebarTabs !== "toolbar");
  const sidebarNavigation =
    primaryColumn !== null &&
    (layout.usesSplitView ||
      deviceType === "pad" ||
      (nativeMetrics !== null && nativeMetrics.verticalBarEdge !== "none"));
  const width = columnMetrics?.width ?? windowWidth;
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardState((keyboard) => keyboard.height);
  const workspace = useWorkspaceTabs()!;
  const { state } = workspace;
  // Settings is a workspace tab too; its list takes the place of the selected tab's.
  const settingsOpen = workspace.settingsOpen;
  const headerOnly = use(NativeWorkspaceTabActivityContext)?.headerOnly === true;
  const renderHeaderTitle = () => (
    <WorkspaceRootTitle
      columnWidth={width}
      sidebar={sidebarNavigation}
      onOpenEnvironments={() => openSettings(navigation, "SettingsEnvironments")}
    />
  );
  const rainyWindowOwnedHeader =
    themeId === "rainy-window" &&
    !sidebarNavigation &&
    (settingsOpen || (enabled.length > 0 && RAINY_WINDOW_OWNED_HEADER_TABS.has(state.selectedTab)));
  const tab = state.tabs[settingsOpen ? "settings" : state.selectedTab];
  const phoneDrawerNavigation = !sidebarNavigation && !layout.usesSplitView;
  const phoneOwnsTopChrome =
    phoneDrawerNavigation &&
    !settingsOpen &&
    (state.selectedTab === "threads" ||
      state.selectedTab === "assistants" ||
      state.selectedTab === "board");
  const bottomClearance = phoneDrawerNavigation
    ? Math.max(insets.bottom, keyboardHeight) + 16
    : layout.variant === "medium" && !workspaceUsesColumns(state.selectedTab)
      ? workspaceDockBottomClearance({ bottomInset: insets.bottom, keyboardHeight })
      : isDuoDevice(deviceType)
        ? // The column's safe area holds the Duo's search toolbar, but not the sidebar's own tab bar.
          Math.max(insets.bottom + (sidebarPicker ? 64 : 0), keyboardHeight) + 16
        : compactTabs || deviceType === "pad"
          ? workspaceDockBottomClearance({ bottomInset: insets.bottom, keyboardHeight })
          : Math.max(insets.bottom, keyboardHeight) +
            (systemTabBar || sidebarTabs || tab.searchMode !== "resting"
              ? sidebarPicker
                ? 80
                : 16
              : WORKSPACE_DOCK.height + WORKSPACE_DOCK.bottomGap + 16);
  const context = { ...workspace, bottomClearance };

  return (
    <WorkspaceTabsContext value={context}>
      <View className={sidebarPicker ? "flex-1 bg-drawer" : "flex-1 bg-screen"}>
        <NativeStackScreenOptions
          optionsVersion={[
            settingsOpen,
            state.selectedTab,
            width,
            sidebarNavigation,
            phoneOwnsTopChrome,
            enabled.length,
            themeId,
            themeAppearance,
          ]}
          options={{
            title: rainyWindowOwnedHeader
              ? ""
              : settingsOpen
                ? gt("More")
                : enabled.length
                  ? m(TAB_TITLES[state.selectedTab])
                  : gt("Navigation", {
                      $context: "screen title when every navigation tab is hidden",
                    }),
            headerShown:
              sidebarNavigation ||
              settingsOpen ||
              (!phoneOwnsTopChrome &&
                state.selectedTab !== "board" &&
                state.selectedTab !== "assistants"),
            headerTransparent: NATIVE_LIQUID_GLASS_SUPPORTED,
            headerStyle: NATIVE_LIQUID_GLASS_SUPPORTED
              ? { backgroundColor: "transparent" }
              : undefined,
            contentStyle: undefined,
            ...(enabled.length === 0
              ? { headerSearchBarOptions: undefined, unstable_headerRightItems: () => [] }
              : {}),
            unstable_headerLeftItems: () => [],
            // Beside a detail column the tab bar names the tab and the detail header the page,
            // so the sidebar keeps the brand.
            headerTitle:
              sidebarNavigation ||
              (!settingsOpen && workspaceUsesColumns(state.selectedTab)) ||
              rainyWindowOwnedHeader
                ? renderHeaderTitle
                : undefined,
          }}
        />
        <SafeAreaInsetsContext
          value={compactTabs && !phoneDrawerNavigation ? { ...insets, bottom: 0 } : insets}
        >
          {/* Usage draws its own header, and skips its body itself. */}
          {headerOnly && (settingsOpen || state.selectedTab !== "usage") ? null : settingsOpen ? (
            <WorkspaceSettingsList />
          ) : enabled.length === 0 ? (
            <WorkspaceNoTabs />
          ) : state.selectedTab === "threads" ? (
            <HomeRouteScreen />
          ) : state.selectedTab === "pullRequests" ? (
            <PullRequestsScreen />
          ) : state.selectedTab === "issues" ? (
            <IssuesScreen />
          ) : (
            <WorkspaceExtraTab tab={state.selectedTab} />
          )}
        </SafeAreaInsetsContext>
        {deviceType !== "pad" && deviceType !== "phone" && sidebarPicker ? (
          <WorkspaceTabDock placement="column" />
        ) : null}
        {(enabled.length === 0 && !settingsOpen) || phoneOwnsTopChrome ? null : settingsOpen ||
          workspaceUsesColumns(state.selectedTab) ? (
          <WorkspaceToolbar sidebar={sidebarNavigation} onNewTask={startNewTask} />
        ) : (
          <WorkspaceSectionToolbar onNewTask={startNewTask} showCompose={false} />
        )}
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
