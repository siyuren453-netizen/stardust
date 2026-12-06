import { useAtomSet } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { useGT } from "gt-react-native";
import { PageAction } from "../../components/ui/PageAction";
import { assistantAvatarPreset } from "../../custom/assistantProfiles";
import { useUnreadFileTransferCount } from "../../custom/useFileTransferBadge";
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
  ThreadId,
  type AssistantPreset,
  type ScopedThreadRef,
} from "@t3tools/contracts";

import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import * as Option from "effect/Option";
import * as Haptics from "expo-haptics";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  BackHandler,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  View,
  type ViewStyle,
} from "react-native";
import { useKeyboardState, useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import { useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { RunningStatusRing } from "../../components/ui/RunningStatusRing";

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
import { classifyBoardStatus } from "../../custom/panoramicBoard";
import {
  pushMobileAssistantReadWatermarks,
  recordMobileAssistantVisits,
  syncMobileAssistantReadWatermarks,
  useMobileAssistantVisits,
} from "../../custom/personalSyncClient";
import { m } from "../../i18n/messages";

import { useNowMinuteMs } from "../../lib/clock";
import { useTabScreenActive } from "../../lib/useTabScreenActive";

import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";

import { uuidv4 } from "../../lib/uuid";

import { appAtomRegistry } from "../../state/atom-registry";
import { useServerConfigs, useThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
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
import { panoramicBoardSegmentAtom } from "../board/boardHelpers";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { scheduledTaskDefaultModel } from "../settings/scheduledTaskDraft";

import { AssistantConversationView } from "./AssistantConversationView";
import { AssistantActionsMenu, AssistantPresetPicker } from "./AssistantHubMenus";
import {
  resolveAssistantComposerClosedBottomPad,
  type ActiveMobileAssistantChat,
} from "./assistantHubWorkspaceLogic";
import {
  resolveConversationHistoryIcon,
  useAssistantConversation,
  type MobileAssistantConversationViewProps,
} from "./use-assistant-conversation";

export {
  ASSISTANT_CHAT_STICKY_BOTTOM_THRESHOLD_PX,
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

export function MobileAssistantConversationView(props: MobileAssistantConversationViewProps) {
  const { onBack } = props;
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const conversation = useAssistantConversation(props, isFocused);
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
  const isDark = themeAppearance === "dark";
  const depthTokens = getGlimmerDepthTokens(themeAppearance);
  const activeAccentColor = isRainyWindow
    ? depthTokens.lampText
    : (themeVariables?.["--color-primary"] ?? depthTokens.lampText);
  const presetSheetStyle: ViewStyle = {
    backgroundColor: isRainyWindow
      ? depthTokens.sheet
      : (themeVariables?.["--color-card"] ?? depthTokens.sheet),
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
  };
  const presetScrimColor = isDark ? "rgba(4, 9, 18, 0.58)" : "rgba(14, 26, 32, 0.28)";

  const activeEnvironment =
    (selectedEnvironmentId !== null
      ? environments.find((entry) => entry.environmentId === selectedEnvironmentId)
      : undefined) ??
    environments.find((entry) => entry.connection.phase === "connected") ??
    environments[0] ??
    null;
  const activeEnvironmentId = activeEnvironment?.environmentId ?? null;
  const activePreparedOption = usePreparedConnection(activeEnvironmentId);
  const activeCustomConnectionKey = Option.match(activePreparedOption, {
    onNone: () => null,
    onSome: (prepared) =>
      `${prepared.httpBaseUrl}\0${
        prepared.httpAuthorization?._tag === "Dpop"
          ? prepared.httpAuthorization.accessToken
          : prepared.httpAuthorization?._tag === "Bearer"
            ? prepared.httpAuthorization.token
            : ""
      }`,
  });

  const hubSnapshot = buildMobileAssistantCards({
    threads,
    environmentId: activeEnvironmentId,
    localVisitsByKey,
    includeUninstalledPresets: true,
  });
  const familyRootsKey = JSON.stringify(collectMobileAssistantFamilyRoots(hubSnapshot.groups));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs persisted assistant read watermarks bidirectionally with /api/custom/personal-sync when focused and connected
  useEffect(() => {
    if (!screenActive || !activeEnvironmentId || !activeCustomConnectionKey) {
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

  const markVisited = (environmentId: EnvironmentId, threadIds: ReadonlyArray<string>) => {
    const { changedWatermarks } = recordMobileAssistantVisits(
      environmentId,
      threadIds,
      new Date().toISOString(),
    );
    if (Object.keys(changedWatermarks).length === 0) {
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
  };

  const openFullThread = (environmentId: EnvironmentId, threadId: string) => {
    Keyboard.dismiss();
    markVisited(environmentId, [threadId]);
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

  const openAssistantChat = (chat: ActiveMobileAssistantChat) => {
    Keyboard.dismiss();
    markVisited(chat.environmentId, [chat.assistantThreadId, chat.conversationThreadId]);
    startOpeningEnvironmentThread(chat.environmentId, ThreadId.make(chat.conversationThreadId));
    if (layout.usesSplitView) {
      openFullThread(chat.environmentId, chat.conversationThreadId);
      return;
    }
    navigation.dispatch(
      StackActions.push("AssistantChat", {
        environmentId: String(chat.environmentId),
        assistantThreadId: chat.assistantThreadId,
        conversationThreadId: chat.conversationThreadId,
        name: chat.name,
        role: chat.role,
        ...(chat.preset ? { preset: chat.preset } : {}),
        isButler: chat.isButler,
      }),
    );
  };

  const handleOpenAssistant = (payload: OpenAssistantPayload) => {
    const profile = payload.assistant.assistantProfile;
    const isButler = profile?.kind === "butler";
    openAssistantChat({
      environmentId: payload.environmentId,
      assistantThreadId: payload.threadId,
      conversationThreadId: payload.latestConversationId,
      name: payload.assistant.title,
      role: profile?.role ?? "",
      preset: assistantAvatarPreset(profile),
      isButler,
    });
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
    const profile = assistant.assistantProfile;
    const isButler = profile?.kind === "butler";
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
    openAssistantChat({
      environmentId: assistant.environmentId,
      assistantThreadId: String(assistant.id),
      conversationThreadId: String(nextThreadId),
      name: assistant.title,
      role: profile?.role ?? "",
      preset: assistantAvatarPreset(profile),
      isButler,
    });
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

  const buildLongPressOptions = (payload: OpenAssistantPayload<EnvironmentThreadShell>) => {
    const assistantConversations = buildAssistantConversationItems({
      threads,
      environmentId: payload.environmentId,
      assistantThreadId: payload.threadId,
      assistantName: payload.assistant.title,
      nowMs,
    });
    const historyIcon = resolveConversationHistoryIcon();
    return [
      ...(assistantConversations.length > 1
        ? [
            {
              id: "switch-conversation",
              label: gt("Switch conversation ({count})", { count: assistantConversations.length }),
              icon: historyIcon,
              destructive: false,
              onPress: () => openAssistantHistorySheet(payload.environmentId, payload.threadId),
            },
          ]
        : []),
      {
        id: "assistant-settings",
        label: gt("Bot settings"),
        icon: "gearshape" as AppSymbolName,
        destructive: false,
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
        destructive: false,
        onPress: () => void handleStartNewAssistantConversation(payload.assistant),
      },
      {
        id: "open-full",
        label: gt("Open full conversation"),
        icon: "arrow.up.right" as AppSymbolName,
        destructive: false,
        onPress: () => openFullThread(payload.environmentId, payload.latestConversationId),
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

  const handleLongPressAssistant = (payload: OpenAssistantPayload<EnvironmentThreadShell>) => {
    if (Platform.OS === "android") {
      setAndroidLongPressPayload(payload);
      return;
    }
    const options = buildLongPressOptions(payload);
    Dialog.alert(payload.assistant.title, gt("Choose an action"), [
      ...options.map((option) => ({
        text: option.label,
        ...(option.destructive ? { style: "destructive" as const } : {}),
        onPress: option.onPress,
      })),
      { text: gt("Cancel"), style: "cancel" },
    ]);
  };

  const handleOpenDelegatedTask = (payload: OpenDelegatedTaskPayload) => {
    markVisited(payload.environmentId, [payload.threadId]);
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
    openAssistantChat({
      environmentId,
      assistantThreadId: String(threadId),
      conversationThreadId: String(threadId),
      name: payload.name,
      role: payload.profile.role,
      preset: payload.preset,
      isButler: payload.profile.kind === "butler",
    });
  };

  const bottomPadding =
    props.mode === "workspace" || workspace !== null
      ? Math.max(insets.bottom + 24, (workspace?.bottomClearance ?? 0) + 24, 96)
      : Math.max(insets.bottom + 28, 36);

  const toggleSearch = () => {
    void Haptics.selectionAsync();
    setSearchOpen((current) => {
      if (current) setSearchQuery("");
      return !current;
    });
  };

  const openPresetPicker = () => {
    void Haptics.selectionAsync();
    setPresetPickerOpen(true);
  };

  const closePresetPicker = () => {
    void Haptics.selectionAsync();
    setPresetPickerOpen(false);
  };

  const selectWorkspaceTab = useSelectWorkspaceTab();
  const selectBoardSegment = useAtomSet(panoramicBoardSegmentAtom);
  const boardCounts = { needs_you: 0, running: 0, error: 0, done: 0 };
  for (const thread of threads) {
    if (thread.archivedAt !== null && thread.archivedAt !== undefined) continue;
    boardCounts[classifyBoardStatus(thread).status] += 1;
  }

  const rooms = useDiscussionRooms(activeEnvironmentId);
  const hasTransfer = useUnreadFileTransferCount(screenActive);
  return (
    <View
      className="flex-1 bg-screen"
      style={{ paddingTop: props.mode === "workspace" ? insets.top : 0 }}
    >
      <View className="flex-row items-center px-3 py-1">
        {props.mode === "route" && props.onBack ? (
          <PageAction label={gt("Back")} icon="chevron.left" onPress={props.onBack} />
        ) : null}
        <View className="min-w-0 flex-1 pl-1.5">
          <AppText accessibilityRole="header" className="font-t3-bold text-xl text-foreground">
            {gt("Assistants")}
          </AppText>
          <AppText className="text-xs text-foreground-muted" numberOfLines={1}>
            {[
              activeEnvironment?.label,
              activeEnvironment?.connection.phase === "connected" ? gt("Online") : gt("Offline"),
            ]
              .filter(Boolean)
              .join(" · ")}
          </AppText>
        </View>
        <PageAction
          label={gt("File Transfer")}
          icon="arrow.left.arrow.right"
          badge={hasTransfer}
          onPress={() => navigation.navigate("FileTransfer")}
        />
        <PageAction label={gt("Search")} icon="magnifyingglass" onPress={toggleSearch} />
        <PageAction
          label={gt("Add a specialist assistant")}
          icon="plus"
          onPress={openPresetPicker}
        />
      </View>
      <View className="flex-1">
        <AssistantHubPanel
          threads={threads}
          precomputedData={hubSnapshot}
          environmentId={activeEnvironmentId}
          localVisitsByKey={localVisitsByKey}
          appearance={themeAppearance}
          isRainyWindow={isRainyWindow}
          accentColor={activeAccentColor}
          nowMs={nowMs}
          showSearch={searchOpen}
          query={searchQuery}
          onQueryChange={setSearchQuery}
          creatingPreset={creatingPreset}
          titleHeader={
            environments.length > 1 ? (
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
                  {environments.map((entry) => (
                    <Chip
                      key={entry.environmentId}
                      label={entry.label}
                      selected={entry.environmentId === activeEnvironmentId}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setSelectedEnvironmentId(entry.environmentId);
                      }}
                    />
                  ))}
                </ScrollView>
              </View>
            ) : undefined
          }
          header={
            <View className="mx-4 mb-2 mt-1 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-3.5 py-2.5">
              <View className="min-w-0 flex-1 gap-0.5">
                <View className="flex-row items-center gap-1.5">
                  {boardCounts.running > 0 ? (
                    <RunningStatusRing appearance={themeAppearance} size={12} strokeWidth={1.8} />
                  ) : boardCounts.error > 0 ? (
                    <SymbolView
                      name="exclamationmark.triangle"
                      size={12}
                      tintColorClassName="accent-danger-foreground"
                    />
                  ) : boardCounts.needs_you > 0 ? (
                    <SymbolView
                      name="exclamationmark.circle"
                      size={12}
                      tintColorClassName="accent-warning-foreground"
                    />
                  ) : (
                    <SymbolView
                      name="checkmark.circle.fill"
                      size={12}
                      tintColorClassName="accent-adaptive-emerald-600-400"
                    />
                  )}
                  <AppText className="font-t3-semibold text-xs text-foreground-secondary">
                    {gt("Cross-project status")}
                  </AppText>
                </View>
                <AppText className="text-sm text-foreground" numberOfLines={1}>
                  {gt("{running} running · {waiting} needs you · {errors} errors", {
                    running: boardCounts.running,
                    waiting: boardCounts.needs_you,
                    errors: boardCounts.error,
                  })}
                </AppText>
              </View>
              <Pressable
                accessibilityRole="button"
                hitSlop={4}
                onPress={() => {
                  void Haptics.selectionAsync();
                  selectBoardSegment("collaboration");
                  selectWorkspaceTab("board");
                }}
                className="min-h-10 shrink-0 flex-row items-center gap-1 rounded-full bg-inline-skill-background px-3 active:opacity-75"
              >
                <SymbolView name="square.grid.2x2" size={13} tintColorClassName="accent-primary" />
                <AppText className="font-t3-semibold text-xs text-primary-text">
                  {gt("Collaboration board")}
                </AppText>
              </Pressable>
            </View>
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
          onLongPressAssistant={handleLongPressAssistant}
          onCreateAssistant={(payload) => void handleCreateAssistant(payload)}
          onOpenDelegatedTask={handleOpenDelegatedTask}
        />
      </View>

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
          const profile = assistant.assistantProfile;
          const isButler = profile?.kind === "butler";
          openAssistantChat({
            environmentId: assistant.environmentId,
            assistantThreadId: String(assistant.id),
            conversationThreadId: conversationId,
            name: assistant.title,
            role: profile?.role ?? "",
            preset: assistantAvatarPreset(profile),
            isButler,
          });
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
          options={buildLongPressOptions(androidLongPressPayload)}
          onClose={() => setAndroidLongPressPayload(null)}
        />
      ) : null}
    </View>
  );
}
