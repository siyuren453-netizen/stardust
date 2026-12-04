import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  formatSubagentDisplayTitle,
  resolveSubagentMetadata,
} from "@t3tools/client-runtime/state/subagent-display";
import type {
  EnvironmentId,
  OrchestrationV2Subagent,
  ScopedThreadRef,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { ChevronDownIcon, ChevronRightIcon, GitForkIcon } from "lucide-react";
import { useState } from "react";
import { useMessages } from "gt-react";

import { useOverviewText } from "../../custom/i18n/overviewText";
import { cn } from "~/lib/utils";
import { useLinkedThreadOpener } from "../../state/linkedThreadView";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { AgentStatusMark, AgentStatusRing } from "../shell/AgentStatusMark";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { AgentElapsed } from "./AgentElapsed";
import {
  isSubagentRunningStatus,
  subagentStatusOverviewKey,
  summarizeThreadSubagents,
  toSubagentAgentStatus,
} from "./threadSubagentsPopover.logic";

function ThreadSubagentRow({
  parentRef,
  agent,
  providers,
  onOpenThread,
  onClose,
}: {
  readonly parentRef: ScopedThreadRef;
  readonly agent: OrchestrationV2Subagent;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onClose: () => void;
}) {
  const { t } = useOverviewText();
  const resolveMessages = useMessages();
  const title = formatSubagentDisplayTitle(agent.title?.trim() || t("Subagent tag"));
  const provider = providers.find((item) => item.instanceId === agent.providerInstanceId);
  const metadata = resolveSubagentMetadata(
    {
      model: agent.model,
      modelSelection: agent.modelSelection,
      provider,
    },
    resolveMessages,
  );
  const elapsedAgent = {
    status: agent.status,
    startedAt: agent.startedAt === null ? null : DateTime.formatIso(agent.startedAt),
    completedAt: agent.completedAt === null ? null : DateTime.formatIso(agent.completedAt),
  };
  const remoteOpener = useLinkedThreadOpener(parentRef, agent.remoteChild, title);
  const canOpen = agent.childThreadId !== null || remoteOpener !== null;
  const statusLabel = t(subagentStatusOverviewKey(agent.status));
  const isRunning = isSubagentRunningStatus(agent.status);
  const isFailed = agent.status === "failed";
  const displayName = provider?.displayName ?? agent.driver;

  const handleClick = () => {
    if (agent.childThreadId !== null) {
      onClose();
      onOpenThread(agent.childThreadId);
      return;
    }
    if (remoteOpener) {
      onClose();
      remoteOpener.open("primary");
    }
  };

  const rowContent = (
    <>
      <AgentStatusMark
        driverKind={agent.driver}
        displayName={displayName}
        status={toSubagentAgentStatus(agent.status)}
      />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-xs font-medium text-foreground">{title}</span>
        </span>
        <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
          <span className="min-w-0 truncate">{metadata.modelLabel}</span>
          <span aria-hidden className="shrink-0 opacity-50">
            ·
          </span>
          <span
            className={cn(
              "shrink-0 whitespace-nowrap",
              isRunning && "font-medium text-foreground",
              isFailed && "font-medium text-destructive",
            )}
          >
            {statusLabel}
          </span>
        </span>
      </span>
      <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
        <AgentElapsed agent={elapsedAgent} />
      </span>
      {canOpen ? (
        <ChevronRightIcon
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground/65 transition-colors group-hover/subagent-row:text-foreground"
        />
      ) : null}
    </>
  );

  if (!canOpen) {
    return (
      <div
        data-thread-subagent-row={agent.id}
        className="flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left"
      >
        {rowContent}
      </div>
    );
  }

  return (
    <button
      type="button"
      data-thread-subagent-row={agent.id}
      onClick={handleClick}
      className="group/subagent-row flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {rowContent}
    </button>
  );
}

export function ThreadSubagentsPopover({
  environmentId,
  threadId,
  subagents,
  onOpenThread,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly subagents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const { t } = useOverviewText();
  const [open, setOpen] = useState(false);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;

  if (subagents.length === 0) return null;

  const summary = summarizeThreadSubagents(subagents);
  const parentRef = scopeThreadRef(environmentId, threadId);
  const runningProvider = summary.firstRunning
    ? providers.find((item) => item.instanceId === summary.firstRunning?.providerInstanceId)
    : undefined;
  const label =
    summary.runningCount > 0
      ? `${t("Subagents badge {count}", { count: summary.total })} · ${t("Subagent summary running", { count: summary.runningCount })}`
      : t("Subagents badge {count}", { count: summary.total });

  return (
    <div className="shrink-0 [-webkit-app-region:no-drag]">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <button
              type="button"
              data-thread-subagents-trigger=""
              aria-label={label}
              className={cn(
                "inline-flex h-5.5 shrink-0 cursor-pointer items-center gap-1.25 rounded-md px-1.75 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                summary.runningCount > 0
                  ? "bg-(--chat-fill-strong) text-foreground hover:bg-accent"
                  : "bg-(--chat-fill) text-muted-foreground hover:bg-(--chat-fill-strong) hover:text-foreground",
              )}
            >
              {summary.firstRunning ? (
                <AgentStatusMark
                  driverKind={summary.firstRunning.driver}
                  displayName={runningProvider?.displayName ?? summary.firstRunning.driver}
                  status="running"
                  className="size-4"
                />
              ) : summary.runningCount > 0 ? (
                <span aria-hidden className="relative inline-block size-3.5 shrink-0">
                  <AgentStatusRing status="running" />
                </span>
              ) : (
                <GitForkIcon aria-hidden className="size-3 shrink-0" />
              )}
              <span className="tabular-nums">{label}</span>
              <ChevronDownIcon aria-hidden className="size-3 shrink-0 opacity-70" />
            </button>
          }
        />
        <PopoverPopup side="bottom" align="start" width="md" padding="compact">
          <div className="flex items-center justify-between gap-2 pb-1.5">
            <PopoverTitle>{t("Subagents badge {count}", { count: summary.total })}</PopoverTitle>
            {summary.runningCount > 0 ? (
              <span className="text-2xs font-medium tabular-nums text-muted-foreground">
                {t("Subagent summary running", { count: summary.runningCount })}
              </span>
            ) : null}
          </div>
          <div role="list" className="flex max-h-72 flex-col gap-0.5 overflow-y-auto pr-0.5">
            {summary.sorted.map((agent) => (
              <div key={agent.id} role="listitem">
                <ThreadSubagentRow
                  parentRef={parentRef}
                  agent={agent}
                  providers={providers}
                  onOpenThread={onOpenThread}
                  onClose={() => setOpen(false)}
                />
              </div>
            ))}
          </div>
        </PopoverPopup>
      </Popover>
    </div>
  );
}
