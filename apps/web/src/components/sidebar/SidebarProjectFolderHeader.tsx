import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ContextMenuSource } from "@t3tools/contracts";
import { ChevronDownIcon, SquarePenIcon } from "lucide-react";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { memo } from "react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useUiStateStore } from "../../uiStateStore";
import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { SidebarStatusGlyph, type SidebarGlyphStatus } from "../shell/AgentStatusMark";
import { ProjectFolderMark } from "../shell/ThreadListPresentation";
import { Button } from "../ui/button";
import { MiddleTruncate } from "../ui/middle-truncate";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const FOLDER_DOT_GLYPH_STATUS: Record<
  "attention" | "failed" | "unread" | "working",
  SidebarGlyphStatus
> = {
  attention: "waiting",
  failed: "error",
  unread: "unread",
  working: "running",
};

const FOLDER_DOT_LABEL = {
  attention: msg(", needs you", { $context: "project folder status, read after its name" }),
  failed: msg(", failed", { $context: "project folder status, read after its name" }),
  unread: msg(", done", { $context: "project folder status, read after its name" }),
  working: msg(", working", { $context: "project folder status, read after its name" }),
} as const;

/** The folder's sidebar tree row; its thread rows name it as their parent. */
export function sidebarFolderRowId(projectKey: string) {
  return `folder:${projectKey}`;
}

export const SidebarProjectFolderHeader = memo(function SidebarProjectFolderHeader(props: {
  group: SidebarProjectSnapshot;
  collapsed: boolean;
  count: number;
  hiddenThreads: readonly EnvironmentThreadShell[];
  onToggle: (group: SidebarProjectSnapshot) => void;
  onNewThread: (group: SidebarProjectSnapshot) => void;
  onContextMenu: (
    group: SidebarProjectSnapshot,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { group, collapsed, hiddenThreads } = props;
  const rowId = sidebarFolderRowId(group.projectKey);
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const dot = collapsed
    ? resolveSidebarFolderDot(
        hiddenThreads.map((thread) => ({
          ...thread,
          lastVisitedAt: resolveThreadLastVisitedAt(
            thread.lastVisitedAt,
            localLastVisitedAtById[
              scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))
            ],
          ),
        })),
      )
    : null;
  return (
    <li
      data-testid="sidebar-project-folder"
      className="group/project-folder relative mt-2 list-none first:mt-0"
    >
      <button
        type="button"
        data-sidebar-row={rowId}
        aria-expanded={!collapsed}
        onClick={() => props.onToggle(group)}
        onContextMenu={(event) => {
          event.preventDefault();
          props.onContextMenu(
            group,
            { x: event.clientX, y: event.clientY },
            contextMenuSourceOf(event),
          );
        }}
        className="flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ProjectFolderMark project={group} name={group.displayName} />
        <span data-project-name="" className="min-w-0 flex-1 overflow-hidden">
          <MiddleTruncate value={stardustDisplayText(group.displayName)} />
        </span>
        <span className="ml-auto inline-flex shrink-0 items-center gap-1 transition-opacity group-hover/project-folder:invisible group-has-[[data-sidebar-action-for]:focus]/project-folder:invisible pointer-coarse:invisible">
          {dot ? (
            <span className="grid w-3.5 shrink-0 place-items-center">
              <SidebarStatusGlyph status={FOLDER_DOT_GLYPH_STATUS[dot]} />
              <span className="sr-only">{m(FOLDER_DOT_LABEL[dot])}</span>
            </span>
          ) : null}
          {props.count > 0 ? <span className="shell-folder-count">{props.count}</span> : null}
          {collapsed ? (
            <ChevronDownIcon
              aria-hidden
              className="size-3 shrink-0 -rotate-90 text-sidebar-muted-foreground transition-transform"
            />
          ) : null}
        </span>
      </button>
      {/* Sits over the trailing count and chevron, which hide on hover or focus. */}
      <span className="pointer-events-none absolute inset-y-0 right-1 flex items-center opacity-0 focus-within:pointer-events-auto focus-within:opacity-100 group-hover/project-folder:pointer-events-auto group-hover/project-folder:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100">
        <SharedTooltipTrigger
          render={
            <Button
              data-sidebar-action-for={rowId}
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt("New thread in {project}", {
                project: stardustDisplayText(group.displayName),
              })}
              onClick={() => props.onNewThread(group)}
            />
          }
          label={
            <>
              <T>
                New thread in <Var>{stardustDisplayText(group.displayName)}</Var>
              </T>
            </>
          }
        >
          <SquarePenIcon aria-hidden />
        </SharedTooltipTrigger>
      </span>
    </li>
  );
});
