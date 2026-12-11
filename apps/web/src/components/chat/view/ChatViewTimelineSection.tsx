import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { HandoffEndpoints } from "@t3tools/client-runtime/handoff";
import { queuedRunEditBlockedReason } from "@t3tools/client-runtime/queued-run-edit";
import type {
  EnvironmentThreadShell,
  ThreadStructure,
  ThreadStructureRuntime,
} from "@t3tools/client-runtime/state/shell";
import {
  announcedRun,
  isDetailBehindShell,
} from "@t3tools/client-runtime/state/thread-activity-announcement";
import type {
  AssistantCitation,
  ChatFileAttachment,
  EnvironmentId,
  MessageId,
  ProviderApprovalDecision,
  ResolvedKeybindingsConfig,
  ResponseContextRecord,
  RunId,
  RuntimeRequestId,
  ScopedThreadRef,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import type { CodexArtifactTemplate } from "@t3tools/shared/codexArtifactTemplates";
import type { ThreadFailureActionKind } from "@t3tools/shared/failureDiagnostics";
import type { LegendListRef } from "@legendapp/list/react";
import { useGT, useMessages } from "gt-react";
import type { Dispatch, ReactNode, RefObject, SetStateAction } from "react";
import { shortcutLabelForCommand } from "../../../keybindings";
import type { AssistantCitationSourceAnchor } from "../../../lib/assistantTextSelection";
import type { SideChatParentPanel } from "../../../lib/sideChatPane";
import { cn } from "../../../lib/utils";
import { workspaceAreaProps } from "../../../lib/workspaceFocus";
import type { PendingApproval, PendingUserInput } from "../../../session-logic";
import type { TaskProgressSnapshot } from "../../../taskProgress";
import type { ThreadSyncPhase } from "../../../threadSync";
import type { ChatMessage, TurnDiffSummary } from "../../../types";
import type { AssistantCitationRequest } from "../AssistantCitationSource";
import { ChatBannerLane } from "../ChatBannerLane";
import { WorkspaceMutationIdContext } from "../ChatMarkdownMedia";
import type { ExpandedImagePreview } from "../ExpandedImagePreview";
import { GuestPendingMessages } from "../GuestShareControls";
import type { MessagesTimelineHistoryControls } from "../MessagesTimeline";
import { QueuedRunsControl, type QueuedRunsControlHandle } from "../QueuedRunsControl";
import { SendFeedback } from "../SendFeedback";
import { StardustParticles } from "../StardustParticles";
import { TaskPlanSummary } from "../TaskPlanSummary";
import type { taskTrailDetails } from "../taskTrailModel";
import { ThreadNow } from "../ThreadNow";
import { ThreadTimeline } from "../ThreadTimeline";
import { HandoffRow } from "../V2LifecycleRow";
import { EMPTY_RUNS, type ParentThreadLink } from "./chatViewHelpers";

type SendFeedbackNotice = Parameters<typeof SendFeedback>[0]["feedback"];
type TaskTrailDetails = ReturnType<typeof taskTrailDetails>;
type ThreadNowAttention = NonNullable<Parameters<typeof ThreadNow>[0]["attention"]>;
type ThreadNowWork = NonNullable<Parameters<typeof ThreadNow>[0]["work"]>;
type WorktreeSetupState = NonNullable<Parameters<typeof ThreadTimeline>[0]["worktreeSetup"]>;

export interface ChatViewTimelineSectionProps {
  readonly environmentId: EnvironmentId;
  readonly routeThreadKey: string;
  readonly activeThread: EnvironmentThreadShell;
  readonly activeThreadShell: EnvironmentThreadShell | null;
  readonly activeThreadKey: string | null;
  readonly routeThreadDetailRef: ScopedThreadRef | null;
  readonly displayedTimelineKey: string;
  readonly displayedThreadRef: ScopedThreadRef | null;
  readonly serverProjection: ThreadStructure | null;
  readonly serverRuntime: ThreadStructureRuntime | null;
  readonly isServerThread: boolean;
  readonly isWorking: boolean;
  readonly isHiddenThread: boolean;
  readonly embedded: boolean;
  readonly assistantConversation?:
    | {
        readonly name: string;
        readonly greeting: ReactNode;
        readonly responseAvatar?: ReactNode;
        readonly responseFooter?: ReactNode;
      }
    | undefined;
  readonly parentPanel: SideChatParentPanel | undefined;
  readonly hasActiveProject: boolean;
  readonly runsOutsideHostCheckout: boolean;
  readonly canOperateThread: boolean;
  readonly canOperateTerminal: boolean;
  readonly visibleProviderStatus: ServerProvider | null;
  readonly providerStatusDismissalKey: string | null;
  readonly onOpenProviderSetup: Parameters<typeof ChatBannerLane>[0]["onOpenProviderSetup"];
  readonly timelineThreadError: string | null;
  readonly threadErrorIsServerRuntimeError: boolean;
  readonly threadErrorBannerKey: string | null;
  readonly setThreadError: (targetThreadId: ThreadId | null, error: string | null) => void;
  readonly setThreadErrorBannerDismissTick: Dispatch<SetStateAction<number>>;
  readonly fallbackModelLabel: string | null;
  readonly diagnosticBusyAction: ThreadFailureActionKind | null;
  readonly onSwitchFallbackModel: (() => void) | undefined;
  readonly onRetryFailure: (() => void) | undefined;
  readonly onRestoreCheckpoint: (() => void) | undefined;
  readonly onOpenLogs: (() => void) | undefined;
  readonly onAdjustPermissions: (() => void) | undefined;
  readonly hasTimelineTopBanner: boolean;
  readonly timelineEmpty: boolean;
  readonly threadDetailLoading: boolean;
  readonly workspaceMutationId: string | null;
  readonly approvalsInTaskTrail: boolean;
  readonly composerMounted: boolean;
  readonly pendingApprovals: ReadonlyArray<PendingApproval>;
  readonly heldApprovalRequestIds: ReadonlySet<string>;
  readonly respondingRequestIds: ReadonlyArray<RuntimeRequestId>;
  readonly onRespondToApproval: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
  readonly timelineEntriesInput: Parameters<typeof ThreadTimeline>[0]["entriesInput"];
  readonly draftTimelineEntries: Parameters<typeof ThreadTimeline>[0]["draftEntries"];
  readonly threadSyncPhase: ThreadSyncPhase | null;
  readonly citationRequest: AssistantCitationRequest | null;
  readonly citationHistory: NonNullable<Parameters<typeof ThreadTimeline>[0]["citationHistory"]>;
  readonly onCiteAssistantText: (
    citation: AssistantCitation,
    sourceAnchor: AssistantCitationSourceAnchor,
  ) => boolean;
  readonly onAskSelectionInSideChat: ((citation: AssistantCitation) => void) | undefined;
  readonly onReplyToResponse: (response: ResponseContextRecord) => boolean;
  readonly onRunShellCommand: (command: string) => void;
  readonly runlessWorkActive: boolean;
  readonly isCompacting: boolean;
  readonly activePendingApproval: PendingApproval | null;
  readonly activePendingUserInput: PendingUserInput | null;
  readonly activeWorkStartedAt: string | null;
  readonly providerStartingLabel: string | null;
  readonly providerStarting: Exclude<
    Parameters<typeof ThreadTimeline>[0]["providerStarting"],
    undefined
  >;
  readonly worktreeSetup: WorktreeSetupState | null;
  readonly onCancelWorktreeSetup: () => void;
  readonly retryableWorkspacePreparationRunIds: ReadonlySet<RunId>;
  readonly onRetryWorkspacePreparation: (runId: RunId) => void;
  readonly draftId: string | null;
  readonly onWorktreeSetupWorkLocally: () => void;
  readonly onOpenWorktreeSetupTerminal:
    | Parameters<typeof ThreadTimeline>[0]["onOpenWorktreeSetupTerminal"]
    | null;
  readonly isPreparingWorktree: boolean;
  readonly legendListRef: RefObject<LegendListRef | null>;
  readonly providerStatuses: ReadonlyArray<ServerProvider>;
  readonly activeActivityRun: EnvironmentThreadShell["latestRun"];
  readonly activeLatestRun: EnvironmentThreadShell["latestRun"];
  readonly usageLimitRunId: RunId | null;
  readonly activeRunningTurnId: RunId | null;
  readonly turnDiffSummaries: ReadonlyArray<TurnDiffSummary>;
  readonly isProviderSubagent: boolean;
  readonly onOpenToolDiff: NonNullable<Parameters<typeof ThreadTimeline>[0]["onOpenToolDiff"]>;
  readonly onForkFromRun: NonNullable<Parameters<typeof ThreadTimeline>[0]["onForkFromRun"]>;
  readonly onOpenRelatedThread: NonNullable<Parameters<typeof ThreadTimeline>[0]["onOpenThread"]>;
  readonly parentThreadLink: ParentThreadLink;
  readonly workflowOpening: Exclude<
    Parameters<typeof ThreadTimeline>[0]["workflowOpening"],
    undefined
  >;
  readonly supportsConversationRollback: boolean;
  readonly threadStartCheckpointAvailable: boolean;
  readonly availableRevertTurnCounts: ReadonlySet<number>;
  readonly onRevertTimelineTurn: (turnCount: number, messageId: MessageId) => void;
  readonly onUseArtifactTemplate: (template: CodexArtifactTemplate) => void;
  readonly onSendAppMessage: (text: string) => Promise<void>;
  readonly isRevertingCheckpoint: boolean;
  readonly onExpandTimelineImage: (preview: ExpandedImagePreview) => void;
  readonly onFileOpen: (attachment: ChatFileAttachment) => void;
  readonly onFileDownload: (attachment: ChatFileAttachment) => Promise<void>;
  readonly gitCwd: string | null;
  readonly resolvedTheme: "light" | "dark";
  readonly timestampFormat: TimestampFormat;
  readonly activeWorkspaceRoot: string | undefined;
  readonly timelineSkills: ServerProvider["skills"];
  readonly timelineAnchorMessageId: MessageId | null;
  readonly onTimelineAnchorReady: NonNullable<
    Parameters<typeof ThreadTimeline>[0]["onAnchorReady"]
  >;
  readonly onTimelineAnchorSizeChanged: NonNullable<
    Parameters<typeof ThreadTimeline>[0]["onAnchorSizeChanged"]
  >;
  readonly composerTimelineInset: number;
  readonly timelineLiveFollowEnabled: boolean;
  readonly onIsAtEndChange: (atEnd: boolean) => void;
  readonly attachTimelineViewport: NonNullable<
    Parameters<typeof ThreadTimeline>[0]["onViewportAttach"]
  >;
  readonly onTimelineFooterGrow: () => void;
  readonly isDraftHeroState: boolean;
  readonly composerReservedHeight: number;
  readonly threadHistoryControls: MessagesTimelineHistoryControls | undefined;
  readonly sendFeedback: SendFeedbackNotice | null;
  readonly optimisticUserMessages: ReadonlyArray<ChatMessage>;
  readonly taskSummary: {
    readonly planKey: string;
    readonly progress: TaskProgressSnapshot;
    readonly details: TaskTrailDetails | undefined;
  } | null;
  readonly onOpenFileSurface: (filePath: string) => void;
  readonly pendingHandoff: HandoffEndpoints | null;
  readonly attentionNow: ThreadNowAttention | null;
  readonly timelineWork: ThreadNowWork | null;
  readonly shownThreadSyncPhase: ThreadSyncPhase | null;
  readonly goalNow: Parameters<typeof ThreadNow>[0]["goal"];
  readonly threadStatusLine: ReactNode;
  readonly pendingGuestMessageCount: number;
  readonly hasQueuedTurns: boolean;
  readonly queuedRunsControlRef: RefObject<QueuedRunsControlHandle | null>;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly editingQueuedRunId: RunId | null;
  readonly openQuestionCount: number;
  readonly onEditQueuedRun: Parameters<typeof QueuedRunsControl>[0]["onEditQueuedRun"];
  readonly onCancelEditQueuedRun: () => void;
}

export function ChatViewTimelineSection({
  legendListRef,
  queuedRunsControlRef,
  ...props
}: ChatViewTimelineSectionProps) {
  const gt = useGT();
  const messages = useMessages();
  const conversationArea = workspaceAreaProps("conversation", 1, gt("Conversation"));

  const pendingSendFeedback =
    props.sendFeedback &&
    props.optimisticUserMessages.some((message) => message.id === props.sendFeedback?.messageId) ? (
      <SendFeedback feedback={props.sendFeedback} />
    ) : null;
  const taskSummaryElement = props.taskSummary ? (
    <TaskPlanSummary
      key={props.taskSummary.planKey}
      progress={props.taskSummary.progress}
      details={props.taskSummary.details}
      onOpenFile={props.onOpenFileSurface}
    />
  ) : null;
  const hasThreadNow =
    props.attentionNow !== null ||
    props.timelineWork !== null ||
    props.goalNow !== null ||
    props.shownThreadSyncPhase !== null;
  const queuedRunsControl = props.isServerThread ? (
    <QueuedRunsControl
      ref={queuedRunsControlRef}
      steerShortcutLabel={shortcutLabelForCommand(props.keybindings, "thread.steerQueuedMessage", {
        context: { terminalFocus: false },
      })}
      editShortcutLabel={shortcutLabelForCommand(props.keybindings, "thread.editQueuedMessage", {
        context: { composerFocus: true },
      })}
      environmentId={props.activeThread.environmentId}
      threadId={props.activeThread.id}
      optimisticMessages={props.optimisticUserMessages}
      editingRunId={props.editingQueuedRunId}
      editBlockedReason={queuedRunEditBlockedReason(
        { openQuestionCount: props.openQuestionCount },
        messages,
      )}
      onEditQueuedRun={props.onEditQueuedRun}
      onCancelEdit={props.onCancelEditQueuedRun}
      timestampFormat={props.timestampFormat}
      onOpenThread={props.onOpenRelatedThread}
      onImageExpand={props.onExpandTimelineImage}
    />
  ) : null;

  const timelineFooter =
    pendingSendFeedback === null &&
    taskSummaryElement === null &&
    props.pendingHandoff === null &&
    !hasThreadNow &&
    props.threadStatusLine === null &&
    props.pendingGuestMessageCount === 0 &&
    !props.hasQueuedTurns ? null : (
      <>
        {pendingSendFeedback}
        {taskSummaryElement}
        {props.pendingHandoff === null ? null : (
          <div className="chat-content-lane">
            <HandoffRow
              environmentId={props.environmentId}
              endpoints={props.pendingHandoff}
              providers={props.providerStatuses}
              pending
            />
          </div>
        )}
        {pendingSendFeedback === null ? (
          <ThreadNow
            key={props.routeThreadKey}
            attention={props.attentionNow}
            work={props.timelineWork}
            syncPhase={props.shownThreadSyncPhase}
            goal={props.goalNow}
          />
        ) : null}
        {props.threadStatusLine}
        {props.pendingGuestMessageCount > 0 && props.isServerThread ? (
          <GuestPendingMessages
            threadRef={scopeThreadRef(props.activeThread.environmentId, props.activeThread.id)}
            onImageExpand={props.onExpandTimelineImage}
            onFileOpen={props.onFileOpen}
          />
        ) : null}
        {props.hasQueuedTurns ? queuedRunsControl : null}
      </>
    );

  return (
    <>
      <ChatBannerLane
        environmentId={props.activeThread.environmentId}
        providerStatus={props.visibleProviderStatus}
        providerStatusDismissalKey={props.providerStatusDismissalKey}
        onOpenProviderSetup={props.onOpenProviderSetup}
        threadId={props.activeThread.id}
        threadError={props.timelineThreadError}
        threadErrorClass={
          props.threadErrorIsServerRuntimeError
            ? (props.serverRuntime?.lastErrorClass ?? null)
            : null
        }
        threadErrorCode={
          props.threadErrorIsServerRuntimeError
            ? (props.serverRuntime?.lastErrorCode ?? null)
            : null
        }
        threadErrorBannerKey={props.threadErrorBannerKey}
        setThreadError={props.setThreadError}
        setThreadErrorBannerDismissTick={props.setThreadErrorBannerDismissTick}
        fallbackModelLabel={props.fallbackModelLabel}
        diagnosticBusyAction={props.diagnosticBusyAction}
        onSwitchFallbackModel={props.onSwitchFallbackModel}
        onRetryFailure={props.onRetryFailure}
        onRestoreCheckpoint={props.onRestoreCheckpoint}
        onOpenLogs={props.onOpenLogs}
        onAdjustPermissions={props.onAdjustPermissions}
      />
      <div
        {...conversationArea}
        data-chat-conversation-area="true"
        className={cn(
          "relative flex min-h-0 flex-1 flex-col",
          props.assistantConversation ? "bg-card" : "bg-background",
        )}
      >
        {props.embedded || props.assistantConversation ? null : (
          <StardustParticles busy={props.isWorking || props.isHiddenThread} />
        )}
        {props.timelineEmpty && !props.threadDetailLoading
          ? props.assistantConversation?.greeting
          : null}
        <WorkspaceMutationIdContext value={props.workspaceMutationId}>
          <ThreadTimeline
            keepAlivePoolEnabled={!props.embedded && props.assistantConversation === undefined}
            approvalsInTaskTrail={props.approvalsInTaskTrail}
            approvalsInComposer={props.composerMounted && !props.assistantConversation}
            pendingApprovals={props.pendingApprovals}
            heldApprovalRequestIds={props.heldApprovalRequestIds}
            respondingRequestIds={props.respondingRequestIds}
            onRespondToApproval={props.onRespondToApproval}
            canOperateThread={props.canOperateThread}
            threadDetailRef={props.routeThreadDetailRef}
            entriesInput={props.timelineEntriesInput}
            draftEntries={props.isServerThread ? null : props.draftTimelineEntries}
            activeThreadKey={props.activeThreadKey}
            syncing={props.threadSyncPhase !== null}
            detailLoading={props.threadDetailLoading}
            citationRequest={props.citationRequest}
            citationHistory={props.citationHistory}
            onCiteAssistantText={props.onCiteAssistantText}
            onAskSelectionInSideChat={props.onAskSelectionInSideChat}
            onReplyToResponse={props.onReplyToResponse}
            {...(props.hasActiveProject && !props.runsOutsideHostCheckout
              ? { onRunShellCommand: props.parentPanel?.runShellCommand ?? props.onRunShellCommand }
              : {})}
            isWorking={props.isWorking}
            runlessWorkActive={props.runlessWorkActive}
            isCompacting={props.isCompacting}
            awaitingUser={
              props.activePendingApproval !== null
                ? "approval"
                : props.activePendingUserInput !== null ||
                    props.activeThreadShell?.hasPendingUserInput === true
                  ? "input"
                  : null
            }
            awaitingRequestId={
              props.activePendingApproval?.requestId ??
              props.activePendingUserInput?.requestId ??
              null
            }
            activeTurnStartedAt={props.activeWorkStartedAt}
            providerStartingLabel={props.providerStartingLabel}
            providerStarting={props.providerStarting}
            worktreeSetup={props.worktreeSetup}
            onCancelWorktreeSetup={props.onCancelWorktreeSetup}
            retryableWorkspacePreparationRunIds={props.retryableWorkspacePreparationRunIds}
            onRetryWorkspacePreparation={props.onRetryWorkspacePreparation}
            {...(props.draftId
              ? { onWorktreeSetupWorkLocally: props.onWorktreeSetupWorkLocally }
              : {})}
            {...(props.onOpenWorktreeSetupTerminal
              ? { onOpenWorktreeSetupTerminal: props.onOpenWorktreeSetupTerminal }
              : {})}
            isPreparingWorktree={props.isPreparingWorktree}
            footer={timelineFooter}
            listRef={legendListRef}
            runs={props.serverProjection?.runs ?? EMPTY_RUNS}
            providers={props.providerStatuses}
            assistantName={
              props.assistantConversation?.name ??
              (props.serverProjection?.thread.assistantProfile
                ? props.serverProjection.thread.title
                : undefined)
            }
            assistantConversationMode={props.assistantConversation !== undefined}
            assistantResponseAvatar={props.assistantConversation?.responseAvatar}
            assistantResponseFooter={props.assistantConversation?.responseFooter}
            assistantResponseModel={
              props.assistantConversation ? props.activeThread.modelSelection : undefined
            }
            latestRun={props.activeActivityRun}
            usageLimitRunId={props.usageLimitRunId}
            announcedRun={announcedRun(props.activeActivityRun, props.serverProjection?.runs ?? [])}
            detailBehindShell={isDetailBehindShell(
              props.activeLatestRun,
              props.activeThreadShell?.latestRun ?? null,
            )}
            runningRunId={props.activeRunningTurnId}
            turnDiffSummaries={props.turnDiffSummaries}
            activeThreadEnvironmentId={
              props.displayedThreadRef?.environmentId ?? props.activeThread.environmentId
            }
            routeThreadKey={props.displayedTimelineKey}
            displayThreadKey={props.displayedTimelineKey}
            announceTurnStatus={!props.isProviderSubagent}
            onOpenToolDiff={props.parentPanel?.openToolDiff ?? props.onOpenToolDiff}
            {...(props.embedded ? {} : { onForkFromRun: props.onForkFromRun })}
            onOpenThread={props.onOpenRelatedThread}
            parentThreadLink={props.parentThreadLink}
            workflowOpening={props.workflowOpening}
            supportsConversationRollback={props.supportsConversationRollback}
            threadStartCheckpointAvailable={props.threadStartCheckpointAvailable}
            availableRevertTurnCounts={props.availableRevertTurnCounts}
            onRevertToTurnCount={props.onRevertTimelineTurn}
            onUseArtifactTemplate={props.onUseArtifactTemplate}
            onSendAppMessage={props.onSendAppMessage}
            isRevertingCheckpoint={props.isRevertingCheckpoint}
            onImageExpand={props.onExpandTimelineImage}
            onFileOpen={props.onFileOpen}
            onFileDownload={props.onFileDownload}
            markdownCwd={props.gitCwd ?? undefined}
            resolvedTheme={props.resolvedTheme}
            timestampFormat={props.timestampFormat}
            workspaceRoot={props.activeWorkspaceRoot}
            skills={props.timelineSkills}
            anchorMessageId={props.timelineAnchorMessageId}
            onAnchorReady={props.onTimelineAnchorReady}
            onAnchorSizeChanged={props.onTimelineAnchorSizeChanged}
            contentInsetEndAdjustment={props.composerTimelineInset}
            liveFollowEnabled={props.timelineLiveFollowEnabled}
            onIsAtEndChange={props.onIsAtEndChange}
            onViewportAttach={props.attachTimelineViewport}
            onFooterGrow={props.onTimelineFooterGrow}
            hideEmptyPlaceholder={
              props.isDraftHeroState ||
              props.threadDetailLoading ||
              props.assistantConversation !== undefined
            }
            emptyPlaceholderInset={props.composerReservedHeight}
            topFadeEnabled={
              !props.hasTimelineTopBanner && props.assistantConversation !== undefined
            }
            {...(props.threadHistoryControls === undefined
              ? {}
              : { historyControls: props.threadHistoryControls })}
          />
        </WorkspaceMutationIdContext>
      </div>
    </>
  );
}
