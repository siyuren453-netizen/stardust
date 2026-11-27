import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { ArrowUpRightIcon, Columns2Icon, GitBranchIcon } from "lucide-react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { cn } from "../lib/utils";
import { useOverviewText, type OverviewCopyKey } from "./i18n/overviewText";
import {
  formatCompactRelativeTime,
  type PanoramicColumnId,
  type PanoramicThreadNode,
  type PanoramicViewMode,
} from "./panoramicDashboard.logic";

export const PANORAMIC_COLUMN_META: Record<
  PanoramicColumnId,
  {
    readonly titleKey: OverviewCopyKey;
    readonly dotClass: string;
    readonly badgeVariant: "info" | "warning" | "success" | "error";
  }
> = {
  running: {
    titleKey: "Running column",
    dotClass: "bg-sidebar-running-dot",
    badgeVariant: "info",
  },
  needs_you: {
    titleKey: "Needs you column",
    dotClass: "bg-warning",
    badgeVariant: "warning",
  },
  done: {
    titleKey: "Done column",
    dotClass: "bg-success",
    badgeVariant: "success",
  },
  error: {
    titleKey: "Error column",
    dotClass: "bg-destructive",
    badgeVariant: "error",
  },
};

function statusBadgeVariantForColumn(
  column: PanoramicColumnId,
): "info" | "warning" | "secondary" | "error" {
  if (column === "running") return "info";
  if (column === "needs_you") return "warning";
  if (column === "error") return "error";
  return "secondary";
}

function shortModelName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const segments = trimmed.split("/");
  return segments.at(-1) ?? trimmed;
}

export function PanoramicThreadCard({
  node,
  viewMode,
  nowMs,
  onOpenThread,
  onOpenSplit,
}: PanoramicCardActions & {
  readonly node: PanoramicThreadNode;
  readonly viewMode: PanoramicViewMode;
}) {
  const { t, locale } = useOverviewText();
  const thread = node.thread;
  const title = thread.title.trim() || t("Untitled thread");
  const modelLabel = shortModelName(thread.modelSelection?.model);
  const relativeUpdated = formatCompactRelativeTime(thread.updatedAt, nowMs, locale);
  const graph = viewMode === "tree";
  const titleButton = (
    <button
      type="button"
      onClick={() => onOpenThread(thread)}
      className="min-w-0 cursor-pointer text-left text-xs leading-snug font-semibold text-foreground outline-none hover:text-primary focus-visible:underline"
    >
      <span className="line-clamp-2 break-words">{title}</span>
    </button>
  );
  const status = (
    <Badge size="sm" variant={statusBadgeVariantForColumn(node.ownStatus.column)}>
      {t(node.ownStatus.labelKey)}
    </Badge>
  );

  return (
    <article
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-lg border border-border/70 p-3 transition-colors hover:border-border",
        graph ? "bg-card shadow-xs" : "bg-background/85",
      )}
    >
      <div className={cn("flex items-center justify-between gap-2", graph && "min-h-6")}>
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden
            className={cn(
              "size-2 shrink-0 rounded-full",
              PANORAMIC_COLUMN_META[node.ownStatus.column].dotClass,
            )}
          />
          {graph ? titleButton : status}
        </div>
        {graph ? (
          status
        ) : relativeUpdated ? (
          <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
            {relativeUpdated}
          </span>
        ) : null}
      </div>

      {!graph && titleButton}

      {/* Parent hint when in flat mode */}
      {viewMode === "flat" && node.parentTitle ? (
        <p className="truncate text-2xs text-muted-foreground">
          {t("From parent: {title}", { title: node.parentTitle })}
        </p>
      ) : null}

      {/* Metadata pills */}
      <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
        <span className="max-w-36 truncate rounded-sm bg-muted/65 px-1.5 py-0.5 text-foreground/85">
          {node.projectTitle ?? t("No project")}
        </span>
        {modelLabel ? (
          <span className="max-w-32 truncate rounded-sm border border-border/60 px-1.5 py-0.5 font-mono">
            {modelLabel}
          </span>
        ) : null}
        {thread.branch ? (
          <span className="inline-flex max-w-28 items-center gap-0.5 truncate">
            <GitBranchIcon className="size-3 shrink-0 opacity-75" />
            <span className="truncate font-mono">{thread.branch}</span>
          </span>
        ) : null}
        {graph && relativeUpdated && <span className="tabular-nums">{relativeUpdated}</span>}
        {graph && (
          <div className="ms-auto">
            <SharedTooltipTrigger
              label={t("Open in split")}
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={t("Open in split")}
                  onClick={() => onOpenSplit(thread)}
                >
                  <Columns2Icon />
                </Button>
              }
            />
          </div>
        )}
      </div>

      {/* Error message preview */}
      {node.ownStatus.column === "error" && thread.runtime?.lastError ? (
        <p className="line-clamp-2 rounded-md border border-destructive/30 bg-destructive/8 px-2 py-1 text-2xs text-destructive">
          {thread.runtime.lastError}
        </p>
      ) : null}

      {!graph && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2">
          <Button size="xs" variant="ghost" onClick={() => onOpenThread(thread)}>
            <span>{t("Open thread")}</span>
            <ArrowUpRightIcon />
          </Button>
          <Button size="xs" variant="outline" onClick={() => onOpenSplit(thread)}>
            <Columns2Icon />
            <span>{t("Open in split")}</span>
          </Button>
        </div>
      )}
    </article>
  );
}

export interface PanoramicCardActions {
  readonly nowMs: number;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  readonly onOpenSplit: (thread: EnvironmentThreadShell) => void;
}
