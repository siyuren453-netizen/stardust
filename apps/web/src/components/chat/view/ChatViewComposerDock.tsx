import type {
  EnvironmentProject,
  EnvironmentThreadShell,
  ThreadStructure,
  ThreadStructureRuntime,
} from "@t3tools/client-runtime/state/shell";
import type {
  EnvironmentId,
  ModelSelection,
  ProviderInstanceId,
  RuntimeMode,
  ScopedProjectRef,
  ScopedThreadRef,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import type { UnifiedSettings } from "@t3tools/contracts/settings";
import type { ReactNode, RefObject } from "react";
import type { DraftId, DraftThreadEnvMode } from "../../../composerDraftStore";
import { CodexAutoSwitchCapsule } from "../../../custom/CodexAutoSwitchControls";
import { HeavyLoadQueueBanner } from "../../../custom/HeavyLoadQueueBanner";
import { uiText } from "~/i18n";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "../../../lib/workspaceFocus";
import { shouldShowInstanceBadge, type ProviderInstanceEntry } from "../../../providerInstances";
import type { EnvironmentPresentation } from "../../../state/environments";
import type { useLogicalProjectEnvironments } from "../../../hooks/useLogicalProjectEnvironments";
import { BranchToolbar, type BranchToolbarHandle } from "../../BranchToolbar";
import { BranchToolbarEnvironmentSelector } from "../../BranchToolbarEnvironmentSelector";
import { ComposerContextPermissions } from "../../ComposerContextPermissions";
import { ChatComposer, type ChatComposerHandle, type ChatComposerProps } from "../ChatComposer";
import { ChildThreadApprovals } from "../ChildThreadApprovals";
import {
  ComposerBannerStack,
  ComposerFloatAnchor,
  type ComposerBannerStackItem,
} from "../ComposerBannerStack";
import { ComposerSurface } from "../ComposerSurface";
import { ContextHandoffNotice } from "../ContextHandoffNotice";
import {
  MOBILE_COMPOSER_VIEW_TRANSITION_NAME,
  MOBILE_DRAFT_HEADLINE_VIEW_TRANSITION_NAME,
} from "../draftHeroTransition";
import { DraftHeroHeadline } from "../DraftHeroHeadline";
import { DraftWorkspaceNotice } from "../DraftWorkspaceNotice";
import { NativeChildWorkDialog } from "../NativeChildWorkDialog";
import { ProviderSubagentBar } from "../ProviderSubagentBar";
import { draftRuntimeModeLimitsInstance, draftSupportedRuntimeModes } from "../runtimeModeConfig";
import { SimilarThreadsHint } from "../SimilarThreadsHint";
import { StardustSky, StardustStart } from "../StardustStart";
import { ThreadNowLine } from "../ThreadNow";

type LogicalProjectEnvironmentOption = ReturnType<typeof useLogicalProjectEnvironments>[number];
type ThreadNowWork = Parameters<typeof ThreadNowLine>[0]["item"];
import { ThreadSubagentsBar } from "../ThreadSubagentsBar";
import { ScrollToEndCircleButton } from "../TimelineOverlays";
import {
  deriveHeavyLoadQueueBannerState,
  EMPTY_COMPOSER_BANNER_ITEMS,
  type ParentThreadLink,
} from "./chatViewHelpers";

export interface ChatViewComposerDockProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly routeKind: "server" | "draft";
  readonly draftId: DraftId | null;
  readonly routeThreadRef: ScopedThreadRef;
  readonly routeThreadKey: string;
  readonly activeThread: EnvironmentThreadShell;
  readonly activeThreadShell: EnvironmentThreadShell | null;
  readonly activeThreadRef: ScopedThreadRef | null;
  readonly activeProjectRef: ScopedProjectRef | null;
  readonly activeProject: EnvironmentProject | null;
  readonly activeProjectIsScratch: boolean;
  readonly activeWorkspaceRoot: string | undefined;
  readonly activeMessageCount: number;
  readonly optimisticUserMessageCount: number;
  readonly serverProjection: ThreadStructure | null;
  readonly activeRuntime: ThreadStructureRuntime | null;
  readonly activeLatestRun: EnvironmentThreadShell["latestRun"];
  readonly isServerThread: boolean;
  readonly isLocalDraftThread: boolean;
  readonly isDraftHeroState: boolean;
  readonly isSendBusy: boolean;
  readonly isRevertingCheckpoint: boolean;
  readonly backgroundSubmissionPending: boolean;
  readonly forceExpandedMobileComposer: boolean;
  readonly showProviderSubagentBar: boolean;
  readonly composerMounted: boolean;
  readonly showComposerContextStrip: boolean;
  readonly hasAssistantConversation: boolean;
  readonly assistantCommands?: ReactNode;
  readonly queuedRunEditIsSaving: boolean;
  readonly onOverlayElement: (node: HTMLDivElement | null) => void;
  readonly draftHeroTransitionGroupRef: RefObject<HTMLDivElement | null>;
  readonly draftHeroComposerAnchorRef: RefObject<HTMLDivElement | null>;
  readonly setPetStageHost: (node: HTMLDivElement | null) => void;
  readonly petStageHost: HTMLDivElement | null;
  readonly dockedWork: ThreadNowWork | null;
  readonly showScrollToBottom: boolean;
  readonly isThreadFindActive: boolean;
  readonly scrollToEndUnread: boolean;
  readonly scrollToEndSummary: string | null;
  readonly onScrollToEnd: () => void;
  readonly taskTrail: ReactNode;
  readonly hasPendingSendFeedback: boolean;
  readonly pendingBackgroundTasks: Parameters<
    typeof ThreadSubagentsBar
  >[0]["pendingBackgroundTasks"];
  readonly backgroundWorkRunIsLive: boolean;
  readonly canOperateThread: boolean;
  readonly isStoppingBackgroundWork: boolean;
  readonly onStopBackgroundWork: Parameters<typeof ThreadSubagentsBar>[0]["onStopBackgroundWork"];
  readonly onOpenRelatedThread: Parameters<typeof ThreadSubagentsBar>[0]["onOpenThread"];
  readonly selectedProviderEntry: ProviderInstanceEntry | undefined;
  readonly providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly providerSubagentModelLabel: string;
  readonly providerSubagentEffortLabel: string | null;
  readonly providerSubagentStatus: Parameters<typeof ProviderSubagentBar>[0]["status"];
  readonly parentThreadLink: ParentThreadLink;
  readonly settings: UnifiedSettings;
  readonly manualCompactionProviderAvailable: boolean;
  readonly compactDisabled: boolean;
  readonly activeEnvironmentUnavailable: boolean;
  readonly providerStatuses: ReadonlyArray<ServerProvider>;
  readonly activeProviderInstanceId: ProviderInstanceId | null;
  readonly composerRef: RefObject<ChatComposerHandle | null>;
  readonly composerProps: Omit<ChatComposerProps, "petStageHost" | "footerLeading">;
  readonly hasActivePendingApproval: boolean;
  readonly composerBannerItems: ReadonlyArray<ComposerBannerStackItem>;
  readonly branchToolbarRef: RefObject<BranchToolbarHandle | null>;
  readonly multipleModelSelections: ReadonlyArray<ModelSelection> | null;
  readonly workspaceModesOffered: boolean;
  readonly isGitRepo: boolean;
  readonly knownIsGitRepo: boolean | undefined;
  readonly tracksGitRepositories: boolean;
  readonly envMode: DraftThreadEnvMode;
  readonly onEnvModeChange: (mode: DraftThreadEnvMode) => void;
  readonly startFromOrigin: boolean;
  readonly onStartFromOriginChange: (startFromOrigin: boolean) => void;
  readonly canOverrideServerThreadEnvMode: boolean;
  readonly activeThreadBranch: string | null;
  readonly onActiveThreadBranchOverrideChange: (branch: string | null) => void;
  readonly envLocked: boolean;
  readonly sendInFlightRef: RefObject<boolean>;
  readonly scheduleComposerFocus: () => void;
  readonly canCheckoutPullRequestIntoThread: boolean;
  readonly onCheckoutPullRequestRequest: () => void;
  readonly canChangeEnvironment: boolean;
  readonly onEnvironmentChange: (environmentId: EnvironmentId) => void;
  readonly autoEnvironmentLabel: string | undefined;
  readonly canAutoBalanceEnvironments: boolean;
  readonly loadBalancingEnabled: boolean;
  readonly onAutoEnvironment: () => void;
  readonly logicalProjectEnvironments: ReadonlyArray<LogicalProjectEnvironmentOption>;
  readonly primaryEnvironment: EnvironmentPresentation | null;
  readonly runtimeMode: RuntimeMode;
  readonly activeProviderStatus: ServerProvider | null;
  readonly gitCwd: string | null;
  readonly onRuntimeModeChange: (mode: RuntimeMode) => void;
  readonly terminalOpen: boolean;
}

export function ChatViewComposerDock({
  draftHeroTransitionGroupRef,
  draftHeroComposerAnchorRef,
  composerRef,
  branchToolbarRef,
  sendInFlightRef,
  onOverlayElement,
  setPetStageHost,
  composerProps,
  routeThreadRef,
  activeThreadRef,
  activeProjectRef,
  ...props
}: ChatViewComposerDockProps) {
  const heavyLoadBanner = deriveHeavyLoadQueueBannerState({
    isSendBusy: props.isSendBusy,
    activeRuntime: props.activeRuntime,
    activeLatestRun: props.activeLatestRun,
    serverProjection: props.serverProjection,
  });

  const draftWorkspaceNotice =
    props.draftId && props.activeProject ? (
      <DraftWorkspaceNotice
        draftId={props.draftId}
        project={props.activeProject}
        workspacePath={props.activeWorkspaceRoot ?? props.activeProject.workspaceRoot}
        canChange={() => !props.envLocked && !sendInFlightRef.current}
        workspaceControl={
          props.isDraftHeroState &&
          props.isLocalDraftThread &&
          !props.envLocked &&
          !props.backgroundSubmissionPending &&
          !props.activeProjectIsScratch &&
          (props.knownIsGitRepo === true || props.tracksGitRepositories) ? (
            <BranchToolbar
              layout="draft-home"
              ref={branchToolbarRef}
              forceNewWorktree={props.multipleModelSelections !== null}
              environmentId={props.activeThread.environmentId}
              threadId={props.activeThread.id}
              projectId={props.activeThread.projectId}
              worktreePath={props.activeThread.worktreePath}
              isServerThread={props.isServerThread}
              showGitControls={props.workspaceModesOffered}
              showBranchControls={props.knownIsGitRepo === true}
              draftId={props.draftId}
              onEnvModeChange={props.onEnvModeChange}
              startFromOrigin={props.startFromOrigin}
              onStartFromOriginChange={props.onStartFromOriginChange}
              envMode={props.envMode}
              envLocked={props.envLocked}
              onComposerFocusRequest={props.scheduleComposerFocus}
            />
          ) : null
        }
        environmentControl={
          <BranchToolbarEnvironmentSelector
            compactLabel={
              props.environmentId === props.primaryEnvironment?.environmentId
                ? uiText("Local machine")
                : undefined
            }
            envLocked={props.envLocked}
            environmentId={props.environmentId}
            availableEnvironments={props.logicalProjectEnvironments}
            {...(props.canChangeEnvironment
              ? { onEnvironmentChange: props.onEnvironmentChange }
              : {})}
            autoEnvironmentLabel={props.autoEnvironmentLabel}
            onAutoEnvironment={
              !props.envLocked && props.canAutoBalanceEnvironments && props.loadBalancingEnabled
                ? props.onAutoEnvironment
                : undefined
            }
          />
        }
      />
    ) : null;

  return (
    <div
      {...workspaceAreaProps("composer", 2, props.showProviderSubagentBar ? "Subagent" : undefined)}
      ref={onOverlayElement}
      inert={props.isRevertingCheckpoint}
      data-chat-composer-overlay="true"
      data-stardust-newchat={props.isDraftHeroState || undefined}
      className={cn(
        "scrollbar-gutter-both",
        props.isDraftHeroState
          ? "pointer-events-none absolute inset-0 z-20 flex items-start overflow-y-auto py-6 sm:py-12"
          : "pointer-events-none absolute inset-x-0 bottom-0 z-20 pt-1.5 sm:pt-2",
      )}
    >
      {props.isDraftHeroState ? <StardustSky /> : null}
      <div
        ref={draftHeroTransitionGroupRef}
        className={cn("chat-composer-lane my-auto w-full", !props.isDraftHeroState && "sm:px-5.5")}
      >
        <div
          data-chat-composer-stack="true"
          className="group/composer-stack pointer-events-auto relative z-10 mx-auto w-full max-w-(--chat-content-max-width)"
        >
          {props.assistantCommands}
          {props.isDraftHeroState ? (
            <div className="relative mb-2 sm:mb-3">
              <div
                className="pb-3 sm:pb-4 group-has-data-[composer-shoulder-tab]/composer-stack:pb-0"
                style={
                  props.forceExpandedMobileComposer
                    ? { viewTransitionName: MOBILE_DRAFT_HEADLINE_VIEW_TRANSITION_NAME }
                    : undefined
                }
              >
                <DraftHeroHeadline
                  draftId={props.draftId}
                  activeProjectRef={activeProjectRef}
                  activeProjectTitle={props.activeProject?.title ?? null}
                />
              </div>
            </div>
          ) : null}
          <div
            ref={draftHeroComposerAnchorRef}
            className="relative z-10"
            style={
              props.forceExpandedMobileComposer
                ? { viewTransitionName: MOBILE_COMPOSER_VIEW_TRANSITION_NAME }
                : undefined
            }
          >
            {props.activeMessageCount === 0 &&
            props.optimisticUserMessageCount === 0 &&
            activeProjectRef &&
            !props.activeThread.latestRun ? (
              <SimilarThreadsHint
                key={props.routeThreadKey}
                target={composerProps.composerDraftTarget}
                current={routeThreadRef}
                project={activeProjectRef}
              />
            ) : null}
            <ChildThreadApprovals threadRef={activeThreadRef} />
            {activeThreadRef && !props.isDraftHeroState ? (
              <HeavyLoadQueueBanner
                environmentId={activeThreadRef.environmentId}
                threadId={activeThreadRef.threadId}
                threadStatus={heavyLoadBanner.threadStatus}
                hasActiveTask={heavyLoadBanner.hasActiveTask}
              />
            ) : null}

            <div className="relative">
              {props.composerMounted &&
              props.isDraftHeroState &&
              !props.hasAssistantConversation ? (
                <div
                  ref={setPetStageHost}
                  inert={props.queuedRunEditIsSaving}
                  className="pointer-events-none absolute inset-0"
                />
              ) : null}
              {props.composerMounted && (props.taskTrail || !props.isDraftHeroState) ? (
                <div inert={props.queuedRunEditIsSaving}>
                  {props.dockedWork ? (
                    <div
                      data-docked-work-surface="true"
                      className="surface-glass mx-auto mb-1.5 w-full max-w-(--chat-content-max-width) rounded-xl border border-border/45 px-2.5 py-1.5 [&_[data-thread-now-line]]:px-0 [&_[data-thread-now-line]]:pb-0"
                    >
                      <ThreadNowLine item={props.dockedWork} />
                    </div>
                  ) : null}
                  <ComposerFloatAnchor
                    scrollToEnd={
                      !props.isDraftHeroState ? (
                        <ScrollToEndCircleButton
                          show={props.showScrollToBottom && !props.isThreadFindActive}
                          unread={props.scrollToEndUnread}
                          summary={props.scrollToEndSummary}
                          onScrollToEnd={props.onScrollToEnd}
                        />
                      ) : null
                    }
                  >
                    {props.taskTrail}
                  </ComposerFloatAnchor>
                </div>
              ) : null}
              {!props.isDraftHeroState &&
              props.isServerThread &&
              props.serverProjection &&
              !props.hasPendingSendFeedback ? (
                <div inert={props.queuedRunEditIsSaving}>
                  <ThreadSubagentsBar
                    environmentId={props.activeThread.environmentId}
                    threadId={props.activeThread.id}
                    subagents={props.serverProjection.subagents}
                    runs={props.serverProjection.runs}
                    turnItems={props.serverProjection.turnItems}
                    pendingBackgroundTasks={props.pendingBackgroundTasks}
                    runIsLive={props.backgroundWorkRunIsLive}
                    canOperateThread={props.canOperateThread}
                    isStoppingBackgroundWork={props.isStoppingBackgroundWork}
                    onStopBackgroundWork={props.onStopBackgroundWork}
                    onOpenThread={props.onOpenRelatedThread}
                  />
                </div>
              ) : null}
              <ComposerSurface.Shell contextRow={props.showComposerContextStrip}>
                <ComposerSurface.Host
                  inert={props.queuedRunEditIsSaving}
                  aria-busy={props.queuedRunEditIsSaving}
                >
                  <div className="relative z-10">
                    {props.showProviderSubagentBar ? (
                      <ProviderSubagentBar
                        provider={props.selectedProviderEntry ?? null}
                        showInstanceBadge={
                          props.selectedProviderEntry !== undefined &&
                          shouldShowInstanceBadge(
                            props.selectedProviderEntry,
                            props.providerInstanceEntries,
                          )
                        }
                        modelLabel={props.providerSubagentModelLabel}
                        effortLabel={props.providerSubagentEffortLabel}
                        status={props.providerSubagentStatus}
                        onOpenParent={props.parentThreadLink?.open ?? null}
                        actions={
                          props.selectedProviderEntry?.driverKind === "antigravity" ? (
                            <NativeChildWorkDialog
                              environmentId={props.environmentId}
                              threadId={props.threadId}
                            />
                          ) : null
                        }
                      />
                    ) : null}
                    {!props.composerMounted ? null : (
                      <ChatComposer
                        {...composerProps}
                        bannerItems={
                          props.isDraftHeroState || props.composerBannerItems.length === 0
                            ? EMPTY_COMPOSER_BANNER_ITEMS
                            : props.composerBannerItems
                        }
                        petStageHost={
                          props.isDraftHeroState &&
                          !props.hasAssistantConversation &&
                          !props.hasActivePendingApproval
                            ? props.petStageHost
                            : null
                        }
                        footerLeading={
                          <>
                            {props.isServerThread &&
                            props.activeThreadShell &&
                            props.serverProjection &&
                            props.activeWorkspaceRoot ? (
                              <ContextHandoffNotice
                                battery={!props.hasAssistantConversation}
                                key={props.routeThreadKey}
                                environmentId={props.environmentId}
                                thread={props.activeThreadShell}
                                projection={props.serverProjection}
                                cwd={props.activeWorkspaceRoot}
                                enabled={props.settings.longConversationReminderEnabled}
                                onCompact={
                                  props.manualCompactionProviderAvailable
                                    ? () => composerRef.current?.compactContext()
                                    : undefined
                                }
                                compactDisabled={props.compactDisabled}
                                showThroughput={props.settings.turnThroughputEnabled}
                                disconnected={Boolean(props.activeEnvironmentUnavailable)}
                                disabled={
                                  Boolean(props.activeEnvironmentUnavailable) ||
                                  props.isRevertingCheckpoint
                                }
                              />
                            ) : null}
                            <CodexAutoSwitchCapsule
                              environmentId={props.environmentId}
                              providers={props.providerStatuses}
                              activeInstanceId={props.activeProviderInstanceId}
                            />
                            {props.isDraftHeroState ? null : draftWorkspaceNotice}
                          </>
                        }
                      />
                    )}
                  </div>
                </ComposerSurface.Host>
                <div className="min-h-0">
                  <div
                    data-terminal-open={props.terminalOpen ? "true" : undefined}
                    className="relative z-0"
                  >
                    {props.showComposerContextStrip && !props.isDraftHeroState && (
                      <div className="pointer-events-auto">
                        <BranchToolbar
                          forceNewWorktree={props.multipleModelSelections !== null}
                          ref={branchToolbarRef}
                          environmentId={props.activeThread.environmentId}
                          threadId={props.activeThread.id}
                          projectId={props.activeThread.projectId}
                          worktreePath={props.activeThread.worktreePath}
                          isServerThread={props.isServerThread}
                          showGitControls={props.workspaceModesOffered}
                          showBranchControls={props.isGitRepo}
                          {...(props.routeKind === "draft" && props.draftId
                            ? { draftId: props.draftId }
                            : {})}
                          onEnvModeChange={props.onEnvModeChange}
                          startFromOrigin={props.startFromOrigin}
                          onStartFromOriginChange={props.onStartFromOriginChange}
                          envMode={props.envMode}
                          {...(props.canOverrideServerThreadEnvMode
                            ? {
                                activeThreadBranchOverride: props.activeThreadBranch,
                                onActiveThreadBranchOverrideChange:
                                  props.onActiveThreadBranchOverrideChange,
                              }
                            : {})}
                          envLocked={props.envLocked}
                          onComposerFocusRequest={props.scheduleComposerFocus}
                          {...(props.canCheckoutPullRequestIntoThread
                            ? { onCheckoutPullRequestRequest: props.onCheckoutPullRequestRequest }
                            : {})}
                          {...(props.canChangeEnvironment
                            ? { onEnvironmentChange: props.onEnvironmentChange }
                            : {})}
                          autoEnvironmentLabel={props.autoEnvironmentLabel}
                          onAutoEnvironment={
                            props.draftId &&
                            !props.envLocked &&
                            props.canAutoBalanceEnvironments &&
                            props.loadBalancingEnabled
                              ? props.onAutoEnvironment
                              : undefined
                          }
                          availableEnvironments={props.logicalProjectEnvironments}
                          {...(props.isServerThread
                            ? {}
                            : {
                                trailing: (
                                  <ComposerContextPermissions
                                    environmentId={props.environmentId}
                                    runtimeMode={props.runtimeMode}
                                    supportedRuntimeModes={draftSupportedRuntimeModes(
                                      props.activeProviderStatus?.supportedRuntimeModes,
                                      props.multipleModelSelections,
                                      props.providerStatuses,
                                    )}
                                    instanceId={draftRuntimeModeLimitsInstance(
                                      props.activeProviderStatus?.instanceId,
                                      props.multipleModelSelections,
                                    )}
                                    cwd={props.gitCwd}
                                    onRuntimeModeChange={props.onRuntimeModeChange}
                                  />
                                ),
                              })}
                        />
                      </div>
                    )}
                  </div>
                </div>
              </ComposerSurface.Shell>
              {props.isDraftHeroState && draftWorkspaceNotice ? (
                <div className="relative" data-v10-home-chips>
                  {draftWorkspaceNotice}
                </div>
              ) : null}
              {props.isDraftHeroState ? (
                <StardustStart
                  project={activeProjectRef}
                  target={composerProps.composerDraftTarget}
                />
              ) : null}
              {props.isDraftHeroState && props.composerBannerItems.length > 0 ? (
                <div className="absolute inset-x-0 top-full flex flex-col gap-1 pt-4 [@media(max-height:34rem)]:static">
                  <ComposerBannerStack items={props.composerBannerItems} detached />
                </div>
              ) : null}
            </div>
            <div
              aria-hidden
              className={cn(
                props.isDraftHeroState
                  ? "h-[calc(env(safe-area-inset-bottom)+1rem)] sm:h-[calc(env(safe-area-inset-bottom)+1.25rem)]"
                  : "h-[calc(env(safe-area-inset-bottom)+0.375rem)] sm:h-[calc(env(safe-area-inset-bottom)+14px)]",
              )}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
