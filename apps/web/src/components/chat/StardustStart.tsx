import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import { inboxLabel } from "~/i18n/inboxLabel";
import { useUiText } from "~/i18n/useUiText";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useEffect, useEffectEvent, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedProjectRef, ScopedThreadRef, ServerProvider } from "@t3tools/contracts";
import { BotIcon } from "lucide-react";
import { useProjects, useVisibleThreadShells, useQuietThreadProjection } from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";
import { environmentThreadDetails } from "~/state/threads";
import { useTaskBoard } from "~/taskBoard";
import { taskProgressSnapshot } from "~/taskProgress";
import { useComposerDraftStore, type ComposerThreadTarget } from "~/composerDraftStore";
import {
  boardResumeToken,
  threadResumeToken,
  resumeCardDetails,
  resumeRequestHidden,
} from "~/resumeCard";
import { useResumeCardStore } from "~/resumeCardStore";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { BoardTask } from "~/taskBoard.logic";
import { platformProfile } from "~/lib/PlatformProfile";
import { buildThreadRouteParams } from "~/threadRoutes";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

import {
  matchesContinueWorkShortcut,
  recentProjectThreads,
  skillFrequency,
  startThreadStatus,
  startThreadStatusTone,
  startThreadBoard,
  startRelativeTime,
} from "./stardustStartModel";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
const MAX_RECENT_SKILL_THREADS = 3;
const recentMessages = Atom.family((key: string) =>
  Atom.make((get) => {
    const refs = JSON.parse(key) as ScopedThreadRef[];
    return refs.flatMap(
      (ref) =>
        get(environmentThreadDetails.threadAtom(ref))
          ?.projection.messages.filter((m) => m.role === "user")
          .map((m) => ({ role: m.role, text: m.text })) ?? [],
    );
  }).pipe(Atom.setIdleTTL(0)),
);
function ResumeTile({
  thread,
  projectName,
  provider,
  status,
  board,
  now,
  onOpen,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly projectName: string | null;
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
  const tone = startThreadStatusTone(status);
  const total = model.steps.length;
  const done = model.steps.filter((step) => step.status === "completed").length;
  const currentStep =
    model.currentIndex >= 0 ? model.steps[model.currentIndex] : model.steps.at(-1);
  const latestStepText =
    currentStep?.text ??
    (total > 0 ? uiText("Step {done}/{total}", { done: Math.min(total, done + 1), total }) : null);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="stardust-resume-tile flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-xl border border-border/60 bg-card p-3 text-left shadow-sm outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
        {provider ? (
          <ProviderInstanceIcon
            driverKind={provider.driver}
            displayName={provider.displayName ?? provider.driver}
            accentColor={provider.accentColor}
            acpRegistryIconUrl={provider.iconUrl}
            showBadge={false}
            size="compact"
            iconClassName="size-3.5"
          />
        ) : (
          <BotIcon aria-hidden className="size-3.5 shrink-0 opacity-75" />
        )}
        {projectName ? (
          <span className="min-w-0 truncate font-medium text-foreground/80">
            {stardustDisplayText(projectName)}
          </span>
        ) : null}
        <span className="ms-auto shrink-0 tabular-nums">
          {startRelativeTime(thread.updatedAt, now, uiText)}
        </span>
      </span>
      <strong className="block truncate text-stardust-body font-semibold text-foreground">
        {stardustDisplayText(board?.title ?? thread.title)}
      </strong>
      {latestStepText ? (
        <span className="block truncate text-xs text-muted-foreground">
          {stardustDisplayText(latestStepText)}
        </span>
      ) : null}
      <span className="mt-0.5 flex items-center gap-2">
        <span
          className={`rounded-full px-2 py-0.5 text-3xs font-medium ${
            tone === "destructive"
              ? "bg-destructive/10 text-destructive"
              : "bg-muted text-muted-foreground"
          }`}
        >
          {status === "running" ? uiText("In progress") : inboxLabel(status)}
        </span>
        {total > 0 ? (
          <span
            className="flex h-[3px] flex-1 gap-0.5 overflow-hidden rounded-full"
            role="progressbar"
            aria-label={uiText("Task progress")}
            aria-valuenow={done}
            aria-valuemin={0}
            aria-valuemax={total}
          >
            {model.steps.map((step, stepIndex) => (
              <span
                key={step.id}
                className={`h-full flex-1 ${step.status === "completed" ? "bg-sidebar-foreground" : stepIndex === model.currentIndex ? "bg-sidebar-foreground/50" : "bg-sidebar-border"}`}
              />
            ))}
          </span>
        ) : null}
      </span>
    </button>
  );
}
export function StardustStart({
  project,
  target,
}: {
  readonly project: ScopedProjectRef | null;
  readonly target: ComposerThreadTarget;
}) {
  const uiText = useUiText();
  const projects = useProjects();
  const threads = useVisibleThreadShells();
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
  const projectThreads = recentProjectThreads(threads, project);
  const recent = projectThreads.slice(0, MAX_RECENT_SKILL_THREADS);
  const candidates = projectThreads
    .flatMap((thread) => {
      const status = startThreadStatus(thread, boards, requests, threads);
      const hasPublishedThreadRequest = requests.some(
        (request) =>
          request.ref.environmentId === thread.environmentId && request.ref.threadId === thread.id,
      );
      const board = hasPublishedThreadRequest
        ? undefined
        : startThreadBoard(thread, boards, threads);
      return status ? [{ thread, status, board }] : [];
    })
    .slice(0, 3);
  const skills = (project ? (providers.get(project.environmentId) ?? []) : [])
    .flatMap((p) => p.skills)
    .filter((s) => s.enabled && s.userInvocable !== false);
  const messages = useAtomValue(
    recentMessages(JSON.stringify(recent.map((t) => scopeThreadRef(t.environmentId, t.id)))),
  );
  const frequent = skillFrequency(messages, new Set(skills.map((s) => s.name)));
  const open = (thread: EnvironmentThreadShell) => {
    const candidate = candidates.find((item) => item.thread.id === thread.id);
    if (candidate && candidate.status !== "running") {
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
  if (!project || (!candidates.length && !frequent.length)) return null;
  return (
    <div className="mt-5 flex flex-col gap-4" data-stardust-start>
      {candidates.length ? (
        <section>
          <h2 className="mb-2 text-xs font-medium text-muted-foreground">
            {uiText("Continue working")}
          </h2>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {candidates.map(({ thread, status, board }) => {
              const envProviders = providers.get(thread.environmentId) ?? [];
              const instanceId =
                thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
              const matchedProvider =
                envProviders.find((entry) => entry.instanceId === instanceId) ??
                envProviders[0] ??
                null;
              const matchedProject =
                projects.find(
                  (entry) =>
                    entry.environmentId === thread.environmentId && entry.id === thread.projectId,
                ) ?? null;
              return (
                <ResumeTile
                  key={thread.id}
                  thread={thread}
                  projectName={matchedProject?.title ?? null}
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
      ) : null}
      {frequent.length ? (
        <section>
          <h2
            className="mb-2 text-xs font-medium text-muted-foreground"
            aria-description={uiText(
              "Counted from user messages in the 12 most recent project conversations",
            )}
          >
            {uiText("Frequent starters")}
          </h2>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {frequent.map(([name, count]) => {
              const skill = skills.find((s) => s.name === name);
              return (
                <button
                  key={name}
                  type="button"
                  aria-description={uiText("Used {count} times", { count })}
                  className="stardust-resume-tile flex min-w-0 items-center gap-2 rounded-xl bg-card p-3 text-left shadow-sm"
                  onClick={() => {
                    const store = useComposerDraftStore.getState();
                    const existing = store.getComposerDraft(target)?.prompt ?? "";
                    store.setPrompt(target, existing ? `${existing} $${name} ` : `$${name} `);
                    document.querySelector<HTMLElement>('[data-testid="composer-editor"]')?.focus();
                  }}
                >
                  <span
                    aria-hidden
                    className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground"
                  >
                    <BotIcon className="size-4" strokeWidth={1.7} />
                  </span>
                  <span className="min-w-0">
                    <strong className="block truncate text-xs font-semibold">
                      {skill?.displayName ?? uiText("Use skill")}
                    </strong>
                    <small className="block truncate font-mono text-3xs text-muted-foreground">
                      ${name}
                    </small>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}
export function StardustSky() {
  return (
    <div
      data-stardust-sky
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      <div className="stardust-nebula absolute inset-0" />
      <div className="absolute inset-x-0 top-0 h-9 opacity-80">
        <svg
          className="h-full w-full"
          viewBox="0 0 760 36"
          preserveAspectRatio="none"
          fill="none"
          shapeRendering="crispEdges"
        >
          <path
            d="M0 8 Q95 24 190 12 Q285 26 380 12 Q475 26 570 12 Q665 24 760 8"
            stroke="var(--a-divider, var(--border))"
            strokeWidth="1.2"
            fill="none"
          />
          <g opacity="0.62">
            <rect x="64" y="16" width="5" height="5" fill="var(--a-fairy-bulb-1, currentColor)" />
            <rect x="132" y="16" width="5" height="5" fill="var(--a-fairy-bulb-2, currentColor)" />
            <rect x="190" y="11" width="5" height="5" fill="var(--a-fairy-bulb-3, currentColor)" />
            <rect x="254" y="18" width="5" height="5" fill="var(--a-fairy-bulb-1, currentColor)" />
            <rect x="318" y="17" width="5" height="5" fill="var(--a-fairy-bulb-4, currentColor)" />
            <rect x="380" y="11" width="5" height="5" fill="var(--a-fairy-bulb-1, currentColor)" />
            <rect x="442" y="17" width="5" height="5" fill="var(--a-fairy-bulb-3, currentColor)" />
            <rect x="506" y="18" width="5" height="5" fill="var(--a-fairy-bulb-2, currentColor)" />
            <rect x="570" y="11" width="5" height="5" fill="var(--a-fairy-bulb-1, currentColor)" />
            <rect x="634" y="16" width="5" height="5" fill="var(--a-fairy-bulb-4, currentColor)" />
            <rect x="698" y="16" width="5" height="5" fill="var(--a-fairy-bulb-3, currentColor)" />
          </g>
        </svg>
      </div>
    </div>
  );
}
