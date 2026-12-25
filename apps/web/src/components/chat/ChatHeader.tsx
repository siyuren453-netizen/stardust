import { threadChipCopyTarget } from "@t3tools/client-runtime/thread-reference";
import { configuredHostedAppUrl } from "../../hostedPairing";
import { copyThreadReference } from "../../lib/copyThreadReference";
import { openGuestShareDialog } from "./guestShareDialogState";
import { Button } from "../ui/button";
import { useUiText } from "~/i18n/useUiText";
import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import { displayThreadTitle } from "~/i18n";

import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type EnvironmentMachineKind,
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
import { T, useGT, useLocale, useMessages, Var } from "gt-react";
import { QuotaTopbar } from "../usage/QuotaTopbar";
import { PageTopBar } from "../shell/PageTopBar";
import { useHasShellStatusBar } from "../shell/ShellStatusBar";
import {
  ChevronDownIcon,
  EllipsisIcon,
  FolderIcon,
  ShareIcon,
  CircleHelpIcon,
  GitBranchIcon,
  ShieldAlertIcon,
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
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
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
  onOpenFiles?: () => void;
  onNewThreadInProject: () => void;
  onOpenProjectSettings?: (() => void) | undefined;
  onFindInThread?: ((threadRef: ScopedThreadRef) => void) | undefined;
  subagentsControl?: ReactNode | undefined;
  swarmBoardControl?: ReactNode | undefined;
  branch?: string | null;
  machineLabel?: string | null | undefined;
  machineTooltip?: string | null | undefined;
  machineKind?: EnvironmentMachineKind | undefined;
  waiting?: "approval" | "input" | undefined;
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
  onOpenFiles,
  onNewThreadInProject,
  onOpenProjectSettings,
  onFindInThread,
  subagentsControl,
  swarmBoardControl,
  branch,
  machineLabel,
  machineTooltip,
  machineKind,
  waiting,
  actions,
}: ChatHeaderProps) {
  const gt = useGT();
  const m = useMessages();
  const text = useUiText();
  const botHeader = use(BotThreadHeaderContext);
  const waitingLabel =
    waiting === "approval" ? <T>Waiting for your approval</T> : <T>Waiting for your answer</T>;
  const WaitingIcon = waiting === "approval" ? ShieldAlertIcon : CircleHelpIcon;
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
  }, [
    activeProjectName,
    branch,
    localizedThreadTitle,
    parentThreadLink,
    interfaceFont,
    isRenamingTitle,
  ]);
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
          description:
            error instanceof Error
              ? error.message
              : gt("Could not reach this environment. Try again."),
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
      data-thread-context-header=""
      data-right-panel-open={rightPanelOpen}
      className="min-w-0 flex-1"
      onContextMenu={handleHeaderContextMenu}
    >
      <PageTopBar
        className="@container/quota-header h-10 gap-1.5 border-border/55 bg-background/85 [[data-glimmer-shell]_&]:pl-4!"
        titleClassName="font-medium"
        actionsClassName="gap-0.5"
        tagsClassName="shrink-0 gap-1 @min-[40rem]/quota-header:max-w-[44cqi] @min-[40rem]/quota-header:gap-1.5"
        titleLevel={isServerThread ? 1 : 2}
        title={
          <div className="min-w-0 leading-none">
            {botHeader ? (
              botHeader.title
            ) : (
              <WorkspaceBreadcrumb
                ariaLabel={gt("Thread breadcrumb")}
                className="overflow-clip [-webkit-app-region:no-drag] [overflow-clip-margin:2px] [&_ol]:gap-2 @max-[40rem]/quota-header:[&_ol]:gap-1"
              >
                {activeProject && isServerThread && !activeProject.isScratch ? (
                  <>
                    <WorkspaceBreadcrumbItem className="max-w-[18cqi]">
                      <SharedTooltipTrigger
                        render={
                          <button
                            type="button"
                            data-project-breadcrumb-trigger=""
                            aria-label={gt("New thread in {project}", {
                              project: activeProjectName,
                            })}
                            onClick={onNewThreadInProject}
                            className="flex h-7 min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-md px-1 text-xs font-normal text-muted-foreground transition-colors hover:bg-(--chat-fill-strong) hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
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
                        <FolderIcon aria-hidden className="size-3 shrink-0" />
                        <span className="min-w-0 truncate @max-[38rem]/quota-header:sr-only">
                          {activeProjectName}
                        </span>
                      </SharedTooltipTrigger>
                    </WorkspaceBreadcrumbItem>
                    <WorkspaceBreadcrumbSeparator className="text-muted-foreground/45" />
                  </>
                ) : null}
                {branch ? (
                  <>
                    <WorkspaceBreadcrumbItem className="max-w-[16cqi] @max-[44rem]/quota-header:hidden">
                      <SharedTooltipTrigger
                        label={branch}
                        render={
                          <span className="inline-flex h-5 min-w-0 items-center gap-1 rounded-full bg-foreground/5 px-2 font-mono text-2xs font-normal text-muted-foreground" />
                        }
                      >
                        <GitBranchIcon aria-hidden className="size-3 shrink-0" />
                        <span className="min-w-0 truncate">{branch}</span>
                      </SharedTooltipTrigger>
                    </WorkspaceBreadcrumbItem>
                    <WorkspaceBreadcrumbSeparator className="text-muted-foreground/45 @max-[44rem]/quota-header:hidden" />
                  </>
                ) : null}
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
                            className="inline-flex min-h-7 min-w-0 max-w-full cursor-pointer items-center rounded-md text-muted-foreground transition-colors hover:bg-(--chat-fill) hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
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
                          className="group/thread-title inline-flex min-h-7 min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-md pe-1 text-left transition-colors hover:bg-(--chat-fill) focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        />
                      }
                      label={localizedThreadTitle}
                    >
                      <span className="min-w-0" dir={textDirection(activeThreadTitle)}>
                        <WorkspaceBreadcrumbText className="text-sm font-medium text-foreground">
                          {localizedThreadTitle}
                        </WorkspaceBreadcrumbText>
                      </span>
                      <ChevronDownIcon
                        aria-hidden
                        data-thread-title-chevron
                        className="size-3.5 shrink-0 text-muted-foreground opacity-60 transition-opacity group-hover/thread-title:opacity-100 group-focus-visible/thread-title:opacity-100"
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
                      <WorkspaceBreadcrumbText className="text-sm font-medium text-foreground">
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
                      <span className="max-w-24 truncate @max-[40rem]/quota-header:max-w-12">
                        <T>
                          From <Var>{activeThreadLinkOrigin}</Var>
                        </T>
                      </span>
                    </SharedTooltipTrigger>
                  ) : null}
                </WorkspaceBreadcrumbItem>
              </WorkspaceBreadcrumb>
            )}
          </div>
        }
        tags={
          <>
            {machineLabel ? (
              <SharedTooltipTrigger
                label={machineTooltip ?? machineLabel}
                render={
                  <span
                    data-chat-header-machine=""
                    className="inline-flex h-6 min-w-0 max-w-32 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground [-webkit-app-region:no-drag] @max-[48rem]/quota-header:max-w-20 @max-[32rem]/quota-header:max-w-12"
                  />
                }
              >
                {machineKind ? (
                  <EnvironmentMachineIcon
                    kind={machineKind}
                    aria-hidden
                    className="size-3 shrink-0"
                  />
                ) : null}
                <span
                  className={cn(
                    "min-w-0 truncate",
                    machineKind && "@max-[40rem]/quota-header:sr-only",
                  )}
                >
                  {machineLabel}
                </span>
              </SharedTooltipTrigger>
            ) : null}
            {waiting ? (
              <SharedTooltipTrigger
                label={waitingLabel}
                render={
                  <output className="inline-flex h-6 min-w-7 items-center gap-1 rounded-md bg-warning/10 px-1.5 text-xs whitespace-nowrap text-warning-foreground ring-1 ring-inset ring-warning/25 [-webkit-app-region:no-drag]" />
                }
              >
                <WaitingIcon aria-hidden className="size-3.5 shrink-0" />
                <span className="truncate @max-[48rem]/quota-header:sr-only">{waitingLabel}</span>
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
            {isServerThread && (
              <div className="hidden shrink-0 items-center gap-0.5 @min-[32rem]/quota-header:flex">
                <Button
                  variant="ghost-muted"
                  size="icon-sm"
                  aria-label={canShareWithGuest ? gt("Share with guest") : gt("Copy thread")}
                  title={canShareWithGuest ? gt("Share with guest") : gt("Copy thread")}
                  onClick={() => {
                    if (canShareWithGuest) openGuestShareDialog(activeThreadRef);
                    else
                      void copyThreadReference(
                        threadChipCopyTarget(
                          activeThreadRef,
                          activeThreadTitle,
                          configuredHostedAppUrl(),
                          m,
                        ),
                      );
                  }}
                >
                  <ShareIcon />
                </Button>
              </div>
            )}
            {subagentsControl}
            {swarmBoardControl}
            {botHeader?.actions}
            {isServerThread && (
              <div className="hidden shrink-0 items-center gap-0.5 @min-[32rem]/quota-header:flex">
                {activeProject && onOpenFiles && (
                  <Button
                    variant="ghost-muted"
                    size="icon-sm"
                    aria-label={gt("File explorer")}
                    title={gt("File explorer")}
                    onClick={onOpenFiles}
                  >
                    <FolderIcon />
                  </Button>
                )}
              </div>
            )}
            {actions ? (
              <span
                aria-hidden
                className="mx-0.5 hidden h-3.5 w-px bg-border/65 @min-[32rem]/quota-header:inline-block"
              />
            ) : null}
            {actions}
            {isServerThread && (
              <div className="hidden shrink-0 items-center @min-[32rem]/quota-header:flex">
                <Button
                  variant="ghost-muted"
                  size="icon-sm"
                  aria-haspopup="menu"
                  aria-label={text("More thread actions")}
                  title={text("More thread actions")}
                  onClick={openMenuFromTitle}
                >
                  <EllipsisIcon />
                </Button>
              </div>
            )}
          </>
        }
      />
    </div>
  );
});
