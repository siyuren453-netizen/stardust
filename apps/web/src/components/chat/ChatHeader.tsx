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
import { QuotaTopbar } from "../usage/QuotaTopbar";
import { PageTopBar } from "../shell/PageTopBar";
import { useHasShellStatusBar } from "../shell/ShellStatusBar";
import { DirectionAStatusMark, type DirectionAStatus } from "../shell/DirectionAStatusMark";
import {
  ChevronDownIcon,
  GitBranchIcon,
  MonitorIcon,
  PanelRightIcon,
  SearchIcon,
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
import { toastManager } from "../ui/toast";
import { useThreadActionMenu } from "~/hooks/useThreadActionMenu";
import { readLocalApi } from "~/localApi";
import { threadEnvironment } from "../../state/threads";
import { canShareWithGuestAtom } from "./guestShareAvailability";
import { useAtomValue } from "@effect/atom-react";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { ProjectFavicon } from "../ProjectFavicon";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { useClientSettings } from "../../hooks/useSettings";
import { GuestShareIndicator } from "./GuestShareControls";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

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
  onOpenCommandPalette?: (() => void) | undefined;
  contextInspectorOpen?: boolean | undefined;
  onToggleContextInspector?: (() => void) | undefined;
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
  onNewThreadInProject,
  onOpenProjectSettings,
  onFindInThread,
  subagentsControl,
  swarmBoardControl,
  branch,
  waiting: _waiting,
  headerStatus,
  machineLabel,
  onOpenCommandPalette,
  contextInspectorOpen,
  onToggleContextInspector,
  actions,
}: ChatHeaderProps) {
  const gt = useGT();
  const botHeader = use(BotThreadHeaderContext);
  const hasShellStatusBar = useHasShellStatusBar();
  const localizedThreadTitle = stardustDisplayText(
    displayThreadTitle(activeThreadTitle, useLocale()),
  );
  const activeProjectName = activeProject?.isScratch ? gt("No project") : activeProject?.title;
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
  }, [activeProjectName, localizedThreadTitle, parentThreadLink, interfaceFont, isRenamingTitle]);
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
        titleLevel={isServerThread ? 1 : 2}
        title={
          botHeader ? (
            botHeader.title
          ) : (
            <WorkspaceBreadcrumb
              ariaLabel={gt("Thread breadcrumb")}
              className="overflow-clip [-webkit-app-region:no-drag] [overflow-clip-margin:2px]"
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
              <WorkspaceBreadcrumbItem current className="min-w-10 flex-1">
                {renamingTitle !== null ? (
                  <input
                    autoFocus
                    dir="auto"
                    aria-label={gt("Thread title")}
                    className="min-w-0 flex-1 rounded-sm bg-transparent text-sm font-medium text-foreground outline-none ring-1 ring-inset ring-ring/50 focus:ring-ring"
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
                    <span
                      className="inline-flex min-w-0 items-center gap-2"
                      dir={textDirection(activeThreadTitle)}
                    >
                      {headerStatus && headerStatus !== "idle" ? (
                        <DirectionAStatusMark status={headerStatus} />
                      ) : null}
                      <WorkspaceBreadcrumbText className="text-sm font-semibold text-foreground">
                        {localizedThreadTitle}
                      </WorkspaceBreadcrumbText>
                    </span>
                    <ChevronDownIcon
                      aria-hidden
                      data-thread-title-chevron
                      className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/thread-title:opacity-100 group-focus-visible/thread-title:opacity-100 max-sm:opacity-60"
                    />
                  </SharedTooltipTrigger>
                ) : (
                  <SharedTooltipTrigger
                    render={
                      <span
                        aria-label={localizedThreadTitle}
                        className="min-w-0 flex-1"
                        dir={textDirection(activeThreadTitle)}
                      />
                    }
                    label={localizedThreadTitle}
                  >
                    <WorkspaceBreadcrumbText className="text-sm font-semibold text-foreground">
                      {localizedThreadTitle}
                    </WorkspaceBreadcrumbText>
                  </SharedTooltipTrigger>
                )}
                {renamingTitle === null && activeThreadLinkOrigin ? (
                  <SharedTooltipTrigger
                    render={<Badge variant="info" size="sm" />}
                    label={
                      <>
                        <T>
                          Started by an agent on <Var>{activeThreadLinkOrigin}</Var> through a
                          linked environment.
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
          )
        }
        tags={
          <>
            {subagentsControl}
            {isServerThread && activeProject && !(botHeader && activeProject.isScratch) ? (
              <div
                className={cn(
                  "inline-flex min-w-0 shrink-0 items-center gap-1 [-webkit-app-region:no-drag]",
                  activeProject.isScratch ? "max-sm:hidden" : "max-sm:shrink-0",
                )}
              >
                <SharedTooltipTrigger
                  render={
                    <button
                      type="button"
                      data-project-breadcrumb-trigger=""
                      aria-label={gt("New thread in {project}", { project: activeProjectName })}
                      onClick={onNewThreadInProject}
                      className="inline-flex h-5.5 min-w-0 max-w-36 cursor-pointer items-center gap-1.25 rounded-md px-1.5 text-xs font-normal text-muted-foreground transition-colors hover:bg-(--chat-fill-strong) hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-sm:justify-center"
                    />
                  }
                  label={
                    <>
                      <T>
                        New thread in <Var>{activeProjectName}</Var>
                      </T>
                    </>
                  }
                >
                  <ProjectFavicon
                    project={activeProject}
                    className={cn(
                      "size-3.25 shrink-0 rounded-xs",
                      !activeProject.projectIcon && "text-primary",
                    )}
                  />
                  <span className="min-w-0 truncate max-sm:hidden">{activeProjectName}</span>
                </SharedTooltipTrigger>
                {machineLabel ? (
                  <span
                    data-chat-header-machine=""
                    className="inline-flex h-5.5 shrink-0 items-center gap-1 text-xs text-muted-foreground max-sm:hidden"
                  >
                    <span aria-hidden className="opacity-50">
                      ·
                    </span>
                    <MonitorIcon aria-hidden className="size-3 shrink-0 opacity-75" />
                    <span className="whitespace-nowrap">{machineLabel}</span>
                  </span>
                ) : null}
              </div>
            ) : isServerThread && machineLabel ? (
              <span
                data-chat-header-machine=""
                className="inline-flex h-5.5 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground max-sm:hidden"
              >
                <MonitorIcon aria-hidden className="size-3 shrink-0 opacity-75" />
                <span className="whitespace-nowrap">{machineLabel}</span>
              </span>
            ) : null}
            {branch ? (
              <SharedTooltipTrigger
                label={branch}
                render={
                  <span className="hidden h-5.5 min-w-0 shrink items-center gap-1 rounded-md bg-(--chat-fill-strong) px-1.75 font-mono text-xs text-muted-foreground @min-[48rem]/quota-header:inline-flex" />
                }
              >
                <GitBranchIcon aria-hidden className="size-3 shrink-0" />
                <span className="min-w-0 max-w-24 truncate">{branch}</span>
              </SharedTooltipTrigger>
            ) : null}
          </>
        }
        actions={
          <>
            {isServerThread ? <GuestShareIndicator threadRef={activeThreadRef} /> : null}
            {!hasShellStatusBar ? (
              <div
                data-chat-header-quota=""
                className="hidden shrink-0 items-center @min-[52rem]/quota-header:flex [[data-glimmer-shell]_&]:hidden"
              >
                <QuotaTopbar />
              </div>
            ) : null}
            {onOpenCommandPalette ? (
              <button
                type="button"
                data-chat-header-search=""
                aria-label={gt("Search conversations")}
                onClick={onOpenCommandPalette}
                className="hidden h-7 cursor-pointer items-center gap-1.5 rounded-md border border-border/60 bg-background/60 px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground @min-[42rem]/quota-header:inline-flex"
              >
                <SearchIcon aria-hidden className="size-3.5 shrink-0" />
                <span>{gt("Search")}</span>
              </button>
            ) : null}
            {swarmBoardControl}
            {botHeader?.actions}
            {actions}
            {onToggleContextInspector && !rightPanelOpen ? (
              <SharedTooltipTrigger
                label={contextInspectorOpen ? gt("Hide context panel") : gt("Show context panel")}
                render={
                  <button
                    type="button"
                    data-context-inspector-toggle=""
                    aria-pressed={Boolean(contextInspectorOpen)}
                    aria-label={
                      contextInspectorOpen ? gt("Hide context panel") : gt("Show context panel")
                    }
                    onClick={onToggleContextInspector}
                    className="hidden size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground min-[1081px]:inline-flex"
                  />
                }
              >
                <PanelRightIcon aria-hidden className="size-4" />
              </SharedTooltipTrigger>
            ) : null}
          </>
        }
      />
    </div>
  );
});
