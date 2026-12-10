import { WorkspacePageBar } from "../layout/workspace/WorkspacePageBar";
import { useMobileBotClient, useMobileBotDirectory } from "../../custom/use-mobile-bots";
import { AssistantHubBotSheets } from "./AssistantHubBotSheets";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { useGT } from "gt-react-native";
import { AssistantConversationSheet } from "./AssistantConversationSheet";
import { useDiscussionRooms, watchDiscussionRooms } from "./room-store";

import { type EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  EnvironmentId,
  isPhoneLocalEnvironmentId,
  ThreadId,
  type AssistantPreset,
  type ScopedThreadRef,
} from "@t3tools/contracts";

import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import * as Option from "effect/Option";
import * as Haptics from "expo-haptics";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { BackHandler, Keyboard, Platform, Pressable, ScrollView, View } from "react-native";
import { useKeyboardState, useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import { useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";

import {
  AssistantHubPanel,
  type CreateAssistantPayload,
  type OpenAssistantPayload,
  type OpenDelegatedTaskPayload,
} from "../../custom/AssistantHubPanel";
import {
  buildAssistantConversationItems,
  buildMobileAssistantCards,
  collectMobileAssistantFamilyRoots,
  resolveFallbackConversationId,
  type AssistantConversationItem,
  type AssistantConversationStatus,
} from "../../custom/assistantProfiles";
import { resolveCustomServerConnectionFromPrepared } from "../../custom/customHttp";
import {
  pushMobileAssistantReadWatermarks,
  recordMobileAssistantVisits,
  syncMobileAssistantReadWatermarks,
  useMobileAssistantVisits,
} from "../../custom/personalSyncClient";
import { m } from "../../i18n/messages";
import { useNowMinuteMs } from "../../lib/clock";
import { useTabScreenActive } from "../../lib/useTabScreenActive";
import { uuidv4 } from "../../lib/uuid";

import { appAtomRegistry } from "../../state/atom-registry";
import { useProjects, useServerConfigs, useThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { RainyWindowBackground } from "../threads/RainyWindowBackground";
import { projectEnvironment } from "../../state/projects";
import {
  environmentSession,
  useEnvironmentScopeDenied,
  usePreparedConnection,
} from "../../state/session";
import {
  startOpeningEnvironmentThread,
  threadEnvironment,
  threadFamilies,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { DrawerMenuButton } from "../layout/workspace/WorkspaceDrawerContext";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { scheduledTaskDefaultModel } from "../settings/scheduledTaskDraft";

import { AssistantConversationView } from "./AssistantConversationView";
import { AssistantActionsMenu, AssistantPresetPicker } from "./AssistantHubMenus";
import {
  buildAssistantCardMenu,
  buildAssistantHubLookupMaps,
  formatPreparedConnectionKey,
  resolveActiveAssistantEnvironment,
  resolveAssistantComposerClosedBottomPad,
  resolveAssistantHubSheetAppearance,
} from "./assistantHubWorkspaceLogic";
import {
  resolveConversationHistoryIcon,
  useAssistantConversation,
  type MobileAssistantConversationViewProps,
} from "./use-assistant-conversation";

export {
  ASSISTANT_CHAT_STICKY_BOTTOM_THRESHOLD_PX,
  countCrossProjectBoardStatuses,
  formatAssistantUserMessageMarkdown,
  getButlerHeroTonePalette,
  isAssistantScrollNearBottom,
  resolveAssistantComposerClosedBottomPad,
  resolveAssistantComposerDispatchMode,
  resolveAssistantComposerPaddingBottom,
  resolveAssistantRuntimeStatus,
  resolveAssistantStickToBottom,
  resolveButlerHeroPresentation,
  resolveButlerRunningStartedAtMs,
  selectAssistantChatBubbles,
  selectAssistantPendingSubagentTasks,
  shouldRunAssistantElapsedClock,
  type ActiveMobileAssistantChat,
  type AssistantFollowUpMode,
  type AssistantPendingSubagentTask,
  type AssistantRuntimeStatusInput,
  type AssistantRuntimeStatusPresentation,
  type AssistantScrollMetrics,
  type ButlerHeroPresentation,
  type ButlerHeroPresentationInput,
  type ButlerHeroStatusTone,
  type ButlerHeroTonePalette,
  type MobileChatBubbleEntry,
} from "./assistantHubWorkspaceLogic";

export {
  buildAssistantConversationItems,
  resolveFallbackConversationId,
  type AssistantConversationItem,
  type AssistantConversationStatus,
};

function markAssistantVisited(environmentId: EnvironmentId, threadIds: readonly string[]) {
  const { changedWatermarks } = recordMobileAssistantVisits(
    environmentId,
    threadIds,
    new Date().toISOString(),
  );
  if (Object.keys(changedWatermarks).length === 0 || isPhoneLocalEnvironmentId(environmentId)) {
    return;
  }
  const targetPrepared = Option.getOrNull(
    appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
  );
  const targetConnection = resolveCustomServerConnectionFromPrepared(targetPrepared);
  if (targetConnection) {
    void pushMobileAssistantReadWatermarks({
      connection: targetConnection,
      watermarks: changedWatermarks,
    });
  }
}

export function MobileAssistantConversationView(props: MobileAssistantConversationViewProps) {
  const { onBack } = props;
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const navigation = useNavigation();
  const switchAssistantConversation = (conversationThreadId: string) => {
    if (conversationThreadId === props.chat.conversationThreadId) return;
    const { environmentId, assistantThreadId } = props.chat;
    Keyboard.dismiss();
    markAssistantVisited(environmentId, [assistantThreadId, conversationThreadId]);
    startOpeningEnvironmentThread(environmentId, ThreadId.make(conversationThreadId));
    navigation.setParams({ conversationThreadId });
  };
  const conversation = useAssistantConversation(
    props.mode === "route"
      ? { ...props, onSwitchConversation: switchAssistantConversation }
      : props,
    isFocused,
  );
  const { pendingScrollFrameRef, stickToBottomRef, scheduleScrollToBottom } = conversation.scroll;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels any pending auto-scroll animation frame when losing focus or unmounting
  useEffect(() => {
    const frameRef = pendingScrollFrameRef;
    if (!isFocused && frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    return () => {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    };
  }, [isFocused, pendingScrollFrameRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- maps Android hardware back only when rendered inline without a native stack route
  useEffect(() => {
    if (Platform.OS !== "android" || props.mode !== "workspace") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, props.mode]);

  const liveKeyboardHeight = useKeyboardState((keyboard) => keyboard.height);
  const composerBottomPad = resolveAssistantComposerClosedBottomPad({
    mode: props.mode,
    bottomInset: insets.bottom,
    workspaceBottomClearance: props.bottomClearance,
    liveKeyboardHeight,
  });
  const { height: keyboardTranslation, progress: keyboardProgress } =
    useReanimatedKeyboardAnimation();
  const composerContainerStyle = useAnimatedStyle(() => {
    const keyboardHeight = Math.max(0, -keyboardTranslation.value);
    const progress = Math.max(0, Math.min(1, keyboardProgress.value));
    if (keyboardHeight <= 0 || progress <= 0) {
      return { paddingBottom: composerBottomPad };
    }
    const openKeyboardPad = keyboardHeight + 8;
    return {
      paddingBottom: Math.round(composerBottomPad * (1 - progress) + openKeyboardPad * progress),
    };
  });
  const handleKeyboardShow = useEffectEvent(() => {
    if (stickToBottomRef.current) {
      scheduleScrollToBottom(true);
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps latest assistant messages above the keyboard when it opens
  useEffect(() => {
    const eventName = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const sub = Keyboard.addListener(eventName, () => {
      handleKeyboardShow();
    });
    return () => sub.remove();
  }, []);

  return (
    <AssistantConversationView
      view={props}
      conversation={conversation}
      composerContainerStyle={composerContainerStyle}
    />
  );
}

export interface AssistantHubWorkspaceViewProps {
  readonly mode: "workspace" | "route";
  readonly initialEnvironmentId?: EnvironmentId | null | undefined;
  readonly onBack?: (() => void) | undefined;
}

export function AssistantHubWorkspaceView(props: AssistantHubWorkspaceViewProps) {
  const gt = useGT();

  const navigation = useNavigation();
  const screenActive = useTabScreenActive();
  const { layout } = useAdaptiveWorkspaceLayout();
  const selectDetail = useSelectWorkspaceDetail();
  const workspace = useWorkspaceTabs();
  const insets = useSafeAreaInsets();
  const { themeId, themeAppearance, themeVariables } = useAppearancePreferences();
  const { environments } = useEnvironments();
  const serverConfigs = useServerConfigs();
  const threads = useThreadShells();
  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const createThread = useAtomCommand(threadEnvironment.create, { reportFailure: false });
  const deleteThread = useAtomCommand(threadEnvironment.delete, { reportFailure: false });

  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(
    () => props.initialEnvironmentId ?? null,
  );
  const [botSheet, setBotSheet] = useState<"templates" | "import" | null>(null);
  const [creatingPreset, setCreatingPreset] = useState<AssistantPreset | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [presetPickerOpen, setPresetPickerOpen] = useState(false);
  const [historySheetTarget, setHistorySheetTarget] = useState<{
    readonly environmentId: EnvironmentId;
    readonly assistantThreadId: string;
  } | null>(null);
  const [historySheetOpenedAtMs, setHistorySheetOpenedAtMs] = useState(() => Date.now());
  const [startingHubConversation, setStartingHubConversation] = useState(false);
  const [deletingHubConversationId, setDeletingHubConversationId] = useState<string | null>(null);
  const [androidLongPressPayload, setAndroidLongPressPayload] =
    useState<OpenAssistantPayload<EnvironmentThreadShell> | null>(null);
  const localVisitsByKey = useMobileAssistantVisits();
  const nowMs = useNowMinuteMs(screenActive);
  const prevResumeActiveRef = useRef(screenActive);

  const isRainyWindow = themeId === "rainy-window";
  const { depthTokens, activeAccentColor, presetSheetStyle, presetScrimColor } =
    resolveAssistantHubSheetAppearance({
      appearance: themeAppearance,
      isRainyWindow,
      themeVariables,
    });

  const hostEnvironments = environments.filter(
    (entry) => !isPhoneLocalEnvironmentId(entry.environmentId),
  );
  const activeEnvironment = resolveActiveAssistantEnvironment(
    hostEnvironments,
    selectedEnvironmentId,
  );
  const activeEnvironmentId = activeEnvironment?.environmentId ?? null;
  const botClient = useMobileBotClient(activeEnvironmentId);
  const bots = useMobileBotDirectory(botClient, screenActive);
  const botWriteDenied = useEnvironmentScopeDenied(
    activeEnvironmentId,
    AuthOrchestrationOperateScope,
  );
  const activePreparedOption = usePreparedConnection(activeEnvironmentId);
  const activeCustomConnectionKey = formatPreparedConnectionKey(
    Option.getOrNull(activePreparedOption),
  );

  const hubSnapshot = buildMobileAssistantCards({
    threads,
    environmentId: activeEnvironmentId,
    localVisitsByKey,
    includeUninstalledPresets: true,
  });
  const familyRootsKey = JSON.stringify(collectMobileAssistantFamilyRoots(hubSnapshot.groups));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs persisted assistant read watermarks bidirectionally with /api/custom/personal-sync when focused and connected
  useEffect(() => {
    if (
      !screenActive ||
      !activeEnvironmentId ||
      isPhoneLocalEnvironmentId(activeEnvironmentId) ||
      !activeCustomConnectionKey
    ) {
      return;
    }
    const prepared = Option.getOrNull(
      appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(activeEnvironmentId)),
    );
    const connection = resolveCustomServerConnectionFromPrepared(prepared);
    if (!connection) return;
    const controller = new AbortController();
    void syncMobileAssistantReadWatermarks({
      connection,
      environmentId: activeEnvironmentId,
      signal: controller.signal,
    });
    const release = watchDiscussionRooms(activeEnvironmentId, connection);
    return () => {
      release();
      controller.abort();
    };
  }, [activeCustomConnectionKey, activeEnvironmentId, screenActive]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts assistant and conversation thread families so delegated child tasks stay hydrated on mobile
  useEffect(() => {
    if (!screenActive) return;
    const roots = JSON.parse(familyRootsKey) as ScopedThreadRef[];
    if (roots.length === 0) return;
    const releases = roots.map((ref) =>
      threadFamilies.mount(appAtomRegistry, ref.environmentId, ref.threadId),
    );
    return () => {
      for (const release of releases) release();
    };
  }, [familyRootsKey, screenActive]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes assistant delegated task families whenever this view gains focus or returns to foreground
  useEffect(() => {
    const activeNow = screenActive;
    const wasActive = prevResumeActiveRef.current;
    prevResumeActiveRef.current = activeNow;
    if (!activeNow || wasActive) return;
    const roots = JSON.parse(familyRootsKey) as ScopedThreadRef[];
    for (const ref of roots) {
      threadFamilies.refresh(appAtomRegistry, ref.environmentId, ref.threadId);
    }
  }, [familyRootsKey, screenActive]);

  const openFullThread = (environmentId: EnvironmentId, threadId: string) => {
    Keyboard.dismiss();
    markAssistantVisited(environmentId, [threadId]);
    startOpeningEnvironmentThread(environmentId, ThreadId.make(threadId));
    if (props.mode === "workspace" || layout.usesSplitView) {
      selectDetail({
        name: "Thread",
        params: {
          environmentId: String(environmentId),
          threadId,
        },
      });
      return;
    }
    navigation.dispatch(
      StackActions.push("Thread", {
        environmentId: String(environmentId),
        threadId,
      }),
    );
  };

  const openAssistantChat = (
    environmentId: EnvironmentId,
    assistantThreadId: string,
    conversationThreadId: string,
  ) => {
    Keyboard.dismiss();
    markAssistantVisited(environmentId, [assistantThreadId, conversationThreadId]);
    startOpeningEnvironmentThread(environmentId, ThreadId.make(conversationThreadId));
    navigation.dispatch(
      StackActions.push("AssistantChat", {
        environmentId: String(environmentId),
        assistantThreadId,
        conversationThreadId,
      }),
    );
  };

  const handleOpenAssistant = (payload: OpenAssistantPayload) => {
    openAssistantChat(payload.environmentId, payload.threadId, payload.latestConversationId);
  };

  const historySheetOperateDenied = useEnvironmentScopeDenied(
    historySheetTarget?.environmentId ?? activeEnvironmentId,
    AuthOrchestrationOperateScope,
  );
  const historySheetAssistant =
    historySheetTarget !== null
      ? (threads.find(
          (shell) =>
            shell.environmentId === historySheetTarget.environmentId &&
            String(shell.id) === historySheetTarget.assistantThreadId &&
            shell.deletedAt == null,
        ) ?? null)
      : null;
  const historySheetConversations =
    historySheetTarget !== null
      ? buildAssistantConversationItems({
          threads,
          environmentId: historySheetTarget.environmentId,
          assistantThreadId: historySheetTarget.assistantThreadId,
          assistantName: historySheetAssistant?.title,
          nowMs: historySheetOpenedAtMs,
        })
      : [];

  const openAssistantHistorySheet = (environmentId: EnvironmentId, assistantThreadId: string) => {
    setHistorySheetOpenedAtMs(Date.now());
    setHistorySheetTarget({ environmentId, assistantThreadId });
  };

  const handleStartNewAssistantConversation = async (assistant: EnvironmentThreadShell) => {
    if (startingHubConversation) return;
    const nextThreadId = ThreadId.make(uuidv4());
    setStartingHubConversation(true);
    const result = await createThread({
      environmentId: assistant.environmentId,
      input: {
        creationSource: "mobile",
        threadId: nextThreadId,
        projectId: assistant.projectId,
        title: assistant.title,
        assistantConversationOf: assistant.id,
        modelSelection: assistant.modelSelection,
        runtimeMode: assistant.runtimeMode,
        interactionMode: assistant.interactionMode,
        branch: null,
        worktreePath: null,
      },
    });
    setStartingHubConversation(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        Dialog.alert(
          gt("Could not start a conversation"),
          errorDisplayMessage(error, m) ?? gt("Try again in a moment."),
        );
      }
      return;
    }
    setHistorySheetTarget(null);
    openAssistantChat(assistant.environmentId, String(assistant.id), String(nextThreadId));
  };

  const handleDeleteHubConversation = (item: AssistantConversationItem) => {
    if (
      !historySheetTarget ||
      historySheetOperateDenied ||
      item.isRoot ||
      item.id === historySheetTarget.assistantThreadId ||
      deletingHubConversationId !== null
    ) {
      return;
    }
    const targetEnvironmentId = historySheetTarget.environmentId;
    Dialog.confirm({
      title: gt("Delete conversation {title}?", { title: item.title || gt("Conversation") }),
      message: gt(
        "This permanently deletes this conversation. Other conversations and the assistant are kept.",
      ),
      confirmText: gt("Delete conversation"),
      destructive: true,
      onConfirm: () => {
        void (async () => {
          setDeletingHubConversationId(item.id);
          const result = await deleteThread({
            environmentId: targetEnvironmentId,
            input: { threadId: ThreadId.make(item.id) },
          });
          setDeletingHubConversationId((current) => (current === item.id ? null : current));
          if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
            const error = squashAtomCommandFailure(result);
            Dialog.alert(
              gt("Could not delete the conversation"),
              errorDisplayMessage(error, m) ?? gt("Try again in a moment."),
            );
          }
        })();
      },
    });
  };

  const handleDeleteAssistantFromHub = (assistant: EnvironmentThreadShell) => {
    const isButler = assistant.assistantProfile?.kind === "butler";
    Dialog.confirm({
      title: isButler
        ? gt("Delete butler {name}?", { name: assistant.title })
        : gt("Delete assistant {name}?", { name: assistant.title }),
      message: gt("This permanently deletes the assistant and its conversation history."),
      confirmText: gt("Delete assistant"),
      destructive: true,
      onConfirm: () => {
        void (async () => {
          const relatedConversationIds = threads
            .filter(
              (shell) =>
                shell.environmentId === assistant.environmentId &&
                shell.deletedAt == null &&
                shell.assistantConversationOf === assistant.id &&
                shell.id !== assistant.id,
            )
            .map((shell) => shell.id);
          for (const convId of relatedConversationIds) {
            await deleteThread({
              environmentId: assistant.environmentId,
              input: { threadId: convId },
            });
          }
          const result = await deleteThread({
            environmentId: assistant.environmentId,
            input: { threadId: assistant.id },
          });
          if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
            const error = squashAtomCommandFailure(result);
            Dialog.alert(
              gt("Could not delete the assistant"),
              errorDisplayMessage(error, m) ?? gt("Try again in a moment."),
            );
          }
        })();
      },
    });
  };

  const buildLongPressOptions = (
    payload: OpenAssistantPayload<EnvironmentThreadShell>,
    assistantThreads: readonly EnvironmentThreadShell[],
  ) => {
    const assistantConversations = buildAssistantConversationItems({
      threads: assistantThreads,
      environmentId: payload.environmentId,
      assistantThreadId: payload.threadId,
      assistantName: payload.assistant.title,
      nowMs,
    });
    return [
      ...(assistantConversations.length > 1
        ? [
            {
              id: "switch-conversation",
              label: gt("Switch conversation ({count})", { count: assistantConversations.length }),
              icon: resolveConversationHistoryIcon(),
              onPress: () => openAssistantHistorySheet(payload.environmentId, payload.threadId),
            },
          ]
        : []),
      {
        id: "open-full-thread",
        label: gt("Open in full workspace"),
        icon: "arrow.up.right" as AppSymbolName,
        onPress: () => openFullThread(payload.environmentId, payload.latestConversationId),
      },
      {
        id: "assistant-settings",
        label: gt("Bot settings"),
        icon: "gearshape" as AppSymbolName,
        onPress: () =>
          navigation.navigate("AssistantSettings", {
            environmentId: payload.environmentId,
            threadId: payload.threadId,
          }),
      },
      {
        id: "new-conversation",
        label: gt("Start a new conversation"),
        icon: "square.and.pencil" as AppSymbolName,
        onPress: () => void handleStartNewAssistantConversation(payload.assistant),
      },
      {
        id: "delete-assistant",
        label: gt("Delete assistant"),
        icon: "trash" as AppSymbolName,
        destructive: true,
        onPress: () => handleDeleteAssistantFromHub(payload.assistant),
      },
    ];
  };

  const handleOpenDelegatedTask = (payload: OpenDelegatedTaskPayload) => {
    markAssistantVisited(payload.environmentId, [payload.threadId]);
    openFullThread(payload.environmentId, payload.threadId);
  };

  const handleCreateAssistant = async (payload: CreateAssistantPayload) => {
    if (creatingPreset !== null) return;
    if (!activeEnvironment || activeEnvironment.connection.phase !== "connected") {
      Dialog.alert(gt("Could not create the assistant"), gt("Connect to a Glimmer host first."));
      return;
    }

    const environmentId = activeEnvironment.environmentId;
    setCreatingPreset(payload.preset);

    const scratchResult = await openScratch({ environmentId, input: {} });
    if (scratchResult._tag === "Failure") {
      setCreatingPreset(null);
      if (!isAtomCommandInterrupted(scratchResult)) {
        const error = squashAtomCommandFailure(scratchResult);
        Dialog.alert(
          gt("Could not create the assistant"),
          errorDisplayMessage(error, m) ??
            gt("Could not prepare the workspace. Try again in a moment."),
        );
      }
      return;
    }

    const serverConfig = serverConfigs.get(environmentId) ?? null;
    const modelSelection = scheduledTaskDefaultModel(serverConfig, scratchResult.value);
    if (!modelSelection) {
      setCreatingPreset(null);
      Dialog.alert(
        gt("Could not create the assistant"),
        gt("No models are available on this host. Check providers in Settings."),
      );
      return;
    }

    const runtimeMode = serverConfig?.settings.defaultRuntimeMode ?? DEFAULT_RUNTIME_MODE;
    const threadId = ThreadId.make(uuidv4());
    const createResult = await createThread({
      environmentId,
      input: {
        creationSource: "mobile",
        threadId,
        projectId: scratchResult.value.id,
        title: payload.name,
        assistantProfile: payload.profile,
        modelSelection,
        runtimeMode,
        interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
        branch: null,
        worktreePath: null,
      },
    });
    setCreatingPreset(null);

    if (createResult._tag === "Failure") {
      if (!isAtomCommandInterrupted(createResult)) {
        const error = squashAtomCommandFailure(createResult);
        Dialog.alert(
          gt("Could not create the assistant"),
          errorDisplayMessage(error, m) ??
            gt("Could not create the assistant conversation. Try again in a moment."),
        );
      }
      return;
    }

    setPresetPickerOpen(false);
    openAssistantChat(environmentId, String(threadId), String(threadId));
  };

  const bottomPadding =
    props.mode === "workspace" || workspace !== null
      ? Math.max(insets.bottom + 24, (workspace?.bottomClearance ?? 0) + 24, 96)
      : Math.max(insets.bottom + 28, 36);

  const toggleSearch = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    setSearchOpen((current) => {
      if (current) setSearchQuery("");
      return !current;
    });
  };

  const openPresetPicker = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    setPresetPickerOpen(true);
  };

  const closePresetPicker = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    setPresetPickerOpen(false);
  };

  const projects = useProjects();
  const { projectTitleByKey, environmentLabelById } = buildAssistantHubLookupMaps({
    projects,
    environments,
  });

  const rooms = useDiscussionRooms(activeEnvironmentId);
  const canManageBots = botClient !== null && !botWriteDenied;
  return (
    <View
      className={isRainyWindow ? "flex-1 bg-transparent" : "flex-1 bg-screen"}
      style={{ paddingTop: Platform.OS === "ios" ? 0 : Math.max(insets.top, 8) }}
    >
      {isRainyWindow ? <RainyWindowBackground appearance={themeAppearance} /> : null}
      {Platform.OS === "ios" ? (
        <WorkspacePageBar
          title={gt("Assistants")}
          onBack={props.onBack}
          actions={[
            { icon: "magnifyingglass", accessibilityLabel: gt("Search"), onPress: toggleSearch },
            {
              icon: "plus",
              accessibilityLabel: gt("Add a specialist assistant"),
              onPress: openPresetPicker,
            },
          ]}
        />
      ) : (
        <View
          style={{
            paddingHorizontal: 16,
            paddingTop: 4,
            paddingBottom: 6,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <View
            style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1, minWidth: 0 }}
          >
            {props.mode === "route" && props.onBack ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Back")}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  props.onBack?.();
                }}
                style={({ pressed }) => ({
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  backgroundColor: depthTokens.surfacePill,
                  borderWidth: 1,
                  borderColor: depthTokens.pillEdge,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: pressed ? 0.72 : 1,
                })}
              >
                <SymbolView name="chevron.left" size={18} tintColor={depthTokens.t1} />
              </Pressable>
            ) : (
              <DrawerMenuButton />
            )}
            <AppText
              accessibilityRole="header"
              numberOfLines={1}
              style={{
                fontSize: 22,
                lineHeight: 28,
                fontWeight: "600",
                letterSpacing: -0.44,
                color: depthTokens.t1,
                flexShrink: 1,
              }}
            >
              {gt("Assistants")}
            </AppText>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Search")}
              onPress={toggleSearch}
              style={({ pressed }) => ({
                width: 44,
                height: 44,
                borderRadius: 22,
                backgroundColor: searchOpen ? depthTokens.chipActiveBg : depthTokens.surfacePill,
                borderWidth: 1,
                borderColor: depthTokens.pillEdge,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.72 : 1,
              })}
            >
              <SymbolView
                name="magnifyingglass"
                size={18}
                tintColor={searchOpen ? depthTokens.chipActiveFg : depthTokens.t1}
              />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Add a specialist assistant")}
              onPress={openPresetPicker}
              style={({ pressed }) => ({
                width: 44,
                height: 44,
                borderRadius: 22,
                backgroundColor: depthTokens.surfacePill,
                borderWidth: 1,
                borderColor: depthTokens.pillEdge,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.72 : 1,
              })}
            >
              <SymbolView name="plus" size={18} tintColor={depthTokens.t1} />
            </Pressable>
          </View>
        </View>
      )}
      {!activeEnvironment || activeEnvironment.connection.phase !== "connected" ? (
        <AppText className="px-4 py-2 text-foreground-muted">
          {activeEnvironment
            ? gt("{name} offline", { name: activeEnvironment.label })
            : gt("Select a connected environment.")}
        </AppText>
      ) : null}
      <View className="flex-1">
        <AssistantHubPanel
          threads={threads}
          bots={bots}
          botClient={botClient}
          precomputedData={hubSnapshot}
          environmentId={activeEnvironmentId}
          localVisitsByKey={localVisitsByKey}
          projectTitleByKey={projectTitleByKey}
          environmentLabelById={environmentLabelById}
          appearance={themeAppearance}
          isRainyWindow={isRainyWindow}
          accentColor={activeAccentColor}
          nowMs={nowMs}
          showSearch={searchOpen}
          query={searchQuery}
          onQueryChange={setSearchQuery}
          creatingPreset={creatingPreset}
          titleHeader={
            hostEnvironments.length > 0 && (hostEnvironments.length > 1 || !activeEnvironment) ? (
              <View className="pb-1 pt-1">
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingHorizontal: 16,
                    paddingVertical: 4,
                  }}
                >
                  {hostEnvironments.map((entry) => (
                    <Chip
                      key={entry.environmentId}
                      label={
                        entry.connection.phase === "connected"
                          ? entry.label
                          : gt("{name} offline", { name: entry.label })
                      }
                      selected={entry.environmentId === activeEnvironmentId}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => undefined);
                        setSelectedEnvironmentId(entry.environmentId);
                      }}
                    />
                  ))}
                </ScrollView>
              </View>
            ) : undefined
          }
          onRooms={
            activeEnvironmentId
              ? () => navigation.navigate("DiscussionRoom", { environmentId: activeEnvironmentId })
              : undefined
          }
          rooms={rooms.map((room) => ({
            id: room.id,
            title: room.title,
            preview: room.rounds.at(-1)?.prompt ?? room.members.map((m) => m.name).join(" · "),
            onPress: () =>
              activeEnvironmentId &&
              navigation.navigate("DiscussionRoom", {
                environmentId: activeEnvironmentId,
                roomId: room.id,
              }),
          }))}
          bottomPadding={bottomPadding}
          onOpenPresets={openPresetPicker}
          onOpenAssistant={handleOpenAssistant}
          onLongPressAssistant={Platform.OS === "android" ? setAndroidLongPressPayload : undefined}
          getAssistantMenu={(payload, history) =>
            buildAssistantCardMenu(buildLongPressOptions(payload, history))
          }
          onCreateAssistant={(payload) => void handleCreateAssistant(payload)}
          onOpenDelegatedTask={handleOpenDelegatedTask}
        />
      </View>

      <AssistantHubBotSheets
        sheet={botSheet}
        botClient={botClient}
        activeEnvironmentId={activeEnvironmentId}
        botWriteDenied={botWriteDenied}
        serverConfigs={serverConfigs}
        threads={threads}
        openFullThread={openFullThread}
        onClose={() => setBotSheet(null)}
      />

      <AssistantPresetPicker
        depthTokens={depthTokens}
        presetSheetStyle={presetSheetStyle}
        presetScrimColor={presetScrimColor}
        bottomInset={insets.bottom}
        presetPickerOpen={presetPickerOpen}
        closePresetPicker={closePresetPicker}
        presets={hubSnapshot.presets}
        creatingPreset={creatingPreset}
        themeAppearance={themeAppearance}
        handleCreateAssistant={handleCreateAssistant}
        onOpenTemplates={canManageBots ? () => setBotSheet("templates") : undefined}
        onOpenImport={canManageBots ? () => setBotSheet("import") : undefined}
      />

      <AssistantConversationSheet
        open={historySheetTarget !== null && historySheetAssistant !== null}
        assistantName={historySheetAssistant?.title ?? gt("Assistant")}
        conversations={historySheetConversations}
        appearance={themeAppearance}
        isRainyWindow={isRainyWindow}
        themeVariables={themeVariables}
        canOperate={!historySheetOperateDenied}
        startingConversation={startingHubConversation}
        deletingConversationId={deletingHubConversationId}
        onSelectConversation={(conversationId) => {
          const assistant = historySheetAssistant;
          setHistorySheetTarget(null);
          if (!assistant) return;
          openAssistantChat(assistant.environmentId, String(assistant.id), conversationId);
        }}
        onStartNewConversation={() => {
          if (historySheetAssistant) {
            void handleStartNewAssistantConversation(historySheetAssistant);
          }
        }}
        onDeleteConversation={handleDeleteHubConversation}
        onClose={() => setHistorySheetTarget(null)}
      />

      {androidLongPressPayload !== null ? (
        <AssistantActionsMenu
          depthTokens={depthTokens}
          presetSheetStyle={presetSheetStyle}
          presetScrimColor={presetScrimColor}
          bottomInset={insets.bottom}
          title={androidLongPressPayload.assistant.title}
          options={buildLongPressOptions(androidLongPressPayload, threads)}
          onClose={() => setAndroidLongPressPayload(null)}
        />
      ) : null}
    </View>
  );
}
