import { selectEligibleThreadSubagents } from "@t3tools/client-runtime/state/thread-subagent-rows";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
  ThreadStructure,
} from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  EllipsisIcon,
  FolderIcon,
  GitCompareArrowsIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { ThreadSwarmBoardDrawer } from "../../../custom/ThreadSwarmBoardDrawer";
import { cn } from "~/lib/utils";
import { Button } from "../../ui/button";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { Popover, PopoverPopup, PopoverTrigger } from "../../ui/popover";
import { ChatHeader } from "../ChatHeader";
import {
  PanelLayoutControls,
  type PanelLayoutControlsProps,
  RightPanelMaximizeControl,
  ThreadPanelHeaderControl,
  WorkspaceTitlebarControls,
} from "../PanelLayoutControls";
import { ThreadSubagentsPopover } from "../ThreadSubagentsPopover";
import { TopbarDiffPill } from "../TopbarDiffPill";
import { collectSwarmCandidateIds } from "./chatViewHelpers";

export interface ChatViewHeaderControlsProps {
  readonly environmentId: EnvironmentId;
  readonly activeThread: EnvironmentThreadShell;
  readonly activeThreadShell: EnvironmentThreadShell | null;
  readonly serverProjection: ThreadStructure | null;
  readonly isServerThread: boolean;
  readonly isWorking: boolean;
  readonly isMobile: boolean;
  readonly diffAvailable: boolean;
  readonly diffOpen: boolean;
  readonly gitStatusCwd: string | null;
  readonly onToggleDiff: () => void;
  readonly splitManagedHeader: boolean;
  readonly splitPane: boolean;
  readonly embedded: boolean;
  readonly keepAliveHidden: boolean;
  readonly hasParentPanel: boolean;
  readonly hasAssistantConversation: boolean;
  readonly assistantHeader?: ReactNode;
  readonly paneToolbarTarget: HTMLElement | null;
  readonly panelToggleControlProps: PanelLayoutControlsProps;
  readonly terminalOpen: boolean;
  readonly rightPanelOpen: boolean;
  readonly rightPanelControlsAtRoot: boolean;
  readonly rightPanelControlsInPanel: boolean;
  readonly inlineRightPanelOwnsTitleBar: boolean;
  readonly shouldUsePlanSidebarSheet: boolean;
  readonly rightPanelMaximized: boolean;
  readonly rightPanelFillsPane: boolean;
  readonly panelAnimationsActive: boolean;
  readonly onToggleRightPanelMaximized: () => void;
  readonly threadPanelPopoverAnchorRef: RefObject<HTMLDivElement | null>;
  readonly activeProject: EnvironmentProject | null;
  readonly activeThreadBranch: string | null;
  readonly activeMachineLabel: string | null;
  readonly activeMachineTooltip: string | null;
  readonly activeMachineKind: Parameters<typeof ChatHeader>[0]["machineKind"];
  readonly waiting: "approval" | "input" | undefined;
  readonly headerParentThreadLink: { readonly threadId: ThreadId; readonly title: string } | null;
  readonly onOpenRelatedThread: Parameters<typeof ChatHeader>[0]["onOpenThread"];
  readonly onNewThreadInProject: () => void;
  readonly activeDraftLogicalProjectKey: string | undefined;
  readonly onOpenFiles: () => void;
  readonly onOpenDraftProjectSettings: () => void;
  readonly threadFindEnabled: boolean;
  readonly onFindInThread: (threadRef: ScopedThreadRef) => void;
}

function ChatViewTopbarDiffControl(props: {
  readonly isMobile: boolean;
  readonly isServerThread: boolean;
  readonly diffAvailable: boolean;
  readonly diffUsesPaneToolbar: boolean;
  readonly environmentId: EnvironmentId;
  readonly gitStatusCwd: string | null;
  readonly diffOpen: boolean;
  readonly onToggleDiff: () => void;
}) {
  const gt = useGT();
  if (props.isMobile || !props.isServerThread || !props.diffAvailable) return null;
  return (
    <>
      <div
        className={cn(
          "hidden",
          props.diffUsesPaneToolbar ? "lg:flex" : "@min-[48rem]/quota-header:flex",
        )}
      >
        <TopbarDiffPill
          environmentId={props.environmentId}
          cwd={props.gitStatusCwd}
          diffOpen={props.diffOpen}
          onToggleDiff={props.onToggleDiff}
        />
      </div>
      <div className={props.diffUsesPaneToolbar ? "lg:hidden" : "@min-[48rem]/quota-header:hidden"}>
        <SharedTooltipTrigger
          label={gt("Toggle code changes panel")}
          side="bottom"
          render={
            <Button
              type="button"
              size="icon-sm"
              variant="ghost-muted"
              aria-pressed={props.diffOpen}
              aria-label={gt("Toggle code changes panel")}
              data-topbar-diff-toggle=""
              onClick={props.onToggleDiff}
            />
          }
        >
          <GitCompareArrowsIcon aria-hidden />
        </SharedTooltipTrigger>
      </div>
    </>
  );
}

export function ChatViewRootTitlebarControls(props: {
  readonly environmentId: EnvironmentId;
  readonly activeThread: EnvironmentThreadShell;
  readonly activeThreadShell: EnvironmentThreadShell | null;
  readonly serverProjection: ThreadStructure | null;
  readonly isServerThread: boolean;
  readonly isWorking: boolean;
  readonly isMobile: boolean;
  readonly diffAvailable: boolean;
  readonly diffOpen: boolean;
  readonly gitStatusCwd: string | null;
  readonly onToggleDiff: () => void;
  readonly splitManagedHeader: boolean;
  readonly splitPane: boolean;
  readonly embedded: boolean;
  readonly keepAliveHidden: boolean;
  readonly paneToolbarTarget: HTMLElement | null;
  readonly panelToggleControlProps: PanelLayoutControlsProps;
  readonly terminalOpen: boolean;
  readonly rightPanelOpen: boolean;
  readonly rightPanelControlsAtRoot: boolean;
  readonly rightPanelControlsInPanel: boolean;
  readonly inlineRightPanelOwnsTitleBar: boolean;
  readonly shouldUsePlanSidebarSheet: boolean;
  readonly rightPanelMaximized: boolean;
  readonly rightPanelFillsPane: boolean;
  readonly panelAnimationsActive: boolean;
  readonly onToggleRightPanelMaximized: () => void;
}) {
  const swarmCandidateIds = collectSwarmCandidateIds({
    activeThreadId: props.activeThread.id,
    activeThreadShell: props.activeThreadShell,
    serverProjection: props.serverProjection,
  });
  const swarmBoardControl = (
    <ThreadSwarmBoardDrawer
      environmentId={props.activeThread.environmentId}
      candidateIds={swarmCandidateIds}
      watchActive={props.isWorking}
    />
  );
  const diffUsesPaneToolbar = props.splitManagedHeader || props.paneToolbarTarget !== null;
  const topbarDiffControl = (
    <ChatViewTopbarDiffControl
      isMobile={props.isMobile}
      isServerThread={props.isServerThread}
      diffAvailable={props.diffAvailable}
      diffUsesPaneToolbar={diffUsesPaneToolbar}
      environmentId={props.environmentId}
      gitStatusCwd={props.gitStatusCwd}
      diffOpen={props.diffOpen}
      onToggleDiff={props.onToggleDiff}
    />
  );
  const panelToggleControls = (
    <PanelLayoutControls
      compact
      {...props.panelToggleControlProps}
      showThreadPanelControl={
        !props.inlineRightPanelOwnsTitleBar ||
        props.splitManagedHeader ||
        props.paneToolbarTarget !== null
      }
      showTerminalControl={!props.isMobile || props.terminalOpen}
      showRightPanelControl={!props.isMobile || props.rightPanelOpen}
      showSplitWorkbenchControl={!props.splitPane && !props.isMobile}
    />
  );
  const paneToolbarControls =
    props.paneToolbarTarget !== null && !props.rightPanelControlsInPanel
      ? createPortal(
          <>
            {topbarDiffControl}
            {swarmBoardControl}
            {props.rightPanelOpen &&
            !props.shouldUsePlanSidebarSheet &&
            !props.rightPanelFillsPane ? (
              <RightPanelMaximizeControl
                compact
                maximized={props.rightPanelMaximized}
                onToggle={props.onToggleRightPanelMaximized}
              />
            ) : null}
            <PanelLayoutControls
              {...props.panelToggleControlProps}
              compact
              showThreadPanelControl
              showTerminalControl={!props.isMobile || props.terminalOpen}
              showRightPanelControl={!props.isMobile || props.rightPanelOpen}
              showSplitWorkbenchControl={!props.splitPane && !props.isMobile}
            />
          </>,
          props.paneToolbarTarget,
        )
      : null;

  const showRootLayoutControls =
    props.paneToolbarTarget === null &&
    !props.embedded &&
    !props.keepAliveHidden &&
    (props.rightPanelControlsAtRoot ||
      (props.splitManagedHeader && !props.rightPanelControlsInPanel));

  return (
    <>
      {paneToolbarControls}
      {showRootLayoutControls ? (
        <WorkspaceTitlebarControls
          showMaximizeControl={!props.shouldUsePlanSidebarSheet}
          rightPanelOpen={props.rightPanelOpen}
          animationsActive={props.panelAnimationsActive}
          maximized={props.rightPanelMaximized}
          onToggleMaximized={props.onToggleRightPanelMaximized}
        >
          <div className="flex h-full items-center gap-1.5">
            {props.splitManagedHeader ? topbarDiffControl : null}
            {props.splitManagedHeader ? swarmBoardControl : null}
            {panelToggleControls}
          </div>
        </WorkspaceTitlebarControls>
      ) : null}
    </>
  );
}

export function ChatViewColumnHeader({
  environmentId,
  activeThread,
  activeThreadShell,
  serverProjection,
  isServerThread,
  isWorking,
  isMobile,
  diffAvailable,
  diffOpen,
  gitStatusCwd,
  onToggleDiff,
  splitManagedHeader,
  splitPane,
  hasParentPanel,
  hasAssistantConversation,
  assistantHeader,
  paneToolbarTarget,
  panelToggleControlProps,
  terminalOpen,
  rightPanelOpen,
  rightPanelControlsAtRoot,
  rightPanelControlsInPanel,
  inlineRightPanelOwnsTitleBar,
  threadPanelPopoverAnchorRef,
  activeProject,
  activeThreadBranch,
  activeMachineLabel,
  activeMachineTooltip,
  activeMachineKind,
  waiting,
  headerParentThreadLink,
  onOpenRelatedThread,
  onNewThreadInProject,
  activeDraftLogicalProjectKey,
  onOpenFiles,
  onOpenDraftProjectSettings,
  threadFindEnabled,
  onFindInThread,
}: ChatViewHeaderControlsProps) {
  const gt = useGT();
  if (hasAssistantConversation) {
    return <>{assistantHeader}</>;
  }
  if (hasParentPanel) {
    return null;
  }
  if (splitManagedHeader || splitPane) {
    return (
      <div
        ref={threadPanelPopoverAnchorRef}
        aria-hidden
        className="pointer-events-none h-0 w-full shrink-0"
      />
    );
  }
  const swarmCandidateIds = collectSwarmCandidateIds({
    activeThreadId: activeThread.id,
    activeThreadShell,
    serverProjection,
  });
  const diffUsesPaneToolbar = splitManagedHeader || paneToolbarTarget !== null;
  const topbarDiffControl = (
    <ChatViewTopbarDiffControl
      isMobile={isMobile}
      isServerThread={isServerThread}
      diffAvailable={diffAvailable}
      diffUsesPaneToolbar={diffUsesPaneToolbar}
      environmentId={environmentId}
      gitStatusCwd={gitStatusCwd}
      diffOpen={diffOpen}
      onToggleDiff={onToggleDiff}
    />
  );
  const panelToggleControls = (
    <PanelLayoutControls
      compact
      {...panelToggleControlProps}
      showThreadPanelControl={
        !inlineRightPanelOwnsTitleBar || splitManagedHeader || paneToolbarTarget !== null
      }
      showTerminalControl={!isMobile || terminalOpen}
      showRightPanelControl={!isMobile || rightPanelOpen}
      showSplitWorkbenchControl={!splitPane && !isMobile}
    />
  );
  const primaryPanelControls = (
    <PanelLayoutControls
      compact
      {...panelToggleControlProps}
      showThreadPanelControl={false}
      showTerminalControl={!isMobile || terminalOpen}
      showRightPanelControl={!isMobile || rightPanelOpen}
      showSplitWorkbenchControl={false}
    />
  );
  const secondaryPanelControls = (
    <PanelLayoutControls
      compact
      {...panelToggleControlProps}
      showThreadPanelControl={
        !inlineRightPanelOwnsTitleBar || splitManagedHeader || paneToolbarTarget !== null
      }
      showTerminalControl={false}
      showRightPanelControl={false}
      showSplitWorkbenchControl={!splitPane && !isMobile}
    />
  );
  const threadPanelHeaderControl = <ThreadPanelHeaderControl {...panelToggleControlProps} />;
  const secondaryToolsPopover = (
    <Popover>
      <PopoverTrigger
        render={
          <Button size="icon-sm" variant="ghost-muted" aria-label={gt("More thread tools")} />
        }
      >
        <SlidersHorizontalIcon className="size-3.5" aria-hidden />
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="end" width="sm" padding="compact">
        <div className="flex flex-col gap-1">
          <p className="px-2 py-1 text-xs font-medium text-muted-foreground">
            {gt("Thread tools")}
          </p>
          {isServerThread && activeProject ? (
            <button
              type="button"
              onClick={onOpenFiles}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-accent"
            >
              <FolderIcon className="size-3.5 text-muted-foreground" aria-hidden />
              <span>{gt("File explorer")}</span>
            </button>
          ) : null}
          <div className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs text-muted-foreground">
            <span>{gt("Panels and layout")}</span>
            {secondaryPanelControls}
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
  const overflowControls = (
    <Popover>
      <PopoverTrigger
        render={
          <Button size="icon-sm" variant="ghost-muted" aria-label={gt("More thread tools")} />
        }
      >
        <EllipsisIcon />
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="end" width="sm" padding="compact">
        <div className="flex flex-col gap-1">
          <p className="px-2 py-1 text-xs font-medium text-muted-foreground">
            {gt("Thread tools")}
          </p>
          <div className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs text-muted-foreground">
            <span>{gt("Code changes")}</span>
            {topbarDiffControl}
          </div>
          {isServerThread && activeProject ? (
            <button
              type="button"
              onClick={onOpenFiles}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-accent"
            >
              <FolderIcon className="size-3.5 text-muted-foreground" aria-hidden />
              <span>{gt("File explorer")}</span>
            </button>
          ) : null}
          <div className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs text-muted-foreground">
            <span>{gt("Panels and layout")}</span>
            {panelToggleControls}
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );

  return (
    <div ref={threadPanelPopoverAnchorRef} className="relative @container/quota-header">
      <ChatHeader
        activeThreadEnvironmentId={activeThread.environmentId}
        activeThreadId={activeThread.id}
        isServerThread={isServerThread}
        activeThreadTitle={activeThread.title}
        activeThreadLinkOrigin={activeThreadShell?.linkOrigin?.label ?? null}
        activeProject={activeProject}
        branch={activeThreadBranch}
        machineLabel={activeMachineLabel}
        machineTooltip={activeMachineTooltip}
        machineKind={activeMachineKind}
        waiting={waiting}
        actions={
          paneToolbarTarget === null && !rightPanelControlsAtRoot && !rightPanelControlsInPanel ? (
            <>
              <div className="hidden items-center gap-0.5 @min-[44rem]/quota-header:flex">
                {topbarDiffControl}
                {primaryPanelControls}
                {secondaryToolsPopover}
              </div>
              <div className="@min-[44rem]/quota-header:hidden">{overflowControls}</div>
            </>
          ) : inlineRightPanelOwnsTitleBar ? (
            <>
              {threadPanelHeaderControl}
              {overflowControls}
            </>
          ) : null
        }
        parentThreadLink={headerParentThreadLink}
        onOpenThread={onOpenRelatedThread}
        rightPanelOpen={inlineRightPanelOwnsTitleBar}
        onOpenFiles={onOpenFiles}
        onNewThreadInProject={onNewThreadInProject}
        subagentsControl={
          !isMobile &&
          isServerThread &&
          serverProjection &&
          selectEligibleThreadSubagents(serverProjection.subagents, serverProjection.runs).length >
            0 ? (
            <ThreadSubagentsPopover
              environmentId={activeThread.environmentId}
              threadId={activeThread.id}
              subagents={serverProjection.subagents}
              runs={serverProjection.runs}
              turnItems={serverProjection.turnItems}
              onOpenThread={onOpenRelatedThread}
            />
          ) : undefined
        }
        swarmBoardControl={
          paneToolbarTarget !== null && !rightPanelControlsInPanel ? null : (
            <ThreadSwarmBoardDrawer
              environmentId={activeThread.environmentId}
              candidateIds={swarmCandidateIds}
              watchActive={isWorking}
            />
          )
        }
        {...(activeDraftLogicalProjectKey
          ? { onOpenProjectSettings: onOpenDraftProjectSettings }
          : {})}
        {...(threadFindEnabled ? { onFindInThread } : {})}
      />
    </div>
  );
}
