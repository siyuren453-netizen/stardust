import { AppText as Text } from "../../components/ui/AppText";
import { HomeGlimmerQuotaSummary } from "../home/HomeGlimmerQuotaCard";
import { pushSettings } from "./push-settings";
import { useTabScreenActive } from "../../lib/useTabScreenActive";
import {
  navigationCustomizationAvailable,
  overflowNavigationTabs,
} from "../layout/workspace/navigation-tab-order";
import {
  NAVIGATION_TAB_ICONS,
  WORKSPACE_TAB_LABELS,
  useNavigationTabOrder,
  usePrimaryWorkspaceTabs,
  useHiddenNavigationTabs,
} from "../layout/workspace/navigation-tabs";
import { currentWorkspaceSelections } from "../layout/workspace/workspace-selection-store";
import { rememberedSettingsPage } from "../layout/workspace/workspace-tab-navigation";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { EmptyState } from "../../components/ui/EmptyState";
import { useAuth, useUser } from "@clerk/expo";
import { useNavigation, useNavigationState } from "@react-navigation/native";
import { use, useSyncExternalStore, type ComponentProps } from "react";
import { Platform, Pressable, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { deriveProjectGroupLabel } from "@t3tools/client-runtime/state/project-grouping";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { isChineseLocale } from "../../custom/codexQuotaPool";
import {
  getPhoneControlBridgeStatus,
  subscribePhoneControlBridgeStatus,
} from "../../custom/phoneControl/phoneControlBridge";
import {
  getPhoneControlSettings,
  subscribePhoneControlSettings,
} from "../../custom/phoneControl/phoneControlSettings";
import {
  getLocalProvidersSnapshot,
  subscribeLocalProviders,
} from "../../custom/phoneLocal/phoneLocalDb";
import { hasCloudPublicConfig } from "../cloud/publicConfig";
import { RainyWindowBackground } from "../threads/RainyWindowBackground";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import { useWorkspaceEnvironments } from "../../state/workspace";
import { useAppearancePreferences } from "./appearance/AppearancePreferencesProvider";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection, SettingsSidebarContext } from "./components/SettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";
import type { SettingsPageTarget } from "./components/settings-page-targets";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import { buildSettingsListSections } from "./SettingsRouteScreen.logic";
import { filterSettingsSections } from "./settings-search";
import { usePaneRole } from "../../components/ui/Pane";
import { useGT, useLocale, useMessages } from "gt-react-native";

export function SettingsRouteScreen() {
  const list = useSettingsListPlacement();
  return <SettingsListScreen sidebar={list.sidebar} selected={list.selected} />;
}

/** The Settings list inside a workspace shell that draws its bar, title and search itself. */
export function WorkspaceSettingsList() {
  const list = useSettingsListPlacement();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const isRainyWindow = !list.sidebar && themeId === "rainy-window";
  return (
    <SettingsSidebarContext value={list.sidebar ? { selected: list.selected } : null}>
      <View className={isRainyWindow ? "flex-1 bg-transparent" : "flex-1 bg-screen"}>
        {isRainyWindow ? <RainyWindowBackground appearance={themeAppearance} /> : null}
        <SettingsListContent />
      </View>
    </SettingsSidebarContext>
  );
}

function useSettingsListPlacement() {
  const sidebar = usePaneRole() === "sidebar";
  // The page open beside the list: the route right above the Settings tab's route. While
  // another tab is open this list stays mounted, hidden, and must keep showing the page Settings
  // reopens on; otherwise returning shows it unselected for a frame before the page arrives.
  const selected = useNavigationState((state) => {
    const list = state.routes.findIndex((route) => route.name === "Settings");
    return list < 0
      ? rememberedSettingsPage(currentWorkspaceSelections())
      : (state.routes[list + 1]?.name ?? null);
  });
  return { sidebar, selected };
}

function SettingsListContent() {
  return hasCloudPublicConfig() ? <ConfiguredSettingsRouteScreen /> : <LocalSettingsRouteScreen />;
}

export function SettingsListScreen(props: {
  readonly sidebar: boolean;
  readonly selected: string | null;
}) {
  const gt = useGT();
  const workspace = useWorkspaceTabs();
  const { availableTargets, selectedIds, selectedProjectKey } = useSettingsEnvironmentFilter();
  const showEnvironmentFilter =
    availableTargets.length > 1 || selectedIds !== null || selectedProjectKey !== null;
  const environmentMenu = useSettingsEnvironmentMenu();
  return (
    <SettingsSidebarContext value={props.sidebar ? { selected: props.selected } : null}>
      <View className="flex-1 bg-screen">
        <SettingsScreen
          title={workspace && !props.sidebar ? gt("More") : gt("Settings")}
          workspaceRoot={props.sidebar}
          menus={showEnvironmentFilter ? [environmentMenu] : undefined}
          search={
            workspace
              ? {
                  value: workspace.state.tabs.settings.query,
                  onChangeText: (query) =>
                    workspace.dispatch({ type: "query", tab: "settings", query }),
                  placeholder: gt("Search settings"),
                }
              : undefined
          }
        >
          <SettingsListContent />
        </SettingsScreen>
      </View>
    </SettingsSidebarContext>
  );
}

type SettingsListRow = ComponentProps<typeof SettingsRow> & { readonly id: string };

interface SettingsListSection {
  readonly title?: string;
  readonly rows: readonly SettingsListRow[];
}

/* oxlint-disable t3code/no-untranslated-copy -- Fable 5.2 Teal Glimmer Chinese connection status label */
function formatRainyOnlineStatus(
  connectedCount: number,
  totalCount: number,
  zh: boolean,
  offlineLabel: string,
): string {
  if (connectedCount > 0) {
    if (totalCount <= 1) return zh ? "在线" : "Online";
    return zh ? `在线 · ${connectedCount}/${totalCount}` : `${connectedCount}/${totalCount} online`;
  }
  if (totalCount > 0) return offlineLabel;
  return "0";
}
/* oxlint-enable t3code/no-untranslated-copy */

function useEnvironmentsRow(): SettingsListRow {
  const gt = useGT();
  const locale = useLocale();
  const zh = isChineseLocale(locale);
  const { savedConnectionsById } = useSavedRemoteConnections();
  const workspaceEnvironments = useWorkspaceEnvironments();
  const savedCount = Object.keys(savedConnectionsById).length;
  const connectedCount = workspaceEnvironments.filter(
    (environment) => environment.isEnabled && environment.connectionState === "connected",
  ).length;
  const totalCount = Math.max(savedCount, workspaceEnvironments.length);

  return {
    id: "SettingsEnvironments",
    icon: "desktopcomputer",
    label:
      workspaceEnvironments.find((environment) => environment.connectionState === "connected")
        ?.environmentLabel ?? gt("Environments"),
    value: formatRainyOnlineStatus(connectedCount, totalCount, zh, gt("Offline")),
    valuePosition: "trailing",
    showOnlineDot: connectedCount > 0,
    target: "SettingsEnvironments",
  };
}

function usePhoneLocalControlRow(): SettingsListRow {
  const gt = useGT();
  const settings = useSyncExternalStore(
    subscribePhoneControlSettings,
    getPhoneControlSettings,
    getPhoneControlSettings,
  );
  const providers = useSyncExternalStore(
    subscribeLocalProviders,
    getLocalProvidersSnapshot,
    getLocalProvidersSnapshot,
  );
  const bridgeStatus = useSyncExternalStore(
    subscribePhoneControlBridgeStatus,
    getPhoneControlBridgeStatus,
    getPhoneControlBridgeStatus,
  );
  const readyProviderCount = providers.filter(
    (item) => item.enabled && item.models.length > 0,
  ).length;
  const localReady = settings.localRuntimeEnabled && readyProviderCount > 0;
  const remoteConnected =
    !settings.emergencyStopped && settings.remoteControlEnabled && bridgeStatus.activeHostCount > 0;
  const value = settings.emergencyStopped
    ? gt("Paused")
    : localReady && remoteConnected
      ? gt("Ready · Remote on")
      : localReady
        ? gt("Ready")
        : remoteConnected
          ? gt("Remote on")
          : gt("Quick setup");
  return {
    id: "SettingsPhoneLocalControl",
    icon: "iphone",
    label: gt("On-Device & Phone Control"),
    value,
    valuePosition: "trailing",
    showOnlineDot: !settings.emergencyStopped && (localReady || remoteConnected),
    target: "SettingsPhoneLocalControl",
  };
}

function ConfiguredSettingsRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const { user } = useUser();
  const environments = useEnvironmentsRow();
  const accountLabel = !isLoaded
    ? gt("Checking")
    : !isSignedIn
      ? gt("Sign in")
      : (user?.primaryEmailAddress?.emailAddress ?? gt("Signed in"));

  return (
    <SettingsList
      connections={[
        fileTransferRow(gt("File Transfer"), () => navigation.navigate("FileTransfer")),
        {
          id: "account",
          icon: "person.crop.circle",
          label: gt("T3 Account"),
          value: accountLabel,
          disabled: !isLoaded,
          onPress: () => navigation.navigate("SettingsAuth"),
        },
        environments,
        systemMetricsRow(gt("System Metrics"), () => navigation.navigate("SystemMetrics")),
        {
          id: "SettingsNotifications",
          icon: "bell.badge",
          label: gt("Notifications"),
          target: "SettingsNotifications",
        },
      ]}
    />
  );
}

function LocalSettingsRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const environments = useEnvironmentsRow();
  return (
    <SettingsList
      connections={[
        fileTransferRow(gt("File Transfer"), () => navigation.navigate("FileTransfer")),
        environments,
        systemMetricsRow(gt("System Metrics"), () => navigation.navigate("SystemMetrics")),
        {
          id: "SettingsNotifications",
          icon: "bell.badge",
          label: gt("Notifications"),
          target: "SettingsNotifications",
        },
      ]}
    />
  );
}

function fileTransferRow(label: string, onPress: () => void): SettingsListRow {
  return {
    id: "FileTransfer",
    icon: "arrow.left.arrow.right",
    label,
    onPress,
  };
}

function systemMetricsRow(label: string, onPress: () => void): SettingsListRow {
  return {
    id: "SystemMetrics",
    icon: "chart.bar.xaxis",
    label,
    onPress,
  };
}

function SettingsList(props: { readonly connections: readonly SettingsListRow[] }) {
  const gt = useGT();
  const m = useMessages();
  const isSidebar = use(SettingsSidebarContext) !== null;
  // UIKit's scroll-edge material takes the scroll view's own color; like the chat list, match
  // the sidebar's surface so the bar doesn't darken over content at rest.
  // Grouped cards only lift off the screen surface; the drawer is as dark as they are.
  const listSurface = isSidebar ? "bg-drawer" : "bg-screen";
  const insets = useSafeAreaInsets();
  // UIKit insets the scroll view by its column's safe area, which this context can report as 0.
  const bottomSafeArea = useNativeColumnLayoutMetrics()?.safeArea.bottom ?? insets.bottom;
  const workspace = useWorkspaceTabs();
  const query = workspace?.state.tabs.settings.query ?? "";
  const overflowRows = useOverflowRows();
  const phoneLocalControlRow = usePhoneLocalControlRow();
  const indexSections = useSettingsIndexSections();
  const navigation = useNavigation();
  const { themeAppearance } = useAppearancePreferences();
  const screenActive = useTabScreenActive();
  const primaryTabs = usePrimaryWorkspaceTabs();
  const selectTab = useSelectWorkspaceTab();
  const usageInBar = primaryTabs.includes("usage");
  const openUsage = () =>
    usageInBar ? selectTab("usage") : pushSettings(navigation, "SettingsUsage");
  const trimmedQuery = query.trim();
  const visibleSections = filterSettingsSections(
    buildSettingsListSections({
      connections: primaryTabs.includes("fileTransfer")
        ? props.connections.filter((row) => row.id !== "FileTransfer")
        : props.connections,
      overflowRows,
      indexSections,
      titles: {
        tools: gt("Tools and settings"),
        workspace: gt("Workspace"),
        connections: gt("Connections"),
      },
    }),
    query,
    m,
  );
  const sections = trimmedQuery
    ? visibleSections
    : visibleSections
        .map((section) => ({
          ...section,
          rows: section.rows.filter((row) => row.id !== "SettingsPhoneLocalControl"),
        }))
        .filter((section) => section.rows.length > 0);
  const { id: _phoneLocalId, ...phoneLocalRowProps } = phoneLocalControlRow;
  return (
    <View collapsable={false} className="flex-1">
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className={`flex-1 ${listSurface}`}
        contentContainerClassName="gap-5 px-4 pt-4"
        contentContainerStyle={{
          // Keeps the final rows cleanly above the floating tab bar, search field, and keyboard.
          paddingBottom: Math.max(
            16,
            (workspace?.bottomClearance ?? 0) - (Platform.OS === "ios" ? bottomSafeArea : 0),
          ),
        }}
      >
        {!query && (
          <>
            <SettingsSection showDividers dividerInsetLeft={62}>
              {props.connections
                .filter((row) => row.id === "SettingsEnvironments")
                .map(({ id, ...row }) => (
                  <SettingsRow key={id} {...row} />
                ))}
              <SettingsRow key="SettingsPhoneLocalControl" {...phoneLocalRowProps} />
            </SettingsSection>
            <View className="gap-1.5">
              <View className="flex-row items-center justify-between px-1.5">
                <Text className="font-t3-semibold text-sm text-foreground-secondary">
                  {gt("Accounts and quota")}
                </Text>
                {!usageInBar && (
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={6}
                    onPress={openUsage}
                    className="min-h-10 flex-row items-center gap-1 px-1 active:opacity-70"
                  >
                    <Text className="text-sm text-primary-text">
                      {gt("Usage", { $context: "screen title" })}
                    </Text>
                    <SymbolView
                      name="chevron.right"
                      size={12}
                      tintColorClassName="accent-primary"
                    />
                  </Pressable>
                )}
              </View>
              <HomeGlimmerQuotaSummary
                accounts
                visible={screenActive}
                appearance={themeAppearance}
                selectedEnvironmentId={null}
                onOpenUsage={(environmentId) =>
                  pushSettings(navigation, "SettingsUsage", { tab: "limits", environmentId })
                }
              />
            </View>
          </>
        )}
        {sections.length ? (
          sections.map((section, index) => (
            <SettingsSection
              key={section.title ?? `untitled-${index}`}
              title={section.title}
              edgeToEdge={false}
              showDividers
              dividerInsetLeft={62}
            >
              {section.rows.map(({ id, ...row }) => (
                <SettingsRow key={id} {...row} />
              ))}
            </SettingsSection>
          ))
        ) : (
          <View style={{ paddingHorizontal: 16, paddingTop: 24 }}>
            <EmptyState
              variant="plain"
              title={gt("No results")}
              detail={gt("No settings match “{query}”.", { query: query.trim() })}
            />
          </View>
        )}
      </ScrollView>
    </View>
  );
}

function useSettingsIndexSections(): SettingsListSection[] {
  const gt = useGT();
  const navigation = useNavigation();
  const isSidebar = use(SettingsSidebarContext) !== null;
  const { themeId, themeMode } = useAppearancePreferences();
  const isRainyWindow = !isSidebar && themeId === "rainy-window";
  const appearanceValue = isRainyWindow
    ? themeMode === "light"
      ? gt("Light")
      : themeMode === "dark"
        ? gt("Dark")
        : gt("System")
    : undefined;
  const { selectedTargets, projectGroups, selectedProjectKey } = useSettingsEnvironmentFilter();
  const noServerTargets = selectedTargets.length === 0;
  const selectedProject = projectGroups.find((group) => group.key === selectedProjectKey);
  const scopedProjectMembers =
    selectedProject?.members
      .map((member) => member.project)
      .filter((project) =>
        selectedTargets.some((target) => target.environmentId === project.environmentId),
      ) ?? [];
  const projectLabel =
    selectedProject && scopedProjectMembers.length > 0
      ? deriveProjectGroupLabel({
          groupKey: selectedProject.key,
          representative: scopedProjectMembers[0]!,
          members: scopedProjectMembers,
        })
      : (selectedProject?.label ?? gt("Unavailable project"));
  const page = (
    target: SettingsPageTarget,
    icon: SettingsListRow["icon"],
    label: string,
    extra?: Pick<SettingsListRow, "disabled" | "value" | "valuePosition">,
  ): SettingsListRow => ({ id: target, icon, label, target, ...extra });
  const serverPage = (target: SettingsPageTarget, icon: SettingsListRow["icon"], label: string) =>
    page(target, icon, label, { disabled: noServerTargets });
  // The same pages and groups as Settings on web, minus what mobile has no setting for.
  return [
    {
      rows: [
        page("SettingsOrganization", "gearshape", gt("General")),
        page(
          "SettingsAppearance",
          "paintbrush",
          gt("Appearance"),
          appearanceValue ? { value: appearanceValue } : undefined,
        ),
        page("SettingsFollowUp", "bubble.left.and.bubble.right", gt("Chat")),
        ...(Platform.OS === "ios" && navigationCustomizationAvailable()
          ? [page("SettingsNavigation", "line.3.horizontal", gt("Navigation tabs"))]
          : []),
        page("SettingsKeyboard", "keyboard", gt("Keyboard")),
        page("SettingsVoice", "mic", gt("Voice")),
      ],
    },
    {
      title: gt("Agents"),
      rows: [
        page("SettingsPhoneLocalControl", "iphone", gt("On-Device & Phone Control")),
        serverPage("SettingsProviderAccounts", "person.crop.circle", gt("Providers")),
        serverPage(
          "SettingsQuotaPool",
          "bolt.horizontal.circle",
          gt("Smart Quota Pool & Fallback"),
        ),
        serverPage("SettingsThreads", "text.bubble", gt("Threads")),
        {
          id: "Workflows",
          icon: "point.3.connected.trianglepath.dotted",
          label: gt("Workflows"),
          onPress: () => navigation.navigate("Workflows"),
        },
        {
          id: "DiscussionRoom",
          icon: "bubble.left.and.bubble.right",
          label: gt("Group chat"),
          onPress: () => navigation.navigate("DiscussionRoom", {}),
        },
        page("SettingsScheduledTasks", "clock", gt("Scheduled tasks")),
      ],
    },
    {
      title: gt("Code"),
      rows: [
        page(
          "SettingsProjectOverview",
          "folder",
          gt("Projects"),
          selectedProjectKey !== null ? { value: projectLabel } : undefined,
        ),
        serverPage(
          "SettingsEnvironmentSourceControl",
          "arrow.triangle.branch",
          gt("Source control & issues"),
        ),
        serverPage("SettingsWorktrees", "square.on.square", gt("Worktrees")),
      ],
    },
    {
      rows: [
        serverPage("SettingsEnvironmentMaintenance", "arrow.clockwise", gt("Maintenance")),
        page("SettingsClientStorage", "internaldrive", gt("Storage"), {
          value: gt("Session data management and cleanup"),
          valuePosition: "below",
        }),
        page("SettingsLabs", "flask", gt("Labs")),
        page("SettingsAbout", "info.circle", gt("About")),
        page("SettingsArchive", "archivebox", gt("Archive")),
      ],
    },
  ];
}

function useOverflowRows(): SettingsListRow[] {
  const m = useMessages();
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  const tabs = overflowNavigationTabs(order, hidden).filter(
    (tab) => tab !== "fileTransfer" && tab !== "systemMetrics" && tab !== "usage",
  );
  const selectTab = useSelectWorkspaceTab();
  return tabs.map((tab) => ({
    id: tab,
    icon: NAVIGATION_TAB_ICONS[tab],
    label: m(WORKSPACE_TAB_LABELS[tab]),
    onPress: () => selectTab(tab),
  }));
}
