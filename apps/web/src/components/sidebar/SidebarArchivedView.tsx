import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts";
import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import { useGT } from "gt-react";
import { ArchiveIcon, ArchiveXIcon, ListFilterIcon, Trash2Icon, XIcon } from "lucide-react";
import { useRef, useState, useSyncExternalStore } from "react";

import { displayThreadTitle } from "~/i18n";
import { m as resolveMessage } from "~/i18n/messages";
import { useUiText } from "~/i18n/useUiText";
import { setActiveOnlyFilter } from "../../custom/personalPreferences";
import { useThreadActions } from "../../hooks/useThreadActions";
import { useArchivedThreadSnapshots } from "../../lib/archivedThreadsState";
import { cn } from "../../lib/utils";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { stackedThreadToast, toastManager } from "../ui/toast";

export type SidebarThreadFilterMode = "all" | "running" | "approval" | "archived";

let sidebarThreadFilterMode: SidebarThreadFilterMode = "all";
const filterListeners = new Set<() => void>();

function subscribeSidebarThreadFilter(listener: () => void): () => void {
  filterListeners.add(listener);
  return () => {
    filterListeners.delete(listener);
  };
}

function readSidebarThreadFilter(): SidebarThreadFilterMode {
  return sidebarThreadFilterMode;
}

export function useSidebarThreadFilterMode(): SidebarThreadFilterMode {
  return useSyncExternalStore(
    subscribeSidebarThreadFilter,
    readSidebarThreadFilter,
    readSidebarThreadFilter,
  );
}

export function setSidebarThreadFilterMode(mode: SidebarThreadFilterMode): void {
  if (sidebarThreadFilterMode === mode) return;
  sidebarThreadFilterMode = mode;
  setActiveOnlyFilter(mode === "running" || mode === "approval");
  for (const listener of filterListeners) {
    listener();
  }
}

export function useSidebarArchivedFilter(): boolean {
  return useSidebarThreadFilterMode() === "archived";
}

export function setSidebarArchivedFilter(open: boolean): void {
  setSidebarThreadFilterMode(open ? "archived" : "all");
}

/**
 * Strip owner/org prefixes (e.g. `siyuren453-netizen/stardust` -> `stardust`) and path prefixes
 * so project headers and chips consistently show only the short repository/folder name.
 */
export function formatShortRepoName(
  title: string | null | undefined,
  workspaceRoot?: string | null,
): string {
  const raw = (title ?? "").trim();
  const baseFromPath = (value: string) => {
    const cleaned = value.replace(/[\\/]+$/, "");
    const parts = cleaned.split(/[\\/]/).filter(Boolean);
    return parts.at(-1) ?? cleaned;
  };
  if (raw.length > 0) {
    const normalized = raw.includes("/") || raw.includes("\\") ? baseFromPath(raw) : raw;
    // Also strip truncated `owner…repo` or `owner/repo` forms if already ellipsized.
    const afterEllipsis = normalized.includes("…")
      ? (normalized
          .split("…")
          .at(-1)
          ?.replace(/^[\\/]+/, "") ?? normalized)
      : normalized;
    const result = afterEllipsis.trim() || normalized;
    return stardustDisplayText(result);
  }
  if (workspaceRoot && workspaceRoot.trim().length > 0) {
    return stardustDisplayText(baseFromPath(workspaceRoot.trim()));
  }
  return "";
}

export function SidebarThreadFilterMenu({ compact = false }: { readonly compact?: boolean }) {
  const gt = useGT();
  const [menuOpen, setMenuOpen] = useState(false);
  const currentMode = useSidebarThreadFilterMode();

  const tooltipLabel =
    currentMode === "archived"
      ? gt("Archived")
      : currentMode === "running"
        ? gt("In progress")
        : currentMode === "approval"
          ? gt("Waiting for approval")
          : gt("Filter threads");

  const handleSelect = (nextValue: string) => {
    if (
      nextValue === "all" ||
      nextValue === "running" ||
      nextValue === "approval" ||
      nextValue === "archived"
    ) {
      setSidebarThreadFilterMode(nextValue);
    }
    setMenuOpen(false);
  };

  return (
    <Menu open={menuOpen} onOpenChange={setMenuOpen}>
      <SharedTooltipTrigger
        side="bottom"
        label={tooltipLabel}
        render={
          <MenuTrigger
            render={
              compact ? (
                <button
                  type="button"
                  aria-label={tooltipLabel}
                  data-testid="sidebar-active-filter-toggle"
                  data-a-filter-trigger=""
                  data-sidebar-thread-filter={currentMode}
                  className={cn(
                    "inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-(--a-t3) transition-colors hover:bg-(--a-bg-hover) hover:text-(--a-t1)",
                    currentMode !== "all" && "bg-(--a-chip-active-bg) text-(--a-chip-active-fg)",
                  )}
                />
              ) : (
                <Button
                  size="icon-sm"
                  variant={currentMode !== "all" ? "secondary" : "ghost-muted"}
                  aria-label={tooltipLabel}
                  data-testid="sidebar-active-filter-toggle"
                  data-a-filter-trigger=""
                  data-sidebar-thread-filter={currentMode}
                />
              )
            }
          />
        }
      >
        <ListFilterIcon aria-hidden className={compact ? "size-3" : "size-3.5"} />
      </SharedTooltipTrigger>
      <MenuPopup align="end" side="bottom" width="content">
        <MenuRadioGroup value={currentMode} onValueChange={handleSelect}>
          <MenuRadioItem value="all" data-sidebar-filter-option="all">
            {gt("All")}
          </MenuRadioItem>
          <MenuRadioItem value="running" data-sidebar-filter-option="running">
            {gt("In progress")}
          </MenuRadioItem>
          <MenuRadioItem value="approval" data-sidebar-filter-option="approval">
            {gt("Waiting for approval")}
          </MenuRadioItem>
          <MenuRadioItem value="archived" data-sidebar-filter-option="archived">
            {gt("Archived")}
          </MenuRadioItem>
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

export function SidebarArchivedView({
  environmentIds,
  onClose,
}: {
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const uiText = useUiText();
  const { unarchiveThread, confirmAndDeleteThread } = useThreadActions();
  const pendingActionsRef = useRef(new Set<string>());
  const [pendingKeys, setPendingKeys] = useState<ReadonlySet<string>>(() => new Set());
  const {
    snapshots: archivedSnapshots,
    error: archiveError,
    isLoading: isLoadingArchive,
    refresh: refreshArchivedThreads,
  } = useArchivedThreadSnapshots(environmentIds, true);

  const grouped = (() => {
    const projectsByKey = new Map(
      archivedSnapshots.flatMap(({ environmentId, snapshot }) =>
        snapshot.projects.map(
          (project) => [`${environmentId}:${project.id}`, { ...project, environmentId }] as const,
        ),
      ),
    );
    const threads = archivedSnapshots.flatMap(({ environmentId, snapshot }) =>
      snapshot.threads.map((thread) => presentThreadShell(environmentId, thread)),
    );
    const groups: Array<{
      readonly key: string;
      readonly project: NonNullable<ReturnType<typeof projectsByKey.get>>;
      readonly threads: Array<(typeof threads)[number]>;
    }> = [];
    for (const [key, project] of projectsByKey) {
      const projectThreads = threads
        .filter(
          (thread) =>
            thread.projectId === project.id && thread.environmentId === project.environmentId,
        )
        .toSorted((left, right) => {
          const leftKey = left.archivedAt ?? left.createdAt;
          const rightKey = right.archivedAt ?? right.createdAt;
          return rightKey.localeCompare(leftKey) || right.id.localeCompare(left.id);
        });
      if (projectThreads.length > 0) {
        groups.push({ key, project, threads: projectThreads });
      }
    }
    return groups;
  })();

  const totalCount = grouped.reduce((sum, group) => sum + group.threads.length, 0);

  const runRowAction = (
    thread: (typeof grouped)[number]["threads"][number],
    action: "unarchive" | "delete",
  ) => {
    const threadRef = scopeThreadRef(thread.environmentId, thread.id);
    const threadKey = scopedThreadKey(threadRef);
    if (pendingActionsRef.current.has(threadKey)) return;
    pendingActionsRef.current.add(threadKey);
    setPendingKeys(new Set(pendingActionsRef.current));

    const run = async (): Promise<AtomCommandResult<unknown, unknown> | null> => {
      if (action === "unarchive") {
        return unarchiveThread(threadRef);
      }
      return confirmAndDeleteThread(threadRef, thread.title);
    };

    void settlePromise(run).then((outcome) => {
      pendingActionsRef.current.delete(threadKey);
      setPendingKeys(new Set(pendingActionsRef.current));
      if (outcome._tag === "Success") {
        const result = outcome.value;
        if (result?._tag === "Failure" && !isAtomCommandInterrupted(result)) {
          const error = squashAtomCommandFailure(result);
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title:
                action === "unarchive"
                  ? gt("Failed to unarchive thread")
                  : gt("Failed to delete thread"),
              description:
                error instanceof Error
                  ? (thrownErrorMessage(error, resolveMessage) ?? error.message)
                  : gt("An error occurred."),
            }),
          );
        }
      }
    });
  };

  return (
    <div data-sidebar-archived-view="" className="flex min-h-0 flex-1 flex-col gap-2 px-2.5 py-2">
      <div className="flex items-center justify-between gap-1.5 rounded-lg bg-(--a-bg-subtle,var(--sidebar-row-selected)) px-2 py-1 text-xs">
        <span className="flex min-w-0 items-center gap-1.5 font-medium text-sidebar-foreground">
          <ArchiveIcon className="size-3.5 shrink-0 text-sidebar-muted-foreground" aria-hidden />
          <span className="truncate">{gt("Archived")}</span>
          <span className="shrink-0 text-2xs tabular-nums text-sidebar-muted-foreground">
            {totalCount}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-0.5">
          <SidebarThreadFilterMenu compact />
          <Button
            size="icon-micro"
            variant="ghost-muted"
            aria-label={gt("Close")}
            data-sidebar-archived-close=""
            onClick={onClose}
          >
            <XIcon />
          </Button>
        </span>
      </div>

      {isLoadingArchive && totalCount === 0 ? (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-sidebar-muted-foreground">
          <Spinner size="sm" />
          <span>{uiText("Loading archived threads")}</span>
        </div>
      ) : archiveError ? (
        <div className="flex flex-col items-center gap-2 px-2 py-6 text-center text-xs text-sidebar-muted-foreground">
          <span>{uiText("Could not load archived threads")}</span>
          <Button size="xs" variant="outline" onClick={refreshArchivedThreads}>
            {gt("Retry")}
          </Button>
        </div>
      ) : grouped.length === 0 ? (
        <div className="px-2 py-8 text-center text-xs text-sidebar-muted-foreground">
          {uiText("No archived threads")}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {grouped.map((group) => (
            <section key={group.key} className="flex flex-col gap-0.5">
              <div className="a-group-head">
                <span className="min-w-0 flex-1 truncate">
                  {formatShortRepoName(group.project.title, group.project.workspaceRoot)}
                </span>
                <span className="shrink-0 tabular-nums">{group.threads.length}</span>
              </div>
              <ul className="flex flex-col gap-0.5">
                {group.threads.map((thread) => {
                  const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
                  const busy = pendingKeys.has(key);
                  const title = displayThreadTitle(thread.title);
                  return (
                    <li
                      key={key}
                      data-archived-thread-row={thread.id}
                      className="group/archived flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs hover:bg-sidebar-row-hover"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sidebar-foreground">{title}</div>
                        <div className="truncate text-2xs text-sidebar-muted-foreground">
                          <RelativeTime timestamp={thread.archivedAt ?? thread.createdAt} />
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <SharedTooltipTrigger
                          side="top"
                          label={gt("Restore")}
                          render={
                            <Button
                              size="icon-micro"
                              variant="ghost-muted"
                              disabled={busy}
                              aria-label={gt("Restore")}
                              onClick={() => runRowAction(thread, "unarchive")}
                            />
                          }
                        >
                          <ArchiveXIcon />
                        </SharedTooltipTrigger>
                        <SharedTooltipTrigger
                          side="top"
                          label={gt("Delete")}
                          render={
                            <Button
                              size="icon-micro"
                              variant="ghost-muted"
                              disabled={busy}
                              aria-label={gt("Delete")}
                              onClick={() => runRowAction(thread, "delete")}
                            />
                          }
                        >
                          <Trash2Icon />
                        </SharedTooltipTrigger>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
