import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { SideThreadOpenIntent } from "@t3tools/client-runtime/side-thread";
import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import {
  NodeId,
  type EnvironmentId,
  type OrchestrationV2PendingBackgroundTask,
  type OrchestrationV2Run,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadShell,
  type ScopedThreadRef,
  type ServerProvider,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, ChevronUpIcon } from "lucide-react";
import { use, useState } from "react";

import { cn } from "~/lib/utils";
import { SideThreadsOpenContext, useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { useThreadRelationshipShells } from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";
import { useLinkedThreadOpener } from "../../state/linkedThreadView";
import { orchestrationEnvironment } from "../../state/orchestration";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { AgentElapsed } from "./AgentElapsed";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import {
  buildThreadSubagentRows,
  formatThreadSubagentBarSummary,
  type ThreadSubagentDisplayStatus,
  type ThreadSubagentRowModel,
} from "@t3tools/client-runtime/state/thread-subagent-rows";

const STATUS_DOT_CLASS: Readonly<Record<ThreadSubagentDisplayStatus, string>> = {
  running: "bg-(--glimmer-ok,var(--success))",
  needs_user: "bg-warning",
  completed: "bg-muted-foreground/45",
  failed: "bg-destructive",
  stopped: "bg-muted-foreground/45",
};

const STATUS_TEXT_CLASS: Readonly<Record<ThreadSubagentDisplayStatus, string>> = {
  running: "text-foreground",
  needs_user: "text-warning-foreground",
  completed: "text-muted-foreground",
  failed: "text-destructive",
  stopped: "text-muted-foreground",
};

/** Static provider badge with a non-animated status dot (avoids continuous GPU repaints). */
function ThreadSubagentStaticAvatar({
  row,
  className,
}: {
  readonly row: Pick<
    ThreadSubagentRowModel,
    | "driver"
    | "providerDisplayName"
    | "providerIconUrl"
    | "acpRegistryAgentId"
    | "accentColor"
    | "showInstanceBadge"
    | "statusKind"
  >;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden
      data-subagent-status={row.statusKind}
      className={cn(
        "relative inline-flex size-5.5 shrink-0 items-center justify-center rounded-full border border-border/60 bg-muted/70",
        className,
      )}
    >
      <ProviderInstanceIcon
        driverKind={row.driver}
        displayName={row.providerDisplayName}
        accentColor={row.accentColor}
        acpRegistryAgentId={row.acpRegistryAgentId}
        acpRegistryIconUrl={row.providerIconUrl}
        showBadge={row.showInstanceBadge}
        size="compact"
        className="z-auto"
        iconClassName="size-3.5"
      />
      <span
        className={cn(
          "absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-background",
          STATUS_DOT_CLASS[row.statusKind],
        )}
      />
    </span>
  );
}

export function ThreadSubagentRowItem({
  parentRef,
  row,
  onOpenThread,
  onAfterOpen,
  onStop,
  isStopping = false,
  compact = false,
}: {
  readonly parentRef: ScopedThreadRef;
  readonly row: ThreadSubagentRowModel;
  readonly onOpenThread: (
    threadId: ThreadId,
    environmentId?: EnvironmentId,
    intent?: SideThreadOpenIntent,
  ) => void;
  readonly onAfterOpen?: (() => void) | undefined;
  readonly onStop?: ((row: ThreadSubagentRowModel) => void) | undefined;
  readonly isStopping?: boolean | undefined;
  readonly compact?: boolean | undefined;
}) {
  const gt = useGT();
  const trigger = useSideThreadTrigger();
  const canOpenSideThread = use(SideThreadsOpenContext);
  const remoteOpener = useLinkedThreadOpener(parentRef, row.remoteChild, row.title);

  const open = !canOpenSideThread
    ? null
    : row.childThreadId !== null
      ? (intent: SideThreadOpenIntent) => {
          onAfterOpen?.();
          onOpenThread(row.childThreadId!, undefined, intent);
        }
      : remoteOpener !== null
        ? (intent: SideThreadOpenIntent) => {
            onAfterOpen?.();
            remoteOpener.open(intent);
          }
        : null;
  const panel = row.childThreadId !== null || remoteOpener?.mode === "linked";
  const showStop = row.stopMode !== null && onStop !== undefined;

  const body = (
    <>
      <ThreadSubagentStaticAvatar row={row} />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center justify-between gap-2">
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
            {row.title}
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-2xs">
            <span
              className={cn(
                "shrink-0 whitespace-nowrap font-medium",
                STATUS_TEXT_CLASS[row.statusKind],
              )}
            >
              {row.statusLabel}
            </span>
            <span className="shrink-0 whitespace-nowrap tabular-nums text-muted-foreground">
              <AgentElapsed agent={row.elapsedAgent} />
            </span>
          </span>
        </span>
        {row.modelDisplay || row.activityText ? (
          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
            {row.modelDisplay ? (
              <span className="max-w-[46%] shrink-0 truncate">{row.modelDisplay}</span>
            ) : null}
            {row.modelDisplay && row.activityText ? (
              <span aria-hidden className="shrink-0 opacity-50">
                ·
              </span>
            ) : null}
            {row.activityText ? (
              <span
                className={cn(
                  "min-w-0 flex-1 truncate",
                  row.statusKind === "failed" && "text-destructive/90",
                  row.statusKind === "needs_user" && "text-warning-foreground",
                )}
              >
                {row.activityText}
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
      {open !== null ? (
        <ChevronRightIcon
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground/55 transition-colors group-hover/subagent-row:text-foreground"
        />
      ) : null}
    </>
  );

  const primaryClassName = cn(
    "group/subagent-row flex min-w-0 flex-1 items-center gap-2 text-left",
    compact ? "rounded-md px-2 py-1.5" : "px-2.5 py-1.5",
  );

  return (
    <div
      role="listitem"
      data-thread-subagent-row={row.id}
      data-subagent-status={row.statusKind}
      className={cn("flex min-w-0 items-center", showStop && "pr-1.5")}
    >
      {open !== null ? (
        <button
          type="button"
          aria-label={gt("Open {title}", { title: row.title, $context: "subagent row aria-label" })}
          {...trigger(open, { panel })}
          className={cn(
            primaryClassName,
            "cursor-pointer transition-colors hover:bg-accent/60 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          )}
        >
          {body}
        </button>
      ) : (
        <div className={primaryClassName}>{body}</div>
      )}
      {showStop ? (
        <span className="shrink-0 pl-1">
          <Button
            size="micro"
            variant="ghost-destructive"
            disabled={isStopping}
            aria-label={gt("Stop {title}", {
              title: row.title,
              $context: "subagent stop button aria-label",
            })}
            onClick={() => onStop(row)}
          >
            {isStopping
              ? gt("Stopping...", { $context: "subagent stopping state" })
              : gt("Stop", { $context: "verb, stops a subagent" })}
          </Button>
        </span>
      ) : null}
    </div>
  );
}

interface ThreadSubagentsBarProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly subagents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly runs?:
    | ReadonlyArray<Pick<OrchestrationV2Run, "id" | "ordinal" | "status" | "startedAt">>
    | undefined;
  readonly turnItems?: ThreadStructure["turnItems"] | undefined;
  readonly pendingBackgroundTasks?: ReadonlyArray<OrchestrationV2PendingBackgroundTask> | undefined;
  readonly runIsLive?: boolean | undefined;
  readonly canOperateThread?: boolean | undefined;
  readonly isStoppingBackgroundWork?: boolean | undefined;
  readonly onStopBackgroundWork?: (() => Promise<void>) | undefined;
  readonly onOpenThread: (
    threadId: ThreadId,
    environmentId?: EnvironmentId,
    intent?: SideThreadOpenIntent,
  ) => void;
  readonly providers?: ReadonlyArray<ServerProvider> | undefined;
  readonly childShells?: ReadonlyArray<OrchestrationV2ThreadShell> | undefined;
  readonly onStopSubagent?: ((row: ThreadSubagentRowModel) => Promise<void>) | undefined;
}

export function ThreadSubagentsBar({
  environmentId,
  threadId,
  subagents,
  runs,
  turnItems,
  pendingBackgroundTasks,
  runIsLive = false,
  canOperateThread = false,
  isStoppingBackgroundWork = false,
  onStopBackgroundWork,
  onOpenThread,
  providers: providersOverride,
  childShells: childShellsOverride,
  onStopSubagent,
}: ThreadSubagentsBarProps) {
  const gt = useGT();
  const resolveMessages = useMessages();
  const parentRef = scopeThreadRef(environmentId, threadId);
  const threadKey = `${environmentId}:${threadId}`;
  const [expandedForKey, setExpandedForKey] = useState<string | null>(null);
  const [stoppingRowId, setStoppingRowId] = useState<string | null>(null);

  const envProviders =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const providersByEnvironment = useEnvironmentProviders();
  const serverSettings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const relationshipShells = useThreadRelationshipShells(parentRef);
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn);
  const stopWorkflowCommand = useAtomCommand(orchestrationEnvironment.stopWorkflow);
  const canOperateWorkflow = useAtomValue(
    orchestrationEnvironment.stopWorkflow.permissionAtom(environmentId),
  );

  const rows = buildThreadSubagentRows({
    threadId,
    subagents,
    runs,
    turnItems,
    childShells: childShellsOverride ?? relationshipShells,
    pendingBackgroundTasks,
    providers: providersOverride ?? envProviders,
    providersByEnvironment,
    serverSettings,
    runIsLive,
    canOperateThread,
    canOperateWorkflow: canOperateThread && canOperateWorkflow,
    scope: "inline",
    resolveMessages,
  });

  if (rows.length === 0) return null;

  const expanded = expandedForKey === threadKey;
  const barSummary = formatThreadSubagentBarSummary(rows, resolveMessages);
  const previewRows = rows.slice(0, 3);

  const handleStopRow = async (row: ThreadSubagentRowModel) => {
    if (stoppingRowId !== null) return;
    if (onStopSubagent) {
      setStoppingRowId(row.id);
      await onStopSubagent(row);
      setStoppingRowId(null);
      return;
    }
    if (row.stopMode === "background") {
      if (!onStopBackgroundWork) return;
      setStoppingRowId(row.id);
      await onStopBackgroundWork();
      setStoppingRowId(null);
      return;
    }
    if (row.subagentId === null) return;
    setStoppingRowId(row.id);
    if (row.stopMode === "workflow") {
      const result = await stopWorkflowCommand({
        environmentId,
        input: { threadId: row.threadId, subagentId: NodeId.make(row.subagentId) },
      });
      setStoppingRowId(null);
      if (result._tag === "Failure") {
        toastManager.add({ type: "error", title: gt("Could not stop workflow") });
      }
      return;
    }
    const result = await interruptTurn({
      environmentId,
      input: { threadId: row.threadId, subagentId: row.subagentId },
    });
    setStoppingRowId(null);
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: gt("Could not stop subagent") });
    }
  };

  return (
    <section
      aria-label={gt("Active subagents", { $context: "subagent list region aria-label" })}
      data-thread-subagents-bar="true"
      className="surface-glass mx-auto mb-1.5 w-full max-w-(--chat-content-max-width) overflow-hidden rounded-xl border border-border/55 shadow-2xs"
    >
      <button
        type="button"
        data-thread-subagents-toggle=""
        aria-expanded={expanded}
        onClick={() => setExpandedForKey(expanded ? null : threadKey)}
        className="flex w-full min-w-0 cursor-pointer items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-accent/50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span aria-hidden className="flex shrink-0 items-center -space-x-1.5">
          {previewRows.map((row) => (
            <ThreadSubagentStaticAvatar key={row.id} row={row} className="size-5" />
          ))}
        </span>
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
          {barSummary.title}
        </span>
        <span className="flex shrink-0 items-center gap-1.5 text-2xs">
          <span
            className={cn(
              "shrink-0 whitespace-nowrap font-medium",
              STATUS_TEXT_CLASS[barSummary.tone],
            )}
          >
            {barSummary.statusSummary}
          </span>
          {barSummary.elapsedAgent ? (
            <span className="shrink-0 whitespace-nowrap tabular-nums text-muted-foreground">
              <AgentElapsed agent={barSummary.elapsedAgent} />
            </span>
          ) : null}
          {expanded ? (
            <ChevronUpIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          )}
        </span>
      </button>
      {expanded ? (
        <div
          role="list"
          className="max-h-60 divide-y divide-border/40 overflow-y-auto border-t border-border/40"
        >
          {rows.map((row) => (
            <ThreadSubagentRowItem
              key={row.id}
              parentRef={parentRef}
              row={row}
              onOpenThread={onOpenThread}
              onStop={(target) => {
                void handleStopRow(target);
              }}
              isStopping={
                stoppingRowId === row.id ||
                (row.stopMode === "background" && isStoppingBackgroundWork)
              }
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}
