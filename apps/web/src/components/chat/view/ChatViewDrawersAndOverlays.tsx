import type {
  EnvironmentProject,
  EnvironmentThreadShell,
  ThreadStructure,
} from "@t3tools/client-runtime/state/shell";
import type {
  EditorId,
  EnvironmentId,
  ModelSelection,
  PreviewAnnotationPayload,
  ProjectScript,
  ProviderInstanceId,
  ResolvedKeybindingsConfig,
  ScopedThreadRef,
  ServerProvider,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts";
import type { RefObject } from "react";
import type {
  ComposerImageAttachment,
  ComposerThreadTarget,
  DraftId,
  DraftThreadEnvMode,
} from "../../../composerDraftStore";
import type { useLogicalProjectEnvironments } from "../../../hooks/useLogicalProjectEnvironments";
import { uiText } from "~/i18n";
import type { SideChatParentPanel } from "../../../lib/sideChatPane";
import type { TerminalContextSelection } from "../../../lib/terminalContext";
import {
  previewMiniPlayerSourceKey,
  type selectThreadPreviewMiniPlayer,
} from "../../../previewMiniPlayerStore";
import type { ThreadPreviewState } from "../../../previewStateStore";
import { type RightPanelSurface, useRightPanelStore } from "../../../rightPanelStore";
import type { resolveLocalCheckoutBranchMismatch } from "../../BranchToolbar.logic";
import { PersistentThreadTerminalDrawer } from "../../PersistentThreadTerminals";
import { ThreadPreviewMiniPlayer } from "../../preview/ThreadPreviewMiniPlayer";
import { usePreviewSession } from "../../preview/usePreviewSession";
import { LinkPullRequestDialogHost } from "../../pullRequest/LinkPullRequestDialog";
import type { ChatComposerHandle } from "../ChatComposer";
import {
  BranchRestoreConfirmHost,
  DeviceSetupDialogHost,
  PullRequestThreadDialogHost,
  RevertConfirmHost,
} from "../ChatOverlayHosts";
import { ChatRightPanel } from "../ChatRightPanel";
import { ChatTerminalDrawers } from "../ChatTerminalDrawers";
import { ExpandedImageDialogHost } from "../ExpandedImageDialog";
import {
  PanelLayoutControls,
  type PanelLayoutControlsProps,
  RightPanelMaximizeControl,
} from "../PanelLayoutControls";
import { RightPanelSurfaceContent } from "../RightPanelSurfaceContent";
import { ThreadDetailsPanel } from "../ThreadDetailsPanel";
import { ThreadVisitWatermark } from "../ThreadVisitWatermark";
import type { TerminalLaunchContext } from "../useChatTerminalActions";
import { EMPTY_USAGE_LIMIT_SOURCES } from "./chatViewHelpers";

type LogicalProjectEnvironmentOption = ReturnType<typeof useLogicalProjectEnvironments>[number];
type ThreadPreviewMiniPlayerState = NonNullable<ReturnType<typeof selectThreadPreviewMiniPlayer>>;
type LocalCheckoutBranchMismatch = NonNullable<
  ReturnType<typeof resolveLocalCheckoutBranchMismatch>
>;

function PreviewSessionSync(props: { readonly threadRef: ScopedThreadRef }) {
  usePreviewSession(props.threadRef);
  return null;
}

export interface ChatViewCanvasOverlaysProps {
  readonly canOperatePreview: boolean;
  readonly activeThreadRef: ScopedThreadRef | null;
  readonly activeThreadKey: string | null;
  readonly activeEnvironmentServerBrowser: boolean;
  readonly embedded: boolean;
  readonly shownPreviewMiniPlayer: ThreadPreviewMiniPlayerState | null;
  readonly hasParentPanel: boolean;
  readonly localCheckoutBranchMismatch: LocalCheckoutBranchMismatch | null;
  readonly canWriteSourceControl: boolean;
  readonly onConfirmBranchRestore: Parameters<typeof BranchRestoreConfirmHost>[0]["onConfirm"];
  readonly activeThread: EnvironmentThreadShell;
  readonly serverProjection: ThreadStructure | null;
  readonly currentRouteThreadKeyRef: RefObject<string | null>;
  readonly routeThreadKey: string;
  readonly composerRef: RefObject<ChatComposerHandle | null>;
  readonly scheduleComposerFocus: () => void;
  readonly threadPanelPopoverAnchorRef: RefObject<HTMLDivElement | null>;
  readonly threadPanelPopoverHandle: Parameters<typeof ThreadDetailsPanel>[0]["handle"];
  readonly multipleModelSelections: ReadonlyArray<ModelSelection> | null;
  readonly isServerThread: boolean;
  readonly draftId: DraftId | null;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly activeProject: EnvironmentProject | null;
  readonly activeProjectScripts: ReadonlyArray<ProjectScript>;
  readonly preferredScriptId: string | null;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly availableEditors: ReadonlyArray<EditorId>;
  readonly showOpenInPicker: boolean;
  readonly backgroundThread: boolean;
  readonly rightPanelOpen: boolean;
  readonly renderedRightPanelSurface: RightPanelSurface | null;
  readonly gitCwd: string | null;
  readonly workspaceRevision: string | null;
  readonly isGitRepo: boolean;
  readonly workspaceModesOffered: boolean;
  readonly envLocked: boolean;
  readonly logicalProjectEnvironments: ReadonlyArray<LogicalProjectEnvironmentOption>;
  readonly autoEnvironmentLabel: string | undefined;
  readonly canAutoBalanceEnvironments: boolean;
  readonly loadBalancingEnabled: boolean;
  readonly onAutoEnvironment: () => void;
  readonly canChangeEnvironment: boolean;
  readonly onEnvironmentChange: (environmentId: EnvironmentId) => void;
  readonly onEnvModeChange: (mode: DraftThreadEnvMode) => void;
  readonly envMode: DraftThreadEnvMode;
  readonly canOverrideServerThreadEnvMode: boolean;
  readonly activeThreadBranch: string | null;
  readonly onActiveThreadBranchOverrideChange: (branch: string | null) => void;
  readonly startFromOrigin: boolean;
  readonly onStartFromOriginChange: (startFromOrigin: boolean) => void;
  readonly canCheckoutPullRequestIntoThread: boolean;
  readonly onCheckoutPullRequestRequest: () => void;
  readonly onOpenChanges: () => void;
  readonly onRunProjectScript: Parameters<typeof ThreadDetailsPanel>[0]["onRunProjectScript"];
  readonly onAddProjectScript: Parameters<typeof ThreadDetailsPanel>[0]["onAddProjectScript"];
  readonly onUpdateProjectScript: Parameters<typeof ThreadDetailsPanel>[0]["onUpdateProjectScript"];
  readonly onDeleteProjectScript: Parameters<typeof ThreadDetailsPanel>[0]["onDeleteProjectScript"];
  readonly activeProviderInstanceId: ProviderInstanceId | null;
  readonly activeUsageModel: string | null;
  readonly providerStatuses: ReadonlyArray<ServerProvider>;
  readonly usageLimitSources: UsageLimitSourceSnapshots | undefined;
  readonly activeContextWindow: Parameters<typeof ThreadDetailsPanel>[0]["usage"]["contextWindow"];
  readonly onPreparedPullRequestThread: Parameters<
    typeof PullRequestThreadDialogHost
  >[0]["onPrepared"];
}

export function ChatViewCanvasOverlays({
  currentRouteThreadKeyRef,
  composerRef,
  threadPanelPopoverAnchorRef,
  ...props
}: ChatViewCanvasOverlaysProps) {
  return (
    <>
      {props.canOperatePreview &&
      props.activeThreadRef &&
      props.activeEnvironmentServerBrowser &&
      !props.embedded ? (
        <PreviewSessionSync threadRef={props.activeThreadRef} />
      ) : null}
      {props.activeThreadRef && props.shownPreviewMiniPlayer && !props.embedded ? (
        <ThreadPreviewMiniPlayer
          key={`${props.activeThreadKey}:${previewMiniPlayerSourceKey(props.shownPreviewMiniPlayer.source)}`}
          threadRef={props.activeThreadRef}
          miniPlayer={props.shownPreviewMiniPlayer}
        />
      ) : null}
      {props.hasParentPanel ? null : (
        <>
          <BranchRestoreConfirmHost
            threadKey={props.activeThreadKey}
            threadBranch={props.localCheckoutBranchMismatch?.threadBranch ?? ""}
            canWriteSourceControl={props.canWriteSourceControl}
            onConfirm={props.onConfirmBranchRestore}
          />

          <ThreadDetailsPanel
            continuation={{
              thread: props.activeThread,
              projection: props.serverProjection ?? null,
              onQuote: (text) => {
                if (currentRouteThreadKeyRef.current !== props.routeThreadKey) return false;
                const inserted =
                  composerRef.current?.insertTextAtEnd(text, {
                    ensureLeadingBoundary: true,
                  }) ?? false;
                if (inserted) props.scheduleComposerFocus();
                return inserted;
              },
            }}
            onAttachArtifactFiles={(files) => {
              if (currentRouteThreadKeyRef.current !== props.routeThreadKey)
                throw new Error(
                  uiText("Return to the original conversation to reattach the file."),
                );
              composerRef.current?.addDroppedFiles(files);
              props.scheduleComposerFocus();
            }}
            anchor={threadPanelPopoverAnchorRef}
            handle={props.threadPanelPopoverHandle}
            forceNewWorktree={props.multipleModelSelections !== null}
            environmentId={props.activeThread.environmentId}
            threadId={props.activeThread.id}
            projectId={props.activeThread.projectId}
            worktreePath={props.activeThread.worktreePath}
            isServerThread={props.isServerThread}
            {...(props.draftId ? { draftId: props.draftId } : {})}
            composerDraftTarget={props.composerDraftTarget}
            activeProjectName={props.activeProject?.title}
            activeProjectScripts={props.activeProject ? props.activeProjectScripts : undefined}
            preferredScriptId={props.preferredScriptId}
            keybindings={props.keybindings}
            availableEditors={props.availableEditors}
            showOpenInPicker={props.showOpenInPicker}
            openInShortcutEnabled={
              !props.backgroundThread &&
              !(
                props.rightPanelOpen &&
                props.renderedRightPanelSurface?.kind === "file" &&
                props.renderedRightPanelSurface.attachment === undefined
              )
            }
            gitCwd={props.gitCwd}
            workspaceMutationId={props.workspaceRevision}
            isGitRepo={props.isGitRepo}
            offersWorkspaceModes={props.workspaceModesOffered}
            envLocked={props.envLocked}
            availableEnvironments={props.logicalProjectEnvironments}
            autoEnvironmentLabel={props.autoEnvironmentLabel}
            onAutoEnvironment={
              props.draftId &&
              !props.envLocked &&
              props.canAutoBalanceEnvironments &&
              props.loadBalancingEnabled
                ? props.onAutoEnvironment
                : undefined
            }
            {...(props.canChangeEnvironment
              ? { onEnvironmentChange: props.onEnvironmentChange }
              : {})}
            onEnvModeChange={props.onEnvModeChange}
            envMode={props.envMode}
            {...(props.canOverrideServerThreadEnvMode
              ? {
                  activeThreadBranchOverride: props.activeThreadBranch,
                  onActiveThreadBranchOverrideChange: props.onActiveThreadBranchOverrideChange,
                }
              : {})}
            startFromOrigin={props.startFromOrigin}
            onStartFromOriginChange={props.onStartFromOriginChange}
            {...(props.canCheckoutPullRequestIntoThread
              ? { onCheckoutPullRequestRequest: props.onCheckoutPullRequestRequest }
              : {})}
            onComposerFocusRequest={props.scheduleComposerFocus}
            {...(props.isServerThread && props.isGitRepo
              ? { onOpenChanges: props.onOpenChanges }
              : {})}
            onRunProjectScript={props.onRunProjectScript}
            onAddProjectScript={props.onAddProjectScript}
            onUpdateProjectScript={props.onUpdateProjectScript}
            onDeleteProjectScript={props.onDeleteProjectScript}
            usage={{
              providerInstanceId: props.activeProviderInstanceId,
              model: props.activeUsageModel,
              providers: props.providerStatuses,
              sources: props.usageLimitSources ?? EMPTY_USAGE_LIMIT_SOURCES,
              contextWindow: props.activeContextWindow,
            }}
          />

          <PullRequestThreadDialogHost
            threadKey={props.activeThreadKey}
            environmentId={props.activeThread.environmentId}
            threadId={props.activeThread.id}
            cwd={props.activeProject?.workspaceRoot ?? null}
            onPrepared={props.onPreparedPullRequestThread}
          />
        </>
      )}
    </>
  );
}

export function ChatViewTerminalDrawerHost(props: {
  readonly embedded: boolean;
  readonly splitPane: boolean;
  readonly splitTerminalDrawerPresent: boolean;
  readonly activeThreadRef: ScopedThreadRef | null;
  readonly activeThreadKey: string | null;
  readonly routeThreadKey: string;
  readonly keepAliveHidden: boolean;
  readonly terminalOpen: boolean;
  readonly composerReservedHeight: number;
  readonly launchContext: TerminalLaunchContext | null;
  readonly splitShortcutLabel: string | undefined;
  readonly splitVerticalShortcutLabel: string | undefined;
  readonly newShortcutLabel: string | undefined;
  readonly closeShortcutLabel: string | undefined;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly onAddTerminalContext: (selection: TerminalContextSelection) => void;
}) {
  if (!props.embedded) {
    return (
      <ChatTerminalDrawers
        activeThreadKey={props.activeThreadKey}
        activeTerminalOpen={!props.keepAliveHidden && props.terminalOpen}
        composerHeight={props.composerReservedHeight}
        launchContext={props.launchContext}
        splitShortcutLabel={props.splitShortcutLabel}
        splitVerticalShortcutLabel={props.splitVerticalShortcutLabel}
        newShortcutLabel={props.newShortcutLabel}
        closeShortcutLabel={props.closeShortcutLabel}
        keybindings={props.keybindings}
        onAddTerminalContext={props.onAddTerminalContext}
      />
    );
  }
  if (props.splitPane && props.activeThreadRef && props.splitTerminalDrawerPresent) {
    return (
      <PersistentThreadTerminalDrawer
        key={props.activeThreadKey ?? props.routeThreadKey}
        threadRef={props.activeThreadRef}
        threadId={props.activeThreadRef.threadId}
        active
        composerHeight={props.composerReservedHeight}
        launchContext={props.launchContext}
        splitShortcutLabel={props.splitShortcutLabel}
        splitVerticalShortcutLabel={props.splitVerticalShortcutLabel}
        newShortcutLabel={props.newShortcutLabel}
        closeShortcutLabel={props.closeShortcutLabel}
        keybindings={props.keybindings}
        onAddTerminalContext={props.onAddTerminalContext}
      />
    );
  }
  return null;
}

export interface ChatViewRightPanelHostProps {
  readonly rightPanelPresent: boolean;
  readonly activeThreadRef: ScopedThreadRef | null;
  readonly activeThreadKey: string | null;
  readonly activeThread: EnvironmentThreadShell;
  readonly activeThreadShell: EnvironmentThreadShell | null;
  readonly hasParentPanel: boolean;
  readonly shouldUsePlanSidebarSheet: boolean;
  readonly workspaceLayoutElement: HTMLDivElement | null;
  readonly panelAnimationsActive: boolean;
  readonly panelAnimationDurationMs: number;
  readonly onCloseSheet: () => void;
  readonly rightPanelOpen: boolean;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly getShortcutContext: Parameters<typeof ChatRightPanel>[0]["getShortcutContext"];
  readonly effectiveRightPanelMaximized: boolean;
  readonly rightPanelMaximized: boolean;
  readonly onToggleRightPanelMaximized: () => void;
  readonly panelToggleControlProps: PanelLayoutControlsProps;
  readonly inlineRightPanelOwnsTitleBar: boolean;
  readonly splitManagedHeader: boolean;
  readonly paneToolbarTarget: HTMLElement | null;
  readonly isMobile: boolean;
  readonly terminalOpen: boolean;
  readonly splitPane: boolean;
  readonly renderedRightPanelSurfaces: ReadonlyArray<RightPanelSurface>;
  readonly renderedRightPanelSurface: RightPanelSurface | null;
  readonly activeRightPanelSurfaceId: string | null;
  readonly pendingFileSurfaceIds: ReadonlySet<string>;
  readonly activePreviewState: ThreadPreviewState;
  readonly resolvePreviewRuntimeTabId: ((tabId: string) => string) | undefined;
  readonly activeTerminalLabelsById: ReadonlyMap<string, string>;
  readonly onActivate: NonNullable<Parameters<typeof ChatRightPanel>[0]["onActivate"]>;
  readonly onCloseSurface: NonNullable<Parameters<typeof ChatRightPanel>[0]["onCloseSurface"]>;
  readonly onOpenInMainView: NonNullable<Parameters<typeof ChatRightPanel>[0]["onOpenInMainView"]>;
  readonly onCloseOtherSurfaces: NonNullable<
    Parameters<typeof ChatRightPanel>[0]["onCloseOtherSurfaces"]
  >;
  readonly onCloseSurfacesToRight: NonNullable<
    Parameters<typeof ChatRightPanel>[0]["onCloseSurfacesToRight"]
  >;
  readonly onCloseAllSurfaces: NonNullable<
    Parameters<typeof ChatRightPanel>[0]["onCloseAllSurfaces"]
  >;
  readonly onMoveSurface: NonNullable<Parameters<typeof ChatRightPanel>[0]["onMoveSurface"]>;
  readonly onCopyFilePath: NonNullable<Parameters<typeof ChatRightPanel>[0]["onCopyFilePath"]>;
  readonly onAddBrowser: NonNullable<Parameters<typeof ChatRightPanel>[0]["onAddBrowser"]>;
  readonly onAddBrowserInProfile: NonNullable<
    Parameters<typeof ChatRightPanel>[0]["onAddBrowserInProfile"]
  >;
  readonly onDuplicateBrowser: NonNullable<
    Parameters<typeof ChatRightPanel>[0]["onDuplicateBrowser"]
  >;
  readonly onAddTerminal: () => void;
  readonly onAddDiff: () => void;
  readonly onAddFiles: () => void;
  readonly onAddPullRequest: () => void;
  readonly onAddPullRequests: () => void;
  readonly onAddDevice: () => void;
  readonly onAddSideChat: (() => void) | undefined;
  readonly browserAvailable: boolean;
  readonly canOperatePreview: boolean;
  readonly hasActiveProject: boolean;
  readonly canOperateTerminal: boolean;
  readonly isServerThread: boolean;
  readonly diffAvailable: boolean;
  readonly pullRequestSurfaceAvailable: boolean;
  readonly linkedItemsSurfaceAvailable: boolean;
  readonly sideChatAvailable: boolean;
  readonly sideChatDisabledReason: string | null;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly configuredPreviewUrls: ReadonlyArray<string>;
  readonly workspaceMutationId: string | null;
  readonly workspaceRevision: string | null;
  readonly onSendAnnotation: (
    annotation: PreviewAnnotationPayload,
    image: ComposerImageAttachment | null,
  ) => Promise<boolean>;
  readonly sideChatParentPanel: SideChatParentPanel;
  readonly terminalLaunchContext: TerminalLaunchContext | null;
  readonly onAddTerminalContext: (selection: TerminalContextSelection) => void;
  readonly onSplitTerminal: NonNullable<
    Parameters<typeof RightPanelSurfaceContent>[0]["terminal"]["onSplitTerminal"]
  >;
  readonly onSplitTerminalVertical: NonNullable<
    Parameters<typeof RightPanelSurfaceContent>[0]["terminal"]["onSplitTerminalVertical"]
  >;
  readonly onActiveTerminalChange: NonNullable<
    Parameters<typeof RightPanelSurfaceContent>[0]["terminal"]["onActiveTerminalChange"]
  >;
  readonly onCloseTerminal: NonNullable<
    Parameters<typeof RightPanelSurfaceContent>[0]["terminal"]["onCloseTerminal"]
  >;
  readonly splitShortcutLabel: string | undefined;
  readonly splitVerticalShortcutLabel: string | undefined;
  readonly newShortcutLabel: string | undefined;
  readonly closeShortcutLabel: string | undefined;
  readonly pullRequestsCapabilityKnown: boolean;
  readonly supportsPullRequests: boolean;
  readonly visiblePullRequests: Parameters<
    typeof RightPanelSurfaceContent
  >[0]["pullRequest"]["pullRequests"];
  readonly linkedThreadPullRequest: Parameters<
    typeof RightPanelSurfaceContent
  >[0]["pullRequest"]["linkedPullRequest"];
  readonly pullRequestsSurfaceAvailable: boolean;
  readonly visiblePullRequestCount: number;
  readonly issuesSupported: boolean;
  readonly activeProject: EnvironmentProject | null;
  readonly activeWorkspaceRoot: string | undefined;
  readonly availableEditors: ReadonlyArray<EditorId>;
  readonly onOpenFile: (filePath: string) => void;
  readonly onFilePendingChange: (relativePath: string, pending: boolean) => void;
}

export function ChatViewRightPanelHost(props: ChatViewRightPanelHostProps) {
  if (!props.rightPanelPresent || !props.activeThreadRef || props.hasParentPanel) {
    return null;
  }
  const threadRef = props.activeThreadRef;
  return (
    <ChatRightPanel
      sheet={props.shouldUsePlanSidebarSheet}
      workspaceLayoutElement={props.workspaceLayoutElement}
      widthStorageKey={`t3code:preview-panel-width:${props.activeThreadKey}`}
      sheetAnimationDurationMs={props.panelAnimationsActive ? props.panelAnimationDurationMs : 0}
      onCloseSheet={props.onCloseSheet}
      open={props.rightPanelOpen}
      keybindings={props.keybindings}
      getShortcutContext={props.getShortcutContext}
      maximized={props.effectiveRightPanelMaximized}
      layoutControls={
        props.rightPanelOpen ? (
          <div className="mr-px flex items-center gap-1">
            <RightPanelMaximizeControl
              maximized={props.rightPanelMaximized}
              onToggle={props.onToggleRightPanelMaximized}
            />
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
          </div>
        ) : null
      }
      surfaces={props.renderedRightPanelSurfaces}
      environmentId={threadRef.environmentId}
      activeSurfaceId={props.renderedRightPanelSurface?.id ?? null}
      pendingSurfaceIds={props.pendingFileSurfaceIds}
      previewSessions={props.activePreviewState.sessions}
      desktopByTabId={props.activePreviewState.desktopByTabId}
      previewRuntimeTabId={props.resolvePreviewRuntimeTabId}
      terminalLabelsById={props.activeTerminalLabelsById}
      onActivate={props.onActivate}
      onCloseSurface={props.onCloseSurface}
      onOpenInMainView={props.onOpenInMainView}
      onRenameDevice={(surfaceId, title) => {
        useRightPanelStore.getState().renameDevice(threadRef, surfaceId, title);
      }}
      onCloseOtherSurfaces={props.onCloseOtherSurfaces}
      onCloseSurfacesToRight={props.onCloseSurfacesToRight}
      onCloseAllSurfaces={props.onCloseAllSurfaces}
      onMoveSurface={props.onMoveSurface}
      onCopyFilePath={props.onCopyFilePath}
      onAddBrowser={props.onAddBrowser}
      onAddBrowserInProfile={props.onAddBrowserInProfile}
      onDuplicateBrowser={props.onDuplicateBrowser}
      onAddTerminal={props.onAddTerminal}
      onAddDiff={props.onAddDiff}
      onAddFiles={props.onAddFiles}
      onAddPullRequest={props.onAddPullRequest}
      onAddPullRequests={props.onAddPullRequests}
      onAddDevice={props.onAddDevice}
      onAddSideChat={props.onAddSideChat}
      browserAvailable={props.canOperatePreview && props.browserAvailable}
      terminalAvailable={props.hasActiveProject && props.canOperateTerminal}
      diffAvailable={props.isServerThread && props.diffAvailable}
      filesAvailable={props.hasActiveProject}
      pullRequestAvailable={props.pullRequestSurfaceAvailable}
      pullRequestsAvailable={props.linkedItemsSurfaceAvailable}
      deviceAvailable={props.activeThreadRef !== null}
      sideChatAvailable={props.sideChatAvailable}
      sideChatDisabledReason={props.sideChatDisabledReason}
    >
      <RightPanelSurfaceContent
        surface={props.renderedRightPanelSurface}
        activeSurfaceId={props.activeRightPanelSurfaceId}
        threadRef={threadRef}
        environmentId={props.activeThread.environmentId}
        visible={props.rightPanelOpen}
        composerDraftTarget={props.composerDraftTarget}
        keybindings={props.keybindings}
        configuredPreviewUrls={props.configuredPreviewUrls}
        workspaceMutationId={props.workspaceMutationId}
        workspaceRevision={props.workspaceRevision}
        getShortcutContext={props.getShortcutContext}
        onSendAnnotation={props.onSendAnnotation}
        onCloseSurface={props.onCloseSurface}
        sideChatParentPanel={props.sideChatParentPanel}
        terminal={{
          launchContext: props.terminalLaunchContext,
          keybindings: props.keybindings,
          onAddTerminalContext: props.onAddTerminalContext,
          onSplitTerminal: props.onSplitTerminal,
          onSplitTerminalVertical: props.onSplitTerminalVertical,
          onNewTerminal: props.onAddTerminal,
          onActiveTerminalChange: props.onActiveTerminalChange,
          onCloseTerminal: props.onCloseTerminal,
          splitShortcutLabel: props.splitShortcutLabel,
          splitVerticalShortcutLabel: props.splitVerticalShortcutLabel,
          newShortcutLabel: props.newShortcutLabel,
          closeShortcutLabel: props.closeShortcutLabel,
        }}
        pullRequest={{
          capabilityKnown: props.pullRequestsCapabilityKnown,
          supported: props.supportsPullRequests,
          projectId: props.activeThread.projectId,
          pullRequests: props.visiblePullRequests,
          linkedPullRequest: props.linkedThreadPullRequest,
          branchPullRequest:
            props.activeThreadShell?.branchPullRequest ?? props.activeThread.branchPullRequest,
          onBack:
            props.pullRequestsSurfaceAvailable && props.visiblePullRequestCount > 1
              ? props.onAddPullRequests
              : undefined,
        }}
        issuesSupported={props.issuesSupported}
        files={{
          projectId: props.activeProject?.id,
          projectName: props.activeProject?.title ?? null,
          workspaceRoot: props.activeWorkspaceRoot,
          availableEditors: props.availableEditors,
          pendingSurfaceIds: props.pendingFileSurfaceIds,
          onOpenFile: props.onOpenFile,
          onPendingChange: props.onFilePendingChange,
        }}
      />
    </ChatRightPanel>
  );
}

export function ChatViewRootDialogs(props: {
  readonly hasParentPanel: boolean;
  readonly keepAliveHidden: boolean;
  readonly embedded: boolean;
  readonly isHiddenThread: boolean;
  readonly routeThreadKey: string;
  readonly routeThreadRef: ScopedThreadRef;
  readonly activeThreadKey: string | null;
  readonly activeThreadRef: ScopedThreadRef | null;
  readonly environmentId: EnvironmentId;
  readonly activeThreadWorktreePath: string | null;
  readonly serverProjection: ThreadStructure | null;
  readonly deviceState: Parameters<typeof DeviceSetupDialogHost>[0]["state"];
  readonly onConfirmRevert: Parameters<typeof RevertConfirmHost>[0]["onConfirm"];
}) {
  return (
    <>
      {props.hasParentPanel || props.keepAliveHidden ? null : (
        <DeviceSetupDialogHost
          threadKey={props.activeThreadKey}
          threadRef={props.activeThreadRef}
          state={props.deviceState}
        />
      )}
      {props.keepAliveHidden ? null : (
        <RevertConfirmHost
          threadKey={props.routeThreadKey}
          environmentId={props.environmentId}
          taskFolderPath={props.activeThreadWorktreePath}
          projection={props.serverProjection}
          worktreePath={props.activeThreadWorktreePath}
          onConfirm={props.onConfirmRevert}
        />
      )}
      {props.embedded || props.keepAliveHidden ? null : <LinkPullRequestDialogHost />}
      {props.isHiddenThread ? null : <ThreadVisitWatermark threadRef={props.routeThreadRef} />}
      {props.keepAliveHidden ? null : <ExpandedImageDialogHost threadKey={props.routeThreadKey} />}
    </>
  );
}
