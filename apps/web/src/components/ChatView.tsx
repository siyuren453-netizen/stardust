import { useAtomValue } from "@effect/atom-react";
import type { LegendListRef } from "@legendapp/list/react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { hasDismissedResumeCompaction } from "@t3tools/client-runtime/state/context-window";
import { deriveLogicalProjectKeyFromSettings } from "@t3tools/client-runtime/state/project-grouping";
import {
  shouldShowLoadEarlierControl,
  type CodexFeedbackSubmission,
} from "@t3tools/client-runtime/state/threads";
import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
  type EnvironmentId,
  type MessageId,
  type ModelSelection,
  type ScopedThreadRef,
  type ServerProvider,
  type ThreadId,
} from "@t3tools/contracts";
import { projectScriptCwd } from "@t3tools/shared/projectScripts";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import {
  type CSSProperties,
  type ReactNode,
  type SetStateAction,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  DraftId,
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  useComposerDraftStore,
} from "../composerDraftStore";
import { useComposerHandleContext } from "../composerHandleContext";
import {
  insertTextIntoDraftTarget,
  markActiveComposerTarget,
  registerActiveComposerTarget,
} from "../custom/activeComposerRegistry";
import { useSplitPaneToolbarTarget } from "../custom/splitPaneControlsPortal";
import { FileMetadataThreadProvider } from "../hooks/FileMetadataThreadProvider";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useIsMobile, useMediaQuery } from "../hooks/useMediaQuery";
import { useClientSettingsHydrated } from "../hooks/useSettings";
import { useStableCallback } from "../hooks/useStableCallback";
import { useTheme } from "../hooks/useTheme";
import { shortcutLabelForCommand } from "../keybindings";
import { subscribeSnapShotComposerFocus } from "../lib/desktopSnapShot";
import { observeResize } from "../lib/observeResize";
import { isInSideChatPane, type SideChatParentPanel } from "../lib/sideChatPane";
import type { TerminalContextDraft } from "../lib/terminalContext";
import { cn } from "../lib/utils";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "../rightPanelLayout";
import { useRightPanelStore } from "../rightPanelStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { deriveCanInterruptRunningThread } from "../session-logic";
import {
  isSameSidebarThreadRef,
  useSidebarPendingFileDropStore,
} from "../sidebarPendingFileDropStore";
import {
  resolveThreadDetailRef,
  useChatViewQuietProjection,
  useQuietThreadShell,
  useThreadLastVisitedAt,
  useThreadUpdatedAt,
} from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import { useEnvironmentShellHasSnapshot } from "../state/shell";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { onToggleThreadPanelRequest } from "../threadPanelBus";
import type { ChatMessage } from "../types";
import type { BranchToolbarHandle } from "./BranchToolbar";
import {
  type LocalThreadErrorEntry,
  makeThreadErrorSetter,
  presentThreadShellFromProjection,
  rememberCheckoutIsRepo,
  shouldRefocusComposerOnWindowFocus,
} from "./ChatView.logic";
import { NoActiveThreadState } from "./NoActiveThreadState";
import {
  BackgroundThreadContext,
  HiddenThreadContext,
  KeepAliveHiddenContext,
  SplitChatPaneContext,
  SplitManagedHeaderContext,
} from "./chat/backgroundThread";
import type { ChatComposerHandle } from "./chat/ChatComposer";
import { draftFanoutSelectionsAtom, draftSendState } from "./chat/chatViewSend";
import type { MessagesTimelineHistoryControls } from "./chat/MessagesTimeline";
import {
  applyOptimisticUserMessagesAction,
  createOptimisticBlobPreviews,
  emptyOptimisticUserMessages,
  reconcileOptimisticUserMessages,
} from "./chat/optimisticUserMessages";
import type { PanelLayoutControlsProps } from "./chat/PanelLayoutControls";
import {
  getProviderStatusDismissalKey,
  shouldShowProviderStatusBanner,
  useProviderStatusBannerDismissed,
} from "./chat/ProviderStatusBanner";
import type { QueuedRunsControlHandle } from "./chat/QueuedRunsControl";
import { TaskTrailHost } from "./chat/TaskTrailHost";
import { taskTrailDetails } from "./chat/taskTrailModel";
import { THREAD_FIND_BAR_RESERVED_HEIGHT } from "./chat/ThreadFindBar";
import { ThreadFind, ThreadFindCanvas } from "./chat/ThreadFindProvider";
import { WorkspaceFileDropOverlay } from "./chat/TimelineOverlays";
import type { TerminalLaunchContext } from "./chat/useChatTerminalActions";
import { useComposerFocus } from "./chat/useComposerFocus";
import { useFocusComposerOnThreadOpen } from "./chat/useFocusComposerOnThreadOpen";
import { useQueuedRunEdit } from "./chat/useQueuedRunEdit";
import { consumeSideChatComposerFocus } from "./chat/useSideChat";
import { makeWorkspaceFileDropHandlers } from "./chat/workspaceFileDrop";
import {
  DismissedFallbackWindowSchema,
  EMPTY_FEEDBACK_SUBMISSIONS,
  EMPTY_RUNS,
  ignoreComposerFocus,
  isAnchorRunSettled,
  NARROW_PANE_RIGHT_PANEL_MIN_WIDTH,
  preventMiddleClickPasteOutsideEditable,
} from "./chat/view/chatViewHelpers";
import { ChatViewComposerDock } from "./chat/view/ChatViewComposerDock";
import {
  ChatViewCanvasOverlays,
  ChatViewRightPanelHost,
  ChatViewRootDialogs,
  ChatViewTerminalDrawerHost,
} from "./chat/view/ChatViewDrawersAndOverlays";
import {
  ChatViewColumnHeader,
  ChatViewRootTitlebarControls,
} from "./chat/view/ChatViewHeaderControls";
import { ChatViewTimelineSection } from "./chat/view/ChatViewTimelineSection";
import { useChatViewActions } from "./chat/view/useChatViewActions";
import { useChatViewRunOrchestration } from "./chat/view/useChatViewRunOrchestration";
import { useChatViewThreadData } from "./chat/view/useChatViewThreadData";
import { useChatViewWorkspaceState } from "./chat/view/useChatViewWorkspaceState";
import { useThreadPanelAndSurfacesState } from "./chat/view/useThreadPanelAndSurfacesState";

type ChatViewProps =
  | {
      environmentId: EnvironmentId;
      threadId: ThreadId;
      onDiffPanelOpen?: () => void;
      reserveTitleBarControlInset?: boolean;
      assistantConversation?:
        | {
            header: ReactNode;
            name: string;
            greeting: ReactNode;
            commands?: ReactNode;
            responseAvatar?: ReactNode;
            responseFooter?: ReactNode;
          }
        | undefined;
      forceExpandedMobileComposer?: boolean;
      embedded?: SideChatParentPanel | "split";
      routeKind: "server";
      draftId?: never;
    }
  | {
      environmentId: EnvironmentId;
      threadId: ThreadId;
      onDiffPanelOpen?: () => void;
      reserveTitleBarControlInset?: boolean;
      assistantConversation?: never;
      forceExpandedMobileComposer?: boolean;
      embedded?: "split";
      routeKind: "draft";
      draftId: DraftId;
    };

export default function ChatView(props: ChatViewProps) {
  const gt = useGT();
  const messages = useMessages();
  const {
    environmentId,
    threadId,
    routeKind,
    onDiffPanelOpen,
    assistantConversation,
    forceExpandedMobileComposer = false,
    embedded: embedding,
  } = props;
  const embedded = embedding !== undefined;
  const splitPane = embedding === "split";
  const parentPanel = splitPane ? undefined : embedding;
  const panelHostShell = useQuietThreadShell(parentPanel?.hostRef ?? null);
  const canOperateThread = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canOperateTerminal = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const canWriteSourceControl = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const draftId = routeKind === "draft" ? props.draftId : null;
  const handleNewThread = useNewThreadHandler();
  const routeThreadRef = scopeThreadRef(environmentId, threadId);
  const routeThreadKey = scopedThreadKey(routeThreadRef);
  const currentRouteThreadKeyRef = useRef<string | null>(routeThreadKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed route thread key to a ref that async handlers check before applying results
  useLayoutEffect(() => {
    currentRouteThreadKeyRef.current = routeThreadKey;
    return () => {
      currentRouteThreadKeyRef.current = null;
    };
  }, [routeThreadKey]);

  const loadEarlierThreadHistory = useAtomCommand(threadEnvironment.loadEarlierHistory, {
    label: "load earlier thread history",
    reportFailure: false,
  });
  const baseComposerDraftTarget: ScopedThreadRef | DraftId =
    routeKind === "server" ? routeThreadRef : props.draftId;
  const draftThread = useComposerDraftStore((store) =>
    routeKind === "server"
      ? store.getDraftSessionByRef(routeThreadRef)
      : draftId
        ? store.getDraftSession(draftId)
        : null,
  );
  const serverThreadShell = useQuietThreadShell(routeThreadRef);
  const routeThreadDetailRef = resolveThreadDetailRef(routeThreadRef, {
    shellExists: serverThreadShell !== null,
    waitForShell: draftThread !== null,
  });
  const serverThreadProjection = useChatViewQuietProjection(routeThreadDetailRef);
  const serverProjection = serverThreadProjection?.projection ?? null;
  const fallbackDetailRef = serverThreadShell === null ? routeThreadDetailRef : null;
  const fallbackUpdatedAt = useThreadUpdatedAt(fallbackDetailRef);
  const fallbackLastVisitedAt = useThreadLastVisitedAt(fallbackDetailRef);
  const serverThread =
    serverThreadShell !== null || serverProjection === null || fallbackUpdatedAt === null
      ? serverThreadShell
      : presentThreadShellFromProjection(environmentId, threadId, serverProjection, {
          updatedAt: fallbackUpdatedAt,
          lastVisitedAt: fallbackLastVisitedAt,
        });
  const promptRef = useRef("");
  const localComposerRef = useRef<ChatComposerHandle | null>(null);
  const composerRef = useComposerHandleContext() ?? localComposerRef;
  const queuedRunEdit = useQueuedRunEdit({
    environmentId,
    routeThreadRef,
    threadDraftTarget: baseComposerDraftTarget,
    activeThreadId: serverThread !== null || draftThread !== null ? threadId : null,
    serverProjection,
    promptRef,
    composerRef,
  });
  const composerDraftTarget = queuedRunEdit.draftTarget;
  const isHiddenThread = use(HiddenThreadContext);
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const splitPaneId = use(SplitChatPaneContext);
  const backgroundThread = use(BackgroundThreadContext);
  const splitManagedHeader = use(SplitManagedHeaderContext);
  const activeComposerId = splitPaneId
    ? `split:${splitPaneId}`
    : assistantConversation
      ? `assistant:${routeThreadKey}`
      : parentPanel !== undefined
        ? `side:${routeThreadKey}`
        : `primary:${routeThreadKey}`;
  const activeComposerKind = assistantConversation ? "assistant" : "thread";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this visible chat composer in the unified focused composer registry so quick prompts, screenshots, and references land in the right pane
  useEffect(() => {
    return registerActiveComposerTarget({
      id: activeComposerId,
      kind: activeComposerKind,
      draftTarget: composerDraftTarget,
      composerRef,
      hidden: isHiddenThread,
      insertText: (snippet) => insertTextIntoDraftTarget(composerDraftTarget, snippet, composerRef),
      focus: () => composerRef.current?.focusAtEnd(),
    });
  }, [activeComposerId, activeComposerKind, composerDraftTarget, composerRef, isHiddenThread]);

  const [localDraftErrorsByDraftId, setLocalDraftErrorsByDraftId] = useState<
    Record<string, LocalThreadErrorEntry>
  >({});
  const [localServerErrorsByThreadKey, setLocalServerErrorsByThreadKey] = useState<
    Record<string, LocalThreadErrorEntry>
  >({});
  const localDraftError = serverThread
    ? null
    : ((draftId ? localDraftErrorsByDraftId[draftId]?.message : null) ?? null);
  const localServerError = localServerErrorsByThreadKey[routeThreadKey]?.message ?? null;
  const promotedDraftError =
    serverThread && draftId ? localDraftErrorsByDraftId[draftId] : undefined;
  if (promotedDraftError !== undefined && draftId) {
    const remainingDraftErrors = { ...localDraftErrorsByDraftId };
    delete remainingDraftErrors[draftId];
    setLocalDraftErrorsByDraftId(remainingDraftErrors);
    const currentEntry = localServerErrorsByThreadKey[routeThreadKey];
    if (
      currentEntry === undefined ||
      (currentEntry.at <= promotedDraftError.at &&
        currentEntry.message !== promotedDraftError.message)
    ) {
      setLocalServerErrorsByThreadKey({
        ...localServerErrorsByThreadKey,
        [routeThreadKey]: promotedDraftError,
      });
    }
  }

  const data = useChatViewThreadData({
    environmentId,
    threadId,
    draftId,
    routeThreadRef,
    routeThreadKey,
    routeThreadDetailRef,
    serverThreadShell,
    serverProjection,
    serverThread,
    embedded,
    parentPanel,
    canOperateThread,
    canWriteSourceControl,
    draftThread,
    composerDraftTarget,
    localServerError,
    localDraftError,
  });

  const clientSettingsHydrated = useClientSettingsHydrated();
  const { resolvedTheme } = useTheme();
  const setComposerDraftPrompt = useComposerDraftStore((store) => store.setPrompt);
  const setDraftThreadContext = useComposerDraftStore((store) => store.setDraftThreadContext);
  const composerImagesRef = useRef<ComposerImageAttachment[]>([]);
  const composerFilesRef = useRef<ComposerFileAttachment[]>([]);
  const composerTerminalContextsRef = useRef<TerminalContextDraft[]>([]);
  const branchToolbarRef = useRef<BranchToolbarHandle>(null);
  const legendListRef = useRef<LegendListRef | null>(null);
  const threadPanelPopoverAnchorRef = useRef<HTMLDivElement | null>(null);
  const queuedRunsControlRef = useRef<QueuedRunsControlHandle>(null);

  const [isWorkspaceFileDragActive, setIsWorkspaceFileDragActive] = useState(false);
  const [optimisticBlobPreviews] = useState(createOptimisticBlobPreviews);
  const [heldOptimisticUserMessages, setHeldOptimisticUserMessages] = useState(() =>
    emptyOptimisticUserMessages(threadId),
  );
  const optimisticState = reconcileOptimisticUserMessages(
    heldOptimisticUserMessages,
    threadId,
    data.serverAcknowledgedUserMessageIds,
  );
  if (optimisticState !== heldOptimisticUserMessages) {
    optimisticBlobPreviews.handOff(optimisticState);
    setHeldOptimisticUserMessages(optimisticState);
  }
  const optimisticUserMessages = optimisticState.messages;
  const setOptimisticUserMessages = (action: SetStateAction<ChatMessage[]>) =>
    setHeldOptimisticUserMessages((state) =>
      applyOptimisticUserMessagesAction(state, threadId, action),
    );
  const [workLocallyResendDraftId, setWorkLocallyResendDraftId] = useState<DraftId | null>(null);
  const [feedbackSubmissionsByThreadKey, setFeedbackSubmissionsByThreadKey] = useState<
    Record<string, ReadonlyArray<CodexFeedbackSubmission>>
  >({});
  const feedbackSubmissions =
    feedbackSubmissionsByThreadKey[routeThreadKey] ?? EMPTY_FEEDBACK_SUBMISSIONS;
  const feedbackUploading = feedbackSubmissions.some(
    (submission) => submission.status === "uploading",
  );
  const isRevertingCheckpoint = useComposerDraftStore((store) =>
    store.rewindingThreadKeys.has(routeThreadKey),
  );
  const workspaceFileDragRouteKey = `${routeThreadKey}:${draftId ?? ""}`;
  const [workspaceFileDragRoute, setWorkspaceFileDragRoute] = useState(workspaceFileDragRouteKey);
  if (workspaceFileDragRoute !== workspaceFileDragRouteKey) {
    setWorkspaceFileDragRoute(workspaceFileDragRouteKey);
    setIsWorkspaceFileDragActive(false);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window dragend listener that clears the workspace file drag state
  useEffect(() => {
    if (!isWorkspaceFileDragActive) return;
    const clearWorkspaceFileDrag = () => setIsWorkspaceFileDragActive(false);
    window.addEventListener("dragend", clearWorkspaceFileDrag);
    return () => window.removeEventListener("dragend", clearWorkspaceFileDrag);
  }, [isWorkspaceFileDragActive]);

  const prefersPlanSidebarSheet = useMediaQuery(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY);
  const isMobile = useIsMobile();
  const isMobileViewport = useMediaQuery("max-sm");
  const isCoarsePointer = useMediaQuery({ pointer: "coarse" });
  const [workspaceLayoutElement, setWorkspaceLayoutElement] = useState<HTMLDivElement | null>(null);
  const rawPaneToolbarTarget = useSplitPaneToolbarTarget();
  const paneToolbarTarget = parentPanel === undefined ? rawPaneToolbarTarget : null;
  const [isNarrowPaneForRightPanel, setIsNarrowPaneForRightPanel] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the pane container width so inline right panels do not crush narrow split panes
  useLayoutEffect(() => {
    if (!workspaceLayoutElement || paneToolbarTarget === null) return;
    const applyWidth = (width: number) => {
      if (width <= 0) return;
      const narrow = width < NARROW_PANE_RIGHT_PANEL_MIN_WIDTH;
      setIsNarrowPaneForRightPanel((current) => (current === narrow ? current : narrow));
    };
    applyWidth(workspaceLayoutElement.clientWidth);
    return observeResize(workspaceLayoutElement, (entries) => {
      applyWidth(entries.at(-1)?.contentRect.width ?? workspaceLayoutElement.clientWidth);
    });
  }, [paneToolbarTarget, workspaceLayoutElement]);

  const [terminalUiLaunchContext, setTerminalUiLaunchContext] =
    useState<TerminalLaunchContext | null>(null);
  const [composerOverlayElement, setComposerOverlayElement] = useState<HTMLDivElement | null>(null);
  const [petStageHost, setPetStageHost] = useState<HTMLDivElement | null>(null);
  const [composerTimelineInset, setComposerTimelineInset] = useState(0);
  const composerTimelineInsetRef = useRef(0);
  const [composerReservedHeight, setComposerReservedHeight] = useState(0);
  const composerReservedHeightRef = useRef(0);
  const composerExpandedHeightRef = useRef(0);
  const [scrollToEndSeenItems, setScrollToEndSeenItems] = useState(0);
  const fanoutSelectionsAtom = draftFanoutSelectionsAtom(routeThreadKey);
  const { sendInFlight: sendInFlightRef } = draftSendState(routeThreadKey);
  const multipleModelSelections = useAtomValue(fanoutSelectionsAtom);
  const setMultipleModelSelections = (
    selections: SetStateAction<ReadonlyArray<ModelSelection> | null>,
  ) => {
    appAtomRegistry.update(fanoutSelectionsAtom, (current) =>
      typeof selections === "function" ? selections(current) : selections,
    );
  };
  const setMultipleModelSelectionsStable = useStableCallback(setMultipleModelSelections);
  const feedbackUploadsInFlightRef = useRef(new Set<string>());
  const terminalUiState = useTerminalUiStateStore((state) =>
    selectThreadTerminalUiState(state.terminalUiStateByThreadKey, routeThreadRef),
  );

  const [timelineAnchor, setTimelineAnchor] = useState<{
    readonly threadKey: string | null;
    readonly messageId: MessageId | null;
  }>({ threadKey: data.activeThreadKey, messageId: null });
  if (timelineAnchor.threadKey !== data.activeThreadKey) {
    setTimelineAnchor({ threadKey: data.activeThreadKey, messageId: null });
  }
  const timelineAnchorMessageId = timelineAnchor.messageId;
  if (isAnchorRunSettled(timelineAnchorMessageId, serverProjection?.runs)) {
    setTimelineAnchor({ threadKey: data.activeThreadKey, messageId: null });
  }

  const panelState = useThreadPanelAndSurfacesState({
    activeThreadRef: data.activeThreadRef,
    activeThreadKey: data.activeThreadKey,
    activeProjectKey: data.activeProjectKey,
    prefersPlanSidebarSheet,
    paneToolbarTarget,
    isNarrowPaneForRightPanel,
    splitPane,
    hasParentPanel: parentPanel !== undefined,
    terminalOpen: Boolean(terminalUiState.terminalOpen),
  });

  const activeDraftLogicalProjectKey =
    !data.isServerThread && data.activeProject
      ? deriveLogicalProjectKeyFromSettings(data.activeProject, data.projectGroupingSettings)
      : undefined;
  const activeEnvironmentBootstrapComplete = useEnvironmentShellHasSnapshot(
    data.activeThread?.environmentId ?? null,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops file surfaces from the right panel store once bootstrap shows the thread has no workspace
  useEffect(() => {
    if (!data.activeThreadRef || !activeEnvironmentBootstrapComplete) return;
    useRightPanelStore
      .getState()
      .reconcileFileSurfaces(data.activeThreadRef, data.activeProject !== null);
  }, [activeEnvironmentBootstrapComplete, data.activeProject, data.activeThreadRef]);

  const setThreadError = makeThreadErrorSetter({
    routeThreadRef,
    routeThreadKey,
    draftId,
    serverThreadRef:
      serverThread !== null
        ? { threadId: serverThread.id, environmentId: serverThread.environmentId }
        : null,
    setLocalServerErrorsByThreadKey,
    setLocalDraftErrorsByDraftId,
  });

  const workspace = useChatViewWorkspaceState({
    environmentId,
    threadId,
    routeKind,
    draftId,
    draftThread,
    routeThreadRef,
    routeThreadKey,
    embedded,
    backgroundThread,
    clientSettingsHydrated,
    composerDraftTarget,
    setComposerDraftPrompt,
    setThreadError,
    onDiffPanelOpen,
    terminalUiState,
    terminalUiLaunchContext,
    setTerminalUiLaunchContext,
    feedbackSubmissions,
    optimisticState,
    optimisticBlobPreviews,
    setHeldOptimisticUserMessages,
    composerTimelineInset,
    timelineAnchorMessageId,
    setTimelineAnchor,
    multipleModelSelections,
    data,
    panelState,
    promptRef,
    composerRef,
    legendListRef,
    sendInFlightRef,
  });

  const [resumeCompactionPermanentlyDismissed, setResumeCompactionPermanentlyDismissed] =
    useLocalStorage(
      `t3code:resume-compaction-dismissed:${environmentId}:${data.activeProviderInstanceId ?? "claudeAgent"}`,
      false,
      Schema.Boolean,
    );
  const nativeResumeCompactionDismissed = hasDismissedResumeCompaction(
    (serverProjection?.runtimeRequests ?? [])
      .filter((request) => request.kind === "user_input" && request.status === "resolved")
      .map((request) => ({
        kind: "user-input.resolved",
        payload: { answers: request.answers },
      })),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persists the server-reported resume compaction dismissal to localStorage
  useEffect(() => {
    if (nativeResumeCompactionDismissed && !resumeCompactionPermanentlyDismissed) {
      setResumeCompactionPermanentlyDismissed(true);
    }
  }, [
    nativeResumeCompactionDismissed,
    resumeCompactionPermanentlyDismissed,
    setResumeCompactionPermanentlyDismissed,
  ]);
  const [dismissedFallbackWindow, setDismissedFallbackWindow] = useLocalStorage(
    `t3code:fallback-notice-dismissed:${environmentId}`,
    null,
    DismissedFallbackWindowSchema,
  );
  const providerStatusDismissalKey = getProviderStatusDismissalKey(
    data.providerEnvironmentId,
    data.activeProviderStatus,
  );
  const providerStatusDismissed = useProviderStatusBannerDismissed(providerStatusDismissalKey);
  const visibleProviderStatus = shouldShowProviderStatusBanner(
    data.activeProviderStatus,
    providerStatusDismissed,
  )
    ? data.activeProviderStatus
    : null;
  const hasTimelineTopBanner = Boolean(data.timelineThreadError) || visibleProviderStatus !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records live git repo status in the session cache read while the status query is unavailable
  useEffect(() => {
    if (workspace.gitStatusCwd !== null && workspace.liveIsGitRepo !== undefined) {
      rememberCheckoutIsRepo(environmentId, workspace.gitStatusCwd, workspace.liveIsGitRepo);
    }
  }, [environmentId, workspace.gitStatusCwd, workspace.liveIsGitRepo]);

  const { focusComposer: focusComposerStable, scheduleComposerFocus: scheduleComposerFocusStable } =
    useComposerFocus(composerRef);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses a newly opened side chat after its composer mounts
  useEffect(() => {
    if (
      embedded &&
      data.activeThreadRef &&
      composerOverlayElement &&
      composerRef.current &&
      consumeSideChatComposerFocus(data.activeThreadRef)
    ) {
      scheduleComposerFocusStable();
    }
  }, [
    data.activeThreadRef,
    composerOverlayElement,
    composerRef,
    embedded,
    scheduleComposerFocusStable,
  ]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window listener for the desktop snapshot event that focuses the composer
  useEffect(
    () =>
      embedded || backgroundThread
        ? undefined
        : subscribeSnapShotComposerFocus(focusComposerStable),
    [backgroundThread, embedded, focusComposerStable],
  );

  const canInterruptRunningThread =
    canOperateThread &&
    deriveCanInterruptRunningThread(data.activeThread !== undefined, data.activeRuntime);
  const viewActions = useChatViewActions({
    environmentId,
    activeThread: data.activeThread,
    activeThreadId: data.activeThreadId,
    activeThreadRef: data.activeThreadRef,
    activeThreadKey: data.activeThreadKey,
    activeProjectRef: data.activeProjectRef,
    activeDraftLogicalProjectKey,
    serverThread,
    isServerThread: data.isServerThread,
    runtimeMode: data.runtimeMode,
    canWriteSourceControl,
    hasWorkingTreeChanges: Boolean(workspace.gitStatusQuery.data?.hasWorkingTreeChanges),
    composerRef,
    handleNewThread,
    scheduleComposerFocusStable,
    setThreadError,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- consumes a pending maximize request from the right panel store once the panel can maximize
  useEffect(() => {
    if (!panelState.canMaximizeRightPanel) return;
    if (useRightPanelStore.getState().consumeMaximizeRequest(routeThreadRef)) {
      useRightPanelStore.getState().setMaximized(routeThreadRef, true);
    }
  }, [panelState.canMaximizeRightPanel, routeThreadRef]);

  useFocusComposerOnThreadOpen(
    data.activeThreadRef,
    workspaceLayoutElement,
    !embedded && !backgroundThread,
    terminalUiState.terminalOpen,
    isCoarsePointer ? ignoreComposerFocus : focusComposerStable,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window focus listener that refocuses the composer after the window regains focus on a fine pointer
  useEffect(() => {
    if (
      embedded ||
      backgroundThread ||
      !data.activeThread?.id ||
      terminalUiState.terminalOpen ||
      isMobileViewport ||
      isCoarsePointer
    ) {
      return;
    }
    let frame: number | null = null;
    const onWindowFocus = () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        frame = window.requestAnimationFrame(() => {
          frame = null;
          if (document.querySelector("[data-mcp-app-fullscreen]") !== null) return;
          if (
            !isInSideChatPane(document.activeElement) &&
            shouldRefocusComposerOnWindowFocus(document.activeElement, document.getSelection())
          ) {
            focusComposerStable();
          }
        });
      });
    };
    window.addEventListener("focus", onWindowFocus);
    return () => {
      window.removeEventListener("focus", onWindowFocus);
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [
    data.activeThread?.id,
    backgroundThread,
    embedded,
    focusComposerStable,
    isCoarsePointer,
    isMobileViewport,
    terminalUiState.terminalOpen,
  ]);

  const [localDispatchThreadId, setLocalDispatchThreadId] = useState(threadId);
  if (localDispatchThreadId !== threadId) {
    setLocalDispatchThreadId(threadId);
    workspace.localDispatch.resetLocalDispatch();
  }

  const publishComposerOverlayHeight = (height: number) => {
    const nextHeight = Math.ceil(height);
    if (nextHeight <= 0) return;
    if (composerTimelineInsetRef.current !== nextHeight) {
      composerTimelineInsetRef.current = nextHeight;
      setComposerTimelineInset(nextHeight);
    }
    const stack = composerOverlayElement?.querySelector<HTMLElement>(
      '[data-chat-composer-stack="true"]',
    );
    const expandedComposerHeight =
      workspace.isDraftHeroState && stack
        ? Math.ceil(stack.getBoundingClientRect().height)
        : nextHeight;
    const mobileCollapsed = Boolean(
      stack?.querySelector('[data-chat-composer-mobile-collapsed="true"]'),
    );
    if (!mobileCollapsed) composerExpandedHeightRef.current = expandedComposerHeight;
    const reservedHeight = Math.max(composerExpandedHeightRef.current, expandedComposerHeight);
    if (composerReservedHeightRef.current !== reservedHeight) {
      composerReservedHeightRef.current = reservedHeight;
      setComposerReservedHeight(reservedHeight);
    }
  };
  const publishComposerOverlayHeightStable = useStableCallback(publishComposerOverlayHeight);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the composer overlay element before paint for a new thread or composer mount
  useLayoutEffect(() => {
    if (!composerOverlayElement) return;
    composerTimelineInsetRef.current = 0;
    composerReservedHeightRef.current = 0;
    composerExpandedHeightRef.current = 0;
    publishComposerOverlayHeightStable(composerOverlayElement.getBoundingClientRect().height);
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A thread switch or a composer mount/unmount must re-measure the overlay for the new timeline.
    data.activeThreadKey,
    workspace.composerMounted,
    composerOverlayElement,
    publishComposerOverlayHeightStable,
  ]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes the composer overlay element's size before paint and publishes its height
  useLayoutEffect(() => {
    if (!composerOverlayElement) return;
    const updateHeight = () => {
      publishComposerOverlayHeightStable(composerOverlayElement.getBoundingClientRect().height);
    };
    updateHeight();
    const stack = workspace.isDraftHeroState
      ? composerOverlayElement.querySelector<HTMLElement>('[data-chat-composer-stack="true"]')
      : null;
    return observeResize(
      stack ? [composerOverlayElement, stack] : composerOverlayElement,
      updateHeight,
    );
  }, [composerOverlayElement, workspace.isDraftHeroState, publishComposerOverlayHeightStable]);

  const currentItemCount = data.activeThreadShell?.itemCount ?? 0;
  if (!workspace.timelineFollow.showScrollToBottom && scrollToEndSeenItems !== currentItemCount) {
    setScrollToEndSeenItems(currentItemCount);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Route-owned inspector responds to explicit toolbar and artifact strip actions.
  useEffect(
    () =>
      embedded || backgroundThread
        ? undefined
        : onToggleThreadPanelRequest(workspace.rightPanelActions.toggleThreadPanelStable),
    [backgroundThread, embedded, workspace.rightPanelActions.toggleThreadPanelStable],
  );

  const runs = useChatViewRunOrchestration({
    environmentId,
    threadId,
    routeKind,
    draftId,
    draftThread,
    routeThreadRef,
    routeThreadKey,
    embedded,
    splitPane,
    backgroundThread,
    parentPanel,
    panelHostWorktreePath: panelHostShell?.worktreePath ?? null,
    hasAssistantConversation: assistantConversation !== undefined,
    canOperateThread,
    canOperateTerminal,
    canWriteSourceControl,
    canInterruptRunningThread,
    clientSettingsHydrated,
    isRevertingCheckpoint,
    composerDraftTarget,
    composerOverlayElement,
    terminalUiState,
    multipleModelSelections,
    feedbackSubmissions,
    feedbackUploading,
    setFeedbackSubmissionsByThreadKey,
    optimisticUserMessages,
    setOptimisticUserMessages,
    optimisticBlobPreviews,
    setThreadError,
    setWorkLocallyResendDraftId,
    resumeCompactionPermanentlyDismissed,
    nativeResumeCompactionDismissed,
    dismissedFallbackWindow,
    setDismissedFallbackWindow,
    focusComposerStable,
    scheduleComposerFocusStable,
    queuedRunEdit,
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
  });

  if (
    terminalUiLaunchContext !== null &&
    (terminalUiLaunchContext.threadId !== data.activeThreadId ||
      !terminalUiState.terminalOpen ||
      (workspace.activeProjectCwd !== null &&
        projectScriptCwd({
          project: { cwd: workspace.activeProjectCwd },
          worktreePath: workspace.activeThreadWorktreePath,
        }) === terminalUiLaunchContext.cwd &&
        (workspace.activeThreadWorktreePath ?? null) === terminalUiLaunchContext.worktreePath))
  ) {
    setTerminalUiLaunchContext(null);
  }

  const { toggleRightPanelStable, toggleRightPanelMaximizedStable } = workspace.rightPanelActions;
  const { timelineLiveFollowEnabled, scrollToEnd } = workspace.timelineFollow;
  const closeActiveRightPanelSurfaceStable = useStableCallback(() => {
    if (panelState.activeRightPanelSurface) {
      workspace.rightPanelSurfaceClose.closeSurface(panelState.activeRightPanelSurface);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to desktop bridge menu actions that toggle or close the right panel
  useEffect(() => {
    if (embedded || backgroundThread) return;
    return window.desktopBridge?.onMenuAction((action) => {
      if (action === "rightPanel.toggle") toggleRightPanelStable();
      else if (action === "rightPanel.toggleMaximized") {
        toggleRightPanelMaximizedStable();
      } else if (action === "rightPanel.close") closeActiveRightPanelSurfaceStable();
    });
  }, [
    embedded,
    backgroundThread,
    toggleRightPanelStable,
    toggleRightPanelMaximizedStable,
    closeActiveRightPanelSurfaceStable,
  ]);

  const pendingGuestMessageIds =
    serverProjection?.thread.guestShare?.messages.flatMap((message) =>
      message.status === "pending" ? [message.id] : [],
    ) ?? [];
  const pendingGuestMessageCount = pendingGuestMessageIds.length;
  const pendingGuestMessageKey = pendingGuestMessageIds.join(",");
  const previousPendingGuestMessagesRef = useRef({
    threadKey: routeThreadKey,
    key: pendingGuestMessageKey,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the timeline list to the end when a new pending guest message joins its footer
  useEffect(() => {
    const previous = previousPendingGuestMessagesRef.current;
    previousPendingGuestMessagesRef.current = {
      threadKey: routeThreadKey,
      key: pendingGuestMessageKey,
    };
    if (previous.threadKey !== routeThreadKey) return;
    const previousIds = new Set(previous.key.split(","));
    const hasNewMessage = pendingGuestMessageKey
      .split(",")
      .some((id) => id !== "" && !previousIds.has(id));
    if (hasNewMessage && timelineLiveFollowEnabled) {
      scrollToEnd(true);
    }
  }, [routeThreadKey, pendingGuestMessageKey, timelineLiveFollowEnabled, scrollToEnd]);

  const resendAfterWorkLocallyStable = useStableCallback(() => {
    setWorkLocallyResendDraftId(null);
    void runs.onComposerSendStable();
  });
  const workLocallyResendReady =
    workLocallyResendDraftId !== null &&
    workLocallyResendDraftId === draftId &&
    data.isLocalDraftThread &&
    !workspace.localDispatch.isSendBusy &&
    !isRevertingCheckpoint &&
    !data.threadDetailLoading &&
    clientSettingsHydrated &&
    !workspace.draftEnvironmentRouting.needsLoadBalancing &&
    !data.activeEnvironmentUnavailable &&
    !workspace.pendingRequests.activePendingUserInput &&
    !feedbackUploading;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- switches the draft to local mode, then resends the waiting message once sending is idle
  useEffect(() => {
    if (
      !workLocallyResendReady ||
      sendInFlightRef.current ||
      feedbackUploadsInFlightRef.current.has(routeThreadKey)
    ) {
      return;
    }
    if (workspace.sendEnvMode !== "local") {
      setDraftThreadContext(composerDraftTarget, { envMode: "local", startFromOrigin: false });
      return;
    }
    resendAfterWorkLocallyStable();
  }, [
    composerDraftTarget,
    feedbackUploadsInFlightRef,
    resendAfterWorkLocallyStable,
    sendInFlightRef,
    routeThreadKey,
    workspace.sendEnvMode,
    setDraftThreadContext,
    workLocallyResendReady,
  ]);

  const taskTrail =
    runs.taskTrailProgress && runs.taskTrailProgress.total > 0 && !runs.planSettled ? (
      <TaskTrailHost
        key={runs.planKey}
        threadRef={routeThreadRef}
        liveThreadDetailRef={routeThreadDetailRef}
        isServerThread={data.isServerThread}
        serverThreadShell={data.serverThreadShell}
        activeEnvironmentUnavailable={data.activeEnvironmentUnavailable}
        hasActivePendingApproval={workspace.pendingRequests.activePendingApproval !== null}
        hasAssistantConversation={assistantConversation !== undefined}
        progress={runs.taskTrailProgress}
        projection={serverProjection}
        details={runs.taskTrailDetailsValue}
        approvals={{
          pending: assistantConversation ? workspace.pendingRequests.pendingApprovals : [],
          respondingRequestIds: workspace.pendingRequests.respondingRequestIds,
          heldRequestIds: workspace.heldApprovalRequestIds,
          disabled:
            !canOperateThread ||
            data.activeEnvironmentUnavailable ||
            workspace.draftEnvironmentRouting.isEnvironmentChanging ||
            isRevertingCheckpoint,
          onRespond: workspace.pendingRequests.onRespondToApproval,
        }}
        onOpenFile={workspace.rightPanelActions.openFileSurfaceStable}
        onDismissed={runs.dismissPlan}
      />
    ) : null;
  const hasPendingSendFeedback = Boolean(
    runs.sendFeedback &&
    optimisticUserMessages.some((message) => message.id === runs.sendFeedback?.messageId),
  );
  const dockedWork =
    workspace.composerMounted && taskTrail && !hasPendingSendFeedback
      ? runs.lifecycle.workNow
      : null;
  const timelineWork =
    dockedWork || (workspace.pendingRequests.activePendingApproval && !assistantConversation)
      ? null
      : runs.lifecycle.workNow;

  const pendingSidebarFileDrops = useSidebarPendingFileDropStore((state) => state.pending);
  const consumePendingFileDrop = useSidebarPendingFileDropStore(
    (state) => state.consumePendingFileDrop,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands pending sidebar file drops to the composer's imperative API once it mounts
  useEffect(() => {
    if (pendingSidebarFileDrops.length === 0) return;
    if (
      typeof composerDraftTarget === "string" ||
      !pendingSidebarFileDrops.some((drop) =>
        isSameSidebarThreadRef(composerDraftTarget, drop.threadRef),
      )
    ) {
      return;
    }
    if (!data.activeThread) return;
    if (!composerRef.current) {
      const raf = window.requestAnimationFrame(() => {
        if (!composerRef.current || typeof composerDraftTarget === "string") return;
        const files = consumePendingFileDrop(composerDraftTarget);
        if (files !== null) composerRef.current?.addDroppedFiles(files);
      });
      return () => window.cancelAnimationFrame(raf);
    }
    const files = consumePendingFileDrop(composerDraftTarget);
    if (files !== null) composerRef.current.addDroppedFiles(files);
  }, [
    data.activeThread,
    composerDraftTarget,
    composerRef,
    consumePendingFileDrop,
    pendingSidebarFileDrops,
  ]);

  const addDroppedFilesToComposer = useStableCallback(
    (files: Parameters<ChatComposerHandle["addDroppedFiles"]>[0]) =>
      composerRef.current?.addDroppedFiles(files),
  );
  const addDroppedFoldersToComposer = useStableCallback(
    (folders: Parameters<ChatComposerHandle["addDroppedFolders"]>[0]) =>
      composerRef.current?.addDroppedFolders(folders),
  );
  const sideChatParentPanel = {
    hostRef: scopeThreadRef(environmentId, threadId),
    openToolDiff: workspace.rightPanelActions.onOpenToolDiffStable,
    runShellCommand: runs.runSideChatShellCommandStable,
  };
  if (!data.activeThread) {
    return embedded ? null : <NoActiveThreadState />;
  }

  const threadHistoryControls: MessagesTimelineHistoryControls | undefined =
    routeThreadDetailRef === null || !shouldShowLoadEarlierControl(data.serverThreadHistory)
      ? undefined
      : {
          hasMoreHistory: data.serverThreadHistory.hasMoreHistory,
          loading: data.serverThreadHistory.loading,
          error: data.serverThreadHistory.error,
          onLoadEarlier: (throughEntryId) => {
            void loadEarlierThreadHistory({
              environmentId: routeThreadDetailRef.environmentId,
              input: {
                threadId: routeThreadDetailRef.threadId,
                ...(throughEntryId === undefined ? {} : { throughEntryId }),
              },
            });
          },
        };
  const panelToggleControlProps: PanelLayoutControlsProps = {
    terminalAvailable: data.activeProject !== null,
    terminalOpen: terminalUiState.terminalOpen,
    terminalShortcutLabel: shortcutLabelForCommand(workspace.keybindings, "terminal.toggle"),
    threadPanelOpen: panelState.threadPanelOpen,
    threadPanelPresentation: panelState.threadPanelPresentation,
    threadPanelPopoverHandle: panelState.threadPanelPopoverHandle,
    threadPanelShortcutLabel: shortcutLabelForCommand(workspace.keybindings, "threadPanel.toggle"),
    rightPanelAvailable: data.activeProject !== null,
    rightPanelOpen: panelState.rightPanelOpen,
    rightPanelShortcutLabel: shortcutLabelForCommand(workspace.keybindings, "rightPanel.toggle"),
    onToggleTerminal: workspace.terminalActions.toggleTerminalVisibilityStable,
    onToggleThreadPanel: workspace.rightPanelActions.toggleThreadPanelStable,
    onToggleRightPanel: workspace.rightPanelActions.toggleRightPanelStable,
  };
  const workspaceFileDropHandlers = makeWorkspaceFileDropHandlers({
    setDragActive: setIsWorkspaceFileDragActive,
    addFiles: addDroppedFilesToComposer,
    addFolders: addDroppedFoldersToComposer,
  });

  const content = (
    <div
      ref={setWorkspaceLayoutElement}
      data-chat-workspace-root="true"
      className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden bg-background [--chat-fill:var(--app-theme-toolbar-control,color-mix(in_srgb,var(--foreground)_5%,transparent))] [--chat-fill-strong:var(--app-theme-toolbar-control-hover,color-mix(in_srgb,var(--foreground)_9%,transparent))]"
    >
      <ChatViewRootTitlebarControls
        environmentId={environmentId}
        activeThread={data.activeThread}
        activeThreadShell={data.activeThreadShell}
        serverProjection={serverProjection}
        isServerThread={data.isServerThread}
        isWorking={workspace.isWorking}
        isMobile={isMobile}
        diffAvailable={workspace.diffAvailable}
        diffOpen={panelState.diffOpen}
        gitStatusCwd={workspace.gitStatusCwd}
        onToggleDiff={workspace.rightPanelActions.onToggleDiffStable}
        splitManagedHeader={splitManagedHeader}
        splitPane={splitPane}
        embedded={embedded}
        keepAliveHidden={keepAliveHidden}
        paneToolbarTarget={paneToolbarTarget}
        panelToggleControlProps={panelToggleControlProps}
        terminalOpen={Boolean(terminalUiState.terminalOpen)}
        rightPanelOpen={panelState.rightPanelOpen}
        rightPanelControlsAtRoot={panelState.rightPanelControlsAtRoot}
        rightPanelControlsInPanel={panelState.rightPanelControlsInPanel}
        inlineRightPanelOwnsTitleBar={panelState.inlineRightPanelOwnsTitleBar}
        shouldUsePlanSidebarSheet={panelState.shouldUsePlanSidebarSheet}
        rightPanelMaximized={panelState.rightPanelMaximized}
        rightPanelFillsPane={panelState.rightPanelFillsPane}
        panelAnimationsActive={panelState.panelAnimationsActive}
        onToggleRightPanelMaximized={workspace.rightPanelActions.toggleRightPanelMaximizedStable}
      />
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-col overflow-x-hidden sm:[&_[data-chat-canvas]_.messages-timeline-scroll]:px-7.5!",
          panelState.effectiveRightPanelMaximized ? "w-0 flex-none" : "flex-1",
        )}
        data-chat-column-maximized-away={panelState.effectiveRightPanelMaximized ? "true" : "false"}
        data-chat-column
        style={
          {
            "--chat-header-height":
              embedded || assistantConversation || splitManagedHeader
                ? "0px"
                : "var(--workspace-topbar-height)",
          } as CSSProperties
        }
        inert={panelState.effectiveRightPanelMaximized}
        onFocusCapture={() => markActiveComposerTarget(activeComposerId)}
        onPointerDownCapture={() => markActiveComposerTarget(activeComposerId)}
        onMouseUp={preventMiddleClickPasteOutsideEditable}
      >
        <ChatViewColumnHeader
          environmentId={environmentId}
          activeThread={data.activeThread}
          activeThreadShell={data.activeThreadShell}
          serverProjection={serverProjection}
          isServerThread={data.isServerThread}
          isWorking={workspace.isWorking}
          isMobile={isMobile}
          diffAvailable={workspace.diffAvailable}
          diffOpen={panelState.diffOpen}
          gitStatusCwd={workspace.gitStatusCwd}
          onToggleDiff={workspace.rightPanelActions.onToggleDiffStable}
          splitManagedHeader={splitManagedHeader}
          splitPane={splitPane}
          embedded={embedded}
          keepAliveHidden={keepAliveHidden}
          hasParentPanel={parentPanel !== undefined}
          hasAssistantConversation={assistantConversation !== undefined}
          assistantHeader={assistantConversation?.header}
          paneToolbarTarget={paneToolbarTarget}
          panelToggleControlProps={panelToggleControlProps}
          terminalOpen={Boolean(terminalUiState.terminalOpen)}
          rightPanelOpen={panelState.rightPanelOpen}
          rightPanelControlsAtRoot={panelState.rightPanelControlsAtRoot}
          rightPanelControlsInPanel={panelState.rightPanelControlsInPanel}
          inlineRightPanelOwnsTitleBar={panelState.inlineRightPanelOwnsTitleBar}
          shouldUsePlanSidebarSheet={panelState.shouldUsePlanSidebarSheet}
          rightPanelMaximized={panelState.rightPanelMaximized}
          rightPanelFillsPane={panelState.rightPanelFillsPane}
          panelAnimationsActive={panelState.panelAnimationsActive}
          onToggleRightPanelMaximized={workspace.rightPanelActions.toggleRightPanelMaximizedStable}
          threadPanelPopoverAnchorRef={threadPanelPopoverAnchorRef}
          activeProject={data.activeProject ?? null}
          activeThreadBranch={workspace.activeThreadBranch}
          activeMachineLabel={data.activeMachineLabel}
          activeMachineTooltip={data.activeMachineTooltip}
          activeMachineKind={data.activeMachineKind}
          waiting={
            workspace.pendingRequests.activePendingApproval
              ? "approval"
              : workspace.pendingRequests.activePendingUserInput
                ? "input"
                : undefined
          }
          headerParentThreadLink={data.headerParentThreadLink}
          onOpenRelatedThread={runs.lifecycle.onOpenRelatedThreadStable}
          onNewThreadInProject={viewActions.handleNewThreadInActiveProjectStable}
          activeDraftLogicalProjectKey={activeDraftLogicalProjectKey}
          onOpenFiles={workspace.rightPanelActions.addFilesSurfaceStable}
          onOpenDraftProjectSettings={viewActions.handleOpenDraftProjectSettingsStable}
          threadFindEnabled={runs.threadFindEnabled}
          onFindInThread={runs.openThreadFindStable}
        />

        <div className="relative flex min-h-0 min-w-0 flex-1">
          <ThreadFindCanvas
            findOptions={{
              skills: runs.timelineSkills,
              progressive: data.serverConfig?.threadFindProgressive === true,
              thread: data.activeThreadRef,
              enabled: runs.threadFindEnabled && !keepAliveHidden,
            }}
            store={panelState.chatCanvasStore}
            rightPanelOpen={panelState.rightPanelOpen}
            threadRef={data.activeThreadRef}
            preview={panelState.canvasPreview}
            detailsCardTopInset={runs.isThreadFindActive ? THREAD_FIND_BAR_RESERVED_HEIGHT : 0}
            composerOverlayElement={workspace.isDraftHeroState ? null : composerOverlayElement}
            data-chat-workspace-drop-target="true"
            onDragEnter={workspaceFileDropHandlers.onDragEnter}
            onDragOver={workspaceFileDropHandlers.onDragOver}
            onDragLeave={workspaceFileDropHandlers.onDragLeave}
            onDrop={workspaceFileDropHandlers.onDrop}
          >
            <ThreadFind onClose={focusComposerStable} />
            {isWorkspaceFileDragActive ? <WorkspaceFileDropOverlay /> : null}
            <ChatViewTimelineSection
              environmentId={environmentId}
              routeThreadKey={routeThreadKey}
              activeThread={data.activeThread}
              activeThreadShell={data.activeThreadShell}
              activeThreadKey={data.activeThreadKey}
              routeThreadDetailRef={routeThreadDetailRef}
              displayedTimelineKey={workspace.displayedTimelineKey}
              displayedThreadRef={workspace.displayedThreadRef}
              serverProjection={serverProjection}
              serverRuntime={data.serverRuntime}
              isServerThread={data.isServerThread}
              isWorking={workspace.isWorking}
              isHiddenThread={isHiddenThread}
              embedded={embedded}
              assistantConversation={assistantConversation}
              parentPanel={parentPanel}
              hasActiveProject={data.activeProject !== null}
              runsOutsideHostCheckout={runs.runsOutsideHostCheckout}
              canOperateThread={canOperateThread}
              canOperateTerminal={canOperateTerminal}
              visibleProviderStatus={visibleProviderStatus}
              providerStatusDismissalKey={providerStatusDismissalKey}
              onOpenProviderSetup={runs.composerSelection.openProviderSetupStable}
              timelineThreadError={data.timelineThreadError}
              threadErrorIsServerRuntimeError={data.threadErrorIsServerRuntimeError}
              threadErrorBannerKey={data.threadErrorBannerKey}
              setThreadError={setThreadError}
              setThreadErrorBannerDismissTick={data.setThreadErrorBannerDismissTick}
              fallbackModelLabel={runs.failureRecovery.webFallbackModelCandidate?.label ?? null}
              diagnosticBusyAction={runs.failureRecovery.diagnosticBusyAction}
              onSwitchFallbackModel={
                canOperateThread &&
                data.isServerThread &&
                runs.failureRecovery.webFallbackModelCandidate !== null
                  ? runs.failureRecovery.handleSwitchFallbackModelAndRetryStable
                  : undefined
              }
              onRetryFailure={
                canOperateThread && data.isServerThread && !workspace.isWorking
                  ? runs.failureRecovery.handleRetryFailedThreadStable
                  : undefined
              }
              onRestoreCheckpoint={
                runs.failureRecovery.latestAvailableRevertTurnCount !== null &&
                runs.failureRecovery.latestUserMessageForRetry !== null &&
                !isRevertingCheckpoint
                  ? runs.failureRecovery.handleRestoreLatestCheckpointStable
                  : undefined
              }
              onOpenLogs={
                data.activeProject !== null && canOperateTerminal
                  ? runs.failureRecovery.handleOpenFailureLogsStable
                  : undefined
              }
              onAdjustPermissions={
                runs.failureRecovery.nextPermissiveRuntimeMode !== null
                  ? runs.failureRecovery.handleAdjustFailurePermissionsStable
                  : undefined
              }
              hasTimelineTopBanner={hasTimelineTopBanner}
              timelineEmpty={workspace.timelineEmpty}
              threadDetailLoading={data.threadDetailLoading}
              workspaceMutationId={workspace.workspaceMutationId}
              approvalsInTaskTrail={taskTrail !== null}
              composerMounted={workspace.composerMounted}
              pendingApprovals={workspace.pendingRequests.pendingApprovals}
              heldApprovalRequestIds={workspace.heldApprovalRequestIds}
              respondingRequestIds={workspace.pendingRequests.respondingRequestIds}
              onRespondToApproval={workspace.pendingRequests.onRespondToApproval}
              timelineEntriesInput={workspace.timelineEntriesInput}
              draftTimelineEntries={data.isServerThread ? null : workspace.draftTimelineEntries}
              threadSyncPhase={data.threadSyncPhase}
              citationRequest={data.citationRequest}
              citationHistory={data.citationHistory}
              onCiteAssistantText={viewActions.citeAssistantTextStable}
              onAskSelectionInSideChat={
                runs.sideChat.available && runs.sideChatDisabledReason === null
                  ? runs.askSelectionInSideChatStable
                  : undefined
              }
              onReplyToResponse={viewActions.replyToResponseStable}
              onRunShellCommand={workspace.terminalActions.runShellCommandStable}
              runlessWorkActive={data.runlessWorkStartedAt !== null}
              isCompacting={workspace.isCompacting}
              activePendingApproval={workspace.pendingRequests.activePendingApproval}
              activePendingUserInput={workspace.pendingRequests.activePendingUserInput}
              activeWorkStartedAt={workspace.activeWorkStartedAt}
              providerStartingLabel={
                workspace.providerStartingRun?.providerStartingLabelMsg
                  ? messages(workspace.providerStartingRun.providerStartingLabelMsg)
                  : null
              }
              providerStarting={
                workspace.providerStartingRun?.providerStartingLabelMsg
                  ? (workspace.providerStartingRun.providerStarting ?? null)
                  : null
              }
              worktreeSetup={workspace.worktreeSetupState.worktreeSetup}
              onCancelWorktreeSetup={workspace.onCancelWorktreeSetupStable}
              retryableWorkspacePreparationRunIds={workspace.worktreeSetupState.retryableRunIds}
              onRetryWorkspacePreparation={workspace.worktreeSetupState.retryPreparation}
              draftId={draftId}
              onWorktreeSetupWorkLocally={runs.onWorktreeSetupWorkLocallyStable}
              onOpenWorktreeSetupTerminal={workspace.worktreeSetupState.openSetupTerminal}
              isPreparingWorktree={workspace.worktreeSetupState.isPreparingWorktree}
              legendListRef={legendListRef}
              providerStatuses={data.providerStatuses}
              activeActivityRun={data.activeActivityRun}
              activeLatestRun={data.activeLatestRun}
              activeRunningTurnId={workspace.activeRunningTurnId}
              turnDiffSummaries={workspace.turnDiffSummaries}
              isProviderSubagent={data.isProviderSubagent}
              onOpenToolDiff={workspace.rightPanelActions.onOpenToolDiffStable}
              onForkFromRun={runs.timelineRewind.onForkFromRunStable}
              onOpenRelatedThread={runs.lifecycle.onOpenRelatedThreadStable}
              parentThreadLink={data.parentThreadLink}
              workflowOpening={data.workflowOpening}
              supportsConversationRollback={data.supportsConversationRollback}
              threadStartCheckpointAvailable={workspace.threadStartCheckpointAvailable}
              availableRevertTurnCounts={workspace.availableRevertTurnCounts}
              onRevertTimelineTurn={runs.timelineRewind.onRevertTimelineTurnStable}
              onUseArtifactTemplate={viewActions.insertArtifactTemplateStable}
              onSendAppMessage={viewActions.sendAppMessageStable}
              isRevertingCheckpoint={isRevertingCheckpoint}
              onExpandTimelineImage={runs.onExpandTimelineImageStable}
              onFileOpen={viewActions.openFileAttachmentStable}
              onFileDownload={viewActions.downloadFileAttachmentStable}
              gitCwd={data.gitCwd}
              resolvedTheme={resolvedTheme}
              timestampFormat={data.settings.timestampFormat}
              activeWorkspaceRoot={workspace.activeWorkspaceRoot}
              timelineSkills={runs.timelineSkills}
              timelineAnchorMessageId={timelineAnchorMessageId}
              onTimelineAnchorReady={workspace.timelineFollow.onTimelineAnchorReadyStable}
              onTimelineAnchorSizeChanged={
                workspace.timelineFollow.onTimelineAnchorSizeChangedStable
              }
              composerTimelineInset={composerTimelineInset}
              timelineLiveFollowEnabled={workspace.timelineFollow.timelineLiveFollowEnabled}
              onIsAtEndChange={workspace.timelineFollow.onIsAtEndChangeStable}
              attachTimelineViewport={workspace.timelineFollow.attachTimelineViewport}
              onTimelineFooterGrow={workspace.timelineFollow.onTimelineFooterGrowStable}
              isDraftHeroState={workspace.isDraftHeroState}
              composerReservedHeight={composerReservedHeight}
              threadHistoryControls={threadHistoryControls}
              sendFeedback={runs.sendFeedback}
              optimisticUserMessages={optimisticUserMessages}
              taskSummary={
                runs.taskTrailProgress && runs.planSettled
                  ? {
                      planKey: runs.planKey,
                      progress: runs.taskTrailProgress,
                      details:
                        runs.taskTrailDetailsValue ??
                        taskTrailDetails(runs.taskTrailProgress, serverProjection),
                    }
                  : null
              }
              onOpenFileSurface={workspace.rightPanelActions.openFileSurfaceStable}
              pendingHandoff={runs.pendingHandoff}
              attentionNow={runs.lifecycle.attentionNow}
              timelineWork={timelineWork}
              shownThreadSyncPhase={runs.shownThreadSyncPhase}
              goalNow={runs.lifecycle.goalNow}
              threadStatusLine={runs.lifecycle.threadStatusLine}
              pendingGuestMessageCount={pendingGuestMessageCount}
              hasQueuedTurns={runs.hasQueuedTurns}
              queuedRunsControlRef={queuedRunsControlRef}
              keybindings={workspace.keybindings}
              editingQueuedRunId={queuedRunEdit.editingRunId}
              openQuestionCount={workspace.pendingRequests.pendingUserInputs.length}
              onEditQueuedRun={queuedRunEdit.beginEdit}
              onCancelEditQueuedRun={queuedRunEdit.cancelEdit}
            />

            <ChatViewComposerDock
              environmentId={environmentId}
              threadId={threadId}
              routeKind={routeKind}
              draftId={draftId}
              routeThreadRef={routeThreadRef}
              routeThreadKey={routeThreadKey}
              activeThread={data.activeThread}
              activeThreadShell={data.activeThreadShell}
              activeThreadRef={data.activeThreadRef}
              activeProjectRef={data.activeProjectRef}
              activeProject={data.activeProject ?? null}
              activeProjectIsScratch={data.activeProjectIsScratch}
              activeWorkspaceRoot={workspace.activeWorkspaceRoot}
              activeMessageCount={data.activeMessageCount}
              optimisticUserMessageCount={optimisticUserMessages.length}
              serverProjection={serverProjection}
              activeRuntime={data.activeRuntime}
              activeLatestRun={data.activeLatestRun}
              isServerThread={data.isServerThread}
              isLocalDraftThread={data.isLocalDraftThread}
              isDraftHeroState={workspace.isDraftHeroState}
              isSendBusy={workspace.localDispatch.isSendBusy}
              isRevertingCheckpoint={isRevertingCheckpoint}
              backgroundSubmissionPending={workspace.localDispatch.backgroundSubmissionPending}
              forceExpandedMobileComposer={forceExpandedMobileComposer}
              showProviderSubagentBar={workspace.showProviderSubagentBar}
              composerMounted={workspace.composerMounted}
              showComposerContextStrip={workspace.showComposerContextStrip}
              hasAssistantConversation={assistantConversation !== undefined}
              assistantCommands={assistantConversation?.commands}
              queuedRunEditIsSaving={queuedRunEdit.isSaving}
              onOverlayElement={(overlay) => {
                setComposerOverlayElement(overlay);
                workspace.timelineFollow.attachComposerOverlay(overlay);
              }}
              draftHeroTransitionGroupRef={workspace.draftHeroTransition.transitionGroupRef}
              draftHeroComposerAnchorRef={workspace.draftHeroTransition.composerAnchorRef}
              setPetStageHost={setPetStageHost}
              petStageHost={petStageHost}
              dockedWork={dockedWork}
              showScrollToBottom={workspace.timelineFollow.showScrollToBottom}
              isThreadFindActive={runs.isThreadFindActive}
              scrollToEndUnread={
                workspace.timelineFollow.showScrollToBottom &&
                currentItemCount > scrollToEndSeenItems
              }
              scrollToEndSummary={runs.scrollToEndSummary}
              onScrollToEnd={() => {
                setScrollToEndSeenItems(currentItemCount);
                workspace.timelineFollow.scrollToEnd(true);
              }}
              taskTrail={taskTrail}
              hasPendingSendFeedback={hasPendingSendFeedback}
              pendingBackgroundTasks={workspace.pendingBackgroundTasks}
              backgroundWorkRunIsLive={workspace.backgroundWorkRunIsLive}
              canOperateThread={canOperateThread}
              isStoppingBackgroundWork={runs.lifecycle.isStoppingBackgroundWork}
              onStopBackgroundWork={runs.lifecycle.handleStopBackgroundWorkStable}
              onOpenRelatedThread={runs.lifecycle.onOpenRelatedThreadStable}
              selectedProviderEntry={data.selectedProviderEntry}
              providerInstanceEntries={data.providerInstanceEntries}
              providerSubagentModelLabel={workspace.providerSubagentModelLabel}
              providerSubagentEffortLabel={workspace.providerSubagentEffortLabel}
              providerSubagentStatus={data.providerSubagentStatus}
              parentThreadLink={data.parentThreadLink}
              settings={data.settings}
              manualCompactionProviderAvailable={workspace.manualCompactionProviderAvailable}
              compactDisabled={runs.compactDisabled}
              activeEnvironmentUnavailable={data.activeEnvironmentUnavailable}
              providerStatuses={data.providerStatuses}
              activeProviderInstanceId={data.activeProviderInstanceId}
              composerRef={composerRef}
              hasActivePendingApproval={workspace.pendingRequests.activePendingApproval !== null}
              composerBannerItems={runs.composerBannerItems}
              branchToolbarRef={branchToolbarRef}
              multipleModelSelections={multipleModelSelections}
              workspaceModesOffered={workspace.workspaceModesOffered}
              isGitRepo={workspace.isGitRepo}
              knownIsGitRepo={workspace.knownIsGitRepo}
              tracksGitRepositories={workspace.worktreeRepositoryChoices.tracksGitRepositories}
              envMode={workspace.envMode}
              onEnvModeChange={runs.composerSelection.onEnvModeChangeStable}
              startFromOrigin={workspace.startFromOrigin}
              onStartFromOriginChange={runs.composerSelection.onStartFromOriginChange}
              canOverrideServerThreadEnvMode={workspace.canOverrideServerThreadEnvMode}
              activeThreadBranch={workspace.activeThreadBranch}
              onActiveThreadBranchOverrideChange={workspace.setPendingServerThreadBranch}
              envLocked={workspace.envLocked}
              sendInFlightRef={sendInFlightRef}
              scheduleComposerFocus={scheduleComposerFocusStable}
              canCheckoutPullRequestIntoThread={data.canCheckoutPullRequestIntoThread}
              onCheckoutPullRequestRequest={workspace.openPullRequestDialogStable}
              canChangeEnvironment={workspace.canChangeEnvironment}
              onEnvironmentChange={workspace.draftEnvironmentRouting.onEnvironmentChangeStable}
              autoEnvironmentLabel={workspace.draftEnvironmentRouting.autoEnvironmentLabel}
              canAutoBalanceEnvironments={data.canAutoBalanceEnvironments}
              loadBalancingEnabled={data.loadBalancingSettings.loadBalancingEnabled}
              onAutoEnvironment={workspace.draftEnvironmentRouting.onAutoEnvironmentStable}
              logicalProjectEnvironments={data.logicalProjectEnvironments}
              primaryEnvironment={data.primaryEnvironment}
              runtimeMode={data.runtimeMode}
              activeProviderStatus={data.activeProviderStatus}
              gitCwd={data.gitCwd}
              onRuntimeModeChange={runs.composerSelection.handleRuntimeModeChangeStable}
              terminalOpen={Boolean(terminalUiState.terminalOpen)}
              composerProps={{
                canOperateThread,
                reportedModelSelection: data.reportedModelSelection,
                multipleModelSelections,
                supportsMultipleModels:
                  data.serverConfig?.environment.capabilities.requiredWorktreeBootstrap === true,
                onMultipleModelSelectionsChange: setMultipleModelSelectionsStable,
                composerRef,
                composerDraftTarget,
                environmentId,
                attachmentUploadsCapabilityKnown: workspace.attachmentUploadsCapabilityKnown,
                supportsAttachmentUploads: workspace.supportsAttachmentUploads,
                supportsQuestionAttachments: workspace.supportsQuestionAttachments,
                maxFileAttachmentBytes: workspace.maxFileAttachmentBytes,
                routeKind,
                routeThreadRef,
                draftId,
                activeThreadId: data.activeThreadId,
                activeThread: data.activeThread,
                activeThreadRuns: serverProjection?.runs ?? EMPTY_RUNS,
                promptHistoryEntries: workspace.promptHistoryEntries,
                forceExpandedOnMobile: true,
                projectSelectionRequired: data.isLocalDraftThread && data.activeProject === null,
                phase: workspace.phase,
                canSteer: workspace.canSteer,
                canInterrupt: canInterruptRunningThread,
                isSendBusy:
                  (workspace.localDispatch.isSendBusy && !workspace.sendQueuesBehindSetup) ||
                  (workspace.setupQueueSendThreadKey !== null &&
                    workspace.setupQueueSendThreadKey === data.activeThreadKey) ||
                  queuedRunEdit.isSaving ||
                  runs.isResuming,
                canResume: data.canResume,
                isRevertingCheckpoint,
                sendDisabledReason: !canOperateThread
                  ? gt("This connection cannot change threads.")
                  : workspace.draftEnvironmentRouting.isEnvironmentChanging
                    ? gt("Preparing machine")
                    : isRevertingCheckpoint
                      ? gt("Rewinding conversation")
                      : feedbackUploading
                        ? gt("Sending feedback")
                        : data.threadDetailLoading
                          ? gt("Messages loading")
                          : workspace.worktreeSetupState.blocksSend
                            ? gt("Preparing worktree")
                            : workspace.projectCloneSendBlockReason,
                isPreparingWorktree:
                  workspace.worktreeSetupState.isPreparingWorktree &&
                  !workspace.sendQueuesBehindSetup,
                bannerItems: runs.composerBannerItems,
                resumeCompactionTokens: runs.resumeCompactionTokens,
                keepFullHistory: runs.keepFullHistory,
                onToggleKeepFullHistory: runs.toggleKeepFullHistoryStable,
                sideChatAvailable: runs.sideChat.available,
                sideChatDisabledReason: runs.sideChatDisabledReason,
                onFreshSession: runs.freshSessionCommandAvailable
                  ? runs.armFreshSessionStable
                  : undefined,
                onUsageLimitsCommand:
                  workspace.usageLimits.offered &&
                  workspace.usageLimitsKey !== null &&
                  !data.composerHasNonPromptContent
                    ? workspace.usageLimits.open
                    : undefined,
                environmentUnavailable: data.activeEnvironmentUnavailableState,
                approvalDock: !assistantConversation,
                onRespondToApproval: workspace.pendingRequests.onRespondToApproval,
                activePendingApproval: workspace.pendingRequests.activePendingApproval,
                pendingApprovals: workspace.pendingRequests.pendingApprovals,
                onHeldRequestIdsChange: workspace.onHeldRequestIdsChange,
                pendingUserInputs: workspace.pendingRequests.pendingUserInputs,
                activePendingIsResponding: workspace.pendingRequests.activePendingIsResponding,
                respondingRequestIds: workspace.pendingRequests.respondingRequestIds,
                runtimeMode: data.runtimeMode,
                defaultRuntimeMode: data.defaultRuntimeMode,
                lockedProvider: data.modelPickerLockedProvider,
                providerStatuses: data.providerStatuses as ServerProvider[],
                providerCatalogKnown: data.serverConfig !== null,
                activeProjectDefaultModelSelection: data.activeProjectDefaultModelSelection,
                activeThreadModelSelection: data.activeThread.modelSelection,
                activeProjectId: data.activeProject?.id ?? null,
                projectName: data.activeProject?.title,
                compactThreadUnavailable: runs.compactThreadUnavailable,
                compactDisabled: runs.compactDisabled,
                resolvedTheme,
                settings: data.settings,
                keybindings: workspace.keybindings,
                getShortcutContext: runs.getShortcutContextStable,
                terminalOpen: Boolean(terminalUiState.terminalOpen),
                gitCwd: data.gitCwd,
                pullRequestProjectId: workspace.supportsPullRequests
                  ? (data.activeProject?.id ?? null)
                  : null,
                pullRequestRepository: workspace.supportsPullRequests
                  ? workspace.activeProjectRepository
                  : null,
                threadPullRequests: (data.activeThreadShell ?? data.activeThread)?.pullRequests,
                onComposerOverlayHeightChange: publishComposerOverlayHeightStable,
                permissionsShownInStrip: false,
                promptRef,
                composerImagesRef,
                composerFilesRef,
                composerTerminalContextsRef,
                onPageScrollKeyDown: workspace.timelineFollow.onComposerPageScrollKeyDownStable,
                onPageScrollKeyUp: workspace.timelineFollow.onComposerPageScrollKeyUpStable,
                onPageScrollRelease: workspace.timelineFollow.onComposerPageScrollReleaseStable,
                onCompactContext: runs.onComposerCompactContextStable,
                onSend: runs.onComposerSendStable,
                captureDetachedSend: runs.captureDetachedSend,
                onResume: runs.onComposerResumeStable,
                onInterrupt: viewActions.onInterruptStable,
                onSelectActivePendingUserInputOption:
                  workspace.pendingRequests.onSelectActivePendingUserInputOption,
                onAdvanceActivePendingUserInput:
                  workspace.pendingRequests.onAdvanceActivePendingUserInputStable,
                onDismissActivePendingUserInput: workspace.pendingRequests.onDismissUserInput,
                onPreviousActivePendingUserInputQuestion:
                  workspace.pendingRequests.onPreviousActivePendingUserInputQuestion,
                onChangeActivePendingUserInputCustomAnswer:
                  workspace.pendingRequests.onChangeActivePendingUserInputCustomAnswer,
                onProviderModelSelect: runs.composerSelection.onProviderModelSelectStable,
                onOpenProviderSetup: runs.composerSelection.openProviderSetupStable,
                getModelDisabledReason: runs.composerSelection.getModelDisabledReason,
                handleRuntimeModeChange: runs.composerSelection.handleRuntimeModeChangeStable,
                focusComposer: focusComposerStable,
                scheduleComposerFocus: scheduleComposerFocusStable,
                setThreadError,
                onExpandImage: runs.onExpandTimelineImageStable,
                onFileOpen: viewActions.openFileAttachmentStable,
                editingQueuedAttachments: queuedRunEdit.editingAttachments,
                removedEditingQueuedAttachments: queuedRunEdit.removedEditingAttachments,
                onRemoveEditingQueuedAttachment: queuedRunEdit.removeEditingAttachment,
                onRestoreEditingQueuedAttachment: queuedRunEdit.restoreEditingAttachment,
              }}
            />

            <ChatViewCanvasOverlays
              canOperatePreview={panelState.canOperatePreview}
              activeThreadRef={data.activeThreadRef}
              activeThreadKey={data.activeThreadKey}
              activeEnvironmentServerBrowser={panelState.activeEnvironmentServerBrowser}
              embedded={embedded}
              shownPreviewMiniPlayer={panelState.shownPreviewMiniPlayer}
              hasParentPanel={parentPanel !== undefined}
              localCheckoutBranchMismatch={workspace.localCheckoutBranchMismatch}
              canWriteSourceControl={canWriteSourceControl}
              onConfirmBranchRestore={runs.lifecycle.handleSwitchCheckoutToThreadStable}
              activeThread={data.activeThread}
              serverProjection={serverProjection}
              currentRouteThreadKeyRef={currentRouteThreadKeyRef}
              routeThreadKey={routeThreadKey}
              composerRef={composerRef}
              scheduleComposerFocus={scheduleComposerFocusStable}
              threadPanelPopoverAnchorRef={threadPanelPopoverAnchorRef}
              threadPanelPopoverHandle={panelState.threadPanelPopoverHandle}
              multipleModelSelections={multipleModelSelections}
              isServerThread={data.isServerThread}
              draftId={draftId}
              composerDraftTarget={composerDraftTarget}
              activeProject={data.activeProject ?? null}
              activeProjectScripts={data.activeProjectScripts}
              preferredScriptId={
                data.activeProject
                  ? (workspace.terminalActions.lastInvokedScriptByProjectId[
                      data.activeProject.id
                    ] ?? null)
                  : null
              }
              keybindings={workspace.keybindings}
              availableEditors={workspace.availableEditors}
              showOpenInPicker={workspace.showOpenInPicker}
              backgroundThread={backgroundThread}
              rightPanelOpen={panelState.rightPanelOpen}
              renderedRightPanelSurface={panelState.renderedRightPanelSurface}
              gitCwd={data.gitCwd}
              workspaceRevision={workspace.workspaceRevision.revision}
              isGitRepo={workspace.isGitRepo}
              workspaceModesOffered={workspace.workspaceModesOffered}
              envLocked={workspace.envLocked}
              logicalProjectEnvironments={data.logicalProjectEnvironments}
              autoEnvironmentLabel={workspace.draftEnvironmentRouting.autoEnvironmentLabel}
              canAutoBalanceEnvironments={data.canAutoBalanceEnvironments}
              loadBalancingEnabled={data.loadBalancingSettings.loadBalancingEnabled}
              onAutoEnvironment={workspace.draftEnvironmentRouting.onAutoEnvironmentStable}
              canChangeEnvironment={workspace.canChangeEnvironment}
              onEnvironmentChange={workspace.draftEnvironmentRouting.onEnvironmentChangeStable}
              onEnvModeChange={runs.composerSelection.onEnvModeChangeStable}
              envMode={workspace.envMode}
              canOverrideServerThreadEnvMode={workspace.canOverrideServerThreadEnvMode}
              activeThreadBranch={workspace.activeThreadBranch}
              onActiveThreadBranchOverrideChange={workspace.setPendingServerThreadBranch}
              startFromOrigin={workspace.startFromOrigin}
              onStartFromOriginChange={runs.composerSelection.onStartFromOriginChange}
              canCheckoutPullRequestIntoThread={data.canCheckoutPullRequestIntoThread}
              onCheckoutPullRequestRequest={workspace.openPullRequestDialogStable}
              onOpenChanges={workspace.rightPanelActions.openChangesFromThreadPanelStable}
              onRunProjectScript={workspace.terminalActions.runProjectScriptStable}
              onAddProjectScript={workspace.projectScriptEditing.saveProjectScript}
              onUpdateProjectScript={workspace.projectScriptEditing.updateProjectScript}
              onDeleteProjectScript={workspace.projectScriptEditing.deleteProjectScript}
              activeProviderInstanceId={data.activeProviderInstanceId}
              activeUsageModel={data.activeUsageModel}
              providerStatuses={data.providerStatuses}
              usageLimitSources={data.serverConfig?.usageLimitSources}
              activeContextWindow={data.activeContextWindow}
              onPreparedPullRequestThread={workspace.handlePreparedPullRequestThreadStable}
            />
          </ThreadFindCanvas>
        </div>

        <ChatViewTerminalDrawerHost
          embedded={embedded}
          splitPane={splitPane}
          splitTerminalDrawerPresent={panelState.splitTerminalDrawerPresence.present}
          activeThreadRef={data.activeThreadRef}
          activeThreadKey={data.activeThreadKey}
          routeThreadKey={routeThreadKey}
          keepAliveHidden={keepAliveHidden}
          terminalOpen={Boolean(terminalUiState.terminalOpen)}
          composerReservedHeight={composerReservedHeight}
          launchContext={workspace.activeTerminalLaunchContext ?? null}
          splitShortcutLabel={workspace.splitTerminalShortcutLabel ?? undefined}
          splitVerticalShortcutLabel={workspace.splitTerminalVerticalShortcutLabel ?? undefined}
          newShortcutLabel={workspace.newTerminalShortcutLabel ?? undefined}
          closeShortcutLabel={workspace.closeTerminalShortcutLabel ?? undefined}
          keybindings={workspace.keybindings}
          onAddTerminalContext={workspace.terminalActions.addTerminalContextToDraftStable}
        />
      </div>

      <ChatViewRightPanelHost
        rightPanelPresent={panelState.rightPanelPresent}
        activeThreadRef={data.activeThreadRef}
        activeThreadKey={data.activeThreadKey}
        activeThread={data.activeThread}
        activeThreadShell={data.activeThreadShell}
        hasParentPanel={parentPanel !== undefined}
        shouldUsePlanSidebarSheet={panelState.shouldUsePlanSidebarSheet}
        workspaceLayoutElement={workspaceLayoutElement}
        panelAnimationsActive={panelState.panelAnimationsActive}
        panelAnimationDurationMs={panelState.panelAnimationDurationMs}
        onCloseSheet={workspace.rightPanelActions.closePreviewPanelStable}
        rightPanelOpen={panelState.rightPanelOpen}
        keybindings={workspace.keybindings}
        getShortcutContext={runs.getShortcutContextStable}
        effectiveRightPanelMaximized={panelState.effectiveRightPanelMaximized}
        rightPanelMaximized={panelState.rightPanelMaximized}
        onToggleRightPanelMaximized={workspace.rightPanelActions.toggleRightPanelMaximizedStable}
        panelToggleControlProps={panelToggleControlProps}
        inlineRightPanelOwnsTitleBar={panelState.inlineRightPanelOwnsTitleBar}
        splitManagedHeader={splitManagedHeader}
        paneToolbarTarget={paneToolbarTarget}
        isMobile={isMobile}
        terminalOpen={Boolean(terminalUiState.terminalOpen)}
        splitPane={splitPane}
        renderedRightPanelSurfaces={panelState.renderedRightPanelSurfaces}
        renderedRightPanelSurface={panelState.renderedRightPanelSurface}
        activeRightPanelSurfaceId={panelState.activeRightPanelSurface?.id ?? null}
        pendingFileSurfaceIds={panelState.pendingFileSurfaceIds}
        activePreviewState={panelState.activePreviewState}
        resolvePreviewRuntimeTabId={panelState.resolvePreviewRuntimeTabId}
        activeTerminalLabelsById={workspace.activeTerminalLabelsById}
        onActivate={workspace.rightPanelActions.activateRightPanelSurfaceStable}
        onCloseSurface={workspace.rightPanelSurfaceClose.closeSurface}
        onOpenInMainView={runs.openSurfaceInMainView}
        onCloseOtherSurfaces={workspace.rightPanelSurfaceClose.closeOtherSurfaces}
        onCloseSurfacesToRight={workspace.rightPanelSurfaceClose.closeSurfacesToRight}
        onCloseAllSurfaces={workspace.rightPanelSurfaceClose.closeAllSurfaces}
        onMoveSurface={workspace.rightPanelActions.moveRightPanelSurfaceStable}
        onCopyFilePath={workspace.rightPanelActions.copyRightPanelFilePathStable}
        onAddBrowser={() => workspace.rightPanelActions.createBrowserSurface()}
        onAddBrowserInProfile={workspace.rightPanelActions.createBrowserSurfaceStable}
        onDuplicateBrowser={workspace.rightPanelActions.duplicateBrowserSurfaceStable}
        onAddTerminal={workspace.terminalActions.addTerminalSurfaceStable}
        onAddDiff={workspace.rightPanelActions.addDiffSurfaceStable}
        onAddFiles={workspace.rightPanelActions.addFilesSurfaceStable}
        onAddPullRequest={workspace.rightPanelActions.addPullRequestSurfaceStable}
        onAddPullRequests={workspace.rightPanelActions.addPullRequestsSurfaceStable}
        onAddDevice={workspace.rightPanelActions.addDeviceSurfaceStable}
        onAddSideChat={runs.sideChatsOffered ? runs.openSideChatStable : undefined}
        browserAvailable={panelState.browserAvailable}
        canOperatePreview={panelState.canOperatePreview}
        hasActiveProject={data.activeProject !== null}
        canOperateTerminal={canOperateTerminal}
        isServerThread={data.isServerThread}
        diffAvailable={workspace.diffAvailable}
        pullRequestSurfaceAvailable={workspace.pullRequestSurfaceAvailable}
        linkedItemsSurfaceAvailable={workspace.linkedItemsSurfaceAvailable}
        sideChatAvailable={runs.sideChat.available}
        sideChatDisabledReason={runs.sideChatDisabledReason}
        composerDraftTarget={composerDraftTarget}
        configuredPreviewUrls={workspace.configuredPreviewUrls}
        workspaceMutationId={workspace.workspaceMutationId}
        workspaceRevision={workspace.workspaceRevision.revision}
        onSendAnnotation={runs.sendPreviewAnnotationStable}
        sideChatParentPanel={sideChatParentPanel}
        terminalLaunchContext={workspace.activeTerminalLaunchContext ?? null}
        onAddTerminalContext={workspace.terminalActions.addTerminalContextToDraftStable}
        onSplitTerminal={workspace.terminalActions.splitPanelTerminalStable}
        onSplitTerminalVertical={workspace.terminalActions.splitPanelTerminalVerticalStable}
        onActiveTerminalChange={workspace.terminalActions.activatePanelTerminalStable}
        onCloseTerminal={workspace.terminalActions.closePanelTerminalStable}
        splitShortcutLabel={workspace.splitTerminalShortcutLabel ?? undefined}
        splitVerticalShortcutLabel={workspace.splitTerminalVerticalShortcutLabel ?? undefined}
        newShortcutLabel={workspace.newTerminalShortcutLabel ?? undefined}
        closeShortcutLabel={workspace.closeTerminalShortcutLabel ?? undefined}
        pullRequestsCapabilityKnown={workspace.pullRequestsCapabilityKnown}
        supportsPullRequests={workspace.supportsPullRequests}
        visiblePullRequests={workspace.visiblePullRequests}
        linkedThreadPullRequest={workspace.linkedThreadPullRequest}
        pullRequestsSurfaceAvailable={workspace.pullRequestsSurfaceAvailable}
        visiblePullRequestCount={workspace.visiblePullRequestCount}
        issuesSupported={
          data.serverConfig?.environment.capabilities.issues === true && data.settings.issuesEnabled
        }
        activeProject={data.activeProject ?? null}
        activeWorkspaceRoot={workspace.activeWorkspaceRoot}
        availableEditors={workspace.availableEditors}
        onOpenFile={workspace.rightPanelActions.openFileSurfaceStable}
        onFilePendingChange={panelState.handleFilePendingChangeStable}
      />

      <ChatViewRootDialogs
        hasParentPanel={parentPanel !== undefined}
        keepAliveHidden={keepAliveHidden}
        embedded={embedded}
        isHiddenThread={isHiddenThread}
        routeThreadKey={routeThreadKey}
        routeThreadRef={routeThreadRef}
        activeThreadKey={data.activeThreadKey}
        activeThreadRef={data.activeThreadRef}
        environmentId={environmentId}
        activeThreadWorktreePath={workspace.activeThreadWorktreePath}
        serverProjection={serverProjection}
        deviceState={workspace.deviceState}
        onConfirmRevert={runs.timelineRewind.onConfirmRevertStable}
      />
    </div>
  );

  return (
    <FileMetadataThreadProvider
      threadRef={data.activeThreadRef}
      cwd={workspace.activeWorkspaceRoot}
      checkpoints={serverProjection?.checkpoints}
      checkpointScopes={serverProjection?.checkpointScopes}
    >
      {content}
    </FileMetadataThreadProvider>
  );
}
