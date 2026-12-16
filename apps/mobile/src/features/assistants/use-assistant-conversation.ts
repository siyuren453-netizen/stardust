import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { useGT, useMessages } from "gt-react-native";
import { removeComposerDraftAttachment } from "../../state/use-composer-drafts";
import { threadAllowsProviderSwitch } from "../../state/thread-provider-switching";
import { useAssistantConversationScroll } from "./use-assistant-conversation-scroll";

import { deriveReportedModelSelection } from "@t3tools/client-runtime/state/thread-execution";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { threadErrorText } from "@t3tools/client-runtime/state/threads";
import {
  buildPendingUserInputAnswers,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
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
  MessageId,
  type RunId,
  isCodexQuotaPoolEligibleProvider,
  type ChatFileAttachment,
  type ProviderApprovalDecision,
  type RuntimeRequestId,
} from "@t3tools/contracts";

import { StackActions, useNavigation } from "@react-navigation/native";
import { Effect } from "effect";
import * as Option from "effect/Option";
import * as Haptics from "expo-haptics";

import { useRef, useState } from "react";
import { Keyboard, Platform, type ViewStyle } from "react-native";

import { useAutoGrowComposerEditor } from "../../components/composerAutoGrow";
import { type ComposerEditorHandle } from "../../components/ComposerEditor";
import type { AppBarAction, AppBarMenu } from "../../components/ui/AppBar.types";
import { type AppSymbolName } from "../../components/ui/AppSymbol";
import * as Dialog from "../../components/ui/Dialog";
import { type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";

import {
  buildAssistantConversationItems,
  resolveFallbackConversationId,
  type AssistantConversationItem,
} from "../../custom/assistantProfiles";
import { m } from "../../i18n/messages";

import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";

import { scopedThreadKey } from "../../lib/scopedEntities";
import { buildMobileFailureRetryTurnInput } from "../../custom/FailureDiagnosticCard";
import { deriveReplyDetails } from "../threads/feed/replyDetails";
import {
  deriveRunMetricsByRunId,
  resolveTerminalAssistantMessageIds,
} from "../threads/feed/threadFeedDerivations";
import { buildThreadFeed, createThreadFeedCache } from "../../lib/threadActivity";
import { uuidv4 } from "../../lib/uuid";

import { uploadComposerAttachmentShared } from "../../state/composer-attachment-uploads";
import {
  useProject,
  useServerConfigs,
  useThreadShell,
  useThreadShells,
} from "../../state/entities";
import { useEnvironmentScopeDenied } from "../../state/session";
import {
  childThreadApprovalsAtom,
  environmentThreadDetails,
  threadEnvironment,
  useEnvironmentThread,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useComposerAttachmentActions } from "../../state/use-composer-attachment-actions";
import {
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  setComposerDraftText,
  useComposerDraft,
} from "../../state/use-composer-drafts";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useComposerTextRole } from "../settings/appearance/useScaledTextRole";
import {
  buildComposerModelOptions,
  isCodexQuotaPoolActiveForConfig,
  serverConfigForCwd,
} from "../../lib/modelOptions";
import type { ExistingThreadSettingsRouteParams } from "../threads/ThreadSettingsSheet";
import {
  normalizeMobileSlashCommandText,
  useComposerCommandMenu,
} from "../threads/use-composer-command-menu";
import { prepareAssistantMessage } from "./assistant-message";
import {
  compactAssistantTurn,
  resolveAssistantTurnAttempt,
  sameAssistantDraftContent,
  type AssistantTurnAttempt,
} from "./assistant-turn";

import {
  resolveAssistantComposerDispatchMode,
  resolveAssistantRuntimeStatus,
  selectAssistantChatBubbles,
  selectAssistantPendingSubagentTasks,
  type ActiveMobileAssistantChat,
  type AssistantFollowUpMode,
} from "./assistantHubWorkspaceLogic";

export function resolveConversationHistoryIcon(): AppSymbolName {
  return Platform.OS === "android"
    ? "clock"
    : {
        ios: "clock.arrow.circlepath",
        android: "chat",
      };
}

export interface MobileAssistantConversationViewProps {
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
}

export function useAssistantConversation(
  props: MobileAssistantConversationViewProps,
  isFocused: boolean,
) {
  const gt = useGT();
  const messages = useMessages();
  const { onBack } = props;
  const { themeVariables } = useAppearancePreferences();
  const depthTokens = getGlimmerDepthTokens(props.themeAppearance);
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
  const loadEarlierHistory = useAtomCommand(threadEnvironment.loadEarlierHistory, {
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
  const projection = Option.getOrNull(threadState.data);
  const scroll = useAssistantConversationScroll(isFocused && projection !== null);
  const history = threadState.history;
  const historyControls =
    projection !== null && (history.hasMoreHistory || history.error !== null)
      ? {
          hasMoreHistory: history.hasMoreHistory,
          loading: history.loading,
          error: history.error === null ? null : threadErrorText(history.error, messages),
          onLoadEarlier: () => {
            if (!history.hasMoreHistory || history.loading) return;
            scroll.preserveReadingPosition();
            void loadEarlierHistory({ environmentId, input: { threadId } });
          },
        }
      : undefined;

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
  const terminalReplies = resolveTerminalAssistantMessageIds(chatBubbles);
  const { runDurationMsByRunId, retrySources } = deriveReplyDetails(feed, projection?.runs);
  const replyMetrics = deriveRunMetricsByRunId({
    feed,
    presentedFeed: [],
    latestRun: null,
    runDurationMsByRunId,
  });
  const steps = feed.flatMap((entry) => (entry.type === "activity-group" ? entry.activities : []));

  const projectId = threadShell?.projectId ?? projection?.thread.projectId ?? null;
  const project = useProject(projectId === null ? null : scopeProjectRef(environmentId, projectId));
  const projectCwd =
    projection?.thread.worktreePath ?? threadShell?.worktreePath ?? project?.workspaceRoot ?? null;
  const currentModelSelection =
    draft.modelSelection ??
    threadShell?.modelSelection ??
    projection?.thread.modelSelection ??
    assistantShell?.modelSelection ??
    null;
  const selectedProviderStatus =
    serverConfig?.providers.find(
      (provider) => provider.instanceId === currentModelSelection?.instanceId,
    ) ?? null;
  const pooledCodexAccountCount =
    selectedProviderStatus &&
    isCodexQuotaPoolEligibleProvider(selectedProviderStatus) &&
    isCodexQuotaPoolActiveForConfig(serverConfig, projectId)
      ? (serverConfig?.providers.filter(isCodexQuotaPoolEligibleProvider).length ?? 0)
      : 0;
  const { modelOptions, currentModelOption } = buildComposerModelOptions(
    serverConfigForCwd(serverConfig, projectCwd),
    currentModelSelection,
    threadAllowsProviderSwitch({ thread: threadShell, projection })
      ? undefined
      : currentModelSelection?.instanceId,
    projectId,
  );
  const onOpenModelSettings = () => {
    Keyboard.dismiss();
    navigation.dispatch(
      StackActions.push("ThreadSettingsSheet", {
        environmentId,
        threadId,
        draftKey,
      } satisfies ExistingThreadSettingsRouteParams),
    );
  };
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
    onOpenModelPicker: onOpenModelSettings,
  });
  const showSlashCommandPopover =
    composerMenu.trigger !== null &&
    (composerMenu.items.length > 0 || composerMenu.isLoading || composerMenu.error !== null);

  const canCompact =
    props.connectionPhase === "connected" &&
    !operateDenied &&
    !sending &&
    !runtimeActive &&
    !activePendingApproval &&
    !activePendingUserInput &&
    chatBubbles.length > 0 &&
    serverConfig?.providers.some(
      (provider) =>
        provider.instanceId === projection?.thread.modelSelection.instanceId &&
        provider.slashCommands.some((cmd) => cmd.name === "compact"),
    ) === true;
  const compactContext = async () => {
    if (!canCompact || !projection || sendingRef.current) return null;
    sendingRef.current = true;
    setSending(true);
    return compactAssistantTurn(threadId, projection.thread, (input) =>
      startTurn({ environmentId, input }),
    ).finally(() => {
      sendingRef.current = false;
      setSending(false);
    });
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
        settings: {
          ...threadSettings,
          modelSelection:
            snapshot.modelSelection ?? threadShell?.modelSelection ?? threadSettings.modelSelection,
          runtimeMode:
            snapshot.runtimeMode ?? threadShell?.runtimeMode ?? threadSettings.runtimeMode,
        },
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
      scroll.followLatestMessage();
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

  const retryReply = async (runId: RunId) => {
    const source = retrySources.get(runId);
    if (!source || sendingRef.current || operateDenied || runtimeActive || !projection) return;
    sendingRef.current = true;
    setSending(true);
    const result = await startTurn({
      environmentId,
      input: buildMobileFailureRetryTurnInput({
        threadId,
        messageId: MessageId.make(uuidv4()),
        modelSelection: currentModelSelection,
        runtimeMode: projection.thread.runtimeMode,
        interactionMode: projection.thread.interactionMode,
        sourceUserMessage: source,
        fallbackText: gt("Retry the previous step."),
      }),
    });
    sendingRef.current = false;
    setSending(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        Dialog.alert(
          gt("Could not retry thread"),
          errorDisplayMessage(error, m) ?? gt("Try again."),
        );
      }
      return;
    }
    scroll.followLatestMessage();
  };

  const handleRemoveAttachment = (id: Parameters<typeof removeComposerDraftAttachment>[1]) => {
    if (!sendingRef.current) removeComposerDraftAttachment(draftKey, id);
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
    const targetModelSelection = currentModelSelection;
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

  return {
    scroll,
    threadId,
    handleRemoveAttachment,
    themeVariables,
    depthTokens,
    environmentId,
    operateDenied,
    editorRef,
    bodyText,
    autoGrowEditor,
    sending,
    startingConversation,
    deletingAssistant,
    conversationSheetOpen,
    setConversationSheetOpen,
    deletingConversationId,
    respondingApprovalId,
    respondingUserInputId,
    previewFile,
    setPreviewFile,
    previewVideo,
    setPreviewVideo,
    attachmentActions,
    setFollowUpMode,
    projection,
    queuedRunCount,
    runtimeActive,
    activeRunId,
    canSteerActiveTurn,
    effectiveFollowUpMode,
    hasDraft,
    activePendingApproval,
    activePendingUserInput,
    subagentJumpBanner,
    hasUnhandledPendingRequest,
    runtimeStatus,
    runtimeStatusIndicatorColor,
    runtimeStatusTextClassName,
    chatBubbles,
    projectTitle:
      project && !project.isScratch && project.title !== "No project" ? project.title : null,
    terminalReplies,
    retrySources,
    replyMetrics,
    retryReply,
    steps,
    historyControls,
    composerMenu,
    showSlashCommandPopover,
    handleSend,
    canCompact,
    compactContext,
    handleStop,
    handleRespondToApproval,
    activeUserInputDraftMap,
    activeUserInputAnswers,
    handleSelectUserInputOption,
    handleChangeUserInputCustomAnswer,
    handleSubmitUserInput,
    handleDismissUserInput,
    conversations,
    hasMultipleConversations,
    conversationCountBadge,
    historyConversationIcon,
    headerBadgeBg,
    headerBadgeInk,
    openConversationSheet,
    switchToConversation,
    handleStartNewConversation,
    handleDeleteConversation,
    confirmDeleteAssistant,
    historyConversationAction,
    newConversationAction,
    assistantManageMenu,
    openMessageFileAttachment,
    draftKey,
    currentModelSelection,
    currentModelOption,
    modelOptions,
    reportedModelSelection: projection === null ? null : deriveReportedModelSelection(projection),
    selectedProviderStatus,
    codexQuotaPool: pooledCodexAccountCount >= 2 ? { accountCount: pooledCodexAccountCount } : null,
    serverConfig: serverConfig ?? null,
    onOpenModelSettings,
    draft,
    capabilities,
  };
}
