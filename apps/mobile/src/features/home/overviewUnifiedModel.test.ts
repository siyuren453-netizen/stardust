import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildDrawerThreadSummary } from "../layout/workspace/workspace-drawer-model";
import { buildOverviewUnifiedSnapshot } from "./overviewUnifiedModel";

const ENV_ID = EnvironmentId.make("env-1");
const PROJ_ID = ProjectId.make("proj-1");

function makeShell(
  id: string,
  overrides: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell {
  return {
    environmentId: ENV_ID,
    id: ThreadId.make(id),
    projectId: PROJ_ID,
    title: `Task ${id}`,
    modelSelection: { provider: "claudeAgent", model: "claude-opus-4-6" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdAt: "2026-12-09T10:00:00.000Z",
    updatedAt: "2026-12-09T12:00:00.000Z",
    archivedAt: null,
    deletedAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingBackgroundTasks: [],
    source: {
      id: ThreadId.make(id),
      projectId: PROJ_ID,
      title: `Task ${id}`,
      createdAt: "2026-12-09T10:00:00.000Z",
      updatedAt: "2026-12-09T12:00:00.000Z",
      modelSelection: { provider: "claudeAgent", model: "claude-opus-4-6" },
      runtimeMode: "approval-required",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      creationSource: "mobile",
      lineage: { parentThreadId: null, relationshipToParent: null },
      latestVisibleMessage: { text: "Done", createdAt: "2026-12-09T12:00:00.000Z" },
      pendingBackgroundTasks: [],
    },
    runtime: {
      status: "completed",
      providerName: "claudeAgent",
      lastError: null,
      pendingBackgroundTasks: [],
    },
    ...overrides,
  } as unknown as EnvironmentThreadShell;
}

describe("overviewUnifiedModel (List, Board & Drawer count consistency)", () => {
  it("keeps Overview list counts, merged Board counts, and Drawer counts strictly unified", () => {
    const runningMain = makeShell("m-run", {
      runtime: {
        status: "running",
        providerName: "claudeAgent",
        lastError: null,
        pendingBackgroundTasks: [],
      } as unknown as EnvironmentThreadShell["runtime"],
    });
    const runningSubtask = makeShell("s-run", {
      delegatedFrom: {
        environmentId: ENV_ID,
        threadId: ThreadId.make("m-run"),
        title: "Task m-run",
      } as EnvironmentThreadShell["delegatedFrom"],
      runtime: {
        status: "running",
        providerName: "codex",
        lastError: null,
        pendingBackgroundTasks: [],
      } as unknown as EnvironmentThreadShell["runtime"],
    });
    const approvalMain = makeShell("m-wait", {
      hasPendingApprovals: true,
    });
    const completedMain = makeShell("m-done");
    const assistantThread = makeShell("a-1", {
      assistantProfile: { kind: "butler" } as EnvironmentThreadShell["assistantProfile"],
    });

    const threads = [runningMain, runningSubtask, approvalMain, completedMain, assistantThread];
    const snapshot = buildOverviewUnifiedSnapshot(threads);
    const drawer = buildDrawerThreadSummary({
      threads,
      projectByKey: new Map([[`${ENV_ID}:${PROJ_ID}`, { title: "stardust" }]]),
      noProjectLabel: "无项目",
      timeBucketLabels: { today: "今天", yesterday: "昨天", last7Days: "近 7 天", earlier: "更早" },
      filter: "all",
      groupMode: "project",
      query: "",
      nowMs: Date.parse("2026-12-09T13:00:00.000Z"),
    });

    // Main session counts as 1; subtasks attach underneath their parent.
    expect(snapshot.counts).toEqual({
      total: 3,
      waiting: 1,
      running: 1,
      error: 0,
      completed: 1,
      subtaskTotal: 1,
    });
    expect(snapshot.running[0]?.subtasks).toHaveLength(1);
    expect(snapshot.running[0]?.subtasks[0]?.id).toBe(runningSubtask.id);

    // Board & List & Drawer counts match 1:1.
    expect(snapshot.waiting.length).toBe(drawer.approvalCount);
    expect(snapshot.running.length).toBe(drawer.runningCount);
    expect(snapshot.all.length).toBe(drawer.mainThreads.length);
  });

  it("keeps failed sessions and failed subtasks out of the approval group", () => {
    const failed = makeShell("failed");
    const failedRuntime = {
      ...failed.runtime!,
      status: "failed" as const,
      lastError: "Disconnected",
    };
    const root = makeShell("root");
    const failedChild = makeShell("failed-child", {
      runtime: failedRuntime,
      delegatedFrom: { environmentId: ENV_ID, threadId: root.id, title: root.title },
    });
    const waiting = makeShell("approval", { hasPendingApprovals: true });
    const snapshot = buildOverviewUnifiedSnapshot([
      { ...failed, runtime: failedRuntime },
      root,
      failedChild,
      waiting,
    ]);

    expect(snapshot.waiting.map((item) => item.thread.id)).toEqual([waiting.id]);
    expect(snapshot.error.map((item) => item.thread.id)).toEqual([failed.id, root.id]);
    expect(snapshot.counts).toMatchObject({ waiting: 1, error: 2, completed: 0 });
  });
});
