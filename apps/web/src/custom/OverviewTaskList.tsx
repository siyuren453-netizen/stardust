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
import { groupBy as groupRows } from "effect/Array";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { Columns2Icon, BotIcon, PlusIcon } from "lucide-react";
import { use, useState } from "react";
import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
import { ComposerPendingApprovalActions } from "../components/chat/ComposerPendingApprovalActions";
import {
  ALL_HOSTS_VALUE,
  OverviewHostFilter,
  OverviewMetrics,
  OverviewToolbar,
  useOpenOverviewSplit,
} from "./OverviewControls";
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
import {
  type classifyPanoramicThreadStatus,
  formatCanvasTimestamp,
  isWithinTimeRange,
  type PanoramicTimeRange,
  type PanoramicSessionGroupBy,
} from "./panoramicDashboard.logic";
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
  onSplit,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly project: string | undefined;
  readonly hostLabel: string | undefined;
  readonly provider: PanoramicProviderDisplay;
  readonly onSplit: (thread: EnvironmentThreadShell) => void;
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

  const running = status.column === "running";
  const focus = running || status.column === "needs_you";
  const timestamp = thread.latestRun?.completedAt ?? thread.updatedAt;
  const metadata = [project, hostLabel, modelLabel].filter(Boolean).join(" · ");
  return (
    <div
      data-overview-running-card={running ? "" : undefined}
      className={cn(
        "group/row relative flex items-center gap-3 px-3 hover:bg-foreground/3",
        focus ? "min-h-16 flex-wrap gap-y-1 py-2" : "h-[42px]",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "size-[6px] shrink-0 rounded-full",
          running
            ? "bg-(--glimmer-accent)"
            : status.column === "needs_you"
              ? "bg-(--glimmer-warn)"
              : status.column === "error"
                ? "bg-destructive"
                : "bg-foreground/25",
        )}
      />
      <div className={cn("min-w-0 flex-1", focus ? "basis-44" : "flex items-center gap-3")}>
        <button
          type="button"
          onClick={() => void open()}
          className="block min-w-0 max-w-full flex-1 cursor-pointer truncate text-start text-sm font-medium text-foreground after:absolute after:inset-0 hover:underline focus-visible:outline-ring"
        >
          {displayThreadTitle(thread.title)}
        </button>
        <div
          className={cn(
            "min-w-0 items-center gap-2 text-xs text-muted-foreground",
            focus ? "mt-1 flex" : "hidden w-2/5 @xl/overview:flex",
          )}
        >
          {statusLabel ? (
            <span className="shrink-0 font-medium text-foreground">{statusLabel}</span>
          ) : null}
          <span className="truncate">{metadata}</span>
        </div>
        {detail ? (
          <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{detail}</p>
        ) : null}
      </div>
      <div className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
        {running ? (
          <RunningElapsedText
            startedAt={thread.latestRun?.startedAt ?? thread.runtime?.updatedAt ?? thread.updatedAt}
            fallbackNowMs={mountNowMs}
            fallbackLabel={t("Running")}
          />
        ) : (
          <time dateTime={timestamp}>{formatCanvasTimestamp(timestamp, mountNowMs)}</time>
        )}
      </div>
      <div className="relative z-10 ms-auto flex max-w-full flex-wrap items-center gap-1">
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={t("Open in split")}
          title={t("Open in split")}
          onClick={() => onSplit(thread)}
        >
          <Columns2Icon />
        </Button>
        {status.column !== "done" ? (
          <Button size="compact" variant="ghost" onClick={() => void open()}>
            {status.column === "error"
              ? text("View logs")
              : running
                ? text("Enter thread")
                : text("Review")}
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
  const openSplit = useOpenOverviewSplit();
  const [query, setQuery] = useState("");
  const [range, setRange] = useState<PanoramicTimeRange>("all");
  const [groupBy, setGroupBy] = useState<PanoramicSessionGroupBy>("conversation");
  const [host, setHost] = useState(ALL_HOSTS_VALUE);
  const [now, setNow] = useState(() => Date.now());
  const selectedHost = targets.some((target) => target.environmentId === host)
    ? host
    : ALL_HOSTS_VALUE;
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
  const needle = query.trim().toLowerCase();
  const groups = buildOverviewTaskGroups(
    threads.filter((thread) => {
      if (selectedHost !== ALL_HOSTS_VALUE && thread.environmentId !== selectedHost) return false;
      if (!isWithinTimeRange(Date.parse(thread.updatedAt), range, now)) return false;
      if (!needle) return true;
      const provider = providerFor(thread);
      return [
        thread.title,
        projectNames.get(projectKey(thread)),
        provider.displayName,
        provider.modelDisplayName,
        thread.modelSelection.model,
      ].some((label) => label?.toLowerCase().includes(needle));
    }),
  );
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
      id: "needs_you" as const,
      title: text("Needs your attention"),
      rows: groups.needs_you,
    },
    {
      id: "error" as const,
      title: text("Needs a fix"),
      rows: groups.error,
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
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <PageTopBar
        className="border-border bg-(--glimmer-raise)"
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
              size="compact"
              variant="annotation-send"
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
      <OverviewMetrics
        tabs
        counts={{
          total: totalTaskCount,
          running: groups.running.length,
          needsYou: groups.needs_you.length,
          error: groups.error.length,
          done: groups.done.length,
        }}
        value={view}
        onChange={selectView}
      />
      <OverviewToolbar
        query={query}
        onQuery={setQuery}
        groupBy={groupBy}
        onGroupBy={setGroupBy}
        timeRange={range}
        onTimeRange={(value) => {
          setRange(value);
          setNow(Date.now());
        }}
        hostFilter={
          isMultiHost ? (
            <OverviewHostFilter host={selectedHost} onChange={setHost} targets={targets} />
          ) : null
        }
      />
      <div className="@container/overview min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both bg-(--glimmer-desk) tabular-nums">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-5 @3xl/overview:px-8">
          {totalTaskCount === 0 && view === "all" ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              {text("No tasks in this group")}
            </p>
          ) : null}
          {sections
            .filter((section) => (view === "all" ? section.rows.length > 0 : section.id === view))
            .map((section) => {
              const byProject = groupRows(section.rows, ({ thread }) =>
                groupBy === "project" ? projectKey(thread) : "",
              );
              return (
                <section key={section.id}>
                  <h2 className="mb-2 text-sm font-semibold tracking-tight">{section.title}</h2>
                  {section.rows.length === 0 ? (
                    <p className="py-3 text-xs text-muted-foreground">
                      {text("No tasks in this group")}
                    </p>
                  ) : null}
                  <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-(--glimmer-raise) empty:hidden">
                    {Object.entries(byProject).map(([key, rows]) => (
                      <div key={key} className="divide-y divide-border/60">
                        {key ? (
                          <h3 className="bg-foreground/3 px-3 py-1.5 text-xs font-medium text-muted-foreground">
                            {projectNames.get(key) ?? text("No project")}
                          </h3>
                        ) : null}
                        {rows.map(({ thread, status }) => (
                          <OverviewTaskRow
                            key={scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}
                            thread={thread}
                            status={status}
                            provider={providerFor(thread)}
                            onSplit={openSplit}
                            project={key ? undefined : projectNames.get(projectKey(thread))}
                            hostLabel={
                              showHostTag
                                ? (labelById.get(thread.environmentId) ?? thread.environmentId)
                                : undefined
                            }
                          />
                        ))}
                      </div>
                    ))}
                  </div>
                  {section.totalCount !== undefined && section.totalCount > section.rows.length ? (
                    <div className="flex justify-end pt-2">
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
                </section>
              );
            })}
        </div>
      </div>
    </SidebarInset>
  );
}
