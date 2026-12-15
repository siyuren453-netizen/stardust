import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import { InboxQuickActions } from "./InboxQuickActions";
import { inboxLabel } from "~/i18n/inboxLabel";
import { uiText, displayThreadTitle } from "../../i18n";
import { useUiText } from "~/i18n/useUiText";
import { useState } from "react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { SidebarThreadSummary } from "../../types";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { activeWorkStatus, collectActiveWork, activeWorkPreview } from "../../sidebarActiveWork";
import { subtaskThreadKey } from "../../sidebarSubtasks";
import { sidebarProviderLabel } from "../../sidebarProviderGrouping";
import { sidebarRelativeTime } from "../../sidebarInboxPresentation";
import { useNowSecond } from "../../hooks/useNowSecond";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { Button } from "../ui/button";
import { Popover, PopoverTrigger, PopoverPopup, PopoverTitle } from "../ui/popover";

import { cn } from "~/lib/utils";
import { observeSidebarList } from "~/lib/sidebarListMotion";
import { MOTION, useInboxExitRows, withExitingRows } from "~/lib/workbenchMotion";
import { DisclosureChevron, WorkbenchDisclosure } from "./WorkbenchDisclosure";
import { SidebarStatusGlyph } from "../shell/AgentStatusMark";
import { threadModelName } from "~/lib/humanizeModelSlug";

const ATTENTION_PILL_CLASS =
  "inline-flex h-5 shrink-0 items-center rounded-md bg-warning/15 px-1.5 text-xs leading-5 font-medium whitespace-nowrap text-warning-foreground";

const ROUNDED_NUM_CLASS = "glimmer-num tabular-nums";

function formatElapsedClock(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

// Self-ticking span so only the timer text updates each second without animating or repainting rows.
function RunningElapsedClock({ startedMs }: { readonly startedMs: number }) {
  const nowMs = useNowSecond();
  return (
    <span
      className={cn(
        ROUNDED_NUM_CLASS,
        "text-xs leading-4.5 font-medium text-(--glimmer-lamp-text)",
      )}
    >
      {formatElapsedClock(nowMs - startedMs)}
    </span>
  );
}

function ActiveWorkTimer({
  startedAt,
  fallbackTimestamp,
}: {
  readonly startedAt: string | null;
  readonly fallbackTimestamp: string;
}) {
  const startedMs = startedAt !== null ? Date.parse(startedAt) : Number.NaN;
  if (Number.isFinite(startedMs)) {
    return <RunningElapsedClock startedMs={startedMs} />;
  }
  return (
    <span className={cn(ROUNDED_NUM_CLASS, "text-xs leading-4.5 text-sidebar-muted-foreground")}>
      {sidebarRelativeTime(fallbackTimestamp)}
    </span>
  );
}

function activeWorkProjectNames(projects: readonly SidebarProjectSnapshot[]) {
  const result = new Map<string, string>();
  for (const project of projects)
    for (const key of project.providerThreadKeys ?? []) result.set(key, project.displayName);
  return result;
}

export function ActiveWorkOverview({
  threads,
  projects,
  activeKey,
  navigate,
  incomplete = false,
  collapsible = false,
}: {
  threads: readonly SidebarThreadSummary[];
  projects: readonly SidebarProjectSnapshot[];
  activeKey: string | null;
  navigate: (ref: ScopedThreadRef) => void;
  incomplete?: boolean;
  collapsible?: boolean;
}) {
  const text = useUiText();
  const groups = collectActiveWork(threads);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [sectionExpanded, setSectionExpanded] = useState(false);
  const [open, setOpen] = useState(false);
  const projectByThread = activeWorkProjectNames(projects);
  const childCount = groups.reduce((count, group) => count + group.children.length, 0);
  const preview = activeWorkPreview(groups);
  // A task that stops running leaves the sidebar list visibly instead of vanishing.
  const previewRows = preview.map((group, index) => ({
    key: subtaskThreadKey(group.root),
    group,
    index,
  }));
  const leavingGroups = useInboxExitRows(
    previewRows,
    new Set(groups.map((group) => subtaskThreadKey(group.root))),
    (row) =>
      [
        row.index,
        row.group.root.title,
        activeWorkStatus(row.group.root) ?? "",
        row.group.children.map((child) => `${subtaskThreadKey(child)}:${child.title}`).join(","),
      ].join("|"),
    MOTION.exit,
  );
  const sidebarRows = withExitingRows(previewRows, leavingGroups);
  const leavingKeys = new Set(leavingGroups.map((row) => row.key));
  const truncated =
    preview.length < groups.length ||
    preview.some((group, index) => group.children.length < groups[index]!.children.length);
  const go = (thread: SidebarThreadSummary) => {
    navigate(scopeThreadRef(thread.environmentId, thread.id));
    setOpen(false);
  };
  const row = (thread: SidebarThreadSummary, fallback?: string, leaving = false) => {
    const key = subtaskThreadKey(thread);
    const status = activeWorkStatus(thread) ?? fallback;
    const attention = status === "待授权" || status === "待回答";
    const startedAt = thread.runtime?.activityStartedAt ?? null;
    const projectName = projectByThread.get(key) ?? null;
    const provider = sidebarProviderLabel(
      thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId,
    );
    const model = threadModelName(thread.modelSelection.model);
    const detailParts = attention
      ? [model, status ? inboxLabel(status) : null, projectName, provider]
      : [model, fallback ?? status, projectName, provider];
    const detail = detailParts.filter(Boolean).join(" · ");
    const tooltip = [model, provider, projectName, status ? inboxLabel(status) : status]
      .filter(Boolean)
      .join(" · ");
    return (
      <span className="group/inbox-row relative flex min-w-0 flex-1" data-row-actions-host="">
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                onClick={() => go(thread)}
                aria-current={activeKey === key ? "page" : undefined}
                data-active-work-row={attention ? "needs-you" : "running"}
                className="min-h-11.5 min-w-0 flex-1 rounded-lg px-2 py-1.5 text-left outline-none transition-colors duration-(--motion-hover) hover:bg-(--glimmer-hover) focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring aria-[current=page]:bg-(--shell-selected-row)"
              >
                <span
                  // The title keeps its width; its tail fades under the hover actions.
                  className="workbench-row-fade flex min-w-0 items-center gap-2"
                  data-actions={attention ? "needs-you" : "running"}
                >
                  <span
                    aria-hidden="true"
                    data-sidebar-status-slot
                    className="grid w-3.5 shrink-0 place-items-center"
                  >
                    <span data-active-work-dot className="inline-flex items-center justify-center">
                      <SidebarStatusGlyph status={attention ? "waiting" : "running"} />
                    </span>
                  </span>
                  <span className="min-w-0 flex-1 truncate text-stardust-body leading-4.5 font-medium text-sidebar-foreground">
                    {thread.title || uiText("Untitled thread")}
                  </span>
                  <span className="workbench-row-time ms-1.5 shrink-0 text-sidebar-muted-foreground">
                    {attention ? (
                      <span className={ATTENTION_PILL_CLASS}>{text("Handle")}</span>
                    ) : (
                      <ActiveWorkTimer
                        startedAt={startedAt}
                        fallbackTimestamp={thread.runtime?.activityStartedAt ?? thread.updatedAt}
                      />
                    )}
                  </span>
                </span>
                <span
                  data-sidebar-status-line
                  className="mt-0.5 block truncate ps-5.25 text-xs leading-4 text-sidebar-muted-foreground"
                >
                  {detail}
                </span>
              </button>
            }
          />
          <TooltipPopup side="right">
            {stardustDisplayText(thread.title) || uiText("Untitled thread")}
            <br />
            {tooltip}
          </TooltipPopup>
        </Tooltip>
        {/* A leaving snapshot drops its menus: a portalled menu would outlive the inert row. */}
        {leaving ? null : (
          <InboxQuickActions
            mode={attention ? "needs-you" : "running"}
            threadRef={scopeThreadRef(thread.environmentId, thread.id)}
            title={displayThreadTitle(thread.title)}
            onOpen={() => go(thread)}
          />
        )}
      </span>
    );
  };
  const renderGroups = (all: boolean) => (
    <ul
      // The sidebar copy glides as tasks start and finish; the "view all" popover stays still.
      ref={all ? undefined : observeSidebarList}
      aria-label={all ? uiText("All active tasks") : uiText("Active tasks")}
      className="relative space-y-0.5"
    >
      {(all ? groups.map((group) => ({ group })) : sidebarRows).map(({ group }) => {
        const { root, children } = group;
        const key = subtaskThreadKey(root);
        const expanded = all || !collapsed.has(key);
        const leaving = !all && leavingKeys.has(key);
        return (
          <li
            key={key}
            inert={leaving}
            aria-hidden={leaving || undefined}
            data-flip-exiting={leaving ? "" : undefined}
            className={leaving ? "workbench-inbox-exit" : undefined}
          >
            <div className="flex min-w-0 items-center">
              {children.length && !all ? (
                <button
                  type="button"
                  aria-label={uiText("{action} subtasks for {title}", {
                    action: expanded ? uiText("Collapse") : uiText("Expand"),
                    title: root.title,
                  })}
                  aria-expanded={expanded}
                  onClick={() =>
                    setCollapsed((previous) => {
                      const next = new Set(previous);
                      if (next.has(key)) next.delete(key);
                      else next.add(key);
                      return next;
                    })
                  }
                  className="shrink-0 rounded-md p-0.5 text-sidebar-muted-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <DisclosureChevron open={expanded} />
                </button>
              ) : null}
              {row(
                root,
                children.length
                  ? children.length === 1
                    ? uiText("Waiting for {count} subtask", { count: children.length })
                    : uiText("Waiting for {count} subtasks", { count: children.length })
                  : undefined,
                leaving,
              )}
            </div>
            <WorkbenchDisclosure open={expanded && children.length > 0}>
              <ul
                className="ml-3 border-l border-(--glimmer-line) pl-1.5"
                aria-label={uiText("{title}’s active subtasks", { title: root.title })}
              >
                {children.map((child) => (
                  <li key={subtaskThreadKey(child)} className="flex min-w-0">
                    {row(child, undefined, leaving)}
                  </li>
                ))}
              </ul>
            </WorkbenchDisclosure>
          </li>
        );
      })}
    </ul>
  );
  const needsAttention = (thread: SidebarThreadSummary) =>
    !thread.deletedAt &&
    (thread.hasPendingApprovals ||
      thread.hasPendingUserInput ||
      thread.pendingSubagentRequest === "approval" ||
      thread.pendingSubagentRequest === "user_input");
  const hasAttention = groups.some(
    (group) => needsAttention(group.root) || group.children.some(needsAttention),
  );

  if (collapsible && groups.length === 0 && leavingGroups.length === 0 && !incomplete) {
    return null;
  }

  const overflowPopover = truncated ? (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="ghost" size="xs" />}>
        {uiText("View all {count} items", { count: groups.length + childCount })}
      </PopoverTrigger>
      <PopoverPopup side="right" align="start" width="lg" padding="compact">
        <PopoverTitle>
          {uiText("In progress · {main} main tasks, {subtasks} subtasks", {
            main: groups.length,
            subtasks: childCount,
          })}
        </PopoverTitle>
        <div className="mt-2 max-h-[min(65vh,640px)] overflow-y-auto">{renderGroups(true)}</div>
      </PopoverPopup>
    </Popover>
  ) : null;

  if (collapsible) {
    const hasRows = groups.length > 0 || leavingGroups.length > 0;
    return (
      <section
        aria-label={text("Running tasks overview")}
        className="pt-1 pb-0.5"
        data-sidebar-cap-section=""
      >
        <button
          type="button"
          aria-expanded={sectionExpanded}
          data-active-work-summary=""
          onClick={() => setSectionExpanded((value) => !value)}
          className="flex h-6 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-xs leading-4 font-medium text-sidebar-muted-foreground outline-none transition-colors duration-(--motion-hover) hover:bg-(--glimmer-hover) hover:text-sidebar-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span aria-hidden="true" className="grid w-3.5 shrink-0 place-items-center">
            {hasAttention ? (
              <SidebarStatusGlyph status="waiting" />
            ) : groups.length > 0 ? (
              <SidebarStatusGlyph status="running" />
            ) : (
              <span className="size-1.5 shrink-0 rounded-full bg-sidebar-muted-foreground/45" />
            )}
          </span>
          <span className="truncate font-medium text-sidebar-muted-foreground">
            {text("Running")}
          </span>
          {childCount > 0 ? (
            <span className="truncate text-xs text-sidebar-muted-foreground/80">
              {uiText("· Includes {count} subtasks", { count: childCount })}
            </span>
          ) : null}
          <span
            className={cn(
              ROUNDED_NUM_CLASS,
              "ml-auto shrink-0 text-xs leading-4 font-medium",
              hasAttention
                ? "inline-flex h-4 min-w-4 items-center justify-center rounded-md bg-warning/15 px-1.5 text-warning-foreground"
                : "text-sidebar-muted-foreground",
            )}
          >
            {groups.length}
          </span>
          <span className="inline-flex shrink-0 items-center text-sidebar-muted-foreground/80">
            <DisclosureChevron open={sectionExpanded} />
          </span>
        </button>
        {incomplete ? (
          <p role="status" className="px-2 pt-0.5 text-xs leading-4 text-sidebar-muted-foreground">
            {uiText("Connection pending. Some statuses may be out of date.")}
          </p>
        ) : null}
        <WorkbenchDisclosure open={sectionExpanded && hasRows}>
          <div className="pt-1">
            {hasRows ? renderGroups(false) : null}
            {overflowPopover}
          </div>
        </WorkbenchDisclosure>
      </section>
    );
  }

  return (
    <section
      aria-label={text("Running tasks overview")}
      className="pt-1 pb-1"
      data-sidebar-cap-section=""
    >
      <div
        className="flex h-6 items-center gap-1.5 px-2 text-xs leading-4 font-medium text-sidebar-muted-foreground"
        data-sidebar-cap=""
      >
        <span>{text("Running")}</span>
        {groups.length === 0 ? (
          <span className="font-normal">
            <span aria-hidden>· </span>
            <span>{text("No active tasks")}</span>
          </span>
        ) : childCount ? (
          <span className="font-normal">
            {uiText("· Includes {count} subtasks", { count: childCount })}
          </span>
        ) : null}
        <span className={cn(ROUNDED_NUM_CLASS, "ml-auto font-medium")}>{groups.length}</span>
      </div>
      {incomplete ? (
        <p role="status" className="px-2 text-xs leading-4 text-sidebar-muted-foreground">
          {uiText("Connection pending. Some statuses may be out of date.")}
        </p>
      ) : null}
      {groups.length === 0 && leavingGroups.length === 0 ? null : renderGroups(false)}
      {overflowPopover}
    </section>
  );
}
