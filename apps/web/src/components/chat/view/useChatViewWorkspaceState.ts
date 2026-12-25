import { useAtomValue } from "@effect/atom-react";
import type { LegendListRef } from "@legendapp/list/react";
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { clampFileAttachmentUploadBytes } from "@t3tools/client-runtime/state/attachments";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import { presentProviderStarting } from "@t3tools/client-runtime/state/thread-execution";
import { resolveWorktreeRepositorySelection } from "@t3tools/client-runtime/state/thread-repositories";
import { threadCanSteer } from "@t3tools/client-runtime/state/thread-workflows";
import {
  codexFeedbackMessage,
  deriveWorkspaceMutationId,
  isCompleteTurnItemRow,
  type CodexFeedbackSubmission,
} from "@t3tools/client-runtime/state/threads";
import { resolveThreadReferenceCopyTarget } from "@t3tools/client-runtime/thread-reference";
import type {
  EnvironmentId,
  MessageId,
  ModelSelection,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { backgroundWorkDefersThreadCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";
import { useMessages } from "gt-react";
import { type Dispatch, type RefObject, type SetStateAction, useState } from "react";
import type {
  ComposerThreadTarget,
  DraftId,
  DraftThreadEnvMode,
  DraftThreadState,
} from "../../../composerDraftStore";
import { configuredHostedAppUrl } from "../../../hostedPairing";
import { useIncrementalTimelineEntries } from "../../../hooks/useIncrementalTimelineEntries";
import { useOpenPanelPullRequestUrl } from "../../../hooks/useOpenPanelPullRequestUrl";
import { useProactivePanels } from "../../../hooks/useProactivePanels";
import { usePullRequestLinking } from "../../../hooks/usePullRequestLinking";
import { useRightPanelSurfaceClose } from "../../../hooks/useRightPanelSurfaceClose";
import { useStableCallback } from "../../../hooks/useStableCallback";
import { useWorkspaceRevision } from "../../../hooks/useWorkspaceRevision";
import { useWorktreeRepositoryChoices } from "../../../hooks/useWorktreeRepositoryChoices";
import { shortcutLabelForCommand } from "../../../keybindings";
import { useRemoteOpenState } from "../../../remoteOpen";
import {
  deriveActiveWorkStartedAt,
  derivePhase,
  findRevertCheckpoint,
  isLatestRunSettled,
  type TimelineEntry,
} from "../../../session-logic";
import { useDeviceState } from "../../../state/device";
import { useThreadCheckpointSummaries } from "../../../state/entities";
import { hostEnvironmentIdAtom } from "../../../state/primaryEnvironment";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../../../state/server";
import { useAtomCommand } from "../../../state/use-atom-command";
import {
  useKnownTerminalSessions,
  useThreadRunningTerminalIds,
} from "../../../state/terminalSessions";
import { chatGitStatusAtom, NO_CHAT_GIT_STATUS_ATOM, vcsEnvironment } from "../../../state/vcs";
import type { selectThreadTerminalUiState } from "../../../terminalUiStateStore";
import type { ChatMessage } from "../../../types";
import { useRememberedWorktreeRepositories } from "../../../worktreeRepositoryChoiceStore";
import {
  offersWorkspaceModes,
  resolveEffectiveEnvMode,
  resolveLocalCheckoutBranchMismatch,
  shouldShowComposerContextStrip,
} from "../../BranchToolbar.logic";
import {
  deriveAvailableRevertTurnCounts,
  deriveThreadPendingBackgroundTasks,
  deriveTimelineWorking,
  isThreadEnvironmentLocked,
  recallCheckoutIsRepo,
  resolveDraftHeroState,
  resolveSendEnvMode,
} from "../../ChatView.logic";
import type { ChatComposerHandle } from "../ChatComposer";
import { hasAvailableCompactionProvider } from "../compaction.logic";
import { shouldShowOpenInPicker } from "../OpenInPicker.logic";
import { useOpenFavoriteEditorShortcut } from "../OpenInPickerShortcut";
import type {
  createOptimisticBlobPreviews,
  reconcileOptimisticUserMessages,
} from "../optimisticUserMessages";
import { useAttachmentPreviewHandoff } from "../useAttachmentPreviewHandoff";
import { type TerminalLaunchContext, useChatTerminalActions } from "../useChatTerminalActions";
import { useDraftEnvironmentRouting } from "../useDraftEnvironmentRouting";
import { useDraftHeroLayoutTransition } from "../useDraftHeroLayoutTransition";
import { useLocalDispatchState } from "../useLocalDispatchState";
import { usePendingThreadRequests } from "../usePendingThreadRequests";
import { useProjectCloneBanner } from "../useProjectCloneBanner";
import { useProjectScriptEditing } from "../useProjectScriptEditing";
import { usePullRequestDraftThread } from "../usePullRequestDraftThread";
import { useRightPanelActions } from "../useRightPanelActions";
import { useSystemComposerBanners } from "../useSystemComposerBanners";
import { useTimelineFollow } from "../useTimelineFollow";
import { useUsageLimitsPanel } from "../useUsageLimitsPanel";
import { useWorktreeSetup } from "../useWorktreeSetup";
import { getConfiguredPreviewUrls } from "../../preview/previewEmptyStateLogic";
import { threadPullRequestPanelTarget } from "../../pullRequest/pullRequestDetail.logic";
import { useThreadLinkedPullRequest } from "../../pullRequest/useThreadLinkedPullRequest";
import {
  ACTIVE_RUN_STATUSES,
  deriveActiveTerminalInfo,
  deriveCompactionState,
  deriveProviderSubagentLabels,
  EMPTY_AUTO_UPDATE_ENVIRONMENTS,
  EMPTY_USAGE_LIMIT_SOURCES,
} from "./chatViewHelpers";
import type { useChatViewThreadData } from "./useChatViewThreadData";
import type { useThreadPanelAndSurfacesState } from "./useThreadPanelAndSurfacesState";
import { shallow } from "zustand/vanilla/shallow";

type ThreadData = ReturnType<typeof useChatViewThreadData>;
type PanelState = ReturnType<typeof useThreadPanelAndSurfacesState>;
type TerminalUiState = ReturnType<typeof selectThreadTerminalUiState>;
type OptimisticState = ReturnType<typeof reconcileOptimisticUserMessages>;
type OptimisticBlobPreviews = ReturnType<typeof createOptimisticBlobPreviews>;

export function useChatViewWorkspaceState(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly routeKind: "server" | "draft";
  readonly draftId: DraftId | null;
  readonly draftThread: DraftThreadState | null;
  readonly routeThreadRef: ScopedThreadRef;
  readonly routeThreadKey: string;
  readonly embedded: boolean;
  readonly backgroundThread: boolean;
  readonly clientSettingsHydrated: boolean;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly setComposerDraftPrompt: (target: ComposerThreadTarget, prompt: string) => void;
  readonly setThreadError: (targetThreadId: ThreadId | null, error: string | null) => void;
  readonly onDiffPanelOpen: (() => void) | undefined;
  readonly terminalUiState: TerminalUiState;
  readonly terminalUiLaunchContext: TerminalLaunchContext | null;
  readonly setTerminalUiLaunchContext: Dispatch<SetStateAction<TerminalLaunchContext | null>>;
  readonly feedbackSubmissions: ReadonlyArray<CodexFeedbackSubmission>;
  readonly optimisticState: OptimisticState;
  readonly optimisticBlobPreviews: OptimisticBlobPreviews;
  readonly setHeldOptimisticUserMessages: Dispatch<SetStateAction<OptimisticState>>;
  readonly composerTimelineInset: number;
  readonly timelineAnchorMessageId: MessageId | null;
  readonly setTimelineAnchor: Dispatch<
    SetStateAction<{ readonly threadKey: string | null; readonly messageId: MessageId | null }>
  >;
  readonly multipleModelSelections: ReadonlyArray<ModelSelection> | null;
  readonly data: ThreadData;
  readonly panelState: PanelState;
  readonly promptRef: RefObject<string>;
  readonly composerRef: RefObject<ChatComposerHandle | null>;
  readonly legendListRef: RefObject<LegendListRef | null>;
  readonly sendInFlightRef: RefObject<boolean>;
}) {
  const { data, panelState, promptRef, composerRef, legendListRef, sendInFlightRef } = input;
  const messages = useMessages();
  const runningTerminalIds = useThreadRunningTerminalIds({
    environmentId: data.activeThread?.environmentId ?? null,
    threadId: data.activeThreadId,
  });
  const activeThreadKnownSessionsRaw = useKnownTerminalSessions({
    environmentId: data.activeThread?.environmentId ?? null,
    threadId: data.activeThreadId,
  });
  const { orderedIds: activeServerOrderedTerminalIds, labelsById: activeTerminalLabelsById } =
    deriveActiveTerminalInfo({
      activeThreadId: data.activeThreadId,
      knownSessionsRaw: activeThreadKnownSessionsRaw,
      messages,
    });
  const canReuseTerminal = activeThreadKnownSessionsRaw !== null;

  const latestRunSettled = isLatestRunSettled(data.activeLatestRun, data.activeRuntime);
  const { projectCloneBannerItem, projectCloneSendBlockReason } = useProjectCloneBanner(
    data.activeProjectRef,
  );
  const configuredPreviewUrls = getConfiguredPreviewUrls(data.activeProjectScripts);
  const pullRequestLinking = usePullRequestLinking(input.environmentId);
  const linkCheckoutPullRequest = useStableCallback((threadRef: ScopedThreadRef, url: string) => {
    pullRequestLinking.changeLink(threadRef, url, true).catch((error: unknown) => {
      console.warn("Failed to link the checked-out pull request to its thread.", error);
    });
  });
  const { handlePreparedPullRequestThreadStable, openPullRequestDialogStable } =
    usePullRequestDraftThread({
      routeKind: input.routeKind,
      draftId: input.draftId,
      settings: data.settings,
      projectGroupingSettings: data.projectGroupingSettings,
      activeProject: data.activeProject,
      activeThreadKey: data.activeThreadKey,
      isServerThread: data.isServerThread,
      canCheckoutPullRequestIntoThread: data.canCheckoutPullRequestIntoThread,
    });

  const pullRequestsCapabilityKnown = data.serverConfig !== null;
  const supportsPullRequests = data.serverConfig !== null && data.settings.pullRequestsEnabled;
  const attachmentEnvironmentConfig =
    data.environmentById.get(input.environmentId)?.serverConfig ?? null;
  const attachmentUploadsCapabilityKnown = attachmentEnvironmentConfig !== null;
  const supportsQuestionAttachments = attachmentEnvironmentConfig !== null;
  const supportsAttachmentUploads = attachmentEnvironmentConfig !== null;
  const advertisedFileAttachmentBytes =
    attachmentEnvironmentConfig?.environment.capabilities.fileAttachments?.maxUploadBytes ?? null;
  const maxFileAttachmentBytes =
    advertisedFileAttachmentBytes === null
      ? null
      : clampFileAttachmentUploadBytes(advertisedFileAttachmentBytes);
  const envLocked =
    Boolean(data.activeThread) &&
    isThreadEnvironmentLocked({
      messageCount: data.activeMessageCount,
      hasRuntime: data.activeRuntime !== null,
      activeProviderThreadId: data.serverThread?.activeProviderThreadId ?? null,
    });
  const canChangeEnvironment =
    data.hasMultipleEnvironments &&
    !envLocked &&
    input.draftId !== null &&
    !input.draftThread?.promotedTo;
  const automaticEnvironment = Boolean(
    input.clientSettingsHydrated &&
    input.draftId &&
    !envLocked &&
    data.canAutoBalanceEnvironments &&
    data.loadBalancingSettings.loadBalancingEnabled &&
    input.draftThread?.environmentSelection !== "manual" &&
    (!data.composerHasAttachments || Boolean(input.draftThread?.loadBalancedEnvironmentId)) &&
    (!input.draftThread?.branch || input.draftThread.environmentSelection === "auto") &&
    !input.draftThread?.worktreePath,
  );
  const autoUpdateEnvironments = automaticEnvironment
    ? data.logicalProjectEnvironments.flatMap(({ environmentId: envId }) => {
        const environment = data.environmentById.get(envId);
        return environment ? [environment] : [];
      })
    : EMPTY_AUTO_UPDATE_ENVIRONMENTS;
  const systemComposerBannerItems = useSystemComposerBanners({
    activeEnvironment: data.activeEnvironment,
    activeEnvironmentUnavailable: data.activeEnvironmentUnavailable,
    activeEnvironmentUnavailableState: data.activeEnvironmentUnavailableState,
    activeThreadEnvironmentId: data.activeThread?.environmentId ?? null,
    serverConfig: data.serverConfig,
    hasMultipleRegisteredEnvironments: data.environments.length > 1,
    automaticEnvironment,
    autoUpdateEnvironments,
  });

  const phase = derivePhase(data.activeRuntime);
  const pendingRequests = usePendingThreadRequests({
    environmentId: input.environmentId,
    activeThreadId: data.activeThreadId,
    serverProjection: data.serverProjection,
    supportsQuestionAttachments,
    composerDraftTarget: input.composerDraftTarget,
    setComposerDraftPrompt: input.setComposerDraftPrompt,
    promptRef,
    composerRef,
    setThreadError: input.setThreadError,
  });
  const [heldApprovalRequestIds, setHeldApprovalRequestIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const onHeldRequestIdsChange = useStableCallback((requestIds: ReadonlySet<string>) => {
    setHeldApprovalRequestIds((current) => (shallow(current, requestIds) ? current : requestIds));
  });
  const usageLimitsKey =
    data.activeProviderInstanceId === null ||
    (data.isServerThread && data.activeThread === undefined)
      ? null
      : [
          input.routeThreadKey,
          data.activeProviderInstanceId,
          data.activeThread?.latestRun?.runId ?? "",
          pendingRequests.activePendingApproval?.requestId ??
            pendingRequests.activePendingUserInput?.requestId ??
            "",
        ].join(":");
  const usageLimits = useUsageLimitsPanel({
    environmentId: input.environmentId,
    threadKey: input.routeThreadKey,
    panelKey: usageLimitsKey,
    providerInstanceId: data.activeProviderInstanceId,
    model: data.activeUsageModel,
    providerDriver: data.activeProviderStatus?.driver ?? null,
    providers: data.providerStatuses,
    sources: data.serverConfig?.usageLimitSources ?? EMPTY_USAGE_LIMIT_SOURCES,
  });
  const localDispatch = useLocalDispatchState({
    environmentId: input.environmentId,
    activeThread: data.activeThread,
    activeLatestRun: data.activeLatestRun,
    latestUserMessageId:
      data.serverProjection?.messages.findLast((message) => message.role === "user")?.id ?? null,
    phase,
    activePendingApproval: pendingRequests.activePendingApproval?.requestId ?? null,
    activePendingUserInput: pendingRequests.activePendingUserInput?.requestId ?? null,
    threadError: data.threadError,
  });

  const optimisticUserMessages = input.optimisticState.messages;
  const { compactCommandIsActive, compactionRunning, isCompacting } = deriveCompactionState({
    isSendBusy: localDispatch.isSendBusy,
    phase,
    optimisticUserMessages,
    serverVisibleTurnItems: data.serverVisibleTurnItems,
    activeActivityRun: data.activeActivityRun,
    activeRuntime: data.activeRuntime,
  });
  const canSteer = threadCanSteer(data.serverProjection, {
    compactCommandIsActive,
    compactionRunning,
    activeRunId: data.activeRuntime?.activeRunId,
  });
  const isWorking = deriveTimelineWorking({
    phase,
    isSendBusy: localDispatch.isSendBusy,
    isCompacting,
    runlessWorkStartedAt: data.runlessWorkStartedAt,
  });
  const pendingBackgroundTasks = deriveThreadPendingBackgroundTasks(data.serverProjection);
  const activeWorkStartedAt =
    deriveActiveWorkStartedAt(
      data.activeActivityRun,
      data.activeRuntime,
      localDispatch.localDispatchStartedAt,
    ) ?? data.runlessWorkStartedAt;
  const providerStartingRun =
    data.activeActivityRun?.providerStartingLabelMsg !== undefined
      ? data.activeActivityRun
      : localDispatch.isSendBusy &&
          data.selectedProviderEntry !== undefined &&
          (data.activeActivityRun === null ||
            !ACTIVE_RUN_STATUSES.has(data.activeActivityRun.status))
        ? presentProviderStarting({
            instanceId: data.selectedProviderEntry.instanceId,
            driver: data.selectedProviderEntry.driverKind,
          })
        : null;
  const activeRunPreparing = data.activeActivityRun?.status === "preparing";
  const sendQueuesBehindSetup =
    data.isServerThread && (activeRunPreparing || data.activeActivityRun?.status === "starting");
  const [setupQueueSendThreadKey, setSetupQueueSendThreadKey] = useState<string | null>(null);

  const { timelineAttachmentUrlById } = useAttachmentPreviewHandoff({
    environmentId: input.environmentId,
    threadId: input.threadId,
    serverVisibleTurnItems: data.serverVisibleTurnItems,
    handoff: input.optimisticState.handoff,
    blobPreviews: input.optimisticBlobPreviews,
    setOptimisticUserMessages: input.setHeldOptimisticUserMessages,
  });
  const anchoredTimelineMessages = input.feedbackSubmissions.flatMap((submission) =>
    submission.status === "interrupted"
      ? []
      : [
          { ...codexFeedbackMessage(submission, "user", messages), runId: null },
          { ...codexFeedbackMessage(submission, "assistant", messages), runId: null },
        ],
  );
  const timelineEntriesInput = {
    optimisticMessages: optimisticUserMessages,
    anchoredMessages: anchoredTimelineMessages,
    attachmentUrlById: timelineAttachmentUrlById,
    ...(data.serverProjection === null
      ? {}
      : {
          attempts: data.serverProjection.attempts,
          nodes: data.serverProjection.nodes,
          plans: data.serverProjection.plans,
        }),
  };
  const serverTimelineRows = data.serverVisibleTurnItems.every(isCompleteTurnItemRow)
    ? data.serverVisibleTurnItems
    : data.serverVisibleTurnItems.filter(isCompleteTurnItemRow);
  const hasStreamedTimelineRows =
    data.isServerThread && serverTimelineRows.length !== data.serverVisibleTurnItems.length;
  const serverTimelineEntries = useIncrementalTimelineEntries(data.activeThreadKey, {
    ...timelineEntriesInput,
    visibleTurnItems: serverTimelineRows,
  });
  const draftTimelineEntries = optimisticUserMessages.map(
    (message) =>
      ({
        id: message.id,
        kind: "message",
        createdAt: message.createdAt,
        message,
      }) as const,
  );
  const timelineEntries = data.isServerThread ? serverTimelineEntries : draftTimelineEntries;
  const messageTimelineEntries = timelineEntries.filter((entry) => entry.kind === "message");
  const [stablePromptHistory, setStablePromptHistory] =
    useState<ReadonlyArray<TimelineEntry>>(messageTimelineEntries);
  const promptHistoryEntries =
    stablePromptHistory.length === messageTimelineEntries.length &&
    stablePromptHistory.every((entry, index) => entry === messageTimelineEntries[index])
      ? stablePromptHistory
      : messageTimelineEntries;
  if (promptHistoryEntries !== stablePromptHistory) {
    setStablePromptHistory(promptHistoryEntries);
  }
  const timelineMessages: ChatMessage[] = promptHistoryEntries.flatMap((entry) =>
    entry.kind === "message" ? [entry.message] : [],
  );
  const timelineEmpty = timelineEntries.length === 0 && !hasStreamedTimelineRows;
  const displayedTimelineKey = data.activeThreadKey ?? input.routeThreadKey;
  const displayedThreadRef = parseScopedThreadKey(displayedTimelineKey);

  const worktreeSetupState = useWorktreeSetup({
    routeThreadRef: input.routeThreadRef,
    ownerKey: input.draftId ?? input.routeThreadKey,
    activeThread: data.activeThread,
    threadRef: data.activeThreadRef,
    serverProjection: data.serverProjection,
    activityRun: data.activeActivityRun,
    localPreparing: localDispatch.isPreparingWorktree,
    sendQueuesBehindSetup,
    followUpSent: timelineMessages.filter((message) => message.role === "user").length > 1,
  });
  const onCancelWorktreeSetupStable = useStableCallback(() => void worktreeSetupState.cancel());
  const [dockedDraftHeroThreadKey, setDockedDraftHeroThreadKey] = useState<string | null>(null);
  const draftHeroDockRequested =
    data.activeThreadKey !== null && dockedDraftHeroThreadKey === data.activeThreadKey;
  const isDraftHeroState = resolveDraftHeroState({
    isLocalDraftThread: data.isLocalDraftThread,
    hasTimelineEntries: !timelineEmpty,
    isWorking,
    draftHeroDockRequested,
    backgroundSubmissionPending: localDispatch.backgroundSubmissionPending,
    hasWorktreeSetupCard: worktreeSetupState.worktreeSetup !== null,
  });
  const draftHeroTransition = useDraftHeroLayoutTransition(
    isDraftHeroState,
    panelState.panelAnimationsActive,
    panelState.panelAnimationDurationMs,
  );

  const turnDiffSummaries = useThreadCheckpointSummaries(data.routeThreadDetailRef);
  const availableRevertTurnCounts = deriveAvailableRevertTurnCounts(data.serverProjection);
  const threadStartCheckpointAvailable =
    !data.serverThreadHistory.hasMoreHistory &&
    findRevertCheckpoint(data.serverProjection, 0) !== undefined;
  const workspaceMutationId = deriveWorkspaceMutationId(
    data.serverVisibleTurnItems,
    turnDiffSummaries.at(-1)?.completedAt ?? null,
  );
  const gitStatusCwd = data.activeThread?.worktreePath ?? data.gitCwd;
  const gitStatusAtom =
    gitStatusCwd === null
      ? null
      : vcsEnvironment.status({
          environmentId: input.environmentId,
          input: { cwd: gitStatusCwd },
        });
  const workspaceRevision = useWorkspaceRevision({
    threadKey: data.activeThreadKey,
    unloaded:
      data.routeThreadDetailRef !== null &&
      data.threadStatus !== "live" &&
      data.threadStatus !== "deleted" &&
      !threadRuntimeIsActive(data.serverThreadShell?.runtime),
    mutationId: workspaceMutationId,
  });
  const refreshGitStatus = useAtomCommand(vcsEnvironment.refreshStatus, { reportFailure: false });
  const gitStatusQuery = {
    data: useAtomValue(gitStatusAtom ? chatGitStatusAtom(gitStatusAtom) : NO_CHAT_GIT_STATUS_ATOM),
    refresh: () => {
      if (gitStatusCwd !== null) {
        void refreshGitStatus({
          environmentId: input.environmentId,
          input: { cwd: gitStatusCwd },
        });
      }
    },
  };
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const scriptKeybindings =
    useAtomValue(serverEnvironment.configValueAtom(input.environmentId))?.keybindings ??
    DEFAULT_RESOLVED_KEYBINDINGS;
  const openInEnvironmentId = data.activeThread?.environmentId ?? input.environmentId;
  const availableEditors =
    useAtomValue(serverEnvironment.configValueAtom(openInEnvironmentId))?.availableEditors ?? [];
  const hostEnvironmentId = useAtomValue(hostEnvironmentIdAtom);
  const remoteOpenState = useRemoteOpenState(openInEnvironmentId);
  const showOpenInPicker = shouldShowOpenInPicker({
    activeProjectName: data.activeProject?.title,
    activeThreadEnvironmentId: openInEnvironmentId,
    primaryEnvironmentId: data.primaryEnvironment?.environmentId ?? null,
    hostEnvironmentId,
    remoteOpenMode: remoteOpenState.mode,
  });
  useOpenFavoriteEditorShortcut({
    enabled: showOpenInPicker && !input.backgroundThread,
    environmentId: openInEnvironmentId,
    keybindings,
    availableEditors,
    openInCwd: data.gitCwd,
  });

  const manualCompactionProviderAvailable = hasAvailableCompactionProvider({
    providers: data.providerInstanceEntries,
    driverKind: data.selectedProvider,
    instanceId: data.activeProviderInstanceId,
    lockedInstanceId: data.lockedProvider
      ? (data.activeRuntime?.providerInstanceId ??
        data.activeThread?.modelSelection.instanceId ??
        null)
      : null,
  });
  const activeProjectCwd = data.activeProject?.workspaceRoot ?? null;
  const activeThreadWorktreePath = data.activeThread?.worktreePath ?? null;
  const activeWorkspaceRoot = activeThreadWorktreePath ?? activeProjectCwd ?? undefined;
  const activeTerminalLaunchContext =
    input.terminalUiLaunchContext?.threadId === data.activeThreadId
      ? input.terminalUiLaunchContext
      : null;
  const liveIsGitRepo = gitStatusQuery.data?.isRepo;
  const knownIsGitRepo = liveIsGitRepo ?? recallCheckoutIsRepo(input.environmentId, gitStatusCwd);
  const isGitRepo = knownIsGitRepo ?? true;
  const diffAvailable =
    isGitRepo ||
    (data.activeProject?.trackedFolders?.length ?? 0) > 0 ||
    turnDiffSummaries.some((summary) => summary.repositories !== undefined);
  const showProviderSubagentBar = data.isProviderSubagent;
  const composerMounted = !showProviderSubagentBar;
  const { modelLabel: providerSubagentModelLabel, effortLabel: providerSubagentEffortLabel } =
    deriveProviderSubagentLabels({
      selectedProviderEntry: data.selectedProviderEntry,
      activeThread: data.activeThread,
      reportedModelSelection: data.reportedModelSelection,
    });
  const showComposerContextStrip =
    !input.embedded &&
    shouldShowComposerContextStrip({
      isDraftHeroState,
      persistInActiveThreads: data.settings.persistComposerContextStrip,
      hasActiveProject: data.activeProject !== null && !showProviderSubagentBar,
      isGitRepo,
      showEnvironmentIndicator: data.showComposerEnvironmentIndicator,
    });
  const terminalShortcutLabelOptions = {
    context: {
      terminalFocus: true,
      terminalOpen: Boolean(input.terminalUiState.terminalOpen),
    },
  };
  const splitTerminalShortcutLabel = shortcutLabelForCommand(
    keybindings,
    "terminal.split",
    terminalShortcutLabelOptions,
  );
  const splitTerminalVerticalShortcutLabel = shortcutLabelForCommand(
    keybindings,
    "terminal.splitVertical",
    terminalShortcutLabelOptions,
  );
  const newTerminalShortcutLabel = shortcutLabelForCommand(
    keybindings,
    "terminal.new",
    terminalShortcutLabelOptions,
  );
  const closeTerminalShortcutLabel = shortcutLabelForCommand(
    keybindings,
    "terminal.close",
    terminalShortcutLabelOptions,
  );

  const draftEnvironmentRouting = useDraftEnvironmentRouting({
    draftId: input.draftId,
    draftThread: input.draftThread,
    envLocked,
    automaticEnvironment,
    logicalProjectEnvironments: data.logicalProjectEnvironments,
    environmentById: data.environmentById,
    providersByEnvironment: data.providersByEnvironment,
    loadBalancingSettings: data.loadBalancingSettings,
    referencedThreadContexts: data.referencedThreadContexts,
    activeProviderInstanceId: data.activeProviderInstanceId,
    selectedProvider: data.selectedProvider,
    composerHasAttachments: data.composerHasAttachments,
    activeProjectKey: data.activeProjectKey,
    activeProjectIsScratch: data.activeProjectIsScratch,
    projectGroupingSettings: data.projectGroupingSettings,
    sendInFlightRef,
  });

  const terminalActions = useChatTerminalActions({
    environmentId: input.environmentId,
    composerRef,
    terminalUiState: input.terminalUiState,
    activeThread: data.activeThread,
    activeThreadId: data.activeThreadId,
    activeThreadRef: data.activeThreadRef,
    activeProject: data.activeProject,
    activeRightPanelSurface: panelState.activeRightPanelSurface,
    runningTerminalIds,
    activeServerOrderedTerminalIds,
    activeTerminalLabelsById,
    panelTerminalIds: panelState.panelTerminalIds,
    canReuseTerminal,
    gitCwd: data.gitCwd,
    setTerminalUiLaunchContext: input.setTerminalUiLaunchContext,
    setThreadError: input.setThreadError,
  });
  const projectScriptEditing = useProjectScriptEditing({
    environmentId: input.environmentId,
    project: data.activeProject,
    scripts: data.activeProjectScripts,
    settings: data.settings,
  });

  const supportsThreadPullRequests =
    data.serverConfig !== null && data.settings.pullRequestsEnabled;
  const visiblePullRequests = visibleThreadPullRequests(
    (data.activeThreadShell ?? data.activeThread)?.pullRequests ?? [],
  );
  const visiblePullRequestCount = visiblePullRequests.length;
  const pullRequestsSurfaceAvailable =
    data.isServerThread && supportsThreadPullRequests && visiblePullRequestCount > 0;
  const linkedItemsSurfaceAvailable =
    pullRequestsSurfaceAvailable ||
    (data.isServerThread &&
      data.settings.issuesEnabled &&
      (data.activeThreadShell?.issues?.length ?? 0) > 0);
  const { state: deviceState, loaded: deviceStateLoaded } = useDeviceState(
    data.activeThreadRef?.environmentId ?? null,
  );
  const activeProjectRepository = sourceControlClients.repositorySelector(
    data.activeProject?.repositoryIdentity,
  );
  const {
    linked: linkedThreadPullRequest,
    linkedKey: linkedThreadPullRequestKey,
    hasDetail: hasLinkedPullRequestDetail,
  } = useThreadLinkedPullRequest({
    serverThreadRef: data.isServerThread ? data.activeThreadRef : null,
    environmentId: data.activeThreadRef?.environmentId ?? null,
    persisted: data.isServerThread
      ? (data.activeThreadShell?.linkedPullRequest ?? data.activeThread?.linkedPullRequest ?? null)
      : (data.activeThread?.linkedPullRequest ?? null),
    projectId: data.activeProject?.id ?? null,
    projectRepository: activeProjectRepository,
    threadBranch: data.activeThread?.branch ?? null,
    gitStatus: gitStatusQuery.data ?? null,
  });
  const proactivePullRequestsKey = pullRequestsSurfaceAvailable
    ? JSON.stringify(
        visiblePullRequests.map((link) => [link.host, link.repository, link.number]).sort(),
      )
    : linkedThreadPullRequestKey;
  const activeRunningTurnId = data.activeRuntime?.activeRunId ?? null;
  useProactivePanels({
    threadRef: data.isServerThread && !input.embedded ? data.activeThreadRef : null,
    enabled:
      data.settings.proactivePanelsEnabled &&
      !panelState.shouldUsePlanSidebarSheet &&
      !input.embedded,
    settingsHydrated: input.clientSettingsHydrated,
    threadDetailLoading: data.threadDetailLoading,
    runningTurnId: activeRunningTurnId,
    latestRun: data.activeLatestRun,
    latestRunSettled,
    completionDeferred: backgroundWorkDefersThreadCompletion({ pendingBackgroundTasks }),
    turnDiffSummaries,
    isGitRepo: gitStatusQuery.data?.isRepo,
    linkedPullRequest: linkedThreadPullRequest,
    hasLinkedPullRequestDetail,
    pullRequestsKey: proactivePullRequestsKey,
    pullRequestsCapabilityKnown,
    supportsPullRequests,
    pullRequestsSurfaceAvailable,
    visiblePullRequestCount,
    onDiffPanelOpen: input.onDiffPanelOpen,
  });
  const rightPanelSurfaceClose = useRightPanelSurfaceClose({
    threadRef: data.activeThreadRef,
    terminalLabelsById: activeTerminalLabelsById,
  });
  const timelineFollow = useTimelineFollow({
    legendListRef,
    composerTimelineInset: input.composerTimelineInset,
    routeThreadKey: input.routeThreadKey,
    activeThreadKey: data.activeThreadKey,
    isServerThread: data.isServerThread,
    serverProjection: data.serverProjection,
    threadStatus: data.threadStatus,
    activeActivityRun: data.activeActivityRun,
    activeRunningTurnId,
    timelineEntries,
    timelineAnchorMessageId: input.timelineAnchorMessageId,
    setTimelineAnchor: input.setTimelineAnchor,
  });

  const [pendingServerThreadEnvModeEntry, setPendingServerThreadEnvModeEntry] = useState<{
    readonly threadId: ThreadId;
    readonly mode: DraftThreadEnvMode;
  } | null>(null);
  const [pendingServerThreadBranchEntry, setPendingServerThreadBranchEntry] = useState<{
    readonly threadId: ThreadId;
    readonly branch: string | null;
  } | null>(null);
  const [
    pendingServerThreadStartFromOriginByThreadId,
    setPendingServerThreadStartFromOriginByThreadId,
  ] = useState<Record<string, boolean>>({});
  const activeWorktreePath = data.activeThread?.worktreePath ?? null;
  const derivedEnvMode: DraftThreadEnvMode = resolveEffectiveEnvMode({
    activeWorktreePath,
    hasServerThread: data.isServerThread,
    draftThreadEnvMode: data.isLocalDraftThread ? input.draftThread?.envMode : undefined,
    preparingWorktree: worktreeSetupState.isPreparingWorktree,
  });
  const canOverrideServerThreadEnvMode = Boolean(
    data.isServerThread &&
    data.activeThread &&
    data.activeMessageCount === 0 &&
    data.activeThread.worktreePath === null &&
    !envLocked,
  );
  if (
    !canOverrideServerThreadEnvMode &&
    (pendingServerThreadEnvModeEntry !== null || pendingServerThreadBranchEntry !== null)
  ) {
    setPendingServerThreadEnvModeEntry(null);
    setPendingServerThreadBranchEntry(null);
  }
  const pendingServerThreadEnvMode =
    pendingServerThreadEnvModeEntry !== null &&
    pendingServerThreadEnvModeEntry.threadId === data.activeThread?.id
      ? pendingServerThreadEnvModeEntry.mode
      : null;
  const pendingServerThreadBranchEntryForThread =
    pendingServerThreadBranchEntry?.threadId === data.activeThread?.id
      ? pendingServerThreadBranchEntry
      : null;
  const setPendingServerThreadBranch = (branch: string | null) => {
    if (data.activeThread) {
      setPendingServerThreadBranchEntry({ threadId: data.activeThread.id, branch });
    }
  };
  const envMode: DraftThreadEnvMode = canOverrideServerThreadEnvMode
    ? (pendingServerThreadEnvMode ?? input.draftThread?.envMode ?? derivedEnvMode)
    : derivedEnvMode;
  const activeThreadBranch =
    canOverrideServerThreadEnvMode && pendingServerThreadBranchEntryForThread !== null
      ? pendingServerThreadBranchEntryForThread.branch
      : (data.activeThread?.branch ?? null);
  const startFromOrigin = data.isLocalDraftThread
    ? (input.draftThread?.startFromOrigin ?? false)
    : canOverrideServerThreadEnvMode
      ? (pendingServerThreadStartFromOriginByThreadId[data.activeThread?.id ?? ""] ??
        data.activeProjectSettings.settings.newWorktreesStartFromOrigin)
      : false;
  const worktreeRepositoryChoices = useWorktreeRepositoryChoices(data.activeProject);
  const workspaceModesOffered = offersWorkspaceModes({
    isScratchProject: data.activeProjectIsScratch,
    isGitRepo,
    tracksGitRepositories: worktreeRepositoryChoices.tracksGitRepositories,
  });
  const rememberedWorktreeRepositories = useRememberedWorktreeRepositories(
    data.activeProject ?? null,
  );
  const sendEnvMode = resolveSendEnvMode({
    requestedEnvMode: envMode,
    isGitRepo,
    tracksGitRepositories: worktreeRepositoryChoices.tracksGitRepositories,
  });
  const worktreeRepositories = resolveWorktreeRepositorySelection({
    choices: worktreeRepositoryChoices.choices,
    chosen: data.isLocalDraftThread
      ? (input.draftThread?.worktreeRepositories ?? rememberedWorktreeRepositories)
      : undefined,
  }).strategyRepositories;
  const localCheckoutBranchMismatch = data.isServerThread
    ? resolveLocalCheckoutBranchMismatch({
        effectiveEnvMode: envMode,
        activeWorktreePath,
        activeThreadBranch,
        currentGitBranch: gitStatusQuery.data?.refName ?? null,
      })
    : null;

  const openPanelPullRequestUrl = useOpenPanelPullRequestUrl(data.activeThreadRef);
  const activeThreadReferenceCopyTarget =
    data.activeThreadRef === null || !data.isServerThread
      ? null
      : resolveThreadReferenceCopyTarget(
          {
            threadRef: data.activeThreadRef,
            title: data.activeThread?.title ?? "",
            openPanelPullRequestUrl,
            pullRequests: data.activeThread?.pullRequests,
            linkedPullRequestUrl: linkedThreadPullRequest?.url ?? null,
            hostedAppUrl: configuredHostedAppUrl(),
          },
          messages,
        );
  const pullRequestPanelTarget = data.activeThread
    ? threadPullRequestPanelTarget({
        projectId: data.activeThread.projectId,
        pullRequests: visiblePullRequests,
        linkedPullRequest: linkedThreadPullRequest,
        branchPullRequest:
          data.activeThreadShell?.branchPullRequest ?? data.activeThread.branchPullRequest,
      })
    : null;
  const rightPanelActions = useRightPanelActions({
    activeThreadRef: data.activeThreadRef,
    activeProject: data.activeProject,
    activeRightPanelSurface: panelState.activeRightPanelSurface,
    activePreviewState: panelState.activePreviewState,
    deviceState,
    deviceStateLoaded,
    pullRequestPanelTarget,
    threadPanelPresentation: panelState.threadPanelPresentation,
    isServerThread: data.isServerThread,
    embedded: input.embedded,
    diffAvailable,
    browserAvailable: panelState.browserAvailable,
    canOperatePreview: panelState.canOperatePreview,
    diffOpen: panelState.diffOpen,
    previewPanelOpen: panelState.previewPanelOpen,
    rightPanelOpen: panelState.rightPanelOpen,
    canMaximizeRightPanel: panelState.canMaximizeRightPanel,
    rightPanelMaximized: panelState.rightPanelMaximized,
    supportsPullRequests,
    pullRequestsSurfaceAvailable: linkedItemsSurfaceAvailable,
    gitCwd: data.gitCwd,
    activeProjectCwd,
    onDiffPanelOpen: input.onDiffPanelOpen,
    closeRightPanelSurface: rightPanelSurfaceClose.closeSurface,
  });
  const pullRequestSurfaceAvailable = supportsPullRequests && pullRequestPanelTarget !== null;
  const backgroundWorkRunIsLive =
    (isWorking && data.activeRuntime?.status !== "waiting") || phase === "connecting";

  return {
    activeTerminalLabelsById,
    projectCloneBannerItem,
    projectCloneSendBlockReason,
    configuredPreviewUrls,
    linkCheckoutPullRequest,
    handlePreparedPullRequestThreadStable,
    openPullRequestDialogStable,
    pullRequestsCapabilityKnown,
    supportsPullRequests,
    attachmentUploadsCapabilityKnown,
    supportsQuestionAttachments,
    supportsAttachmentUploads,
    maxFileAttachmentBytes,
    envLocked,
    canChangeEnvironment,
    systemComposerBannerItems,
    phase,
    pendingRequests,
    heldApprovalRequestIds,
    onHeldRequestIdsChange,
    usageLimitsKey,
    usageLimits,
    localDispatch,
    isCompacting,
    canSteer,
    isWorking,
    pendingBackgroundTasks,
    activeWorkStartedAt,
    providerStartingRun,
    sendQueuesBehindSetup,
    setupQueueSendThreadKey,
    setSetupQueueSendThreadKey,
    timelineEntriesInput,
    draftTimelineEntries,
    timelineEntries,
    promptHistoryEntries,
    timelineMessages,
    timelineEmpty,
    displayedTimelineKey,
    displayedThreadRef,
    worktreeSetupState,
    onCancelWorktreeSetupStable,
    setDockedDraftHeroThreadKey,
    isDraftHeroState,
    draftHeroTransition,
    turnDiffSummaries,
    availableRevertTurnCounts,
    threadStartCheckpointAvailable,
    workspaceMutationId,
    gitStatusCwd,
    workspaceRevision,
    gitStatusQuery,
    keybindings,
    scriptKeybindings,
    availableEditors,
    showOpenInPicker,
    manualCompactionProviderAvailable,
    activeProjectCwd,
    activeThreadWorktreePath,
    activeWorkspaceRoot,
    activeTerminalLaunchContext,
    liveIsGitRepo,
    knownIsGitRepo,
    isGitRepo,
    diffAvailable,
    showProviderSubagentBar,
    composerMounted,
    providerSubagentModelLabel,
    providerSubagentEffortLabel,
    showComposerContextStrip,
    splitTerminalShortcutLabel,
    splitTerminalVerticalShortcutLabel,
    newTerminalShortcutLabel,
    closeTerminalShortcutLabel,
    draftEnvironmentRouting,
    terminalActions,
    projectScriptEditing,
    visiblePullRequests,
    visiblePullRequestCount,
    pullRequestsSurfaceAvailable,
    linkedItemsSurfaceAvailable,
    deviceState,
    activeProjectRepository,
    linkedThreadPullRequest,
    activeRunningTurnId,
    rightPanelSurfaceClose,
    timelineFollow,
    setPendingServerThreadEnvModeEntry,
    setPendingServerThreadStartFromOriginByThreadId,
    setPendingServerThreadBranch,
    canOverrideServerThreadEnvMode,
    envMode,
    activeThreadBranch,
    startFromOrigin,
    worktreeRepositoryChoices,
    workspaceModesOffered,
    sendEnvMode,
    worktreeRepositories,
    localCheckoutBranchMismatch,
    activeThreadReferenceCopyTarget,
    rightPanelActions,
    pullRequestSurfaceAvailable,
    backgroundWorkRunIsLive,
  };
}
