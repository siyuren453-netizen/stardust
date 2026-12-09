import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  canResumeThread,
  deriveResumableRunId,
  deriveThreadStructureRuntime,
} from "@t3tools/client-runtime/state/thread-execution";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ProviderApprovalDecision,
  type ScheduledTask,
} from "@t3tools/contracts";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useGT, useLocale, useMessages } from "gt-react";
import { ChevronRightIcon, ClockIcon } from "lucide-react";
import { use, useState } from "react";

import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { useScheduledTaskSummary } from "../components/settings/ScheduledTasksSettings";
import { scheduleLabel } from "../components/settings/scheduledTasksSettings.logic";
import { DirectionAStatusMark } from "../components/shell/DirectionAStatusMark";
import { SidebarInset } from "../components/ui/sidebar";
import { useNowMinute } from "../hooks/useNowMinute";
import { useClientSettings } from "../hooks/useSettings";
import { displayThreadTitle } from "../i18n";
import { useUiText } from "../i18n/useUiText";
import { newMessageId } from "../lib/utils";
import { derivePendingApprovals } from "../session-logic";
import { useProjects, useThreadProjection } from "../state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "../state/environments";
import { useEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { buildThreadRouteParams } from "../threadRoutes";
import {
  buildWebFailureRetryTurnInput,
  findWebRetrySourceUserMessage,
} from "./FailureDiagnosticCard";
import type { PanoramicProviderDisplay } from "./PanoramicFlowCanvas";
import { DirectionAOverviewBoard } from "./DirectionAOverviewBoard";
import {
  formatLocalizedDuration,
  formatLocalizedFutureTime,
  formatLocalizedRelativeTime,
  inferDirectionADriverKind,
  shortProviderDisplayName,
  shortRepoName,
} from "./directionAFormat";
import { buildOverviewTaskGroups } from "./overviewTaskList.logic";
import { useMultiHostEnvironments } from "./multiHostEnvironments";

function OverviewApprovalCard({
  thread,
  projectName,
  hostLabel,
  provider,
  isError,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly projectName: string;
  readonly hostLabel: string;
  readonly provider: PanoramicProviderDisplay;
  readonly isError: boolean;
}) {
  const gt = useGT();
  const text = useUiText();
  const navigate = useNavigate();
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const projection = useThreadProjection(keepAliveHidden ? null : ref)?.projection;
  const approval =
    !isError && projection && thread.hasPendingApprovals
      ? derivePendingApprovals(derivePendingThreadRequests(projection).approvals)[0]
      : undefined;
  const canOperate = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval);
  const start = useAtomCommand(threadEnvironment.startTurn);
  const [busy, setBusy] = useState(false);

  const openThread = () =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(ref),
    });

  const handleDecision = async (decision: ProviderApprovalDecision) => {
    if (!approval || !canOperate || busy || approval.responseCapability !== "live") return;
    setBusy(true);
    await respond({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, requestId: approval.requestId, decision },
    });
    setBusy(false);
  };

  const handleRetry = async () => {
    if (!projection || !canOperate || busy) return;
    setBusy(true);
    const runtime = deriveThreadStructureRuntime(projection);
    const resumableRunId = deriveResumableRunId(projection, runtime);
    const held = projection.runs.some((run) => run.status === "queued" && run.queueHeld === true);
    const messages = projection.turnItems.flatMap((item) =>
      item.type === "user_message" ? [{ ...item, role: "user" as const }] : [],
    );
    await start({
      environmentId: thread.environmentId,
      input: buildWebFailureRetryTurnInput({
        threadId: thread.id,
        messageId: newMessageId(),
        modelSelection: thread.modelSelection,
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
        resumableRunId,
        canResume: canResumeThread(projection, resumableRunId, held),
        sourceUserMessage: findWebRetrySourceUserMessage(messages, projection.runs),
        fallbackText: text("Retry the previous step."),
      }),
    });
    setBusy(false);
  };

  const agentShort = shortProviderDisplayName(provider.driverKind, provider.displayName);
  const commandText = isError
    ? (thread.runtime?.lastError ?? gt("The last step stopped with an error."))
    : (approval?.detail ?? approval?.reason ?? null);
  const subText = isError
    ? gt("Check details or retry this step")
    : approval?.reason && approval.reason !== commandText
      ? approval.reason
      : gt("Needs your approval before running");
  const canRespondLive = Boolean(approval && canOperate && approval.responseCapability === "live");
  const hasSessionOption =
    approval?.options?.some((opt) => opt.decision === "acceptForSession") ?? true;

  return (
    <article className="a-approve-box">
      <div>
        <div className="a-approve-meta">
          <ProviderInstanceIcon
            driverKind={provider.driverKind}
            displayName={provider.displayName}
            accentColor={provider.accentColor}
            acpRegistryAgentId={provider.acpRegistryAgentId}
            acpRegistryIconUrl={provider.acpRegistryIconUrl}
            showBadge={false}
            iconClassName="size-3.5"
            className="size-3.5 shrink-0"
          />
          <span className="truncate">
            {[projectName, hostLabel, agentShort].filter(Boolean).join(" · ")}
          </span>
        </div>
        <button
          type="button"
          className="a-approve-title block max-w-full cursor-pointer truncate border-0 bg-transparent p-0 text-left hover:underline"
          onClick={openThread}
        >
          {displayThreadTitle(thread.title)}
        </button>
      </div>

      <div className="a-approve-cmd-row">
        <div className="a-cmd-pill">
          {commandText ? (
            <code className="a-cmd-code max-w-full truncate">{commandText}</code>
          ) : null}
          <span className="a-cmd-note truncate">{subText}</span>
        </div>
        <div className="a-approve-actions">
          {isError ? (
            <>
              <button type="button" className="a-btn-secondary" onClick={openThread}>
                {text("View logs")}
              </button>
              <button
                type="button"
                className="a-btn-primary"
                disabled={!projection || !canOperate || busy}
                onClick={() => void handleRetry()}
              >
                {text("Retry task")}
              </button>
            </>
          ) : approval ? (
            <>
              <button
                type="button"
                className="a-btn-danger-soft"
                disabled={!canRespondLive || busy}
                onClick={() => void handleDecision("decline")}
              >
                {gt("Decline")}
              </button>
              {hasSessionOption ? (
                <button
                  type="button"
                  className="a-btn-secondary"
                  disabled={!canRespondLive || busy}
                  onClick={() => void handleDecision("acceptForSession")}
                >
                  {gt("Allow for this session")}
                </button>
              ) : null}
              <button
                type="button"
                className="a-btn-primary"
                disabled={!canRespondLive || busy}
                onClick={() => void handleDecision("accept")}
              >
                {gt("Run once")}
              </button>
            </>
          ) : (
            <button type="button" className="a-btn-primary" onClick={openThread}>
              {gt("Open session")}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

function OverviewUpcomingSection({
  connectedEnvironmentIds,
  projectNames,
  hostLabelByEnv,
  nowMs,
}: {
  readonly connectedEnvironmentIds: ReadonlyArray<EnvironmentId>;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly hostLabelByEnv: ReadonlyMap<string, string>;
  readonly nowMs: number;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const navigate = useNavigate();
  const settings = useClientSettings();
  const allScheduled = useScheduledTaskSummary(connectedEnvironmentIds);

  const upcoming: Array<{
    readonly environmentId: EnvironmentId;
    readonly task: ScheduledTask;
  }> = allScheduled
    .filter(({ task }) => task.enabled)
    .toSorted((a, b) => (a.task.nextRunAt ?? "9999").localeCompare(b.task.nextRunAt ?? "9999"))
    .slice(0, 4);

  return (
    <section className="a-sec" aria-label={gt("Up next")}>
      <div className="a-sec-head">
        <span className="a-sec-label a-tnum">
          <ClockIcon aria-hidden="true" className="size-3.5" />
          <span>
            {gt("Up next")} · {upcoming.length}
          </span>
        </span>
        <Link
          to="/schedule"
          className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap text-xs text-(--a-t3) no-underline hover:text-(--a-t1)"
        >
          <span>{gt("All schedules")}</span>
          <ChevronRightIcon aria-hidden="true" className="size-3" />
        </Link>
      </div>

      {upcoming.length === 0 ? (
        <div className="a-approve-empty">
          <span className="text-(--a-t3)">{gt("No upcoming scheduled tasks")}</span>
        </div>
      ) : (
        <div className="a-upcoming-list">
          {upcoming.map(({ environmentId, task }) => {
            const pKey = JSON.stringify([environmentId, task.projectId]);
            const rawProj = projectNames.get(pKey);
            const scopeName = rawProj ? shortRepoName(rawProj) : gt("Assistant");
            const hostName = hostLabelByEnv.get(environmentId) ?? gt("Local");
            const cadence = scheduleLabel(
              task.schedule,
              settings.timestampFormat,
              undefined,
              task.nextRunAt,
              messages,
              locale,
            );
            const driverKind = inferDirectionADriverKind(
              `${task.modelSelection.instanceId} ${task.modelSelection.model}`,
            );
            const providerName = shortProviderDisplayName(driverKind);
            return (
              <button
                key={`${environmentId}:${task.id}`}
                type="button"
                className="a-upcoming-card"
                onClick={() =>
                  void navigate({
                    to: "/schedule",
                    search: { environmentId, taskId: task.id },
                  })
                }
              >
                <span className="a-upcoming-left">
                  <ProviderInstanceIcon
                    driverKind={driverKind}
                    displayName={providerName}
                    showBadge={false}
                    iconClassName="size-3.5"
                    className="size-3.5 shrink-0"
                  />
                  <span className="a-upcoming-text">
                    <span className="a-upcoming-title truncate">{task.title}</span>
                    <span className="a-upcoming-sub truncate">
                      {scopeName} · {cadence} · {hostName}
                    </span>
                  </span>
                </span>
                <span className="a-upcoming-time a-tnum">
                  {task.nextRunAt
                    ? formatLocalizedFutureTime(task.nextRunAt, nowMs, gt)
                    : gt("Enabled")}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function OverviewTaskList({
  threads,
  providerFor,
}: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly providerFor: (thread: EnvironmentThreadShell) => PanoramicProviderDisplay;
  readonly online: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const locationView = useLocation({
    select: (location) =>
      (location.search as { view?: string } | undefined)?.view === "board" ? "board" : "list",
  });
  const [localView, setLocalView] = useState<"list" | "board" | null>(null);
  const [showAllDone, setShowAllDone] = useState(false);
  const nowMs = Date.parse(useNowMinute());
  const projects = useProjects();
  const connectedEnvIds = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  const { labelById } = useMultiHostEnvironments();

  const activeView = localView ?? locationView;

  const projectNames = new Map(
    projects.map((project) => [JSON.stringify([project.environmentId, project.id]), project.title]),
  );
  const hostLabelByEnv = new Map<string, string>();
  for (const env of environments) {
    const label = labelById.get(env.environmentId) ?? env.label;
    hostLabelByEnv.set(
      env.environmentId,
      env.entry.target._tag === "PrimaryConnectionTarget" ? gt("Local") : label,
    );
  }

  const groups = buildOverviewTaskGroups(threads);
  const projectNameFor = (thread: EnvironmentThreadShell) => {
    const raw = projectNames.get(JSON.stringify([thread.environmentId, thread.projectId]));
    return raw ? shortRepoName(raw) : gt("Workspace");
  };
  const hostNameFor = (thread: EnvironmentThreadShell) =>
    hostLabelByEnv.get(thread.environmentId) ?? gt("Local");

  // Index child threads per parent for running rows
  const activeChildrenByParent = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of threads) {
    const parentId = thread.lineage?.parentThreadId;
    if (thread.archivedAt !== null || !parentId) continue;
    const key = `${thread.environmentId}:${parentId}`;
    const list = activeChildrenByParent.get(key) ?? [];
    list.push(thread);
    activeChildrenByParent.set(key, list);
  }

  // Filter out child threads from top-level running list so they nest cleanly under parent
  const topRunning = groups.running.filter(({ thread }) => !thread.lineage?.parentThreadId);
  const attentionItems = [
    ...groups.needs_you.map((row) => ({ ...row, isError: false })),
    ...groups.error.map((row) => ({ ...row, isError: true })),
  ];
  const runningCount = topRunning.length;
  const attentionCount = attentionItems.length;

  const pageTitle =
    runningCount > 0 && attentionCount > 0
      ? gt("{running} running, {attention} waiting for you", {
          running: runningCount,
          attention: attentionCount,
        })
      : runningCount > 0
        ? gt("{running} running", { running: runningCount })
        : attentionCount > 0
          ? gt("{attention} waiting for you", { attention: attentionCount })
          : gt("All clear");

  const doneVisible = showAllDone ? groups.done : groups.done.slice(0, 6);

  const switchView = (next: "list" | "board") => {
    setLocalView(next);
    void navigate({
      to: "/overview",
      search: next === "board" ? { view: "board" } : {},
      replace: true,
    });
  };

  const openThread = (thread: EnvironmentThreadShell) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });

  return (
    <SidebarInset>
      <div className="a-page-shell">
        <div className="a-page-scroll">
          <div className="a-page-inner">
            <header className="a-page-head">
              <div className="a-page-head-left">
                <h1 className="a-page-title">{pageTitle}</h1>
              </div>

              <div className="a-page-actions">
                <div className="a-seg" role="group" aria-label={gt("Switch overview layout")}>
                  <button
                    type="button"
                    className="a-seg-btn"
                    aria-pressed={activeView === "list"}
                    onClick={() => switchView("list")}
                  >
                    {gt("List")}
                  </button>
                  <button
                    type="button"
                    className="a-seg-btn"
                    aria-pressed={activeView === "board"}
                    onClick={() => switchView("board")}
                  >
                    {gt("Board")}
                  </button>
                </div>
              </div>
            </header>

            {activeView === "board" ? (
              <DirectionAOverviewBoard
                threads={threads}
                projectNames={projectNames}
                hostLabelByEnv={hostLabelByEnv}
                providerFor={providerFor}
                nowMs={nowMs}
              />
            ) : (
              <div className="a-ov-cols">
                <div className="a-ov-col">
                  <section className="a-sec" aria-label={gt("Needs your attention")}>
                    <div className="a-sec-head">
                      <span className="a-sec-label a-tnum">
                        <DirectionAStatusMark status="approval" size={13} />
                        <span>
                          {gt("Needs your attention")} · {attentionCount}
                        </span>
                      </span>
                    </div>

                    {attentionItems.length === 0 ? (
                      <div className="a-approve-empty">
                        <span className="inline-flex items-center gap-2">
                          <DirectionAStatusMark status="done" size={14} />
                          <span>{gt("Nothing waiting for your approval right now")}</span>
                        </span>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2.5">
                        {attentionItems.map(({ thread, isError }) => (
                          <OverviewApprovalCard
                            key={scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}
                            thread={thread}
                            projectName={projectNameFor(thread)}
                            hostLabel={hostNameFor(thread)}
                            provider={providerFor(thread)}
                            isError={isError}
                          />
                        ))}
                      </div>
                    )}
                  </section>

                  <section className="a-sec" aria-label={gt("In progress")}>
                    <div className="a-sec-head">
                      <span className="a-sec-label a-tnum">
                        <DirectionAStatusMark status="running" size={13} />
                        <span>
                          {gt("In progress")} · {runningCount}
                        </span>
                      </span>
                    </div>

                    {topRunning.length === 0 ? (
                      <div className="a-approve-empty">
                        <span className="text-(--a-t3)">{gt("No active sessions right now")}</span>
                      </div>
                    ) : (
                      <div className="a-run-list">
                        {topRunning.map(({ thread }) => {
                          const provider = providerFor(thread);
                          const startedIso = thread.latestRun?.startedAt ?? thread.updatedAt;
                          const elapsedSec = Math.max(
                            0,
                            Math.floor((nowMs - Date.parse(startedIso)) / 1000),
                          );
                          const children =
                            activeChildrenByParent.get(`${thread.environmentId}:${thread.id}`) ??
                            [];
                          return (
                            <article
                              key={scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}
                              className="a-run-item"
                            >
                              <button
                                type="button"
                                className="a-run-main-btn"
                                onClick={() => openThread(thread)}
                              >
                                <span className="a-run-left">
                                  <span className="a-run-title">
                                    <span className="a-agent-col">
                                      <ProviderInstanceIcon
                                        driverKind={provider.driverKind}
                                        displayName={provider.displayName}
                                        accentColor={provider.accentColor}
                                        acpRegistryAgentId={provider.acpRegistryAgentId}
                                        acpRegistryIconUrl={provider.acpRegistryIconUrl}
                                        showBadge={false}
                                        iconClassName="size-4"
                                        className="size-4 shrink-0"
                                      />
                                    </span>
                                    <span className="truncate">
                                      {displayThreadTitle(thread.title)}
                                    </span>
                                  </span>
                                  <span className="a-run-sub truncate">
                                    {projectNameFor(thread)} · {hostNameFor(thread)} ·{" "}
                                    {shortProviderDisplayName(
                                      provider.driverKind,
                                      provider.displayName,
                                    )}
                                  </span>
                                </span>
                                <span className="a-run-right a-tnum">
                                  <span>
                                    {Number.isFinite(elapsedSec)
                                      ? formatLocalizedDuration(elapsedSec, gt)
                                      : gt("Running")}
                                  </span>
                                  <ChevronRightIcon aria-hidden="true" className="size-3.5" />
                                </span>
                              </button>

                              {children.slice(0, 2).map((child) => {
                                const childProvider = providerFor(child);
                                const childStart = child.latestRun?.startedAt ?? child.updatedAt;
                                const childElapsed = Math.max(
                                  0,
                                  Math.floor((nowMs - Date.parse(childStart)) / 1000),
                                );
                                return (
                                  <button
                                    key={scopedThreadKey(
                                      scopeThreadRef(child.environmentId, child.id),
                                    )}
                                    type="button"
                                    className="a-run-subtask"
                                    onClick={() => openThread(child)}
                                  >
                                    <span className="a-run-subtask-left">
                                      <span className="text-(--a-t3)" aria-hidden="true">
                                        ↳
                                      </span>
                                      <ProviderInstanceIcon
                                        driverKind={childProvider.driverKind}
                                        displayName={childProvider.displayName}
                                        accentColor={childProvider.accentColor}
                                        acpRegistryAgentId={childProvider.acpRegistryAgentId}
                                        acpRegistryIconUrl={childProvider.acpRegistryIconUrl}
                                        showBadge={false}
                                        iconClassName="size-3.5"
                                        className="size-3.5 shrink-0"
                                      />
                                      <span className="truncate">
                                        {displayThreadTitle(child.title)}
                                      </span>
                                    </span>
                                    <span className="a-run-right a-tnum">
                                      <span>
                                        {Number.isFinite(childElapsed)
                                          ? formatLocalizedDuration(childElapsed, gt)
                                          : ""}
                                      </span>
                                      <ChevronRightIcon aria-hidden="true" className="size-3" />
                                    </span>
                                  </button>
                                );
                              })}
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </div>

                <div className="a-ov-col">
                  <section className="a-sec" aria-label={gt("Recently completed")}>
                    <div className="a-sec-head">
                      <span className="a-sec-label a-tnum">
                        <DirectionAStatusMark status="done" size={13} />
                        <span>
                          {gt("Recently completed")} · {groups.done.length}
                        </span>
                      </span>
                    </div>

                    {doneVisible.length === 0 ? (
                      <div className="a-approve-empty">
                        <span className="text-(--a-t3)">{gt("No completed sessions yet")}</span>
                      </div>
                    ) : (
                      <div className="a-done-list">
                        {doneVisible.map(({ thread }) => {
                          const provider = providerFor(thread);
                          return (
                            <button
                              key={scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}
                              type="button"
                              className="a-done-row"
                              onClick={() => openThread(thread)}
                            >
                              <span className="a-done-left">
                                <span className="a-done-title-row">
                                  <span className="a-agent-col">
                                    <ProviderInstanceIcon
                                      driverKind={provider.driverKind}
                                      displayName={provider.displayName}
                                      accentColor={provider.accentColor}
                                      acpRegistryAgentId={provider.acpRegistryAgentId}
                                      acpRegistryIconUrl={provider.acpRegistryIconUrl}
                                      showBadge={false}
                                      iconClassName="size-3.5"
                                      className="size-3.5 shrink-0"
                                    />
                                  </span>
                                  <span className="a-done-title truncate">
                                    {displayThreadTitle(thread.title)}
                                  </span>
                                </span>
                                <span className="a-done-desc truncate">
                                  {projectNameFor(thread)} · {hostNameFor(thread)} ·{" "}
                                  {shortProviderDisplayName(
                                    provider.driverKind,
                                    provider.displayName,
                                  )}
                                </span>
                              </span>
                              <span className="a-done-right a-tnum">
                                {formatLocalizedRelativeTime(
                                  thread.latestRun?.completedAt ?? thread.updatedAt,
                                  nowMs,
                                  gt,
                                )}
                              </span>
                            </button>
                          );
                        })}
                        {!showAllDone && groups.done.length > doneVisible.length ? (
                          <button
                            type="button"
                            className="a-done-row justify-center text-xs text-(--a-t3)"
                            onClick={() => setShowAllDone(true)}
                          >
                            {gt("Show {count} more", {
                              count: groups.done.length - doneVisible.length,
                            })}
                          </button>
                        ) : null}
                      </div>
                    )}
                  </section>

                  <OverviewUpcomingSection
                    connectedEnvironmentIds={connectedEnvIds}
                    projectNames={projectNames}
                    hostLabelByEnv={hostLabelByEnv}
                    nowMs={nowMs}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
