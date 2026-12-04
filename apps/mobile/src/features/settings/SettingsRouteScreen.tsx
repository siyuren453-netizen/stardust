import { AppText as Text } from "../../components/ui/AppText";
import { HomeGlimmerQuotaSummary } from "../home/HomeGlimmerQuotaCard";
import { openSettings } from "./settings-navigation";
import { useIsFocused } from "@react-navigation/native";
import {
  navigationCustomizationAvailable,
  overflowNavigationTabs,
} from "../layout/workspace/navigation-tab-order";
import {
  NAVIGATION_TAB_ICONS,
  WORKSPACE_TAB_LABELS,
  useNavigationTabOrder,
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
import { use, type ComponentProps } from "react";
import { Platform, View } from "react-native";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { deriveProjectGroupLabel } from "@t3tools/client-runtime/state/project-grouping";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { isChineseLocale } from "../../custom/codexQuotaPool";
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
  const { themeId } = useAppearancePreferences();
  const isRainyWindow = !props.sidebar && themeId === "rainy-window";
  const { availableTargets, selectedIds, selectedProjectKey } = useSettingsEnvironmentFilter();
  const showEnvironmentFilter =
    availableTargets.length > 1 || selectedIds !== null || selectedProjectKey !== null;
  const environmentMenu = useSettingsEnvironmentMenu();
  return (
    <SettingsSidebarContext value={props.sidebar ? { selected: props.selected } : null}>
      <View className={isRainyWindow ? "flex-1 bg-transparent" : "flex-1 bg-screen"}>
        <SettingsScreen
          title={workspace && !props.sidebar ? "" : gt("Settings")}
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
  const { themeId } = useAppearancePreferences();
  const isRainyWindow = !isSidebar && themeId === "rainy-window";
  // UIKit's scroll-edge material takes the scroll view's own color; like the chat list, match
  // the sidebar's surface so the bar doesn't darken over content at rest.
  // Grouped cards only lift off the screen surface; the drawer is as dark as they are.
  const listSurface = isSidebar ? "bg-drawer" : isRainyWindow ? "bg-transparent" : "bg-screen";
  const insets = useSafeAreaInsets();
  // UIKit insets the scroll view by its column's safe area, which this context can report as 0.
  const bottomSafeArea = useNativeColumnLayoutMetrics()?.safeArea.bottom ?? insets.bottom;
  const workspace = useWorkspaceTabs();
  const query = workspace?.state.tabs.settings.query ?? "";
  const overflowRows = useOverflowRows();
  const indexSections = useSettingsIndexSections();
  const navigation = useNavigation();
  const { themeAppearance } = useAppearancePreferences();
  const focused = useIsFocused();
  const toolIds = ["FileTransfer", "SettingsScheduledTasks", "SettingsAppearance"];
  const rows = [...props.connections, ...indexSections.flatMap((section) => section.rows)];
  const tools = toolIds.flatMap((id) => rows.filter((row) => row.id === id));
  const sections = filterSettingsSections(
    [
      { title: gt("Tools and settings"), rows: tools },
      ...(overflowRows.length ? [{ title: gt("Workspace"), rows: overflowRows }] : []),
      {
        title: gt("Connections"),
        rows: props.connections.filter(
          (row) => !toolIds.includes(row.id) && row.id !== "SettingsEnvironments",
        ),
      },
      ...indexSections.map((section) => ({
        ...section,
        rows: section.rows.filter((row) => !toolIds.includes(row.id)),
      })),
    ].filter((section) => section.rows.length),
    query,
    m,
  );
  return (
    <View collapsable={false} className="flex-1">
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className={`flex-1 ${listSurface}`}
        contentContainerClassName={isRainyWindow ? undefined : "gap-5 px-4 pt-4"}
        contentContainerStyle={{
          ...(isRainyWindow ? { paddingTop: 6 } : null),
          // Keeps the final rows cleanly above the floating tab bar, search field, and keyboard.
          paddingBottom:
            Platform.OS === "ios"
              ? Math.max(
                  Math.max(bottomSafeArea, 18) + 56,
                  (workspace?.bottomClearance ?? 0) + 48,
                ) - bottomSafeArea
              : Math.max(Math.max(insets.bottom, 18) + 48, (workspace?.bottomClearance ?? 0) + 48),
        }}
      >
        {!query && (
          <>
            <Text accessibilityRole="header" className="font-t3-bold text-[30px] text-foreground">
              {gt("More")}
            </Text>
            <SettingsSection>
              {props.connections
                .filter((row) => row.id === "SettingsEnvironments")
                .map(({ id, ...row }) => (
                  <SettingsRow key={id} {...row} />
                ))}
            </SettingsSection>
            <View className="gap-1.5">
              <Text className="px-1.5 font-t3-semibold text-sm text-foreground-secondary">
                {gt("Accounts and quota")}
              </Text>
              <HomeGlimmerQuotaSummary
                accounts
                visible={focused}
                appearance={themeAppearance}
                selectedEnvironmentId={null}
                onOpenUsage={() => openSettings(navigation, "SettingsProviderAccounts")}
              />
            </View>
          </>
        )}
        {sections.length ? (
          sections.map((section, index) => (
            <SettingsSection
              key={section.title ?? `untitled-${index}`}
              title={section.title}
              edgeToEdge={isRainyWindow}
              showDividers
              dividerInsetLeft={isRainyWindow ? 53 : 62}
            >
              {section.rows.map(({ id, ...row }) => (
                <SettingsRow key={id} {...row} />
              ))}
            </SettingsSection>
          ))
        ) : (
          <View style={isRainyWindow ? { paddingHorizontal: 16, paddingTop: 24 } : undefined}>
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
        ...(navigationCustomizationAvailable()
          ? [page("SettingsNavigation", "line.3.horizontal", gt("Navigation tabs"))]
          : []),
        page("SettingsKeyboard", "keyboard", gt("Keyboard")),
        page("SettingsVoice", "mic", gt("Voice")),
      ],
    },
    {
      title: gt("Agents"),
      rows: [
        serverPage("SettingsProviderAccounts", "person.crop.circle", gt("Providers")),
        serverPage(
          "SettingsQuotaPool",
          "bolt.horizontal.circle",
          gt("Smart Quota Pool & Fallback"),
        ),
        serverPage("SettingsThreads", "text.bubble", gt("Threads")),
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
        page("SettingsClientStorage", "internaldrive", "存储", {
          value: "会话数据管理与清理",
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
    (tab) => tab !== "fileTransfer" && tab !== "systemMetrics",
  );
  const selectTab = useSelectWorkspaceTab();
  return tabs.map((tab) => ({
    id: tab,
    icon: NAVIGATION_TAB_ICONS[tab],
    label: m(WORKSPACE_TAB_LABELS[tab]),
    onPress: () => selectTab(tab),
  }));
}
