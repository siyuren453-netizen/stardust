import { preferredMac } from "@t3tools/contracts";
import { uuidv4 } from "../../lib/uuid";
import { ThreadUndoNotice } from "./ThreadUndoNotice";
import { use } from "react";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { StackActions, useNavigation } from "@react-navigation/native";
import { useMemo, useState } from "react";
import { Platform } from "react-native";
import { useGT, useMessages } from "gt-react-native";

import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  MessageId,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";

import { makeQueuedMessageMetadata } from "../../lib/commandMetadata";
import {
  PHONE_LOCAL_ENVIRONMENT_ID,
  PHONE_LOCAL_PROJECT_ID,
} from "../../custom/phoneLocal/phoneLocalProjection";
import { preparePhoneLocalChatReady } from "../../custom/phoneLocal/phoneLocalQuickSetup";
import {
  isPhoneLocalWorkspaceReady,
  subscribePhoneLocalWorkspaceReady,
} from "../settings/components/PhoneLocalSetupCards";
import { useProjects } from "../../state/entities";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import { steadyNavigationThreadShellsAtom } from "../../state/threads";
import { useLaunchingThreads, usePendingNewTasks } from "../../state/use-pending-new-tasks";
import { useWorkspaceState } from "../../state/workspace";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import { shouldRestoreNativeSearch } from "../layout/workspace/workspace-tabs-state";
import { useDeviceType } from "../../native/native-layout-metrics";
import { isDuoDevice } from "../../lib/device-type";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { HomeScreen } from "./HomeScreen";
import { useHomeListOptions } from "./home-list-options";
import {
  runWhenHomeCovered,
  useAtomValueWhileVisible,
  useHomeRouteVisible,
} from "./home-route-visibility";
import {
  buildHomeProjectScopes,
  filterHomeThreadsByScope,
  isAssistantOwnedThread,
  resolveHomeAssistantChatTarget,
  resolveHomeProjectFilterScope,
  sortHomeProjectScopes,
} from "./homeThreadList";
import { usePendingTaskListActions } from "./usePendingTaskListActions";
import { useThreadListActions } from "./useThreadListActions";
import { usePrimaryWorkspaceTabs } from "../layout/workspace/navigation-tabs";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { pushSettings } from "../settings/push-settings";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { WorkspaceListEmptyDetail } from "../layout/workspace/WorkspaceListEmptyDetail";
import { WorkspaceListHeader } from "../layout/workspace/WorkspaceListHeader";
import {
  buildHomeListFilterMenuItems,
  homeListFilterEnvironments,
  homeListFilterProjects,
} from "./home-list-filter-menu";

export function HomeRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const nativePrimaryColumn = use(NativePrimaryColumnContext);
  const { layout, setPrimarySidebarSearchQuery, startNewTask } = useAdaptiveWorkspaceLayout();
  const { primarySidebarSearchQuery } = useWorkspacePaneState();
  const selectDetail = useSelectWorkspaceDetail();
  const projects = useProjects();
  // Stop rebuilding the streaming thread list while Thread covers Home.
  const visible = useHomeRouteVisible();
  const threads = useLaunchingThreads(
    useAtomValueWhileVisible(steadyNavigationThreadShellsAtom, visible),
  );
  const { environments: workspaceEnvironments, state: catalogState } = useWorkspaceState();
  const { savedConnectionsById } = useSavedRemoteConnections();
  const navigation = useNavigation();
  const selectTab = useSelectWorkspaceTab();
  const workspace = useWorkspaceTabs();
  const primaryTabs = usePrimaryWorkspaceTabs();
  const [localSearchQuery, setLocalSearchQuery] = useState("");
  const [androidSearchOpen, setAndroidSearchOpen] = useState(false);
  const deviceType = useDeviceType();
  const searchQuery =
    Platform.OS === "android"
      ? primarySidebarSearchQuery
      : (workspace?.state.tabs.threads.query ?? localSearchQuery);
  const searchActive =
    searchQuery.length > 0 ||
    (Platform.OS === "android"
      ? androidSearchOpen
      : workspace !== null &&
        shouldRestoreNativeSearch(
          workspace.state.tabs.threads,
          NATIVE_LIQUID_GLASS_SUPPORTED && isDuoDevice(deviceType),
        ));
  const setSearchQuery = (query: string) => {
    if (Platform.OS === "android") setPrimarySidebarSearchQuery(query);
    else if (workspace) workspace.dispatch({ type: "query", query, tab: "threads" });
    else setLocalSearchQuery(query);
  };
  // Split layouts keep the query; only the stacked layout opens the thread over the list.
  // Android's search field keeps its own open state, which a cleared query would leave open.
  const clearsSearchOnOpen = Platform.OS !== "android" && !layout.usesSplitView;
  const selectThreadRoute = (params: ReactNavigation.RootParamList["Thread"]) => {
    if (searchQuery !== "" && clearsSearchOnOpen && workspace)
      runWhenHomeCovered(() => workspace.cancelSearch("threads"));
    selectDetail({ name: "Thread", params });
  };
  const handleSelectAssistantThread = (thread: EnvironmentThreadShell) => {
    if (searchQuery !== "" && clearsSearchOnOpen && workspace) {
      runWhenHomeCovered(() => workspace.cancelSearch("threads"));
    }
    const target = resolveHomeAssistantChatTarget(thread, threads);
    navigation.dispatch(
      StackActions.push("AssistantChat", {
        environmentId: target.environmentId,
        assistantThreadId: target.assistantThreadId,
        conversationThreadId: target.conversationThreadId,
        name: target.name,
        role: target.role,
        ...(target.preset !== undefined ? { preset: target.preset } : {}),
        isButler: target.isButler,
      }),
    );
  };
  const handleSelectThread = (thread: EnvironmentThreadShell) => {
    if (isAssistantOwnedThread(thread)) {
      handleSelectAssistantThread(thread);
      return;
    }
    selectThreadRoute({ environmentId: String(thread.environmentId), threadId: String(thread.id) });
  };
  const handleQuickReplyThread = async (thread: EnvironmentThreadShell, text: string) => {
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      return;
    }
    const metadata = makeQueuedMessageMetadata();
    await enqueueThreadOutboxMessage({
      environmentId: thread.environmentId,
      threadId: thread.id,
      messageId: MessageId.make(metadata.messageId),
      commandId: CommandId.make(metadata.commandId),
      text: trimmed,
      attachments: [],
      modelSelection: thread.modelSelection,
      runtimeMode: thread.runtimeMode,
      interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
      dispatchMode: "steer",
      createdAt: metadata.createdAt,
    });
  };
  const handleOpenArchivedThread = (ref: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  }) => {
    selectThreadRoute({
      environmentId: String(ref.environmentId),
      threadId: String(ref.threadId),
    });
  };
  const handleOpenArchive = () => pushSettings(navigation, "SettingsArchive");
  const handleNewThreadOnBranch = (thread: EnvironmentThreadShell) => {
    selectThreadRoute({
      draft: {
        requestId: uuidv4(),
        environmentId: String(thread.environmentId),
        projectId: String(thread.projectId),
        branch: thread.branch,
        worktreePath: thread.worktreePath,
      },
    });
  };

  const {
    archiveThread,
    confirmDeleteThread,
    settleThread,
    snoozeThread,
    unsnoozeThread,
    pinThread,
    unpinThread,
    setThreadAutoSettle,
    moveThread,
    renameThread,
    regenerateThreadTitle,
    unsettleThread,
  } = useThreadListActions();
  const pendingTasks = usePendingNewTasks();
  const { openPendingTask, confirmDeletePendingTask } =
    usePendingTaskListActions(selectThreadRoute);
  const environments = homeListFilterEnvironments(workspaceEnvironments);
  const pairedEnvironments = useMemo(
    () => homeListFilterEnvironments(workspaceEnvironments, { includeDisabled: true }),
    [workspaceEnvironments],
  );
  const availableEnvironmentIds = useMemo(
    () => new Set(pairedEnvironments.map((environment) => environment.environmentId)),
    [pairedEnvironments],
  );
  const {
    options: listOptions,
    setSelectedEnvironmentId,
    setSelectedProjectKey,
  } = useHomeListOptions(
    availableEnvironmentIds,
    preferredMac(workspaceEnvironments)?.environmentId,
  );
  const selectedEnvironmentId = listOptions.selectedEnvironmentId;
  const projectScopes = useMemo(
    () =>
      buildHomeProjectScopes(
        {
          projects,
          environmentId: selectedEnvironmentId,
          projectGroupingMode: listOptions.projectGroupingMode,
        },
        m,
      ),
    [listOptions.projectGroupingMode, projects, selectedEnvironmentId, m],
  );
  const sessionThreads = useMemo(() => filterHomeThreadsByScope(threads, "sessions"), [threads]);
  const projectFilterOptions = useMemo(
    () =>
      homeListFilterProjects(
        sortHomeProjectScopes({
          scopes: projectScopes,
          threads: sessionThreads,
          pendingTasks,
          projectSortOrder: listOptions.projectSortOrder,
        }),
        pairedEnvironments,
        m,
      ),
    [
      projectScopes,
      sessionThreads,
      pendingTasks,
      listOptions.projectSortOrder,
      pairedEnvironments,
      m,
    ],
  );
  const selectedProjectScope = resolveHomeProjectFilterScope(projectScopes, projects, listOptions);
  const selectedProjectKey = selectedProjectScope?.key ?? null;
  const handleOpenAssistants = () => {
    if (workspace !== null) {
      selectTab("assistants");
      return;
    }
    navigation.navigate(
      "AssistantHub",
      selectedEnvironmentId ? { environmentId: String(selectedEnvironmentId) } : undefined,
    );
  };
  const handleOpenFileTransfer = () => {
    if (workspace !== null && primaryTabs.includes("fileTransfer")) {
      selectTab("fileTransfer");
      return;
    }
    navigation.navigate(
      "FileTransfer",
      selectedEnvironmentId ? { environmentId: String(selectedEnvironmentId) } : undefined,
    );
  };
  const handleOpenPhoneLocalControl = () => pushSettings(navigation, "SettingsPhoneLocalControl");
  const handleStartPhoneLocalChat = () => {
    void preparePhoneLocalChatReady({
      isReady: isPhoneLocalWorkspaceReady,
      subscribeReady: subscribePhoneLocalWorkspaceReady,
      timeoutMs: 400,
    }).then(() => {
      selectThreadRoute({
        draft: {
          requestId: uuidv4(),
          environmentId: String(PHONE_LOCAL_ENVIRONMENT_ID),
          projectId: String(PHONE_LOCAL_PROJECT_ID),
          title: gt("Phone Local"),
        },
      });
    });
  };

  if (layout.usesSplitView && !nativePrimaryColumn) {
    return (
      <WorkspaceListEmptyDetail
        hasConnections={catalogState.hasConnections}
        onAddConnection={() => pushSettings(navigation, "SettingsEnvironmentNew")}
        onStartNewTask={startNewTask}
      />
    );
  }

  const filterItems = buildHomeListFilterMenuItems(
    {
      environments,
      projects: projectFilterOptions,
      selectedEnvironmentId,
      selectedProjectKey,
      onEnvironmentChange: setSelectedEnvironmentId,
      onProjectChange: setSelectedProjectKey,
    },
    m,
  );

  return (
    <>
      <WorkspaceListHeader
        onStartNewTask={startNewTask}
        onOpenEnvironments={() => pushSettings(navigation, "SettingsEnvironments")}
        {...(!primaryTabs.includes("fileTransfer") && {
          onOpenFileTransfer: handleOpenFileTransfer,
        })}
        search={{
          value: searchQuery,
          active: searchActive,
          onActiveChange: setAndroidSearchOpen,
          onChangeText: setSearchQuery,
          placeholder: gt("Search", { $context: "search field placeholder" }),
          accessibilityLabel: gt("Search threads"),
        }}
        filter={{
          customized: selectedEnvironmentId !== null || selectedProjectKey !== null,
          items: filterItems,
        }}
      />

      <HomeScreen
        catalogState={catalogState}
        environments={environments}
        pairedEnvironments={pairedEnvironments}
        onAddConnection={() => pushSettings(navigation, "SettingsEnvironmentNew")}
        onOpenEnvironments={() => pushSettings(navigation, "SettingsEnvironments")}
        onOpenUsage={(environmentId) => {
          if (workspace !== null && primaryTabs.includes("usage")) {
            selectTab("usage");
          } else {
            pushSettings(navigation, "SettingsUsage", { tab: "limits", environmentId });
          }
        }}
        onOpenFileTransfer={handleOpenFileTransfer}
        onOpenAssistants={handleOpenAssistants}
        onOpenPhoneLocalControl={handleOpenPhoneLocalControl}
        onStartPhoneLocalChat={handleStartPhoneLocalChat}
        onArchiveThread={archiveThread}
        onDeleteThread={confirmDeleteThread}
        onSettleThread={settleThread}
        onSnoozeThread={snoozeThread}
        onUnsnoozeThread={unsnoozeThread}
        onUnsettleThread={unsettleThread}
        onPinThread={pinThread}
        onUnpinThread={unpinThread}
        onSetThreadAutoSettle={setThreadAutoSettle}
        onMoveThread={moveThread}
        onRenameThread={renameThread}
        onRegenerateThreadTitle={regenerateThreadTitle}
        onEnvironmentChange={setSelectedEnvironmentId}
        onProjectChange={setSelectedProjectKey}
        onOpenSettings={() => selectTab("settings")}
        onSearchQueryChange={setSearchQuery}
        onSelectThread={handleSelectThread}
        onSelectPendingTask={openPendingTask}
        onDeletePendingTask={confirmDeletePendingTask}
        onNewThreadOnBranch={handleNewThreadOnBranch}
        onNewThreadInProject={(project) => {
          selectThreadRoute({
            draft: {
              requestId: uuidv4(),
              environmentId: String(project.environmentId),
              projectId: String(project.id),
              title: project.title,
            },
          });
        }}
        onStartNewTask={startNewTask}
        onQuickReplyThread={handleQuickReplyThread}
        onOpenArchivedThread={handleOpenArchivedThread}
        onOpenArchive={handleOpenArchive}
        pendingTasks={pendingTasks}
        filterProjects={projectFilterOptions}
        projects={projects}
        sessionThreads={sessionThreads}
        savedConnectionsById={savedConnectionsById}
        searchQuery={searchQuery}
        searchActive={searchActive}
        selectedEnvironmentId={selectedEnvironmentId}
        selectedProjectScope={selectedProjectScope}
        threads={threads}
        visible={visible}
      />
      <ThreadUndoNotice visible={visible} />
    </>
  );
}
