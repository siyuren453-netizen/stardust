import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import { displayThreadTitle } from "~/i18n";

import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { T, useGT, useLocale, Var } from "gt-react";
import { PageTopBar } from "../shell/PageTopBar";
import { ContextInspectorToggle } from "../shell/ContextInspectorToggle";
import { DirectionAStatusMark, type DirectionAStatus } from "../shell/DirectionAStatusMark";
import { formatShortRepoName } from "../../lib/shortRepoName";
import {
  ChevronDownIcon,
  Columns2Icon,
  GitCompareArrowsIcon,
  InfoIcon,
  Minimize2Icon,
  MoreHorizontalIcon,
  PanelRightIcon,
  TerminalIcon,
} from "lucide-react";
import {
  memo,
  use,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { BotThreadHeaderContext } from "../../custom/botThreadHeaderContext";
import { isTrailingDoubleClick } from "../Sidebar.logic";
import { Badge } from "../ui/badge";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";
import { useThreadActionMenu } from "~/hooks/useThreadActionMenu";
import { readLocalApi } from "~/localApi";
import { threadEnvironment } from "../../state/threads";
import { canShareWithGuestAtom } from "./guestShareAvailability";
import { useAtomValue } from "@effect/atom-react";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { observeResize } from "~/lib/observeResize";
import { formatContextWindowTokens } from "~/lib/contextWindow";
import { textDirection } from "~/textDirection";
import { useClientSettings } from "../../hooks/useSettings";
import { GuestShareIndicator } from "./GuestShareControls";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

interface ChatHeaderOverflowTools {
  readonly showDiff?: boolean;
  readonly diffOpen?: boolean;
  readonly onToggleDiff?: () => void;
  readonly showThreadPanel?: boolean;
  readonly threadPanelOpen?: boolean;
  readonly onToggleThreadPanel?: () => void;
  readonly showTerminal?: boolean;
  readonly terminalOpen?: boolean;
  readonly onToggleTerminal?: () => void;
  readonly showRightPanel?: boolean;
  readonly rightPanelOpen?: boolean;
  readonly onToggleRightPanel?: () => void;
  readonly showSplit?: boolean;
  readonly onOpenSplit?: () => void;
  readonly compactBeforeSendTokens?: number | null;
  readonly keepFullHistory?: boolean;
  readonly onToggleKeepFullHistory?: () => void;
}

interface ChatHeaderProps {
  activeThreadEnvironmentId: EnvironmentId;
  activeThreadId: ThreadId;
  activeThreadTitle: string;
  activeThreadLinkOrigin?: string | null | undefined;
  isServerThread: boolean;
  activeProject: EnvironmentProject | null;
  parentThreadLink: { threadId: ThreadId; title: string } | null;
  onOpenThread: (threadId: ThreadId) => void;
  rightPanelOpen: boolean;
  onNewThreadInProject: () => void;
  onOpenProjectSettings?: (() => void) | undefined;
  onFindInThread?: ((threadRef: ScopedThreadRef) => void) | undefined;
  subagentsControl?: ReactNode | undefined;
  swarmBoardControl?: ReactNode | undefined;
  branch?: string | null;
  waiting?: "approval" | "input" | undefined;
  headerStatus?: DirectionAStatus | undefined;
  machineLabel?: string | null | undefined;
  onModelSlotRef?: ((node: HTMLDivElement | null) => void) | undefined;
  overflowTools?: ChatHeaderOverflowTools | undefined;
  showContextInspectorToggle?: boolean;
  actions?: ReactNode;
}

function resolveRenameCommit(input: {
  readonly title: string;
  readonly originalTitle: string;
}): { action: "commit"; title: string } | { action: "reject-empty" } | { action: "noop" } {
  const trimmed = input.title.trim();
  if (trimmed.length === 0) return { action: "reject-empty" };
  if (trimmed === input.originalTitle) return { action: "noop" };
  return { action: "commit", title: trimmed };
}

export const ChatHeader = memo(function ChatHeader({
  activeThreadEnvironmentId,
  activeThreadId,
  activeThreadTitle,
  activeThreadLinkOrigin,
  isServerThread,
  activeProject,
  parentThreadLink,
  onOpenThread,
  rightPanelOpen,
  onNewThreadInProject: _onNewThreadInProject,
  onOpenProjectSettings,
  onFindInThread,
  subagentsControl: _subagentsControl,
  swarmBoardControl,
  branch: _branch,
  waiting: _waiting,
  headerStatus,
  machineLabel,
  onModelSlotRef,
  overflowTools,
  showContextInspectorToggle,
  actions,
}: ChatHeaderProps) {
  const gt = useGT();
  const botHeader = use(BotThreadHeaderContext);
  const localizedThreadTitle = stardustDisplayText(
    displayThreadTitle(activeThreadTitle, useLocale()),
  );
  const shortProjectName =
    activeProject && !activeProject.isScratch
      ? formatShortRepoName(activeProject.title, activeProject.workspaceRoot)
      : null;
  const activeProjectCwd = activeProject?.workspaceRoot ?? null;
  const interfaceFont = useClientSettings((settings) => settings.fontFamilySans);
  const breadcrumbContainerRef = useRef<HTMLDivElement>(null);
  const [collapseParentTitle, setCollapseParentTitle] = useState(false);
  const activeThreadRef = scopeThreadRef(activeThreadEnvironmentId, activeThreadId);
  const canOperateThread = useEnvironmentScope(
    activeThreadEnvironmentId,
    AuthOrchestrationOperateScope,
  );
  const canShareWithGuest = useAtomValue(canShareWithGuestAtom(activeThreadEnvironmentId));
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const [renaming, setRenaming] = useState<{
    threadId: ThreadId;
    environmentId: EnvironmentId;
    title: string;
  } | null>(null);
  if (
    renaming !== null &&
    (renaming.threadId !== activeThreadId ||
      renaming.environmentId !== activeThreadEnvironmentId ||
      !canOperateThread)
  ) {
    setRenaming(null);
  }
  const renamingTitle =
    canOperateThread &&
    renaming?.threadId === activeThreadId &&
    renaming.environmentId === activeThreadEnvironmentId
      ? renaming.title
      : null;
  const isRenamingTitle = renamingTitle !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the breadcrumb list DOM via ResizeObserver, a frame and font loads to collapse the parent title
  useEffect(() => {
    const list = breadcrumbContainerRef.current?.querySelector("ol");
    if (!list || !parentThreadLink) return;
    const measure = () => {
      const gap = Number.parseFloat(getComputedStyle(list).columnGap) || 0;
      const width = Array.from(list.children).reduce(
        (total, item) => {
          const label = item.querySelector('[data-slot="workspace-breadcrumb-text"]');
          const ellipsis = item.querySelector("[data-parent-breadcrumb-ellipsis]");
          return (
            total +
            (item.firstElementChild?.getBoundingClientRect().width ?? 0) +
            (label && getComputedStyle(label).maxWidth === "none"
              ? label.scrollWidth - label.clientWidth
              : 0) -
            (ellipsis?.getBoundingClientRect().width ?? 0)
          );
        },
        gap * (list.children.length - 1),
      );
      setCollapseParentTitle(width > list.clientWidth);
    };
    measure();
    const frame = requestAnimationFrame(measure);
    document.fonts.addEventListener("loadingdone", measure);
    const stopObserving = observeResize(list, measure);
    return () => {
      cancelAnimationFrame(frame);
      document.fonts.removeEventListener("loadingdone", measure);
      stopObserving();
    };
  }, [shortProjectName, localizedThreadTitle, parentThreadLink, interfaceFont, isRenamingTitle]);
  const renameCommittedRef = useRef(false);
  const startRename = () => {
    if (
      !isServerThread ||
      !readEnvironmentScope(activeThreadEnvironmentId, AuthOrchestrationOperateScope)
    )
      return;
    renameCommittedRef.current = false;
    setRenaming({
      environmentId: activeThreadEnvironmentId,
      threadId: activeThreadId,
      title: stardustDisplayText(activeThreadTitle),
    });
  };
  const commitRename = (title: string) => {
    setRenaming(null);
    if (!readEnvironmentScope(activeThreadEnvironmentId, AuthOrchestrationOperateScope)) return;
    const resolution = resolveRenameCommit({
      title,
      originalTitle: renamingTitle ?? activeThreadTitle,
    });
    if (resolution.action === "reject-empty") {
      toastManager.add({ type: "warning", title: gt("Thread title cannot be empty") });
      return;
    }
    if (resolution.action === "noop") return;
    void updateThreadMetadata({
      environmentId: activeThreadEnvironmentId,
      input: { threadId: activeThreadId, title: resolution.title },
    }).then((result) => {
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt("Failed to rename thread"),
          description: error instanceof Error ? error.message : gt("An error occurred."),
        });
      }
    });
  };
  const { openMenu, closeMenu } = useThreadActionMenu({
    threadRef: isServerThread ? activeThreadRef : null,
    projectCwd: activeProjectCwd,
    onStartRename: startRename,
    onFind: onFindInThread,
    canShareWithGuest,
  });
  const openMenuFromTitle = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (isTrailingDoubleClick(event.detail)) return;
    const rect = event.currentTarget.getBoundingClientRect();
    openMenu({ x: rect.left, y: rect.bottom + 4 }, contextMenuSourceOf(event));
  };
  // A native menu takes the second click, so only the in-page menu lets a double-click reach here.
  const handleTitleDoubleClick = (event: ReactMouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if ((event.target as HTMLElement).closest("[data-thread-title-chevron]") !== null) return;
    closeMenu();
    startRename();
  };
  const handleHeaderContextMenu = (event: ReactMouseEvent) => {
    if (renamingTitle !== null) return;
    if (!isServerThread && onOpenProjectSettings === undefined) return;
    event.preventDefault();
    if (!isServerThread) {
      const api = readLocalApi();
      if (!api) return;
      void api.contextMenu
        .show(
          [{ id: "project-settings", label: gt("Project settings"), icon: "settings" }],
          { x: event.clientX, y: event.clientY },
          contextMenuSourceOf(event),
        )
        .then((action) => {
          if (action === "project-settings") onOpenProjectSettings?.();
        });
      return;
    }
    openMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
  };
  const handleRenameKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      renameCommittedRef.current = true;
      commitRename(event.currentTarget.value);
    } else if (event.key === "Escape") {
      event.preventDefault();
      renameCommittedRef.current = true;
      setRenaming(null);
    }
  };
  const statusLabel =
    headerStatus === "running"
      ? gt("In progress")
      : headerStatus === "approval"
        ? gt("Waiting for approval")
        : headerStatus === "done"
          ? gt("Completed")
          : headerStatus === "error"
            ? gt("Failed")
            : null;
  const hasOverflowTools = Boolean(
    overflowTools &&
    (overflowTools.showDiff ||
      overflowTools.showThreadPanel ||
      overflowTools.showTerminal ||
      overflowTools.showRightPanel ||
      overflowTools.showSplit ||
      overflowTools.compactBeforeSendTokens != null),
  );

  if (botHeader) {
    return (
      <div
        ref={breadcrumbContainerRef}
        data-liquid-chat-header=""
        data-right-panel-open={rightPanelOpen}
        className="min-w-0 flex-1"
        onContextMenu={handleHeaderContextMenu}
      >
        <PageTopBar
          className="@container/quota-header"
          titleLevel={1}
          title={botHeader.title}
          actions={
            <>
              {botHeader.actions}
              {actions}
            </>
          }
        />
      </div>
    );
  }

  return (
    <div
      ref={breadcrumbContainerRef}
      data-liquid-chat-header=""
      data-right-panel-open={rightPanelOpen}
      data-page-top-bar=""
      data-a-chat-head=""
      className="a-chat-head min-w-0"
      onContextMenu={handleHeaderContextMenu}
    >
      <div className="a-chat-title-wrap">
        <WorkspaceBreadcrumb
          ariaLabel={gt("Thread breadcrumb")}
          className="min-w-0 overflow-clip [-webkit-app-region:no-drag] [overflow-clip-margin:2px]"
        >
          {parentThreadLink ? (
            <>
              <WorkspaceBreadcrumbItem>
                <SharedTooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label={gt("Open parent thread: {title}", {
                        title: stardustDisplayText(parentThreadLink.title),
                      })}
                      onClick={() => onOpenThread(parentThreadLink.threadId)}
                      className="inline-flex min-h-6 min-w-0 max-w-full cursor-pointer items-center rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    />
                  }
                  label={stardustDisplayText(parentThreadLink.title)}
                >
                  <WorkspaceBreadcrumbText
                    aria-hidden
                    className={collapseParentTitle ? "w-0" : undefined}
                  >
                    {stardustDisplayText(parentThreadLink.title)}
                  </WorkspaceBreadcrumbText>
                  {collapseParentTitle ? (
                    <span aria-hidden data-parent-breadcrumb-ellipsis>
                      ...
                    </span>
                  ) : null}
                </SharedTooltipTrigger>
              </WorkspaceBreadcrumbItem>
              <WorkspaceBreadcrumbSeparator>
                <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
              </WorkspaceBreadcrumbSeparator>
            </>
          ) : null}
          <WorkspaceBreadcrumbItem current className="min-w-10">
            {renamingTitle !== null ? (
              <input
                autoFocus
                dir="auto"
                aria-label={gt("Thread title")}
                className="min-w-0 flex-1 rounded-sm bg-transparent text-base font-semibold text-foreground outline-none ring-1 ring-inset ring-ring/50 focus:ring-ring"
                defaultValue={renamingTitle}
                onBlur={(event) => {
                  if (renameCommittedRef.current) return;
                  if (
                    event.relatedTarget instanceof HTMLElement &&
                    event.relatedTarget.closest("button")
                  ) {
                    setRenaming(null);
                    return;
                  }
                  commitRename(event.currentTarget.value);
                }}
                onFocus={(event) => event.currentTarget.select()}
                onKeyDown={handleRenameKeyDown}
              />
            ) : isServerThread ? (
              <h1 className="a-chat-title min-w-0 truncate">
                <SharedTooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label={gt("Thread actions for {title}", {
                        title: localizedThreadTitle,
                      })}
                      aria-haspopup="menu"
                      onClick={openMenuFromTitle}
                      onDoubleClick={canOperateThread ? handleTitleDoubleClick : undefined}
                      className="group/thread-title inline-flex min-h-6 min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-sm text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    />
                  }
                  label={localizedThreadTitle}
                >
                  <WorkspaceBreadcrumbText
                    className="a-chat-title truncate"
                    dir={textDirection(activeThreadTitle)}
                  >
                    {localizedThreadTitle}
                  </WorkspaceBreadcrumbText>
                  <ChevronDownIcon
                    aria-hidden
                    data-thread-title-chevron
                    className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/thread-title:opacity-100 group-focus-visible/thread-title:opacity-100"
                  />
                </SharedTooltipTrigger>
              </h1>
            ) : (
              <h2 className="a-chat-title min-w-0 truncate">
                <WorkspaceBreadcrumbText
                  className="a-chat-title truncate"
                  dir={textDirection(activeThreadTitle)}
                >
                  {localizedThreadTitle}
                </WorkspaceBreadcrumbText>
              </h2>
            )}
            {renamingTitle === null && activeThreadLinkOrigin ? (
              <SharedTooltipTrigger
                render={<Badge variant="info" size="sm" />}
                label={
                  <>
                    <T>
                      Started by an agent on <Var>{activeThreadLinkOrigin}</Var> through a linked
                      environment.
                    </T>
                  </>
                }
              >
                <T>
                  From <Var>{activeThreadLinkOrigin}</Var>
                </T>
              </SharedTooltipTrigger>
            ) : null}
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>

        {isServerThread && (shortProjectName || machineLabel || statusLabel) ? (
          <span className="a-chat-meta" data-chat-header-meta="">
            {shortProjectName ? (
              <span data-project-breadcrumb-trigger="">{shortProjectName}</span>
            ) : null}
            {shortProjectName && machineLabel ? (
              <span className="a-chat-meta-sep" aria-hidden="true">
                ·
              </span>
            ) : null}
            {machineLabel ? <span data-chat-header-machine="">{machineLabel}</span> : null}
            {(shortProjectName || machineLabel) && statusLabel ? (
              <span className="a-chat-meta-sep" aria-hidden="true">
                ·
              </span>
            ) : null}
            {statusLabel && headerStatus ? (
              <span className="a-chat-state" data-chat-header-status={headerStatus}>
                <DirectionAStatusMark status={headerStatus} />
                <span>{statusLabel}</span>
              </span>
            ) : null}
          </span>
        ) : null}
      </div>

      <div className="a-chat-head-right" data-page-top-bar-actions="">
        {isServerThread ? <GuestShareIndicator threadRef={activeThreadRef} /> : null}
        {swarmBoardControl}
        {onModelSlotRef ? (
          <div
            ref={onModelSlotRef}
            data-chat-header-model-slot=""
            className="flex shrink-0 items-center"
          />
        ) : null}
        {showContextInspectorToggle ? <ContextInspectorToggle /> : null}
        {hasOverflowTools && overflowTools ? (
          <Menu>
            <SharedTooltipTrigger
              side="bottom"
              label={gt("More session tools")}
              render={
                <MenuTrigger
                  render={
                    <button
                      type="button"
                      aria-label={gt("More session tools")}
                      data-chat-header-overflow=""
                      className="a-icon-btn"
                    />
                  }
                />
              }
            >
              <MoreHorizontalIcon aria-hidden className="size-4" />
            </SharedTooltipTrigger>
            <MenuPopup align="end" side="bottom" width="content">
              {overflowTools.showDiff && overflowTools.onToggleDiff ? (
                <MenuItem onClick={overflowTools.onToggleDiff}>
                  <GitCompareArrowsIcon aria-hidden className="size-3.5" />
                  <span>{gt("Toggle code changes panel")}</span>
                </MenuItem>
              ) : null}
              {overflowTools.showThreadPanel && overflowTools.onToggleThreadPanel ? (
                <MenuItem onClick={overflowTools.onToggleThreadPanel}>
                  <InfoIcon aria-hidden className="size-3.5" />
                  <span>{gt("Toggle thread details panel")}</span>
                </MenuItem>
              ) : null}
              {overflowTools.showTerminal && overflowTools.onToggleTerminal ? (
                <MenuItem onClick={overflowTools.onToggleTerminal}>
                  <TerminalIcon aria-hidden className="size-3.5" />
                  <span>{gt("Toggle terminal")}</span>
                </MenuItem>
              ) : null}
              {overflowTools.showRightPanel && overflowTools.onToggleRightPanel ? (
                <MenuItem onClick={overflowTools.onToggleRightPanel}>
                  <PanelRightIcon aria-hidden className="size-3.5" />
                  <span>{gt("Toggle right panel")}</span>
                </MenuItem>
              ) : null}
              {overflowTools.showSplit && overflowTools.onOpenSplit ? (
                <MenuItem onClick={overflowTools.onOpenSplit}>
                  <Columns2Icon aria-hidden className="size-3.5" />
                  <span>{gt("Split view")}</span>
                </MenuItem>
              ) : null}
              {overflowTools.compactBeforeSendTokens != null &&
              overflowTools.onToggleKeepFullHistory ? (
                <MenuItem
                  onClick={overflowTools.onToggleKeepFullHistory}
                  aria-label={gt("Compact {tokens} tokens of history before sending", {
                    tokens: formatContextWindowTokens(overflowTools.compactBeforeSendTokens),
                  })}
                >
                  <Minimize2Icon aria-hidden className="size-3.5" />
                  <span>
                    {overflowTools.keepFullHistory
                      ? gt("Next send keeps all {tokens} tokens.", {
                          tokens: formatContextWindowTokens(overflowTools.compactBeforeSendTokens),
                        })
                      : gt("Next send compacts {tokens} tokens first.", {
                          tokens: formatContextWindowTokens(overflowTools.compactBeforeSendTokens),
                        })}
                  </span>
                </MenuItem>
              ) : null}
            </MenuPopup>
          </Menu>
        ) : (
          actions
        )}
      </div>
    </div>
  );
});
