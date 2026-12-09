import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import { displayThreadTitle } from "~/i18n";
import { inboxLabel } from "~/i18n/inboxLabel";
import { useUiText } from "~/i18n/useUiText";
import { useEffect, useEffectEvent, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isListedThreadLineage,
  type ScopedProjectRef,
  type ServerProvider,
} from "@t3tools/contracts";
import { BotIcon, ChevronRightIcon } from "lucide-react";
import { useProjects, useVisibleThreadShells, useQuietThreadProjection } from "~/state/entities";
import {
  useEnvironmentProviders,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { useTaskBoard } from "~/taskBoard";
import { taskProgressSnapshot } from "~/taskProgress";
import type { ComposerThreadTarget } from "~/composerDraftStore";
import {
  boardResumeToken,
  threadResumeToken,
  resumeCardDetails,
  resumeRequestHidden,
} from "~/resumeCard";
import { useResumeCardStore } from "~/resumeCardStore";
import type { BoardTask } from "~/taskBoard.logic";
import { platformProfile } from "~/lib/PlatformProfile";
import { buildThreadRouteParams } from "~/threadRoutes";
import { DirectionAStatusMark } from "../shell/DirectionAStatusMark";
import { formatShortRepoName } from "../sidebar/SidebarArchivedView";
import { AgentElapsed } from "./AgentElapsed";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import {
  matchesContinueWorkShortcut,
  recentProjectThreads,
  startThreadStatus,
  startThreadBoard,
  startRelativeTime,
} from "./stardustStartModel";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

function ContinueListRow({
  thread,
  projectName,
  machineLabel,
  provider,
  status,
  board,
  now,
  onOpen,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly projectName: string | null;
  readonly machineLabel: string | null;
  readonly provider: ServerProvider | null;
  readonly status: string;
  readonly board: BoardTask | undefined;
  readonly now: number;
  readonly onOpen: () => void;
}) {
  const uiText = useUiText();
  const detail = useQuietThreadProjection(scopeThreadRef(thread.environmentId, thread.id));
  const progress = taskProgressSnapshot(detail?.projection ?? null, thread);
  const model = resumeCardDetails(
    {
      key: "",
      token: "",
      ref: scopeThreadRef(thread.environmentId, thread.id),
      title: thread.title,
      reason: status,
    },
    progress,
    undefined,
    board,
  );
  const currentStep =
    model.currentIndex >= 0 ? model.steps[model.currentIndex] : model.steps.at(-1);
  const latestStepText =
    currentStep?.text ??
    (status === "running"
      ? uiText("In progress")
      : status === "recent"
        ? uiText("Completed")
        : inboxLabel(status));
  const metaParts = [projectName, machineLabel, latestStepText]
    .filter((part): part is string => Boolean(part && part.trim().length > 0))
    .map((part) => stardustDisplayText(part));
  const isRunning = status === "running";
  const runningStartedAt = thread.latestRun?.startedAt ?? thread.updatedAt;

  return (
    <button type="button" onClick={onOpen} className="a-continue-row">
      <div className="a-continue-left">
        <span className="inline-flex shrink-0 items-center justify-center">
          {provider ? (
            <ProviderInstanceIcon
              driverKind={provider.driver}
              displayName={provider.displayName ?? provider.driver}
              accentColor={provider.accentColor}
              acpRegistryIconUrl={provider.iconUrl}
              showBadge={false}
              size="compact"
              iconClassName="size-4"
            />
          ) : (
            <BotIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          )}
        </span>
        <div className="a-continue-text">
          <span className="a-continue-title truncate">
            {stardustDisplayText(board?.title ?? displayThreadTitle(thread.title))}
          </span>
          {metaParts.length > 0 ? (
            <span className="a-continue-sub truncate">{metaParts.join(" · ")}</span>
          ) : null}
        </div>
      </div>
      <span className="a-continue-right tabular-nums">
        {isRunning ? (
          <>
            <DirectionAStatusMark status="running" size={12} />
            <AgentElapsed
              agent={{
                startedAt: runningStartedAt,
                completedAt: null,
                status: "running",
              }}
            />
          </>
        ) : (
          <span>{startRelativeTime(thread.updatedAt, now, uiText)}</span>
        )}
        <ChevronRightIcon aria-hidden="true" className="size-3 shrink-0" />
      </span>
    </button>
  );
}

export function StardustStart({
  project,
  target: _target,
}: {
  readonly project: ScopedProjectRef | null;
  readonly target: ComposerThreadTarget;
}) {
  const uiText = useUiText();
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const boardData = useTaskBoard((s) => (s.error ? undefined : s.data?.tasks));
  const hidden = useResumeCardStore((s) => s.hidden);
  const hiddenUntil = useResumeCardStore((s) => s.hiddenUntil);
  const requests = useTaskBoard((s) => s.threadRequests);
  const providers = useEnvironmentProviders();
  const navigate = useNavigate();
  const [now] = useState(() => Date.now());
  const boards = (boardData ?? []).filter(
    (board) =>
      !resumeRequestHidden(
        `board:${board.folder}`,
        boardResumeToken(board),
        hidden,
        hiddenUntil,
        now,
      ),
  );
  const listedThreads = threads
    .filter((t) => !t.deletedAt && !t.archivedAt && isListedThreadLineage(t.lineage))
    .toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const projectThreads = recentProjectThreads(listedThreads, project);
  const otherThreads = project
    ? listedThreads.filter(
        (t) => t.environmentId !== project.environmentId || t.projectId !== project.projectId,
      )
    : listedThreads;
  const toActiveCandidate = (thread: EnvironmentThreadShell) => {
    const status = startThreadStatus(thread, boards, requests, listedThreads);
    if (!status) return null;
    const hasPublishedThreadRequest = requests.some(
      (request) =>
        request.ref.environmentId === thread.environmentId && request.ref.threadId === thread.id,
    );
    const board = hasPublishedThreadRequest
      ? undefined
      : startThreadBoard(thread, boards, listedThreads);
    return { thread, status, board };
  };
  const activeCandidates = [
    ...projectThreads.flatMap((thread) => {
      const candidate = toActiveCandidate(thread);
      return candidate ? [candidate] : [];
    }),
    ...otherThreads.flatMap((thread) => {
      const candidate = toActiveCandidate(thread);
      return candidate ? [candidate] : [];
    }),
  ];
  const seenKeys = new Set(
    activeCandidates.map((item) => `${item.thread.environmentId}:${item.thread.id}`),
  );
  const fallbackCandidates = [...projectThreads, ...otherThreads]
    .filter((thread) => {
      const key = `${thread.environmentId}:${thread.id}`;
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    })
    .map((thread) => ({ thread, status: "recent", board: undefined }));
  const candidates = [...activeCandidates, ...fallbackCandidates].slice(0, 3);

  const open = (thread: EnvironmentThreadShell) => {
    const candidate = candidates.find((item) => item.thread.id === thread.id);
    if (candidate && candidate.status !== "running" && candidate.status !== "recent") {
      const ref = scopeThreadRef(thread.environmentId, thread.id);
      useResumeCardStore.getState().open({
        key: candidate.board ? `board:${candidate.board.folder}` : scopedThreadKey(ref),
        token: candidate.board
          ? boardResumeToken(candidate.board)
          : threadResumeToken(thread, candidate.status),
        ref,
        title: candidate.board?.title ?? thread.title,
        reason: candidate.status,
        ...(candidate.board ? { boardFolder: candidate.board.folder } : {}),
      });
    }
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  };

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.repeat) return;
    const candidate = candidates.find((_, index) =>
      matchesContinueWorkShortcut(event, index, platformProfile.platform),
    );
    if (!candidate) return;
    event.preventDefault();
    event.stopPropagation();
    open(candidate.thread);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- binds the three continuation shortcuts only while the new-chat screen is mounted
  useEffect(() => {
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  if (!project || candidates.length === 0) return null;

  return (
    <section
      className="a-field-group mt-6"
      data-stardust-start
      aria-label={uiText("Continue working")}
    >
      <div className="a-field-label">
        <span>{uiText("Continue working")}</span>
      </div>
      <div className="a-continue-list">
        {candidates.map(({ thread, status, board }) => {
          const envProviders = providers.get(thread.environmentId) ?? [];
          const instanceId = thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
          const matchedProvider =
            envProviders.find((entry) => entry.instanceId === instanceId) ??
            envProviders[0] ??
            null;
          const matchedProject =
            projects.find(
              (entry) =>
                entry.environmentId === thread.environmentId && entry.id === thread.projectId,
            ) ?? null;
          const shortProjectName = matchedProject
            ? formatShortRepoName(matchedProject.title, matchedProject.workspaceRoot)
            : null;
          const env = environments.find((entry) => entry.environmentId === thread.environmentId);
          const machineLabel =
            thread.environmentId === primaryEnvironmentId
              ? uiText("Local machine")
              : (env?.label ?? null);
          return (
            <ContinueListRow
              key={thread.id}
              thread={thread}
              projectName={shortProjectName}
              machineLabel={machineLabel}
              provider={matchedProvider}
              status={status}
              board={board}
              now={now}
              onOpen={() => open(thread)}
            />
          );
        })}
      </div>
    </section>
  );
}

/** Static top pixel fairy-lights strand — shown ONLY on the New Session page, zero loop animations. */
export function StardustSky() {
  return (
    <div data-stardust-sky aria-hidden className="a-fairy-lights">
      <svg viewBox="0 0 760 36" preserveAspectRatio="none" fill="none" shapeRendering="crispEdges">
        <path
          d="M0 8 Q95 24 190 12 Q285 26 380 12 Q475 26 570 12 Q665 24 760 8"
          stroke="var(--a-divider, var(--border))"
          strokeWidth="1.2"
          fill="none"
        />
        <g opacity="0.62">
          <rect x="64" y="16" width="5" height="5" fill="var(--a-bulb-gold)" />
          <rect x="132" y="16" width="5" height="5" fill="var(--a-bulb-rose)" />
          <rect x="190" y="11" width="5" height="5" fill="var(--a-bulb-blue)" />
          <rect x="254" y="18" width="5" height="5" fill="var(--a-bulb-gold)" />
          <rect x="318" y="17" width="5" height="5" fill="var(--a-bulb-violet)" />
          <rect x="380" y="11" width="5" height="5" fill="var(--a-bulb-gold)" />
          <rect x="442" y="17" width="5" height="5" fill="var(--a-bulb-blue)" />
          <rect x="506" y="18" width="5" height="5" fill="var(--a-bulb-rose)" />
          <rect x="570" y="11" width="5" height="5" fill="var(--a-bulb-gold)" />
          <rect x="634" y="16" width="5" height="5" fill="var(--a-bulb-violet)" />
          <rect x="698" y="16" width="5" height="5" fill="var(--a-bulb-blue)" />
        </g>
      </svg>
    </div>
  );
}
