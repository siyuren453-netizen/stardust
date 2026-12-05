import { AssistantMessageAttachments } from "./AssistantMessageAttachments";
import { AssistantConversationSheet } from "./AssistantConversationSheet";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { assistantAvatarPreset } from "../../custom/assistantProfiles";
import { watchDiscussionRooms, useDiscussionRooms } from "./room-store";
import { PageAction } from "../../components/ui/PageAction";
import { useUnreadFileTransferCount } from "../../custom/useFileTransferBadge";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";

import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  AuthOrchestrationOperateScope,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  EnvironmentId,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  ThreadId,
  type AssistantPreset,
  type ChatFileAttachment,
  type ProviderApprovalDecision,
  type RuntimeRequestId,
  type ScopedThreadRef,
} from "@t3tools/contracts";

import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import { Effect } from "effect";
import * as Option from "effect/Option";
import * as Haptics from "expo-haptics";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  BackHandler,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ViewStyle,
} from "react-native";
import { useKeyboardState, useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu } from "../../components/ui/AppBar.types";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ComposerAttachmentStrip } from "../../components/ComposerAttachmentStrip";
import { useAutoGrowComposerEditor } from "../../components/composerAutoGrow";
import { ComposerEditor, type ComposerEditorHandle } from "../../components/ComposerEditor";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { RunningStatusRing } from "../../components/ui/RunningStatusRing";

import {
  AssistantAvatarSvg,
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
import { cn } from "../../lib/cn";
import { useTabScreenActive } from "../../lib/useTabScreenActive";

import { getGlimmerDepthTokens, GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";

import { buildThreadFeed, createThreadFeedCache } from "../../lib/threadActivity";
import { uuidv4 } from "../../lib/uuid";
import { scopedThreadKey } from "../../lib/scopedEntities";

import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";

import { appAtomRegistry } from "../../state/atom-registry";
import { useServerConfigs, useThreadShell, useThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import {
  environmentSession,
  useEnvironmentScopeDenied,
  usePreparedConnection,
} from "../../state/session";
import { uploadComposerAttachmentShared } from "../../state/composer-attachment-uploads";
import { useComposerAttachmentActions } from "../../state/use-composer-attachment-actions";
import {
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  removeComposerDraftAttachment,
  setComposerDraftText,
  useComposerDraft,
} from "../../state/use-composer-drafts";
import {
  childThreadApprovalsAtom,
  environmentThreadDetails,
  startOpeningEnvironmentThread,
  threadEnvironment,
  threadFamilies,
  useEnvironmentThread,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { ComposerAttachmentButton } from "../threads/ComposerAttachmentButton";
import { ComposerCommandPopover } from "../threads/ComposerCommandPopover";
import { PendingApprovalCard } from "../threads/PendingApprovalCard";
import {
  normalizeMobileSlashCommandText,
  useComposerCommandMenu,
} from "../threads/use-composer-command-menu";
import { prepareAssistantMessage } from "./assistant-message";
import {
  resolveAssistantTurnAttempt,
  sameAssistantDraftContent,
  type AssistantTurnAttempt,
} from "./assistant-turn";
import { panoramicBoardSegmentAtom } from "../board/boardHelpers";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useComposerTextRole } from "../settings/appearance/useScaledTextRole";
import { scheduledTaskDefaultModel } from "../settings/scheduledTaskDraft";
import { RainyWindowBackground } from "../threads/RainyWindowBackground";

export {
  type ActiveMobileAssistantChat,
  type ButlerHeroStatusTone,
  type ButlerHeroPresentation,
  type ButlerHeroPresentationInput,
  resolveButlerHeroPresentation,
  type ButlerHeroTonePalette,
  getButlerHeroTonePalette,
  resolveButlerRunningStartedAtMs,
  ASSISTANT_CHAT_STICKY_BOTTOM_THRESHOLD_PX,
  type AssistantScrollMetrics,
  isAssistantScrollNearBottom,
  resolveAssistantStickToBottom,
  type AssistantRuntimeStatusInput,
  type AssistantRuntimeStatusPresentation,
  resolveAssistantRuntimeStatus,
  type MobileChatBubbleEntry,
  selectAssistantChatBubbles,
  type AssistantPendingSubagentTask,
  selectAssistantPendingSubagentTasks,
  shouldRunAssistantElapsedClock,
  type AssistantFollowUpMode,
  resolveAssistantComposerDispatchMode,
  resolveAssistantComposerClosedBottomPad,
  resolveAssistantComposerPaddingBottom,
  formatAssistantUserMessageMarkdown,
} from "./assistantHubWorkspaceLogic";
import {
  type ActiveMobileAssistantChat,
  isAssistantScrollNearBottom,
  resolveAssistantStickToBottom,
  resolveAssistantRuntimeStatus,
  type MobileChatBubbleEntry,
  selectAssistantChatBubbles,
  selectAssistantPendingSubagentTasks,
  type AssistantFollowUpMode,
  resolveAssistantComposerDispatchMode,
  resolveAssistantComposerClosedBottomPad,
  formatAssistantUserMessageMarkdown,
  formatMessageTime,
} from "./assistantHubWorkspaceLogic";

export {
  buildAssistantConversationItems,
  resolveFallbackConversationId,
  type AssistantConversationItem,
  type AssistantConversationStatus,
};

function resolveConversationHistoryIcon(): AppSymbolName {
  return Platform.OS === "android"
    ? "clock"
    : {
        ios: "clock.arrow.circlepath",
        android: "chat",
      };
}

const EMPTY_MOBILE_CHAT_BUBBLES: ReadonlyArray<MobileChatBubbleEntry> = [];

function AssistantChatBubbleSeparator() {
  return <View className="h-4" />;
}

export function MobileAssistantConversationView(props: {
  readonly mode: "workspace" | "route";
  readonly chat: ActiveMobileAssistantChat;
  readonly connectionPhase: EnvironmentConnectionPhase | null;
  readonly isRainyWindow: boolean;
  readonly themeAppearance: "light" | "dark";
  readonly cardStyle: ViewStyle | undefined;
  readonly inputStyle: ViewStyle | undefined;
  readonly bottomClearance: number;
  readonly topOverlap: number;
  readonly onBack: () => void;
  readonly onOpenFullThread: (environmentId?: EnvironmentId, threadId?: string) => void;
  readonly onSwitchConversation?: ((conversationThreadId: string) => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const { onBack } = props;
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const { themeVariables } = useAppearancePreferences();
  const depthTokens = getGlimmerDepthTokens(props.themeAppearance);
  const markdownStyles = useMarkdownPreviewStyles();
  const threadId = ThreadId.make(props.chat.conversationThreadId);
  const assistantThreadId = ThreadId.make(props.chat.assistantThreadId);
  const environmentId = props.chat.environmentId;
  const threadShell = useThreadShell({ environmentId, threadId });
  const assistantShell = useThreadShell({ environmentId, threadId: assistantThreadId });
  const allThreadShells = useThreadShells();
  const threadState = useEnvironmentThread(environmentId, threadId);
  const pendingRequests = useAtomValue(
    environmentThreadDetails.pendingRequestsAtom({ environmentId, threadId }),
  );
  const childApprovals = useAtomValue(childThreadApprovalsAtom({ environmentId, threadId }));
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const createThread = useAtomCommand(threadEnvironment.create, { reportFailure: false });
  const deleteThread = useAtomCommand(threadEnvironment.delete, { reportFailure: false });
  const respondToApproval = useAtomCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const respondToUserInput = useAtomCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const dismissUserInput = useAtomCommand(threadEnvironment.dismissUserInput, {
    reportFailure: false,
  });
  const draftKey = scopedThreadKey(environmentId, threadId);
  const draft = useComposerDraft(draftKey);
  const serverConfig = useServerConfigs().get(environmentId);
  const capabilities = serverConfig?.environment.capabilities;
  const operateDenied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const editorRef = useRef<ComposerEditorHandle>(null);
  const bodyText = useComposerTextRole();
  const autoGrowEditor = useAutoGrowComposerEditor(bodyText, draft.text, {
    minHeight: 44,
    maxLines: 4,
  });
  const sendingRef = useRef(false);
  const pendingTurnRef = useRef<AssistantTurnAttempt | null>(null);
  const [sending, setSending] = useState(false);
  const [startingConversation, setStartingConversation] = useState(false);
  const [deletingAssistant, setDeletingAssistant] = useState(false);
  const [conversationSheetOpen, setConversationSheetOpen] = useState(false);
  const [sheetOpenedAtMs, setSheetOpenedAtMs] = useState(() => Date.now());
  const [deletingConversationId, setDeletingConversationId] = useState<string | null>(null);
  const [respondingApprovalId, setRespondingApprovalId] = useState<RuntimeRequestId | null>(null);
  const [respondingUserInputId, setRespondingUserInputId] = useState<RuntimeRequestId | null>(null);
  const [userInputDrafts, setUserInputDrafts] = useState<
    Record<string, Record<string, PendingUserInputDraftAnswer>>
  >({});
  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const [previewVideo, setPreviewVideo] = useState<VideoPreviewSource | null>(null);
  const attachmentActions = useComposerAttachmentActions({
    draftKey,
    serverConfig,
    locked: sending || operateDenied,
  });
  const navigation = useNavigation();
  const [followUpMode, setFollowUpMode] = useState<AssistantFollowUpMode>("steer");
  const [feedCache] = useState(() => createThreadFeedCache());
  const scrollRef = useRef<LegendListRef | null>(null);
  const stickToBottomRef = useRef(true);
  const userDraggingRef = useRef(false);
  const lastScrollOffsetYRef = useRef(0);
  const hasInitialScrolledRef = useRef(false);
  const pendingScrollFrameRef = useRef<number | null>(null);

  const projection = Option.getOrNull(threadState.data);
  const feed = projection
    ? buildThreadFeed(projection.visibleTurnItems, {
        cache: feedCache,
        attempts: projection.attempts,
        nodes: projection.nodes,
      })
    : [];

  const activeRun =
    projection?.runs.find(
      (run) =>
        run.status === "preparing" ||
        run.status === "queued" ||
        run.status === "starting" ||
        run.status === "running" ||
        run.status === "waiting",
    ) ?? null;
  const queuedRunCount = projection?.runs.filter((run) => run.status === "queued").length ?? 0;
  const runtimeActive = threadRuntimeIsActive(threadShell?.runtime) || activeRun !== null;
  const activeRunId = threadShell?.runtime?.activeRunId ?? activeRun?.id ?? null;
  const activeRunStatus = threadShell?.runtime?.status ?? activeRun?.status ?? null;
  const canSteerActiveTurn =
    runtimeActive && activeRunStatus !== "preparing" && activeRunStatus !== "starting";
  const effectiveFollowUpMode: AssistantFollowUpMode = canSteerActiveTurn ? followUpMode : "queue";
  const hasDraft = draft.text.trim().length > 0 || draft.attachments.length > 0;
  const activePendingApproval = pendingRequests?.approvals[0] ?? null;
  const activePendingUserInput = pendingRequests?.userInputs[0] ?? null;
  const pendingSubagentTasks = selectAssistantPendingSubagentTasks(
    {
      threads: allThreadShells,
      environmentId,
      assistantThreadId: props.chat.assistantThreadId,
      conversationThreadId: props.chat.conversationThreadId,
    },
    messages,
  );
  const firstChildApproval = childApprovals[0] ?? null;
  const subagentJumpBanner = (() => {
    if (firstChildApproval) {
      return {
        environmentId: firstChildApproval.thread.environmentId,
        threadId: String(firstChildApproval.thread.threadId),
        label:
          childApprovals.length > 1
            ? gt("{count} subtasks need approval. Open {title}.", {
                count: childApprovals.length,
                title: firstChildApproval.title,
              })
            : gt("Open {title} to review its approval request", {
                title: firstChildApproval.title,
              }),
      };
    }
    const firstPendingChild = pendingSubagentTasks[0];
    if (firstPendingChild) {
      const kindText =
        firstPendingChild.kind === "approval"
          ? gt("Awaiting approval")
          : firstPendingChild.kind === "user_input"
            ? gt("Waiting for your reply")
            : gt("Plan awaiting confirmation");
      return {
        environmentId: firstPendingChild.environmentId,
        threadId: firstPendingChild.threadId,
        label:
          pendingSubagentTasks.length > 1
            ? gt("{count} subtasks need attention. Open {title}.", {
                count: pendingSubagentTasks.length,
                title: firstPendingChild.title,
              })
            : gt("{title}: {status}", { title: firstPendingChild.title, status: kindText }),
      };
    }
    if (
      threadShell?.pendingSubagentRequest === "approval" ||
      threadShell?.pendingSubagentRequest === "user_input"
    ) {
      return {
        environmentId,
        threadId: props.chat.conversationThreadId,
        label:
          threadShell.pendingSubagentRequest === "approval"
            ? gt("Open the full conversation to review a subtask approval")
            : gt("Open the full conversation to answer a subtask"),
      };
    }
    return null;
  })();
  const pendingRuntimeRequest =
    projection?.runtimeRequests.find((req) => req.status === "pending") ?? null;
  const pendingRequestKind: "approval" | "user_input" | null =
    activePendingApproval !== null
      ? "approval"
      : activePendingUserInput !== null
        ? "user_input"
        : pendingRuntimeRequest === null
          ? null
          : pendingRuntimeRequest.kind === "user_input"
            ? "user_input"
            : "approval";
  const hasUnhandledPendingRequest =
    activePendingApproval === null &&
    activePendingUserInput === null &&
    (pendingRuntimeRequest !== null ||
      threadShell?.hasPendingApprovals === true ||
      threadShell?.hasPendingUserInput === true);
  const runtimeStatus = resolveAssistantRuntimeStatus(
    {
      threadShell,
      activeRunStatus: activeRun?.status ?? null,
      pendingRequestKind,
      connectionPhase: props.connectionPhase,
      feed,
    },
    messages,
  );
  const runtimeStatusIndicatorColor =
    runtimeStatus?.tone === "warning" || runtimeStatus?.tone === "waiting"
      ? "accent-warning-foreground"
      : "accent-icon-muted";
  const runtimeStatusTextClassName =
    runtimeStatus?.tone === "warning" || runtimeStatus?.tone === "waiting"
      ? "text-warning-foreground"
      : "text-foreground-muted";
  const chatBubbles = selectAssistantChatBubbles(feed);

  const selectedModelInstanceId =
    projection?.thread.modelSelection.instanceId ??
    threadShell?.modelSelection.instanceId ??
    assistantShell?.modelSelection.instanceId ??
    null;
  const selectedProviderStatus =
    (selectedModelInstanceId !== null
      ? serverConfig?.providers.find((provider) => provider.instanceId === selectedModelInstanceId)
      : undefined) ?? null;
  const projectCwd = projection?.thread.worktreePath ?? threadShell?.worktreePath ?? null;
  const composerMenu = useComposerCommandMenu({
    draftMessage: draft.text,
    ownerKey: draftKey,
    environmentId,
    threadShells: allThreadShells,
    currentThreadId: threadId,
    projectCwd,
    selectedProviderStatus,
    hasThread: true,
    hasCompactableConversation: chatBubbles.length > 0,
    enabled: isFocused && !sending && !operateDenied,
    onChangeDraftMessage: (text) => setComposerDraftText(draftKey, text),
    onOpenModelPicker: () => props.onOpenFullThread(),
  });
  const showSlashCommandPopover =
    composerMenu.trigger !== null &&
    (composerMenu.items.length > 0 || composerMenu.isLoading || composerMenu.error !== null);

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
  }, [isFocused]);

  const scheduleScrollToBottom = (animated: boolean) => {
    if (!isFocused) return;
    if (pendingScrollFrameRef.current !== null) {
      cancelAnimationFrame(pendingScrollFrameRef.current);
    }
    pendingScrollFrameRef.current = requestAnimationFrame(() => {
      pendingScrollFrameRef.current = null;
      scrollRef.current?.scrollToEnd({ animated });
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- maps Android hardware back only when rendered inline without a native stack route
  useEffect(() => {
    if (Platform.OS !== "android" || props.mode !== "workspace") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, props.mode]);

  const handleScrollBeginDrag = () => {
    userDraggingRef.current = true;
  };

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
    const nearBottom = isAssistantScrollNearBottom({
      contentOffsetY: contentOffset.y,
      layoutHeight: layoutMeasurement.height,
      contentHeight: contentSize.height,
    });
    stickToBottomRef.current = resolveAssistantStickToBottom({
      currentStick: stickToBottomRef.current,
      nearBottom,
      userDragging: userDraggingRef.current,
      contentOffsetY: contentOffset.y,
      previousOffsetY: lastScrollOffsetYRef.current,
    });
    lastScrollOffsetYRef.current = contentOffset.y;
  };

  const handleScrollEndDrag = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
    const nearBottom = isAssistantScrollNearBottom({
      contentOffsetY: contentOffset.y,
      layoutHeight: layoutMeasurement.height,
      contentHeight: contentSize.height,
    });
    stickToBottomRef.current = resolveAssistantStickToBottom({
      currentStick: stickToBottomRef.current,
      nearBottom,
      userDragging: true,
      contentOffsetY: contentOffset.y,
      previousOffsetY: lastScrollOffsetYRef.current,
    });
    lastScrollOffsetYRef.current = contentOffset.y;
    userDraggingRef.current = false;
  };

  const handleMomentumScrollEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
    stickToBottomRef.current = isAssistantScrollNearBottom({
      contentOffsetY: contentOffset.y,
      layoutHeight: layoutMeasurement.height,
      contentHeight: contentSize.height,
    });
    lastScrollOffsetYRef.current = contentOffset.y;
    userDraggingRef.current = false;
  };

  const handleContentSizeChange = (_width: number, height: number) => {
    if (height <= 0 || projection === null) return;
    if (!hasInitialScrolledRef.current) {
      hasInitialScrolledRef.current = true;
      stickToBottomRef.current = true;
      scheduleScrollToBottom(false);
      return;
    }
    if (!stickToBottomRef.current) return;
    scheduleScrollToBottom(true);
  };

  const handleSend = async (overrideMode?: AssistantFollowUpMode) => {
    if (sendingRef.current || operateDenied) return;
    const threadSettings = projection?.thread;
    if (!threadSettings) {
      Dialog.alert(
        gt("Could not send"),
        gt("The conversation is loading. Try again or open the full conversation."),
      );
      return;
    }
    const dispatchMode = resolveAssistantComposerDispatchMode({
      runtimeActive,
      activeRunStatus,
      preferredFollowUp: overrideMode ?? effectiveFollowUpMode,
    });
    sendingRef.current = true;
    setSending(true);
    const send = async () => {
      await editorRef.current?.flushPendingInput();
      const snapshot = getComposerDraftSnapshot(draftKey);
      if (!snapshot.text.trim() && snapshot.attachments.length === 0) return;
      void Haptics.selectionAsync();
      const attempt = await resolveAssistantTurnAttempt(pendingTurnRef.current, {
        threadId,
        draft: snapshot,
        settings: threadSettings,
        dispatchMode,
        prepareMessage: () => {
          const text = normalizeMobileSlashCommandText(
            snapshot.text,
            selectedProviderStatus?.slashCommands.map((cmd) => cmd.name),
          );
          return Effect.runPromise(
            prepareAssistantMessage(text === snapshot.text ? snapshot : { ...snapshot, text }, {
              environmentId,
              supportsImageUploads: capabilities !== undefined,
              uploadAttachment: (attachment) =>
                uploadComposerAttachmentShared(environmentId, attachment),
            }),
          );
        },
      });
      pendingTurnRef.current = attempt;
      if (attempt === null) return;
      const result = await startTurn({ environmentId, input: attempt.input });
      if (result._tag === "Failure") {
        if (!isAtomCommandInterrupted(result)) throw squashAtomCommandFailure(result);
        return;
      }
      pendingTurnRef.current = null;
      if (sameAssistantDraftContent(getComposerDraftSnapshot(draftKey), snapshot)) {
        clearComposerDraftContent(draftKey);
      }
      stickToBottomRef.current = true;
      userDraggingRef.current = false;
      scheduleScrollToBottom(true);
    };
    await send()
      .catch((error: unknown) => {
        Dialog.alert(
          gt("Message failed to send"),
          errorDisplayMessage(error, m) ?? gt("Try again in a moment."),
        );
      })
      .finally(() => {
        sendingRef.current = false;
        setSending(false);
      });
  };

  const handleStop = async () => {
    if (!activeRunId) return;
    await interruptTurn({
      environmentId: props.chat.environmentId,
      input: {
        threadId,
        runId: activeRunId,
      },
    });
  };

  const handleRespondToApproval = async (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => {
    if (operateDenied || respondingApprovalId !== null) return;
    setRespondingApprovalId(requestId);
    const result = await respondToApproval({
      environmentId,
      input: { threadId, requestId, decision },
    });
    setRespondingApprovalId((current) => (current === requestId ? null : current));
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        gt("Could not submit approval"),
        errorDisplayMessage(error, m) ?? gt("Try again in a moment."),
      );
    }
    return result;
  };

  const activeUserInputDraftMap = activePendingUserInput
    ? (userInputDrafts[activePendingUserInput.requestId] ?? {})
    : {};
  const activeUserInputAnswers = activePendingUserInput
    ? buildPendingUserInputAnswers(activePendingUserInput.questions, activeUserInputDraftMap)
    : null;

  const handleSelectUserInputOption = (
    requestId: RuntimeRequestId,
    question: NonNullable<typeof activePendingUserInput>["questions"][number],
    optionValue: string,
  ) => {
    setUserInputDrafts((current) => {
      const reqDrafts = current[requestId] ?? {};
      const existing = reqDrafts[question.id];
      const nextQuestionDraft = togglePendingUserInputOptionSelection(
        question,
        existing,
        optionValue,
      );
      return {
        ...current,
        [requestId]: {
          ...reqDrafts,
          [question.id]: nextQuestionDraft,
        },
      };
    });
  };

  const handleChangeUserInputCustomAnswer = (
    requestId: RuntimeRequestId,
    questionId: string,
    customAnswer: string,
  ) => {
    setUserInputDrafts((current) => {
      const reqDrafts = current[requestId] ?? {};
      const existing = reqDrafts[questionId] ?? {};
      return {
        ...current,
        [requestId]: {
          ...reqDrafts,
          [questionId]: { ...existing, customAnswer },
        },
      };
    });
  };

  const handleSubmitUserInput = async () => {
    if (
      operateDenied ||
      !activePendingUserInput ||
      activeUserInputAnswers === null ||
      respondingUserInputId !== null
    ) {
      return;
    }
    const requestId = activePendingUserInput.requestId;
    setRespondingUserInputId(requestId);
    const result = await respondToUserInput({
      environmentId,
      input: {
        threadId,
        requestId,
        answers: activeUserInputAnswers,
      },
    });
    setRespondingUserInputId((current) => (current === requestId ? null : current));
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        gt("Could not submit reply"),
        errorDisplayMessage(error, m) ?? gt("Try again in a moment."),
      );
      return;
    }
    setUserInputDrafts((current) => {
      const next = { ...current };
      delete next[requestId];
      return next;
    });
  };

  const handleDismissUserInput = async () => {
    if (operateDenied || !activePendingUserInput || respondingUserInputId !== null) {
      return;
    }
    const requestId = activePendingUserInput.requestId;
    setRespondingUserInputId(requestId);
    const result = await dismissUserInput({
      environmentId,
      input: { threadId, requestId },
    });
    setRespondingUserInputId((current) => (current === requestId ? null : current));
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        gt("Could not dismiss"),
        errorDisplayMessage(error, m) ?? gt("Try again in a moment."),
      );
    }
  };

  const conversations = buildAssistantConversationItems({
    threads: allThreadShells,
    environmentId,
    assistantThreadId: props.chat.assistantThreadId,
    assistantName: props.chat.name,
    nowMs: sheetOpenedAtMs,
  });
  const hasMultipleConversations = conversations.length > 1;
  const conversationCountBadge = hasMultipleConversations
    ? String(conversations.length)
    : undefined;
  const historyConversationIcon = resolveConversationHistoryIcon();
  const headerBadgeBg = props.isRainyWindow
    ? depthTokens.accent
    : (themeVariables?.["--color-primary"] ?? depthTokens.accent);
  const headerBadgeInk = props.isRainyWindow
    ? "#FFFFFF"
    : (themeVariables?.["--color-primary-foreground"] ?? "#FFFFFF");

  const openConversationSheet = () => {
    Keyboard.dismiss();
    void Haptics.selectionAsync().catch(() => undefined);
    setSheetOpenedAtMs(Date.now());
    setConversationSheetOpen(true);
  };

  const switchToConversation = (nextConversationThreadId: string) => {
    setConversationSheetOpen(false);
    if (nextConversationThreadId === props.chat.conversationThreadId) return;
    if (props.onSwitchConversation) {
      props.onSwitchConversation(nextConversationThreadId);
    } else {
      props.onOpenFullThread(environmentId, nextConversationThreadId);
    }
  };

  const handleStartNewConversation = async () => {
    if (operateDenied || startingConversation) return;
    const targetProjectId =
      assistantShell?.projectId ?? threadShell?.projectId ?? projection?.thread.projectId ?? null;
    const targetModelSelection =
      assistantShell?.modelSelection ??
      threadShell?.modelSelection ??
      projection?.thread.modelSelection ??
      null;
    const targetRuntimeMode =
      assistantShell?.runtimeMode ??
      threadShell?.runtimeMode ??
      projection?.thread.runtimeMode ??
      DEFAULT_RUNTIME_MODE;
    if (!targetProjectId || !targetModelSelection) {
      Dialog.alert(
        gt("Could not start a conversation"),
        gt("Assistant settings are still syncing. Try again in a moment."),
      );
      return;
    }
    void Haptics.selectionAsync();
    setStartingConversation(true);
    const nextThreadId = ThreadId.make(uuidv4());
    const result = await createThread({
      environmentId,
      input: {
        creationSource: "mobile",
        threadId: nextThreadId,
        projectId: targetProjectId,
        title: props.chat.name,
        assistantConversationOf: assistantThreadId,
        modelSelection: targetModelSelection,
        runtimeMode: targetRuntimeMode,
        interactionMode:
          assistantShell?.interactionMode ??
          threadShell?.interactionMode ??
          projection?.thread.interactionMode ??
          DEFAULT_PROVIDER_INTERACTION_MODE,
        branch: null,
        worktreePath: null,
      },
    });
    setStartingConversation(false);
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
    setConversationSheetOpen(false);
    if (props.onSwitchConversation) {
      props.onSwitchConversation(String(nextThreadId));
    } else {
      props.onOpenFullThread(environmentId, String(nextThreadId));
    }
  };

  const handleDeleteConversation = (item: AssistantConversationItem) => {
    if (
      operateDenied ||
      item.isRoot ||
      item.id === props.chat.assistantThreadId ||
      deletingConversationId !== null
    ) {
      return;
    }
    Dialog.confirm({
      title: gt("Delete conversation {title}?", { title: item.title || gt("Conversation") }),
      message: gt(
        "This permanently deletes this conversation. Other conversations and the assistant are kept.",
      ),
      confirmText: gt("Delete conversation"),
      destructive: true,
      onConfirm: () => {
        void (async () => {
          setDeletingConversationId(item.id);
          const result = await deleteThread({
            environmentId,
            input: { threadId: ThreadId.make(item.id) },
          });
          setDeletingConversationId((current) => (current === item.id ? null : current));
          if (result._tag === "Failure") {
            if (!isAtomCommandInterrupted(result)) {
              const error = squashAtomCommandFailure(result);
              Dialog.alert(
                gt("Could not delete the conversation"),
                errorDisplayMessage(error, m) ?? gt("Try again in a moment."),
              );
            }
            return;
          }
          const fallbackConversationId = resolveFallbackConversationId({
            conversations,
            currentConversationId: props.chat.conversationThreadId,
            deletedConversationId: item.id,
            assistantThreadId: props.chat.assistantThreadId,
          });
          if (
            fallbackConversationId !== null &&
            fallbackConversationId !== props.chat.conversationThreadId
          ) {
            switchToConversation(fallbackConversationId);
          }
        })();
      },
    });
  };

  const confirmDeleteAssistant = () => {
    if (operateDenied || deletingAssistant) return;
    Dialog.confirm({
      title: props.chat.isButler
        ? gt("Delete butler {name}?", { name: props.chat.name })
        : gt("Delete assistant {name}?", { name: props.chat.name }),
      message: gt("This permanently deletes the assistant and its conversation history."),
      confirmText: gt("Delete assistant"),
      destructive: true,
      onConfirm: () => {
        void (async () => {
          setDeletingAssistant(true);
          const relatedConversationIds = allThreadShells
            .filter(
              (shell) =>
                shell.environmentId === environmentId &&
                shell.deletedAt == null &&
                shell.assistantConversationOf === assistantThreadId &&
                shell.id !== assistantThreadId,
            )
            .map((shell) => shell.id);
          for (const convId of relatedConversationIds) {
            await deleteThread({
              environmentId,
              input: { threadId: convId },
            });
          }
          const rootResult = await deleteThread({
            environmentId,
            input: { threadId: assistantThreadId },
          });
          setDeletingAssistant(false);
          if (rootResult._tag === "Failure" && !isAtomCommandInterrupted(rootResult)) {
            const error = squashAtomCommandFailure(rootResult);
            Dialog.alert(
              gt("Could not delete the assistant"),
              errorDisplayMessage(error, m) ?? gt("Try again in a moment."),
            );
            return;
          }
          onBack();
        })();
      },
    });
  };

  const historyConversationAction: AppBarAction = {
    accessibilityLabel: gt("Switch conversation"),
    icon: historyConversationIcon,
    badgeText: conversationCountBadge,
    selected: conversationSheetOpen,
    onPress: openConversationSheet,
  };

  const newConversationAction: AppBarAction = {
    accessibilityLabel: gt("Start a new assistant conversation"),
    icon: "square.and.pencil",
    disabled: operateDenied || startingConversation,
    loading: startingConversation,
    onPress: () => void handleStartNewConversation(),
  };

  const assistantManageMenu: AppBarMenu = {
    title: gt("Assistant actions"),
    icon: "ellipsis.circle",
    items: [
      {
        id: "switch-conversation",
        title: gt("Switch conversation ({count})", { count: Math.max(1, conversations.length) }),
        icon: "clock.arrow.circlepath",
        onPress: openConversationSheet,
      },
      {
        id: "new-conversation",
        title: gt("Start a new conversation"),
        icon: "square.and.pencil",
        disabled: operateDenied || startingConversation,
        onPress: () => void handleStartNewConversation(),
      },
      {
        id: "open-full",
        title: gt("Open full conversation"),
        icon: "arrow.up.right",
        onPress: () => props.onOpenFullThread(),
      },
      {
        id: "delete-assistant",
        title: gt("Delete assistant"),
        icon: "trash",
        destructive: true,
        disabled: operateDenied || deletingAssistant,
        onPress: confirmDeleteAssistant,
      },
    ],
  };

  const openMessageFileAttachment = (attachment: ChatFileAttachment) => {
    Keyboard.dismiss();
    navigation.navigate("ThreadAttachment", {
      environmentId: String(environmentId),
      threadId: String(threadId),
      attachmentId: attachment.id,
      name: attachment.name,
      mimeType: attachment.mimeType,
      sizeBytes: String(attachment.sizeBytes),
    });
  };

  const showCustomIosBar = props.mode === "workspace" && Platform.OS === "ios";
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

  const appBarTitleInner = (
    <>
      <AssistantAvatarSvg
        preset={props.chat.preset}
        seed={props.chat.assistantThreadId}
        appearance={props.themeAppearance}
        size={26}
        hideStatusDot
      />
      <AppText
        textRole="body"
        numberOfLines={1}
        className="shrink font-t3-semibold text-foreground"
      >
        {props.chat.name}
      </AppText>
      {hasMultipleConversations ? (
        <View className="flex-row items-center gap-0.5">
          <AppText
            style={[
              GLIMMER_TABULAR_NUM_STYLE,
              {
                fontSize: 12,
                lineHeight: 15,
                fontWeight: "600",
                color: depthTokens.t3,
              },
            ]}
          >
            {conversationCountBadge}
          </AppText>
          <SymbolView name="chevron.down" size={11} tintColor={depthTokens.t3} />
        </View>
      ) : null}
    </>
  );

  const appBarTitleNode = hasMultipleConversations ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Switch conversation")}
      onPress={openConversationSheet}
      hitSlop={6}
      className="min-h-11 flex-row items-center gap-2 active:opacity-70"
    >
      {appBarTitleInner}
    </Pressable>
  ) : (
    <View className="flex-row items-center gap-2">{appBarTitleInner}</View>
  );

  const customIosTitleInner = (
    <>
      <AssistantAvatarSvg
        preset={props.chat.preset}
        seed={props.chat.assistantThreadId}
        appearance={props.themeAppearance}
        size={28}
        hideStatusDot
      />
      <AppText
        textRole="body"
        numberOfLines={1}
        className="shrink font-t3-semibold text-base text-foreground"
      >
        {props.chat.name}
      </AppText>
      {hasMultipleConversations ? (
        <SymbolView name="chevron.down" size={11} tintColor={depthTokens.t3} />
      ) : null}
    </>
  );

  return (
    <View
      collapsable={false}
      className={cn("flex-1", props.isRainyWindow ? "bg-transparent" : "bg-screen")}
    >
      {props.isRainyWindow ? <RainyWindowBackground appearance={props.themeAppearance} /> : null}

      {!showCustomIosBar ? (
        <AppBar
          title={props.chat.name}
          titleContent={appBarTitleNode}
          iosTitleContent={appBarTitleNode}
          optionsVersion={[
            conversations.length,
            props.chat.conversationThreadId,
            props.chat.isButler,
          ]}
          onBack={props.onBack}
          actions={[historyConversationAction, newConversationAction]}
          menus={[assistantManageMenu]}
          hideBottomBorder
        />
      ) : null}

      <View className="flex-1" style={{ paddingTop: showCustomIosBar ? props.topOverlap : 0 }}>
        {showCustomIosBar ? (
          <View className="flex-row items-center justify-between border-b border-border-subtle/50 px-3 py-2">
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Back to assistants")}
                onPress={props.onBack}
                hitSlop={8}
                className="h-9 w-9 items-center justify-center rounded-full active:opacity-65"
              >
                <SymbolView name="chevron.left" size={18} tintColorClassName="accent-foreground" />
              </Pressable>
              {hasMultipleConversations ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("Switch conversation")}
                  onPress={openConversationSheet}
                  hitSlop={6}
                  className="min-h-11 min-w-0 shrink flex-row items-center gap-2 active:opacity-70"
                >
                  {customIosTitleInner}
                </Pressable>
              ) : (
                <View className="min-w-0 shrink flex-row items-center gap-2">
                  {customIosTitleInner}
                </View>
              )}
            </View>
            <View className="flex-row items-center gap-1">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Switch conversation")}
                onPress={openConversationSheet}
                hitSlop={8}
                className="relative h-9 w-9 items-center justify-center rounded-full active:opacity-65"
              >
                <SymbolView
                  name={historyConversationIcon}
                  size={17}
                  tintColorClassName="accent-icon-muted"
                />
                {conversationCountBadge ? (
                  <View
                    pointerEvents="none"
                    style={{
                      position: "absolute",
                      top: 0,
                      right: -1,
                      minWidth: 18,
                      height: 18,
                      paddingHorizontal: 4,
                      borderRadius: 9,
                      backgroundColor: headerBadgeBg,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <AppText
                      style={[
                        GLIMMER_TABULAR_NUM_STYLE,
                        {
                          fontSize: 11,
                          lineHeight: 13,
                          fontWeight: "700",
                          color: headerBadgeInk,
                        },
                      ]}
                    >
                      {conversationCountBadge}
                    </AppText>
                  </View>
                ) : null}
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Start a new assistant conversation")}
                disabled={operateDenied || startingConversation}
                onPress={() => void handleStartNewConversation()}
                hitSlop={8}
                className="h-9 w-9 items-center justify-center rounded-full active:opacity-65"
              >
                {startingConversation ? (
                  <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
                ) : (
                  <SymbolView
                    name="square.and.pencil"
                    size={16}
                    tintColorClassName="accent-icon-muted"
                  />
                )}
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Open full conversation")}
                onPress={() => props.onOpenFullThread()}
                hitSlop={8}
                className="h-9 w-9 items-center justify-center rounded-full active:opacity-65"
              >
                <SymbolView
                  name="arrow.up.right"
                  size={17}
                  tintColorClassName="accent-icon-muted"
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Delete assistant")}
                disabled={operateDenied || deletingAssistant}
                onPress={confirmDeleteAssistant}
                hitSlop={8}
                className="h-9 w-9 items-center justify-center rounded-full active:opacity-65"
              >
                <SymbolView name="trash" size={15} tintColorClassName="accent-danger-foreground" />
              </Pressable>
            </View>
          </View>
        ) : null}

        <LegendList
          ref={scrollRef}
          renderScrollComponent={NativeScrollView}
          className="flex-1"
          data={projection === null ? EMPTY_MOBILE_CHAT_BUBBLES : chatBubbles}
          extraData={{
            assistantName: props.chat.name,
            assistantPreset: props.chat.preset,
            assistantThreadId: props.chat.assistantThreadId,
            themeAppearance: props.themeAppearance,
            isRainyWindow: props.isRainyWindow,
            cardStyle: props.cardStyle,
            locale,
            lineColor: depthTokens.line,
            markdownStyles,
          }}
          keyExtractor={(entry) => entry.id}
          getItemType={(entry) =>
            entry.type === "message" && entry.message.role === "user" ? "user" : "assistant"
          }
          estimatedItemSize={120}
          drawDistance={500}
          initialScrollAtEnd
          maintainScrollAtEnd
          maintainScrollAtEndThreshold={0.15}
          ItemSeparatorComponent={AssistantChatBubbleSeparator}
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          scrollEventThrottle={16}
          onScroll={handleScroll}
          onScrollBeginDrag={handleScrollBeginDrag}
          onScrollEndDrag={handleScrollEndDrag}
          onMomentumScrollEnd={handleMomentumScrollEnd}
          onContentSizeChange={handleContentSizeChange}
          contentContainerStyle={{
            flexGrow: 1,
            paddingHorizontal: 16,
            paddingTop: !showCustomIosBar && Platform.OS === "ios" ? props.topOverlap + 12 : 16,
            paddingBottom: 16,
          }}
          ListEmptyComponent={
            <Pressable
              accessible={false}
              onPress={() => {
                Keyboard.dismiss();
              }}
              style={{ flexGrow: 1 }}
            >
              {projection === null ? (
                <View className="items-center justify-center py-12">
                  <AppActivityIndicator colorClassName="accent-primary" />
                </View>
              ) : (
                <View className="items-center gap-3 px-4 py-12">
                  <AssistantAvatarSvg
                    preset={props.chat.preset}
                    seed={props.chat.assistantThreadId}
                    appearance={props.themeAppearance}
                    size={56}
                    hideStatusDot
                  />
                  <AppText textRole="body" className="font-t3-semibold text-base text-foreground">
                    {props.chat.name}
                  </AppText>
                  {props.chat.role.length > 0 ? (
                    <AppText
                      textRole="caption"
                      className="text-center leading-5 text-foreground-muted"
                    >
                      {props.chat.role}
                    </AppText>
                  ) : null}
                </View>
              )}
            </Pressable>
          }
          renderItem={({ item: entry }) => {
            if (entry.type === "message" && entry.message.role === "user") {
              const hasUserText = entry.message.text.trim().length > 0;
              const userMarkdown = hasUserText
                ? formatAssistantUserMessageMarkdown(entry.message.text)
                : "";
              return (
                <Pressable
                  accessible={false}
                  onPress={() => {
                    Keyboard.dismiss();
                  }}
                  className="items-end"
                >
                  <View className="max-w-[85%] items-end gap-2 self-end">
                    <AssistantMessageAttachments
                      environmentId={environmentId}
                      threadId={threadId}
                      attachments={entry.message.attachments}
                      alignEnd
                      onPressPreview={setPreviewFile}
                      onPressVideo={setPreviewVideo}
                      onOpenAttachment={openMessageFileAttachment}
                    />
                    {hasUserText ? (
                      <View
                        className="rounded-3xl rounded-tr-md bg-user-bubble px-3.5 py-2.5"
                        style={
                          props.isRainyWindow
                            ? {
                                borderWidth: 1,
                                borderColor: depthTokens.line,
                              }
                            : undefined
                        }
                      >
                        <SelectableMarkdownText
                          markdown={userMarkdown}
                          textStyle={markdownStyles.userBubbleNativeTextStyle}
                          preserveSoftBreaks
                        />
                      </View>
                    ) : null}
                  </View>
                </Pressable>
              );
            }
            const bodyText = entry.type === "sent-message" ? entry.text : entry.message.text;
            const hasBodyText = bodyText.trim().length > 0;
            const assistantAttachments = entry.type === "message" ? entry.message.attachments : [];
            const timeLabel = formatMessageTime(entry.createdAt, locale);
            return (
              <Pressable
                accessible={false}
                onPress={() => {
                  Keyboard.dismiss();
                }}
                className="flex-row items-start gap-2.5 pr-4"
              >
                <View className="pt-0.5">
                  <AssistantAvatarSvg
                    preset={props.chat.preset}
                    seed={props.chat.assistantThreadId}
                    appearance={props.themeAppearance}
                    size={28}
                    hideStatusDot
                  />
                </View>
                <View className="min-w-0 flex-1 gap-1.5">
                  <View className="flex-row items-center gap-1.5 px-0.5">
                    <AppText textRole="micro" className="font-t3-medium text-foreground-secondary">
                      {props.chat.name}
                    </AppText>
                    {timeLabel ? (
                      <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
                        {timeLabel}
                      </AppText>
                    ) : null}
                  </View>
                  <AssistantMessageAttachments
                    environmentId={environmentId}
                    threadId={threadId}
                    attachments={assistantAttachments}
                    alignEnd={false}
                    onPressPreview={setPreviewFile}
                    onPressVideo={setPreviewVideo}
                    onOpenAttachment={openMessageFileAttachment}
                  />
                  {hasBodyText ? (
                    <View
                      className={cn(
                        "rounded-2xl rounded-tl-md border px-3.5 py-2.5",
                        !props.cardStyle && "border-border-subtle/75 bg-card",
                      )}
                      style={props.cardStyle}
                    >
                      <SelectableMarkdownText
                        markdown={bodyText}
                        textStyle={markdownStyles.nativeTextStyle}
                        preserveSoftBreaks
                      />
                    </View>
                  ) : null}
                </View>
              </Pressable>
            );
          }}
          ListFooterComponent={
            subagentJumpBanner ||
            activePendingApproval ||
            activePendingUserInput ||
            hasUnhandledPendingRequest ||
            runtimeStatus ? (
              <Pressable
                accessible={false}
                onPress={() => {
                  Keyboard.dismiss();
                }}
                className={cn("gap-4", projection !== null && chatBubbles.length > 0 && "mt-4")}
              >
                {subagentJumpBanner ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={subagentJumpBanner.label}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      props.onOpenFullThread(
                        subagentJumpBanner.environmentId,
                        subagentJumpBanner.threadId,
                      );
                    }}
                    className="flex-row items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 active:opacity-75"
                    style={{
                      backgroundColor: depthTokens.statusWarnBg,
                      borderColor: depthTokens.statusWarnColor,
                    }}
                  >
                    <View className="min-w-0 flex-1 flex-row items-center gap-2">
                      <SymbolView
                        name="exclamationmark.triangle"
                        size={14}
                        tintColor={depthTokens.statusWarnColor}
                      />
                      <AppText
                        textRole="caption"
                        numberOfLines={2}
                        className="flex-1 font-t3-medium"
                        style={{ color: depthTokens.statusWarnColor }}
                      >
                        {subagentJumpBanner.label}
                      </AppText>
                    </View>
                    <SymbolView
                      name="arrow.up.right"
                      size={14}
                      tintColor={depthTokens.statusWarnColor}
                    />
                  </Pressable>
                ) : null}

                {activePendingApproval ? (
                  <PendingApprovalCard
                    canOperateThread={!operateDenied}
                    approval={activePendingApproval}
                    respondingApprovalId={respondingApprovalId}
                    onRespond={handleRespondToApproval}
                  />
                ) : null}

                {activePendingUserInput ? (
                  <View className="gap-3 rounded-[20px] border border-warning-border bg-card-alt p-4">
                    <View className="gap-1">
                      <AppText
                        textRole="micro"
                        className="font-t3-bold uppercase tracking-[1px] text-warning-foreground"
                      >
                        {gt("Waiting for your reply")}
                      </AppText>
                      <AppText textRole="body" className="font-t3-semibold text-foreground">
                        {gt("Answer the questions below to continue")}
                      </AppText>
                    </View>
                    {activePendingUserInput.questions.map((question) => {
                      const questionDraft = activeUserInputDraftMap[question.id];
                      const responseDisabled =
                        operateDenied ||
                        activePendingUserInput.responseCapability === "not_resumable" ||
                        respondingUserInputId === activePendingUserInput.requestId;
                      return (
                        <View key={question.id} className="gap-2">
                          {question.header ? (
                            <AppText
                              textRole="micro"
                              className="font-t3-semibold text-foreground-muted"
                            >
                              {question.header}
                            </AppText>
                          ) : null}
                          <AppText textRole="caption" className="leading-5 text-foreground">
                            {question.question}
                          </AppText>
                          {question.options.length > 0 ? (
                            <View className="gap-1.5">
                              {question.options.map((option) => {
                                const optionValue = option.value ?? option.label.trim();
                                const selected = isPendingUserInputOptionSelected(
                                  question,
                                  questionDraft,
                                  optionValue,
                                );
                                return (
                                  <Pressable
                                    key={optionValue}
                                    accessibilityRole={question.multiSelect ? "checkbox" : "radio"}
                                    accessibilityState={{
                                      checked: selected,
                                      disabled: responseDisabled,
                                    }}
                                    disabled={responseDisabled}
                                    onPress={() => {
                                      void Haptics.selectionAsync();
                                      handleSelectUserInputOption(
                                        activePendingUserInput.requestId,
                                        question,
                                        optionValue,
                                      );
                                    }}
                                    className={cn(
                                      "min-h-11 justify-center rounded-xl border px-3 py-2",
                                      selected
                                        ? "border-primary bg-primary/10"
                                        : "border-border bg-input",
                                    )}
                                  >
                                    <AppText
                                      textRole="caption"
                                      className={cn(
                                        "font-t3-semibold",
                                        selected ? "text-foreground" : "text-foreground-secondary",
                                      )}
                                    >
                                      {option.label}
                                    </AppText>
                                    {option.description && option.description !== option.label ? (
                                      <AppText
                                        textRole="micro"
                                        className="mt-0.5 text-foreground-muted"
                                      >
                                        {option.description}
                                      </AppText>
                                    ) : null}
                                  </Pressable>
                                );
                              })}
                            </View>
                          ) : null}
                          {question.allowCustomAnswer !== false ? (
                            <AppTextInput
                              editable={!responseDisabled}
                              value={questionDraft?.customAnswer ?? ""}
                              onChangeText={(value) =>
                                handleChangeUserInputCustomAnswer(
                                  activePendingUserInput.requestId,
                                  question.id,
                                  value,
                                )
                              }
                              placeholder={gt("Enter your own answer…")}
                              className="min-h-10 rounded-xl border border-input-border bg-input px-3 py-2 text-sm text-foreground"
                            />
                          ) : null}
                        </View>
                      );
                    })}
                    <View className="flex-row items-center gap-2">
                      <View className="flex-1">
                        <Button
                          label={gt("Submit reply")}
                          fullWidth
                          tone={activeUserInputAnswers ? "primary" : "secondary"}
                          disabled={
                            operateDenied ||
                            activePendingUserInput.responseCapability === "not_resumable" ||
                            respondingUserInputId === activePendingUserInput.requestId ||
                            activeUserInputAnswers === null
                          }
                          loading={respondingUserInputId === activePendingUserInput.requestId}
                          onPress={() => void handleSubmitUserInput()}
                        />
                      </View>
                      {activePendingUserInput.dismissible ? (
                        <Button
                          label={gt("Skip")}
                          tone="secondary"
                          disabled={
                            operateDenied ||
                            respondingUserInputId === activePendingUserInput.requestId
                          }
                          onPress={() => void handleDismissUserInput()}
                        />
                      ) : null}
                    </View>
                  </View>
                ) : null}

                {hasUnhandledPendingRequest ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => props.onOpenFullThread()}
                    className="flex-row items-center justify-between rounded-2xl border border-warning/40 bg-warning/12 px-3.5 py-2.5 active:opacity-75"
                  >
                    <AppText textRole="caption" className="font-t3-medium text-warning-foreground">
                      {gt("Open the full conversation to review pending actions")}
                    </AppText>
                    <SymbolView
                      name="arrow.up.right"
                      size={14}
                      tintColorClassName="accent-foreground"
                    />
                  </Pressable>
                ) : null}

                {runtimeStatus ? (
                  <View className="flex-row items-center gap-2 pl-10">
                    {runtimeStatus.spinning ? (
                      <AppActivityIndicator colorClassName={runtimeStatusIndicatorColor} />
                    ) : (
                      <SymbolView
                        name="exclamationmark.triangle"
                        size={13}
                        tintColorClassName={runtimeStatusIndicatorColor}
                      />
                    )}
                    <AppText textRole="caption" className={runtimeStatusTextClassName}>
                      {runtimeStatus.label}
                    </AppText>
                  </View>
                ) : null}
              </Pressable>
            ) : null
          }
        />

        <Animated.View className="px-3.5 pt-2" style={composerContainerStyle}>
          {showSlashCommandPopover ? (
            <View className="mb-2">
              <ComposerCommandPopover
                items={composerMenu.items}
                triggerKind={composerMenu.trigger?.kind ?? null}
                isLoading={composerMenu.isLoading}
                error={composerMenu.error}
                onSelect={composerMenu.onSelect}
              />
            </View>
          ) : null}
          {queuedRunCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("View {count} queued messages", { count: queuedRunCount })}
              onPress={() => props.onOpenFullThread()}
              className="mb-1.5 flex-row items-center justify-between rounded-2xl border border-border-subtle/70 bg-card/85 px-3 py-1.5 active:opacity-75"
              style={props.cardStyle}
            >
              <View className="flex-row items-center gap-1.5">
                <SymbolView name="list.number" size={12} tintColorClassName="accent-icon-muted" />
                <AppText textRole="micro" className="text-foreground-secondary">
                  {gt("Queued · {count} messages waiting", { count: queuedRunCount })}
                </AppText>
              </View>
              <SymbolView name="arrow.up.right" size={12} tintColorClassName="accent-icon-muted" />
            </Pressable>
          ) : null}
          {runtimeActive && hasDraft ? (
            <View className="mb-1.5 flex-row items-center gap-1.5 px-1">
              <Pressable
                accessibilityRole="button"
                accessibilityState={{
                  selected: effectiveFollowUpMode === "steer",
                  disabled: !canSteerActiveTurn,
                }}
                disabled={!canSteerActiveTurn}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setFollowUpMode("steer");
                }}
                className={cn(
                  "flex-row items-center gap-1 rounded-full px-2.5 py-1",
                  !canSteerActiveTurn && "opacity-45",
                )}
                style={{
                  backgroundColor:
                    effectiveFollowUpMode === "steer" ? depthTokens.inv : depthTokens.seg,
                }}
              >
                <SymbolView
                  name="arrow.turn.left.up"
                  size={11}
                  tintColor={
                    effectiveFollowUpMode === "steer" ? depthTokens.invInk : depthTokens.t2
                  }
                />
                <AppText
                  textRole="micro"
                  style={{
                    color: effectiveFollowUpMode === "steer" ? depthTokens.invInk : depthTokens.t2,
                    fontWeight: effectiveFollowUpMode === "steer" ? "600" : "500",
                  }}
                >
                  {gt("Steer")}
                </AppText>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: effectiveFollowUpMode === "queue" }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setFollowUpMode("queue");
                }}
                className="flex-row items-center gap-1 rounded-full px-2.5 py-1"
                style={{
                  backgroundColor:
                    effectiveFollowUpMode === "queue" ? depthTokens.inv : depthTokens.seg,
                }}
              >
                <SymbolView
                  name="list.number"
                  size={11}
                  tintColor={
                    effectiveFollowUpMode === "queue" ? depthTokens.invInk : depthTokens.t2
                  }
                />
                <AppText
                  textRole="micro"
                  style={{
                    color: effectiveFollowUpMode === "queue" ? depthTokens.invInk : depthTokens.t2,
                    fontWeight: effectiveFollowUpMode === "queue" ? "600" : "500",
                  }}
                >
                  {gt("Queue message")}
                </AppText>
              </Pressable>
            </View>
          ) : null}
          {draft.attachments.length > 0 ? (
            <View className="mb-2">
              <ComposerAttachmentStrip
                environmentId={environmentId}
                attachments={draft.attachments}
                onRemove={(id) => {
                  if (!sendingRef.current) removeComposerDraftAttachment(draftKey, id);
                }}
                onPressPreview={setPreviewFile}
                onPressVideo={(attachment, sourceIdentifier) =>
                  setPreviewVideo({ type: "local", attachment, sourceIdentifier })
                }
                onPressDocument={(attachment) =>
                  setPreviewFile({
                    kind: "document",
                    attachment,
                    name: attachment.name,
                    mimeType: attachment.mimeType,
                    sourceIdentifier: `draft-file:${attachment.id}`,
                  })
                }
              />
            </View>
          ) : null}
          <View
            className={cn(
              "flex-row items-end gap-2 rounded-3xl border px-3 py-1.5",
              !props.inputStyle && "border-input-border bg-input",
            )}
            style={props.inputStyle}
          >
            <ComposerAttachmentButton
              disabled={sending || operateDenied}
              supportsFiles={capabilities?.fileAttachments !== undefined}
              remainingSlots={Math.max(
                0,
                PROVIDER_SEND_TURN_MAX_ATTACHMENTS - draft.attachments.length,
              )}
              onPickMedia={attachmentActions.onPickDraftMedia}
              onPickVideos={attachmentActions.onPickDraftVideos}
              onAttachRecentPhotos={attachmentActions.onAttachRecentPhotos}
              onTakePhoto={attachmentActions.onTakeDraftPhoto}
              onPickFiles={attachmentActions.onPickDraftFiles}
            />
            <ComposerEditor
              ref={editorRef}
              draftKey={draftKey}
              environmentId={environmentId}
              multiline
              readOnly={sending || operateDenied}
              value={draft.text}
              onChangeText={(text) => setComposerDraftText(draftKey, text)}
              onSelectionChange={composerMenu.onSelectionChange}
              onOpenAttachment={(attachment) => {
                Keyboard.dismiss();
                navigation.navigate("ThreadAttachment", {
                  environmentId,
                  threadId,
                  attachmentId: attachment.attachmentId,
                  name: attachment.name,
                  mimeType: attachment.mimeType,
                  sizeBytes: String(attachment.sizeBytes),
                  draftKey,
                });
              }}
              placeholder={
                runtimeActive
                  ? gt("Steer {name}", { name: props.chat.name })
                  : gt("Send a message to {name}", { name: props.chat.name })
              }
              {...autoGrowEditor.editorProps}
              textStyle={{
                ...bodyText,
                color: themeVariables["--color-foreground"],
              }}
              style={{ flex: 1, height: autoGrowEditor.height }}
            />
            <View className="h-[44px] flex-row items-center gap-1.5">
              {runtimeActive && activeRunId ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("Stop reply")}
                  onPress={() => void handleStop()}
                  className="h-8 w-8 items-center justify-center rounded-full bg-subtle-strong active:opacity-75"
                >
                  <SymbolView name="stop.fill" size={12} tintColorClassName="accent-foreground" />
                </Pressable>
              ) : null}
              {!runtimeActive || !activeRunId || hasDraft || sending ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    runtimeActive
                      ? effectiveFollowUpMode === "steer"
                        ? gt("Steer")
                        : gt("Queue message")
                      : gt("Send message")
                  }
                  disabled={sending || operateDenied || !hasDraft}
                  onPress={() => void handleSend()}
                  className={cn(
                    "h-8 w-8 items-center justify-center rounded-full active:opacity-75",
                    hasDraft && !sending ? "bg-primary" : "bg-subtle-strong opacity-60",
                  )}
                >
                  {sending ? (
                    <AppActivityIndicator colorClassName="accent-primary-foreground" />
                  ) : (
                    <SymbolView
                      name={
                        runtimeActive
                          ? effectiveFollowUpMode === "steer"
                            ? "arrow.turn.left.up"
                            : "list.number"
                          : "arrow.up"
                      }
                      size={15}
                      tintColorClassName={
                        hasDraft ? "accent-primary-foreground" : "accent-icon-muted"
                      }
                    />
                  )}
                </Pressable>
              ) : null}
            </View>
          </View>
        </Animated.View>
        <AssistantConversationSheet
          open={conversationSheetOpen}
          assistantName={props.chat.name}
          conversations={conversations}
          currentConversationId={props.chat.conversationThreadId}
          appearance={props.themeAppearance}
          isRainyWindow={props.isRainyWindow}
          themeVariables={themeVariables}
          canOperate={!operateDenied}
          startingConversation={startingConversation}
          deletingConversationId={deletingConversationId}
          onSelectConversation={switchToConversation}
          onStartNewConversation={() => void handleStartNewConversation()}
          onDeleteConversation={handleDeleteConversation}
          onClose={() => setConversationSheetOpen(false)}
        />
        <FilePreviewModal source={previewFile} onRequestClose={() => setPreviewFile(null)} />
        <VideoPreviewModal source={previewVideo} onRequestClose={() => setPreviewVideo(null)} />
      </View>
    </View>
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

      <Modal
        visible={presetPickerOpen}
        transparent
        animationType="fade"
        onRequestClose={closePresetPicker}
      >
        <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: presetScrimColor }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Close specialist assistant menu")}
            onPress={closePresetPicker}
            style={{ flex: 1 }}
          />
          <View
            style={[
              presetSheetStyle,
              {
                maxHeight: "76%",
                paddingTop: 10,
                paddingBottom: Math.max(insets.bottom + 18, 28),
              },
            ]}
          >
            <View style={{ alignItems: "center", paddingBottom: 14 }}>
              <View
                style={{
                  width: 36,
                  height: 5,
                  borderRadius: 3,
                  backgroundColor: depthTokens.t4,
                }}
              />
            </View>

            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingHorizontal: 20,
                paddingBottom: 12,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
                <AppText
                  style={{
                    fontSize: 22,
                    lineHeight: 28,
                    fontWeight: "700",
                    color: depthTokens.t1,
                    includeFontPadding: false,
                  }}
                >
                  {gt("Add a specialist assistant")}
                </AppText>
                {hubSnapshot.presets.length > 0 ? (
                  <AppText
                    style={[
                      GLIMMER_TABULAR_NUM_STYLE,
                      {
                        fontSize: 13,
                        lineHeight: 18,
                        fontWeight: "500",
                        color: depthTokens.t3,
                      },
                    ]}
                  >
                    {hubSnapshot.presets.length}
                  </AppText>
                ) : null}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Close")}
                onPress={closePresetPicker}
                hitSlop={8}
                style={({ pressed }) => ({
                  width: 30,
                  height: 30,
                  borderRadius: 15,
                  backgroundColor: depthTokens.sheet2,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: pressed ? 0.6 : 1,
                })}
              >
                <SymbolView name="xmark" size={14} tintColor={depthTokens.t2} />
              </Pressable>
            </View>

            {hubSnapshot.presets.length === 0 ? (
              <View style={{ alignItems: "center", paddingHorizontal: 20, paddingVertical: 32 }}>
                <AppText style={{ fontSize: 14, color: depthTokens.t2 }}>
                  {gt("All built-in specialist assistants have been added")}
                </AppText>
              </View>
            ) : (
              <ScrollView showsVerticalScrollIndicator={false}>
                {hubSnapshot.presets.map((card, index) => {
                  const isCreating = creatingPreset === card.preset;
                  return (
                    <View key={card.key}>
                      {index > 0 ? (
                        <View
                          style={{
                            marginLeft: 74,
                            height: 1,
                            backgroundColor: depthTokens.line,
                          }}
                        />
                      ) : null}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={gt("Create and open {name}", { name: card.name })}
                        disabled={creatingPreset !== null}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          void handleCreateAssistant({
                            preset: card.preset,
                            name: card.name,
                            profile: card.profile,
                          });
                        }}
                        style={({ pressed }) => ({
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 14,
                          paddingVertical: 12,
                          paddingHorizontal: 20,
                          opacity:
                            creatingPreset !== null && !isCreating ? 0.55 : pressed ? 0.6 : 1,
                        })}
                      >
                        <AssistantAvatarSvg
                          preset={card.preset}
                          slotIndex={index}
                          appearance={themeAppearance}
                          eyeColor={depthTokens.sheet}
                          size={40}
                          hideStatusDot
                        />
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <AppText
                            numberOfLines={1}
                            style={{
                              fontSize: 17,
                              lineHeight: 22,
                              fontWeight: "500",
                              color: depthTokens.t1,
                              includeFontPadding: false,
                            }}
                          >
                            {card.name}
                          </AppText>
                          <AppText
                            numberOfLines={1}
                            style={{
                              marginTop: 1,
                              fontSize: 13,
                              lineHeight: 18,
                              fontWeight: "400",
                              color: depthTokens.t2,
                              includeFontPadding: false,
                            }}
                          >
                            {card.role}
                          </AppText>
                        </View>
                        <View
                          style={{
                            width: 30,
                            height: 30,
                            borderRadius: 15,
                            borderWidth: 1.5,
                            borderColor: depthTokens.t4,
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                          }}
                        >
                          {isCreating ? (
                            <AppActivityIndicator color={depthTokens.t2} />
                          ) : (
                            <SymbolView name="plus" size={14} tintColor={depthTokens.t2} />
                          )}
                        </View>
                      </Pressable>
                    </View>
                  );
                })}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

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
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setAndroidLongPressPayload(null)}
        >
          <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: presetScrimColor }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Close assistant actions")}
              onPress={() => setAndroidLongPressPayload(null)}
              style={{ flex: 1 }}
            />
            <View
              style={[
                presetSheetStyle,
                {
                  paddingTop: 10,
                  paddingBottom: Math.max(insets.bottom + 16, 24),
                },
              ]}
            >
              <View style={{ alignItems: "center", paddingBottom: 12 }}>
                <View
                  style={{
                    width: 36,
                    height: 5,
                    borderRadius: 3,
                    backgroundColor: depthTokens.t4,
                  }}
                />
              </View>
              <AppText
                numberOfLines={1}
                style={{
                  paddingHorizontal: 20,
                  paddingBottom: 10,
                  fontSize: 17,
                  lineHeight: 22,
                  fontWeight: "600",
                  color: depthTokens.t1,
                  includeFontPadding: false,
                }}
              >
                {androidLongPressPayload.assistant.title}
              </AppText>
              {buildLongPressOptions(androidLongPressPayload).map((option, index) => (
                <View key={option.id}>
                  {index > 0 ? (
                    <View
                      style={{
                        marginHorizontal: 20,
                        height: StyleSheet.hairlineWidth,
                        backgroundColor: depthTokens.line,
                      }}
                    />
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={option.label}
                    onPress={() => {
                      setAndroidLongPressPayload(null);
                      option.onPress();
                    }}
                    style={({ pressed }) => ({
                      minHeight: 50,
                      paddingHorizontal: 20,
                      paddingVertical: 12,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 12,
                      opacity: pressed ? 0.65 : 1,
                    })}
                  >
                    <SymbolView
                      name={option.icon}
                      size={17}
                      tintColor={option.destructive ? depthTokens.bad : depthTokens.t2}
                    />
                    <AppText
                      style={{
                        fontSize: 16,
                        lineHeight: 21,
                        fontWeight: "500",
                        color: option.destructive ? depthTokens.bad : depthTokens.t1,
                        includeFontPadding: false,
                      }}
                    >
                      {option.label}
                    </AppText>
                  </Pressable>
                </View>
              ))}
              <View
                style={{
                  marginTop: 6,
                  marginHorizontal: 20,
                  height: StyleSheet.hairlineWidth,
                  backgroundColor: depthTokens.line,
                }}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Cancel")}
                onPress={() => setAndroidLongPressPayload(null)}
                style={({ pressed }) => ({
                  minHeight: 48,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: pressed ? 0.65 : 1,
                })}
              >
                <AppText
                  style={{
                    fontSize: 15,
                    lineHeight: 20,
                    fontWeight: "600",
                    color: depthTokens.t2,
                    includeFontPadding: false,
                  }}
                >
                  {gt("Cancel")}
                </AppText>
              </Pressable>
            </View>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}
