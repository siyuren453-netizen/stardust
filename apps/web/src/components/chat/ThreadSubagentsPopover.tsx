import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import type {
  EnvironmentId,
  OrchestrationV2Run,
  OrchestrationV2Subagent,
  ThreadId,
} from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { ChevronDownIcon, GitForkIcon } from "lucide-react";
import { useState } from "react";

import { useOverviewText } from "../../custom/i18n/overviewText";
import { cn } from "~/lib/utils";
import { useThreadRelationshipShells } from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { AgentStatusMark, AgentStatusRing } from "../shell/AgentStatusMark";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { ThreadSubagentRowItem } from "./ThreadSubagentsBar";
import {
  buildThreadSubagentRows,
  summarizeThreadSubagentRows,
} from "@t3tools/client-runtime/state/thread-subagent-rows";

export function ThreadSubagentsPopover({
  environmentId,
  threadId,
  subagents,
  runs,
  turnItems,
  onOpenThread,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly subagents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly runs?:
    | ReadonlyArray<Pick<OrchestrationV2Run, "id" | "ordinal" | "status" | "startedAt">>
    | undefined;
  readonly turnItems?: ThreadStructure["turnItems"] | undefined;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const { t } = useOverviewText();
  const resolveMessages = useMessages();
  const [open, setOpen] = useState(false);
  const parentRef = scopeThreadRef(environmentId, threadId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const providersByEnvironment = useEnvironmentProviders();
  const serverSettings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const relationshipShells = useThreadRelationshipShells(parentRef);

  const rows = buildThreadSubagentRows({
    threadId,
    subagents,
    runs,
    turnItems,
    childShells: relationshipShells,
    providers,
    providersByEnvironment,
    serverSettings,
    scope: "all",
    resolveMessages,
  });

  if (rows.length === 0) return null;

  const summary = summarizeThreadSubagentRows(rows);
  const activeCount = summary.runningCount + summary.needsUserCount;
  const label =
    summary.runningCount > 0 && summary.needsUserCount > 0
      ? `${t("Subagents badge {count}", { count: summary.total })} · ${t("Subagent summary running", { count: summary.runningCount })} · ${t("Subagent summary attention", { count: summary.needsUserCount })}`
      : summary.runningCount > 0
        ? `${t("Subagents badge {count}", { count: summary.total })} · ${t("Subagent summary running", { count: summary.runningCount })}`
        : summary.needsUserCount > 0
          ? `${t("Subagents badge {count}", { count: summary.total })} · ${t("Subagent summary attention", { count: summary.needsUserCount })}`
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
                "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.25 rounded-md px-1.75 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                activeCount > 0
                  ? "bg-(--chat-fill-strong) text-foreground hover:bg-accent"
                  : "bg-(--chat-fill) text-muted-foreground hover:bg-(--chat-fill-strong) hover:text-foreground",
              )}
            >
              {summary.firstActive ? (
                <AgentStatusMark
                  driverKind={summary.firstActive.driver}
                  displayName={summary.firstActive.providerDisplayName}
                  status={summary.firstActive.statusKind === "needs_user" ? "waiting" : "running"}
                  className="size-4"
                />
              ) : activeCount > 0 ? (
                <span aria-hidden className="relative inline-block size-3.5 shrink-0">
                  <AgentStatusRing status="running" />
                </span>
              ) : (
                <GitForkIcon aria-hidden className="size-3 shrink-0" />
              )}
              <span className="max-w-40 truncate tabular-nums @max-[60rem]/quota-header:sr-only">
                {label}
              </span>
              <span aria-hidden className="hidden tabular-nums @max-[60rem]/quota-header:inline">
                {summary.total}
              </span>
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
            ) : summary.needsUserCount > 0 ? (
              <span className="text-2xs font-medium tabular-nums text-warning-foreground">
                {t("Subagent summary attention", { count: summary.needsUserCount })}
              </span>
            ) : null}
          </div>
          <div role="list" className="flex max-h-72 flex-col gap-0.5 overflow-y-auto pr-0.5">
            {rows.map((row) => (
              <ThreadSubagentRowItem
                key={row.id}
                parentRef={parentRef}
                row={row}
                compact
                onOpenThread={(targetThreadId) => onOpenThread(targetThreadId)}
                onAfterOpen={() => setOpen(false)}
              />
            ))}
          </div>
        </PopoverPopup>
      </Popover>
    </div>
  );
}
