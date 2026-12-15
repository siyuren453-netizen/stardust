import { deriveThreadCheckpointSummaries } from "@t3tools/client-runtime/state/thread-checkpoints";
import { repositoryFilePath, turnChanges } from "@t3tools/client-runtime/state/thread-repositories";
import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { refreshEnvironmentLimits } from "../usage/usageLimitsRefresh";
import { ThreadHeader, type ThreadHeaderProps } from "./ThreadHeader";
import { ThreadBotActions, useThreadBotActions } from "../assistants/ThreadBotActions";
import { assistantAvatarPreset } from "../../custom/assistantProfiles";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import { localizeReasoningEffortLabel } from "@t3tools/client-runtime/state/thread-execution";
import { Sheet } from "../../components/ui/Sheet";
import type { RecentPhotoItem } from "../../lib/recentPhotos";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useMemo } from "react";
import { ChildThreadApprovals } from "./ChildThreadApprovals";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { useOpenThreadInspector } from "./thread-inspector-navigation";
import { useSidebarWorkspaceTabs } from "../layout/workspace/useSystemWorkspaceTabBar";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Dialog from "../../components/ui/Dialog";
import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { mobilePreferencesAtom } from "../../state/preferences";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import { createThreadVisitTracker } from "@t3tools/client-runtime/state/thread-visits";
import { useChildThreadInputs, useThreadReportedModelSelection } from "../../state/entities";
import { UsageLimitRecoveryCard } from "./UsageLimitRecoveryCard";
import {
  StackActions,
  useFocusEffect,
  useIsFocused,
  useNavigation,
} from "@react-navigation/native";
import {
  effectiveSnoozed,
  threadWokeAt,
  isThreadWokeUnseen,
  snoozeWakeLabel,
} from "@t3tools/client-runtime/state/thread-settled";
import type { WorktreeSetupCardProps } from "./worktree-setup-card";
import type { ComposerTextPaste } from "../../native/T3ComposerEditor.types";
import { type EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { HandoffEndpoints } from "@t3tools/client-runtime/handoff";
import { queuedRunEditBlockedReason } from "@t3tools/client-runtime/queued-run-edit";
import {
  childThreadInputsTitle,
  type CodexFeedbackSubmission,
} from "@t3tools/client-runtime/state/threads";
import { useKeyboardScrollToEnd } from "@legendapp/list/keyboard";
import { resolveProviderSkillsForCwd } from "@t3tools/client-runtime/providerSkills";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { NativeLayoutObserver } from "../../native/NativeLayoutObserver";
import {
  deriveBottomControlInsets,
  deriveContentSideInsets,
  type NativeLayoutMetrics,
} from "../../lib/reserved-regions";
import type {
  EnvironmentId,
  RuntimeRequestId,
  ScopedThreadRef,
  ServerConfig as T3ServerConfig,
  UsageLimitsReport,
  RunId,
} from "@t3tools/contracts";
import {
  appendCodexArtifactTemplateUsePrompt,
  type CodexArtifactTemplate,
} from "@t3tools/shared/codexArtifactTemplates";
import {
  declinePendingApprovals,
  sendApprovalFeedback,
  type ApprovalResponder,
  type ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import { useAppActive } from "../../lib/appState";
import { useDeadlinePassed } from "../../lib/clock";
import {
  BACKGROUND_WORK_STOP_RETRY_AFTER_MS,
  type BackgroundWorkStopRequest,
  canResumeThread,
  deriveResumableRunId,
  deriveThreadStructureRuntime,
  isBackgroundWorkStopPending,
  limitRecoveryOwnsSnooze,
  presentPendingBackgroundWork,
  presentProviderGoal,
} from "@t3tools/client-runtime/state/thread-execution";
import { filterNonSubagentBackgroundTasks } from "@t3tools/client-runtime/state/thread-subagent-rows";
import {
  formatModelSelectionEffort,
  type ProviderSubagentStatus,
} from "@t3tools/client-runtime/state/thread-execution";
import {
  findModelForOptions,
  formatModelChoiceLabel,
  resolveSelectableModel,
} from "@t3tools/shared/model";
import { collectProviderUsageLimits } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import {
  AuthOrchestrationOperateScope,
  AuthTerminalOperateScope,
  AuthTerminalReadScope,
  MessageId,
  PHONE_LOCAL_ENV_ID,
  PROVIDER_DISPLAY_NAMES,
  defaultInstanceIdForDriver,
  isProviderDriverKind,
  isProviderNativeSubagentThread,
  type ModelSelection,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import {
  normalizeProviderAccentColor,
  resolveProviderInstanceDisplayName,
  shouldShowInstanceBadge,
} from "@t3tools/client-runtime/state/provider-instance-display";
import type { ThreadFailureActionKind } from "@t3tools/shared/failureDiagnostics";
import {
  CHATGPT_USAGE_LIMIT_CODE,
  CHATGPT_WORKSPACE_USAGE_LIMIT_CODE,
} from "@t3tools/shared/usageLimits";
import { uuidv4 } from "../../lib/uuid";
import { selectThreadModel } from "../../state/thread-model-selection";
import type { ExistingThreadSettingsRouteParams } from "./ThreadSettingsSheet";
import type { QueuedRunEdit } from "../../state/queued-run-edit";
import type { FollowUpBehavior } from "../../lib/followUpBehavior";
import type { ActiveTurnComposerAction } from "@t3tools/client-runtime/state/composer-dispatch";
import * as Haptics from "expo-haptics";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Menu } from "../../components/ui/Menu";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { m } from "../../i18n/messages";
import {
  AppState,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from "react-native";
import {
  KeyboardController,
  KeyboardStickyView,
  useKeyboardState,
  useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller";
import Animated, {
  Easing,
  FadeInDown,
  FadeOut,
  ReduceMotion,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useBarOverlap, useContentTopInset } from "../../components/ui/useBarInset";
import {
  useWorkspaceContentWidth,
  WorkspaceSettledContentWidthContext,
  useWorkspaceSettledContentWidth,
} from "../layout/workspace-content-width";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { useDeviceType, useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";
import type { ComposerEditorHandle } from "../../components/ComposerEditor";
import type { StatusTone } from "../../components/StatusPill";
import {
  captureComposerDraftInsertion,
  getComposerDraftSnapshot,
  setFreshSessionPending,
  insertComposerDraftText,
} from "../../state/use-composer-drafts";
import { assistantCitationDraftWithinLimit } from "../../lib/composerContext";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import type { AssistantCitation } from "@t3tools/contracts";
import { RenderErrorBoundary, RenderFailureView } from "../../components/RenderErrorBoundary";
import {
  ANDROID_READING_MAX_WIDTH,
  CHAT_CONTENT_MAX_WIDTH,
  type LayoutVariant,
} from "../../lib/layout";
import { editPendingThreadMessage } from "../../state/edit-pending-thread-message";
import { threadQueuedRuns } from "./threadQueueControlPresentation";
import { environmentCatalog } from "../../connection/catalog";
import { useThreadDevicePreviewCount } from "../../state/device";
import { ThreadBrowserFloat } from "../browser/ThreadBrowserFloat";
import { useThreadServerBrowserTabCount } from "../../state/preview";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  finishThreadMessageJump,
  pendingThreadMessageJump,
  requestThreadMessageJump,
  subscribeThreadMessageJump,
} from "./threadMessageJump";
import {
  clearThreadComposerError,
  threadComposerErrorsAtom,
} from "../../state/thread-composer-error";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
} from "../../state/threads";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadStreamHaptics } from "./threadStreamHaptics";
import { useAtomCommand } from "../../state/use-atom-command";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentScopeDenied } from "../../state/session";
import type { PendingUserInputDraftAnswer } from "@t3tools/client-runtime/state/pending-user-input";
import type { RunStopPresentation } from "@t3tools/client-runtime/state/thread-execution";
import type {
  PendingApproval,
  PendingUserInput,
  ThreadFeedEntry,
  ThreadFeedLatestRun,
  ThreadFeedMessage,
} from "../../lib/threadActivity";
import { PendingApprovalCard } from "./PendingApprovalCard";
import type {
  ThreadChangeFileEntry,
  ThreadChangesSummaryCardProps,
} from "./ThreadChangesSummaryCard";
import {
  formatCompactEffortLabel,
  formatCompactModelShortName,
  ThreadFloatingHeader,
} from "./ThreadFloatingHeader";
import { isChineseLocale } from "../../custom/codexQuotaPool";
import { ThreadQuotaBar, ThreadQuotaSheet } from "../../custom/ThreadQuotaBar";
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import { buildMobileMachineContext, resolveSingleMachineLabel } from "../../lib/machineLabels";
import { useEnvironments } from "../../state/environments";
import { ComposerErrorNotice } from "./ComposerErrorNotice";
import { ManagedRuntimeModeNotice } from "./ManagedRuntimeModeNotice";
import { FreshSessionNotice } from "./FreshSessionNotice";
import { ComposerFeedback } from "./ComposerFeedback";
import { ComposerUsageLimits } from "./ComposerUsageLimits";
import { PendingUserInputCard } from "./PendingUserInputCard";
import { ProviderSubagentBar } from "./ProviderSubagentBar";
import { ThreadCreationFailedCard } from "./ThreadCreationFailedCard";
import {
  FLOATING_WORKING_CONTROL_COVERAGE,
  FloatingWorkingControl,
} from "./floating-working-control";
import {
  connectionFloatingStatus,
  type FloatingStatusAction,
  type FloatingWorkingStatus,
} from "./floating-working-status";
import type { ThreadStatusLineModel } from "./thread-context-divider";
import {
  derivePendingUserInputMaxHeight,
  ESTIMATED_KEYBOARD_HEIGHT,
  USER_INPUT_TOGGLE_DURATION_MS,
} from "./pendingUserInputLayout";
import { useComposerBottomInset } from "../../components/ComposerSurface";
import {
  COMPOSER_COLLAPSED_CHROME,
  ThreadComposer,
  type ThreadComposerProps,
} from "./ThreadComposer";
import { ComposerPopoverHost } from "./ComposerPopoverHost";
import { RainyWindowBackground } from "./RainyWindowBackground";
import { ProviderIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { formatMobileModelDisplayName } from "../../lib/modelOptions";
import { useQuietThreadStructure } from "../../state/use-thread-detail";
import { CodexQuotaSwitchNoticeBanner } from "../../custom/CodexQuotaSwitchNoticeBanner";
import { ActiveWaitsBanner } from "../../custom/ActiveWaitsBanner";
import { BuildProgressBanner } from "../../custom/BuildProgressBanner";
import {
  buildMobileFailureRetryTurnInput,
  findMobileRetrySourceUserMessage,
  formatMobileFallbackModelLabel,
  resolveMobileFallbackModelCandidate,
} from "../../custom/FailureDiagnosticCard";
import { HeavyLoadQueueBanner } from "../../custom/HeavyLoadQueueBanner";
import {
  appendQuickPromptToDraft,
  ContextUsagePill,
  ConversationOutlineSheet,
  deriveMobileContextLiquidState,
  extractConversationOutlineItems,
  extractMobileThreadFailure,
  FailureDiagnosticCard,
  ModelFallbackBanner,
  QuickPromptsSheet,
} from "../../custom";
import { ThreadFeed, type ThreadFeedHistoryControls } from "./ThreadFeed";
import { resolveThreadFeedOverlayCoverage } from "./thread-feed-item-size";
import { WorkspaceMutationIdProvider } from "./WorkspaceMutationIdProvider";
import { useThreadAllSubagents } from "./ThreadAgentsSheet";
import { ThreadSubagentsBar, useThreadSubagentsController } from "./ThreadSubagentsBar";
import { ComposerQueuedEditBanner } from "./ComposerQueuedEdit";
import { ThreadGuestShareBar } from "./ThreadGuestShareBar";
import { ThreadSideChatsRow } from "./ThreadSideChatsRow";
import type { ThreadContentPresentation } from "./threadContentPresentation";
import { resolveThreadFeedSubmissionAnchor } from "./thread-feed-scroll-position";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import { useGlobalVoiceInput } from "../voice-input/VoiceInputProvider";
import type { OrchestrationV2ProviderSession } from "@t3tools/contracts";
import { voiceInputBlocksSubmission } from "@t3tools/client-runtime/voice-input";

export interface ThreadDetailScreenProps {
  readonly draftMode?: {
    /** viewportHeight excludes the composer so draft chrome can resize it without feedback. */
    readonly content: (
      headerInset: number,
      bottomInset: number,
      viewportHeight: number,
    ) => React.ReactNode;
    readonly controls: (
      viewportHeight: number,
      quickPromptsAction?: { readonly onPress: () => void },
    ) => React.ReactNode;
    readonly editorRef: React.RefObject<ComposerEditorHandle | null>;
    readonly sendBlockedReason: string | null;
    readonly setSelectedModelKey: NonNullable<ThreadComposerProps["onSelectDraftModel"]>;
    readonly setSelectedModelOptions: NonNullable<ThreadComposerProps["onUpdateDraftModelOptions"]>;
    readonly interactionLocked: boolean;
  };
  readonly worktreeSetup?: WorktreeSetupCardProps | null;
  readonly canOperateThread: boolean;
  readonly selectedThread: EnvironmentThreadShell;
  /** Use this for detail reads; it stays null until queued creation reaches the server. */
  readonly selectedThreadDetailRef: ScopedThreadRef | null;
  readonly contentPresentation: ThreadContentPresentation;
  readonly screenTone: StatusTone;
  readonly connectionError: string | null;
  readonly environmentLabel: string | null;
  readonly feedbackSubmissions: ReadonlyArray<CodexFeedbackSubmission>;
  readonly onDismissFeedback: (id: MessageId) => void;
  readonly selectedThreadFeed: ReadonlyArray<ThreadFeedEntry>;
  readonly pendingHandoff?: HandoffEndpoints | null;
  readonly activityRun: ThreadFeedLatestRun | null;
  readonly activeWorkStartedAt: string | null;
  readonly runlessWorkActive?: boolean;
  readonly providerSubagentStatus?: ProviderSubagentStatus | null;
  readonly extensionStatuses?: NonNullable<OrchestrationV2ProviderSession["extensionStatuses"]>;
  readonly isCompacting: boolean;
  /** Set while the next send compacts the thread first. */
  readonly compactBeforeSend?: ThreadComposerProps["compactBeforeSend"];
  readonly creationState:
    | {
        readonly kind: "preparing";
        readonly preparingWorktree: boolean;
        readonly serverOwned: boolean;
      }
    | { readonly kind: "failed"; readonly reason: string; readonly onEditTask: () => void }
    | null;
  readonly activePendingApproval: PendingApproval | null;
  readonly activePendingApprovals: ReadonlyArray<PendingApproval>;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly activePendingUserInput: PendingUserInput | null;
  readonly activePendingUserInputDrafts: Record<string, PendingUserInputDraftAnswer>;
  readonly activePendingUserInputAnswers: Record<string, string | ReadonlyArray<string>> | null;
  readonly respondingUserInputId: RuntimeRequestId | null;
  readonly connectionStateLabel: EnvironmentConnectionPhase;
  readonly historyControls?: ThreadFeedHistoryControls;
  readonly activeThreadBusy: boolean;
  readonly canStopThread: boolean;
  readonly queuedRunEdit: QueuedRunEdit | null;
  readonly composerDraftKey: string | null;
  readonly followUpBehavior: FollowUpBehavior;
  readonly canSteerActiveTurn: boolean;
  readonly isSavingQueuedEdit: boolean;
  readonly onCancelQueuedRunEdit: () => void;
  readonly onRemoveQueuedEditAttachment: (attachmentId: string) => void;
  readonly environmentId: EnvironmentId;
  readonly projectWorkspaceRoot: string | null;
  readonly threadCwd: string | null;
  readonly selectedThreadOutboxCount: number;
  readonly serverQueueCount: number;
  readonly queuedMessages: ReadonlyArray<QueuedThreadMessage>;
  readonly dispatchingMessageId: MessageId | null;
  readonly serverConfig: T3ServerConfig | null;
  readonly layoutVariant?: LayoutVariant;
  readonly usesAutomaticContentInsets?: boolean;
  readonly onHeaderMaterialVisibilityChange?: (visible: boolean) => void;
  readonly onOpenConnectionEditor: () => void;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onPickDraftMedia: () => Promise<void>;
  readonly onPickDraftVideos?: () => Promise<void>;
  readonly onAttachRecentPhotos?: (items: ReadonlyArray<RecentPhotoItem>) => Promise<void>;
  readonly onTakeDraftPhoto?: () => Promise<void>;
  readonly onPickDraftFiles: () => Promise<void>;
  readonly onNativePasteImages: (uris: ReadonlyArray<string>) => Promise<boolean>;
  readonly onNativePasteText: (paste: ComposerTextPaste) => Promise<void>;
  readonly onRemoveDraftImage: (imageId: string) => void;
  readonly onStopThread: () => void;
  /** Present while the thread's queue is held. */
  readonly onResumeQueue: (() => Promise<void>) | null;
  readonly offersSideChat: boolean;
  readonly onSendMessage: (
    followUp?: ActiveTurnComposerAction,
    beforeDispatch?: (
      text: string,
      hasAttachmentsOrContext: boolean,
    ) => Promise<boolean | "responded">,
    onWillEnqueue?: () => void,
  ) => Promise<MessageId | null>;
  /** Queues a standalone text command, such as `/goal clear`, without touching the draft. */
  readonly onSendCommand: (text: string) => Promise<MessageId | null>;
  readonly onReconnectEnvironment: () => void;
  readonly canSwitchThreadProvider: boolean;
  readonly onRespondToApproval: ApprovalResponder;
  readonly onSelectUserInputOption: (
    requestId: RuntimeRequestId,
    question: ThreadUserInputQuestion,
    value: string,
  ) => void;
  readonly onChangeUserInputCustomAnswer: (
    requestId: RuntimeRequestId,
    questionId: string,
    customAnswer: string,
  ) => void;
  readonly onSubmitUserInput: () => Promise<unknown>;
  readonly onDismissUserInput: () => Promise<unknown>;
  readonly iosHeader?: ThreadHeaderProps | undefined;
  readonly onOpenGitInspector?: (() => void) | undefined;
  readonly onOpenFilesInspector?: (() => void) | undefined;
  readonly showContent?: boolean;
}

// iOS questions overlay the controls; Android questions stack with child approvals.
const ComposerPanels = Platform.OS === "android" ? Animated.ScrollView : Animated.View;

/**
 * Hands the feed the screen width measured for a native column; elsewhere keeps the inherited one.
 * Always the same element, so the feed below is not remounted when the width arrives.
 */
function ColumnWidth(props: { readonly width: number | null; readonly children: React.ReactNode }) {
  const inherited = useWorkspaceSettledContentWidth();
  return (
    <WorkspaceSettledContentWidthContext value={props.width ?? inherited}>
      {props.children}
    </WorkspaceSettledContentWidthContext>
  );
}
const USAGE_LIMITS_PANEL_GAP = 12;
const FEED_END_GAP = 12;
const USAGE_LIMITS_PANEL_MIN_HEIGHT = 44;

const USER_INPUT_TOGGLE_TIMING = {
  duration: USER_INPUT_TOGGLE_DURATION_MS,
  easing: Easing.out(Easing.cubic),
};

// A scheduled wake can happen without a newer server update, so the tracker
// is told when one takes effect. The shell's updatedAt ticks while a run
// streams; the tracker follows it outside React.
const wakeAwareVisitShell = Atom.family((key: string) => {
  const ref = parseThreadKey(key);
  return Atom.make((get) => {
    const shell = get(environmentThreadShells.threadShellAtom(ref));
    if (shell === null) return null;
    const nowMs = Date.now();
    const wokeAt = threadWokeAt(shell, { now: new Date(nowMs).toISOString() });
    const wakeAtMs = shell.snoozedUntil == null ? NaN : Date.parse(shell.snoozedUntil);
    if (wokeAt === null && wakeAtMs > nowMs) {
      const timer = setTimeout(
        () => get.refreshSelf(),
        Math.min(wakeAtMs - nowMs + 50, 2_147_483_647),
      );
      get.addFinalizer(() => clearTimeout(timer));
    }
    return { ...shell, wokeAt };
  }).pipe(Atom.withLabel(`mobile-thread-visit-shell:${key}`));
});

const threadVisitTracker = createThreadVisitTracker({
  threadShellAtom: (ref) => wakeAwareVisitShell(threadKey(ref)),
  sessionGenerationAtom: environmentCatalog.sessionGenerationAtom,
  visit: threadEnvironment.visit,
});

// Past the composer's 180 ms height animation.
const COMPOSER_HEIGHT_SETTLE_MS = 220;
const NO_RUN_STOP_ATOM = Atom.make<RunStopPresentation | null>(null).pipe(
  Atom.withLabel("mobile-thread-run-stop:empty"),
);

// Anchors, the submitted message, follow state and pending scrolls belong to
// one thread, so the body remounts when the thread changes.
export function ThreadDetailScreen(props: ThreadDetailScreenProps) {
  const [statusRequests, setStatusRequests] = useState<
    Record<string, BackgroundWorkStopRequest | undefined>
  >({});
  return (
    <ThreadDetailBody
      key={scopedThreadKey(props.environmentId, props.selectedThread.id)}
      {...props}
      statusRequests={statusRequests}
      setStatusRequests={setStatusRequests}
    />
  );
}

function ThreadDetailBody(
  props: ThreadDetailScreenProps & {
    statusRequests: Record<string, BackgroundWorkStopRequest | undefined>;
    setStatusRequests: React.Dispatch<
      React.SetStateAction<Record<string, BackgroundWorkStopRequest | undefined>>
    >;
  },
) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  const messages = useMessages();
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const deviceType = useDeviceType();
  const workspace = useWorkspaceTabs();
  const sidebarSearchActive =
    deviceType === "duo-unfolded" &&
    workspace?.state.tabs[workspace.state.selectedTab].searchMode === "active";
  // Keep the last input owner through keyboard dismissal, so closing sidebar
  // search cannot briefly lift the composer into the keyboard's closing frame.
  const [composerOwnsKeyboard, setComposerOwnsKeyboard] = useState(false);
  if (sidebarSearchActive && composerOwnsKeyboard) setComposerOwnsKeyboard(false);
  const navigation = useNavigation();
  const isFocused = useIsFocused();
  const appActive = useAppActive();
  const isScreenActive = isFocused && appActive;
  const openLinkedThread = useOpenLinkedThread();
  const openInspector = useOpenThreadInspector();
  const { session: voiceInputSession } = useGlobalVoiceInput();
  const reportedModelSelection = useThreadReportedModelSelection(props.selectedThreadDetailRef);
  const devicePreviewCount = useThreadDevicePreviewCount(
    props.environmentId,
    props.selectedThread.id,
  );
  const openDevicePreview = () => {
    Keyboard.dismiss();
    if (
      openInspector(
        { environmentId: props.environmentId, threadId: props.selectedThread.id },
        { type: "device", environmentId: props.environmentId, threadId: props.selectedThread.id },
      )
    )
      return;
    navigation.navigate("ThreadDevicePreview", {
      environmentId: props.environmentId,
      threadId: props.selectedThread.id,
    });
  };
  const serverBrowserEnabled =
    !props.draftMode && props.serverConfig?.environment.capabilities.serverBrowser === true;
  const browserTabCount = useThreadServerBrowserTabCount({
    environmentId: props.environmentId,
    threadId: props.selectedThread.id,
    enabled: serverBrowserEnabled,
  });
  const openBrowserPreview = (tabId?: string) => {
    Keyboard.dismiss();
    navigation.navigate("ThreadBrowserPreview", {
      environmentId: props.environmentId,
      threadId: props.selectedThread.id,
      ...(tabId === undefined ? {} : { tabId }),
    });
  };
  const isKeyboardVisible = useKeyboardState((state) => state.isVisible);
  const liveKeyboardHeight = useKeyboardState((state) => state.height);
  // Android can lose IME hide callbacks on backgrounding. Quarantine translation on resume unless focused input retained its keyboard.
  const [keyboardStateSuspect, setKeyboardStateSuspect] = useState(false);
  const ownedInputFocusedRef = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to AppState on Android to mark keyboard state suspect when the app resumes
  useEffect(() => {
    if (Platform.OS !== "android") {
      return;
    }
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        setKeyboardStateSuspect(!ownedInputFocusedRef.current);
      }
    });
    return () => {
      subscription.remove();
    };
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the suspect flag whenever the native keyboard reports a visibility or height change
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Any native keyboard report clears the suspect flag set when the app resumed.
    setKeyboardStateSuspect(false);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Any keyboard visibility or height report clears the suspect flag set when the app resumed.
  }, [isKeyboardVisible, liveKeyboardHeight]);
  const handleOwnedInputFocusChange = (focused: boolean) => {
    ownedInputFocusedRef.current = focused;
    if (focused) {
      if (deviceType === "duo-folded" || deviceType === "duo-unfolded")
        setComposerOwnsKeyboard(true);
      setKeyboardStateSuspect(false);
    }
  };
  const windowHeight = useWindowDimensions().height;
  const navigationHeaderHeight = useBarOverlap();
  const contentTopInset = useContentTopInset();
  const bannerTopInset = props.usesAutomaticContentInsets
    ? navigationHeaderHeight
    : contentTopInset;
  const [screenMetrics, setScreenMetrics] = useState<NativeLayoutMetrics | null>(null);
  const columnMetrics = useNativeColumnLayoutMetrics();
  const nativeMetrics = usesNativeWorkspaceColumns ? columnMetrics : screenMetrics;
  const controlInsets = deriveBottomControlInsets(nativeMetrics);
  const selectedThreadKey = scopedThreadKey(props.environmentId, props.selectedThread.id);
  const childThreadInputs = useChildThreadInputs({
    environmentId: props.environmentId,
    threadId: props.selectedThread.id,
  });
  const composerError = useAtomValue(threadComposerErrorsAtom)[selectedThreadKey]?.message ?? null;
  const preferences = useAtomValue(mobilePreferencesAtom);
  const toolCallVisibility = AsyncResult.isSuccess(preferences)
    ? (preferences.value.toolCallVisibility ?? "showAll")
    : "showAll";
  const allSubagents = useThreadAllSubagents(
    props.draftMode
      ? null
      : { environmentId: props.environmentId, threadId: props.selectedThread.id },
  );
  const defaultComposerEditorRef = useRef<ComposerEditorHandle>(null);
  const composerEditorRef = props.draftMode?.editorRef ?? defaultComposerEditorRef;
  const isProviderSubagent = isProviderNativeSubagentThread(props.selectedThread.source);
  const editingRunId = props.queuedRunEdit?.runId ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the composer editor on the next animation frame when a queued run edit starts
  useEffect(() => {
    if (editingRunId === null) return;
    const frame = requestAnimationFrame(() => composerEditorRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [editingRunId, composerEditorRef]);
  const listRef = useRef<LegendListRef>(null);
  const feedTouchStartRef = useRef<{ pageX: number; pageY: number } | null>(null);
  const suppressedFeedTouchAtRef = useRef(0);
  // Aborted when this thread's body unmounts, so async work started for it
  // stops touching a list or composer that now shows another thread.
  // Aborted when the screen hides or unmounts; a hidden Activity pane keeps its state but re-runs
  // effects when shown, so each show arms a fresh scope.
  const threadScope = useRef(new AbortController());
  const [composerHeight, setComposerHeight] = useState<number | null>(null);
  // The composer animates its height and reports a layout every frame. The feed follows those
  // frames on the UI thread through onComposerLayout; this is only an estimate, so committing
  // each frame would re-render the whole screen for the length of the animation.
  const composerHeightSettle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleComposerHeightChange = (height: number) => {
    setComposerHeight((current) => current ?? height);
    if (composerHeightSettle.current !== null) clearTimeout(composerHeightSettle.current);
    composerHeightSettle.current = setTimeout(() => {
      composerHeightSettle.current = null;
      setComposerHeight(height);
    }, COMPOSER_HEIGHT_SETTLE_MS);
  };
  const [anchorMessageId, setAnchorMessageId] = useState<MessageId | null>(null);
  const [isAtEnd, setIsAtEnd] = useState(true);
  const [sendingWithKeyboard, setSendingWithKeyboard] = useState(false);
  if (sendingWithKeyboard && !isKeyboardVisible) setSendingWithKeyboard(false);
  const hasSidebarTabBar = useSidebarWorkspaceTabs() === "picker";
  const composerBottomInset = useComposerBottomInset();
  const composerKeyboardOffset = composerBottomInset;
  const contentPresentationKind = props.contentPresentation.kind;
  const interruptThreadTurn = useAtomCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const unsnoozeThread = useAtomCommand(threadEnvironment.unsnooze, { reportFailure: false });
  const unsettleThread = useAtomCommand(threadEnvironment.unsettle, { reportFailure: false });
  const canTriageThread = !useEnvironmentScopeDenied(
    props.environmentId,
    AuthOrchestrationOperateScope,
  );
  const updateMetadata = useAtomCommand(threadEnvironment.updateMetadata, { reportFailure: false });
  const visitThread = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  const startThreadTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const terminalReadDenied = useEnvironmentScopeDenied(props.environmentId, AuthTerminalReadScope);
  const terminalOperateDenied = useEnvironmentScopeDenied(
    props.environmentId,
    AuthTerminalOperateScope,
  );
  const canOpenTerminalLogs =
    !props.draftMode && props.threadCwd !== null && (!terminalReadDenied || !terminalOperateDenied);
  const anyRunStop = useAtomValue(
    props.selectedThreadDetailRef === null
      ? NO_RUN_STOP_ATOM
      : environmentThreadDetails.runStopAtom(props.selectedThreadDetailRef),
  );
  // A background Stop matters only while that work is still pending.
  const runStop =
    anyRunStop?.background && props.selectedThread.pendingBackgroundTasks.length === 0
      ? null
      : anyRunStop;
  const forceStopThread = useAtomCommand(orchestrationEnvironment.forceStopThread, {
    reportFailure: false,
  });
  const canForceStop =
    useAtomValue(orchestrationEnvironment.forceStopThread.permissionAtom(props.environmentId)) &&
    props.serverConfig?.environment.capabilities.threadForceStop === true;
  const [forceStoppingKey, setForceStoppingKey] = useState<string | null>(null);
  // The run that ignored Stop, so a confirmation left open cannot hit a newer run.
  const forceStop = async (runId: RunId | undefined) => {
    const threadKey = selectedThreadKey;
    setForceStoppingKey(threadKey);
    const result = await forceStopThread({
      environmentId: props.environmentId,
      input:
        runId === undefined
          ? { threadId: props.selectedThread.id }
          : { threadId: props.selectedThread.id, runId },
    });
    setForceStoppingKey((current) => (current === threadKey ? null : current));
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) Dialog.alert(gt("Could not force stop the agent"));
      return;
    }
    const others = result.value.sharedWithThreadIds.length;
    if (result.value.outcome === "releasing") {
      Dialog.alert(gt("Turn stopped; the agent is still shutting down"));
    }
    if (result.value.outcome === "shared") {
      Dialog.alert(
        gt("Turn stopped; the agent process kept running"),
        gt(
          "{count, plural, =0 {It is shared with other working threads. Stop those to free it.} one {It is shared with {count} working thread. Stop that thread to free it.} other {It is shared with {count} working threads. Stop those to free it.}}",
          { count: others },
        ),
      );
    }
  };
  const statusRequest = props.statusRequests[selectedThreadKey] ?? null;
  const statusPending = isBackgroundWorkStopPending(
    statusRequest,
    selectedThreadKey,
    props.selectedThread.pendingBackgroundTasks,
    useDeadlinePassed(statusRequest?.retryAt ?? null),
  );
  const [lifecycleNow, setLifecycleNow] = useState(() => new Date().toISOString());
  useFocusEffect(
    useCallback(() => {
      if (!isScreenActive) return;
      setLifecycleNow(new Date().toISOString());
      const timer = setInterval(() => setLifecycleNow(new Date().toISOString()), 60_000);
      return () => clearInterval(timer);
    }, [isScreenActive]),
  );
  const configLoaded = props.serverConfig !== null;
  const snoozed = configLoaded && effectiveSnoozed(props.selectedThread, { now: lifecycleNow });
  const snoozedUntil = props.selectedThread.snoozedUntil;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- arms a timer that refreshes the lifecycle clock when the thread's snooze expires
  useEffect(() => {
    if (!isScreenActive || !snoozed || snoozedUntil === null) return;
    const timer = setTimeout(
      () => setLifecycleNow(new Date().toISOString()),
      Math.min(Math.max(0, Date.parse(snoozedUntil) - Date.now()) + 50, 2_147_483_647),
    );
    return () => clearTimeout(timer);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Re-arm if timer clamping fires before the wake time.
  }, [isScreenActive, snoozed, snoozedUntil, lifecycleNow]);
  // The usage-limit recovery card shows this snooze and its Wake now.
  const lifecycleSnoozed =
    snoozed &&
    !limitRecoveryOwnsSnooze({
      runId:
        props.selectedThread.runtime?.status === "failed" &&
        props.selectedThread.runtime.lastErrorClass === "usage_limit"
          ? props.selectedThread.latestRun?.runId
          : null,
      resetAt: props.selectedThread.runtime?.usageLimitResetAt,
      recovery: props.selectedThread.limitRecovery,
      snoozedUntil,
    });
  const settled = configLoaded && props.selectedThread.settledOverride === "settled";
  const wokeAt = configLoaded ? threadWokeAt(props.selectedThread, { now: lifecycleNow }) : null;
  const woke = isThreadWokeUnseen({
    wokeAt,
    settled,
    lastVisitedAt: props.selectedThread.lastVisitedAt,
    latestRunCompletedAt: props.selectedThread.latestRun?.completedAt ?? null,
  });
  const runStatusAction = async (action: "stop" | "wake" | "unsettle" | "dismiss") => {
    const permitted =
      action === "wake" || action === "unsettle" ? canTriageThread : props.canOperateThread;
    if (statusPending || !permitted) return;
    const request: BackgroundWorkStopRequest = {
      threadKey: selectedThreadKey,
      taskIds:
        action === "stop"
          ? props.selectedThread.pendingBackgroundTasks.map((task) => task.taskId)
          : [],
      retryAt: null,
    };
    props.setStatusRequests((current) => ({ ...current, [request.threadKey]: request }));
    const target = {
      environmentId: props.environmentId,
      input: { threadId: props.selectedThread.id },
    };
    const recovery = props.selectedThread.limitRecovery;
    const recoveryOwnsSnooze =
      recovery?.snooze === true &&
      recovery.runId === props.selectedThread.latestRun?.runId &&
      snoozedUntil !== null &&
      Date.parse(snoozedUntil) === Date.parse(recovery.resetAt);
    const result =
      action === "stop"
        ? await interruptThreadTurn(target)
        : action === "wake"
          ? recoveryOwnsSnooze
            ? await updateMetadata({
                ...target,
                input: {
                  ...target.input,
                  limitRecovery: {
                    runId: recovery.runId,
                    resetAt: recovery.resetAt,
                    snooze: false,
                  },
                },
              })
            : await unsnoozeThread({ ...target, input: { ...target.input, reason: "user" } })
          : action === "unsettle"
            ? await unsettleThread({ ...target, input: { ...target.input, reason: "user" } })
            : await visitThread({
                ...target,
                input: { ...target.input, visitedAt: wokeAt ?? lifecycleNow },
              });
    props.setStatusRequests((current) =>
      current[request.threadKey] !== request
        ? current
        : {
            ...current,
            [request.threadKey]:
              action === "stop" && result._tag !== "Failure"
                ? { ...request, retryAt: Date.now() + BACKGROUND_WORK_STOP_RETRY_AFTER_MS }
                : undefined,
          },
    );
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        gt("Could not update thread"),
        errorDisplayMessage(error, m) ?? gt("Try again."),
      );
    }
  };
  const [goalCommandPending, setGoalCommandPending] = useState(false);
  const runGoalCommand = async (command: string) => {
    if (goalCommandPending || !props.canOperateThread) return;
    setGoalCommandPending(true);
    // No `finally`: React Compiler cannot lower it.
    try {
      await props.onSendCommand(command);
    } catch (error) {
      Dialog.alert(
        gt("Could not update goal"),
        error instanceof Error ? error.message : gt("Try again."),
      );
    }
    setGoalCommandPending(false);
  };
  const pendingBackgroundWork = presentPendingBackgroundWork(
    filterNonSubagentBackgroundTasks(props.selectedThread.pendingBackgroundTasks),
    messages,
  );
  const extensionStatus = props.extensionStatuses?.length
    ? {
        label: `Pi · ${props.extensionStatuses.map((status) => status.text).join(" · ")}`,
        onPress: () =>
          Dialog.alert("Pi", props.extensionStatuses?.map((status) => status.text).join("\n\n")),
      }
    : null;
  const backgroundLine = ((): ThreadStatusLineModel | null => {
    if (pendingBackgroundWork === null || contentPresentationKind !== "ready") return null;
    return {
      key: "background",
      icon: pendingBackgroundWork.waiting ? "person.2" : "terminal",
      label: pendingBackgroundWork.title,
      accessibilityLabel: `${pendingBackgroundWork.title}: ${pendingBackgroundWork.items
        .map((item) => item.label)
        .join(", ")}`,
      onOpen: () => {
        Keyboard.dismiss();
        navigation.navigate("ThreadBackgroundWork", {
          environmentId: props.environmentId,
          threadId: props.selectedThread.id,
        });
      },
      action: {
        label: statusPending ? gt("Stopping...") : gt("Stop", { $context: "verb, button" }),
        accessibilityLabel: gt("Stop background work"),
        disabled: !props.canOperateThread || statusPending,
        onPress: () => void runStatusAction("stop"),
      },
    };
  })();
  const lifecycleLine = ((): ThreadStatusLineModel | null => {
    if (contentPresentationKind !== "ready" || !(lifecycleSnoozed || settled || woke)) return null;
    const actionLabel = lifecycleSnoozed
      ? gt("Wake now")
      : settled
        ? gt("Un-settle", { $context: "verb, thread action" })
        : gt("Dismiss");
    const wake =
      lifecycleSnoozed &&
      snoozedUntil !== null &&
      Date.parse(snoozedUntil) > Date.parse(lifecycleNow)
        ? snoozeWakeLabel(snoozedUntil, { now: lifecycleNow }, messages)
        : null;
    return {
      key: "lifecycle",
      icon: settled && !lifecycleSnoozed ? "checkmark.circle" : "alarm",
      label: lifecycleSnoozed
        ? wake === null
          ? gt("Snoozed", { $context: "thread state" })
          : gt("Snoozed, {time} left", { time: wake })
        : settled
          ? gt("Settled", { $context: "thread state" })
          : gt("Woke from snooze"),
      action: {
        label: statusPending
          ? lifecycleSnoozed
            ? gt("Waking...")
            : settled
              ? gt("Un-settling...")
              : gt("Dismissing...")
          : actionLabel,
        accessibilityLabel: actionLabel,
        disabled:
          !(lifecycleSnoozed || settled ? canTriageThread : props.canOperateThread) ||
          statusPending,
        onPress: () =>
          void runStatusAction(lifecycleSnoozed ? "wake" : settled ? "unsettle" : "dismiss"),
      },
    };
  })();
  const statusLines = [backgroundLine, lifecycleLine].filter((line) => line !== null);
  const floatingStatus = ((): FloatingWorkingStatus | null => {
    const connectionStatus = connectionFloatingStatus(
      {
        connectionError: props.connectionError,
        connectionState: props.connectionStateLabel,
        environmentLabel: props.environmentLabel,
        onReconnect: props.onReconnectEnvironment,
      },
      messages,
    );
    if (connectionStatus !== null && !props.draftMode) {
      return connectionStatus;
    }
    // Before the request check: an agent stuck on an approval may also ignore Stop.
    if (runStop !== null && contentPresentationKind === "ready") {
      const unresponsive = runStop.state === "unresponsive";
      return {
        kind: "stop",
        unresponsive,
        label: unresponsive ? gt("Not responding to Stop") : gt("Stopping…"),
        action:
          unresponsive && canForceStop
            ? {
                label:
                  forceStoppingKey === selectedThreadKey
                    ? gt("Force stopping...")
                    : gt("Force stop"),
                accessibilityLabel: gt("Force stop the agent"),
                disabled: forceStoppingKey === selectedThreadKey,
                onPress: () =>
                  Dialog.confirm({
                    title: gt("Force stop the agent?"),
                    message: gt(
                      "It has not answered Stop. Force stop ends the turn and kills the agent's processes, unless other working threads share them.",
                    ),
                    confirmText: gt("Force stop"),
                    destructive: true,
                    onConfirm: () => void forceStop(runStop.runId),
                  }),
              }
            : null,
      };
    }
    if (props.activePendingApproval !== null || props.activePendingUserInput !== null) {
      return null;
    }
    if (props.creationState?.kind === "preparing") {
      // The feed shows worktree setup in place, so only a plain start needs the pill.
      if (props.worktreeSetup || props.creationState.preparingWorktree) return null;
      return { kind: "preparing", label: gt("Starting…") };
    }
    if (props.creationState?.kind === "failed") {
      return null;
    }
    const childInput = childThreadInputs[0];
    if (childInput && contentPresentationKind === "ready") {
      return {
        kind: "child-input",
        label: childThreadInputsTitle(childThreadInputs, messages),
        accessibilityLabel: childInput.hasPendingApprovals
          ? gt("Open approval from {title}", { title: childInput.title })
          : gt("Open question from {title}", { title: childInput.title }),
        onPress: () => {
          Keyboard.dismiss();
          openLinkedThread({ environmentId: childInput.environmentId, threadId: childInput.id });
        },
      };
    }
    if (props.selectedThread.goal !== null && contentPresentationKind === "ready") {
      const goal = presentProviderGoal(props.selectedThread.goal, false, messages);
      const goalDriver = props.serverConfig?.providers.find(
        (provider) => provider.instanceId === props.selectedThread.modelSelection.instanceId,
      )?.driver;
      const goalAction = (
        label: string,
        accessibilityLabel: string,
        command: string,
      ): FloatingStatusAction => ({
        label,
        accessibilityLabel,
        disabled: !props.canOperateThread || goalCommandPending,
        onPress: () => void runGoalCommand(command),
      });
      // The server rejects Antigravity goal controls and Claude resume. Resume would stop
      // unrelated work, so it waits for the thread to go idle.
      const goalActions =
        goalDriver === "antigravity"
          ? []
          : [
              ...(goal.canResume && goalDriver !== "claudeAgent" && !props.activeThreadBusy
                ? [goalAction(gt("Resume"), gt("Resume goal"), "/goal resume")]
                : []),
              goalAction(gt("Clear"), gt("Clear goal"), "/goal clear"),
            ];
      return {
        kind: "goal",
        label: goal.title,
        accessibilityLabel: `${goal.title}: ${goal.objective}`,
        actions: goalActions,
      };
    }
    if (extensionStatus !== null && contentPresentationKind === "ready") {
      return { kind: "extension", ...extensionStatus };
    }
    return null;
  })();
  const showWorkingControl = floatingStatus !== null;
  const showQueueControl = !props.draftMode && props.serverQueueCount > 0;
  const showFallbackAgents =
    !props.draftMode &&
    allSubagents.totalCount > 0 &&
    Boolean(props.activePendingApproval || props.activePendingUserInput || isProviderSubagent);
  const showFloatingStatus =
    showWorkingControl ||
    devicePreviewCount > 0 ||
    browserTabCount > 0 ||
    showQueueControl ||
    showFallbackAgents;
  const selectedThreadFeed = props.selectedThreadFeed;
  const steps = useMemo(
    () =>
      selectedThreadFeed.flatMap((entry) =>
        entry.type === "activity-group" ? entry.activities : [],
      ),
    [selectedThreadFeed],
  );
  const stepCount = steps.length;
  // A palette message result opens the thread at that message: earlier
  // history loads until the message is in the feed, which then scrolls to it.
  const jumpMessageId = useSyncExternalStore(subscribeThreadMessageJump, () =>
    pendingThreadMessageJump(selectedThreadKey),
  );
  const jumpMessageLoaded =
    jumpMessageId !== null &&
    selectedThreadFeed.some((entry) => entry.type === "message" && entry.id === jumpMessageId);
  const historyForJump = props.historyControls;
  // History down to the message in one request; another page if it is not
  // there yet.
  const loadEarlierForJump = useEffectEvent(() => {
    if (jumpMessageId !== null) historyForJump?.onLoadThrough(jumpMessageId);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- requests earlier history from the server until the jump target message loads, or ends the jump
  useEffect(() => {
    if (jumpMessageId === null || jumpMessageLoaded || contentPresentationKind !== "ready") return;
    if (historyForJump?.loading) return;
    if (!historyForJump?.hasMoreHistory || historyForJump.error !== null) {
      finishThreadMessageJump(selectedThreadKey);
      return;
    }
    loadEarlierForJump();
  }, [
    contentPresentationKind,
    historyForJump?.error,
    historyForJump?.hasMoreHistory,
    historyForJump?.loading,
    jumpMessageId,
    jumpMessageLoaded,
    selectedThreadKey,
  ]);
  // A queued-run edit, question or approval owns the composer, and its send carries no fresh session.
  const freshSessionAvailable =
    !props.draftMode &&
    props.canOperateThread &&
    props.queuedRunEdit === null &&
    props.activePendingApproval === null &&
    props.activePendingUserInput === null &&
    props.selectedThread.latestRun != null &&
    props.serverConfig?.environment.capabilities.freshContext === true;
  const hasCompactableConversation =
    selectedThreadFeed.some(
      (entry) =>
        entry.type === "message" &&
        entry.message.role === "user" &&
        ((entry.message.attachments?.length ?? 0) > 0 ||
          entry.message.text.trim().toLowerCase() !== "/compact"),
    ) ||
    (props.historyControls?.hasMoreHistory === true &&
      props.selectedThread.latestUserMessageAt !== null);
  const composerOverlapHeight =
    composerHeight ??
    COMPOSER_COLLAPSED_CHROME +
      (!isProviderSubagent && (deviceType === "pad" || hasSidebarTabBar) ? 14 : 0) +
      composerBottomInset;
  // The last collapse toggle; it only applies to the request it was made on.
  const [userInputToggle, setUserInputToggle] = useState<{
    readonly requestId: RuntimeRequestId;
    readonly collapsed: boolean;
  } | null>(null);
  const activeUserInputRequestId = props.activePendingUserInput?.requestId ?? null;
  const questionInFlow = Platform.OS === "android" && activeUserInputRequestId !== null;
  const composerSlotHidden =
    activeUserInputRequestId !== null || props.creationState?.kind === "failed";
  const pendingMessageEditBlocked =
    queuedRunEditBlockedReason(
      { openQuestionCount: activeUserInputRequestId === null ? 0 : 1 },
      messages,
    ) !== null;
  const [usageLimitsPanel, setUsageLimitsPanel] = useState<{
    readonly key: string;
    readonly threadKey: string;
    readonly now: number;
  } | null>(null);
  // Approval/question identity invalidates quota: answering on any client resumes spending.
  const usageLimitsKey = [
    selectedThreadKey,
    props.selectedThread.modelSelection.instanceId,
    props.selectedThread.latestRun?.runId ?? "",
    props.activePendingApproval?.requestId ?? props.activePendingUserInput?.requestId ?? "",
  ].join(":");
  if (usageLimitsPanel !== null && usageLimitsPanel.key !== usageLimitsKey) {
    setUsageLimitsPanel(null);
  }
  const usageLimitsReport =
    usageLimitsPanel !== null && usageLimitsPanel.key === usageLimitsKey
      ? collectProviderUsageLimits(
          props.selectedThread.modelSelection.instanceId,
          props.serverConfig?.providers ?? [],
          props.serverConfig?.usageLimitSources ?? [],
          usageLimitsPanel.now,
          props.selectedThread.modelSelection.model,
        )
      : null;
  const showUsageLimits = (report: UsageLimitsReport | null) =>
    setUsageLimitsPanel(
      report === null
        ? null
        : {
            key: usageLimitsKey,
            threadKey: selectedThreadKey,
            now: Date.parse(report.createdAt),
          },
    );
  const dismissUsageLimits = () => setUsageLimitsPanel(null);
  // Late sends clear only their originating thread's limits panel.
  const clearUsageLimitsFor = (threadKey: string) =>
    setUsageLimitsPanel((current) =>
      current !== null && current.threadKey === threadKey ? null : current,
    );
  const userInputToggled =
    userInputToggle !== null && userInputToggle.requestId === activeUserInputRequestId;
  const userInputCollapsed = userInputToggled && userInputToggle.collapsed;
  // A height React sets from keyboard state lags the sticky translation by a Yoga pass and
  // flashes over the nav header on the way up, so the usage panel reserves the keyboard instead.
  const [lastKnownKeyboardHeight, setLastKnownKeyboardHeight] = useState(0);
  if (liveKeyboardHeight > 0 && liveKeyboardHeight !== lastKnownKeyboardHeight) {
    setLastKnownKeyboardHeight(liveKeyboardHeight);
  }
  const reservedKeyboardHeight =
    lastKnownKeyboardHeight > 0 ? lastKnownKeyboardHeight : ESTIMATED_KEYBOARD_HEIGHT;
  // Waiting for a visibility render misses the first keyboard frames.
  const keyboardStickyEnabled =
    Platform.OS === "ios"
      ? deviceType !== "duo-unfolded" || (composerOwnsKeyboard && !sidebarSearchActive)
      : !keyboardStateSuspect;
  const estimatedOverlayHeight = composerOverlapHeight;
  const contentInsetEndAdjustment = useSharedValue(estimatedOverlayHeight);
  const onComposerLayout = useCallback(
    (event: LayoutChangeEvent) => {
      // The composer already animates its measured height on each layout.
      contentInsetEndAdjustment.set(event.nativeEvent.layout.height);
    },
    [contentInsetEndAdjustment],
  );
  // Android lays the screen out below its opaque header and reports a zero
  // header height, so the window height overstates the room by the header.
  const [screenHeight, setScreenHeight] = useState<number | null>(null);
  const [screenWidth, setScreenWidth] = useState<number | null>(null);
  const handleScreenLayout = (event: LayoutChangeEvent) => {
    setScreenHeight(event.nativeEvent.layout.height);
    const width = Math.round(event.nativeEvent.layout.width);
    setScreenWidth((current) =>
      current !== null && Math.abs(current - width) <= 1 ? current : width,
    );
  };
  const screenAreaHeight = screenHeight ?? windowHeight;
  const draftViewportHeight = screenAreaHeight - navigationHeaderHeight - liveKeyboardHeight;
  // The question card reads the keyboard frame on the UI thread, in the same frame the sticky
  // view translates, so it gets the full height while the keyboard is closed and never crosses
  // the header while the keyboard moves.
  const { height: keyboardTranslation } = useReanimatedKeyboardAnimation();
  const pendingUserInputMaxHeight = useDerivedValue(() =>
    derivePendingUserInputMaxHeight({
      windowHeight: screenAreaHeight,
      keyboardHeight: keyboardStickyEnabled ? -keyboardTranslation.value : 0,
      navigationHeaderHeight,
      // An in-flow question shares the room above it with the floating control.
      composerOverlapHeight:
        composerBottomInset +
        (questionInFlow && showFloatingStatus ? FLOATING_WORKING_CONTROL_COVERAGE : 0),
    }),
  );
  // A question pads itself clear of the bottom inset, below the card's own height limit.
  const questionBottomInset = activeUserInputRequestId !== null ? composerBottomInset : 0;
  const composerPanelsHeightStyle = useAnimatedStyle(() => ({
    maxHeight: pendingUserInputMaxHeight.value + questionBottomInset,
    flexGrow: 0,
  }));
  // Questions overlay the composer on iOS; an approval sits above it, so it gives up its height.
  const approvalHeightStyle = useAnimatedStyle(() => ({
    maxHeight: derivePendingUserInputMaxHeight({
      windowHeight: screenAreaHeight,
      keyboardHeight: keyboardStickyEnabled ? -keyboardTranslation.value : 0,
      navigationHeaderHeight,
      composerOverlapHeight,
    }),
    flexGrow: 0,
  }));
  // The usage panel stacks with the composer and any approval card, so it gets
  // whatever room they leave below the header. Measured only while it is open
  // so typing in the composer does not re-render the screen.
  const usageLimitsOpen = usageLimitsReport !== null && activeUserInputRequestId === null;
  const [usageLimitsLayout, setUsageLimitsLayout] = useState({ overlay: 0, panel: 0 });
  const handleComposerOverlayLayout = (event: LayoutChangeEvent) => {
    if (!questionInFlow) onComposerLayout(event);
    if (!usageLimitsOpen) return;
    const overlay = event.nativeEvent.layout.height;
    setUsageLimitsLayout((current) =>
      current.overlay === overlay ? current : { ...current, overlay },
    );
  };
  const handleUsageLimitsLayout = (event: LayoutChangeEvent) => {
    const panel = event.nativeEvent.layout.height;
    setUsageLimitsLayout((current) => (current.panel === panel ? current : { ...current, panel }));
  };
  const overlayBesideUsageLimits =
    usageLimitsLayout.overlay > 0
      ? usageLimitsLayout.overlay - usageLimitsLayout.panel
      : composerOverlapHeight;
  // The floor keeps the close row on screen when the stack below leaves no room at all.
  const usageLimitsMaxHeight = Math.max(
    USAGE_LIMITS_PANEL_MIN_HEIGHT,
    Math.min(
      Math.round(screenAreaHeight * 0.4),
      screenAreaHeight -
        navigationHeaderHeight -
        reservedKeyboardHeight -
        overlayBesideUsageLimits -
        USAGE_LIMITS_PANEL_GAP * 2,
    ),
  );
  // A toggle animates the card; a new request starts expanded at once.
  const userInputMotion = !userInputToggled
    ? "fresh"
    : userInputCollapsed
      ? "collapsed"
      : "expanded";
  const userInputCardProgress = useDerivedValue<number>(
    () =>
      userInputMotion === "fresh"
        ? 1
        : withTiming(userInputMotion === "collapsed" ? 0 : 1, USER_INPUT_TOGGLE_TIMING),
    [userInputMotion],
  );
  // Collapsing the inset is instant: the sinking card still covers the strip
  // being revealed, and animating the inset downward drifted the short-content
  // end anchor.
  const userInputInsetProgress = useDerivedValue<number>(() => {
    if (userInputMotion === "collapsed") return 0;
    return userInputMotion === "fresh" ? 1 : withTiming(1, USER_INPUT_TOGGLE_TIMING);
  }, [userInputMotion]);
  const userInputCardCoverage = useSharedValue(0);
  // The control already sits above every panel row, so it lifts only by how far the iOS card rises past the top of the panels.
  const userInputPanelsTop = useSharedValue(0);
  const userInputCardTop = useSharedValue(0);
  const composerPopoverHeight = useSharedValue(0);
  const { freeze, scrollMessageToEnd } = useKeyboardScrollToEnd({ listRef });
  const reduceMotion = useReducedMotion();
  const floatingCoverageTarget = resolveThreadFeedOverlayCoverage({
    showFloatingStatus,
    floatingStatusCoverage: FLOATING_WORKING_CONTROL_COVERAGE,
    showStepsButton: false,
  });
  const floatingControlCoverage = useDerivedValue(
    () => withTiming(floatingCoverageTarget, { duration: 180, reduceMotion: ReduceMotion.System }),
    [floatingCoverageTarget],
  );
  const userInputCoverageApplies = Platform.OS === "ios" && activeUserInputRequestId !== null;
  const questionStatusSpace = useAnimatedStyle(() => ({ height: floatingControlCoverage.value }));
  const combinedContentInsetEndAdjustment = useSharedValue(estimatedOverlayHeight);
  useAnimatedReaction(
    () =>
      questionInFlow
        ? 0
        : contentInsetEndAdjustment.value +
          // The feed's last row keeps a gap above the composer; the status row grows from it.
          Math.max(FEED_END_GAP, floatingControlCoverage.value) +
          (userInputCoverageApplies
            ? userInputInsetProgress.value * userInputCardCoverage.value
            : 0),
    (value) => {
      combinedContentInsetEndAdjustment.set(value);
    },
    [questionInFlow, userInputCoverageApplies],
  );
  const composerPopoverLift = useDerivedValue(() =>
    withTiming(
      !composerSlotHidden && composerPopoverHeight.value > 0 ? composerPopoverHeight.value + 8 : 0,
      { duration: 180, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System },
    ),
  );
  const floatingControlLift = useDerivedValue(
    () =>
      Math.max(
        userInputCoverageApplies
          ? userInputCardProgress.value * userInputCardCoverage.value -
              userInputPanelsTop.value -
              userInputCardTop.value
          : 0,
        composerPopoverLift.value,
      ),
    [userInputCoverageApplies],
  );
  // A jump this thread never reached lets go when it closes.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- aborts the thread scope, clears its timers and ends a pending message jump when the thread changes
  useEffect(() => {
    if (threadScope.current.signal.aborted) threadScope.current = new AbortController();
    const scope = threadScope.current;
    return () => {
      scope.abort();
      if (composerHeightSettle.current !== null) clearTimeout(composerHeightSettle.current);
      finishThreadMessageJump(selectedThreadKey);
    };
  }, [selectedThreadKey]);
  const handleToggleUserInputCollapsed = () => {
    if (activeUserInputRequestId === null) {
      return;
    }
    if (userInputCollapsed) {
      setUserInputToggle({ requestId: activeUserInputRequestId, collapsed: false });
    } else {
      Keyboard.dismiss();
      setUserInputToggle({ requestId: activeUserInputRequestId, collapsed: true });
    }
  };
  const showContent = props.showContent ?? true;
  // Showing the thread counts as viewing it, before its live shell arrives too.
  useAtomMount(
    threadVisitTracker(
      showContent && !props.draftMode
        ? { environmentId: props.environmentId, threadId: props.selectedThread.id }
        : null,
    ),
  );
  const layoutVariant = props.layoutVariant ?? "compact";
  const isSplitLayout = layoutVariant !== "compact";
  const contentMaxWidth =
    Platform.OS === "android"
      ? ANDROID_READING_MAX_WIDTH
      : isSplitLayout
        ? CHAT_CONTENT_MAX_WIDTH
        : undefined;
  const providerSubagentProvider = props.serverConfig?.providers.find(
    (provider) => provider.instanceId === props.selectedThread.modelSelection.instanceId,
  );
  const providerSubagentModelSlug = providerSubagentProvider
    ? resolveSelectableModel(
        providerSubagentProvider.driver,
        props.selectedThread.modelSelection.model,
        providerSubagentProvider.models,
      )
    : null;
  const providerSubagentCatalogModel = providerSubagentProvider?.models.find(
    (model) => model.slug === providerSubagentModelSlug,
  );
  const workspaceContentWidth = useWorkspaceContentWidth();
  // Clearing animated width can retain the unfolded width after Android resumes folded.
  const composerWidthStyle = useAnimatedStyle(() =>
    isSplitLayout && workspaceContentWidth !== null
      ? {
          width: Math.max(
            0,
            workspaceContentWidth.value - controlInsets.left - controlInsets.right,
          ),
          right: undefined,
        }
      : { width: "auto", right: controlInsets.right },
  );
  // A native column resizes the screen before JS hears of it. The feed and the composer take the
  // measured width in one render, so they change size together rather than the composer first.
  const columnWidth = usesNativeWorkspaceColumns && isSplitLayout ? screenWidth : null;
  const columnComposerWidthStyle =
    columnWidth === null
      ? null
      : { width: Math.max(0, columnWidth - controlInsets.left - controlInsets.right) };
  const selectedInstanceId = props.selectedThread.modelSelection.instanceId;
  useAtomMount(threadStreamHaptics(props.selectedThreadDetailRef));
  const selectedProviderSkills = (() => {
    const provider = props.serverConfig?.providers.find(
      (candidate) => candidate.instanceId === selectedInstanceId,
    );
    return provider
      ? resolveProviderSkillsForCwd(provider, props.threadCwd ?? props.projectWorkspaceRoot)
      : [];
  })();

  const currentPendingApprovals = () =>
    props.selectedThreadDetailRef === null
      ? []
      : (appAtomRegistry.get(
          environmentThreadDetails.pendingRequestsAtom(props.selectedThreadDetailRef),
        )?.approvals ?? []);
  const handleSendMessage = async (
    followUp?: ActiveTurnComposerAction,
    stillSendable?: () => boolean,
  ) => {
    const scope = threadScope.current.signal;
    const targetThreadKey = selectedThreadKey;
    const hasUserMessage = selectedThreadFeed.some(
      (entry) => entry.type === "message" && entry.message.role === "user",
    );
    // Runs only once the send path has validated the draft and is about to deliver it, so an
    // empty submit, a queued-message edit, or `/feedback` leaves approvals alone.
    const approvalsToDecline = props.activePendingApprovals;
    const declineBeforeDispatch =
      approvalsToDecline.length > 0 && props.activePendingUserInput === null
        ? async (text: string, hasAttachmentsOrContext: boolean) => {
            if (scope.aborted || stillSendable?.() === false || props.respondingApprovalId !== null)
              return false;
            const feedbackTarget = approvalsToDecline[0];
            if (feedbackTarget?.supportsFeedback) {
              if (hasAttachmentsOrContext) {
                Dialog.alert(
                  gt("Approval feedback"),
                  gt("Send approval feedback without attachments or added context."),
                );
                return false;
              }
              return (await sendApprovalFeedback(feedbackTarget, text, props.onRespondToApproval))
                ? ("responded" as const)
                : false;
            }
            return (
              props.respondingApprovalId === null &&
              (await declinePendingApprovals(approvalsToDecline, props.onRespondToApproval)) &&
              !scope.aborted &&
              // A draft edited or pasted into during the decline isn't what the user sent.
              stillSendable?.() !== false &&
              // An approval that arrived during the decline would block the redirect; the draft
              // stays so the next send declines it too.
              !currentPendingApprovals().some(
                (approval) =>
                  !approvalsToDecline.some((declined) => declined.requestId === approval.requestId),
              )
            );
          }
        : undefined;
    let dismissingKeyboard = false;
    const messageId = await props.onSendMessage(followUp, declineBeforeDispatch, () => {
      if (
        scope.aborted ||
        Platform.OS !== "ios" ||
        !hasUserMessage ||
        !KeyboardController.isVisible()
      )
        return;
      setSendingWithKeyboard(true);
      dismissingKeyboard = true;
    });
    if (messageId === null || scope.aborted) {
      return messageId;
    }

    clearUsageLimitsFor(targetThreadKey);

    const nextAnchorMessageId = resolveThreadFeedSubmissionAnchor({
      currentAnchorMessageId: anchorMessageId,
      submittedMessageId: messageId,
      hasStartedTurn: props.selectedThread.latestRun !== null,
      hasUserMessage,
      queuedMessageCount: props.selectedThreadOutboxCount,
      deliveryDeferred: props.connectionStateLabel !== "connected",
    });
    setAnchorMessageId(nextAnchorMessageId);
    if (!dismissingKeyboard) composerEditorRef.current?.blur();
    const followSubmission =
      contentPresentationKind === "ready" &&
      (dismissingKeyboard || nextAnchorMessageId === messageId);
    if (dismissingKeyboard || followSubmission) {
      // Commit the optimistic row before UIKit chooses the closing scroll offset.
      requestAnimationFrame(() => {
        if (scope.aborted) return;
        // Scrolling freezes the keyboard inset, so wait until dismissal has removed it.
        void KeyboardController.dismiss()
          .then(() => {
            if (!followSubmission || scope.aborted) return;
            return scrollMessageToEnd({ animated: !reduceMotion, closeKeyboard: false });
          })
          .catch(() => {
            if (!scope.aborted) freeze.set(false);
          });
      });
    }
    return messageId;
  };

  const handleEditPendingMessage = async (message: QueuedThreadMessage) => {
    if (pendingMessageEditBlocked) return;
    const scope = threadScope.current.signal;
    const edited = await settlePromise(() => editPendingThreadMessage(message));
    if (AsyncResult.isFailure(edited)) {
      const error = squashAtomCommandFailure(edited);
      Dialog.alert(
        gt("Could not edit message"),
        errorDisplayMessage(error, m) ?? gt("Please try again."),
      );
      return;
    }
    if (
      edited.value &&
      !scope.aborted &&
      selectedThreadKey === scopedThreadKey(message.environmentId, message.threadId)
    ) {
      composerEditorRef.current?.focus();
    }
  };

  const collapseComposer = () => {
    composerEditorRef.current?.blur();
  };

  const canCiteAssistantText =
    props.composerDraftKey !== null &&
    !isProviderSubagent &&
    !composerSlotHidden &&
    !props.isSavingQueuedEdit &&
    !props.draftMode?.interactionLocked &&
    !(
      voiceInputSession.ownerKey === props.composerDraftKey &&
      voiceInputBlocksSubmission(voiceInputSession.controller.currentState)
    );
  const handleCiteAssistantText = (citation: AssistantCitation) => {
    if (!canCiteAssistantText || props.composerDraftKey === null) return;
    const target = captureComposerDraftInsertion(props.composerDraftKey);
    const prefix = target.start > 0 && !/\s/.test(target.text[target.start - 1]!) ? " " : "";
    const value = `${prefix}${serializeAssistantCitation(citation)} `;
    const text = target.text.slice(0, target.start) + value + target.text.slice(target.end);
    if (!assistantCitationDraftWithinLimit(text)) {
      Dialog.alert(
        gt("Could not add quote"),
        gt(
          "This quote would make the message too long to send. Shorten the draft or select less text.",
        ),
      );
      return;
    }
    insertComposerDraftText(props.composerDraftKey, value, target);
    composerEditorRef.current?.focus();
  };

  const handleUseArtifactTemplate = (template: CodexArtifactTemplate) => {
    const draftMessage =
      props.composerDraftKey === null ? "" : getComposerDraftSnapshot(props.composerDraftKey).text;
    const nextDraft = appendCodexArtifactTemplateUsePrompt(draftMessage, template);
    if (nextDraft !== draftMessage) props.onChangeDraftMessage(nextDraft);
    requestAnimationFrame(() => {
      composerEditorRef.current?.focus();
      composerEditorRef.current?.setSelection({ start: nextDraft.length, end: nextDraft.length });
    });
  };

  const handleScrollToEnd = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    void scrollMessageToEnd({ animated: !reduceMotion, closeKeyboard: false }).catch(() => {
      freeze.set(false);
    });
  };

  const showScrollToEndButton = !props.draftMode && contentPresentationKind === "ready" && !isAtEnd;
  const { themeAppearance, themeId, themeVariables } = useAppearancePreferences();
  const isDarkMode = themeAppearance === "dark";
  const isRainyWindow = themeId === "rainy-window";
  const depthTokens = getGlimmerDepthTokens(themeAppearance, themeVariables);
  const isPhoneLocalSession = String(props.environmentId) === PHONE_LOCAL_ENV_ID;
  const [quickPromptsOpen, setQuickPromptsOpen] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [quotaOpen, setQuotaOpen] = useState(false);
  const assistantActions = useThreadBotActions(props.draftMode ? null : props.selectedThread);
  const [stepsSheetTarget, setStepsSheetTarget] = useState<
    { readonly kind: "all" } | { readonly kind: "run"; readonly runId: RunId } | null
  >(null);
  const [retryingAssistantReply, setRetryingAssistantReply] = useState(false);
  const [topOverlayLayout, setTopOverlayLayout] = useState<{
    readonly threadKey: string;
    readonly height: number;
  }>({ threadKey: selectedThreadKey, height: 0 });
  const usesFloatingThreadHeader = Platform.OS === "android" && !isSplitLayout;
  const topOverlayCoversTop = usesFloatingThreadHeader && !props.draftMode && !isProviderSubagent;
  const measuredTopOverlayHeight =
    topOverlayLayout.threadKey === selectedThreadKey ? topOverlayLayout.height : 0;
  const topOverlayInset = measuredTopOverlayHeight;
  const openAgents = () => {
    Keyboard.dismiss();
    navigation.navigate("ThreadAgents", {
      environmentId: props.environmentId,
      threadId: props.selectedThread.id,
    });
  };
  const quietThreadStructure = useQuietThreadStructure(props.selectedThreadDetailRef);
  const backgroundWorkRunIsLive =
    (props.activeThreadBusy && props.selectedThread.runtime?.status !== "waiting") ||
    props.connectionStateLabel === "connecting";
  const subagentsController = useThreadSubagentsController({
    environmentId: props.environmentId,
    threadId: props.selectedThread.id,
    subagents: props.draftMode ? [] : allSubagents.subagents,
    runs: quietThreadStructure?.projection?.runs,
    turnItems: quietThreadStructure?.projection?.turnItems,
    pendingBackgroundTasks: props.draftMode
      ? undefined
      : props.selectedThread.pendingBackgroundTasks,
    runIsLive: backgroundWorkRunIsLive,
    canOperateThread: props.canOperateThread,
    isStoppingBackgroundWork: statusPending,
    onStopBackgroundWork: () => runStatusAction("stop"),
    providers: props.serverConfig?.providers,
    serverSettings: props.serverConfig?.settings,
  });
  const contextLiquidState = deriveMobileContextLiquidState(quietThreadStructure?.projection);
  const [dismissedFailureKey, setDismissedFailureKey] = useState<string | null>(null);
  const [diagnosticBusyAction, setDiagnosticBusyAction] = useState<ThreadFailureActionKind | null>(
    null,
  );
  const mobileUsageLimitCode = props.selectedThread.runtime?.lastErrorCode;
  const mobileChatGptLimit =
    mobileUsageLimitCode === CHATGPT_WORKSPACE_USAGE_LIMIT_CODE ||
    mobileUsageLimitCode === CHATGPT_USAGE_LIMIT_CODE;
  const usageLimitCardActive =
    props.selectedThread.runtime?.status === "failed" &&
    (props.selectedThread.runtime.lastErrorClass === "usage_limit" || mobileChatGptLimit) &&
    Boolean(props.selectedThread.latestRun?.runId);
  const recoveryRunId = usageLimitCardActive ? props.selectedThread.latestRun?.runId : null;
  const feedWithRecovery = recoveryRunId
    ? selectedThreadFeed.flatMap((entry) => {
        if (entry.type !== "activity-group" || entry.runId !== recoveryRunId) return [entry];
        const activities = entry.activities.filter((activity) => {
          const item = activity.projectedItem.item;
          return (
            item.type !== "error" ||
            item.status !== "failed" ||
            (item.failure.class !== "usage_limit" &&
              item.failure.code !== CHATGPT_WORKSPACE_USAGE_LIMIT_CODE &&
              item.failure.code !== CHATGPT_USAGE_LIMIT_CODE)
          );
        });
        return activities.length === 0 ? [] : [{ ...entry, activities }];
      })
    : selectedThreadFeed;
  const activeMobileFailure =
    props.draftMode || usageLimitCardActive
      ? null
      : extractMobileThreadFailure({
          runtime: props.selectedThread.runtime,
        });
  const activeMobileFailureKey =
    activeMobileFailure === null
      ? null
      : `${selectedThreadKey}:${props.selectedThread.latestRun?.runId ?? ""}:${activeMobileFailure.errorMessage}`;
  const showFailureDiagnosticCard =
    activeMobileFailure !== null && activeMobileFailureKey !== dismissedFailureKey;
  const mobileProjection = quietThreadStructure?.projection ?? null;
  const mobileRuntime =
    props.selectedThread.runtime ??
    (mobileProjection ? deriveThreadStructureRuntime(mobileProjection) : null);
  const mobileResumableRunId = mobileProjection
    ? deriveResumableRunId(mobileProjection, mobileRuntime)
    : null;
  const canResumeMobileRun =
    mobileProjection !== null &&
    mobileResumableRunId !== null &&
    canResumeThread(mobileProjection, mobileResumableRunId, false);
  const resolvedFallbackModel = resolveMobileFallbackModelCandidate({
    currentModelSelection: props.selectedThread.modelSelection,
    providers: props.serverConfig?.providers,
    modelFallbackChains: props.serverConfig?.settings?.modelFallbackChains,
    providerFallbackChains: props.serverConfig?.settings?.providerFallbackChains,
    failure: activeMobileFailure,
  });
  const fallbackModelCandidate =
    resolvedFallbackModel === null
      ? null
      : {
          ...resolvedFallbackModel,
          label:
            formatMobileFallbackModelLabel(
              resolvedFallbackModel,
              props.selectedThread.modelSelection.instanceId,
            ) ?? resolvedFallbackModel.label,
        };
  const retrySourceUserMessage = (() => {
    const userMessages = selectedThreadFeed.flatMap((entry) =>
      entry.type === "message" && entry.message.role === "user" ? [entry.message] : [],
    );
    return findMobileRetrySourceUserMessage(userMessages, mobileProjection?.runs);
  })();
  const handleSwitchBackFallbackModel = (fromSelection: ModelSelection) => {
    if (!props.canOperateThread) return;
    selectThreadModel(
      {
        environmentId: props.environmentId,
        threadId: props.selectedThread.id,
        ...(props.composerDraftKey ? { draftKey: props.composerDraftKey } : {}),
      },
      fromSelection,
    );
  };
  const handleSwitchFallbackAndRetry = async () => {
    if (!props.canOperateThread || !fallbackModelCandidate || diagnosticBusyAction !== null) return;
    setDiagnosticBusyAction("switch_fallback_model");
    selectThreadModel(
      {
        environmentId: props.environmentId,
        threadId: props.selectedThread.id,
        ...(props.composerDraftKey ? { draftKey: props.composerDraftKey } : {}),
      },
      fallbackModelCandidate.selection,
    );
    const result = await startThreadTurn({
      environmentId: props.environmentId,
      input: buildMobileFailureRetryTurnInput({
        threadId: props.selectedThread.id,
        messageId: MessageId.make(uuidv4()),
        modelSelection: fallbackModelCandidate.selection,
        runtimeMode: props.selectedThread.runtimeMode,
        interactionMode: props.selectedThread.interactionMode,
        resumableRunId: mobileResumableRunId,
        canResume: canResumeMobileRun,
        sourceUserMessage: retrySourceUserMessage,
        fallbackText: gt("Retry the previous step."),
      }),
    });
    setDiagnosticBusyAction(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(gt("Could not retry thread"), errorDisplayMessage(error, m) ?? gt("Try again."));
    }
  };
  const handleRetryFailedTurn = async () => {
    if (!props.canOperateThread || diagnosticBusyAction !== null) return;
    setDiagnosticBusyAction("retry");
    if (props.onResumeQueue) {
      // No `finally`: React Compiler cannot lower it.
      try {
        await props.onResumeQueue();
      } catch (error) {
        Dialog.alert(
          gt("Could not retry thread"),
          error instanceof Error ? error.message : gt("Try again."),
        );
      }
      setDiagnosticBusyAction(null);
      return;
    }
    const result = await startThreadTurn({
      environmentId: props.environmentId,
      input: buildMobileFailureRetryTurnInput({
        threadId: props.selectedThread.id,
        messageId: MessageId.make(uuidv4()),
        modelSelection: props.selectedThread.modelSelection,
        runtimeMode: props.selectedThread.runtimeMode,
        interactionMode: props.selectedThread.interactionMode,
        resumableRunId: mobileResumableRunId,
        canResume: canResumeMobileRun,
        sourceUserMessage: retrySourceUserMessage,
        fallbackText: gt("Retry the previous step."),
      }),
    });
    setDiagnosticBusyAction(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(gt("Could not retry thread"), errorDisplayMessage(error, m) ?? gt("Try again."));
    }
  };
  const handleOpenFailurePermissions = () => {
    if (!props.canOperateThread) return;
    Keyboard.dismiss();
    navigation.dispatch(
      StackActions.push("ThreadSettingsSheet", {
        environmentId: props.environmentId,
        threadId: props.selectedThread.id,
        draftKey: props.composerDraftKey ?? selectedThreadKey,
      } satisfies ExistingThreadSettingsRouteParams),
    );
  };
  const handleOpenFailureTerminalLogs = () => {
    if (!canOpenTerminalLogs) return;
    Keyboard.dismiss();
    navigation.navigate("ThreadTerminal", {
      environmentId: String(props.environmentId),
      threadId: String(props.selectedThread.id),
    });
  };
  const outlineItems =
    outlineOpen && !props.draftMode ? extractConversationOutlineItems(selectedThreadFeed) : [];
  const handleSelectQuickPrompt = (promptContent: string) => {
    const currentDraft =
      props.composerDraftKey === null ? "" : getComposerDraftSnapshot(props.composerDraftKey).text;
    const nextDraft = appendQuickPromptToDraft(currentDraft, promptContent);
    if (nextDraft !== currentDraft) {
      props.onChangeDraftMessage(nextDraft);
    }
    setQuickPromptsOpen(false);
    requestAnimationFrame(() => {
      composerEditorRef.current?.focus();
      composerEditorRef.current?.setSelection({ start: nextDraft.length, end: nextDraft.length });
    });
  };
  const handleOpenQuickPrompts = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    Keyboard.dismiss();
    setQuickPromptsOpen(true);
  };
  const handleJumpToOutlineMessage = (messageId: MessageId) => {
    setOutlineOpen(false);
    requestThreadMessageJump(selectedThreadKey, messageId);
  };
  const topRailSurfaceStyle = isRainyWindow
    ? {
        backgroundColor: isDarkMode ? "#191C22" : "#FFFFFF",
        borderColor: isDarkMode ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 36, 0.08)",
        borderWidth: StyleSheet.hairlineWidth,
      }
    : {
        borderWidth: StyleSheet.hairlineWidth,
        ...(isDarkMode
          ? null
          : {
              shadowColor: "#000000",
              shadowOpacity: 0.04,
              shadowRadius: 8,
              shadowOffset: { width: 0, height: 2 },
            }),
      };
  const activeThreadProvider =
    props.serverConfig?.providers.find(
      (provider) => provider.instanceId === props.selectedThread.modelSelection.instanceId,
    ) ?? null;
  const activeThreadCatalogModel = findModelForOptions(
    activeThreadProvider?.models ?? [],
    props.selectedThread.modelSelection.model,
    activeThreadProvider?.driver,
  );
  const activeThreadModelLabel = formatModelChoiceLabel(
    formatMobileModelDisplayName(
      props.selectedThread.modelSelection.model,
      activeThreadCatalogModel,
    ) ?? props.selectedThread.modelSelection.model,
  );
  const activeThreadEffortLabel = localizeReasoningEffortLabel(
    formatModelSelectionEffort(
      props.selectedThread.modelSelection,
      activeThreadProvider?.models,
      reportedModelSelection,
    ),
    messages,
  );
  const locale = useLocale();
  const zh = isChineseLocale(locale);
  const compactModelShortLabel = formatCompactModelShortName(
    activeThreadModelLabel,
    props.selectedThread.modelSelection.model,
  );
  const compactEffortShortLabel = formatCompactEffortLabel(activeThreadEffortLabel, zh);
  const { environments } = useEnvironments();
  const machineContext = buildMobileMachineContext(environments, [props.environmentId]);
  const compactHostLabel = resolveSingleMachineLabel(
    {
      environmentId: props.environmentId,
      environmentLabel: props.environmentLabel,
      context: machineContext,
    },
    messages,
  );
  const historicalRuns = mobileProjection?.runs;
  const historicalProviders = props.serverConfig?.providers;
  const historicalProviderInstances = props.serverConfig?.settings.providerInstances;
  const runLabels = useMemo(
    () =>
      buildThreadRunAttributionMap({
        runs: historicalRuns,
        providers: historicalProviders,
        providerInstances: historicalProviderInstances,
        messages,
      }),
    [historicalRuns, historicalProviders, historicalProviderInstances, messages],
  );
  const runDurationMsByRunId = useMemo(() => {
    const map = new Map<RunId, number>();
    for (const run of historicalRuns ?? []) {
      if (run.completedAt === null) continue;
      const start = run.workStartedAt ?? run.startedAt;
      if (start === null) continue;
      const elapsed = DateTime.toEpochMillis(run.completedAt) - DateTime.toEpochMillis(start);
      if (Number.isFinite(elapsed) && elapsed >= 0) {
        map.set(run.id, elapsed);
      }
    }
    return map;
  }, [historicalRuns]);
  const completedFileChanges = useMemo(() => {
    if (!mobileProjection) return null;
    const completedRun = mobileProjection.runs.reduce<
      (typeof mobileProjection.runs)[number] | null
    >(
      (latest, run) =>
        run.status === "completed" && (latest === null || run.ordinal > latest.ordinal)
          ? run
          : latest,
      null,
    );
    if (completedRun === null) return null;
    const checkpoint = deriveThreadCheckpointSummaries(mobileProjection).find(
      (summary) => summary.runId === completedRun.id,
    );
    if (checkpoint && (checkpoint.status === "ready" || checkpoint.repositories?.length)) {
      const changes = turnChanges(checkpoint);
      const files = [
        ...changes.rootFiles.map((file) => ({
          path: file.path,
          insertions: file.additions,
          deletions: file.deletions,
        })),
        ...changes.repositories.flatMap((repo) =>
          repo.files.map((file) => ({
            path: repositoryFilePath(repo.relativePath ?? repo.cwd, file.path),
            insertions: file.additions,
            deletions: file.deletions,
          })),
        ),
      ];
      return files.length === 0
        ? null
        : {
            runId: completedRun.id,
            files,
            totalInsertions: changes.totals.additions,
            totalDeletions: changes.totals.deletions,
          };
    }

    const byPath = new Map<string, ThreadChangeFileEntry>();
    let totalInsertions = 0;
    let totalDeletions = 0;
    for (const item of mobileProjection.turnItems) {
      if (
        item.runId !== completedRun.id ||
        item.type !== "file_change" ||
        item.status !== "completed"
      )
        continue;
      const paths = item.changes?.length
        ? item.changes.map((change) => change.path)
        : [item.fileName];
      const insertions = item.additions ?? 0;
      const deletions = item.deletions ?? 0;
      totalInsertions += insertions;
      totalDeletions += deletions;
      for (const path of new Set(paths)) {
        const previous = byPath.get(path);
        byPath.set(path, {
          path,
          insertions: (previous?.insertions ?? 0) + (paths.length === 1 ? insertions : 0),
          deletions: (previous?.deletions ?? 0) + (paths.length === 1 ? deletions : 0),
        });
      }
    }
    return byPath.size === 0
      ? null
      : {
          runId: completedRun.id,
          files: [...byPath.values()],
          totalInsertions,
          totalDeletions,
        };
  }, [mobileProjection]);

  const completedChangesSummary: ThreadChangesSummaryCardProps | null =
    props.draftMode ||
    props.activeThreadBusy ||
    props.activePendingApproval ||
    props.activePendingUserInput ||
    completedFileChanges === null
      ? null
      : {
          appearance: themeAppearance,
          primaryProvider: activeThreadProvider?.driver,
          primaryIconUrl: activeThreadProvider?.iconUrl,
          files: completedFileChanges.files,
          totalInsertions: completedFileChanges.totalInsertions,
          totalDeletions: completedFileChanges.totalDeletions,
          durationMs: runDurationMsByRunId.get(completedFileChanges.runId),
          onOpenDiff: props.onOpenGitInspector,
          onMoreActions: () => {
            if (steps.some((step) => step.runId === completedFileChanges.runId)) {
              setStepsSheetTarget({ kind: "run", runId: completedFileChanges.runId });
            } else {
              setOutlineOpen(true);
            }
          },
        };
  const handleResendUserMessage = async (
    source: Pick<ThreadFeedMessage, "text" | "attachments" | "context">,
  ) => {
    if (!props.canOperateThread || props.activeThreadBusy || retryingAssistantReply) return;
    setRetryingAssistantReply(true);
    const result = await startThreadTurn({
      environmentId: props.environmentId,
      input: buildMobileFailureRetryTurnInput({
        threadId: props.selectedThread.id,
        messageId: MessageId.make(uuidv4()),
        modelSelection: props.selectedThread.modelSelection,
        runtimeMode: props.selectedThread.runtimeMode,
        interactionMode: props.selectedThread.interactionMode,
        resumableRunId: null,
        canResume: false,
        sourceUserMessage: {
          role: "user",
          text: source.text,
          attachments: source.attachments,
          context: source.context,
        },
        fallbackText: gt("Retry the previous step."),
      }),
    });
    setRetryingAssistantReply(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(gt("Could not retry thread"), errorDisplayMessage(error, m) ?? gt("Try again."));
    }
  };
  const handleRetryLastAssistantReply = () => {
    if (!retrySourceUserMessage) return;
    void handleResendUserMessage(retrySourceUserMessage);
  };
  const canRetryCompletedReply =
    !props.draftMode &&
    !isProviderSubagent &&
    props.canOperateThread &&
    !props.activeThreadBusy &&
    retrySourceUserMessage !== null;
  const handleOpenQuickModelPicker = (initialTrait?: { id: string; title: string }) => {
    if (!props.canOperateThread) return;
    void Haptics.selectionAsync().catch(() => undefined);
    Keyboard.dismiss();
    navigation.dispatch(
      StackActions.push("ThreadSettingsSheet", {
        environmentId: props.environmentId,
        threadId: props.selectedThread.id,
        ...(initialTrait ? { initialTrait } : {}),
        draftKey: props.composerDraftKey ?? selectedThreadKey,
      } satisfies ExistingThreadSettingsRouteParams),
    );
  };
  const openQuota = () => {
    Keyboard.dismiss();
    void Haptics.selectionAsync().catch(() => undefined);
    setQuotaOpen(true);
    void refreshEnvironmentLimits(appAtomRegistry, props.environmentId, { automatic: true });
  };
  const conversationTools: Extract<AppBarMenuItem, { readonly onPress: () => void }>[] = [
    ...(assistantActions?.menuItems ?? []),
    ...(stepCount > 0
      ? [
          {
            id: "steps",
            title: gt("{count} steps", { count: stepCount }),
            icon: "list.bullet",
            onPress: () => {
              Keyboard.dismiss();
              setStepsSheetTarget({ kind: "all" });
            },
          },
        ]
      : []),
    {
      id: "outline",
      title: gt("Open conversation outline"),
      icon: "list.number",
      onPress: () => {
        Keyboard.dismiss();
        setOutlineOpen(true);
      },
    },
    {
      id: "prompts",
      title: gt("Open quick prompts"),
      icon: "bolt.circle",
      onPress: handleOpenQuickPrompts,
    },
  ];
  const handleFeedInteractiveTouch = () => {
    suppressedFeedTouchAtRef.current = Date.now();
    feedTouchStartRef.current = null;
  };
  const handleFeedTouchStart = (event: GestureResponderEvent) => {
    if (!isKeyboardVisible || Date.now() - suppressedFeedTouchAtRef.current < 80) {
      feedTouchStartRef.current = null;
      return;
    }
    feedTouchStartRef.current = {
      pageX: event.nativeEvent.pageX,
      pageY: event.nativeEvent.pageY,
    };
  };

  const handleFeedTouchMove = (event: GestureResponderEvent) => {
    const start = feedTouchStartRef.current;
    if (!start) {
      return;
    }
    const deltaX = event.nativeEvent.pageX - start.pageX;
    const deltaY = event.nativeEvent.pageY - start.pageY;
    if (Math.hypot(deltaX, deltaY) > 8) {
      feedTouchStartRef.current = null;
    }
  };

  const handleFeedTouchEnd = () => {
    if (feedTouchStartRef.current && Date.now() - suppressedFeedTouchAtRef.current >= 80) {
      collapseComposer();
    }
    feedTouchStartRef.current = null;
  };

  const handleFeedTouchCancel = () => {
    feedTouchStartRef.current = null;
  };

  const approvalCard = props.activePendingApproval ? (
    <PendingApprovalCard
      canOperateThread={props.canOperateThread}
      approval={props.activePendingApproval}
      respondingApprovalId={props.respondingApprovalId}
      onRespond={props.onRespondToApproval}
    />
  ) : null;

  const hasUsageDetails =
    !isPhoneLocalSession &&
    (props.iosHeader !== undefined || (usesFloatingThreadHeader && topOverlayCoversTop));
  const contextProps = {
    state: contextLiquidState,
    appearance: themeAppearance,
    canCompact:
      !props.draftMode &&
      !props.activePendingApproval &&
      !props.activePendingUserInput &&
      props.connectionStateLabel === "connected" &&
      props.canOperateThread &&
      props.serverConfig?.providers.some(
        (provider) =>
          provider.instanceId === props.selectedThread.modelSelection.instanceId &&
          provider.slashCommands.some((cmd) => cmd.name === "compact"),
      ) === true &&
      hasCompactableConversation &&
      !props.isCompacting &&
      !props.activeThreadBusy,
    isCompacting: props.isCompacting,
    onCompact: props.draftMode ? undefined : () => props.onSendCommand("/compact"),
  };

  return (
    <View className="flex-1" onLayout={handleScreenLayout}>
      {props.iosHeader ? (
        <ThreadHeader
          {...props.iosHeader}
          conversationTools={conversationTools}
          onOpenQuota={!isPhoneLocalSession ? openQuota : undefined}
        />
      ) : null}
      {quotaOpen ? (
        <ThreadQuotaSheet
          contextDetails={<ContextUsagePill embedded {...contextProps} />}
          environmentId={props.environmentId}
          serverConfig={props.serverConfig}
          activeSelection={props.selectedThread.modelSelection}
          connected={props.connectionStateLabel === "connected"}
          appearance={themeAppearance}
          onClose={() => setQuotaOpen(false)}
          onOpenModelPicker={
            props.canOperateThread ? () => handleOpenQuickModelPicker() : undefined
          }
        />
      ) : null}
      {props.draftMode || showContent ? (
        <>
          <View
            pointerEvents="none"
            className={
              Platform.OS === "android"
                ? "absolute inset-0 bg-thread-canvas"
                : "absolute inset-0 bg-screen"
            }
            style={
              !isRainyWindow && themeAppearance === "light"
                ? { backgroundColor: "#F2F2F7" }
                : undefined
            }
          />
          {isRainyWindow ? <RainyWindowBackground appearance={themeAppearance} /> : null}
        </>
      ) : null}
      {!usesNativeWorkspaceColumns ? <NativeLayoutObserver onChange={setScreenMetrics} /> : null}
      {props.draftMode ? (
        props.draftMode.content(
          navigationHeaderHeight,
          liveKeyboardHeight + estimatedOverlayHeight + 24,
          draftViewportHeight,
        )
      ) : showContent ? (
        <View
          style={{ flex: 1 }}
          onTouchStart={handleFeedTouchStart}
          onTouchMove={handleFeedTouchMove}
          onTouchEnd={handleFeedTouchEnd}
          onTouchCancel={handleFeedTouchCancel}
        >
          <RenderErrorBoundary
            key={selectedThreadKey}
            resetKeys={[props.threadCwd]}
            renderFallback={(fallback) => (
              <RenderFailureView
                {...fallback}
                title={gt("The conversation couldn't be displayed")}
                bottomInset={estimatedOverlayHeight}
              />
            )}
          >
            <WorkspaceMutationIdProvider threadRef={props.selectedThreadDetailRef}>
              <ColumnWidth width={columnWidth}>
                <ThreadFeed
                  runLabels={runLabels}
                  toolCallVisibility={toolCallVisibility}
                  expandProcessByDefault={
                    AsyncResult.isSuccess(preferences) && preferences.value.expandProcessByDefault
                  }
                  environmentId={props.environmentId}
                  threadId={props.selectedThread.id}
                  detailRef={props.selectedThreadDetailRef}
                  workspaceRoot={props.threadCwd}
                  feed={feedWithRecovery}
                  pendingHandoff={props.pendingHandoff}
                  statusLines={statusLines}
                  worktreeSetup={props.worktreeSetup}
                  preparingWorktree={
                    props.creationState?.kind === "preparing" &&
                    props.creationState.preparingWorktree &&
                    !props.worktreeSetup
                  }
                  queuedMessages={props.queuedMessages}
                  dispatchingMessageId={props.dispatchingMessageId}
                  // A native subagent has no composer to edit a pending message in;
                  // Cancel on the edit banner would discard it.
                  onEditPendingMessage={
                    isProviderSubagent || pendingMessageEditBlocked
                      ? null
                      : handleEditPendingMessage
                  }
                  contentPresentation={props.contentPresentation}
                  threadTitle={displayThreadTitle(props.selectedThread.title, messages)}
                  latestRun={props.activityRun}
                  activeWorkStartedAt={props.activeWorkStartedAt}
                  runlessWorkActive={props.runlessWorkActive ?? false}
                  listRef={listRef}
                  freeze={freeze}
                  anchorMessageId={anchorMessageId}
                  jumpToMessageId={jumpMessageLoaded ? jumpMessageId : null}
                  onJumpedToMessage={() => finishThreadMessageJump(selectedThreadKey)}
                  contentInsetEndAdjustment={combinedContentInsetEndAdjustment}
                  keyboardOffset={composerKeyboardOffset}
                  sendingWithKeyboard={sendingWithKeyboard}
                  fitShortFeedToViewport={questionInFlow && !isKeyboardVisible}
                  topOverlayInset={topOverlayInset}
                  topOverlayCoversTop={topOverlayCoversTop}
                  contentBottomInset={
                    questionInFlow
                      ? 0
                      : estimatedOverlayHeight + Math.max(FEED_END_GAP, floatingCoverageTarget)
                  }
                  contentMaxWidth={contentMaxWidth}
                  historyControls={props.historyControls}
                  contentSideInsets={deriveContentSideInsets(nativeMetrics)}
                  layoutVariant={layoutVariant}
                  usesAutomaticContentInsets={props.usesAutomaticContentInsets}
                  onHeaderMaterialVisibilityChange={props.onHeaderMaterialVisibilityChange}
                  onIsAtEndChange={setIsAtEnd}
                  skills={selectedProviderSkills}
                  onCiteAssistantText={canCiteAssistantText ? handleCiteAssistantText : undefined}
                  onUseArtifactTemplate={handleUseArtifactTemplate}
                  runDurationMsByRunId={runDurationMsByRunId}
                  onOpenRunSteps={(runId) => setStepsSheetTarget({ kind: "run", runId })}
                  onRetryAssistantReply={
                    canRetryCompletedReply ? handleRetryLastAssistantReply : undefined
                  }
                  retryingAssistantReply={retryingAssistantReply}
                  onResendUserMessage={
                    !props.draftMode &&
                    !isProviderSubagent &&
                    props.canOperateThread &&
                    !props.activeThreadBusy
                      ? (message) => void handleResendUserMessage(message)
                      : undefined
                  }
                  onInteractiveTouch={handleFeedInteractiveTouch}
                  hasPendingApproval={Boolean(
                    props.activePendingApproval || props.activePendingUserInput,
                  )}
                  changesSummary={completedChangesSummary}
                  isRainyWindow={isRainyWindow}
                  themeAppearance={themeAppearance}
                />
              </ColumnWidth>
            </WorkspaceMutationIdProvider>
          </RenderErrorBoundary>
        </View>
      ) : (
        <View className="flex-1" />
      )}

      {showContent ? (
        <View
          pointerEvents="box-none"
          onLayout={(event) => {
            const height = Math.ceil(event.nativeEvent.layout.height);
            setTopOverlayLayout((current) =>
              current.threadKey === selectedThreadKey && current.height === height
                ? current
                : { threadKey: selectedThreadKey, height },
            );
          }}
          style={{
            position: "absolute",
            top: topOverlayCoversTop
              ? 0
              : usesFloatingThreadHeader && !props.draftMode
                ? Math.max(insets.top, 8) + 4
                : bannerTopInset,
            left: 0,
            right: 0,
            zIndex: 25,
            paddingTop: topOverlayCoversTop ? Math.max(insets.top, 8) + 4 : 0,
            paddingBottom: topOverlayCoversTop ? 6 : 0,
            paddingHorizontal: 14,
            gap: 4,
            ...(topOverlayCoversTop
              ? {
                  backgroundColor: isRainyWindow
                    ? isDarkMode
                      ? "rgba(18, 22, 30, 0.78)"
                      : "rgba(242, 242, 247, 0.84)"
                    : depthTokens.bgCanvas,
                  borderBottomWidth: StyleSheet.hairlineWidth,
                  borderBottomColor: depthTokens.line,
                }
              : null),
          }}
        >
          {Platform.OS === "android" && !props.draftMode && !isProviderSubagent ? (
            <View className="w-full self-center" style={{ maxWidth: contentMaxWidth, gap: 4 }}>
              {usesFloatingThreadHeader ? (
                <ThreadFloatingHeader
                  appearance={themeAppearance}
                  title={displayThreadTitle(props.selectedThread.title, messages)}
                  subtitle={
                    props.selectedThread.assistantProfile ||
                    props.selectedThread.assistantConversationOf
                      ? [
                          compactHostLabel,
                          props.selectedThread.assistantConversationOf
                            ? gt("Conversation")
                            : gt("Main chat"),
                          props.activePendingApproval || props.activePendingUserInput
                            ? gt("Waiting for approval")
                            : props.activeThreadBusy
                              ? gt("In progress")
                              : allSubagents.liveCount > 0
                                ? gt("{count} running", { count: allSubagents.liveCount })
                                : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : [
                          compactHostLabel,
                          props.activePendingApproval || props.activePendingUserInput
                            ? gt("Waiting for approval")
                            : props.activeThreadBusy
                              ? allSubagents.liveCount > 0
                                ? gt("{count} running", { count: allSubagents.liveCount + 1 })
                                : gt("In progress")
                              : props.selectedThreadFeed.length > 0
                                ? gt("Completed")
                                : gt("Ready"),
                        ]
                          .filter(Boolean)
                          .join(" · ")
                  }
                  foxPose={
                    props.activePendingApproval || props.activePendingUserInput
                      ? "approval"
                      : props.activeThreadBusy
                        ? "work"
                        : props.selectedThreadFeed.length > 0
                          ? "cheer"
                          : "idle"
                  }
                  assistantAvatar={
                    props.selectedThread.assistantProfile ||
                    props.selectedThread.assistantConversationOf
                      ? {
                          preset: assistantAvatarPreset(props.selectedThread.assistantProfile),
                          seed:
                            props.selectedThread.assistantConversationOf ?? props.selectedThread.id,
                        }
                      : null
                  }
                  showTitleChevron={Boolean(
                    props.selectedThread.assistantProfile ||
                    props.selectedThread.assistantConversationOf,
                  )}
                  providerDriver={activeThreadProvider?.driver}
                  providerIconUrl={activeThreadProvider?.iconUrl}
                  modelShortLabel={compactModelShortLabel}
                  effortShortLabel={compactEffortShortLabel}
                  canOperateThread={props.canOperateThread}
                  onPressTitle={() => {
                    if (assistantActions) {
                      assistantActions.history.onPress();
                    } else if (props.onOpenGitInspector) {
                      props.onOpenGitInspector();
                    } else if (stepCount > 0) {
                      setStepsSheetTarget({ kind: "all" });
                    } else {
                      setOutlineOpen(true);
                    }
                  }}
                  onPressModel={() => handleOpenQuickModelPicker()}
                  onPressNewThread={startNewTask}
                />
              ) : (
                <View
                  className="min-h-[34px] w-full flex-row items-center justify-between gap-2 self-center rounded-xl border border-border bg-card px-3"
                  style={topRailSurfaceStyle}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt("Quick switch model: {model}", {
                      model: activeThreadModelLabel,
                    })}
                    disabled={!props.canOperateThread}
                    onPress={() => handleOpenQuickModelPicker()}
                    hitSlop={6}
                    className="min-h-[28px] min-w-0 shrink flex-row items-center gap-1.5 py-0.5 active:opacity-65"
                  >
                    <ProviderIcon
                      iconUrl={activeThreadProvider?.iconUrl}
                      provider={activeThreadProvider?.driver}
                      size={14}
                    />
                    <AppText
                      textRole="micro"
                      numberOfLines={1}
                      className="shrink font-t3-medium text-foreground-muted"
                    >
                      {activeThreadEffortLabel
                        ? `${activeThreadModelLabel} · ${activeThreadEffortLabel}`
                        : activeThreadModelLabel}
                    </AppText>
                    <SymbolView
                      name="chevron.down"
                      size={9}
                      tintColorClassName="accent-icon-muted"
                    />
                  </Pressable>
                  <Menu
                    title={gt("Conversation tools")}
                    actions={conversationTools.map((tool) => ({
                      id: tool.id,
                      title: tool.title,
                      image: tool.icon,
                    }))}
                    onPressAction={({ nativeEvent }) => {
                      const tool = conversationTools.find(({ id }) => id === nativeEvent.event);
                      if (tool) tool.onPress();
                    }}
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={gt("Conversation tools")}
                      className="h-7 w-7 items-center justify-center rounded-full active:opacity-65"
                      hitSlop={6}
                    >
                      <SymbolView
                        name="ellipsis"
                        size={14}
                        tintColorClassName="accent-icon-muted"
                      />
                    </Pressable>
                  </Menu>
                </View>
              )}

              {!isPhoneLocalSession ? (
                <ThreadQuotaBar
                  contextDetails={<ContextUsagePill embedded {...contextProps} />}
                  environmentId={props.environmentId}
                  serverConfig={props.serverConfig}
                  activeSelection={props.selectedThread.modelSelection}
                  connected={props.connectionStateLabel === "connected"}
                  appearance={themeAppearance}
                  onOpenModelPicker={
                    props.canOperateThread ? () => handleOpenQuickModelPicker() : undefined
                  }
                />
              ) : null}
            </View>
          ) : null}
          {assistantActions ? (
            <ThreadBotActions
              thread={props.selectedThread}
              actions={assistantActions}
              onPrompt={(text) => {
                if (props.composerDraftKey) {
                  insertComposerDraftText(
                    props.composerDraftKey,
                    text,
                    captureComposerDraftInsertion(props.composerDraftKey),
                  );
                }
              }}
            />
          ) : null}
          {!props.draftMode && !isPhoneLocalSession ? (
            <BuildProgressBanner
              variant="strip"
              stacked
              environmentId={props.environmentId}
              appearance={themeAppearance}
            />
          ) : null}

          {!props.draftMode && !isPhoneLocalSession ? (
            <ActiveWaitsBanner
              variant="strip"
              stacked
              environmentId={props.environmentId}
              threadId={props.selectedThread.id}
              appearance={themeAppearance}
            />
          ) : null}

          <ThreadBrowserFloat
            key={selectedThreadKey}
            stacked
            environmentId={props.environmentId}
            threadId={props.selectedThread.id}
            enabled={serverBrowserEnabled}
            onOpen={openBrowserPreview}
          />
        </View>
      ) : null}

      {showContent ? (
        <KeyboardStickyView
          enabled={keyboardStickyEnabled}
          pointerEvents="box-none"
          style={
            questionInFlow
              ? {
                  marginLeft: controlInsets.left,
                  marginRight: controlInsets.right,
                  marginBottom: controlInsets.bottom,
                }
              : { position: "absolute", bottom: 0, left: 0, right: 0, top: 0 }
          }
          offset={{ closed: 0, opened: composerKeyboardOffset }}
        >
          <ComposerPopoverHost
            hidden={composerSlotHidden}
            popoverHeight={composerPopoverHeight}
            inFlow={questionInFlow}
          >
            {/* The fixed sticky host gives this bottom-anchored child a stable
              coordinate space. Its top and height can then animate together
              instead of the auto-sized host jumping to Yoga's destination. */}
            <Animated.View
              pointerEvents="box-none"
              style={
                questionInFlow
                  ? (columnComposerWidthStyle ?? (isSplitLayout ? composerWidthStyle : undefined))
                  : columnComposerWidthStyle
                    ? [
                        {
                          position: "absolute",
                          bottom: controlInsets.bottom,
                          left: controlInsets.left,
                          paddingTop: FLOATING_WORKING_CONTROL_COVERAGE,
                        },
                        columnComposerWidthStyle,
                      ]
                    : [
                        {
                          position: "absolute",
                          bottom: controlInsets.bottom,
                          left: controlInsets.left,
                          right: controlInsets.right,
                          paddingTop: FLOATING_WORKING_CONTROL_COVERAGE,
                        },
                        composerWidthStyle,
                      ]
              }
            >
              {/* Android clips accessibility bounds to the parent, so the floating control's
                space stays inside this host, or TalkBack cannot reach the pill. */}
              {questionInFlow ? (
                <Animated.View pointerEvents="none" style={questionStatusSpace} />
              ) : null}
              {/* No paddingTop here: the overlay's measured height becomes the
                list's bottom inset, so any padding above the pill/composer
                pushes the resting content floor up by the same amount. */}
              <View onLayout={handleComposerOverlayLayout} className="w-full">
                <View className="w-full self-center" style={{ maxWidth: contentMaxWidth }}>
                  <FloatingWorkingControl
                    colorScheme={isDarkMode ? "dark" : "light"}
                    status={floatingStatus}
                    extensionStatus={
                      floatingStatus !== null && floatingStatus.kind === "goal"
                        ? extensionStatus
                        : null
                    }
                    lift={floatingControlLift}
                    devicePreview={
                      devicePreviewCount > 0
                        ? { count: devicePreviewCount, onPress: openDevicePreview }
                        : null
                    }
                    browserPreview={
                      browserTabCount > 0
                        ? { count: browserTabCount, onPress: () => openBrowserPreview() }
                        : null
                    }
                    showScrollToEnd={showScrollToEndButton}
                    onScrollToEnd={handleScrollToEnd}
                    agents={
                      showFallbackAgents
                        ? {
                            label: `${allSubagents.liveCount}/${allSubagents.totalCount}`,
                            accessibilityLabel: gt("Subagents {total} · {running} running", {
                              total: allSubagents.totalCount,
                              running: allSubagents.liveCount,
                            }),
                          }
                        : null
                    }
                    onOpenAgents={openAgents}
                    queuedCount={showQueueControl ? props.serverQueueCount : 0}
                    onOpenQueue={() => {
                      const target = {
                        environmentId: props.environmentId,
                        threadId: props.selectedThread.id,
                      };
                      const workflow = appAtomRegistry.get(
                        environmentThreadDetails.queueWorkflowAtom(target),
                      );
                      if (threadQueuedRuns(workflow).length === 0) return;
                      Keyboard.dismiss();
                      navigation.navigate("ThreadQueue", target);
                    }}
                  />
                  <ComposerPanels
                    className="w-full"
                    style={Platform.OS === "android" ? composerPanelsHeightStyle : undefined}
                    keyboardShouldPersistTaps="handled"
                    nestedScrollEnabled
                  >
                    {props.queuedRunEdit !== null ? (
                      <Animated.View
                        className="shrink-0"
                        entering={FadeInDown.duration(180)}
                        exiting={FadeOut.duration(120)}
                      >
                        <ComposerQueuedEditBanner
                          saving={props.isSavingQueuedEdit}
                          onCancel={() => {
                            voiceInputSession.cancel(props.composerDraftKey);
                            props.onCancelQueuedRunEdit();
                          }}
                        />
                      </Animated.View>
                    ) : null}
                    <UsageLimitRecoveryCard
                      key={props.selectedThread.latestRun?.runId}
                      thread={props.selectedThread}
                      environmentId={props.environmentId}
                    />
                    {props.draftMode ||
                    props.activePendingApproval ||
                    props.activePendingUserInput ||
                    props.queuedRunEdit !== null ||
                    usageLimitCardActive ||
                    showFailureDiagnosticCard ? null : (
                      <>
                        <ModelFallbackBanner
                          runs={quietThreadStructure?.projection?.runs}
                          turnItems={quietThreadStructure?.projection?.turnItems}
                          currentModelSelection={props.selectedThread.modelSelection}
                          providers={props.serverConfig?.providers}
                          appearance={themeAppearance}
                          onSwitchBack={handleSwitchBackFallbackModel}
                        />
                        <CodexQuotaSwitchNoticeBanner
                          runs={quietThreadStructure?.projection?.runs}
                          turnItems={quietThreadStructure?.projection?.turnItems}
                          currentModelSelection={props.selectedThread.modelSelection}
                          providers={props.serverConfig?.providers}
                          appearance={themeAppearance}
                        />
                        {!isPhoneLocalSession ? (
                          <HeavyLoadQueueBanner
                            environmentId={props.environmentId}
                            threadId={props.selectedThread.id}
                            appearance={themeAppearance}
                            active={isScreenActive}
                          />
                        ) : null}
                      </>
                    )}
                    {showFailureDiagnosticCard && activeMobileFailure ? (
                      <Animated.View
                        className="shrink-0"
                        entering={FadeInDown.duration(180)}
                        exiting={FadeOut.duration(120)}
                      >
                        <FailureDiagnosticCard
                          failure={activeMobileFailure}
                          fallbackModelLabel={fallbackModelCandidate?.label ?? null}
                          busyAction={diagnosticBusyAction}
                          onSwitchFallbackModel={
                            props.canOperateThread && fallbackModelCandidate
                              ? () => void handleSwitchFallbackAndRetry()
                              : undefined
                          }
                          onRetry={
                            props.canOperateThread && !props.activeThreadBusy
                              ? () => void handleRetryFailedTurn()
                              : undefined
                          }
                          onAdjustPermissions={
                            props.canOperateThread ? handleOpenFailurePermissions : undefined
                          }
                          onOpenLogs={
                            canOpenTerminalLogs ? handleOpenFailureTerminalLogs : undefined
                          }
                          onDismiss={
                            activeMobileFailureKey
                              ? () => setDismissedFailureKey(activeMobileFailureKey)
                              : undefined
                          }
                        />
                      </Animated.View>
                    ) : null}
                    <ChildThreadApprovals
                      threadRef={props.selectedThreadDetailRef}
                      maxHeight={pendingUserInputMaxHeight}
                    />
                    <ThreadGuestShareBar
                      threadRef={props.selectedThreadDetailRef}
                      canOperateThread={props.canOperateThread}
                    />
                    {props.draftMode ? null : (
                      <ThreadSideChatsRow
                        environmentId={props.environmentId}
                        threadId={props.selectedThread.id}
                      />
                    )}
                    {props.feedbackSubmissions.map((submission) => (
                      <ComposerFeedback
                        key={submission.id}
                        submission={submission}
                        onDismiss={() => props.onDismissFeedback(submission.id)}
                      />
                    ))}
                    {freshSessionAvailable ? (
                      <FreshSessionNotice threadKey={selectedThreadKey} />
                    ) : null}
                    {props.canOperateThread ? (
                      <ManagedRuntimeModeNotice
                        threadKey={selectedThreadKey}
                        threadRuntimeMode={props.selectedThread.runtimeMode}
                        supportedRuntimeModes={
                          props.serverConfig?.providers.find(
                            (provider) =>
                              provider.instanceId ===
                              props.selectedThread.modelSelection.instanceId,
                          )?.supportedRuntimeModes
                        }
                        policy={props.serverConfig?.managedPolicy}
                      />
                    ) : null}
                    {composerError !== null ? (
                      <Animated.View
                        className="shrink-0"
                        entering={FadeInDown.duration(180)}
                        exiting={FadeOut.duration(120)}
                      >
                        <ComposerErrorNotice
                          message={composerError}
                          onDismiss={() => clearThreadComposerError(selectedThreadKey)}
                        />
                      </Animated.View>
                    ) : null}
                    {usageLimitsReport && activeUserInputRequestId === null ? (
                      <Animated.View
                        className="shrink-0 px-4"
                        style={{ paddingBottom: USAGE_LIMITS_PANEL_GAP }}
                        onLayout={handleUsageLimitsLayout}
                        entering={FadeInDown.duration(220)}
                        exiting={FadeOut.duration(140)}
                      >
                        <ComposerUsageLimits
                          report={usageLimitsReport}
                          environmentId={props.environmentId}
                          providers={props.serverConfig?.providers}
                          settings={props.serverConfig?.settings}
                          activeInstanceId={props.selectedThread.modelSelection.instanceId}
                          maxHeight={usageLimitsMaxHeight}
                          onClose={dismissUsageLimits}
                        />
                      </Animated.View>
                    ) : null}
                    {props.creationState?.kind === "failed" ? (
                      <Animated.View
                        className="shrink-0 px-4"
                        style={{ paddingBottom: composerBottomInset }}
                        entering={FadeInDown.duration(220)}
                        exiting={FadeOut.duration(140)}
                      >
                        <ThreadCreationFailedCard
                          reason={props.creationState.reason}
                          onEditTask={props.creationState.onEditTask}
                        />
                      </Animated.View>
                    ) : null}
                    {!props.draftMode &&
                    subagentsController.inlineRows.length > 0 &&
                    !props.activePendingApproval &&
                    !props.activePendingUserInput ? (
                      <View
                        testID="thread-subagents-above-composer"
                        className="shrink-0"
                        style={{ paddingHorizontal: 14, paddingBottom: 6 }}
                      >
                        <ThreadSubagentsBar
                          appearance={themeAppearance}
                          rows={subagentsController.inlineRows}
                          onOpenAgents={openAgents}
                        />
                      </View>
                    ) : null}
                    {props.activePendingApproval || props.activePendingUserInput ? (
                      <Animated.View
                        testID="thread-approval-above-composer"
                        className="shrink-0 gap-3 px-4 pb-3"
                        style={
                          activeUserInputRequestId !== null
                            ? { paddingBottom: composerBottomInset }
                            : undefined
                        }
                        onLayout={
                          Platform.OS === "ios"
                            ? (event) => userInputPanelsTop.set(event.nativeEvent.layout.y)
                            : undefined
                        }
                        entering={FadeInDown.duration(220)}
                        exiting={FadeOut.duration(140)}
                      >
                        {approvalCard && Platform.OS === "ios" ? (
                          <Animated.ScrollView
                            key={props.activePendingApproval?.requestId}
                            style={approvalHeightStyle}
                            keyboardShouldPersistTaps="handled"
                          >
                            {approvalCard}
                          </Animated.ScrollView>
                        ) : (
                          approvalCard
                        )}
                        {props.activePendingUserInput ? (
                          <PendingUserInputCard
                            environmentId={props.environmentId}
                            threadId={props.selectedThread.id}
                            workspaceRoot={props.threadCwd}
                            canOperateThread={props.canOperateThread}
                            pendingUserInput={props.activePendingUserInput}
                            maxHeight={pendingUserInputMaxHeight}
                            collapsed={userInputCollapsed}
                            onToggleCollapsed={handleToggleUserInputCollapsed}
                            onStopThread={props.onStopThread}
                            cardProgress={userInputCardProgress}
                            cardCoverage={userInputCardCoverage}
                            onLayout={
                              Platform.OS === "ios"
                                ? (event) => userInputCardTop.set(event.nativeEvent.layout.y)
                                : undefined
                            }
                            onInputFocusChange={handleOwnedInputFocusChange}
                            drafts={props.activePendingUserInputDrafts}
                            answers={props.activePendingUserInputAnswers}
                            respondingUserInputId={props.respondingUserInputId}
                            onSelectOption={props.onSelectUserInputOption}
                            onChangeCustomAnswer={props.onChangeUserInputCustomAnswer}
                            onSubmit={props.onSubmitUserInput}
                            onDismiss={props.onDismissUserInput}
                          />
                        ) : null}
                      </Animated.View>
                    ) : null}
                  </ComposerPanels>
                </View>

                <View style={composerSlotHidden ? { display: "none" } : undefined}>
                  {isProviderSubagent ? (
                    <View
                      className="self-center px-3 pt-1.5"
                      style={{
                        width: "100%",
                        maxWidth: contentMaxWidth,
                        paddingBottom: composerBottomInset + 6,
                      }}
                    >
                      <ProviderSubagentBar
                        provider={providerSubagentProvider ?? null}
                        modelLabel={
                          formatMobileModelDisplayName(
                            props.selectedThread.modelSelection.model,
                            providerSubagentCatalogModel,
                          ) ?? props.selectedThread.modelSelection.model
                        }
                        effortLabel={localizeReasoningEffortLabel(
                          formatModelSelectionEffort(
                            props.selectedThread.modelSelection,
                            providerSubagentProvider?.models,
                            reportedModelSelection,
                          ),
                          messages,
                        )}
                        status={props.providerSubagentStatus ?? null}
                        inspect={
                          providerSubagentProvider?.driver === "antigravity"
                            ? {
                                environmentId: props.environmentId,
                                threadId: props.selectedThread.id,
                              }
                            : null
                        }
                        onOpenParent={
                          props.selectedThread.lineage.parentThreadId === null
                            ? null
                            : () =>
                                openLinkedThread({
                                  environmentId: String(props.environmentId),
                                  threadId: String(props.selectedThread.lineage.parentThreadId),
                                })
                        }
                      />
                    </View>
                  ) : (
                    <ThreadComposer
                      isDraft={Boolean(props.draftMode)}
                      onSelectDraftModel={props.draftMode?.setSelectedModelKey}
                      onUpdateDraftModelOptions={props.draftMode?.setSelectedModelOptions}
                      inlineTrailingAccessory={
                        <ContextUsagePill
                          inlineComposer
                          onlyWhenHigh={hasUsageDetails}
                          {...contextProps}
                        />
                      }
                      canOperateThread={props.canOperateThread}
                      reportedModelSelection={reportedModelSelection}
                      editorRef={composerEditorRef}
                      placeholder={
                        props.activePendingApproval
                          ? gt("Add a note, or send a message directly…")
                          : props.activeThreadBusy
                            ? gt("Add more, or interrupt the current step…")
                            : gt("Continue with the next task…")
                      }
                      contentMaxWidth={contentMaxWidth}
                      draftControls={props.draftMode?.controls(draftViewportHeight, {
                        onPress: handleOpenQuickPrompts,
                      })}
                      connectionState={props.connectionStateLabel}
                      environmentLabel={props.environmentLabel}
                      selectedThread={props.selectedThread}
                      compactBeforeSend={props.compactBeforeSend ?? null}
                      hasCompactableConversation={hasCompactableConversation && !props.isCompacting}
                      {...(freshSessionAvailable
                        ? {
                            onFreshSession: () => setFreshSessionPending(selectedThreadKey, true),
                          }
                        : {})}
                      offersSideChat={
                        props.offersSideChat &&
                        !props.draftMode &&
                        props.canOperateThread &&
                        props.queuedRunEdit === null &&
                        props.activePendingApproval === null &&
                        props.activePendingUserInput === null
                      }
                      serverConfig={props.serverConfig}
                      queueCount={props.selectedThreadOutboxCount}
                      activeThreadBusy={props.activeThreadBusy}
                      redirectsApproval={
                        props.activePendingApprovals.length > 0 &&
                        props.activePendingUserInput === null
                      }
                      canStopThread={props.canStopThread}
                      environmentId={props.environmentId}
                      projectCwd={props.threadCwd ?? props.projectWorkspaceRoot}
                      // Keep follow-ups in the draft until server creation succeeds, or rejection strands them in the outbox.
                      sendBlockedReason={
                        props.draftMode
                          ? props.draftMode.sendBlockedReason
                          : props.creationState?.kind === "preparing" &&
                              !props.creationState.serverOwned
                            ? gt("Starting the task…")
                            : null
                      }
                      interactionLocked={props.draftMode?.interactionLocked}
                      draftKey={props.composerDraftKey ?? undefined}
                      followUpBehavior={
                        props.activePendingApprovals.length > 0 &&
                        props.activePendingUserInput === null
                          ? "steer"
                          : props.followUpBehavior
                      }
                      canSteerActiveTurn={props.canSteerActiveTurn}
                      hidden={composerSlotHidden}
                      queuedEdit={
                        props.queuedRunEdit === null
                          ? null
                          : {
                              existingAttachments: props.queuedRunEdit.existingAttachments,
                              saving: props.isSavingQueuedEdit,
                              onRemoveExistingAttachment: props.onRemoveQueuedEditAttachment,
                            }
                      }
                      bottomInset={composerBottomInset}
                      onChangeDraftMessage={props.onChangeDraftMessage}
                      onPickDraftMedia={props.onPickDraftMedia}
                      onPickDraftVideos={props.onPickDraftVideos}
                      onAttachRecentPhotos={props.onAttachRecentPhotos}
                      onTakeDraftPhoto={props.onTakeDraftPhoto}
                      onPickDraftFiles={props.onPickDraftFiles}
                      onNativePasteImages={props.onNativePasteImages}
                      onNativePasteText={props.onNativePasteText}
                      onRemoveDraftImage={props.onRemoveDraftImage}
                      onStopThread={props.onStopThread}
                      onResumeQueue={props.onResumeQueue}
                      onSendMessage={handleSendMessage}
                      onShowUsageLimits={showUsageLimits}
                      canSwitchProvider={props.canSwitchThreadProvider}
                      onHeightChange={handleComposerHeightChange}
                      onEditorFocusChange={handleOwnedInputFocusChange}
                    />
                  )}
                </View>
              </View>
            </Animated.View>
          </ComposerPopoverHost>
        </KeyboardStickyView>
      ) : null}

      {quickPromptsOpen ? (
        <QuickPromptsSheet
          onClose={() => setQuickPromptsOpen(false)}
          onSelectPrompt={handleSelectQuickPrompt}
        />
      ) : null}
      {stepsSheetTarget !== null
        ? (() => {
            const activeSteps =
              stepsSheetTarget.kind === "run"
                ? steps.filter((item) => {
                    if (item.runId !== stepsSheetTarget.runId) return false;
                    const itemType = item.projectedItem.item.type;
                    return (
                      itemType !== "compaction" &&
                      itemType !== "handoff" &&
                      itemType !== "fork" &&
                      itemType !== "thread_created" &&
                      itemType !== "run_interrupt_request" &&
                      itemType !== "run_interrupt_result"
                    );
                  })
                : steps;
            return (
              <Sheet
                title={gt("{count} steps", { count: activeSteps.length })}
                onClose={() => setStepsSheetTarget(null)}
              >
                <LegendList
                  renderScrollComponent={NativeScrollView}
                  estimatedItemSize={46}
                  data={activeSteps}
                  keyExtractor={(item) => item.id}
                  contentContainerClassName="px-4 pb-8"
                  renderItem={({ item, index }) => (
                    <View className="flex-row gap-3 border-b border-border px-1 py-3">
                      <AppText className="text-sm tabular-nums text-foreground-muted">
                        {index + 1}
                      </AppText>
                      <AppText selectable className="flex-1 text-sm text-foreground">
                        {item.summary}
                      </AppText>
                    </View>
                  )}
                />
              </Sheet>
            );
          })()
        : null}
      {outlineOpen && !props.draftMode ? (
        <ConversationOutlineSheet
          items={outlineItems}
          onClose={() => setOutlineOpen(false)}
          onSelectMessage={handleJumpToOutlineMessage}
        />
      ) : null}
    </View>
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function stripLeadingQualifier(value: string, qualifier: string | null | undefined): string {
  const trimmedQualifier = qualifier?.trim();
  if (!trimmedQualifier) return value;
  const pattern = new RegExp(`^${escapeRegExp(trimmedQualifier)}(?:\\s*[.:/-]\\s*|\\s+)`, "iu");
  return value.replace(pattern, "").trim() || value;
}

function resolveRunProviderDriver(
  provider: ServerProvider | undefined,
  instanceId: string,
  providerInstances: T3ServerConfig["settings"]["providerInstances"] | undefined,
): string {
  if (provider?.driver) return provider.driver;
  const configuredDriver = providerInstances?.[instanceId as ProviderInstanceId]?.driver;
  if (configuredDriver) return configuredDriver;
  const prefix = instanceId.split(/[:_]/u)[0];
  if (prefix && isProviderDriverKind(prefix)) return prefix;
  return instanceId;
}

export interface ThreadRunAttribution {
  readonly label: string;
  readonly provider: string;
  readonly iconUrl?: string | undefined;
  readonly account: string | undefined;
}

export function buildThreadRunAttributionMap(input: {
  readonly runs:
    | ReadonlyArray<{ readonly id: RunId; readonly modelSelection: ModelSelection }>
    | undefined;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly providerInstances: T3ServerConfig["settings"]["providerInstances"] | undefined;
  readonly messages: ReturnType<typeof useMessages>;
}): Map<RunId, ThreadRunAttribution> {
  const providerEntries = (input.providers ?? []).map((candidate) => {
    const rawConfig = input.providerInstances?.[candidate.instanceId]?.config;
    const instanceConfig =
      rawConfig !== null && typeof rawConfig === "object"
        ? (rawConfig as Readonly<Record<string, unknown>>)
        : null;
    const agentId = instanceConfig?.source === "local" ? undefined : instanceConfig?.agentId;
    return {
      ...candidate,
      driverKind: candidate.driver,
      accentColor: normalizeProviderAccentColor(candidate.accentColor),
      acpRegistryAgentId: typeof agentId === "string" ? agentId.trim() || undefined : undefined,
    };
  });

  return new Map(
    (input.runs ?? []).map((run) => {
      const selection = run.modelSelection;
      const providerEntry = providerEntries.find((p) => p.instanceId === selection.instanceId);
      const model = providerEntry?.models.find((candidate) => candidate.slug === selection.model);
      const modelDisplayName =
        formatMobileModelDisplayName(selection.model, model) ?? selection.model;
      const effort = localizeReasoningEffortLabel(
        formatModelSelectionEffort(selection, providerEntry?.models),
        input.messages,
      );
      const resolvedDriver = resolveRunProviderDriver(
        providerEntry,
        selection.instanceId,
        input.providerInstances,
      );

      let account: string | undefined;
      if (providerEntry) {
        const accountName = resolveProviderInstanceDisplayName(providerEntry);
        const showMultiAccount = shouldShowInstanceBadge(providerEntry, providerEntries);
        if (showMultiAccount) {
          account = accountName;
        } else {
          const kindLabel = PROVIDER_DISPLAY_NAMES[providerEntry.driver];
          const isDefaultInstanceName =
            (kindLabel !== undefined && accountName.toLowerCase() === kindLabel.toLowerCase()) ||
            accountName.toLowerCase() === providerEntry.driver.toLowerCase() ||
            (providerEntry.instanceId === defaultInstanceIdForDriver(providerEntry.driver) &&
              (!providerEntry.displayName?.trim() ||
                providerEntry.displayName.trim().toLowerCase() === kindLabel?.toLowerCase()));
          const duplicatesModelPrefix =
            modelDisplayName.toLowerCase() === accountName.toLowerCase() ||
            stripLeadingQualifier(modelDisplayName, accountName) !== modelDisplayName;
          if (!isDefaultInstanceName && !duplicatesModelPrefix) {
            account = accountName;
          }
        }
      }

      return [
        run.id,
        {
          label: [modelDisplayName, effort].filter(Boolean).join(" · "),
          provider: resolvedDriver,
          iconUrl: providerEntry?.iconUrl,
          account,
        },
      ] as const;
    }),
  );
}
