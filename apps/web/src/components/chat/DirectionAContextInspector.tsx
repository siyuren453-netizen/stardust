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
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { use, useState, type ReactNode } from "react";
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
import type { TaskProgressSnapshot } from "../../taskProgress";
import type { TurnDiffSummary } from "../../types";
import { uiText } from "~/i18n";
import { platformProfile } from "~/lib/PlatformProfile";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { DirectionAStatusMark, type DirectionAStatus } from "../shell/DirectionAStatusMark";
import { formatShortRepoName } from "../sidebar/SidebarArchivedView";
import { AgentElapsed } from "./AgentElapsed";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

const compactPath = (path: string) =>
  path.replace(/^(?:\/Users\/|\/home\/|[A-Za-z]:\\Users\\)[^/\\]+(?=[/\\]|$)/, "~");

function localOsDisplayName(): string {
  switch (platformProfile.id) {
    case "windows":
      return "Windows";
    case "mac":
      return "macOS";
    case "linux":
      return "Linux";
  }
}

function formatInspectorStepText(text: string): string {
  return stardustDisplayText(text).replace(
    /\s*[\uFF08(]([^\uFF08\uFF09()]{1,16})[\uFF09)]\s*$/,
    " · $1",
  );
}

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

interface DerivedCheckItem {
  readonly id: string;
  readonly label: string;
  readonly passed: boolean;
}

function deriveCompletedCheckItems(
  turnItems: ThreadStructure["turnItems"] | undefined,
  gt: ReturnType<typeof useGT>,
): ReadonlyArray<DerivedCheckItem> {
  if (!turnItems || turnItems.length === 0) return [];
  const seen = new Map<string, DerivedCheckItem>();
  for (const item of turnItems) {
    if (item.type !== "command_execution") continue;
    if (item.status !== "completed" && item.status !== "failed") continue;
    const rawCommand = item.input.trim();
    if (!rawCommand) continue;
    let label: string | null = null;
    if (/\b(?:typecheck|tsc|tsgo)\b/i.test(rawCommand)) {
      label = gt("Type check");
    } else if (/\bcheck:changed\b/i.test(rawCommand)) {
      label = gt("Changed check");
    } else if (/\bi18n:check\b/i.test(rawCommand)) {
      label = gt("Translation check");
    } else if (
      /\b(?:vitest|jest|pytest|cargo test|go test|vp test|npm test|pnpm test)\b/i.test(rawCommand)
    ) {
      label = gt("Tests");
    } else if (/\b(?:lint|oxlint|eslint|oxfmt|knip)\b/i.test(rawCommand)) {
      label = gt("Lint check");
    } else if (/\b(?:build|vite build)\b/i.test(rawCommand)) {
      label = gt("Build verification");
    }
    if (!label) continue;
    const passed =
      item.status === "completed" &&
      item.outputIndicatesFailure !== true &&
      (item.exitCode === undefined || item.exitCode === 0);
    seen.set(label, {
      id: `${label}:${item.id}`,
      label,
      passed,
    });
  }
  return [...seen.values()].slice(0, 4);
}

function SubagentAgentCard({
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
  const isDone = row.statusKind === "completed" || row.statusKind === "stopped";
  const stepText = stardustDisplayText(row.activityText || row.statusLabel);

  const inner = (
    <>
      <div className="a-agent-top">
        <span className="a-agent-who">
          <ProviderInstanceIcon
            driverKind={row.driver}
            displayName={row.providerDisplayName}
            accentColor={row.accentColor}
            acpRegistryAgentId={row.acpRegistryAgentId}
            acpRegistryIconUrl={row.providerIconUrl}
            showBadge={row.showInstanceBadge}
            size="compact"
            iconClassName="size-4"
          />
          <span className="a-agent-name truncate">{stardustDisplayText(row.title)}</span>
        </span>
        <span className="a-agent-time tabular-nums">
          {isDone ? <DirectionAStatusMark status="done" size={12} /> : null}
          <AgentElapsed agent={row.elapsedAgent} />
        </span>
      </div>
      <div className="a-agent-step">
        {!isDone ? <DirectionAStatusMark status={markStatus} size={12} /> : null}
        <span className="truncate font-mono text-xs">{stepText}</span>
      </div>
      <div className="a-agent-foot">
        <span className="truncate">
          {row.providerDisplayName} · {row.statusLabel}
        </span>
      </div>
    </>
  );

  if (open !== null) {
    return (
      <button
        type="button"
        className="a-agent-item"
        aria-label={gt("Open {title}", { title: row.title })}
        {...trigger(open, { panel })}
      >
        {inner}
      </button>
    );
  }

  return <div className="a-agent-item">{inner}</div>;
}

export interface SessionContextInspectorProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly isWorking: boolean;
  readonly hasPendingApproval: boolean;
  readonly pendingApprovalCount?: number | undefined;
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
  readonly taskProgress?: TaskProgressSnapshot | null | undefined;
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
  includeHeader = true,
}: {
  readonly props: SessionContextInspectorProps;
  readonly parentRef: ScopedThreadRef;
  readonly rows: ReadonlyArray<ThreadSubagentRowModel>;
  readonly includeHeader?: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const diffStats = summarizeTurnDiffStats(props.turnDiffSummaries);
  const runningSubagents = rows.filter(
    (row) => row.statusKind === "running" || row.statusKind === "needs_user",
  );
  const isLive = props.isWorking || props.hasPendingApproval || runningSubagents.length > 0;
  const activeAgentCount = (props.isWorking ? 1 : 0) + runningSubagents.length;
  const approvalCount = Math.max(
    1,
    props.pendingApprovalCount ?? (props.hasPendingApproval ? 1 : 0),
  );
  const mainStatus: DirectionAStatus = props.hasPendingApproval
    ? "approval"
    : props.isWorking
      ? "running"
      : "done";
  const mainDuration = formatDirectionADuration(props.latestRunElapsedMs ?? null, locale);
  const mainProviderName = props.mainProvider?.displayName ?? props.mainProvider?.driver ?? "Agent";
  const checkItems =
    !props.isWorking && !props.hasPendingApproval
      ? deriveCompletedCheckItems(props.turnItems, gt)
      : [];

  const mainStepText = props.hasPendingApproval
    ? props.pendingApprovalDetail
      ? gt("Waiting to run · {command}", {
          command: stardustDisplayText(props.pendingApprovalDetail),
        })
      : gt("Waiting for your confirmation")
    : props.mainActivityText
      ? stardustDisplayText(props.mainActivityText)
      : props.isWorking
        ? gt("Working on this step")
        : checkItems.length > 0 && checkItems.every((item) => item.passed)
          ? gt("All checks passed")
          : gt("Turn finished");

  const visibleTaskSteps =
    props.taskProgress && props.taskProgress.steps.length > 0
      ? props.taskProgress.steps.slice(0, 5)
      : [];

  return (
    <>
      {includeHeader ? (
        <div className="a-insp-head">
          {props.hasPendingApproval ? (
            <>
              <span className="a-insp-title">{gt("Waiting for approval")}</span>
              <span className="a-insp-meta tabular-nums">
                {gt("{count} pending confirmation", { count: approvalCount })}
              </span>
            </>
          ) : isLive ? (
            <span className="a-insp-title tabular-nums">
              {gt("{count} in progress", { count: Math.max(1, activeAgentCount) })}
            </span>
          ) : (
            <>
              <span className="a-insp-title">{gt("This turn")}</span>
              {mainDuration ? (
                <span className="a-insp-meta tabular-nums">{mainDuration}</span>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      <div className="a-insp-scroll">
        <div className="a-agent-list" role="list">
          {props.mainProvider ? (
            <div
              className="a-agent-item a-agent-item--active"
              data-a-live-card="main"
              data-live-active={isLive ? "true" : undefined}
              aria-current="true"
            >
              <div className="a-agent-top">
                <span className="a-agent-who">
                  <ProviderInstanceIcon
                    driverKind={props.mainProvider.driver}
                    displayName={mainProviderName}
                    accentColor={props.mainProvider.accentColor}
                    acpRegistryIconUrl={props.mainProvider.iconUrl}
                    showBadge={false}
                    size="compact"
                    iconClassName="size-4"
                  />
                  <span className="a-agent-name truncate">
                    {gt("Main session · {agent}", { agent: mainProviderName })}
                  </span>
                </span>
                <span className="a-agent-time tabular-nums">
                  {mainStatus === "done" ? <DirectionAStatusMark status="done" size={12} /> : null}
                  {props.isWorking && props.activeTurnStartedAt ? (
                    <AgentElapsed
                      agent={{
                        startedAt: props.activeTurnStartedAt,
                        completedAt: null,
                        status: "running",
                      }}
                    />
                  ) : (
                    <span>{mainDuration ?? ""}</span>
                  )}
                </span>
              </div>

              <div className="a-agent-step">
                {mainStatus !== "done" ? (
                  <DirectionAStatusMark status={mainStatus} size={12} />
                ) : null}
                <span className="truncate font-mono text-xs">{mainStepText}</span>
              </div>

              <div className="a-agent-foot tabular-nums">
                <span>
                  {diffStats.files > 0
                    ? gt("Edited {count} files", { count: diffStats.files })
                    : props.mainModelLabel
                      ? props.mainModelLabel
                      : mainStatus === "done"
                        ? gt("No files edited")
                        : gt("Preparing changes")}
                </span>
                {diffStats.files > 0 && (diffStats.additions > 0 || diffStats.deletions > 0) ? (
                  <span className="a-step-diff font-mono">
                    {diffStats.additions > 0 ? <span>+{diffStats.additions}</span> : null}
                    {diffStats.deletions > 0 ? <span>−{diffStats.deletions}</span> : null}
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}

          {rows.map((row) => (
            <SubagentAgentCard
              key={row.id}
              parentRef={parentRef}
              row={row}
              onOpenThread={props.onOpenThread}
            />
          ))}
        </div>

        {visibleTaskSteps.length > 0 ? (
          <div className="a-insp-card" aria-label={gt("Task steps")}>
            <div className="a-insp-card-head">
              <span className="a-changes-title">{gt("Task steps")}</span>
              <span className="a-agent-time tabular-nums">
                {props.taskProgress?.completed ?? 0}/
                {props.taskProgress?.total ?? visibleTaskSteps.length}
              </span>
            </div>
            <div className="a-insp-steps-list">
              {visibleTaskSteps.map((step) => {
                const stepStatus: DirectionAStatus =
                  step.status === "completed"
                    ? "done"
                    : step.status === "running"
                      ? "running"
                      : "idle";
                return (
                  <div
                    key={step.id}
                    className={
                      stepStatus === "running"
                        ? "a-insp-step-row a-insp-step-row--running"
                        : "a-insp-step-row"
                    }
                  >
                    <DirectionAStatusMark status={stepStatus} size={12} />
                    <span className="truncate">{formatInspectorStepText(step.text)}</span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {diffStats.files > 0 ? (
          <button
            type="button"
            className="a-changes-trigger"
            onClick={props.onOpenChanges}
            disabled={!props.onOpenChanges}
            aria-label={gt("What changed this turn")}
          >
            <span className="a-changes-left">
              <span className="a-changes-title">{gt("What changed this turn")}</span>
              <span className="a-changes-sub tabular-nums">
                <span>{gt("{count} files", { count: diffStats.files })}</span>
                <span className="a-diff-counts font-mono">
                  {diffStats.additions > 0 ? (
                    <span className="a-diff-add">+{diffStats.additions}</span>
                  ) : null}
                  {diffStats.deletions > 0 ? (
                    <span className="a-diff-del">−{diffStats.deletions}</span>
                  ) : null}
                </span>
              </span>
            </span>
            <span className="a-changes-more">
              <span>{gt("View details")}</span>
              <ChevronRightIcon aria-hidden className="size-3" />
            </span>
          </button>
        ) : null}

        {checkItems.length > 0 ? (
          <div className="a-insp-summary-box" aria-label={gt("Check results")}>
            {checkItems.map((item) => (
              <div key={item.id} className="a-insp-summary-row">
                <span className="truncate">{item.label}</span>
                <span className="a-agent-time">
                  <DirectionAStatusMark status={item.passed ? "done" : "error"} size={12} />
                  <span>{item.passed ? gt("Passed") : gt("Failed")}</span>
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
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
  const locale = useLocale();
  const [expanded, setExpanded] = useState(false);
  const { parentRef, rows } = useInspectorSubagentRows(props);
  const diffStats = summarizeTurnDiffStats(props.turnDiffSummaries);
  const shouldShow =
    props.isWorking || props.hasPendingApproval || rows.length > 0 || diffStats.files > 0;
  if (!shouldShow) return null;

  const mainProviderName = props.mainProvider?.displayName ?? props.mainProvider?.driver ?? "Agent";
  const mainDuration = formatDirectionADuration(props.latestRunElapsedMs ?? null, locale);
  const liveSubagents = rows.filter(
    (row) => row.statusKind === "running" || row.statusKind === "needs_user",
  );
  const shownSubagents = (liveSubagents.length > 0 ? liveSubagents : rows).slice(0, 2);

  return (
    <div className="a-narrow-live-wrap" data-a-narrow-live-bar="">
      <button
        type="button"
        className="a-narrow-live-bar"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        <span className="a-compact-parallel-left">
          <span className="a-compact-agent">
            {props.mainProvider ? (
              <ProviderInstanceIcon
                driverKind={props.mainProvider.driver}
                displayName={mainProviderName}
                accentColor={props.mainProvider.accentColor}
                acpRegistryIconUrl={props.mainProvider.iconUrl}
                showBadge={false}
                size="compact"
                iconClassName="size-3.5"
              />
            ) : null}
            <span>{gt("Main session")}</span>
          </span>
          <span className="a-compact-meta tabular-nums">
            {props.hasPendingApproval ? (
              <>
                <span>{gt("Waiting to run")}</span>
                {props.activeTurnStartedAt ? (
                  <>
                    {" · "}
                    <AgentElapsed
                      agent={{
                        startedAt: props.activeTurnStartedAt,
                        completedAt: null,
                        status: "running",
                      }}
                    />
                  </>
                ) : mainDuration ? (
                  ` · ${mainDuration}`
                ) : null}
              </>
            ) : props.isWorking ? (
              props.activeTurnStartedAt ? (
                <AgentElapsed
                  agent={{
                    startedAt: props.activeTurnStartedAt,
                    completedAt: null,
                    status: "running",
                  }}
                />
              ) : (
                gt("In progress")
              )
            ) : (
              (mainDuration ?? gt("Completed"))
            )}
          </span>

          {shownSubagents.map((row) => (
            <span key={row.id} className="a-compact-sub-item">
              <span aria-hidden="true" className="a-compact-sep">
                |
              </span>
              <span className="a-compact-agent min-w-0">
                <ProviderInstanceIcon
                  driverKind={row.driver}
                  displayName={row.providerDisplayName}
                  accentColor={row.accentColor}
                  acpRegistryAgentId={row.acpRegistryAgentId}
                  acpRegistryIconUrl={row.providerIconUrl}
                  showBadge={false}
                  size="compact"
                  iconClassName="size-3.5"
                />
                <span className="truncate">{stardustDisplayText(row.title)}</span>
              </span>
              <span className="a-compact-meta tabular-nums">
                <AgentElapsed agent={row.elapsedAgent} />
              </span>
            </span>
          ))}

          {shownSubagents.length === 0 &&
          !props.isWorking &&
          !props.hasPendingApproval &&
          diffStats.files > 0 ? (
            <span className="a-compact-sub-item">
              <span aria-hidden="true" className="a-compact-sep">
                |
              </span>
              <span className="a-compact-meta tabular-nums">
                {gt("Edited {count} files", { count: diffStats.files })}
              </span>
            </span>
          ) : null}
        </span>

        <span className="a-compact-parallel-right">
          <span>{expanded ? gt("Collapse") : gt("Expand")}</span>
          {expanded ? (
            <ChevronDownIcon aria-hidden="true" className="size-3" />
          ) : (
            <ChevronRightIcon aria-hidden="true" className="size-3" />
          )}
        </span>
      </button>
      {expanded ? (
        <div className="a-narrow-live-drawer">
          <SessionInspectorBody
            props={props}
            parentRef={parentRef}
            rows={rows}
            includeHeader={false}
          />
        </div>
      ) : null}
    </div>
  );
}

export interface DeduplicatedRecentProject {
  readonly key: string;
  readonly project: EnvironmentProject;
  readonly shortName: string;
  readonly latestUpdatedAt: number;
  readonly runningCount: number;
  readonly approvalCount: number;
}

export function buildDeduplicatedRecentProjects(
  projects: ReadonlyArray<EnvironmentProject>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  scratchRootFor: (environmentId: string) => string | undefined,
  activeProject: EnvironmentProject | null,
): ReadonlyArray<DeduplicatedRecentProject> {
  const statsByProjectId = new Map<
    string,
    { latestUpdatedAt: number; runningCount: number; approvalCount: number }
  >();
  for (const thread of threads) {
    if (thread.deletedAt || thread.archivedAt) continue;
    const key = `${thread.environmentId}:${thread.projectId}`;
    const current = statsByProjectId.get(key) ?? {
      latestUpdatedAt: 0,
      runningCount: 0,
      approvalCount: 0,
    };
    const ts = Date.parse(thread.updatedAt);
    if (Number.isFinite(ts) && ts > current.latestUpdatedAt) {
      current.latestUpdatedAt = ts;
    }
    if (thread.hasPendingApprovals || thread.hasPendingUserInput) {
      current.approvalCount += 1;
    } else if (thread.runtime?.status === "running" || thread.latestRun?.status === "running") {
      current.runningCount += 1;
    }
    statsByProjectId.set(key, current);
  }

  const deduped = new Map<string, DeduplicatedRecentProject>();
  for (const project of projects) {
    if (isScratchProject(project, scratchRootFor(project.environmentId))) continue;
    const shortName = stardustDisplayText(
      formatShortRepoName(project.title, project.workspaceRoot),
    );
    const normalizedRoot = project.workspaceRoot
      .replace(/\\/g, "/")
      .replace(/\/+$/, "")
      .toLowerCase();
    // Deduplicate identical repos or identically named workspaces across environments.
    const dedupKey = `${shortName.toLowerCase()}::${normalizedRoot.split("/").at(-1) ?? ""}`;
    const stats = statsByProjectId.get(`${project.environmentId}:${project.id}`) ?? {
      latestUpdatedAt: 0,
      runningCount: 0,
      approvalCount: 0,
    };
    const isActive =
      activeProject?.id === project.id && activeProject?.environmentId === project.environmentId;
    const existing = deduped.get(dedupKey);
    if (!existing) {
      deduped.set(dedupKey, {
        key: dedupKey,
        project,
        shortName,
        latestUpdatedAt: stats.latestUpdatedAt,
        runningCount: stats.runningCount,
        approvalCount: stats.approvalCount,
      });
    } else {
      const preferNew = isActive || stats.latestUpdatedAt > existing.latestUpdatedAt;
      deduped.set(dedupKey, {
        key: dedupKey,
        project: preferNew ? project : existing.project,
        shortName: preferNew ? shortName : existing.shortName,
        latestUpdatedAt: Math.max(existing.latestUpdatedAt, stats.latestUpdatedAt),
        runningCount: existing.runningCount + stats.runningCount,
        approvalCount: existing.approvalCount + stats.approvalCount,
      });
    }
  }

  return [...deduped.values()].toSorted(
    (a, b) => b.latestUpdatedAt - a.latestUpdatedAt || a.shortName.localeCompare(b.shortName),
  );
}

export function NewSessionContextInspector({
  activeProject,
  branch,
  machineLabel,
  isLocalMachine = true,
  environmentControl,
}: {
  readonly activeProject: EnvironmentProject | null;
  readonly branch: string | null;
  readonly machineLabel: string | null;
  readonly isLocalMachine?: boolean;
  readonly environmentControl?: ReactNode;
}) {
  const gt = useGT();
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const { environments } = useEnvironments();
  const openProjectDraft = useNewThreadHandler();
  const resolvedMachineLabel = isLocalMachine
    ? gt("Local {os}", { os: localOsDisplayName() })
    : (machineLabel ?? gt("Local {os}", { os: localOsDisplayName() }));

  const scratchRootFor = (environmentId: string) =>
    environments.find((e) => e.environmentId === environmentId)?.serverConfig?.scratchWorkspaceRoot;

  const recentProjects = buildDeduplicatedRecentProjects(
    projects,
    threads,
    scratchRootFor,
    activeProject,
  ).slice(0, 6);

  const activeShortName = activeProject
    ? formatShortRepoName(activeProject.title, activeProject.workspaceRoot)
    : null;

  return (
    <aside
      className="a-inspector"
      data-a-context-inspector="new-session"
      aria-label={gt("Project context")}
    >
      <div className="a-insp-head">
        <span className="a-insp-title truncate">
          {activeShortName
            ? gt("Current project · {name}", { name: activeShortName })
            : gt("Current project")}
        </span>
      </div>

      <div className="a-insp-scroll">
        {activeProject ? (
          <div className="a-proj-kv">
            <div className="a-proj-kv-row">
              <span className="a-proj-k">{gt("Directory")}</span>
              <SharedTooltipTrigger
                label={activeProject.workspaceRoot}
                render={<span className="a-proj-v truncate font-mono" />}
              >
                {compactPath(activeProject.workspaceRoot)}
              </SharedTooltipTrigger>
            </div>
            <div className="a-proj-kv-row">
              <span className="a-proj-k">{gt("Branch")}</span>
              <span className="a-proj-v truncate font-mono">{branch ?? gt("Default")}</span>
            </div>
            <div className="a-proj-kv-row">
              <span className="a-proj-k">{gt("Computer")}</span>
              {environmentControl ? (
                <div className="min-w-0 truncate">{environmentControl}</div>
              ) : (
                <span className="a-proj-v truncate">{resolvedMachineLabel}</span>
              )}
            </div>
          </div>
        ) : null}

        {recentProjects.length > 0 ? (
          <div>
            <div className="a-insp-sec-label">
              <span>{gt("Recent projects")}</span>
              <span className="tabular-nums">{recentProjects.length}</span>
            </div>
            <div className="a-insp-task-list">
              {recentProjects.map((entry) => {
                const selected =
                  activeProject?.id === entry.project.id &&
                  activeProject?.environmentId === entry.project.environmentId;
                const statusParts: string[] = [];
                if (entry.runningCount > 0) {
                  statusParts.push(gt("{count} in progress", { count: entry.runningCount }));
                }
                if (entry.approvalCount > 0) {
                  statusParts.push(gt("{count} pending", { count: entry.approvalCount }));
                }
                const statusSummary = statusParts.length > 0 ? statusParts.join(" · ") : gt("Idle");
                return (
                  <button
                    key={entry.key}
                    type="button"
                    aria-current={selected ? "true" : undefined}
                    onClick={() =>
                      void openProjectDraft(
                        scopeProjectRef(entry.project.environmentId, entry.project.id),
                      )
                    }
                    className="a-insp-task-row"
                    data-active={selected ? "true" : undefined}
                  >
                    <div className="a-insp-task-top">
                      <span className="a-insp-task-who truncate">{entry.shortName}</span>
                      <span className="a-agent-time tabular-nums">{statusSummary}</span>
                    </div>
                    <div className="a-insp-task-meta">
                      <span className="truncate font-mono">
                        {compactPath(entry.project.workspaceRoot)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
    </aside>
  );
}
