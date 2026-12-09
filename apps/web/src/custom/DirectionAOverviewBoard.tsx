import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { FolderIcon } from "lucide-react";
import { useState } from "react";

import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import {
  DirectionAStatusMark,
  type DirectionAStatus,
} from "../components/shell/DirectionAStatusMark";
import { displayThreadTitle } from "../i18n";
import { cn } from "../lib/utils";
import { buildThreadRouteParams } from "../threadRoutes";
import type { PanoramicProviderDisplay } from "./PanoramicFlowCanvas";
import { classifyPanoramicThreadStatus } from "./panoramicDashboard.logic";
import {
  formatLocalizedDuration,
  formatLocalizedRelativeTime,
  shortProviderDisplayName,
  shortRepoName,
} from "./directionAFormat";

type BoardStatusFilter = "all" | "needs_you" | "running" | "done" | "idle";
type BoardGroupMode = "project" | "status";

interface BoardEntry {
  readonly thread: EnvironmentThreadShell;
  readonly bucket: Exclude<BoardStatusFilter, "all">;
  readonly statusMark: DirectionAStatus;
  readonly projectKey: string;
  readonly projectName: string;
  readonly hostLabel: string;
  readonly provider: PanoramicProviderDisplay;
  readonly children: ReadonlyArray<EnvironmentThreadShell>;
}

function mapThreadBucket(thread: EnvironmentThreadShell): {
  bucket: Exclude<BoardStatusFilter, "all">;
  statusMark: DirectionAStatus;
} {
  const classified = classifyPanoramicThreadStatus(thread);
  if (classified?.column === "needs_you") {
    return { bucket: "needs_you", statusMark: "approval" };
  }
  if (classified?.column === "error") {
    return { bucket: "needs_you", statusMark: "error" };
  }
  if (classified?.column === "running") {
    return { bucket: "running", statusMark: "running" };
  }
  if (classified?.column === "done" && thread.latestRun?.status === "completed") {
    return { bucket: "done", statusMark: "done" };
  }
  return { bucket: "idle", statusMark: "idle" };
}

export function DirectionAOverviewBoard({
  threads,
  projectNames,
  hostLabelByEnv,
  providerFor,
  nowMs,
}: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly hostLabelByEnv: ReadonlyMap<string, string>;
  readonly providerFor: (thread: EnvironmentThreadShell) => PanoramicProviderDisplay;
  readonly nowMs: number;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<BoardStatusFilter>("all");
  const [groupMode, setGroupMode] = useState<BoardGroupMode>("project");

  // Index active/recent non-archived non-assistant sessions and attach delegated sub-threads
  const visibleThreads = threads.filter(
    (thread) =>
      thread.archivedAt === null && !thread.assistantProfile && !thread.assistantConversationOf,
  );
  const childrenByParent = new Map<string, EnvironmentThreadShell[]>();
  const rootThreads: EnvironmentThreadShell[] = [];

  for (const thread of visibleThreads) {
    const parentId = thread.lineage?.parentThreadId;
    if (parentId) {
      const parentKey = `${thread.environmentId}:${parentId}`;
      const list = childrenByParent.get(parentKey) ?? [];
      list.push(thread);
      childrenByParent.set(parentKey, list);
    } else {
      rootThreads.push(thread);
    }
  }

  const entries: BoardEntry[] = rootThreads
    .map((thread) => {
      const { bucket, statusMark } = mapThreadBucket(thread);
      const pKey = JSON.stringify([thread.environmentId, thread.projectId]);
      const rawProject = projectNames.get(pKey) ?? gt("Workspace");
      const projectName = shortRepoName(rawProject) || rawProject;
      const hostLabel = hostLabelByEnv.get(thread.environmentId) ?? gt("Local");
      const parentKey = `${thread.environmentId}:${thread.id}`;
      const children = (childrenByParent.get(parentKey) ?? []).toSorted((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      );
      return {
        thread,
        bucket,
        statusMark,
        projectKey: pKey,
        projectName,
        hostLabel,
        provider: providerFor(thread),
        children,
      };
    })
    .toSorted((a, b) => {
      const order: Record<Exclude<BoardStatusFilter, "all">, number> = {
        needs_you: 0,
        running: 1,
        done: 2,
        idle: 3,
      };
      const diff = order[a.bucket] - order[b.bucket];
      return diff !== 0 ? diff : b.thread.updatedAt.localeCompare(a.thread.updatedAt);
    });

  const counts = {
    all: entries.length,
    needs_you: entries.filter((e) => e.bucket === "needs_you").length,
    running: entries.filter((e) => e.bucket === "running").length,
    done: entries.filter((e) => e.bucket === "done").length,
    idle: entries.filter((e) => e.bucket === "idle").length,
  };

  const filteredEntries =
    filter === "all" ? entries : entries.filter((entry) => entry.bucket === filter);

  const openThread = (thread: EnvironmentThreadShell) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  };

  // Build grouped rows
  const groupedRows: Array<{
    readonly id: string;
    readonly title: string;
    readonly subtitle: string;
    readonly items: BoardEntry[];
  }> = [];

  if (groupMode === "project") {
    const byProject = new Map<string, BoardEntry[]>();
    for (const entry of filteredEntries) {
      const list = byProject.get(entry.projectKey) ?? [];
      list.push(entry);
      byProject.set(entry.projectKey, list);
    }
    for (const [projectKey, items] of byProject) {
      const hostSet = new Set(items.map((item) => item.hostLabel));
      const hostSummary =
        hostSet.size === 1 ? [...hostSet][0]! : gt("{count} computers", { count: hostSet.size });
      groupedRows.push({
        id: projectKey,
        title: items[0]!.projectName,
        subtitle: `${gt("{count} sessions", { count: items.length })} · ${hostSummary}`,
        items,
      });
    }
  } else {
    const statusOrder: ReadonlyArray<{
      readonly id: Exclude<BoardStatusFilter, "all">;
      readonly label: string;
    }> = [
      { id: "needs_you", label: gt("Needs your attention") },
      { id: "running", label: gt("In progress") },
      { id: "done", label: gt("Completed") },
      { id: "idle", label: gt("Standby") },
    ];
    for (const group of statusOrder) {
      const items = filteredEntries.filter((e) => e.bucket === group.id);
      if (items.length === 0) continue;
      groupedRows.push({
        id: group.id,
        title: group.label,
        subtitle: gt("{count} sessions", { count: items.length }),
        items,
      });
    }
  }

  const totalSubtasks = filteredEntries.reduce((sum, entry) => sum + entry.children.length, 0);

  const filterChips: ReadonlyArray<{
    readonly id: BoardStatusFilter;
    readonly label: string;
    readonly count: number;
  }> = [
    { id: "all", label: gt("All"), count: counts.all },
    { id: "needs_you", label: gt("Needs your attention"), count: counts.needs_you },
    { id: "running", label: gt("In progress"), count: counts.running },
    { id: "done", label: gt("Completed"), count: counts.done },
    { id: "idle", label: gt("Standby"), count: counts.idle },
  ];

  const renderCardTiming = (entry: BoardEntry) => {
    if (entry.bucket === "running") {
      const started = entry.thread.latestRun?.startedAt ?? entry.thread.updatedAt;
      const elapsedSec = Math.max(0, Math.floor((nowMs - Date.parse(started)) / 1000));
      return (
        <span className="a-tnum">
          {Number.isFinite(elapsedSec) ? formatLocalizedDuration(elapsedSec, gt) : gt("Running")}
        </span>
      );
    }
    return (
      <span className="a-tnum">
        {formatLocalizedRelativeTime(
          entry.thread.latestRun?.completedAt ?? entry.thread.updatedAt,
          nowMs,
          gt,
        )}
      </span>
    );
  };

  return (
    <>
      <div className="a-board-toolbar">
        <div className="a-chip-row" role="group" aria-label={gt("Filter by status")}>
          {filterChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              aria-pressed={filter === chip.id}
              className="a-chip a-tnum"
              onClick={() => setFilter(chip.id)}
            >
              {chip.label} {chip.count}
            </button>
          ))}
        </div>

        <div className="a-seg" role="group" aria-label={gt("Group board by")}>
          <button
            type="button"
            className="a-seg-btn"
            aria-pressed={groupMode === "project"}
            onClick={() => setGroupMode("project")}
          >
            {gt("By project")}
          </button>
          <button
            type="button"
            className="a-seg-btn"
            aria-pressed={groupMode === "status"}
            onClick={() => setGroupMode("status")}
          >
            {gt("By status")}
          </button>
        </div>
      </div>

      <section className="a-board-groups" aria-label={gt("Session board")}>
        <div className="a-board-cols-head a-tnum">
          <span>
            {groupMode === "project" ? gt("Projects") : gt("Status")} · {groupedRows.length}
          </span>
          <span>
            {gt("Main sessions")} · {filteredEntries.length}
          </span>
          <span>
            {gt("Subtasks")} · {totalSubtasks}
          </span>
        </div>

        {groupedRows.length === 0 ? (
          <div className="p-6 text-center text-stardust-body text-(--a-t3)">
            {gt("No matching sessions")}
          </div>
        ) : (
          groupedRows.map((row) => {
            const groupHasAnyChild = row.items.some((entry) => entry.children.length > 0);
            return (
              <div key={row.id} className="a-board-row">
                <div className="a-board-proj">
                  <span className="a-board-proj-name">
                    <FolderIcon aria-hidden="true" className="size-3.5 shrink-0 text-(--a-t3)" />
                    <span className="truncate">{row.title}</span>
                  </span>
                  <span className="a-board-proj-meta a-tnum">{row.subtitle}</span>
                </div>

                <div className="a-board-threads">
                  {row.items.map((entry) => {
                    const hasChildren = entry.children.length > 0;
                    const agentShort = shortProviderDisplayName(
                      entry.provider.driverKind,
                      entry.provider.displayName,
                    );
                    const whoParts = [agentShort, entry.hostLabel];
                    if (groupMode === "status") {
                      whoParts.unshift(entry.projectName);
                    }
                    if (hasChildren) {
                      whoParts.push(gt("{count} subtasks", { count: entry.children.length }));
                    }
                    const statusDetail =
                      entry.bucket === "needs_you"
                        ? gt("Waiting approval")
                        : entry.bucket === "running"
                          ? gt("Running")
                          : entry.bucket === "done"
                            ? gt("Completed")
                            : gt("Standby");
                    return (
                      <button
                        key={scopedThreadKey(
                          scopeThreadRef(entry.thread.environmentId, entry.thread.id),
                        )}
                        type="button"
                        className={cn("a-board-card", hasChildren && "a-board-card--has-child")}
                        onClick={() => openThread(entry.thread)}
                      >
                        <span className="a-board-card-top">
                          <span className="a-board-card-title">
                            <DirectionAStatusMark status={entry.statusMark} size={13} />
                            <span className="truncate">
                              {displayThreadTitle(entry.thread.title)}
                            </span>
                          </span>
                          <span className="shrink-0 text-xs text-(--a-t3)">
                            {renderCardTiming(entry)}
                          </span>
                        </span>
                        <span className="a-board-card-meta a-tnum">
                          <span className="a-board-card-who">
                            <ProviderInstanceIcon
                              driverKind={entry.provider.driverKind}
                              displayName={entry.provider.displayName}
                              accentColor={entry.provider.accentColor}
                              acpRegistryAgentId={entry.provider.acpRegistryAgentId}
                              acpRegistryIconUrl={entry.provider.acpRegistryIconUrl}
                              showBadge={false}
                              iconClassName="size-3.5"
                              className="size-3.5 shrink-0"
                            />
                            <span className="truncate">{whoParts.join(" · ")}</span>
                          </span>
                          <span className="shrink-0 truncate">{statusDetail}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="a-board-children">
                  {!groupHasAnyChild ? (
                    <div className="a-board-child-slot">
                      <span className="a-board-empty-dash">{gt("No subtasks")}</span>
                    </div>
                  ) : (
                    row.items.map((entry) => {
                      const rowKey = scopedThreadKey(
                        scopeThreadRef(entry.thread.environmentId, entry.thread.id),
                      );
                      if (entry.children.length === 0) {
                        return <div key={`${rowKey}-empty`} className="a-board-child-slot" />;
                      }
                      const firstChild = entry.children[0]!;
                      const childProvider = providerFor(firstChild);
                      const childState = mapThreadBucket(firstChild);
                      const childAgent = shortProviderDisplayName(
                        childProvider.driverKind,
                        childProvider.displayName,
                      );
                      const childStarted = firstChild.latestRun?.startedAt ?? firstChild.updatedAt;
                      const childElapsed = Math.max(
                        0,
                        Math.floor((nowMs - Date.parse(childStarted)) / 1000),
                      );
                      return (
                        <div key={`${rowKey}-sub-${firstChild.id}`} className="a-board-child-slot">
                          <button
                            type="button"
                            className="a-board-card"
                            onClick={() => openThread(firstChild)}
                          >
                            <span className="a-board-card-top">
                              <span className="a-board-card-title">
                                <DirectionAStatusMark status={childState.statusMark} size={13} />
                                <span className="truncate">
                                  {displayThreadTitle(firstChild.title)}
                                </span>
                              </span>
                              <span className="shrink-0 text-xs text-(--a-t3) a-tnum">
                                {childState.bucket === "running" && Number.isFinite(childElapsed)
                                  ? formatLocalizedDuration(childElapsed, gt)
                                  : formatLocalizedRelativeTime(firstChild.updatedAt, nowMs, gt)}
                              </span>
                            </span>
                            <span className="a-board-card-meta a-tnum">
                              <span className="a-board-card-who">
                                <ProviderInstanceIcon
                                  driverKind={childProvider.driverKind}
                                  displayName={childProvider.displayName}
                                  accentColor={childProvider.accentColor}
                                  acpRegistryAgentId={childProvider.acpRegistryAgentId}
                                  acpRegistryIconUrl={childProvider.acpRegistryIconUrl}
                                  showBadge={false}
                                  iconClassName="size-3.5"
                                  className="size-3.5 shrink-0"
                                />
                                <span className="truncate">
                                  {childAgent}
                                  {entry.children.length > 1
                                    ? ` · +${entry.children.length - 1}`
                                    : ""}
                                </span>
                              </span>
                            </span>
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })
        )}
      </section>
    </>
  );
}
