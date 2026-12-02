import { msg, useGT, useMessages } from "gt-react-native";
import { useActiveNewTask } from "../../../state/active-new-task";
import { Toolbar } from "../../../components/ui/Toolbar";
import {
  useFocusEffect,
  useIsFocused,
  useNavigation,
  useNavigationState,
} from "@react-navigation/native";
import { use, useCallback, useEffect, useRef } from "react";
import { Pressable, StyleSheet } from "react-native";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText } from "../../../components/ui/AppText";
import { useFileTransferManagerSnapshot } from "../../../custom/fileTransferManager";
import { GLIMMER_TABULAR_NUM_STYLE, getGlimmerDepthTokens } from "../../../lib/glimmerDepthSurface";
import { isDuoDevice } from "../../../lib/device-type";
import { useDeviceType } from "../../../native/native-layout-metrics";
import { createNativeHeaderMenu } from "../../../components/ui/nativeHeaderMenu.ios";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { useSettingsEnvironmentMenu } from "../../settings/components/SettingsEnvironmentFilterHeader";
import { useSettingsEnvironmentFilter } from "../../settings/settings-environment-filter";
import type { SearchBarCommands } from "react-native-screens";

import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../native/native-glass";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import {
  NativePrimaryColumnContext,
  NativeWorkspaceTabActivityContext,
} from "../../../native/v5-workspace-context";
import { useHardwareKeyboardCommand } from "../../keyboard/hardwareKeyboardCommands";
import { useAdaptiveWorkspaceLayout, useWorkspacePaneState } from "../AdaptiveWorkspaceLayout";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";
import { isSinglePageWorkspaceTab, shouldRestoreNativeSearch } from "./workspace-tabs-state";
import { useFloatingWorkspaceTabs, useSidebarWorkspaceTabs } from "./useSystemWorkspaceTabBar";
import { WorkspaceTabToolbarButtons } from "./WorkspaceSectionToolbar";
import { useWorkspaceCompose } from "./useWorkspaceCompose";

const SEARCH_LABELS = {
  threads: msg("Search threads"),
  pullRequests: msg("Search pull requests"),
  issues: msg("Search issues"),
  settings: msg("Search settings"),
} as const;

export function WorkspaceToolbar(props: {
  readonly onNewTask: () => void;
  readonly sidebar?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const workspace = useWorkspaceTabs()!;
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isRainyWindow = themeId === "rainy-window";
  const rainyTokens = isRainyWindow ? getGlimmerDepthTokens(themeAppearance) : null;
  const { activeTask: activeFileTransfer } = useFileTransferManagerSnapshot();
  const activeNewTask = useActiveNewTask();
  const deviceType = useDeviceType();
  const sidebarTabs = useSidebarWorkspaceTabs();
  const floatingTabs = useFloatingWorkspaceTabs();
  const duoSearch = NATIVE_LIQUID_GLASS_SUPPORTED && isDuoDevice(deviceType);
  const bottomSearch = duoSearch && sidebarTabs !== "picker";
  const compose = useWorkspaceCompose();
  // On the Duo, compose sits in the list's bar when folded and the detail column's when unfolded.
  const nativeToolbarCompose =
    deviceType === "duo-folded" && compose !== null && activeNewTask === null;
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const focused = useIsFocused();
  const { layout, togglePrimarySidebar } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const searchRef = useRef<SearchBarCommands>(null);
  const settingsEnvironmentFilter = useSettingsEnvironmentFilter();
  const showSettingsEnvironmentFilter =
    settingsEnvironmentFilter.availableTargets.length > 1 ||
    settingsEnvironmentFilter.selectedIds !== null ||
    settingsEnvironmentFilter.selectedProjectKey !== null;
  const settingsMenu = useSettingsEnvironmentMenu();
  // The Settings list takes the selected tab's place, so search follows it.
  const selectedTab = workspace.settingsOpen ? "settings" : workspace.state.selectedTab;
  const tab = workspace.state.tabs[selectedTab];
  const searchLabel = m(
    SEARCH_LABELS[
      selectedTab !== "settings" && isSinglePageWorkspaceTab(selectedTab) ? "threads" : selectedTab
    ],
  );
  const { isTabActive: isListTabActive } = workspace;
  // A retained tab slot stays mounted while another is shown.
  const isTabActive = (tab: typeof selectedTab) =>
    tab === "settings" ? tabActive : isListTabActive(tab);
  const foldedSearch = deviceType === "duo-folded";
  const compactButtonSearch =
    NATIVE_LIQUID_GLASS_SUPPORTED && !bottomSearch && (foldedSearch || !props.sidebar);
  const primaryColumn = use(NativePrimaryColumnContext);
  // UIKit hosts integrated search outside the sidebar's sliding content.
  // Mount it after native appearance so it cannot precede the pane's reveal.
  const searchVisible = compactButtonSearch
    ? tab.searchMode !== "resting"
    : deviceType !== "duo-unfolded" || primaryColumn?.presented !== false;
  const enterSearch = useCallback(() => {
    workspace.dispatch({
      type: "scroll",
      tab: selectedTab,
      offset: workspace.getScrollOffset(selectedTab),
    });
    workspace.dispatch({ type: "search", tab: selectedTab });
    if (props.sidebar && !panes.primarySidebarVisible) togglePrimarySidebar();
  }, [workspace, selectedTab, props.sidebar, panes.primarySidebarVisible, togglePrimarySidebar]);
  const focusSearch = () => {
    if (!isTabActive(selectedTab)) return false;
    if (duoSearch || compactButtonSearch || !NATIVE_LIQUID_GLASS_SUPPORTED) enterSearch();
    searchRef.current?.focus();
    return true;
  };
  const cancelSearch = () => workspace.cancelSearch(selectedTab);
  const searchFocused = () =>
    tab.searchMode === "resting"
      ? enterSearch()
      : workspace.dispatch({ type: "search", tab: selectedTab });
  useHardwareKeyboardCommand("focusSearch", focusSearch);
  // Home draws the Settings list under the `Settings` route, which holds navigation focus.
  const settingsListOnTop = useNavigationState(
    (state) => state.routes[state.index]?.name === "Settings",
  );
  // The sidebar remains visible while its detail owns navigation focus.
  const searchHostVisible = focused || settingsListOnTop || primaryColumn?.presented === true;
  const restoreSearch = () => {
    // A search cancelled while its screen was covered leaves its text in the native field.
    if (tab.searchMode === "resting") searchRef.current?.setText("");
    if (
      searchHostVisible &&
      searchVisible &&
      isTabActive(selectedTab) &&
      shouldRestoreNativeSearch(tab, duoSearch)
    ) {
      searchRef.current?.setText(tab.query);
      // Integrated search collapses to its button when its screen reappears,
      // which would hide the query that still filters the list.
      if (NATIVE_LIQUID_GLASS_SUPPORTED) {
        searchRef.current?.setActive(true);
        if (tab.searchMode === "active") searchRef.current?.focus();
      }
    }
  };
  useFocusEffect(
    useCallback(() => {
      const frame = requestAnimationFrame(restoreSearch);
      return () => cancelAnimationFrame(frame);
    }, [restoreSearch]),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- schedules a frame to restore the native search bar's text and focus when its tab becomes active
  useEffect(() => {
    if (!tabActive) return;
    const frame = requestAnimationFrame(restoreSearch);
    return () => cancelAnimationFrame(frame);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Moving the search bar to the bottom toolbar restores its focus and query.
  }, [restoreSearch, tabActive, bottomSearch]);
  const composeButton = nativeToolbarCompose ? (
    <Toolbar.Button
      identifier="workspace-compose"
      accessibilityLabel={compose?.label}
      icon="square.and.pencil"
      onPress={compose?.onPress}
      separateBackground
    />
  ) : null;
  const searchButton = foldedSearch ? (
    <Toolbar.Button
      identifier="workspace-search"
      accessibilityLabel={searchVisible ? gt("Close search") : searchLabel}
      icon={searchVisible ? "xmark" : "magnifyingglass"}
      onPress={searchVisible ? () => searchRef.current?.cancelSearch() : focusSearch}
      separateBackground
    />
  ) : compactButtonSearch && tab.searchMode === "resting" ? (
    <Toolbar.Button
      identifier="workspace-search"
      accessibilityLabel={searchLabel}
      icon="magnifyingglass"
      onPress={focusSearch}
    />
  ) : null;
  return (
    <>
      <NativeStackScreenOptions
        optionsVersion={[selectedTab, tab.searchMode]}
        listeners={{ transitionEnd: restoreSearch }}
        options={{
          // Without Liquid Glass, Settings keeps its search field out instead of a search button,
          // which would take the header's trailing items from the scope filter.
          headerSearchBarOptions:
            (NATIVE_LIQUID_GLASS_SUPPORTED ||
              tab.searchMode !== "resting" ||
              workspace.settingsOpen) &&
            searchVisible
              ? {
                  ref: searchRef,
                  autoFocus: tab.searchMode === "active",
                  autoCapitalize: "none",
                  hideNavigationBar: false,
                  hideWhenScrolling: false,
                  obscureBackground: false,
                  placement: NATIVE_LIQUID_GLASS_SUPPORTED
                    ? bottomSearch
                      ? "integrated"
                      : "integratedButton"
                    : "stacked",
                  allowToolbarIntegration:
                    NATIVE_LIQUID_GLASS_SUPPORTED &&
                    deviceType !== "phone" &&
                    sidebarTabs !== "picker",
                  placeholder: searchLabel,
                  cancelButtonHidden: foldedSearch,
                  onFocus: searchFocused,
                  onBlur: () => workspace.dispatch({ type: "expand", tab: selectedTab }),
                  onSearchButtonPress: () => searchRef.current?.blur(),
                  onChangeText: ({ nativeEvent }) =>
                    workspace.dispatch({
                      type: "query",
                      query: nativeEvent.text,
                      tab: selectedTab,
                    }),
                  onCancelButtonPress: cancelSearch,
                }
              : undefined,
        }}
      />
      {/* UIKit lays trailing items out from the edge inward. */}
      {workspace.settingsOpen ? (
        <Toolbar placement="right">
          {searchButton}
          {showSettingsEnvironmentFilter ? createNativeHeaderMenu(settingsMenu) : null}
        </Toolbar>
      ) : (
        <Toolbar placement="right">
          {searchButton}
          {nativeToolbarCompose && foldedSearch ? <Toolbar.Spacer width={8} /> : null}
          {composeButton}
          {activeFileTransfer !== null ? (
            <Toolbar.Custom key="workspace-file-transfer-active">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  activeFileTransfer.percent !== null
                    ? gt("File Transfer, {percent}% complete", {
                        percent: activeFileTransfer.percent,
                      })
                    : gt("File Transfer, transferring")
                }
                onPress={() => navigation.navigate("FileTransfer")}
                style={({ pressed }) => ({
                  height: 36,
                  paddingHorizontal: 10,
                  borderRadius: 18,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  backgroundColor:
                    rainyTokens?.statusAccentBg ??
                    (themeAppearance === "dark"
                      ? "rgba(59, 158, 255, 0.16)"
                      : "rgba(0, 113, 227, 0.1)"),
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor:
                    themeAppearance === "dark"
                      ? "rgba(59, 158, 255, 0.34)"
                      : "rgba(0, 113, 227, 0.24)",
                  opacity: pressed ? 0.72 : 1,
                })}
              >
                <SymbolView
                  name="arrow.left.arrow.right"
                  size={14}
                  tintColor={
                    rainyTokens?.accent ?? (themeAppearance === "dark" ? "#3B9EFF" : "#0071E3")
                  }
                  type="monochrome"
                  weight="semibold"
                />
                <AppText
                  textRole="micro"
                  numberOfLines={1}
                  style={[
                    GLIMMER_TABULAR_NUM_STYLE,
                    {
                      fontSize: 12,
                      lineHeight: 16,
                      fontWeight: "600",
                      color:
                        rainyTokens?.accent ?? (themeAppearance === "dark" ? "#3B9EFF" : "#0071E3"),
                    },
                  ]}
                >
                  {activeFileTransfer.percent !== null ? `${activeFileTransfer.percent}%` : "···"}
                </AppText>
              </Pressable>
            </Toolbar.Custom>
          ) : (
            <Toolbar.Button
              identifier="workspace-file-transfer"
              accessibilityLabel={gt("File Transfer")}
              icon="arrow.left.arrow.right"
              tintColor={rainyTokens?.accent}
              separateBackground
              onPress={() => navigation.navigate("FileTransfer")}
            />
          )}
          {compose === null ||
          isDuoDevice(deviceType) ||
          (deviceType === "pad" && layout.usesSplitView) ||
          sidebarTabs === "picker" ||
          floatingTabs ? null : (
            <Toolbar.Button
              accessibilityLabel={compose.label}
              icon="square.and.pencil"
              onPress={compose.onPress}
            />
          )}
          {NATIVE_LIQUID_GLASS_SUPPORTED ? null : (
            <Toolbar.Button
              accessibilityLabel={searchLabel}
              icon="magnifyingglass"
              onPress={focusSearch}
            />
          )}
        </Toolbar>
      )}
      <Toolbar placement="bottom">
        {sidebarTabs === "toolbar" ? <WorkspaceTabToolbarButtons /> : null}
        {bottomSearch && searchVisible ? <Toolbar.SearchBarSlot /> : null}
      </Toolbar>
    </>
  );
}
