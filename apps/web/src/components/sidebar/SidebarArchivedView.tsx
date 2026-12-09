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
import { useGT } from "gt-react";
import { ArchiveIcon, ArchiveXIcon, ListFilterIcon, Trash2Icon, XIcon } from "lucide-react";
import { useRef, useState, useSyncExternalStore } from "react";

import { displayThreadTitle } from "~/i18n";
import { m as resolveMessage } from "~/i18n/messages";
import { useUiText } from "~/i18n/useUiText";
import { setActiveOnlyFilter, usePersonalPreferences } from "../../custom/personalPreferences";
import { useThreadActions } from "../../hooks/useThreadActions";
import { useArchivedThreadSnapshots } from "../../lib/archivedThreadsState";
import { ProjectFavicon } from "../ProjectFavicon";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { stackedThreadToast, toastManager } from "../ui/toast";

let sidebarArchivedFilterOpen = false;
const archivedFilterListeners = new Set<() => void>();

function subscribeSidebarArchivedFilter(listener: () => void): () => void {
  archivedFilterListeners.add(listener);
  return () => {
    archivedFilterListeners.delete(listener);
  };
}

function readSidebarArchivedFilter(): boolean {
  return sidebarArchivedFilterOpen;
}

export function useSidebarArchivedFilter(): boolean {
  return useSyncExternalStore(
    subscribeSidebarArchivedFilter,
    readSidebarArchivedFilter,
    readSidebarArchivedFilter,
  );
}

export function setSidebarArchivedFilter(open: boolean): void {
  if (sidebarArchivedFilterOpen === open) return;
  sidebarArchivedFilterOpen = open;
  for (const listener of archivedFilterListeners) {
    listener();
  }
}

export type SidebarThreadFilterMode = "all" | "active" | "archived";

export function SidebarThreadFilterMenu() {
  const gt = useGT();
  const uiText = useUiText();
  const [menuOpen, setMenuOpen] = useState(false);
  const { activeOnlyFilter } = usePersonalPreferences();
  const archivedOpen = useSidebarArchivedFilter();
  const currentMode: SidebarThreadFilterMode = archivedOpen
    ? "archived"
    : activeOnlyFilter
      ? "active"
      : "all";

  const tooltipLabel =
    currentMode === "archived"
      ? gt("Archived")
      : currentMode === "active"
        ? uiText("Showing active or pending threads only")
        : gt("Filter threads");

  const handleSelect = (nextValue: string) => {
    if (nextValue === "archived") {
      setActiveOnlyFilter(false);
      setSidebarArchivedFilter(true);
    } else if (nextValue === "active") {
      setSidebarArchivedFilter(false);
      setActiveOnlyFilter(true);
    } else {
      setSidebarArchivedFilter(false);
      setActiveOnlyFilter(false);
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
              <Button
                size="icon-sm"
                variant={currentMode !== "all" ? "secondary" : "ghost-muted"}
                aria-label={tooltipLabel}
                data-testid="sidebar-active-filter-toggle"
                data-sidebar-thread-filter={currentMode}
              />
            }
          />
        }
      >
        <ListFilterIcon />
      </SharedTooltipTrigger>
      <MenuPopup align="end" side="bottom" width="content">
        <MenuRadioGroup value={currentMode} onValueChange={handleSelect}>
          <MenuRadioItem value="all" data-sidebar-filter-option="all">
            {gt("All threads")}
          </MenuRadioItem>
          <MenuRadioItem value="active" data-sidebar-filter-option="active">
            {gt("Active only")}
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
  } = useArchivedThreadSnapshots(environmentIds);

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
    <div data-sidebar-archived-view="" className="flex min-h-0 flex-1 flex-col gap-2 px-1.5 py-1.5">
      <div className="flex items-center justify-between gap-1.5 rounded-lg bg-(--a-bg-subtle,var(--sidebar-row-selected)) px-2 py-1 text-xs">
        <span className="flex min-w-0 items-center gap-1.5 font-medium text-sidebar-foreground">
          <ArchiveIcon className="size-3.5 shrink-0 text-sidebar-muted-foreground" aria-hidden />
          <span className="truncate">{gt("Archived")}</span>
          <span className="shrink-0 text-2xs tabular-nums text-sidebar-muted-foreground">
            {totalCount}
          </span>
        </span>
        <Button
          size="icon-micro"
          variant="ghost-muted"
          aria-label={gt("Close")}
          data-sidebar-archived-close=""
          onClick={onClose}
        >
          <XIcon />
        </Button>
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
              <div className="flex items-center gap-1.5 px-1.5 py-1 text-xs font-medium text-sidebar-muted-foreground">
                <ProjectFavicon project={group.project} className="size-3.5 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{group.project.title}</span>
                <span className="shrink-0 text-2xs tabular-nums">{group.threads.length}</span>
              </div>
              <ul className="flex flex-col gap-0.5">
                {group.threads.map((thread) => {
                  const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
                  const busy = pendingKeys.has(key);
                  const title = displayThreadTitle(thread.title);
                  return (
                    <li
                      key={key}
                      className="group/archived-row flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs transition-colors hover:bg-(--a-bg-hover,var(--sidebar-row-hover))"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sidebar-foreground">{title}</div>
                        <div className="text-2xs tabular-nums text-sidebar-muted-foreground">
                          <RelativeTime timestamp={thread.archivedAt ?? thread.createdAt} />
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <SharedTooltipTrigger
                          side="top"
                          label={gt("Unarchive")}
                          render={
                            <Button
                              size="icon-micro"
                              variant="ghost-muted"
                              disabled={busy}
                              aria-label={gt("Unarchive {title}", { title })}
                              onClick={() => runRowAction(thread, "unarchive")}
                            />
                          }
                        >
                          <ArchiveXIcon className="size-3.5" />
                        </SharedTooltipTrigger>
                        <SharedTooltipTrigger
                          side="top"
                          label={gt("Delete", { $context: "verb, deletes a thread" })}
                          render={
                            <Button
                              size="icon-micro"
                              variant="ghost-muted"
                              disabled={busy}
                              aria-label={gt("Delete {title}", { title })}
                              onClick={() => runRowAction(thread, "delete")}
                            />
                          }
                        >
                          <Trash2Icon className="size-3.5" />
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
