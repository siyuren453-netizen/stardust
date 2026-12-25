import {
  BookMarkedIcon,
  ClockIcon,
  CornerDownRightIcon,
  GitBranchIcon,
  HistoryIcon,
  PlayIcon,
  SearchIcon,
  UsersIcon,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  buildBotRunTree,
  type BotBackgroundRunRecord,
  type BotRunPage,
  type BotRunTreeNode,
} from "@t3tools/shared/custom/orca-bot-types";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { cn } from "../lib/utils";
import { useBotRuns } from "./botHomeClient";
import { useAssistantLocale, useAssistantText } from "./i18n/assistantText";

const triggers = {
  schedule: "Scheduled run",
  tidy: "Tidy up memory",
  look_around: "Look around the project",
  group: "Group wake-up",
  delegated: "Delegated task",
  manual: "Manual run",
} as const;

const statuses = {
  running: ["Running", "bg-primary/12 text-primary", "bg-primary"],
  completed: ["Run completed", "bg-success/12 text-success-foreground", "bg-success"],
  failed: ["Run failed", "bg-destructive/12 text-destructive", "bg-destructive"],
  cancelled: ["Run cancelled", "bg-muted text-muted-foreground", "bg-muted-foreground/50"],
} as const;

function TriggerIcon({ trigger }: { trigger: BotBackgroundRunRecord["trigger"] }) {
  switch (trigger) {
    case "schedule":
      return <ClockIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />;
    case "tidy":
      return <BookMarkedIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />;
    case "look_around":
      return <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />;
    case "group":
      return <UsersIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />;
    case "delegated":
      return <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />;
    case "manual":
      return <PlayIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />;
  }
}

function RunBadge({ status }: { status: BotBackgroundRunRecord["status"] }) {
  const t = useAssistantText();
  const [label, tone, dot] = statuses[status];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-2xs font-medium",
        tone,
      )}
    >
      {status === "running" ? (
        <span aria-hidden className="glimmer-lamp-sm" />
      ) : (
        <span aria-hidden className={cn("h-2.5 w-[2.5px] rounded-full", dot)} />
      )}
      <span>{t(label)}</span>
    </span>
  );
}

function RunRow({
  run,
  environmentId,
  compact,
}: {
  run: BotBackgroundRunRecord;
  environmentId: EnvironmentId;
  compact: boolean;
}) {
  const t = useAssistantText();
  const locale = useAssistantLocale();
  const started = new Date(run.startedAt);
  const seconds =
    run.finishedAt === null
      ? null
      : Math.max(0, Math.round((Date.parse(run.finishedAt) - started.getTime()) / 1_000));
  const title =
    run.trigger === "tidy" || run.trigger === "look_around" ? t(triggers[run.trigger]) : run.title;
  const contents = (
    <>
      <div className="flex items-start justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          {!compact ? <TriggerIcon trigger={run.trigger} /> : null}
          <span
            className={cn(
              "min-w-0 font-medium text-foreground",
              compact ? "truncate" : "break-words text-xs leading-snug",
            )}
          >
            {title}
          </span>
        </span>
        <RunBadge status={run.status} />
      </div>
      {!compact && (
        <>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-muted-foreground tabular-nums">
            {run.trigger !== "tidy" && run.trigger !== "look_around" && (
              <span>{t(triggers[run.trigger])}</span>
            )}
            <time dateTime={run.startedAt}>{started.toLocaleString(locale)}</time>
            {seconds !== null && <span>{t("{count} sec", { count: String(seconds) })}</span>}
          </div>
          {(run.error ?? run.summary) && (
            <p
              className={cn(
                "whitespace-pre-wrap break-words rounded-lg px-2 py-1.5 text-xs leading-relaxed",
                run.error
                  ? "bg-destructive/8 text-destructive"
                  : "bg-muted/45 text-muted-foreground",
              )}
            >
              {run.error ?? run.summary}
            </p>
          )}
        </>
      )}
    </>
  );
  const row = compact
    ? "grid gap-1 rounded-md px-2 py-1 text-xs transition-colors"
    : "grid gap-1.5 rounded-xl border border-border/65 bg-background/60 p-3 text-sm transition-colors";
  return run.threadId ? (
    <Link
      to="/$environmentId/$threadId"
      draggable={false}
      params={{ environmentId, threadId: run.threadId }}
      className={cn(
        row,
        compact ? "hover:bg-accent" : "hover:border-border hover:bg-(--glimmer-hover)",
      )}
    >
      {contents}
    </Link>
  ) : (
    <div className={row}>{contents}</div>
  );
}

function TaskTree({
  nodes,
  environmentId,
}: {
  nodes: readonly BotRunTreeNode[];
  environmentId: EnvironmentId;
}) {
  return (
    <ul className="ml-2 grid gap-0.5 border-l border-border/70 pl-2">
      {nodes.map((node) => (
        <li key={node.threadId} className="min-w-0">
          <Link
            to="/$environmentId/$threadId"
            draggable={false}
            params={{ environmentId, threadId: node.threadId }}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-(--glimmer-hover) hover:text-foreground"
          >
            <CornerDownRightIcon className="size-3 shrink-0 opacity-60" aria-hidden />
            <span className="truncate">{node.title}</span>
          </Link>
          {node.children.length > 0 && (
            <TaskTree nodes={node.children} environmentId={environmentId} />
          )}
        </li>
      ))}
    </ul>
  );
}

export function BotRunHistory({
  environmentId,
  botId,
  workers,
  compact = false,
}: {
  environmentId: EnvironmentId;
  botId?: string | undefined;
  workers: readonly EnvironmentThreadShell[];
  compact?: boolean;
}) {
  const query = useBotRuns(environmentId, botId);
  return (
    <BotRunHistoryRows
      data={query?.data}
      error={query?.error}
      environmentId={environmentId}
      workers={workers}
      compact={compact}
    />
  );
}

function BotRunHistoryRows({
  data,
  error,
  environmentId,
  workers,
  compact = false,
}: {
  data: BotRunPage | undefined;
  error?: string | undefined;
  environmentId: EnvironmentId;
  workers: readonly EnvironmentThreadShell[];
  compact?: boolean;
}) {
  const t = useAssistantText();
  const tree = buildBotRunTree(
    workers.flatMap((thread) =>
      thread.environmentId === environmentId && !thread.deletedAt
        ? [
            {
              threadId: thread.id,
              parentThreadId:
                thread.delegatedFrom?.environmentId === environmentId
                  ? thread.delegatedFrom.threadId
                  : (thread.lineage?.parentThreadId ?? null),
              title: thread.title,
            },
          ]
        : [],
    ),
    data?.tree,
  );
  const runs = compact
    ? data?.runs
        .toSorted((a, b) => Number(b.status === "running") - Number(a.status === "running"))
        .slice(0, 3)
    : data?.runs;
  return (
    <div className={compact ? "grid gap-0.5" : "grid gap-3"}>
      {compact && !!runs?.length && (
        <h3 className="px-2 pt-1.5 text-2xs font-medium text-muted-foreground">
          {t("Run history")}
        </h3>
      )}
      {!compact && (error || !data || runs?.length === 0) && (
        <div className="grid justify-items-center gap-2 rounded-xl border border-dashed border-border/70 px-4 py-8 text-center">
          <HistoryIcon className="size-5 text-muted-foreground/60" aria-hidden />
          <p role="status" className="text-xs text-muted-foreground">
            {t(
              error ? "Could not load run history" : data ? "No runs yet" : "Loading run history…",
            )}
          </p>
        </div>
      )}
      {runs?.map((run) => (
        <RunRow key={run.id} environmentId={environmentId} run={run} compact={compact} />
      ))}
      {tree.length > 0 && (
        <section className="grid gap-1.5">
          <h3
            className={
              compact
                ? "px-2 pt-1.5 text-2xs font-medium text-muted-foreground"
                : "text-2xs font-semibold text-muted-foreground"
            }
          >
            {t("Derived tasks")}
          </h3>
          <TaskTree nodes={tree} environmentId={environmentId} />
        </section>
      )}
    </div>
  );
}
