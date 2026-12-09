import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { SideThreadOpenIntent } from "@t3tools/client-runtime/side-thread";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
  ThreadStructure,
} from "@t3tools/client-runtime/state/shell";
import {
  buildThreadSubagentRows,
  type ThreadSubagentRowModel,
} from "@t3tools/client-runtime/state/thread-subagent-rows";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type {
  EnvironmentId,
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2Run,
  OrchestrationV2Subagent,
  ScopedThreadRef,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import { useGT, useLocale, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, FolderIcon } from "lucide-react";
import { use, useState } from "react";
import { SideThreadsOpenContext, useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import {
  useProjects,
  useThreadRelationshipShells,
  useVisibleThreadShells,
} from "../../state/entities";
import { useEnvironmentProviders, useEnvironments } from "../../state/environments";
import { useLinkedThreadOpener } from "../../state/linkedThreadView";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import type { TurnDiffSummary } from "../../types";
import { cn } from "~/lib/utils";
import { uiText } from "~/i18n";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { DirectionAStatusMark, type DirectionAStatus } from "../shell/DirectionAStatusMark";
import { AgentElapsed } from "./AgentElapsed";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

const compactPath = (path: string) =>
  path.replace(/^(?:\/Users\/|\/home\/|[A-Za-z]:\\Users\\)[^/\\]+(?=[/\\]|$)/, "~");

export function formatDirectionADuration(ms: number | null, locale: string): string | null {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return null;
  const totalSeconds = Math.max(1, Math.round(ms / 1000));
  const uiLocale = locale.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return minutes > 0
      ? uiText("{hours}h {minutes}m", { hours, minutes }, uiLocale)
      : uiText("{hours}h", { hours }, uiLocale);
  }
  if (minutes > 0) {
    return seconds > 0
      ? uiText("{minutes}m {seconds}s", { minutes, seconds }, uiLocale)
      : uiText("{minutes}m", { minutes }, uiLocale);
  }
  return uiText("{seconds}s", { seconds }, uiLocale);
}

function mapSubagentStatus(kind: ThreadSubagentRowModel["statusKind"]): DirectionAStatus {
  switch (kind) {
    case "running":
      return "running";
    case "needs_user":
      return "approval";
    case "failed":
      return "error";
    case "completed":
    case "stopped":
      return "done";
  }
}

export function summarizeTurnDiffStats(turnDiffSummaries: ReadonlyArray<TurnDiffSummary>) {
  const latest = turnDiffSummaries.at(-1);
  if (!latest || latest.files.length === 0) {
    return { files: 0, additions: 0, deletions: 0, latest: null as TurnDiffSummary | null };
  }
  let additions = 0;
  let deletions = 0;
  for (const file of latest.files) {
    additions += file.additions ?? 0;
    deletions += file.deletions ?? 0;
  }
  return { files: latest.files.length, additions, deletions, latest };
}

function SubagentLiveCard({
  parentRef,
  row,
  onOpenThread,
}: {
  readonly parentRef: ScopedThreadRef;
  readonly row: ThreadSubagentRowModel;
  readonly onOpenThread: (
    threadId: ThreadId,
    environmentId?: EnvironmentId,
    intent?: SideThreadOpenIntent,
  ) => void;
}) {
  const gt = useGT();
  const trigger = useSideThreadTrigger();
  const canOpenSideThread = use(SideThreadsOpenContext);
  const remoteOpener = useLinkedThreadOpener(parentRef, row.remoteChild, row.title);

  const open = !canOpenSideThread
    ? null
    : row.childThreadId !== null
      ? (intent: SideThreadOpenIntent) => onOpenThread(row.childThreadId!, undefined, intent)
      : remoteOpener !== null
        ? (intent: SideThreadOpenIntent) => remoteOpener.open(intent)
        : null;
  const panel = row.childThreadId !== null || remoteOpener?.mode === "linked";
  const markStatus = mapSubagentStatus(row.statusKind);

  const inner = (
    <>
      <div className="a-live-card-head">
        <ProviderInstanceIcon
          driverKind={row.driver}
          displayName={row.providerDisplayName}
          accentColor={row.accentColor}
          acpRegistryAgentId={row.acpRegistryAgentId}
          acpRegistryIconUrl={row.providerIconUrl}
          showBadge={row.showInstanceBadge}
          size="compact"
          iconClassName="size-3.5"
        />
        <span className="truncate font-medium text-foreground">{row.providerDisplayName}</span>
        <span className="a-live-card-role">{gt("Subtask")}</span>
      </div>
      <div className="a-live-card-detail">{stardustDisplayText(row.activityText || row.title)}</div>
      <div className="a-live-card-foot">
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <DirectionAStatusMark status={markStatus} />
          <span
            className={cn(
              "truncate",
              row.statusKind === "failed" ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {row.statusLabel}
          </span>
        </span>
        <span className="shrink-0 tabular-nums text-muted-foreground">
          <AgentElapsed agent={row.elapsedAgent} />
        </span>
      </div>
    </>
  );

  if (open !== null) {
    return (
      <button
        type="button"
        className="a-live-card w-full cursor-pointer text-left transition-colors hover:border-ring/60"
        aria-label={gt("Open {title}", { title: row.title })}
        {...trigger(open, { panel })}
      >
        {inner}
      </button>
    );
  }

  return <div className="a-live-card">{inner}</div>;
}

export interface SessionContextInspectorProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly isWorking: boolean;
  readonly hasPendingApproval: boolean;
  readonly pendingApprovalDetail?: string | null | undefined;
  readonly mainProvider: ServerProvider | null;
  readonly mainModelLabel?: string | null | undefined;
  readonly mainActivityText?: string | null | undefined;
  readonly activeTurnStartedAt?: string | null | undefined;
  readonly latestRunElapsedMs?: number | null | undefined;
  readonly subagents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly runs: ReadonlyArray<Pick<OrchestrationV2Run, "id" | "ordinal" | "status" | "startedAt">>;
  readonly turnItems?: ThreadStructure["turnItems"] | undefined;
  readonly pendingBackgroundTasks?: ReadonlyArray<OrchestrationV2PendingBackgroundTask> | undefined;
  readonly runIsLive?: boolean | undefined;
  readonly canOperateThread?: boolean | undefined;
  readonly turnDiffSummaries: ReadonlyArray<TurnDiffSummary>;
  readonly onOpenThread: (
    threadId: ThreadId,
    environmentId?: EnvironmentId,
    intent?: SideThreadOpenIntent,
  ) => void;
  readonly onOpenChanges?: (() => void) | undefined;
}

function useInspectorSubagentRows(props: SessionContextInspectorProps) {
  const resolveMessages = useMessages();
  const parentRef = scopeThreadRef(props.environmentId, props.threadId);
  const envProviders =
    useAtomValue(serverEnvironment.providersValueAtom(props.environmentId)) ??
    EMPTY_SERVER_PROVIDERS;
  const providersByEnvironment = useEnvironmentProviders();
  const serverSettings = useAtomValue(serverEnvironment.settingsValueAtom(props.environmentId));
  const relationshipShells = useThreadRelationshipShells(parentRef);

  const rows = buildThreadSubagentRows({
    threadId: props.threadId,
    subagents: props.subagents,
    runs: props.runs,
    turnItems: props.turnItems,
    childShells: relationshipShells,
    pendingBackgroundTasks: props.pendingBackgroundTasks,
    providers: envProviders,
    providersByEnvironment,
    serverSettings,
    runIsLive: props.runIsLive ?? props.isWorking,
    canOperateThread: props.canOperateThread ?? false,
    canOperateWorkflow: false,
    scope: "inline",
    resolveMessages,
  });

  return { parentRef, rows };
}

function SessionInspectorBody({
  props,
  parentRef,
  rows,
}: {
  readonly props: SessionContextInspectorProps;
  readonly parentRef: ScopedThreadRef;
  readonly rows: ReadonlyArray<ThreadSubagentRowModel>;
}) {
  const gt = useGT();
  const locale = useLocale();
  const diffStats = summarizeTurnDiffStats(props.turnDiffSummaries);
  const runningSubagents = rows.filter(
    (row) => row.statusKind === "running" || row.statusKind === "needs_user",
  );
  const isLive = props.isWorking || props.hasPendingApproval || runningSubagents.length > 0;
  const mainStatus: DirectionAStatus = props.hasPendingApproval
    ? "approval"
    : props.isWorking
      ? "running"
      : "done";
  const mainStatusLabel = props.hasPendingApproval
    ? gt("Waiting for approval")
    : props.isWorking
      ? gt("In progress")
      : gt("Completed");
  const mainDuration = formatDirectionADuration(props.latestRunElapsedMs ?? null, locale);

  return (
    <>
      <section className="a-inspector-sec">
        <div className="a-inspector-label">
          {isLive ? gt("Active in this conversation") : gt("Collaboration & verification")}
        </div>
        <div className="flex flex-col gap-2">
          {props.mainProvider ? (
            <div
              className="a-live-card"
              data-a-live-card="main"
              data-live-active={isLive ? "true" : undefined}
            >
              <div className="a-live-card-head">
                <ProviderInstanceIcon
                  driverKind={props.mainProvider.driver}
                  displayName={props.mainProvider.displayName ?? props.mainProvider.driver}
                  accentColor={props.mainProvider.accentColor}
                  acpRegistryIconUrl={props.mainProvider.iconUrl}
                  showBadge={false}
                  size="compact"
                  iconClassName="size-3.5"
                />
                <span className="truncate font-medium text-foreground">
                  {props.mainProvider.displayName ?? props.mainProvider.driver}
                </span>
                <span className="a-live-card-role">
                  {props.hasPendingApproval
                    ? gt("Waiting for approval")
                    : isLive
                      ? gt("Main session")
                      : gt("Lead")}
                </span>
              </div>
              {props.pendingApprovalDetail || props.mainActivityText || props.mainModelLabel ? (
                <div className="a-live-card-detail">
                  {stardustDisplayText(
                    props.pendingApprovalDetail ||
                      props.mainActivityText ||
                      props.mainModelLabel ||
                      "",
                  )}
                </div>
              ) : null}
              <div className="a-live-card-foot">
                <span className="inline-flex min-w-0 items-center gap-1.5 text-muted-foreground">
                  <DirectionAStatusMark status={mainStatus} />
                  <span className="truncate">{mainStatusLabel}</span>
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {props.isWorking && props.activeTurnStartedAt ? (
                    <AgentElapsed
                      agent={{
                        startedAt: props.activeTurnStartedAt,
                        completedAt: null,
                        status: "running",
                      }}
                    />
                  ) : (
                    (mainDuration ?? "")
                  )}
                </span>
              </div>
            </div>
          ) : null}

          {rows.map((row) => (
            <SubagentLiveCard
              key={row.id}
              parentRef={parentRef}
              row={row}
              onOpenThread={props.onOpenThread}
            />
          ))}
        </div>
      </section>

      {diffStats.files > 0 ? (
        <section className="a-inspector-sec">
          <button
            type="button"
            className="a-changes-trigger"
            onClick={props.onOpenChanges}
            disabled={!props.onOpenChanges}
          >
            <span className="min-w-0 truncate font-medium text-foreground">
              {gt("What changed this turn")}
              {diffStats.files > 0 ? ` · ${gt("{count} files", { count: diffStats.files })}` : ""}
            </span>
            <span className="flex shrink-0 items-center gap-1.5 text-xs tabular-nums">
              {diffStats.additions > 0 ? (
                <span className="text-muted-foreground">+{diffStats.additions}</span>
              ) : null}
              {diffStats.deletions > 0 ? (
                <span className="text-destructive">−{diffStats.deletions}</span>
              ) : null}
              <ChevronRightIcon aria-hidden className="size-3.5 text-muted-foreground" />
            </span>
          </button>
        </section>
      ) : null}
    </>
  );
}

export function SessionContextInspector(props: SessionContextInspectorProps) {
  const gt = useGT();
  const { parentRef, rows } = useInspectorSubagentRows(props);
  return (
    <aside
      className="a-inspector"
      data-a-context-inspector="session"
      aria-label={gt("Session context")}
    >
      <SessionInspectorBody props={props} parentRef={parentRef} rows={rows} />
    </aside>
  );
}

export function NarrowSessionLiveBar(props: SessionContextInspectorProps) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const { parentRef, rows } = useInspectorSubagentRows(props);
  const diffStats = summarizeTurnDiffStats(props.turnDiffSummaries);
  const runningSubagents = rows.filter(
    (row) => row.statusKind === "running" || row.statusKind === "needs_user",
  ).length;
  const shouldShow =
    props.isWorking || props.hasPendingApproval || rows.length > 0 || diffStats.files > 0;
  if (!shouldShow) return null;

  const markStatus: DirectionAStatus = props.hasPendingApproval
    ? "approval"
    : props.isWorking || runningSubagents > 0
      ? "running"
      : "done";

  const summaryParts: string[] = [];
  if (props.hasPendingApproval) {
    summaryParts.push(gt("Waiting for approval"));
  } else if (props.isWorking) {
    summaryParts.push(
      props.mainProvider
        ? `${props.mainProvider.displayName} ${gt("In progress")}`
        : gt("In progress"),
    );
  } else {
    summaryParts.push(gt("Completed"));
  }
  if (runningSubagents > 0) {
    summaryParts.push(gt("{count} subtasks running", { count: runningSubagents }));
  } else if (rows.length > 0) {
    summaryParts.push(gt("{count} subtasks", { count: rows.length }));
  }
  if (diffStats.files > 0) {
    summaryParts.push(gt("{count} files changed", { count: diffStats.files }));
  }

  return (
    <div className="a-narrow-live-wrap" data-a-narrow-live-bar="">
      <button
        type="button"
        className="a-narrow-live-bar"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        <span className="flex min-w-0 items-center gap-2">
          <DirectionAStatusMark status={markStatus} />
          <span className="truncate">{summaryParts.join(" · ")}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
          <span>{expanded ? gt("Hide live status") : gt("Live status")}</span>
          {expanded ? (
            <ChevronDownIcon aria-hidden className="size-3.5" />
          ) : (
            <ChevronRightIcon aria-hidden className="size-3.5" />
          )}
        </span>
      </button>
      {expanded ? (
        <div className="a-narrow-live-drawer">
          <SessionInspectorBody props={props} parentRef={parentRef} rows={rows} />
        </div>
      ) : null}
    </div>
  );
}

export function NewSessionContextInspector({
  activeProject,
  branch,
  machineLabel,
}: {
  readonly activeProject: EnvironmentProject | null;
  readonly branch: string | null;
  readonly machineLabel: string | null;
}) {
  const gt = useGT();
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const { environments } = useEnvironments();
  const openProjectDraft = useNewThreadHandler();

  const scratchRootFor = (environmentId: string) =>
    environments.find((e) => e.environmentId === environmentId)?.serverConfig?.scratchWorkspaceRoot;

  const latestThreadAtByProjectKey = new Map<string, number>();
  for (const thread of threads as ReadonlyArray<EnvironmentThreadShell>) {
    if (thread.deletedAt || thread.archivedAt) continue;
    const key = `${thread.environmentId}:${thread.projectId}`;
    const ts = Date.parse(thread.updatedAt);
    if (Number.isFinite(ts) && ts > (latestThreadAtByProjectKey.get(key) ?? 0)) {
      latestThreadAtByProjectKey.set(key, ts);
    }
  }

  const recentProjects = projects
    .filter((project) => !isScratchProject(project, scratchRootFor(project.environmentId)))
    .toSorted((a, b) => {
      const aTs = latestThreadAtByProjectKey.get(`${a.environmentId}:${a.id}`) ?? 0;
      const bTs = latestThreadAtByProjectKey.get(`${b.environmentId}:${b.id}`) ?? 0;
      return bTs - aTs || a.title.localeCompare(b.title);
    })
    .slice(0, 5);

  return (
    <aside
      className="a-inspector"
      data-a-context-inspector="new-session"
      aria-label={gt("Project context")}
    >
      {activeProject ? (
        <section className="a-inspector-sec">
          <div className="a-inspector-label">{gt("Current project")}</div>
          <div className="a-live-card flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="shrink-0 text-muted-foreground">{gt("Directory")}</span>
              <SharedTooltipTrigger
                label={activeProject.workspaceRoot}
                render={<span className="min-w-0 truncate font-mono text-foreground" />}
              >
                {compactPath(activeProject.workspaceRoot)}
              </SharedTooltipTrigger>
            </div>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="shrink-0 text-muted-foreground">{gt("Branch")}</span>
              <span className="min-w-0 truncate font-mono text-foreground">
                {branch ?? gt("Default")}
              </span>
            </div>
            {machineLabel ? (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="shrink-0 text-muted-foreground">{gt("Computer")}</span>
                <span className="min-w-0 truncate text-foreground">{machineLabel}</span>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {recentProjects.length > 0 ? (
        <section className="a-inspector-sec">
          <div className="a-inspector-label">{gt("Recent projects")}</div>
          <div className="flex flex-col gap-1">
            {recentProjects.map((project) => {
              const selected =
                activeProject?.id === project.id &&
                activeProject?.environmentId === project.environmentId;
              return (
                <button
                  key={`${project.environmentId}:${project.id}`}
                  type="button"
                  aria-current={selected ? "true" : undefined}
                  onClick={() =>
                    void openProjectDraft(scopeProjectRef(project.environmentId, project.id))
                  }
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                    selected
                      ? "bg-accent font-medium text-foreground"
                      : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                  )}
                >
                  <FolderIcon aria-hidden className="size-3.5 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">
                    {stardustDisplayText(project.title)}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}
    </aside>
  );
}
