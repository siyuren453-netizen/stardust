import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { AlertCircleIcon, Columns2Icon, GitBranchIcon } from "lucide-react";
import { useState, type CSSProperties } from "react";

import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { translateSessionError } from "../i18n/sessionErrorTranslation";
import { cn } from "../lib/utils";
import { useOverviewText, type OverviewCopyKey } from "./i18n/overviewText";
import {
  formatCompactRelativeTime,
  type PanoramicColumnId,
  type PanoramicThreadNode,
  type PanoramicThreadStatus,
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
  needs_you: {
    titleKey: "Needs you column",
    dotClass: "bg-warning",
    badgeVariant: "warning",
  },
  error: {
    titleKey: "Error column",
    dotClass: "bg-destructive",
    badgeVariant: "error",
  },
  running: {
    titleKey: "Running column",
    dotClass: "bg-primary",
    badgeVariant: "info",
  },
  done: {
    titleKey: "Done column",
    dotClass: "bg-success",
    badgeVariant: "success",
  },
};

type CardVisualTone = "running" | "waiting" | "error" | "done";

const CARD_TONE_STYLES: Readonly<
  Record<
    CardVisualTone,
    {
      readonly barClass: string;
      readonly cardClass: string;
      readonly titleClass: string;
      readonly statusClass: string;
    }
  >
> = {
  running: {
    barClass: "bg-primary",
    cardClass:
      "border-primary/25 bg-card shadow-[0_1px_2px_rgb(0_0_0/0.03)] hover:border-primary/40 hover:shadow-sm dark:border-primary/30 dark:shadow-none dark:hover:border-primary/50",
    titleClass: "text-foreground",
    statusClass: "text-primary",
  },
  waiting: {
    barClass: "bg-warning",
    cardClass:
      "border-warning/30 bg-card shadow-[0_1px_2px_rgb(0_0_0/0.03)] hover:border-warning/45 hover:shadow-sm dark:border-warning/35 dark:shadow-none dark:hover:border-warning/55",
    titleClass: "text-foreground",
    statusClass: "text-warning-foreground",
  },
  error: {
    barClass: "bg-destructive",
    cardClass:
      "border-destructive/30 bg-card shadow-[0_1px_2px_rgb(0_0_0/0.03)] hover:border-destructive/45 hover:shadow-sm dark:border-destructive/35 dark:shadow-none dark:hover:border-destructive/55",
    titleClass: "text-foreground",
    statusClass: "text-destructive-foreground",
  },
  done: {
    barClass: "bg-success/55 group-hover:bg-success/85",
    cardClass:
      "border-border/75 bg-muted/35 hover:border-border hover:bg-card hover:shadow-xs dark:border-border/70 dark:bg-card/60 dark:hover:border-border dark:hover:bg-card/90 dark:hover:shadow-none",
    titleClass: "text-foreground/80 group-hover:text-foreground",
    statusClass: "text-muted-foreground/85 group-hover:text-muted-foreground",
  },
};

function resolveCardVisualTone(status: PanoramicThreadStatus): CardVisualTone {
  if (status.column === "error") return "error";
  if (status.column === "needs_you") return "waiting";
  if (status.column === "running") {
    if (status.labelKey === "Waiting" || status.labelKey === "Queued") {
      return "waiting";
    }
    return "running";
  }
  return "done";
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
  density = "default",
  showProject,
  staggerIndex,
  isArchiving = false,
}: PanoramicCardActions & {
  readonly node: PanoramicThreadNode;
  readonly viewMode: PanoramicViewMode;
  readonly density?: "default" | "child";
  readonly showProject?: boolean;
  readonly staggerIndex?: number;
  readonly isArchiving?: boolean;
}) {
  const { t, locale } = useOverviewText();
  const thread = node.thread;
  const shouldShowProject = showProject ?? viewMode === "flat";
  const title = thread.title.trim() || t("Untitled thread");
  const modelLabel = shortModelName(thread.modelSelection?.model);
  const relativeUpdated = formatCompactRelativeTime(thread.updatedAt, nowMs, locale);
  const tone = CARD_TONE_STYLES[resolveCardVisualTone(node.ownStatus)];
  const rawError = node.ownStatus.column === "error" ? (thread.runtime?.lastError ?? null) : null;
  const translatedError =
    rawError !== null && rawError.trim().length > 0
      ? translateSessionError(rawError, locale)
      : null;

  const [entered, setEntered] = useState(staggerIndex === undefined);
  const shouldAnimateEnter = !entered && !isArchiving && staggerIndex !== undefined;
  const staggerStyle =
    shouldAnimateEnter && staggerIndex < 6
      ? ({ "--panoramic-stagger": staggerIndex } as CSSProperties)
      : undefined;

  return (
    <article
      style={staggerStyle}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) {
          setEntered(true);
        }
      }}
      className={cn(
        "group relative flex min-w-0 flex-col overflow-hidden rounded-lg border transition-[transform,box-shadow,border-color,background-color,opacity] duration-150 ease-out hover:-translate-y-px active:scale-[0.99] focus-within:border-ring/60 motion-reduce:transition-colors motion-reduce:hover:translate-y-0 motion-reduce:active:scale-100",
        density === "child" ? "py-1.5 ps-3 pe-2.5" : "py-2 ps-3.5 pe-2.5",
        tone.cardClass,
        shouldAnimateEnter && "panoramic-enter",
        isArchiving &&
          "pointer-events-none scale-[0.97] opacity-0 duration-180 motion-reduce:scale-100",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-y-0 start-0 w-[3px] transition-colors duration-200 ease-out motion-reduce:transition-none",
          tone.barClass,
        )}
      />

      <div className="flex min-w-0 items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => onOpenThread(thread)}
          className={cn(
            "min-w-0 flex-1 cursor-pointer truncate text-left leading-snug font-medium outline-none after:absolute after:inset-0 focus-visible:underline",
            density === "child" ? "text-xs" : "text-stardust-body",
            tone.titleClass,
          )}
        >
          {title}
        </button>

        <div className="relative z-10 flex shrink-0 items-center gap-1.5">
          <div className="opacity-0 transition-opacity duration-120 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100 motion-reduce:transition-none">
            <SharedTooltipTrigger
              label={t("Open in split")}
              render={
                <Button
                  size="icon-micro"
                  variant="ghost-muted"
                  aria-label={t("Open in split")}
                  onClick={() => onOpenSplit(thread)}
                >
                  <Columns2Icon />
                </Button>
              }
            />
          </div>
          <span
            className={cn(
              "shrink-0 text-2xs leading-none font-medium transition-colors duration-200 ease-out motion-reduce:transition-none",
              tone.statusClass,
            )}
          >
            {t(node.ownStatus.labelKey)}
          </span>
        </div>
      </div>

      <div className="mt-1 flex min-w-0 items-center gap-1.5 overflow-hidden text-2xs leading-tight text-muted-foreground">
        {shouldShowProject ? (
          <span className="max-w-28 shrink-0 truncate font-medium text-foreground/75">
            {node.projectTitle ?? t("No project")}
          </span>
        ) : null}
        {viewMode === "flat" && node.parentTitle ? (
          <span className="max-w-32 shrink-0 truncate text-muted-foreground/80">
            {t("From parent: {title}", { title: node.parentTitle })}
          </span>
        ) : null}
        {modelLabel ? (
          <span className="max-w-32 shrink-0 truncate rounded bg-muted/75 px-1.5 py-px font-mono text-3xs leading-tight text-muted-foreground">
            {modelLabel}
          </span>
        ) : null}
        {thread.branch ? (
          <span className="inline-flex min-w-0 max-w-40 items-center gap-0.5 text-muted-foreground/85">
            <GitBranchIcon aria-hidden className="size-2.5 shrink-0 opacity-70" />
            <span className="truncate font-mono text-3xs">{thread.branch}</span>
          </span>
        ) : null}
        {relativeUpdated ? (
          <span className="ms-auto shrink-0 text-3xs tabular-nums text-muted-foreground/80">
            {relativeUpdated}
          </span>
        ) : null}
      </div>

      {translatedError ? (
        <div className="relative z-10 mt-1.5 flex min-w-0 items-center gap-1.5 border-t border-destructive/15 pt-1.5 text-2xs text-destructive-foreground">
          <AlertCircleIcon aria-hidden className="size-3 shrink-0 opacity-85" />
          <SharedTooltipTrigger
            side="bottom"
            align="start"
            variant="code"
            label={translatedError.original}
            render={
              <button
                type="button"
                onClick={() => onOpenThread(thread)}
                className="min-w-0 flex-1 cursor-pointer truncate text-left outline-none focus-visible:underline"
              >
                {translatedError.summary}
              </button>
            }
          />
        </div>
      ) : null}
    </article>
  );
}

export interface PanoramicCardActions {
  readonly nowMs: number;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  readonly onOpenSplit: (thread: EnvironmentThreadShell) => void;
}
