import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useGT, useMessages } from "gt-react";
import { PinIcon, SquarePenIcon } from "lucide-react";
import { useContext, useRef, useState } from "react";
import { useThreadHasUnsentDraft } from "../../composerDraftStore";
import { useNowMinute } from "../../hooks/useNowMinute";
import { displayThreadTitle } from "../../i18n";
import { useUiText } from "../../i18n/useUiText";
import { cn } from "../../lib/utils";
import { isCompositionKey } from "../../lib/keyboardComposition";
import { activeWorkStatus } from "../../sidebarActiveWork";
import { subtaskThreadKey } from "../../sidebarSubtasks";
import { THREAD_PLACEMENT_DRAG_TYPE } from "../../sidebarThreadPlacement";
import { useThreadSelectionStore } from "../../threadSelectionStore";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import type { SidebarThreadSummary } from "../../types";
import { makeWorkspaceFileDropHandlers } from "../chat/workspaceFileDrop";
import { InboxQuickActions, InboxStatusDot, type InboxStatus } from "./InboxQuickActions";
import { DisclosureChevron } from "./WorkbenchDisclosure";
import { RevealActiveRowContext, StatusActionsContext } from "./glimmer/sidebarContexts";
import { useThreadIntentPrefetch } from "./useThreadIntentPrefetch";

function StatusTime({
  running,
  timestamp,
  runningThread,
}: {
  running: boolean;
  timestamp: string;
  runningThread?: SidebarThreadSummary | undefined;
}) {
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const text = useUiText();
  const resolve = useMessages();
  if (!running) return formatRelativeTimeLabel(timestamp, now, resolve);
  const start =
    runningThread?.runtime?.activityStartedAt ??
    runningThread?.latestRun?.startedAt ??
    runningThread?.latestRun?.requestedAt ??
    runningThread?.runtime?.updatedAt ??
    timestamp;
  const minutes = Math.floor((now - Date.parse(start)) / 60000);
  return !Number.isFinite(minutes) || minutes < 1
    ? text("Just started")
    : minutes < 60
      ? text("{minutes}m", { minutes })
      : text("{hours}h {minutes}m", { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

export function StatusThreadRow({
  thread,
  active,
  project,
  machine,
  status,
  request,
  boardFolder,
  timestamp,
  runningThread,
  childCount,
  expanded,
  toggle,
  open,
  complete,
  restore,
  orderedKeys,
  jumpLabel,
  leaving = false,
  depth = 0,
}: {
  thread: SidebarThreadSummary;
  active: boolean;
  project: string;
  machine: string | null;
  status: InboxStatus | "recent" | "snoozed";
  request: string | null;
  boardFolder: string | undefined;
  timestamp: string;
  runningThread?: SidebarThreadSummary | undefined;
  childCount: number;
  expanded: boolean;
  toggle: () => void;
  open: () => void;
  complete: () => void;
  restore: () => void;
  orderedKeys: readonly string[];
  jumpLabel?: string | null | undefined;
  leaving?: boolean;
  depth?: number;
}) {
  const gt = useGT();
  const text = useUiText();
  const key = subtaskThreadKey(thread);
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const title = displayThreadTitle(thread.title);
  const actions = useContext(StatusActionsContext);
  const reveal = useContext(RevealActiveRowContext);
  const selected = useThreadSelectionStore((state) => state.selectedThreadKeys.has(key));
  const prefetch = useThreadIntentPrefetch(ref);
  const draft = useThreadHasUnsentDraft(ref);
  const [dragging, setDragging] = useState(false);
  const renamingInputRef = useRef<HTMLInputElement | null>(null);
  const renamingCommittedRef = useRef(false);
  const fileDrop = makeWorkspaceFileDropHandlers({
    setDragActive: setDragging,
    addFiles: (files) => actions?.handleThreadFileDrop(ref, files),
    addFolders: () => {},
  });
  const running = status === "running";
  const done = status === "done";
  const snoozed = status === "snoozed";
  const attention = status === "needs-you" || status === "failed" || status === "result";
  const mode = running
    ? "running"
    : status === "needs-you"
      ? "needs-you"
      : done || snoozed
        ? "done"
        : "finished";
  const renaming = actions?.renamingThreadKey === key;
  const contextMenu = (event: React.MouseEvent) => {
    if (!actions) return;
    event.preventDefault();
    const position = { x: event.clientX, y: event.clientY };
    if (selected) void actions.handleMultiSelectContextMenu(position);
    else {
      actions.clearSelection();
      void actions.handleThreadContextMenu(ref, position);
    }
  };
  const label = machine ? `${project} · ${machine}` : project;
  const provider = thread.runtime?.providerName ?? thread.modelSelection.instanceId;
  return (
    <li
      data-thread-item=""
      inert={leaving}
      aria-hidden={leaving || undefined}
      data-flip-exiting={leaving ? "" : undefined}
      data-row-actions-host=""
      className={cn(
        "group/inbox-row relative min-w-0",
        leaving && "workbench-inbox-exit",
        dragging && "ring-1 ring-inset ring-primary",
      )}
      style={depth ? { marginInlineStart: Math.min(depth, 3) * 12 } : undefined}
      {...fileDrop}
    >
      <div
        className={cn(
          "flex min-h-[3.75rem] min-w-0 flex-col justify-center rounded-lg py-2 pe-2 ps-8 hover:bg-sidebar-row-hover focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring",
          (active || selected) && "bg-(--shell-selected-row) hover:bg-(--shell-selected-row)",
        )}
        onContextMenu={contextMenu}
        draggable={!renaming}
        onDragStart={(event) => {
          event.dataTransfer.setData(THREAD_PLACEMENT_DRAG_TYPE, key);
          event.dataTransfer.setData("text/plain", thread.title);
          event.dataTransfer.effectAllowed = "move";
        }}
      >
        {renaming ? (
          <input
            ref={(node) => {
              if (node && node !== renamingInputRef.current) {
                renamingInputRef.current = node;
                node.focus();
                node.select();
              }
            }}
            aria-label={text("Rename thread")}
            className="min-w-0 rounded border border-ring bg-transparent text-sm"
            value={actions.renamingTitle}
            onChange={(event) => actions.setRenamingTitle(event.target.value)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (isCompositionKey(event)) return;
              if (event.key === "Enter" || event.key === "Escape") {
                event.preventDefault();
                renamingCommittedRef.current = true;
                if (event.key === "Escape") actions.cancelRename();
                else void actions.commitRename(ref, actions.renamingTitle, thread.title);
              }
            }}
            onBlur={() => {
              if (!renamingCommittedRef.current)
                void actions.commitRename(ref, actions.renamingTitle, thread.title);
            }}
          />
        ) : (
          <button
            type="button"
            ref={active ? (node) => reveal(node, key) : undefined}
            data-active={active}
            data-thread-key={leaving ? undefined : key}
            data-testid={`thread-row-${thread.id}`}
            data-inbox-thread={attention ? thread.id : undefined}
            data-inbox-task={boardFolder}
            data-inbox-done-thread={done ? thread.id : undefined}
            data-active-work-row={running ? "running" : undefined}
            aria-current={active ? "page" : undefined}
            aria-label={[title, label, request].filter(Boolean).join(", ")}
            aria-description={[provider, thread.modelSelection.model].join(", ")}
            className="cursor-pointer text-left outline-none after:absolute after:inset-0 after:rounded-lg"
            onPointerDown={prefetch.onPointerDown}
            onPointerEnter={prefetch.onPointerEnter}
            onPointerLeave={prefetch.onPointerLeave}
            onClick={(event) => {
              if (actions && (event.metaKey || event.ctrlKey || event.shiftKey))
                actions.handleThreadClick(event, ref, orderedKeys);
              else if (event.detail < 2) open();
            }}
            onDoubleClick={(event) => {
              if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey)
                actions?.startThreadRename(key, thread.title);
            }}
          >
            {running ? (
              <span
                data-active-work-dot=""
                aria-hidden
                className="absolute start-3 top-3 size-3 rounded-full border-2 border-primary ring-4 ring-(--shell-selected-row)"
              />
            ) : null}
            <span
              className="workbench-row-fade flex min-w-0 items-center gap-2"
              data-actions={mode}
            >
              <span
                className={cn(
                  "min-w-0 flex-1 truncate glimmer-status-title text-sidebar-foreground",
                  (active || status === "result") && "font-semibold",
                )}
              >
                {title}
              </span>
              {thread.pinnedAt ? (
                <PinIcon aria-label={text("Pinned")} className="size-3 shrink-0" />
              ) : null}
              {jumpLabel ? (
                <span
                  data-jump-hint=""
                  aria-label={jumpLabel}
                  className="inline-flex h-5 shrink-0 items-center rounded-full border border-border/80 bg-background/90 px-1.5 font-mono text-3xs font-medium tracking-tight text-foreground shadow-sm"
                >
                  {jumpLabel}
                </span>
              ) : null}
              {draft && !active ? (
                <SquarePenIcon aria-label={gt("Unsent draft")} className="size-3 shrink-0" />
              ) : null}
              <span className="workbench-row-time max-w-[45%] truncate glimmer-status-time tabular-nums text-sidebar-muted-foreground">
                <StatusTime running={running} runningThread={runningThread} timestamp={timestamp} />
              </span>
            </span>
            {running ? (
              <span className="sr-only">{activeWorkStatus(thread) ?? text("In progress")}</span>
            ) : null}
          </button>
        )}
        <div
          data-sidebar-status-line=""
          className="flex min-w-0 items-center gap-1 glimmer-status-detail text-sidebar-muted-foreground"
        >
          <span
            data-sidebar-project-name=""
            data-inbox-done-project={done ? "" : undefined}
            className="min-w-0 flex-1 truncate"
            aria-hidden
          >
            {label}
          </span>
          {request ? (
            <span
              aria-hidden
              className={cn(
                "min-w-0 max-w-[55%] truncate text-(--glimmer-warn,var(--warning))",
                status === "failed" && "text-destructive",
              )}
            >
              {request}
            </span>
          ) : null}
          {childCount > 0 ? (
            <button
              type="button"
              aria-expanded={expanded}
              aria-label={text("{action} subtasks for {title}", {
                action: expanded ? text("Collapse") : text("Expand"),
                title,
              })}
              onClick={toggle}
              className="relative inline-flex min-w-0 max-w-[55%] cursor-pointer items-center rounded hover:text-sidebar-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <span className="truncate">
                {gt("{count, plural, one {{count} subtask} other {{count} subtasks}}", {
                  count: childCount,
                })}
              </span>
              <DisclosureChevron open={expanded} className="shrink-0" />
            </button>
          ) : null}
        </div>
      </div>
      {!leaving && !renaming ? (
        <>
          {attention || done ? (
            <InboxStatusDot
              status={status}
              threadRef={ref}
              onMarkDone={status === "failed" || status === "result" ? complete : undefined}
              onMarkTodo={done ? restore : undefined}
            />
          ) : null}
          <InboxQuickActions
            mode={mode}
            threadRef={ref}
            title={title}
            pinned={Boolean(thread.pinnedAt)}
            snoozed={snoozed}
            doneLabel={status === "failed" ? text("Acknowledged") : text("Mark done")}
            onDone={mode === "finished" ? complete : undefined}
            onRestore={mode === "done" ? restore : undefined}
            onOpen={open}
          />
        </>
      ) : null}
    </li>
  );
}
