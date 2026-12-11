import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { resolvePendingHandoff } from "@t3tools/client-runtime/handoff";
import { resolveProviderSkillsForCwd } from "@t3tools/client-runtime/providerSkills";
import { shouldOfferResumeCompaction } from "@t3tools/client-runtime/state/context-window";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { getUserQueuedThreadRuns } from "@t3tools/client-runtime/state/thread-workflows";
import type { CodexFeedbackSubmission } from "@t3tools/client-runtime/state/threads";
import {
  type AssistantCitation,
  type EnvironmentId,
  type ModelSelection,
  ProviderInstanceId,
  type ScopedThreadRef,
  type ThreadId,
  resolveIdleCompaction,
} from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react";
import { type Dispatch, type RefObject, type SetStateAction, useState } from "react";
import { composerRequiresModifier } from "../../../composer-logic";
import {
  composerDraftHasUserContent,
  composerTargetKey,
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type ComposerThreadTarget,
  type DraftId,
  type DraftThreadState,
  useComposerDraftStore,
} from "../../../composerDraftStore";
import { extractLatestModelFallbackNotice } from "../../../custom/ModelFallbackBanner";
import { isElectron } from "../../../env";
import { useOpenSurfaceInMainView } from "../../../hooks/useOpenSurfaceInMainView";
import { useStableCallback } from "../../../hooks/useStableCallback";
import { copyThreadReference } from "../../../lib/copyThreadReference";
import { isEditableFocused } from "../../../lib/editableFocus";
import { isPreviewFocused } from "../../../lib/previewFocus";
import { isInSideChatPane, type SideChatParentPanel } from "../../../lib/sideChatPane";
import type { TerminalContextDraft } from "../../../lib/terminalContext";
import { getTerminalFocusOwner } from "../../../lib/terminalFocus";
import { projectScriptIdFromCommand } from "../../../projectScripts";
import { useRightPanelStore } from "../../../rightPanelStore";
import type { ChatMessage } from "../../../types";
import type { BranchToolbarHandle } from "../../BranchToolbar";
import { hasCompactableConversation } from "../../ChatView.logic";
import type { ChatComposerHandle } from "../ChatComposer";
import { openExpandedImagePreview } from "../ExpandedImageDialog";
import type { ExpandedImagePreview } from "../ExpandedImagePreview";
import { armFreshSession, useFreshSessionArmed } from "../freshSessionArms";
import type { createOptimisticBlobPreviews } from "../optimisticUserMessages";
import {
  cancelHeldComposerSend,
  countPreparingComposerImages,
  useComposerSendHeld,
} from "../preparingComposerImages";
import type { QueuedRunsControlHandle } from "../QueuedRunsControl";
import { closeThreadFind, openThreadFind, useThreadFindOpen } from "../threadFindStore";
import { useUsageLimitRecoveryBannerItem } from "../UsageLimitRecoveryBanner";
import { useChatShortcuts } from "../useChatShortcuts";
import { useComposerResume } from "../useComposerResume";
import { useComposerSelection } from "../useComposerSelection";
import { useComposerSend } from "../useComposerSend";
import { usePasteToFocusComposer } from "../usePasteToFocusComposer";
import type { useQueuedRunEdit } from "../useQueuedRunEdit";
import { useSideChat } from "../useSideChat";
import { useThreadLifecycle } from "../useThreadLifecycle";
import { useTimelineRewind } from "../useTimelineRewind";
import {
  buildComposerBannerItems,
  deriveTaskTrailState,
  EMPTY_PROVIDER_SKILLS,
  EMPTY_TURN_ITEMS,
  resolveSideChatDisabledReason,
} from "./chatViewHelpers";
import type { useChatViewActions } from "./useChatViewActions";
import type { useChatViewThreadData } from "./useChatViewThreadData";
import type { useChatViewWorkspaceState } from "./useChatViewWorkspaceState";
import { useFailureRecoveryActions } from "./useFailureRecoveryActions";
import type { useThreadPanelAndSurfacesState } from "./useThreadPanelAndSurfacesState";
import type { selectThreadTerminalUiState } from "../../../terminalUiStateStore";

type ThreadData = ReturnType<typeof useChatViewThreadData>;
type PanelState = ReturnType<typeof useThreadPanelAndSurfacesState>;
type WorkspaceState = ReturnType<typeof useChatViewWorkspaceState>;
type ViewActions = ReturnType<typeof useChatViewActions>;
type QueuedRunEdit = ReturnType<typeof useQueuedRunEdit>;
type OptimisticBlobPreviews = ReturnType<typeof createOptimisticBlobPreviews>;
type TerminalUiState = ReturnType<typeof selectThreadTerminalUiState>;

export function useChatViewRunOrchestration(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly routeKind: "server" | "draft";
  readonly draftId: DraftId | null;
  readonly draftThread: DraftThreadState | null;
  readonly routeThreadRef: ScopedThreadRef;
  readonly routeThreadKey: string;
  readonly embedded: boolean;
  readonly splitPane: boolean;
  readonly backgroundThread: boolean;
  readonly parentPanel: SideChatParentPanel | undefined;
  readonly panelHostWorktreePath: string | null;
  readonly hasAssistantConversation: boolean;
  readonly canOperateThread: boolean;
  readonly canOperateTerminal: boolean;
  readonly canWriteSourceControl: boolean;
  readonly canInterruptRunningThread: boolean;
  readonly clientSettingsHydrated: boolean;
  readonly isRevertingCheckpoint: boolean;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly composerOverlayElement: HTMLDivElement | null;
  readonly terminalUiState: TerminalUiState;
  readonly multipleModelSelections: ReadonlyArray<ModelSelection> | null;
  readonly feedbackSubmissions: ReadonlyArray<CodexFeedbackSubmission>;
  readonly feedbackUploading: boolean;
  readonly setFeedbackSubmissionsByThreadKey: Dispatch<
    SetStateAction<Record<string, ReadonlyArray<CodexFeedbackSubmission>>>
  >;
  readonly optimisticUserMessages: ReadonlyArray<ChatMessage>;
  readonly setOptimisticUserMessages: (action: SetStateAction<ChatMessage[]>) => void;
  readonly optimisticBlobPreviews: OptimisticBlobPreviews;
  readonly setThreadError: (targetThreadId: ThreadId | null, error: string | null) => void;
  readonly setWorkLocallyResendDraftId: Dispatch<SetStateAction<DraftId | null>>;
  readonly resumeCompactionPermanentlyDismissed: boolean;
  readonly nativeResumeCompactionDismissed: boolean;
  readonly dismissedFallbackWindow: string | null;
  readonly setDismissedFallbackWindow: (window: string | null) => void;
  readonly focusComposerStable: () => void;
  readonly scheduleComposerFocusStable: () => void;
  readonly queuedRunEdit: QueuedRunEdit;
  readonly data: ThreadData;
  readonly panelState: PanelState;
  readonly workspace: WorkspaceState;
  readonly viewActions: ViewActions;
  readonly currentRouteThreadKeyRef: RefObject<string | null>;
  readonly promptRef: RefObject<string>;
  readonly composerRef: RefObject<ChatComposerHandle | null>;
  readonly composerImagesRef: RefObject<ComposerImageAttachment[]>;
  readonly composerFilesRef: RefObject<ComposerFileAttachment[]>;
  readonly composerTerminalContextsRef: RefObject<TerminalContextDraft[]>;
  readonly branchToolbarRef: RefObject<BranchToolbarHandle | null>;
  readonly queuedRunsControlRef: RefObject<QueuedRunsControlHandle | null>;
  readonly sendInFlightRef: RefObject<boolean>;
  readonly feedbackUploadsInFlightRef: RefObject<Set<string>>;
}) {
  const {
    data,
    panelState,
    workspace,
    viewActions,
    currentRouteThreadKeyRef,
    promptRef,
    composerRef,
    composerImagesRef,
    composerFilesRef,
    composerTerminalContextsRef,
    branchToolbarRef,
    queuedRunsControlRef,
    sendInFlightRef,
    feedbackUploadsInFlightRef,
  } = input;
  const gt = useGT();
  const locale = useLocale();
  const messages = useMessages();

  const lifecycle = useThreadLifecycle({
    environmentId: input.environmentId,
    routeThreadKey: input.routeThreadKey,
    currentRouteThreadKeyRef,
    canOperateThread: input.canOperateThread,
    clientSettingsHydrated: input.clientSettingsHydrated,
    activeThread: data.activeThread,
    activeThreadId: data.activeThreadId,
    activeThreadRef: data.activeThreadRef,
    threadDetailRef: data.routeThreadDetailRef,
    activeThreadKey: data.activeThreadKey,
    activeThreadShell: data.activeThreadShell,
    activeLatestRun: data.activeLatestRun,
    limitRecoveryHoldsSnooze: data.limitRecoveryHoldsSnooze,
    activeProjectCwd: workspace.activeProjectCwd,
    serverConfig: data.serverConfig,
    runtimeMode: data.runtimeMode,
    isWorking: workspace.isWorking,
    runIsLive: workspace.backgroundWorkRunIsLive,
    pendingBackgroundTasks: workspace.pendingBackgroundTasks,
    turnItems: data.serverProjection?.turnItems ?? EMPTY_TURN_ITEMS,
    activePendingApproval: workspace.pendingRequests.activePendingApproval,
    activePendingUserInput: workspace.pendingRequests.activePendingUserInput,
    localCheckoutBranchMismatch: workspace.localCheckoutBranchMismatch,
    gitStatusQuery: workspace.gitStatusQuery,
    nowMinute: data.nowMinute,
    composerRef,
    composerDraftTarget: input.composerDraftTarget,
    sendInFlightRef,
    setOptimisticUserMessages: input.setOptimisticUserMessages,
    setThreadError: input.setThreadError,
    clearUsageLimitsFor: workspace.usageLimits.clearFor,
    beginLocalDispatch: workspace.localDispatch.beginLocalDispatch,
    resetLocalDispatch: workspace.localDispatch.resetLocalDispatch,
    scrollToEnd: workspace.timelineFollow.scrollToEnd,
    persistThreadSettingsForNextTurn: viewActions.persistThreadSettingsForNextTurn,
  });

  const activeThreadHasCompactableConversation = hasCompactableConversation({
    visibleTurnItems: data.serverVisibleTurnItems,
    hasMoreHistory: data.serverThreadHistory.hasMoreHistory,
    latestUserMessageAt: data.serverThread?.latestUserMessageAt ?? null,
  });
  const pendingHandoffSelection =
    (data.composerModelSelectionApplies ? data.composerSelectedModelSelection : null) ??
    data.activeThread?.modelSelection;
  const pendingHandoffSelectionUsable = data.providerInstanceEntries.some(
    (entry) =>
      entry.instanceId === pendingHandoffSelection?.instanceId &&
      entry.enabled &&
      entry.isAvailable,
  );
  const pendingHandoff = resolvePendingHandoff(
    data.serverProjection,
    pendingHandoffSelectionUsable ? pendingHandoffSelection : null,
    data.providerStatuses,
  );
  const compactThreadUnavailable =
    !input.canOperateThread ||
    !data.activeThread ||
    !activeThreadHasCompactableConversation ||
    !data.activeProject ||
    !data.isServerThread ||
    !workspace.manualCompactionProviderAvailable ||
    workspace.isWorking ||
    input.isRevertingCheckpoint ||
    data.threadDetailLoading ||
    workspace.worktreeSetupState.isPreparingWorktree ||
    data.activeEnvironmentUnavailable ||
    input.feedbackUploading ||
    workspace.pendingRequests.pendingApprovals.length > 0 ||
    workspace.pendingRequests.pendingUserInputs.length > 0;
  const compactDisabled = compactThreadUnavailable;
  const freshSessionAvailable =
    data.activeMessageCount > 0 &&
    data.serverConfig?.environment.capabilities.freshContext === true;
  const freshSessionArmed = useFreshSessionArmed(input.routeThreadKey);
  const freshSessionPending = freshSessionAvailable && freshSessionArmed;
  const resumeCompactionTokens =
    data.activeContextWindow &&
    pendingHandoff === null &&
    !freshSessionPending &&
    resolveIdleCompaction(
      data.settings,
      data.activeProviderInstanceId ?? ProviderInstanceId.make("claudeAgent"),
    ) !== "off" &&
    !input.resumeCompactionPermanentlyDismissed &&
    !input.nativeResumeCompactionDismissed &&
    !compactDisabled &&
    !data.hasHeldQueuedRuns &&
    input.multipleModelSelections === null &&
    shouldOfferResumeCompaction({
      provider: data.selectedProvider,
      usedTokens: data.activeContextWindow.usedTokens,
      updatedAt: data.activeContextWindow.updatedAt,
      promptCacheTtlMs: data.activeThreadLiveTokenUsage?.promptCacheTtlMs,
      now: `${data.nowMinute}:00.000Z`,
    })
      ? data.activeContextWindow.usedTokens
      : null;
  const [fullHistoryThreadKeys, setFullHistoryThreadKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const keepFullHistory = fullHistoryThreadKeys.has(input.routeThreadKey);
  const setKeepFullHistory = (threadKey: string, keep: boolean) => {
    setFullHistoryThreadKeys((current) => {
      if (current.has(threadKey) === keep) return current;
      const next = new Set(current);
      if (keep) next.add(threadKey);
      else next.delete(threadKey);
      return next;
    });
  };
  const freshSessionCommandAvailable =
    freshSessionAvailable &&
    workspace.pendingRequests.activePendingApproval === null &&
    workspace.pendingRequests.pendingUserInputs.length === 0;
  const composerDraftTargetKey = composerTargetKey(input.composerDraftTarget);
  const composerSendHeld = useComposerSendHeld(composerDraftTargetKey);
  const cancelHeldSendStable = useStableCallback(() => {
    cancelHeldComposerSend(composerDraftTargetKey);
    input.focusComposerStable();
  });
  const toggleKeepFullHistoryStable = useStableCallback(() => {
    cancelHeldComposerSend(composerDraftTargetKey);
    setKeepFullHistory(input.routeThreadKey, !keepFullHistory);
  });
  const armFreshSessionStable = useStableCallback(() => armFreshSession(input.routeThreadKey));
  const handleRestoreThreadBranchStable = useStableCallback(
    viewActions.makeBranchRestoreHandler(lifecycle.handleSwitchCheckoutToThread),
  );

  const limitRecoveryBanner = useUsageLimitRecoveryBannerItem(
    data.limitRecoveryRun !== null && data.activeThreadShell !== null
      ? {
          runId: data.limitRecoveryRun.runId,
          errorCode: data.serverRuntime?.lastErrorCode ?? null,
          resetAt: data.serverRuntime?.usageLimitResetAt ?? null,
          stoppedAt: data.limitRecoveryRun.completedAt ?? data.activeThreadShell.updatedAt,
          settled: data.activeThreadShell.settledOverride === "settled",
          requestPending:
            workspace.pendingRequests.pendingApprovals.length > 0 ||
            workspace.pendingRequests.pendingUserInputs.length > 0,
          recovery: data.activeThreadShell.limitRecovery ?? null,
          snoozedUntil: data.activeThreadShell.snoozedUntil,
          timestampFormat: data.settings.timestampFormat,
          onChange: async (limitRecovery) => {
            const result = await viewActions.updateThreadMetadata({
              environmentId: input.environmentId,
              input: { threadId: data.activeThreadShell!.id, limitRecovery },
            });
            if (result._tag === "Failure") throw squashAtomCommandFailure(result);
          },
        }
      : null,
    messages,
  );
  const [dismissedRuntimeFallbackNoticeId, setDismissedRuntimeFallbackNoticeId] = useState<
    string | null
  >(null);
  const activeRuntimeModelSelection =
    (data.composerModelSelectionApplies ? data.composerSelectedModelSelection : null) ??
    data.activeThread?.modelSelection ??
    null;
  const runtimeModelFallbackNotice = data.isServerThread
    ? extractLatestModelFallbackNotice({
        runs: data.serverProjection?.runs,
        turnItems: data.serverProjection?.turnItems,
        currentModelSelection: activeRuntimeModelSelection,
      })
    : null;

  const composerSelection = useComposerSelection({
    environmentId: input.environmentId,
    composerDraftTarget: input.composerDraftTarget,
    draftThread: input.draftThread,
    activeThread: data.activeThread,
    activeRuntime: data.activeRuntime,
    activeProjectSettings: data.activeProjectSettings,
    settings: data.settings,
    providerStatuses: data.providerStatuses,
    lockedProvider: data.lockedProvider,
    supportsProviderSwitchingViaHandoff: data.supportsProviderSwitchingViaHandoff,
    multipleModelSelections: input.multipleModelSelections,
    runtimeMode: data.runtimeMode,
    isLocalDraftThread: data.isLocalDraftThread,
    canOverrideServerThreadEnvMode: workspace.canOverrideServerThreadEnvMode,
    setPendingServerThreadEnvModeEntry: workspace.setPendingServerThreadEnvModeEntry,
    setPendingServerThreadStartFromOriginByThreadId:
      workspace.setPendingServerThreadStartFromOriginByThreadId,
    scheduleComposerFocus: input.scheduleComposerFocusStable,
  });

  const composerBannerItems = buildComposerBannerItems({
    routeThreadKey: input.routeThreadKey,
    feedbackSubmissions: input.feedbackSubmissions,
    onDismissFeedback: (submissionId) => {
      input.setFeedbackSubmissionsByThreadKey((current) => ({
        ...current,
        [input.routeThreadKey]: (current[input.routeThreadKey] ?? []).filter(
          (entry) => entry.id !== submissionId,
        ),
      }));
    },
    runtimeModelFallbackNotice,
    activeRuntimeModelSelection,
    dismissedRuntimeFallbackNoticeId,
    locale,
    providerStatuses: data.providerStatuses,
    onProviderModelSelect: composerSelection.onProviderModelSelectStable,
    onDismissRuntimeFallback: setDismissedRuntimeFallbackNoticeId,
    isServerThread: data.isServerThread,
    multipleModelSelections: input.multipleModelSelections,
    composerModelSelectionExplicit: data.composerModelSelectionExplicit,
    composerSelectedModelSelection: data.composerSelectedModelSelection,
    draftDefaultModelSelection: data.draftDefaultModelSelection,
    draftProjectId: input.draftThread?.projectId ?? null,
    draftFallback: data.draftFallback,
    dismissedFallbackWindow: input.dismissedFallbackWindow,
    onDismissFallbackWindow: input.setDismissedFallbackWindow,
    settings: data.settings,
    timestampFormat: data.settings.timestampFormat,
    limitRecoveryBanner,
    serverProjection: data.serverProjection,
    usageLimitsBanner: workspace.usageLimits.banner,
    projectCloneBannerItem: workspace.projectCloneBannerItem,
    freshSessionPending,
    hasActivePendingApproval: workspace.pendingRequests.activePendingApproval !== null,
    composerSendHeld,
    composerDraftTarget: input.composerDraftTarget,
    onCancelHeldSend: cancelHeldSendStable,
    systemComposerBannerItems: workspace.systemComposerBannerItems,
    localCheckoutBranchMismatch: workspace.localCheckoutBranchMismatch,
    showBranchMismatchBanner: lifecycle.showBranchMismatchBanner,
    activeBranchMismatchKey: lifecycle.activeBranchMismatchKey,
    canWriteSourceControl: input.canWriteSourceControl,
    isRestoringThreadBranch: lifecycle.isRestoringThreadBranch,
    onRestoreThreadBranch: handleRestoreThreadBranchStable,
    onDismissBranchMismatch: () => lifecycle.setBranchMismatchDismissTick((tick) => tick + 1),
    messages,
  });

  const getShortcutContext = (eventTarget: EventTarget | null = document.activeElement) => ({
    terminalFocus: getTerminalFocusOwner() !== null,
    terminalOpen: Boolean(input.terminalUiState.terminalOpen),
    previewFocus: isPreviewFocused(),
    previewOpen: panelState.previewPanelOpen,
    rightPanelOpen: panelState.rightPanelOpen,
    editableFocus: isEditableFocused(eventTarget),
    modelPickerOpen: composerRef.current?.isModelPickerOpen() ?? false,
    composerFocus:
      (document.activeElement?.getAttribute("data-composer-editor") === "true" ||
        document.activeElement?.getAttribute("data-testid") === "composer-editor") &&
      isInSideChatPane(document.activeElement) === input.embedded,
    draftThreadRoute: input.routeKind === "draft",
    turnRunning: workspace.phase === "running" || workspace.phase === "connecting",
    composerEmpty:
      !input.queuedRunEdit.isEditing &&
      workspace.pendingRequests.pendingUserInputs.length === 0 &&
      promptRef.current.trim().length === 0 &&
      countPreparingComposerImages(composerDraftTargetKey) === 0 &&
      !composerDraftHasUserContent(
        useComposerDraftStore.getState().getComposerDraft(input.composerDraftTarget),
      ),
    composerRequiresModifier: composerRequiresModifier(
      data.settings.sendShortcut,
      promptRef.current,
    ),
    isWeb: !isElectron,
    isDesktop: isElectron,
  });
  const getShortcutContextStable = useStableCallback(getShortcutContext);
  const timelineSkills = data.activeProviderStatus
    ? resolveProviderSkillsForCwd(data.activeProviderStatus, data.gitCwd)
    : EMPTY_PROVIDER_SKILLS;
  const threadFindEnabled = data.isServerThread && data.serverConfig?.threadFind === true;
  const isThreadFindActive = useThreadFindOpen(data.activeThreadRef, threadFindEnabled);
  const openThreadFindStable = useStableCallback((threadRef: ScopedThreadRef) => {
    if (threadFindEnabled && scopedThreadKey(threadRef) === data.activeThreadKey) {
      openThreadFind(data.activeThreadKey);
    }
  });

  useChatShortcuts({
    enabled: data.activeThreadId !== null && !input.backgroundThread,
    embedded: input.embedded,
    splitPane: input.splitPane,
    composerElement: input.composerOverlayElement,
    keybindings: workspace.keybindings,
    scriptKeybindings: workspace.scriptKeybindings,
    getShortcutContext,
    threadFindActive: isThreadFindActive,
    composerRef,
    branchToolbarRef,
    closeThreadFind: () => {
      closeThreadFind();
      input.focusComposerStable();
    },
    commands: {
      ...workspace.terminalActions.shortcuts,
      ...workspace.rightPanelActions.shortcuts,
      ...lifecycle.shortcuts,
      "thread.copyReference": ({ event }) => {
        if (!event.repeat && workspace.activeThreadReferenceCopyTarget !== null) {
          void copyThreadReference(workspace.activeThreadReferenceCopyTarget);
        }
      },
      "chat.find": () => {
        if (
          !data.isServerThread ||
          data.serverConfig?.threadFind !== true ||
          data.activeThreadKey === null
        )
          return false;
        openThreadFind(data.activeThreadKey);
      },
      "composer.cycleHost": ({ event }) => {
        if (!workspace.canChangeEnvironment) return false;
        if (event.repeat) return;
        const currentId =
          workspace.draftEnvironmentRouting.readPendingEnvironmentChange()?.environmentId ??
          input.environmentId;
        const index = data.logicalProjectEnvironments.findIndex(
          (env) => env.environmentId === currentId,
        );
        const next =
          data.logicalProjectEnvironments[(index + 1) % data.logicalProjectEnvironments.length];
        if (next) workspace.draftEnvironmentRouting.onEnvironmentChangeStable(next.environmentId);
      },
      "thread.steerQueuedMessage": ({ event }) =>
        input.routeKind !== "draft" &&
        queuedRunsControlRef.current?.steerNext(event.repeat) === true,
      "thread.editQueuedMessage": ({ event }) =>
        input.routeKind !== "draft" &&
        composerRef.current?.isCaretAtStart() === true &&
        queuedRunsControlRef.current?.editLatest(event.repeat) === true,
      "thread.stop": ({ event }) => {
        if (!input.canInterruptRunningThread) return false;
        if (!event.repeat) void viewActions.onInterruptStable();
      },
    },
    fallback: (command) => {
      const scriptId = projectScriptIdFromCommand(command);
      if (!scriptId || !data.activeProject || !input.canOperateTerminal) return undefined;
      const script = data.activeProjectScripts.find((entry) => entry.id === scriptId);
      return script
        ? () => void workspace.terminalActions.runProjectScriptStable(script)
        : undefined;
    },
  });

  usePasteToFocusComposer(
    input.embedded || input.backgroundThread ? null : data.activeThreadId,
    composerRef,
  );
  const isSubagentThread =
    data.activeThread?.lineage.relationshipToParent === "subagent" || data.delegatedFrom !== null;
  const sideChatsOffered =
    !input.embedded &&
    input.canOperateThread &&
    data.activeThread?.lineage.sideChat !== true &&
    !isSubagentThread &&
    data.serverConfig?.environment.capabilities.sideChats === true;
  const sideChat = useSideChat({
    threadRef: sideChatsOffered && data.isServerThread ? data.activeThreadRef : null,
    readSettings: () => ({
      runtimeMode: data.runtimeMode,
      modelSelection: composerRef.current?.getSendContext().selectedModelSelection,
    }),
    onError: (message) => {
      if (data.activeThread) input.setThreadError(data.activeThread.id, message);
    },
  });
  const runsOutsideHostCheckout =
    input.parentPanel !== undefined &&
    (data.activeThread?.worktreePath ?? null) !== input.panelHostWorktreePath;
  const runSideChatShellCommandStable = useStableCallback((command: string) => {
    if (data.activeThreadRef) {
      useRightPanelStore.getState().setMaximized(data.activeThreadRef, false);
    }
    workspace.terminalActions.runShellCommandStable(command);
  });
  const sideChatDisabledReason = resolveSideChatDisabledReason({
    activeThread: data.activeThread,
    isSubagentThread,
    serverConfig: data.serverConfig,
    sideChatsOffered,
    isServerThread: data.isServerThread,
    sideChatAvailable: sideChat.available,
    runs: data.serverProjection?.runs ?? [],
    gt,
  });
  const openSideChatStable = useStableCallback(() => void sideChat.open());
  const askSelectionInSideChatStable = useStableCallback(
    (citation: AssistantCitation) => void sideChat.openWithCitation(citation),
  );
  const openSurfaceInMainView = useOpenSurfaceInMainView(data.activeThreadRef);
  const sendSideChatStable = useStableCallback(sideChat.open);
  const timelineRewind = useTimelineRewind({
    environmentId: input.environmentId,
    routeThreadRef: input.routeThreadRef,
    routeThreadKey: input.routeThreadKey,
    currentRouteThreadKeyRef,
    serverProjection: data.serverProjection,
    activeThread: data.activeThread,
    timelineMessages: workspace.timelineMessages,
    phase: workspace.phase,
    isSendBusy: workspace.localDispatch.isSendBusy,
    isRevertingCheckpoint: input.isRevertingCheckpoint,
    supportsConversationRollback: data.supportsConversationRollback,
    activeEnvironmentUnavailable: data.activeEnvironmentUnavailable,
    activeEnvironmentUnavailableLabel: data.activeEnvironmentUnavailableLabel,
    promptRef,
    composerRef,
    composerDraftTarget: input.composerDraftTarget,
    setThreadError: input.setThreadError,
  });
  const onComposerCompactContextStable = useStableCallback(() => {
    if (compactDisabled) return;
    void lifecycle.sendStandaloneCommand("/compact", gt("Failed to compact context."));
  });

  const { onResume, isResuming } = useComposerResume({
    environmentId: input.environmentId,
    routeThreadKey: input.routeThreadKey,
    currentRouteThreadKeyRef,
    activeThread: data.activeThread,
    resumableRunId: data.resumableRunId,
    hasHeldQueuedRuns: data.hasHeldQueuedRuns,
    canResume: data.canResume,
    isSendBusy: workspace.localDispatch.isSendBusy,
    isRevertingCheckpoint: input.isRevertingCheckpoint,
    threadDetailLoading: data.threadDetailLoading,
    activeEnvironmentUnavailable: data.activeEnvironmentUnavailable,
    runtimeMode: data.runtimeMode,
    localCheckoutBranchMismatch: workspace.localCheckoutBranchMismatch,
    composerRef,
    persistThreadSettingsForNextTurn: viewActions.persistThreadSettingsForNextTurn,
    clearUsageLimitsFor: workspace.usageLimits.clearFor,
    scrollToEnd: workspace.timelineFollow.scrollToEnd,
    setThreadError: input.setThreadError,
  });
  const { onSend, sendFeedback, captureDetachedSend } = useComposerSend({
    environmentId: input.environmentId,
    routeThreadKey: input.routeThreadKey,
    currentRouteThreadKeyRef,
    draftId: input.draftId,
    draftThread: input.draftThread,
    activeThread: data.activeThread,
    activeThreadKey: data.activeThreadKey,
    activeThreadBranch: workspace.activeThreadBranch,
    activeProject: data.activeProject,
    activeProjectIsScratch: data.activeProjectIsScratch,
    activeProjectDefaultModelSelection: data.activeProjectDefaultModelSelection,
    activeMessageCount: data.activeMessageCount,
    isServerThread: data.isServerThread,
    isLocalDraftThread: data.isLocalDraftThread,
    isGitRepo: workspace.isGitRepo,
    phase: workspace.phase,
    runtimeMode: data.runtimeMode,
    sendEnvMode: workspace.sendEnvMode,
    worktreeRepositories: workspace.worktreeRepositories,
    startFromOrigin: workspace.startFromOrigin,
    localCheckoutBranchMismatch: workspace.localCheckoutBranchMismatch,
    logicalProjectEnvironments: data.logicalProjectEnvironments,
    providerInstanceEntries: data.providerInstanceEntries,
    composerRef,
    composerDraftTarget: input.composerDraftTarget,
    promptRef,
    composerImagesRef,
    composerFilesRef,
    composerTerminalContextsRef,
    feedbackUploadsInFlightRef,
    queuedRunEdit: input.queuedRunEdit,
    isRevertingCheckpoint: input.isRevertingCheckpoint,
    threadDetailLoading: data.threadDetailLoading,
    activeEnvironmentUnavailable: data.activeEnvironmentUnavailable,
    isSendBusy: workspace.localDispatch.isSendBusy,
    sendQueuesBehindSetup: workspace.sendQueuesBehindSetup,
    isDraftHeroState: workspace.isDraftHeroState,
    panelAnimationsActive: panelState.panelAnimationsActive,
    panelAnimationDurationMs: panelState.panelAnimationDurationMs,
    keepFullHistory,
    freshSessionAvailable: freshSessionCommandAvailable,
    resumeCompactionTokens,
    usageLimitsKey: workspace.usageLimitsKey,
    usageLimitsOffered: workspace.usageLimits.offered,
    openUsageLimits: workspace.usageLimits.open,
    clearUsageLimitsFor: workspace.usageLimits.clearFor,
    needsLoadBalancing: workspace.draftEnvironmentRouting.needsLoadBalancing,
    loadBalancing: workspace.draftEnvironmentRouting.loadBalancing,
    refreshBeforeSend: workspace.draftEnvironmentRouting.refreshBeforeSend,
    readPendingEnvironmentChange: workspace.draftEnvironmentRouting.readPendingEnvironmentChange,
    pendingApprovals: workspace.pendingRequests.pendingApprovals,
    respondingRequestIds: workspace.pendingRequests.respondingRequestIds,
    activePendingUserInput: workspace.pendingRequests.activePendingUserInput,
    onAdvanceActivePendingUserInput: workspace.pendingRequests.onAdvanceActivePendingUserInput,
    onRespondToApproval: workspace.pendingRequests.onRespondToApproval,
    beginLocalDispatch: workspace.localDispatch.beginLocalDispatch,
    resetLocalDispatch: workspace.localDispatch.resetLocalDispatch,
    beginWorktreeSetup: workspace.worktreeSetupState.begin,
    captureDraftHeroComposerRect: workspace.draftHeroTransition.captureComposerRect,
    setDockedDraftHeroThreadKey: workspace.setDockedDraftHeroThreadKey,
    setSetupQueueSendThreadKey: workspace.setSetupQueueSendThreadKey,
    setOptimisticUserMessages: input.setOptimisticUserMessages,
    optimisticBlobPreviews: {
      track: (message) => input.optimisticBlobPreviews.track(input.threadId, message),
      release: (message) => input.optimisticBlobPreviews.release(input.threadId, message),
    },
    setFeedbackSubmissionsByThreadKey: input.setFeedbackSubmissionsByThreadKey,
    setThreadError: input.setThreadError,
    setKeepFullHistory,
    anchorNewTurn: workspace.timelineFollow.anchorNewTurn,
    acknowledgeActiveThreadWoke: lifecycle.acknowledgeActiveThreadWoke,
    onSideChat: sideChat.available ? sendSideChatStable : undefined,
    sideChatDisabledReason,
    handleNewThreadInActiveProject: viewActions.handleNewThreadInActiveProject,
    persistThreadSettingsForNextTurn: viewActions.persistThreadSettingsForNextTurn,
    linkCheckoutPullRequest: workspace.linkCheckoutPullRequest,
  });

  const onWorktreeSetupWorkLocallyStable = useStableCallback(() => {
    if (
      !workspace.worktreeSetupState.worktreeSetup ||
      workspace.worktreeSetupState.worktreeSetup.phase !== "running" ||
      !input.draftId
    ) {
      return;
    }
    const targetDraftId = input.draftId;
    void workspace.worktreeSetupState.cancel().then((cancelled) => {
      if (cancelled) input.setWorkLocallyResendDraftId(targetDraftId);
    });
  });
  const onComposerSendStable = useStableCallback(onSend);
  const sendPreviewAnnotationStable = useStableCallback(
    viewActions.makeSendPreviewAnnotation(onSend),
  );
  const onComposerResumeStable = useStableCallback(onResume);
  const onExpandTimelineImageStable = useStableCallback((preview: ExpandedImagePreview) => {
    openExpandedImagePreview(input.routeThreadKey, preview);
  });

  const failureRecovery = useFailureRecoveryActions({
    environmentId: input.environmentId,
    canOperateThread: input.canOperateThread,
    canOperateTerminal: input.canOperateTerminal,
    isServerThread: data.isServerThread,
    activeThreadId: data.activeThreadId,
    activeThread: data.activeThread,
    serverThread: data.serverThread,
    hasActiveProject: data.activeProject !== null,
    terminalOpen: Boolean(input.terminalUiState.terminalOpen),
    activeRuntimeModelSelection,
    providerStatuses: data.providerStatuses,
    settings: data.settings,
    timelineThreadError: data.timelineThreadError,
    threadErrorIsServerRuntimeError: data.threadErrorIsServerRuntimeError,
    serverRuntime: data.serverRuntime,
    timelineMessages: workspace.timelineMessages,
    serverProjection: data.serverProjection,
    supportsConversationRollback: data.supportsConversationRollback,
    availableRevertTurnCounts: workspace.availableRevertTurnCounts,
    runtimeMode: data.runtimeMode,
    activeProviderStatus: data.activeProviderStatus,
    composerDraftTarget: input.composerDraftTarget,
    isSendBusy: workspace.localDispatch.isSendBusy,
    isResuming,
    isRevertingCheckpoint: input.isRevertingCheckpoint,
    canResume: data.canResume,
    resumableRunId: data.resumableRunId,
    onProviderModelSelectStable: composerSelection.onProviderModelSelectStable,
    setThreadError: input.setThreadError,
    persistThreadSettingsForNextTurn: viewActions.persistThreadSettingsForNextTurn,
    startThreadTurn: viewActions.startThreadTurn,
    onResume,
    onRevertTimelineTurnStable: timelineRewind.onRevertTimelineTurnStable,
    handleRuntimeModeChangeStable: composerSelection.handleRuntimeModeChangeStable,
    toggleTerminalVisibilityStable: workspace.terminalActions.toggleTerminalVisibilityStable,
  });

  const shownThreadSyncPhase = data.activeEnvironmentUnavailable
    ? null
    : data.delayedThreadSyncPhase;
  const queuedRunCount = data.serverProjection
    ? getUserQueuedThreadRuns(data.serverProjection).length
    : 0;
  const hasQueuedTurns =
    queuedRunCount > 0 ||
    input.optimisticUserMessages.some(
      (message) =>
        message.inputIntent === "queued_turn" &&
        !data.serverProjection?.messages.some((committed) => committed.id === message.id),
    );
  const scrollToEndSummary =
    [
      lifecycle.childInputNow?.waitingLabel ?? null,
      queuedRunCount === 0
        ? null
        : gt("{count, plural, one {{count} queued} other {{count} queued}}", {
            count: queuedRunCount,
          }),
    ]
      .filter((part) => part !== null)
      .join(" · ") || null;
  const { taskTrailProgress, taskTrailDetailsValue } = deriveTaskTrailState({
    isServerThread: data.isServerThread,
    serverProjection: data.serverProjection,
    serverThreadShell: data.serverThreadShell,
    activeEnvironmentUnavailable: data.activeEnvironmentUnavailable,
    hasActivePendingApproval: workspace.pendingRequests.activePendingApproval !== null,
    hasAssistantConversation: input.hasAssistantConversation,
  });
  const planKey = `${input.routeThreadKey}:${data.serverLatestRun?.runId ?? ""}`;
  const [dismissedPlanKey, setDismissedPlanKey] = useState<string | null>(null);
  const dismissPlan = useStableCallback(() => setDismissedPlanKey(planKey));
  const planSettled = taskTrailProgress?.state === "complete" && dismissedPlanKey === planKey;

  return {
    lifecycle,
    pendingHandoff,
    compactThreadUnavailable,
    compactDisabled,
    freshSessionCommandAvailable,
    resumeCompactionTokens,
    keepFullHistory,
    toggleKeepFullHistoryStable,
    armFreshSessionStable,
    composerSelection,
    composerBannerItems,
    getShortcutContextStable,
    timelineSkills,
    threadFindEnabled,
    isThreadFindActive,
    openThreadFindStable,
    sideChatsOffered,
    sideChat,
    runsOutsideHostCheckout,
    runSideChatShellCommandStable,
    sideChatDisabledReason,
    openSideChatStable,
    askSelectionInSideChatStable,
    openSurfaceInMainView,
    timelineRewind,
    onComposerCompactContextStable,
    isResuming,
    sendFeedback,
    captureDetachedSend,
    onWorktreeSetupWorkLocallyStable,
    onComposerSendStable,
    sendPreviewAnnotationStable,
    onComposerResumeStable,
    onExpandTimelineImageStable,
    failureRecovery,
    shownThreadSyncPhase,
    hasQueuedTurns,
    scrollToEndSummary,
    taskTrailProgress,
    taskTrailDetailsValue,
    planKey,
    dismissPlan,
    planSettled,
  };
}
