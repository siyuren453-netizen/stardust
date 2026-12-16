import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import { inboxLabel } from "~/i18n/inboxLabel";
import { useUiText } from "~/i18n/useUiText";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useEffect, useEffectEvent, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts";
import { Button } from "../ui/button";
import { Popover, PopoverTrigger, PopoverPopup } from "../ui/popover";
import { useGT } from "gt-react";
import { BotIcon, EllipsisIcon } from "lucide-react";
import { useVisibleThreadShells, useQuietThreadProjection } from "~/state/entities";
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
import { formatShortcutLabel } from "~/keybindings";
import { platformProfile } from "~/lib/PlatformProfile";
import { buildThreadRouteParams } from "~/threadRoutes";

import {
  continueWorkShortcut,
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
  index,
  status,
  board,
  now,
  onOpen,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly index: number;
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
  return (
    <button
      type="button"
      onClick={onOpen}
      className="min-w-0 cursor-pointer rounded-xl bg-muted/45 px-3 py-2.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <strong className="block truncate text-stardust-body font-medium">
        {stardustDisplayText(board?.title ?? thread.title)}
      </strong>
      <small className="mt-0.5 block truncate text-xs text-muted-foreground">
        {startRelativeTime(thread.updatedAt, now, uiText)}
        {total > 0
          ? ` · ${uiText("Step {done}/{total}", { done: Math.min(total, done + 1), total })}`
          : ""}
      </small>
      <span className="mt-2 flex items-center gap-2">
        <span
          className={`min-w-0 truncate rounded-md px-1.5 py-0.5 text-2xs font-medium ${
            tone === "destructive"
              ? "bg-destructive/10 text-destructive"
              : tone === "warning"
                ? "bg-warning/10 text-warning-foreground"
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
            {model.steps.map((step, index) => (
              <span
                key={step.id}
                className={`h-full flex-1 ${step.status === "completed" ? "bg-sidebar-foreground" : index === model.currentIndex ? "bg-sidebar-foreground/50" : "bg-sidebar-border"}`}
              />
            ))}
          </span>
        ) : null}
        <kbd className="ml-auto flex items-center text-3xs text-muted-foreground">
          {formatShortcutLabel(continueWorkShortcut(index, platformProfile.platform))}
        </kbd>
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
  const gt = useGT();
  const [shown, setShown] = useState(false);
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
    <Popover open={shown} onOpenChange={setShown}>
      <PopoverTrigger render={<Button variant="ghost" size="icon-sm" aria-label={gt("More")} />}>
        <EllipsisIcon />
      </PopoverTrigger>
      <PopoverPopup width="md" align="end" finalFocus={false}>
        <div className="flex flex-col gap-4" data-stardust-start>
          {candidates.length ? (
            <section>
              <h2 className="mb-2 text-xs font-medium text-muted-foreground">
                {uiText("Continue working")}
              </h2>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-2">
                {candidates.map(({ thread, status, board }, index) => (
                  <ResumeTile
                    key={thread.id}
                    thread={thread}
                    status={status}
                    board={board}
                    index={index}
                    now={now}
                    onOpen={() => open(thread)}
                  />
                ))}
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
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-2">
                {frequent.map(([name, count]) => {
                  const skill = skills.find((s) => s.name === name);
                  return (
                    <button
                      key={name}
                      type="button"
                      aria-description={uiText("Used {count} times", { count })}
                      className="flex min-w-0 cursor-pointer items-center gap-2 rounded-xl p-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      onClick={() => {
                        setShown(false);
                        const store = useComposerDraftStore.getState();
                        const existing = store.getComposerDraft(target)?.prompt ?? "";
                        store.setPrompt(target, existing ? `${existing} $${name} ` : `$${name} `);
                        document
                          .querySelector<HTMLElement>('[data-testid="composer-editor"]')
                          ?.focus();
                      }}
                    >
                      <span
                        aria-hidden
                        className="flex shrink-0 items-center justify-center text-muted-foreground"
                      >
                        <BotIcon className="size-4" strokeWidth={1.7} />
                      </span>
                      <span className="min-w-0">
                        <strong className="block truncate text-stardust-body font-medium">
                          {skill?.displayName ?? uiText("Use skill")}
                        </strong>
                        <small className="block truncate font-mono text-2xs text-muted-foreground">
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
      </PopoverPopup>
    </Popover>
  );
}
