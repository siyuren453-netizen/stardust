import { maskAccountEmail } from "../../custom/guardAccountStatus";
import { useMailButlerUnreadCount } from "../../custom/useMailButlerBadge";
import Constants from "expo-constants";
import { openMobileReleaseNotes } from "../updates/mobileReleaseNotes";
import { HomeGlimmerQuotaSummary } from "../home/HomeGlimmerQuotaCard";
import { pushSettings } from "./push-settings";
import { useTabScreenActive } from "../../lib/useTabScreenActive";
import {
  navigationCustomizationAvailable,
  type NavigationTab,
  type SharedSlotTab,
  PRIMARY_TAB_COUNT,
} from "../layout/workspace/navigation-tab-order";
import {
  NAVIGATION_TAB_ICONS,
  WORKSPACE_TAB_LABELS,
  useWorkspaceNavigationTabs,
} from "../layout/workspace/navigation-tabs";
import { currentWorkspaceSelections } from "../layout/workspace/workspace-selection-store";
import { rememberedSettingsPage } from "../layout/workspace/workspace-tab-navigation";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { useWorkspaceScrollInsets } from "../layout/workspace/useWorkspaceScrollInsets";
import {
  ScreenScrollView as ScrollView,
  ScreenScrollViewBottomInset,
} from "../../components/ui/ScreenScrollView";
import { EmptyState } from "../../components/ui/EmptyState";
import { useAuth, useUser } from "@clerk/expo";
import { StackActions, useNavigation, useNavigationState } from "@react-navigation/native";
import { use, useSyncExternalStore, type ComponentProps } from "react";
import { View } from "react-native";

import { deriveProjectGroupLabel } from "@t3tools/client-runtime/state/project-grouping";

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
import { buildSettingsListSections, type SettingsSectionData } from "./SettingsRouteScreen.logic";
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
  return hasCloudPublicConfig() ? <ConfiguredSettingsRouteScreen /> : <SettingsList />;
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
          title={gt("Me", { $context: "personal settings tab" })}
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

type SettingsListSection = SettingsSectionData<SettingsListRow>;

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
    label: gt("Manage connections"),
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
  const accountLabel = !isLoaded
    ? gt("Checking")
    : !isSignedIn
      ? gt("Sign in")
      : (user?.primaryEmailAddress?.emailAddress ?? gt("Signed in"));

  return (
    <SettingsList
      account={{
        id: "account",
        icon: "person.crop.circle",
        label: gt("T3 Account"),
        value: maskAccountEmail(accountLabel),
        valuePosition: isSignedIn ? "below" : "trailing",
        disabled: !isLoaded,
        onPress: () => navigation.navigate("SettingsAuth"),
      }}
    />
  );
}

function SettingsList(props: { readonly account?: SettingsListRow }) {
  const gt = useGT();
  const m = useMessages();
  const isSidebar = use(SettingsSidebarContext) !== null;
  // UIKit's scroll-edge material takes the scroll view's own color; like the chat list, match
  // the sidebar's surface so the bar doesn't darken over content at rest.
  // Grouped cards only lift off the screen surface; the drawer is as dark as they are.
  const listSurface = isSidebar ? "bg-drawer" : "bg-screen";
  const scrollInsets = useWorkspaceScrollInsets();
  const workspace = useWorkspaceTabs();
  const query = workspace?.state.tabs.settings.query ?? "";
  const trimmedQuery = query.trim();
  const { enabled, shared, features } = useWorkspaceNavigationTabs();
  const overflowRows = useOverflowRows(enabled, trimmedQuery ? shared : []);
  const shortcuts = [
    useEnvironmentsRow(),
    usePhoneLocalControlRow(),
    ...(props.account ? [props.account] : []),
  ];
  const indexSections = useSettingsIndexSections(Boolean(trimmedQuery), features.issuesEnabled);
  const navigation = useNavigation();
  const { themeAppearance } = useAppearancePreferences();
  const screenActive = useTabScreenActive();
  const primaryTabs = enabled.slice(0, PRIMARY_TAB_COUNT);
  const selectTab = useSelectWorkspaceTab();
  const usageInBar = primaryTabs.includes("usage");
  const mailUnread = useMailButlerUnreadCount(screenActive && enabled.includes("mail"));
  const openUsage = () =>
    usageInBar ? selectTab("usage") : pushSettings(navigation, "SettingsUsage");
  const usageLabel = gt("Quota", { $context: "navigation tab, provider usage limits" });
  const sections = filterSettingsSections(
    buildSettingsListSections<SettingsListRow>({
      query: trimmedQuery,
      primaryTabs,
      connections: [
        ...shortcuts,
        {
          id: "aiGuard",
          icon: NAVIGATION_TAB_ICONS.aiGuard,
          label: gt("AI Guard"),
          onPress: () =>
            primaryTabs.includes("aiGuard")
              ? selectTab("aiGuard")
              : pushSettings(navigation, "SettingsGuard"),
        },
        {
          id: "SettingsUsage",
          icon: NAVIGATION_TAB_ICONS.usage,
          label: usageLabel,
          onPress: openUsage,
        },
        {
          id: "FileTransfer",
          icon: NAVIGATION_TAB_ICONS.fileTransfer,
          label: gt("File Transfer"),
          onPress: () =>
            primaryTabs.includes("fileTransfer")
              ? selectTab("fileTransfer")
              : navigation.navigate("FileTransfer"),
        },
        {
          id: "Mail",
          icon: NAVIGATION_TAB_ICONS.mail,
          label: gt("Mail", { $context: "navigation tab, mail client" }),
          value: mailUnread > 0 ? gt("{count} unread", { count: mailUnread }) : undefined,
          valuePosition: "below",
          onPress: () =>
            primaryTabs.includes("mail")
              ? selectTab("mail")
              : navigation.dispatch(StackActions.push("Mail")),
        },
        {
          id: "SystemMetrics",
          icon: NAVIGATION_TAB_ICONS.systemMetrics,
          label: gt("System Metrics"),
          onPress: () =>
            primaryTabs.includes("systemMetrics")
              ? selectTab("systemMetrics")
              : navigation.navigate("SystemMetrics"),
        },
      ],
      overflowRows,
      indexSections,
      titles: {
        computers: gt("Computers"),
        tools: gt("Tools"),
        accounts: gt("Accounts"),
        settings: gt("Settings"),
        about: gt("About"),
      },
    }),
    query,
    features,
    m,
  );
  const renderSection = (section: SettingsListSection) => (
    <SettingsSection
      key={section.showQuotaSummary ? "quota-summary" : section.rows[0]?.id}
      title={section.title}
      showDividers
    >
      {section.showQuotaSummary ? (
        <HomeGlimmerQuotaSummary
          accounts
          visible={screenActive}
          appearance={themeAppearance}
          selectedEnvironmentId={null}
          onOpenUsage={(environmentId) =>
            pushSettings(navigation, "SettingsUsage", { tab: "limits", environmentId })
          }
        />
      ) : null}
      {section.rows.map(({ id, ...row }) => (
        <SettingsRow key={id} {...row} />
      ))}
    </SettingsSection>
  );

  return (
    <ScreenScrollViewBottomInset value={0}>
      <ScrollView
        style={scrollInsets}
        contentInsetAdjustmentBehavior="never"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className={`flex-1 ${listSurface}`}
        contentContainerClassName="gap-4 px-4 pb-4 pt-2"
      >
        {sections.map(renderSection)}
        {sections.length === 0 ? (
          <View style={{ paddingHorizontal: 16, paddingTop: 24 }}>
            <EmptyState
              variant="plain"
              title={gt("No results")}
              detail={gt("No settings match “{query}”.", { query: trimmedQuery })}
              actionLabel={gt("Clear search")}
              onAction={() => workspace?.dispatch({ type: "query", tab: "settings", query: "" })}
            />
          </View>
        ) : null}
      </ScrollView>
    </ScreenScrollViewBottomInset>
  );
}

function useSettingsIndexSections(
  searching: boolean,
  issuesEnabled: boolean,
): SettingsListSection[] {
  const gt = useGT();
  const navigation = useNavigation();
  const { themeMode } = useAppearancePreferences();
  const appearanceValue =
    themeMode === "light" ? gt("Light") : themeMode === "dark" ? gt("Dark") : gt("System");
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
  return [
    {
      rows: [
        page("SettingsOrganization", "gearshape", gt("General")),
        page("SettingsNotifications", "bell.badge", gt("Notifications")),
        page("SettingsAppearance", "paintbrush", gt("Appearance"), {
          value: appearanceValue,
          valuePosition: "trailing",
        }),
        page("SettingsFollowUp", "bubble.left.and.bubble.right", gt("Chat")),
        ...(navigationCustomizationAvailable()
          ? [page("SettingsNavigation", "line.3.horizontal", gt("Navigation tabs"))]
          : []),
        page("SettingsKeyboard", "keyboard", gt("Keyboard")),
        page("SettingsVoice", "mic", gt("Voice")),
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
        page(
          "SettingsProjectOverview",
          "folder",
          gt("Projects"),
          selectedProjectKey !== null ? { value: projectLabel, valuePosition: "below" } : undefined,
        ),
        serverPage(
          "SettingsEnvironmentSourceControl",
          "arrow.triangle.branch",
          issuesEnabled ? gt("Source control & issues") : gt("Source control"),
        ),
        serverPage("SettingsWorktrees", "square.on.square", gt("Worktrees")),
        serverPage("SettingsEnvironmentMaintenance", "arrow.clockwise", gt("Maintenance")),
        page("SettingsClientStorage", "internaldrive", gt("Storage"), {
          value: searching ? gt("Session data management and cleanup") : undefined,
          valuePosition: "below",
        }),
        page("SettingsLabs", "flask", gt("Labs")),
        page("SettingsAbout", "info.circle", gt("Version"), {
          value: Constants.expoConfig?.version ?? "",
          valuePosition: "trailing",
        }),
        {
          id: "releaseNotes",
          icon: "doc.text",
          label: gt("Release notes"),
          onPress: openMobileReleaseNotes,
        },
        page("SettingsArchive", "archivebox", gt("Archive")),
      ],
    },
  ];
}

function useOverflowRows(
  enabled: readonly NavigationTab[],
  searchableTabs: readonly SharedSlotTab[],
): SettingsListRow[] {
  const m = useMessages();
  const tabs = [...new Set([...enabled.slice(PRIMARY_TAB_COUNT), ...searchableTabs])].filter(
    (tab) =>
      tab !== "aiGuard" &&
      tab !== "fileTransfer" &&
      tab !== "mail" &&
      tab !== "systemMetrics" &&
      tab !== "usage",
  );
  const selectTab = useSelectWorkspaceTab();
  return tabs.map((tab) => ({
    id: tab,
    icon: NAVIGATION_TAB_ICONS[tab],
    label: m(WORKSPACE_TAB_LABELS[tab]),
    onPress: () => selectTab(tab),
  }));
}
