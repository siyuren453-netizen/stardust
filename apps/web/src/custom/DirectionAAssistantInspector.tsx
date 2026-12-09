import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { Link, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ChevronRightIcon } from "lucide-react";

import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { DirectionAStatusMark } from "../components/shell/DirectionAStatusMark";
import { useDirectionAContextInspectorOpen } from "../components/shell/directionAContextInspectorState";
import { useNowMinute } from "../hooks/useNowMinute";
import { displayThreadTitle } from "../i18n";
import { useProjects } from "../state/entities";
import { buildThreadRouteParams } from "../threadRoutes";
import {
  formatLocalizedDuration,
  formatLocalizedRelativeTime,
  inferDirectionADriverKind,
  shortProviderDisplayName,
  shortRepoName,
} from "./directionAFormat";
import { classifyPanoramicThreadStatus } from "./panoramicDashboard.logic";

interface DelegatedTaskEntry {
  readonly thread: EnvironmentThreadShell;
  readonly assistant: EnvironmentThreadShell;
}

export function DirectionAAssistantInspector({
  selectedAssistant,
  delegatedTasks,
}: {
  readonly selectedAssistant: EnvironmentThreadShell | undefined;
  readonly delegatedTasks: ReadonlyArray<DelegatedTaskEntry>;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const inspectorOpen = useDirectionAContextInspectorOpen();
  const nowMs = Date.parse(useNowMinute());
  const projects = useProjects();

  if (!inspectorOpen || !selectedAssistant) return null;

  const projectNames = new Map(
    projects.map((p) => [JSON.stringify([p.environmentId, p.id]), shortRepoName(p.title)]),
  );

  const isButler = selectedAssistant.assistantProfile?.kind === "butler";
  const relevantTasks = isButler
    ? delegatedTasks
    : delegatedTasks.filter(({ assistant }) => assistant.id === selectedAssistant.id);

  const approvalTasks: DelegatedTaskEntry[] = [];
  const runningTasks: DelegatedTaskEntry[] = [];
  const recentDoneTasks: DelegatedTaskEntry[] = [];

  for (const entry of relevantTasks) {
    const col = classifyPanoramicThreadStatus(entry.thread)?.column;
    if (col === "needs_you" || col === "error") {
      approvalTasks.push(entry);
    } else if (col === "running") {
      runningTasks.push(entry);
    } else if (col === "done") {
      recentDoneTasks.push(entry);
    }
  }

  const activeCount = approvalTasks.length + runningTasks.length;
  const openThread = (thread: EnvironmentThreadShell) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });

  const renderTaskCard = (entry: DelegatedTaskEntry, kind: "approval" | "running" | "done") => {
    const { thread } = entry;
    const pName =
      projectNames.get(JSON.stringify([thread.environmentId, thread.projectId])) || gt("Workspace");
    const driverKind = inferDirectionADriverKind(
      thread.runtime?.providerInstanceId ??
        thread.modelSelection?.instanceId ??
        thread.providerInstanceId,
    );
    const providerName = shortProviderDisplayName(driverKind, thread.runtime?.providerName);
    const startedIso = thread.latestRun?.startedAt ?? thread.updatedAt;
    const elapsedSec = Math.max(0, Math.floor((nowMs - Date.parse(startedIso)) / 1000));

    return (
      <button
        key={scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}
        type="button"
        className="a-insp-task-row"
        onClick={() => openThread(thread)}
      >
        <div className="a-insp-task-top">
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <ProviderInstanceIcon
              driverKind={driverKind}
              displayName={providerName}
              showBadge={false}
              iconClassName="size-3.5"
              className="size-3.5 shrink-0"
            />
            <span className="a-insp-task-who truncate">{displayThreadTitle(thread.title)}</span>
          </span>
          {kind === "approval" ? (
            <span className="inline-flex shrink-0 items-center gap-0.5 text-xs text-(--a-t1)">
              <DirectionAStatusMark status="approval" size={12} />
            </span>
          ) : kind === "running" ? (
            <span className="a-agent-time a-tnum shrink-0">
              {Number.isFinite(elapsedSec) ? formatLocalizedDuration(elapsedSec, gt) : ""}
            </span>
          ) : (
            <span className="a-agent-time a-tnum shrink-0">
              {formatLocalizedRelativeTime(
                thread.latestRun?.completedAt ?? thread.updatedAt,
                nowMs,
                gt,
              )}
            </span>
          )}
        </div>
        <div className="a-insp-task-meta justify-between gap-2 pl-5">
          <span className="truncate">{pName}</span>
          <span className="shrink-0">{providerName}</span>
        </div>
      </button>
    );
  };

  const roleSummary = selectedAssistant.assistantProfile?.role?.trim();
  const allowDelegation = selectedAssistant.assistantProfile?.allowDelegation === true;

  return (
    <aside
      data-assistant-inspector=""
      aria-label={gt("Delegated tasks")}
      className="a-inspector hidden min-[1081px]:flex"
    >
      <div className="a-insp-head">
        <span className="a-insp-title a-tnum">
          {gt("Delegated tasks")} · {activeCount > 0 ? activeCount : relevantTasks.length}
        </span>
      </div>

      <div className="a-insp-scroll">
        {approvalTasks.length > 0 ? (
          <div className="flex flex-col gap-1">
            <div className="a-insp-sec-label a-tnum">
              <span>{gt("Waiting for approval")}</span>
              <span>{approvalTasks.length}</span>
            </div>
            <div className="a-insp-task-list">
              {approvalTasks.slice(0, 4).map((entry) => renderTaskCard(entry, "approval"))}
            </div>
          </div>
        ) : null}

        {runningTasks.length > 0 ? (
          <div className="flex flex-col gap-1">
            <div className="a-insp-sec-label a-tnum">
              <span>{gt("In progress")}</span>
              <span>{runningTasks.length}</span>
            </div>
            <div className="a-insp-task-list">
              {runningTasks.slice(0, 4).map((entry) => renderTaskCard(entry, "running"))}
            </div>
          </div>
        ) : null}

        {approvalTasks.length === 0 && runningTasks.length === 0 ? (
          <div className="flex flex-col gap-1">
            {recentDoneTasks.length > 0 ? (
              <>
                <div className="a-insp-sec-label a-tnum">
                  <span>{gt("Recently delegated")}</span>
                  <span>{recentDoneTasks.length}</span>
                </div>
                <div className="a-insp-task-list">
                  {recentDoneTasks.slice(0, 3).map((entry) => renderTaskCard(entry, "done"))}
                </div>
              </>
            ) : (
              <div className="a-insp-card text-xs text-(--a-t3)">
                {gt("No active delegated tasks")}
              </div>
            )}
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5 border-t border-(--a-divider-soft) pt-3">
          <div className="a-insp-sec-label">
            <span>{isButler ? gt("Butler rules") : gt("Assistant rules")}</span>
            <Link
              to="/bots/$assistantId/settings"
              params={{ assistantId: selectedAssistant.id }}
              search={{ host: selectedAssistant.environmentId }}
              className="inline-flex items-center gap-0.5 text-xs text-(--a-t3) no-underline hover:text-(--a-t1)"
            >
              <span>{gt("Edit")}</span>
              <ChevronRightIcon aria-hidden="true" className="size-3" />
            </Link>
          </div>
          <div className="a-insp-card">
            {roleSummary ? (
              <p className="text-xs leading-relaxed text-(--a-t2)">{roleSummary}</p>
            ) : (
              <p className="text-xs leading-relaxed text-(--a-t3)">
                {gt("Configure role, memory, and delegation rules in settings.")}
              </p>
            )}
            <ul className="mt-1 flex flex-col gap-1 text-xs leading-normal text-(--a-t3)">
              <li>
                ·{" "}
                {allowDelegation
                  ? gt("Can delegate coding subtasks to agents")
                  : gt("Responds directly without delegating subtasks")}
              </li>
              <li>· {gt("High-risk commands require your approval first")}</li>
            </ul>
          </div>
        </div>
      </div>
    </aside>
  );
}
