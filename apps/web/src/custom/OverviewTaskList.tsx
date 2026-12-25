import { diagnoseThreadFailure } from "@t3tools/shared/failureDiagnostics";
import { getProjectDisplayTitle } from "../i18n/projectTitle";
import { useComposerDraftStore } from "../composerDraftStore";
import { appendComposerSnippet } from "./activeComposerRegistry";
import { buildAssistantGroups } from "./assistantHub.logic";
import { buildOrchestratorDispatchPrompt } from "./orchestratorRooms";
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
  type OrchestrationV2ThreadProjection,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { ArrowUpRightIcon, BotIcon, PlusIcon } from "lucide-react";
import { use, useState } from "react";
import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
import { ComposerPendingApprovalActions } from "../components/chat/ComposerPendingApprovalActions";
import { AgentStatusMark } from "../components/shell/AgentStatusMark";
import { PageTopBar } from "../components/shell/PageTopBar";
import { WorkspaceTag } from "../components/shell/WorkspaceList";
import { Button } from "../components/ui/button";
import { SidebarInset } from "../components/ui/sidebar";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { displayThreadTitle } from "../i18n";
import { useUiText } from "../i18n/useUiText";
import { cn, newMessageId } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { derivePendingApprovals } from "../session-logic";
import { useProjects, useQuietThreadProjection } from "../state/entities";
import { useConnectedEnvironmentIds } from "../state/environments";
import { useEnvironmentScope } from "../state/session";
import { environmentThreadStateAtom, threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { waitForAtomValue } from "../state/waitForAtomValue";
import { buildThreadRouteParams } from "../threadRoutes";
import {
  buildWebFailureRetryTurnInput,
  findWebRetrySourceUserMessage,
} from "./FailureDiagnosticCard";
import { RunningElapsedText, type PanoramicProviderDisplay } from "./PanoramicFlowCanvas";
import { useMultiHostEnvironments } from "./multiHostEnvironments";
import { buildOverviewTaskGroups, type OverviewGroup } from "./overviewTaskList.logic";
import { classifyPanoramicThreadStatus } from "./panoramicDashboard.logic";
import { useOverviewText } from "./i18n/overviewText";
import { shortModelName } from "./panoramicDashboard.logic";

const DONE_PAGE_SIZE = 20;
const RETRY_PROJECTION_LOAD_TIMEOUT_MS = 5_000;

async function loadThreadProjectionOnDemand(
  ref: ScopedThreadRef,
): Promise<OrchestrationV2ThreadProjection | null> {
  const stateAtom = environmentThreadStateAtom(ref.environmentId, ref.threadId);
  const unmount = appAtomRegistry.mount(stateAtom);
  try {
    const settled = await waitForAtomValue({
      registry: appAtomRegistry,
      atom: stateAtom,
      predicate: (result) => {
        if (!AsyncResult.isSuccess(result)) return false;
        const { status, data, error } = result.value;
        return Option.isSome(data) || status === "deleted" || Option.isSome(error);
      },
      timeoutMs: RETRY_PROJECTION_LOAD_TIMEOUT_MS,
    });
    if (!settled) return null;
    const latest = appAtomRegistry.get(stateAtom);
    return AsyncResult.isSuccess(latest) ? Option.getOrNull(latest.value.data) : null;
  } finally {
    unmount();
  }
}

function OverviewTaskRow({
  thread,
  project,
  hostLabel,
  provider,
  status,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly project: string | undefined;
  readonly hostLabel: string | undefined;
  readonly provider: PanoramicProviderDisplay;
  readonly status: NonNullable<ReturnType<typeof classifyPanoramicThreadStatus>>;
}) {
  const text = useUiText();
  const { t, locale } = useOverviewText();
  const navigate = useNavigate();
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const needsDetail = !keepAliveHidden && thread.hasPendingApprovals;
  const projection = useQuietThreadProjection(needsDetail ? ref : null)?.projection;
  const approval =
    projection && thread.hasPendingApprovals
      ? derivePendingApprovals(derivePendingThreadRequests(projection).approvals)[0]
      : undefined;
  const canOperate = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval);
  const start = useAtomCommand(threadEnvironment.startTurn);
  const [busy, setBusy] = useState(false);
  const [mountNowMs] = useState(() => Date.now());
  const open = () =>
    navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  const failure =
    status.column === "error"
      ? diagnoseThreadFailure({
          errorMessage: thread.runtime?.lastError,
          errorClass: thread.runtime?.lastErrorClass,
          errorCode: thread.runtime?.lastErrorCode,
          locale,
        })
      : null;
  const statusLabel =
    status.labelKey === "Completed" || status.labelKey === "Running"
      ? null
      : failure?.category === "auth_expired"
        ? failure.title
        : t(status.labelKey);
  const detail = approval?.reason ?? approval?.detail;
  const modelLabel =
    provider.modelDisplayName ??
    shortModelName(thread.modelSelection.model) ??
    provider.displayName;

  async function retry() {
    if (!canOperate || busy) return;
    setBusy(true);
    try {
      const loadedProjection = projection ?? (await loadThreadProjectionOnDemand(ref));
      const runtime = loadedProjection ? deriveThreadStructureRuntime(loadedProjection) : null;
      const resumableRunId =
        loadedProjection && runtime ? deriveResumableRunId(loadedProjection, runtime) : null;
      const held =
        loadedProjection?.runs.some((run) => run.status === "queued" && run.queueHeld === true) ??
        false;
      const messages =
        loadedProjection?.turnItems.flatMap((item) =>
          item.type === "user_message" ? [{ ...item, role: "user" as const }] : [],
        ) ?? [];
      await start({
        environmentId: thread.environmentId,
        input: buildWebFailureRetryTurnInput({
          threadId: thread.id,
          messageId: newMessageId(),
          modelSelection: thread.modelSelection,
          runtimeMode: thread.runtimeMode,
          interactionMode: thread.interactionMode,
          resumableRunId,
          canResume: loadedProjection
            ? canResumeThread(loadedProjection, resumableRunId, held)
            : false,
          sourceUserMessage: loadedProjection
            ? findWebRetrySourceUserMessage(messages, loadedProjection.runs)
            : null,
          fallbackText: text("Retry the previous step."),
        }),
      });
    } catch (error) {
      setBusy(false);
      throw error;
    }
    setBusy(false);
  }

  const metaLine = [project, hostLabel, modelLabel, detail].filter(Boolean).join(" · ");

  if (status.column === "running") {
    const startedAt =
      thread.latestRun?.startedAt ?? thread.runtime?.updatedAt ?? thread.updatedAt ?? null;
    return (
      <article
        data-overview-running-card=""
        className="group/running relative flex min-w-0 flex-col justify-between gap-4 overflow-hidden rounded-2xl bg-(--glimmer-inv) px-5 py-4.5 text-(--glimmer-inv-ink) shadow-xl ring-1 ring-inset ring-white/12 transition-colors duration-150 hover:bg-(--glimmer-inv)/92 dark:bg-linear-to-br dark:from-(--glimmer-elev) dark:to-(--glimmer-bg) dark:text-foreground dark:shadow-2xl dark:ring-white/15 dark:hover:ring-white/25"
      >
        <div className="flex items-start gap-3.5">
          <div className="mt-0.5 shrink-0">
            <AgentStatusMark
              driverKind={provider.driverKind}
              displayName={provider.displayName}
              status="running"
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-3">
              <button
                type="button"
                onClick={() => void open()}
                className="min-w-0 flex-1 cursor-pointer rounded-sm text-start text-stardust-section leading-snug font-semibold tracking-tight text-(--glimmer-inv-ink) hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-(--glimmer-accent) dark:text-foreground after:absolute after:inset-0"
              >
                <span className="line-clamp-2">{displayThreadTitle(thread.title)}</span>
              </button>
              <span className="inline-flex shrink-0 items-center rounded-full bg-(--glimmer-inv-tint) px-2.5 py-0.5 font-mono text-xs tabular-nums text-(--glimmer-inv-ink) ring-1 ring-inset ring-white/12 dark:bg-white/10 dark:text-foreground">
                <RunningElapsedText
                  startedAt={startedAt}
                  fallbackNowMs={mountNowMs}
                  fallbackLabel={t("Running")}
                  className="text-(--glimmer-inv-ink) dark:text-foreground"
                />
              </span>
            </div>
            {metaLine ? (
              <p className="mt-1.5 line-clamp-1 text-xs text-(--glimmer-inv-ink2) dark:text-muted-foreground">
                {metaLine}
              </p>
            ) : null}
          </div>
        </div>
        <div className="relative z-10 flex items-center gap-3">
          <div
            aria-hidden
            className="h-[2px] min-w-0 flex-1 overflow-hidden rounded-full bg-(--glimmer-inv-tint) dark:bg-white/12"
          >
            <div className="h-full w-2/3 rounded-full bg-linear-to-r from-(--glimmer-accent)/70 via-(--glimmer-accent) to-white/90" />
          </div>
          <button
            type="button"
            onClick={() => void open()}
            className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-(--glimmer-inv-tint) px-2.5 text-xs font-medium text-(--glimmer-inv-ink) transition-colors hover:bg-(--fable-inv-tint-hover) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-(--glimmer-accent) dark:bg-white/12 dark:text-foreground dark:hover:bg-white/20"
          >
            <span>{text("Enter thread")}</span>
            <ArrowUpRightIcon className="size-3.5" aria-hidden />
          </button>
        </div>
      </article>
    );
  }

  return (
    <div
      className={cn(
        "group/row relative flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-xl px-3.5 py-3 transition-colors duration-150 hover:bg-(--glimmer-hover)",
        status.column === "needs_you" &&
          "before:pointer-events-none before:absolute before:inset-y-2.5 before:left-0 before:w-[2px] before:rounded-full before:bg-(--glimmer-warn)",
        status.column === "error" &&
          "before:pointer-events-none before:absolute before:inset-y-2.5 before:left-0 before:w-[2px] before:rounded-full before:bg-(--glimmer-bad)",
      )}
    >
      <AgentStatusMark
        driverKind={provider.driverKind}
        displayName={provider.displayName}
        status={
          status.column === "needs_you"
            ? "waiting"
            : status.column === "done"
              ? "idle"
              : status.column
        }
      />
      <div className="min-w-0 flex-1 basis-36">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => void open()}
            className={cn(
              "block max-w-full cursor-pointer truncate rounded-sm text-start text-sm font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              status.column === "done" && "after:absolute after:inset-0",
            )}
          >
            {displayThreadTitle(thread.title)}
          </button>
        </div>
        <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
          {statusLabel ? (
            <>
              <span
                className={cn(
                  "font-medium",
                  status.column === "needs_you" && "text-warning-foreground",
                  status.column === "error" && "text-destructive",
                )}
              >
                {statusLabel}
              </span>
              {metaLine ? " · " : null}
            </>
          ) : null}
          {metaLine}
        </p>
      </div>
      <div className="relative z-10 ml-auto flex flex-wrap items-center gap-1.5">
        {status.column !== "done" ? (
          <Button size="compact" variant="ghost-muted" onClick={() => void open()}>
            {status.column === "error"
              ? text("View logs")
              : status.column === "needs_you"
                ? text("Review")
                : text("Enter thread")}
          </Button>
        ) : null}
        {approval ? (
          <ComposerPendingApprovalActions
            requestId={approval.requestId}
            isResponding={busy}
            canRespond={approval.responseCapability === "live"}
            disabled={!canOperate}
            options={approval.options}
            onRespondToApproval={async (requestId, decision) => {
              setBusy(true);
              const result = await respond({
                environmentId: thread.environmentId,
                input: { threadId: thread.id, requestId, decision },
              });
              setBusy(false);
              return result;
            }}
          />
        ) : null}
        {status.column === "error" ? (
          <Button
            size="compact"
            variant="outline"
            disabled={!canOperate || busy}
            onClick={() => void retry()}
          >
            {text("Retry task")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function OverviewTaskList({
  threads,
  providerFor,
  online,
}: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly providerFor: (thread: EnvironmentThreadShell) => PanoramicProviderDisplay;
  readonly online: boolean;
}) {
  const text = useUiText();
  const { t: overviewText } = useOverviewText();
  const navigate = useNavigate();
  const projects = useProjects();
  const { targets, isMultiHost, primaryEnvironmentId, labelById } = useMultiHostEnvironments();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const { defaultProjectRef, handleNewThread } = useHandleNewThread();
  const [view, setView] = useState<"all" | OverviewGroup>("all");
  const [doneVisibleCount, setDoneVisibleCount] = useState(DONE_PAGE_SIZE);
  const groups = buildOverviewTaskGroups(threads);
  const connectedTargets =
    connectedEnvironmentIds.length > 0
      ? targets.filter((target) => connectedEnvironmentIds.includes(target.environmentId))
      : [];
  const effectiveOnline = online && connectedTargets.length > 0;
  const onlineHostLabel = !effectiveOnline
    ? text("Connecting")
    : connectedTargets.length > 1
      ? `${overviewText("{count} hosts", { count: connectedTargets.length })} · ${text("Online")}`
      : connectedTargets[0]?.label
        ? `${connectedTargets[0].label} · ${text("Online")}`
        : text("Online");
  const showHostTag =
    isMultiHost || new Set(threads.map((thread) => thread.environmentId)).size > 1;
  const selectView = (next: "all" | OverviewGroup) => {
    setView(next);
    if (next === "done") {
      setDoneVisibleCount(DONE_PAGE_SIZE);
    }
  };
  const projectNames = new Map(
    projects.map((project) => [
      JSON.stringify([project.environmentId, project.id]),
      getProjectDisplayTitle(project, text("No project")),
    ]),
  );
  const projectKey = (thread: EnvironmentThreadShell) =>
    JSON.stringify([thread.environmentId, thread.projectId]);
  const activeButlers = threads.filter(
    (thread) => thread.assistantProfile?.kind === "butler" && thread.archivedAt === null,
  );
  const butler =
    (primaryEnvironmentId !== null
      ? activeButlers.find((thread) => thread.environmentId === primaryEnvironmentId)
      : undefined) ?? activeButlers[0];
  const canAskButler = useEnvironmentScope(
    butler?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  function askButler() {
    const group =
      butler &&
      buildAssistantGroups(threads, butler.environmentId).find(
        ({ assistant }) => assistant.id === butler.id,
      );
    const conversation = group?.history[0] ?? butler;
    if (conversation && canAskButler) {
      const ref = scopeThreadRef(conversation.environmentId, conversation.id);
      const store = useComposerDraftStore.getState();
      const previous = store.getComposerDraft(ref)?.prompt ?? "";
      const prompt = buildOrchestratorDispatchPrompt({
        templateContent: text(
          "Summarize the status across projects and highlight what needs my attention.",
        ),
        includeSituationContext: true,
        situation: {
          runningCount: groups.running.length,
          attentionCount: groups.needs_you.length,
          errorCount: groups.error.length,
          items: [...groups.needs_you, ...groups.error, ...groups.running].map(
            ({ thread, status }) => ({
              kind:
                status.column === "needs_you"
                  ? "attention"
                  : status.column === "error"
                    ? "error"
                    : "running",
              projectTitle: projectNames.get(projectKey(thread)) ?? text("No project"),
              threadTitle: thread.title,
            }),
          ),
        },
      });
      store.setPrompt(ref, appendComposerSnippet(previous, prompt));
    }
    void navigate({
      to: "/bots",
      search: butler
        ? { host: butler.environmentId, assistant: butler.id, conversation: conversation?.id }
        : { create: true },
    });
  }

  const sections = [
    {
      id: "running" as const,
      title: text("In progress"),
      rows: groups.running,
    },
    {
      id: "error" as const,
      title: text("Needs a fix"),
      rows: groups.error,
    },
    {
      id: "needs_you" as const,
      title: text("Needs your attention"),
      rows: groups.needs_you,
    },
    {
      id: "done" as const,
      title: text("Recently completed"),
      rows: groups.done.slice(0, doneVisibleCount),
      totalCount: groups.done.length,
    },
  ];
  const totalTaskCount =
    groups.running.length + groups.error.length + groups.needs_you.length + groups.done.length;
  const barSegments = [
    { id: "running", count: groups.running.length, color: "bg-(--glimmer-accent)" },
    { id: "needs_you", count: groups.needs_you.length, color: "bg-(--glimmer-warn)" },
    { id: "error", count: groups.error.length, color: "bg-(--glimmer-bad)" },
    { id: "done", count: groups.done.length, color: "bg-foreground/18" },
  ] as const;

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <PageTopBar
        className="border-(--glimmer-line)/55 bg-transparent"
        title={text("Overview workspace")}
        tags={<WorkspaceTag>{onlineHostLabel}</WorkspaceTag>}
        actions={
          <>
            <Button
              size="compact"
              variant="ghost-muted"
              aria-label={text("Ask the butler for a summary")}
              onClick={askButler}
            >
              <BotIcon />
              <span className="max-sm:sr-only">{text("Ask the butler for a summary")}</span>
            </Button>
            <Button
              size="sm-pill"
              variant="default"
              disabled={!defaultProjectRef}
              onClick={() => {
                if (defaultProjectRef) void handleNewThread(defaultProjectRef);
              }}
            >
              <PlusIcon />
              <span className="max-sm:sr-only">{text("New task")}</span>
            </Button>
          </>
        }
      />
      <div className="@container/overview min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-7 px-5 py-6 sm:px-8 sm:py-8">
          <div className="flex flex-col gap-3">
            <div
              role="tablist"
              aria-label={overviewText("Filter by status")}
              className="flex items-baseline gap-1 overflow-x-auto pb-1 [scrollbar-width:none] sm:gap-2 [&::-webkit-scrollbar]:hidden"
            >
              {[
                {
                  id: "all" as const,
                  title: text("All tasks"),
                  count: totalTaskCount,
                  tone: "default" as const,
                },
                {
                  id: "error" as const,
                  title: text("Needs a fix"),
                  count: groups.error.length,
                  tone: "error" as const,
                },
                {
                  id: "needs_you" as const,
                  title: text("Needs your attention"),
                  count: groups.needs_you.length,
                  tone: "needs_you" as const,
                },
                {
                  id: "running" as const,
                  title: text("In progress"),
                  count: groups.running.length,
                  tone: "running" as const,
                },
                {
                  id: "done" as const,
                  title: text("Recently completed"),
                  count: groups.done.length,
                  tone: "default" as const,
                },
              ].map(({ id, title, count, tone }) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={view === id}
                  onClick={() => selectView(id)}
                  className="inline-flex h-9 shrink-0 cursor-pointer items-baseline gap-2 rounded-full px-3 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-(--glimmer-hover) hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-selected:bg-(--glimmer-accent-soft) aria-selected:text-(--glimmer-lamp-text)"
                >
                  <span>{title}</span>
                  <span
                    className={cn(
                      "font-mono text-sm font-semibold tabular-nums",
                      count > 0 && tone === "running" && "text-(--glimmer-lamp-text)",
                      count > 0 && tone === "needs_you" && "text-warning-foreground",
                      count > 0 && tone === "error" && "text-destructive",
                    )}
                  >
                    {count}
                  </span>
                </button>
              ))}
            </div>
            <div
              aria-hidden
              className="flex h-[2px] w-full overflow-hidden rounded-full bg-(--glimmer-line)/60"
            >
              {totalTaskCount > 0
                ? barSegments.map((segment) =>
                    segment.count > 0 ? (
                      <span
                        key={segment.id}
                        className={cn("h-full", segment.color)}
                        style={{ width: `${(segment.count / totalTaskCount) * 100}%` }}
                      />
                    ) : null,
                  )
                : null}
            </div>
          </div>

          <div className="flex flex-col gap-8">
            {sections
              .filter((section) => (view === "all" ? section.rows.length > 0 : view === section.id))
              .map((section) => (
                <section key={section.id} className="min-w-0">
                  {view === "all" ? (
                    <h2 className="mb-3 px-1 text-sm font-semibold tracking-tight text-foreground">
                      {section.title}
                    </h2>
                  ) : null}
                  {section.rows.length ? (
                    section.id === "running" ? (
                      <div
                        className={cn(
                          "grid gap-3.5",
                          section.rows.length > 1 && "@2xl/overview:grid-cols-2",
                        )}
                      >
                        {section.rows.map(({ thread, status }) => (
                          <OverviewTaskRow
                            key={scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}
                            thread={thread}
                            project={projectNames.get(projectKey(thread))}
                            hostLabel={
                              showHostTag
                                ? (labelById.get(thread.environmentId) ?? thread.environmentId)
                                : undefined
                            }
                            provider={providerFor(thread)}
                            status={status}
                          />
                        ))}
                      </div>
                    ) : (
                      <div className="flex flex-col divide-y divide-(--glimmer-line)/45">
                        {section.rows.map(({ thread, status }) => (
                          <div
                            key={scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}
                            className="py-0.5 first:pt-0 last:pb-0"
                          >
                            <OverviewTaskRow
                              thread={thread}
                              project={projectNames.get(projectKey(thread))}
                              hostLabel={
                                showHostTag
                                  ? (labelById.get(thread.environmentId) ?? thread.environmentId)
                                  : undefined
                              }
                              provider={providerFor(thread)}
                              status={status}
                            />
                          </div>
                        ))}
                        {section.totalCount !== undefined &&
                        section.totalCount > section.rows.length ? (
                          <div className="flex justify-end pt-2.5">
                            <Button
                              size="compact"
                              variant="ghost-muted"
                              onClick={() => setDoneVisibleCount((count) => count + DONE_PAGE_SIZE)}
                            >
                              {overviewText("Show {count} more", {
                                count: section.totalCount - section.rows.length,
                              })}
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    )
                  ) : (
                    <p className="px-1 py-3 text-xs text-muted-foreground">
                      {text("No tasks in this group")}
                    </p>
                  )}
                </section>
              ))}
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
