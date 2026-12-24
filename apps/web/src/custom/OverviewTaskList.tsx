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
import { BotIcon, PlusIcon } from "lucide-react";
import { use, useState } from "react";
import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
import { ComposerPendingApprovalActions } from "../components/chat/ComposerPendingApprovalActions";
import { AgentStatusMark } from "../components/shell/AgentStatusMark";
import { PageTopBar } from "../components/shell/PageTopBar";
import { WorkspaceList, WorkspaceRow, WorkspaceTag } from "../components/shell/WorkspaceList";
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
import type { PanoramicProviderDisplay } from "./PanoramicFlowCanvas";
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

  return (
    <WorkspaceRow
      icon={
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
      }
      title={
        <button
          type="button"
          onClick={() => void open()}
          className={cn(
            "block max-w-full cursor-pointer truncate text-start text-sm font-medium hover:underline focus-visible:outline-ring",
            status.column === "done" && "after:absolute after:inset-0 hover:after:bg-foreground/3",
          )}
        >
          {displayThreadTitle(thread.title)}
        </button>
      }
      detail={
        <p className="line-clamp-2">
          {statusLabel ? (
            <>
              <span
                className={cn(
                  status.column === "needs_you" && "text-warning-foreground",
                  status.column === "error" && "text-destructive",
                )}
              >
                {statusLabel}
              </span>
              {" · "}
            </>
          ) : null}
          {[project, hostLabel, modelLabel, detail].filter(Boolean).join(" · ")}
        </p>
      }
      actions={
        <>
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
        </>
      }
    />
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
      id: "running" as const,
      title: text("In progress"),
      rows: groups.running,
    },
    {
      id: "done" as const,
      title: text("Recently completed"),
      rows: view === "done" ? groups.done.slice(0, doneVisibleCount) : [],
      totalCount: groups.done.length,
    },
  ];
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <PageTopBar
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
              variant="ghost-muted"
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
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4.5 py-4">
        {sections
          .filter((section) =>
            section.id === "done"
              ? section.totalCount > 0
              : view === "all"
                ? section.rows.length > 0
                : section.id === view && section.rows.length > 0,
          )
          .map((section) => (
            <WorkspaceList
              key={section.id}
              title={view === "all" && section.id !== "done" ? section.title : null}
            >
              {section.id === "done" ? (
                <>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs text-muted-foreground hover:bg-muted/50"
                    onClick={() => selectView(view === "done" ? "all" : "done")}
                  >
                    <span>{text("Recently completed {count}", { count: section.totalCount })}</span>
                    <span aria-hidden>{view === "done" ? "⌄" : "›"}</span>
                  </button>
                  {view === "done" && section.rows.length ? (
                    <>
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
                      {section.totalCount > section.rows.length ? (
                        <div className="flex justify-end px-3.5 py-2">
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
                    </>
                  ) : null}
                </>
              ) : section.rows.length ? (
                <>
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
                </>
              ) : (
                <p className="px-3.5 py-2.5 text-xs text-muted-foreground">
                  {text("No tasks in this group")}
                </p>
              )}
            </WorkspaceList>
          ))}
      </div>
    </SidebarInset>
  );
}
