import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import type {
  EnvironmentId,
  OrchestrationV2Run,
  OrchestrationV2Subagent,
  OrchestrationV2ThreadShell,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { remainingPercent } from "@t3tools/shared/usageLimits";
import { useNavigate } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { useState } from "react";

import { useUiText } from "~/i18n/useUiText";
import { useQuietThreadProjection, useThreadRelationshipShells } from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { ThreadSubagentRowItem } from "./ThreadSubagentsBar";
import { quotaSnapshot } from "./runInspectorModel";
import {
  buildThreadSubagentRows,
  selectEligibleThreadSubagents,
} from "@t3tools/client-runtime/state/thread-subagent-rows";

export function RunQuota({
  limits,
  connected,
  now,
}: {
  limits: ServerProvider["usageLimits"];
  connected: boolean;
  now: number;
}) {
  const uiText = useUiText();
  const quota = quotaSnapshot(limits, connected, now);
  return (
    <div className="space-y-1">
      {quota.stale || quota.windows.length === 0 ? <p>{uiText("Temporarily unreadable")}</p> : null}
      {quota.checkedAt ? (
        <p className="text-muted-foreground">
          {uiText("Last checked")}: {new Date(quota.checkedAt).toLocaleString()}
        </p>
      ) : null}
      {quota.windows.map((window) => (
        <p key={window.id ?? `${window.kind}:${window.label}`}>
          {quota.stale ? `${uiText("Last known")} · ` : ""}
          {window.label ?? window.id}:{" "}
          {uiText("{percent}% remaining", { percent: remainingPercent(window) })}
        </p>
      ))}
    </div>
  );
}

export function SubtaskList({
  tasks,
  environmentId,
  threadId,
  providers,
  runs,
  turnItems,
  childShells,
}: {
  tasks: readonly OrchestrationV2Subagent[];
  environmentId: EnvironmentId;
  threadId?: ThreadId | undefined;
  providers: readonly ServerProvider[];
  runs?:
    | ReadonlyArray<Pick<OrchestrationV2Run, "id" | "ordinal" | "status" | "startedAt">>
    | undefined;
  turnItems?: ThreadStructure["turnItems"] | undefined;
  childShells?: ReadonlyArray<OrchestrationV2ThreadShell> | undefined;
}) {
  const uiText = useUiText();
  const resolveMessages = useMessages();
  const [visible, setVisible] = useState(30);
  const navigate = useNavigate();
  const providersByEnvironment = useEnvironmentProviders();
  const serverSettings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));

  const effectiveThreadId = threadId ?? tasks[0]?.threadId;
  if (tasks.length === 0 || effectiveThreadId === undefined) return null;

  const parentRef = scopeThreadRef(environmentId, effectiveThreadId);
  const rows = buildThreadSubagentRows({
    threadId: effectiveThreadId,
    subagents: tasks,
    runs,
    turnItems,
    childShells,
    providers,
    providersByEnvironment,
    serverSettings,
    scope: "all",
    resolveMessages,
  });

  if (rows.length === 0) return null;

  return (
    <section aria-label={uiText("Subtask")} className="space-y-2 p-2.5 text-xs">
      <div role="list" className="divide-y divide-border/50">
        {rows.slice(0, visible).map((row) => (
          <ThreadSubagentRowItem
            key={row.id}
            parentRef={parentRef}
            row={row}
            compact
            onOpenThread={(targetThreadId, targetEnvId) => {
              void navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams({
                  environmentId: targetEnvId ?? environmentId,
                  threadId: targetThreadId,
                }),
              });
            }}
          />
        ))}
      </div>
      {rows.length > visible ? (
        <Button variant="ghost" size="sm" onClick={() => setVisible(visible + 30)}>
          {uiText("Show more")}
        </Button>
      ) : null}
    </section>
  );
}

export function RunInspector({
  environmentId,
  threadId,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
}) {
  const ref = scopeThreadRef(environmentId, threadId);
  const structure = useQuietThreadProjection(ref)?.projection ?? null;
  const relationshipShells = useThreadRelationshipShells(ref);
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const tasks = structure ? selectEligibleThreadSubagents(structure.subagents, structure.runs) : [];
  return (
    <SubtaskList
      tasks={tasks}
      environmentId={environmentId}
      threadId={threadId}
      providers={providers}
      runs={structure?.runs}
      turnItems={structure?.turnItems}
      childShells={relationshipShells}
    />
  );
}
