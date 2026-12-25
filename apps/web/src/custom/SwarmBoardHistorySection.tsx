import type { EnvironmentId } from "@t3tools/contracts";
import { ChevronDownIcon, ChevronRightIcon, UsersIcon } from "lucide-react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import { useOverviewText } from "./i18n/overviewText";
import { formatCompactRelativeTime } from "./panoramicDashboard.logic";
import {
  resolveSwarmBoardProjectTitle,
  type SwarmBoardProjectIndex,
  type SwarmBoardProjectTarget,
} from "./SwarmBoardProjectLookup";

export interface SwarmBoardSectionCopy {
  readonly activeSection: string;
  readonly historySection: (count: number) => string;
  readonly noActiveTitle: string;
  readonly noActiveHint: string;
  readonly noActiveCompact: string;
  readonly completedLabel: string;
  readonly viewingHistory: string;
  readonly backToLive: string;
  readonly membersCount: (count: number) => string;
}

export interface SwarmBoardHistoryItem extends SwarmBoardProjectTarget {
  readonly title: string;
  readonly updatedAt: string;
  readonly counts: {
    readonly totalMembers: number;
    readonly messageCount: number;
  };
}

export function SwarmBoardEmptyActiveView({
  completedBoards,
  historyExpanded,
  onToggleHistory,
  onSelectBoard,
  environmentId,
  projectIndex,
  copy,
  nowMs,
}: {
  readonly completedBoards: readonly SwarmBoardHistoryItem[];
  readonly historyExpanded: boolean;
  readonly onToggleHistory: () => void;
  readonly onSelectBoard: (swarmId: string) => void;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly projectIndex: SwarmBoardProjectIndex;
  readonly copy: SwarmBoardSectionCopy;
  readonly nowMs: number;
}) {
  const { t, locale } = useOverviewText();

  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto scrollbar-gutter-both px-3.5 py-6 sm:px-4">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 pb-safe">
        <div
          data-slot="swarm-no-active-empty"
          className="flex flex-col items-center justify-center gap-2 rounded-lg border border-(--glimmer-line) bg-(--glimmer-raise) px-5 py-7 text-center"
        >
          <div className="flex size-8 items-center justify-center rounded-lg border border-(--glimmer-line) bg-(--glimmer-seg) text-(--glimmer-t3)">
            <UsersIcon className="size-4" />
          </div>
          <p className="text-xs font-medium text-(--glimmer-t1)">{copy.noActiveTitle}</p>
          <p className="max-w-md text-2xs text-(--glimmer-t3)">{copy.noActiveHint}</p>
        </div>

        {completedBoards.length > 0 ? (
          <section
            data-slot="swarm-history-section"
            className="overflow-hidden rounded-lg border border-(--glimmer-line) bg-(--glimmer-raise)"
          >
            <button
              type="button"
              data-slot="swarm-history-toggle"
              aria-expanded={historyExpanded}
              onClick={onToggleHistory}
              className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium text-(--glimmer-t2) transition-colors outline-none hover:bg-(--glimmer-hover) hover:text-(--glimmer-t1) focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <span className="flex items-center gap-1.5">
                {historyExpanded ? (
                  <ChevronDownIcon className="size-3.5 shrink-0" />
                ) : (
                  <ChevronRightIcon className="size-3.5 shrink-0" />
                )}
                <span>{copy.historySection(completedBoards.length)}</span>
              </span>
              {completedBoards[0] ? (
                <span className="glimmer-num shrink-0 text-2xs tabular-nums text-(--glimmer-t3)">
                  {formatCompactRelativeTime(completedBoards[0].updatedAt, nowMs, locale)}
                </span>
              ) : null}
            </button>

            {historyExpanded ? (
              <div className="divide-y divide-(--glimmer-line) border-t border-(--glimmer-line)">
                {completedBoards.map((board) => {
                  const projectTitle = resolveSwarmBoardProjectTitle(
                    board,
                    environmentId,
                    projectIndex,
                  );
                  return (
                    <button
                      key={board.swarmId}
                      type="button"
                      data-slot="swarm-history-item"
                      data-swarm-id={board.swarmId}
                      onClick={() => onSelectBoard(board.swarmId)}
                      className="flex w-full min-w-0 cursor-pointer items-center gap-2 px-3 py-1.5 text-left transition-colors outline-none hover:bg-(--glimmer-hover) focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <span
                        aria-hidden
                        className="h-2.5 w-[2px] shrink-0 rounded-full bg-(--glimmer-t4)"
                      />
                      <span className="min-w-0 flex-1 truncate text-xs font-medium text-(--glimmer-t1)">
                        {board.title}
                      </span>
                      {projectTitle ? (
                        <span
                          data-slot="swarm-item-project"
                          className="max-w-[30%] shrink-0 truncate text-2xs text-(--glimmer-t3)"
                        >
                          {projectTitle}
                        </span>
                      ) : null}
                      <span className="glimmer-num hidden shrink-0 text-2xs tabular-nums text-(--glimmer-t3) sm:inline">
                        {copy.membersCount(board.counts.totalMembers)} ·{" "}
                        {t("{count} messages", { count: board.counts.messageCount })}
                      </span>
                      <span className="glimmer-num shrink-0 text-2xs tabular-nums text-(--glimmer-t3)">
                        {formatCompactRelativeTime(board.updatedAt, nowMs, locale)}
                      </span>
                      <ChevronRightIcon className="size-3.5 shrink-0 text-(--glimmer-t3)" />
                    </button>
                  );
                })}
              </div>
            ) : null}
          </section>
        ) : null}
      </div>
    </div>
  );
}

export function SwarmBoardSidebarHistory({
  completedBoards,
  activeSwarmId,
  historyExpanded,
  onToggleHistory,
  onSelectBoard,
  environmentId,
  projectIndex,
  copy,
  nowMs,
}: {
  readonly completedBoards: readonly SwarmBoardHistoryItem[];
  readonly activeSwarmId: string;
  readonly historyExpanded: boolean;
  readonly onToggleHistory: () => void;
  readonly onSelectBoard: (swarmId: string) => void;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly projectIndex: SwarmBoardProjectIndex;
  readonly copy: SwarmBoardSectionCopy;
  readonly nowMs: number;
}) {
  const { locale } = useOverviewText();

  if (completedBoards.length === 0) return null;

  return (
    <div
      data-slot="swarm-history-section"
      className="flex flex-col border-t border-(--glimmer-line) pt-1.5"
    >
      <button
        type="button"
        data-slot="swarm-history-toggle"
        aria-expanded={historyExpanded}
        onClick={onToggleHistory}
        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-1.5 py-1 text-left text-2xs font-medium text-(--glimmer-t2) transition-colors outline-none hover:bg-(--glimmer-hover) hover:text-(--glimmer-t1) focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="flex items-center gap-1">
          {historyExpanded ? (
            <ChevronDownIcon className="size-3.5 shrink-0" />
          ) : (
            <ChevronRightIcon className="size-3.5 shrink-0" />
          )}
          <span>{copy.historySection(completedBoards.length)}</span>
        </span>
      </button>

      {historyExpanded ? (
        <div className="mt-1 flex flex-col gap-1">
          {completedBoards.map((board) => {
            const selected = board.swarmId === activeSwarmId;
            const projectTitle = resolveSwarmBoardProjectTitle(board, environmentId, projectIndex);
            return (
              <button
                key={board.swarmId}
                type="button"
                data-slot="swarm-history-item"
                data-swarm-id={board.swarmId}
                onClick={() => onSelectBoard(board.swarmId)}
                className={cn(
                  "flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg border px-2 py-1 text-left transition-colors outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
                  selected
                    ? "border-(--glimmer-line-strong) bg-(--glimmer-pick) text-(--glimmer-t1) shadow-glimmer-pick"
                    : "border-transparent text-(--glimmer-t2) hover:border-(--glimmer-line) hover:bg-(--glimmer-hover) hover:text-(--glimmer-t1)",
                )}
              >
                <span
                  aria-hidden
                  className="h-2.5 w-[2px] shrink-0 rounded-full bg-(--glimmer-t4)"
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-xs text-(--glimmer-t1)">{board.title}</span>
                  {projectTitle ? (
                    <span
                      data-slot="swarm-item-project"
                      className="truncate text-2xs text-(--glimmer-t3)"
                    >
                      {projectTitle}
                    </span>
                  ) : null}
                </span>
                <span className="glimmer-num shrink-0 text-2xs tabular-nums text-(--glimmer-t3)">
                  {formatCompactRelativeTime(board.updatedAt, nowMs, locale)}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function SwarmBoardHistoryBanner({
  showBackToLive,
  onBackToLive,
  copy,
}: {
  readonly showBackToLive: boolean;
  readonly onBackToLive: () => void;
  readonly copy: SwarmBoardSectionCopy;
}) {
  return (
    <div
      data-slot="swarm-history-detail-banner"
      className="flex flex-wrap items-center justify-between gap-2 border-b border-(--glimmer-line) bg-(--glimmer-seg) px-3 py-1.5 text-2xs text-(--glimmer-t2) sm:px-4"
    >
      <div className="flex items-center gap-2">
        <Badge size="sm" variant="outline">
          {copy.completedLabel}
        </Badge>
        <span>{copy.viewingHistory}</span>
      </div>
      {showBackToLive ? (
        <Button size="xs" variant="ghost-muted" onClick={onBackToLive}>
          {copy.backToLive}
        </Button>
      ) : null}
    </div>
  );
}
