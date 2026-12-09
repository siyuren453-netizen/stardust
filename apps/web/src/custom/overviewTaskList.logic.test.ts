import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildOverviewTaskGroups } from "./overviewTaskList.logic";

const ENV_ID = EnvironmentId.make("env-local");
const PROJ_ID = ProjectId.make("proj-1");

function makeThread(
  overrides: Partial<EnvironmentThreadShell> & { readonly id: ThreadId; readonly title: string },
): EnvironmentThreadShell {
  return {
    environmentId: ENV_ID,
    projectId: PROJ_ID,
    providerInstanceId: ProviderInstanceId.make("claudeAgent"),
    modelSelection: {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-opus-4-6",
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: "main",
    worktreePath: null,
    lineage: { relationshipToParent: null, parentThreadId: null, rootThreadId: overrides.id },
    forkedFrom: null,
    linkOrigin: null,
    delegatedFrom: null,
    workflowRun: null,
    activeProviderThreadId: null,
    latestRun: {
      runId: RunId.make("run-1"),
      status: "completed",
      requestedAt: "2026-12-04T07:00:00.000Z",
      startedAt: "2026-12-04T07:01:00.000Z",
      completedAt: "2026-12-04T07:09:00.000Z",
      assistantMessageId: null,
    },
    runtime: null,
    blockedOnThreadWait: false,
    latestUserMessageAt: "2026-12-04T07:00:00.000Z",
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    goal: null,
    itemCount: 4,
    visibleItemCount: 4,
    createdAt: "2026-12-04T07:00:00.000Z",
    updatedAt: "2026-12-04T07:09:00.000Z",
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    pinOrderKey: null,
    activeOrderKey: null,
    pullRequests: [],
    deletedAt: null,
    source: {} as EnvironmentThreadShell["source"],
    ...overrides,
  };
}

describe("buildOverviewTaskGroups", () => {
  it("deduplicates assistant anchor and history threads in recently completed", () => {
    const butlerAnchorId = ThreadId.make("butler-anchor");
    const butlerAnchor = makeThread({
      id: butlerAnchorId,
      title: "常驻管家",
      assistantProfile: { kind: "butler", role: "Butler" },
      latestRun: {
        runId: RunId.make("run-anchor"),
        status: "completed",
        requestedAt: "2026-12-04T07:00:00.000Z",
        startedAt: "2026-12-04T07:01:00.000Z",
        completedAt: "2026-12-04T07:09:00.000Z",
        assistantMessageId: null,
      },
      updatedAt: "2026-12-04T07:09:00.000Z",
    });
    const butlerConversation = makeThread({
      id: ThreadId.make("butler-conv-1"),
      title: "常驻管家",
      assistantConversationOf: butlerAnchorId,
      latestRun: {
        runId: RunId.make("run-conv"),
        status: "completed",
        requestedAt: "2026-12-04T08:00:00.000Z",
        startedAt: "2026-12-04T08:01:00.000Z",
        completedAt: "2026-12-04T08:05:00.000Z",
        assistantMessageId: null,
      },
      updatedAt: "2026-12-04T08:05:00.000Z",
    });
    const normalTask = makeThread({
      id: ThreadId.make("task-1"),
      title: "测试1",
      latestRun: {
        runId: RunId.make("run-normal"),
        status: "completed",
        requestedAt: "2026-12-03T10:00:00.000Z",
        startedAt: "2026-12-03T10:01:00.000Z",
        completedAt: "2026-12-03T10:05:00.000Z",
        assistantMessageId: null,
      },
      updatedAt: "2026-12-03T10:05:00.000Z",
    });

    const result = buildOverviewTaskGroups([butlerAnchor, butlerConversation, normalTask]);

    expect(result.done.map((row) => row.thread.id)).toEqual([
      ThreadId.make("butler-conv-1"),
      ThreadId.make("task-1"),
    ]);
  });

  it("keeps distinct normal threads and separates needs_you, running, error, and done", () => {
    const runningThread = makeThread({
      id: ThreadId.make("run-thread"),
      title: "Running work",
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-live"),
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        providerName: "Claude",
        lastError: null,
        updatedAt: "2026-12-04T09:00:00.000Z",
      },
    });
    const approvalThread = makeThread({
      id: ThreadId.make("approval-thread"),
      title: "Approval needed",
      hasPendingApprovals: true,
    });
    const errorThread = makeThread({
      id: ThreadId.make("error-thread"),
      title: "Failed task",
      latestRun: {
        runId: RunId.make("run-err"),
        status: "failed",
        requestedAt: "2026-12-04T08:00:00.000Z",
        startedAt: "2026-12-04T08:01:00.000Z",
        completedAt: "2026-12-04T08:02:00.000Z",
        assistantMessageId: null,
      },
    });
    const doneA = makeThread({
      id: ThreadId.make("done-a"),
      title: "Same title",
      updatedAt: "2026-12-04T06:00:00.000Z",
    });
    const doneB = makeThread({
      id: ThreadId.make("done-b"),
      title: "Same title",
      updatedAt: "2026-12-04T05:00:00.000Z",
    });

    const result = buildOverviewTaskGroups([
      runningThread,
      approvalThread,
      errorThread,
      doneA,
      doneB,
    ]);

    expect(result.running).toHaveLength(1);
    expect(result.needs_you).toHaveLength(1);
    expect(result.error).toHaveLength(1);
    expect(result.done).toHaveLength(2);
    expect(result.activeProjectCount).toBe(1);
  });
});
