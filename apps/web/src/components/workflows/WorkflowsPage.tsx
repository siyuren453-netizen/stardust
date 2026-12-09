import { workflowReferenceThreadId } from "@t3tools/client-runtime/workflows";
import { EnvironmentId, type WorkflowRunSubject } from "@t3tools/contracts";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { FileCode2Icon } from "lucide-react";
import { lazy, Suspense, useState, type MouseEvent } from "react";

import { type FileContextMenuAction, useFileContextMenu } from "../../fileContextMenu";
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { useWorkflowEnvironmentIds } from "./useWorkflowEnvironmentIds";
import { DirectionAStatusMark } from "../shell/DirectionAStatusMark";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { WorkflowRunsView, WorkflowsEmpty } from "./WorkflowRunsView";
import WorkflowPane from "./WorkflowPane";
import {
  activeWorkflowPaneTab,
  toggleWorkflowPaneTab,
  type WorkflowPaneState,
} from "./workflowPane.logic";

const COPY_PATH = "copy-path";

// The editor brings the code view's highlighter with it, which the run list has no use for.
const WorkflowDefinitionEditor = lazy(() => import("./WorkflowDefinitionEditor"));

export interface WorkflowsSearch extends WorkflowPaneState {
  readonly env?: string;
  readonly run?: string;
  /** Show the definition files instead of the runs: all of them, or `file` in the editor. */
  readonly definitions?: boolean;
  readonly file?: string;
}

export function WorkflowsPage() {
  const search = useSearch({ from: "/_chat/workflows" });
  const navigate = useNavigate();
  const gt = useGT();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const connectedIds = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  const workflowIds = useWorkflowEnvironmentIds();
  // Only servers with workflows on in Labs can be picked; a connected one with them off says so.
  const connected = environments.filter((environment) =>
    workflowIds.includes(environment.environmentId),
  );
  const asked = search.env === undefined ? null : EnvironmentId.make(search.env);
  const turnedOff =
    asked === null
      ? workflowIds.length === 0 && connectedIds.length > 0
      : connectedIds.includes(asked) && !workflowIds.includes(asked);
  // An environment the address names is kept while it is away: its run and file mean nothing on
  // another server.
  const environmentId =
    asked !== null
      ? (connected.find((environment) => environment.environmentId === asked)?.environmentId ??
        null)
      : (connected.find((environment) => environment.environmentId === primaryEnvironmentId)
          ?.environmentId ??
        connected[0]?.environmentId ??
        null);
  const select = (next: WorkflowsSearch) =>
    void navigate({ to: "/workflows", search: next, replace: true });
  // A level of the page, which the browser's Back should step out of again.
  const go = (next: WorkflowsSearch) => void navigate({ to: "/workflows", search: next });
  // Opening a run or file pins the environment it is on, so the same address never means another.
  const pinned = environmentId ?? search.env;
  const env = pinned === undefined ? {} : { env: pinned };
  const away =
    asked !== null && environmentId === null && !turnedOff
      ? (environments.find((environment) => environment.environmentId === asked)?.label ?? asked)
      : null;
  const run = search.run === undefined ? {} : { run: search.run };
  const editing = search.definitions === true || search.file !== undefined;
  // An open file stays open while its environment is away, so a draft in it is not lost.
  const fileEnvironmentId =
    environmentId ?? (search.file === undefined || turnedOff ? null : asked);
  const [fileActions, setFileActions] = useState<HTMLElement | null>(null);
  const definitions = useEnvironmentQuery(
    fileEnvironmentId === null || search.file === undefined
      ? null
      : serverEnvironment.workflowDefinition({ environmentId: fileEnvironmentId, input: {} }),
  );
  const fileMenu = useFileContextMenu(fileEnvironmentId);
  /** What a right click on the open file's name offers: its path, and the editors on that machine. */
  const showFileMenu = (event: MouseEvent) => {
    const api = readLocalApi();
    const directory = definitions.data?.directory;
    if (api === undefined || directory === undefined || search.file === undefined) return;
    event.preventDefault();
    const path = `${directory}/${search.file}`;
    const target = { environmentId: fileEnvironmentId, filePath: path, workspaceRoot: undefined };
    void api.contextMenu
      .show([{ id: COPY_PATH, label: gt("Copy path") }, ...fileMenu.buildItems(target)], {
        x: event.clientX,
        y: event.clientY,
      })
      .then((picked) => {
        if (picked === null) return;
        if (picked === COPY_PATH) return void navigator.clipboard.writeText(path);
        return fileMenu.activate(picked as FileContextMenuAction, target);
      });
  };
  // The run stays in the address, so the breadcrumb back to the runs reopens it.
  const openDefinitions = (file: string | null) =>
    go({ ...env, ...run, definitions: true, ...(file === null ? {} : { file }) });
  // What is open beside the run, which belongs to the run: picking another one closes it.
  const pane: WorkflowPaneState =
    environmentId === null || editing || search.pane === undefined
      ? {}
      : search.tab === undefined
        ? { pane: search.pane }
        : { pane: search.pane, tab: search.tab };
  const paneOpen = pane.pane !== undefined;
  const shownTab = activeWorkflowPaneTab(pane);
  // Opening something pins the run it is from, so the address keeps naming the run it belongs to.
  // A tab of another run's starts a pane of that run's own.
  const togglePane = (runId: string, tab: Parameters<typeof toggleWorkflowPaneTab>[1]) =>
    select({
      ...env,
      run: runId,
      ...toggleWorkflowPaneTab(runId === search.run ? pane : {}, tab),
    });

  const updateServerSettings = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
  });
  const [enabling, setEnabling] = useState(false);
  const enableTargetEnvironmentId = asked ?? primaryEnvironmentId ?? connectedIds[0] ?? null;
  const activeHostEnv = environments.find(
    (item) => item.environmentId === (environmentId ?? enableTargetEnvironmentId),
  );
  const hostDisplayLabel = activeHostEnv
    ? activeHostEnv.entry.target._tag === "PrimaryConnectionTarget"
      ? gt("Local")
      : activeHostEnv.label
    : gt("Local");

  const handleEnableWorkflows = async () => {
    if (!enableTargetEnvironmentId || enabling) return;
    setEnabling(true);
    await updateServerSettings({
      environmentId: enableTargetEnvironmentId,
      input: { patch: { workflowsEnabled: true } },
    });
    setEnabling(false);
  };

  return (
    <SidebarInset className="overscroll-y-none">
      <div className="a-page-shell">
        <div className="flex min-h-0 min-w-0 flex-1">
          {/* Below md there is room for one thing, and an open pane is that thing. */}
          <div
            className={cn(
              "min-h-0 min-w-0 flex-1 flex-col bg-(--a-bg-surface)",
              paneOpen ? "hidden md:flex" : "flex",
            )}
          >
            <div className="a-chat-head">
              <div className="a-chat-title-wrap">
                {editing ? (
                  <button
                    type="button"
                    onClick={() => go({ ...env, ...run })}
                    className="a-chat-title cursor-pointer hover:underline"
                  >
                    <T>Workflows</T>
                  </button>
                ) : (
                  <h1 className="a-chat-title">
                    <T>Workflows</T>
                  </h1>
                )}
                <span className="a-chat-meta">
                  <span>{hostDisplayLabel}</span>
                  {editing ? (
                    <>
                      <span className="a-chat-meta-sep" aria-hidden="true">
                        /
                      </span>
                      <span onContextMenu={showFileMenu}>
                        {search.file ?? <T context="workflow definition files">Definitions</T>}
                      </span>
                    </>
                  ) : null}
                </span>
              </div>

              <div className="a-bot-head-actions">
                {(connected.length > 1 && environmentId !== null) ||
                ((away !== null || turnedOff) && connected.length > 0) ? (
                  <Select
                    value={environmentId ?? asked}
                    onValueChange={(value) => {
                      if (value !== null) select({ env: value });
                    }}
                  >
                    <SelectTrigger
                      size="sm"
                      aria-label={gt("Environment", { $context: "a T3 Code server to pick" })}
                    >
                      <SelectValue>
                        {away ??
                          (turnedOff
                            ? environments.find(
                                (environment) => environment.environmentId === asked,
                              )?.label
                            : undefined) ??
                          connected.find(
                            (environment) => environment.environmentId === environmentId,
                          )?.label ??
                          environmentId}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {connected.map((environment) => (
                        <SelectItem
                          key={environment.environmentId}
                          value={environment.environmentId}
                        >
                          {environment.label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                ) : null}
                {search.file === undefined ? null : (
                  <div ref={setFileActions} className="flex shrink-0 items-center gap-2" />
                )}
                {environmentId === null || editing ? null : (
                  <Button size="sm" variant="outline" onClick={() => openDefinitions(null)}>
                    <FileCode2Icon />
                    <T context="workflow definition files">Definitions</T>
                  </Button>
                )}
              </div>
            </div>

            {editing && fileEnvironmentId !== null ? (
              <Suspense
                fallback={
                  <p className="p-6 text-sm text-muted-foreground" role="status">
                    <T>Loading the editor…</T>
                  </p>
                }
              >
                <WorkflowDefinitionEditor
                  key={fileEnvironmentId}
                  environmentId={fileEnvironmentId}
                  file={search.file ?? null}
                  away={away}
                  onOpen={openDefinitions}
                  actions={fileActions}
                />
              </Suspense>
            ) : away !== null ? (
              <WorkflowsEmpty
                title={gt("{name} is not connected", { name: away })}
                description={gt(
                  "Its workflows show again when it reconnects. Pick another environment to see its runs.",
                )}
              />
            ) : turnedOff ? (
              <section className="a-wf-center" aria-label={gt("Enable workflows")}>
                <div className="a-wf-card">
                  <div className="a-wf-head">
                    <span className="a-wf-icon" aria-hidden="true">
                      <svg
                        width="20"
                        height="20"
                        viewBox="0 0 20 20"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <rect x="2.5" y="3" width="5.5" height="4.8" rx="1.4" />
                        <rect x="12" y="12.2" width="5.5" height="4.8" rx="1.4" />
                        <rect x="12" y="3" width="5.5" height="4.8" rx="1.4" />
                        <path d="M8 5.4h4M5.2 7.8v6.8H12" />
                      </svg>
                    </span>
                    <h2 className="a-wf-title">{gt("Workflows are off")}</h2>
                  </div>

                  <p className="a-wf-desc">
                    {gt(
                      "When enabled, chain multiple agents across stages on this computer to run parallel subtasks and collect results.",
                    )}
                  </p>

                  <ul className="a-wf-points">
                    <li>
                      <DirectionAStatusMark status="done" size={13} />
                      <span>
                        {gt(
                          "Split multi-file reviews and multi-module edits into parallel subtasks",
                        )}
                      </span>
                    </li>
                    <li>
                      <DirectionAStatusMark status="done" size={13} />
                      <span>
                        {gt("Hand off outputs automatically between stages without copy-pasting")}
                      </span>
                    </li>
                    <li>
                      <DirectionAStatusMark status="done" size={13} />
                      <span>{gt("Turn off anytime in Settings → Labs")}</span>
                    </li>
                  </ul>

                  <div className="a-wf-actions">
                    <button
                      type="button"
                      className="a-btn-primary"
                      disabled={!enableTargetEnvironmentId || enabling}
                      onClick={() => void handleEnableWorkflows()}
                    >
                      {gt("Enable workflows")}
                    </button>
                    <Link to="/settings/labs" className="a-btn-secondary">
                      {gt("Labs settings")}
                    </Link>
                  </div>
                </div>
              </section>
            ) : environmentId === null ? (
              <WorkflowsEmpty
                title={gt("No environment connected")}
                description={gt("Connect an environment to see its workflow runs.")}
              />
            ) : (
              <WorkflowRunsView
                key={environmentId}
                onOpenDefinitions={() => openDefinitions(null)}
                environmentId={environmentId}
                selectedRunId={search.run ?? null}
                paneOpen={paneOpen}
                shownTab={shownTab}
                onSelect={(runId) => select({ ...env, ...(runId === null ? {} : { run: runId }) })}
                onOpenThread={(runId, thread) =>
                  togglePane(runId, {
                    thread: thread.threadId,
                    ...(thread.environmentId === null ? {} : { env: thread.environmentId }),
                  })
                }
                onOpenReference={(runId, reference: WorkflowRunSubject) => {
                  // A thread opens as an agent's does, as its transcript.
                  const threadId = workflowReferenceThreadId(reference);
                  togglePane(
                    runId,
                    threadId === null
                      ? { kind: reference.kind, key: reference.key }
                      : { thread: threadId },
                  );
                }}
              />
            )}
          </div>
          {environmentId === null || !paneOpen ? null : (
            <aside
              aria-label={gt("Beside the run")}
              className="min-h-0 w-full shrink-0 bg-background md:w-1/2 md:max-w-2xl md:border-s"
            >
              <WorkflowPane
                environmentId={environmentId}
                runId={search.run ?? null}
                state={pane}
                onChange={(next) => select({ ...env, ...run, ...next })}
              />
            </aside>
          )}
        </div>
      </div>
    </SidebarInset>
  );
}
