import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, ProjectId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";

import {
  classifyPersonalActiveThread,
  collectPersonalActiveThreadKeys,
  filterPersonalActiveThreads,
  isPersonalActiveThread,
  summarizePersonalActiveThreads,
  type ActiveThreadHierarchyInput,
} from "./activeThreadStatus";

function makeRuntime(
  status: NonNullable<ActiveThreadHierarchyInput["runtime"]>["status"],
  lastError: string | null = null,
): NonNullable<ActiveThreadHierarchyInput["runtime"]> {
  return {
    status,
    activeRunId:
      status === "preparing" ||
      status === "queued" ||
      status === "starting" ||
      status === "running" ||
      status === "waiting"
        ? RunId.make("run-active")
        : null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError,
    updatedAt: "2026-11-27T10:01:00.000Z",
  };
}

function makeLatestRun(
  status: NonNullable<ActiveThreadHierarchyInput["latestRun"]>["status"],
): NonNullable<ActiveThreadHierarchyInput["latestRun"]> {
  return {
    runId: RunId.make("run-1"),
    status,
    requestedAt: "2026-11-27T10:00:00.000Z",
    startedAt: "2026-11-27T10:00:01.000Z",
    completedAt: "2026-11-27T10:00:10.000Z",
    assistantMessageId: null,
  };
}

function makeThread(
  overrides: Partial<ActiveThreadHierarchyInput> = {},
): ActiveThreadHierarchyInput {
  return {
    id: ThreadId.make("thread-1"),
    environmentId: EnvironmentId.make("env-local"),
    projectId: ProjectId.make("proj-1"),
    title: "测试会话",
    updatedAt: "2026-11-27T10:00:00.000Z",
    deletedAt: null,
    archivedAt: null,
    settledOverride: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    hasActionableProposedPlan: false,
    interactionMode: "default",
    blockedOnThreadWait: false,
    pendingBackgroundTasks: [],
    latestRun: null,
    runtime: null,
    lineage: {
      relationshipToParent: null,
      parentThreadId: null,
    },
    delegatedFrom: null,
    ...overrides,
  };
}

describe("activeThreadStatus", () => {
  it("excludes deleted and archived threads regardless of runtime or pending flags", () => {
    const deletedThread = makeThread({
      deletedAt: "2026-11-27T10:05:00.000Z",
      hasPendingApprovals: true,
      runtime: makeRuntime("running"),
    });
    const archivedThread = makeThread({
      archivedAt: "2026-11-27T10:05:00.000Z",
      hasPendingUserInput: true,
      runtime: makeRuntime("running"),
    });

    expect(classifyPersonalActiveThread(deletedThread)).toBeNull();
    expect(classifyPersonalActiveThread(archivedThread)).toBeNull();
    expect(isPersonalActiveThread(deletedThread)).toBe(false);
    expect(isPersonalActiveThread(archivedThread)).toBe(false);
  });

  it("classifies all attention states with clear precedence", () => {
    expect(classifyPersonalActiveThread(makeThread({ hasPendingApprovals: true }))).toEqual({
      kind: "attention",
      labelKey: "Needs approval",
    });
    expect(
      classifyPersonalActiveThread(makeThread({ pendingSubagentRequest: "approval" })),
    ).toEqual({
      kind: "attention",
      labelKey: "Needs approval",
    });
    expect(classifyPersonalActiveThread(makeThread({ hasPendingUserInput: true }))).toEqual({
      kind: "attention",
      labelKey: "Needs answer",
    });
    expect(
      classifyPersonalActiveThread(makeThread({ pendingSubagentRequest: "user_input" })),
    ).toEqual({
      kind: "attention",
      labelKey: "Needs answer",
    });
    expect(
      classifyPersonalActiveThread(
        makeThread({
          interactionMode: "plan",
          hasActionableProposedPlan: true,
        }),
      ),
    ).toEqual({
      kind: "attention",
      labelKey: "Plan review",
    });
    expect(
      classifyPersonalActiveThread(
        makeThread({
          interactionMode: "default",
          hasActionableProposedPlan: true,
        }),
      ),
    ).toBeNull();
    expect(classifyPersonalActiveThread(makeThread({ pendingGuestMessageCount: 2 }))).toEqual({
      kind: "attention",
      labelKey: "Pending",
    });
  });

  it("classifies starting, queued, waiting, running, and background task states", () => {
    expect(classifyPersonalActiveThread(makeThread({ runtime: makeRuntime("preparing") }))).toEqual(
      {
        kind: "running",
        labelKey: "Starting",
      },
    );
    expect(classifyPersonalActiveThread(makeThread({ runtime: makeRuntime("starting") }))).toEqual({
      kind: "running",
      labelKey: "Starting",
    });
    expect(classifyPersonalActiveThread(makeThread({ runtime: makeRuntime("queued") }))).toEqual({
      kind: "running",
      labelKey: "Queued",
    });
    expect(classifyPersonalActiveThread(makeThread({ runtime: makeRuntime("waiting") }))).toEqual({
      kind: "running",
      labelKey: "Waiting",
    });
    expect(
      classifyPersonalActiveThread(
        makeThread({
          runtime: makeRuntime("running"),
          blockedOnThreadWait: true,
        }),
      ),
    ).toEqual({
      kind: "running",
      labelKey: "Waiting",
    });
    expect(classifyPersonalActiveThread(makeThread({ runtime: makeRuntime("running") }))).toEqual({
      kind: "running",
      labelKey: "Running",
    });

    expect(
      classifyPersonalActiveThread(
        makeThread({
          pendingBackgroundTasks: [{ taskId: "bg-1", kind: "background_task" }],
        }),
      ),
    ).toEqual({
      kind: "running",
      labelKey: "Background",
    });
    expect(
      classifyPersonalActiveThread(
        makeThread({
          pendingBackgroundTasks: [{ taskId: "cmd-1", kind: "command", awaited: true }],
        }),
      ),
    ).toEqual({
      kind: "running",
      labelKey: "Background",
    });
    expect(
      classifyPersonalActiveThread(
        makeThread({
          pendingBackgroundTasks: [{ taskId: "dev-1", kind: "command" }],
        }),
      ),
    ).toBeNull();
  });

  it("handles settled, cancelled, completed, failed, and connection-error threads accurately", () => {
    expect(
      classifyPersonalActiveThread(
        makeThread({
          settledOverride: "settled",
          latestRun: makeLatestRun("failed"),
          runtime: makeRuntime("failed", "boom"),
        }),
      ),
    ).toBeNull();

    // Active runtime or attention still surfaces even if settledOverride was previously set.
    expect(
      classifyPersonalActiveThread(
        makeThread({
          settledOverride: "settled",
          hasPendingApprovals: true,
        }),
      ),
    ).toEqual({
      kind: "attention",
      labelKey: "Needs approval",
    });

    for (const status of ["interrupted", "cancelled", "rolled_back", "completed"] as const) {
      expect(
        classifyPersonalActiveThread(
          makeThread({
            latestRun: makeLatestRun(status),
            runtime: makeRuntime("idle", "stale error"),
          }),
        ),
      ).toBeNull();
    }

    expect(
      classifyPersonalActiveThread(
        makeThread({
          latestRun: makeLatestRun("failed"),
        }),
      ),
    ).toEqual({
      kind: "error",
      labelKey: "Run failed",
    });

    expect(
      classifyPersonalActiveThread(
        makeThread({
          runtime: makeRuntime("failed"),
        }),
      ),
    ).toEqual({
      kind: "error",
      labelKey: "Run failed",
    });

    expect(
      classifyPersonalActiveThread(
        makeThread({
          runtime: makeRuntime("idle", "socket closed"),
        }),
      ),
    ).toEqual({
      kind: "error",
      labelKey: "Connection error",
    });

    expect(classifyPersonalActiveThread(makeThread())).toBeNull();
  });

  it("summarizes and orders active threads by attention > error > running and recency", () => {
    const olderApproval = makeThread({
      id: ThreadId.make("t-approval-old"),
      updatedAt: "2026-11-27T09:00:00.000Z",
      hasPendingApprovals: true,
    });
    const newerApproval = makeThread({
      id: ThreadId.make("t-approval-new"),
      updatedAt: "2026-11-27T11:00:00.000Z",
      hasPendingUserInput: true,
    });
    const failedThread = makeThread({
      id: ThreadId.make("t-failed"),
      updatedAt: "2026-11-27T10:30:00.000Z",
      latestRun: makeLatestRun("failed"),
    });
    const runningThread = makeThread({
      id: ThreadId.make("t-running"),
      updatedAt: "2026-11-27T10:45:00.000Z",
      runtime: makeRuntime("running"),
    });
    const idleThread = makeThread({
      id: ThreadId.make("t-idle"),
      updatedAt: "2026-11-27T12:00:00.000Z",
    });

    const summary = summarizePersonalActiveThreads([
      runningThread,
      idleThread,
      olderApproval,
      failedThread,
      newerApproval,
    ]);

    expect(summary.totalCount).toBe(4);
    expect(summary.attention).toHaveLength(2);
    expect(summary.error).toHaveLength(1);
    expect(summary.running).toHaveLength(1);
    expect(summary.ordered.map((entry) => entry.thread.id)).toEqual([
      ThreadId.make("t-approval-new"),
      ThreadId.make("t-approval-old"),
      ThreadId.make("t-failed"),
      ThreadId.make("t-running"),
    ]);
  });

  it("preserves idle ancestor chains for active subagents, side chats, and delegated tasks", () => {
    const rootIdle = makeThread({
      id: ThreadId.make("root-idle"),
      title: "父会话（空闲）",
    });
    const middleSubagentIdle = makeThread({
      id: ThreadId.make("sub-mid"),
      lineage: {
        relationshipToParent: "subagent",
        parentThreadId: rootIdle.id,
      },
    });
    const leafSubagentRunning = makeThread({
      id: ThreadId.make("sub-leaf"),
      runtime: makeRuntime("running"),
      lineage: {
        relationshipToParent: "subagent",
        parentThreadId: middleSubagentIdle.id,
      },
    });
    const sideChatHost = makeThread({
      id: ThreadId.make("side-host"),
    });
    const activeSideChat = makeThread({
      id: ThreadId.make("side-chat"),
      hasPendingUserInput: true,
      lineage: {
        relationshipToParent: null,
        parentThreadId: sideChatHost.id,
        sideChat: true,
      },
    });
    const remoteEnv = EnvironmentId.make("env-remote");
    const delegatorParent = makeThread({
      id: ThreadId.make("delegator-parent"),
    });
    const delegatedChild = makeThread({
      id: ThreadId.make("delegated-child"),
      environmentId: remoteEnv,
      runtime: makeRuntime("running"),
      delegatedFrom: {
        environmentId: delegatorParent.environmentId,
        threadId: delegatorParent.id,
      },
    });
    const forkParentIdle = makeThread({
      id: ThreadId.make("fork-parent"),
    });
    const activeFork = makeThread({
      id: ThreadId.make("fork-child"),
      runtime: makeRuntime("running"),
      lineage: {
        relationshipToParent: "fork",
        parentThreadId: forkParentIdle.id,
      },
    });
    const unrelatedIdle = makeThread({
      id: ThreadId.make("unrelated-idle"),
    });

    const filtered = filterPersonalActiveThreads([
      rootIdle,
      middleSubagentIdle,
      leafSubagentRunning,
      sideChatHost,
      activeSideChat,
      delegatorParent,
      delegatedChild,
      forkParentIdle,
      activeFork,
      unrelatedIdle,
    ]);

    expect(filtered.map((thread) => thread.id)).toEqual([
      rootIdle.id,
      middleSubagentIdle.id,
      leafSubagentRunning.id,
      sideChatHost.id,
      activeSideChat.id,
      delegatorParent.id,
      delegatedChild.id,
      activeFork.id,
    ]);
  });

  it("handles cyclic lineage and deleted parents safely", () => {
    const cycleA = makeThread({
      id: ThreadId.make("cycle-a"),
      runtime: makeRuntime("running"),
      lineage: {
        relationshipToParent: "subagent",
        parentThreadId: ThreadId.make("cycle-b"),
      },
    });
    const cycleB = makeThread({
      id: ThreadId.make("cycle-b"),
      lineage: {
        relationshipToParent: "subagent",
        parentThreadId: ThreadId.make("cycle-a"),
      },
    });
    const deletedParent = makeThread({
      id: ThreadId.make("deleted-parent"),
      deletedAt: "2026-11-27T09:00:00.000Z",
    });
    const orphanRunning = makeThread({
      id: ThreadId.make("orphan-running"),
      runtime: makeRuntime("running"),
      lineage: {
        relationshipToParent: "subagent",
        parentThreadId: deletedParent.id,
      },
    });

    const keys = collectPersonalActiveThreadKeys([cycleA, cycleB, deletedParent, orphanRunning]);
    expect(keys.size).toBe(3);
    expect(
      filterPersonalActiveThreads([cycleA, cycleB, deletedParent, orphanRunning]).map(
        (thread) => thread.id,
      ),
    ).toEqual([cycleA.id, cycleB.id, orphanRunning.id]);
  });
});
