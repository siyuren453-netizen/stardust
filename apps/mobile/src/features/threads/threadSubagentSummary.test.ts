import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { scopedThreadKey } from "../../lib/scopedEntities";
import { buildThreadSubagentSummaryByParentKey } from "./threadSubagentSummary";

function makeShell(
  overrides: Partial<EnvironmentThreadShell> & { id: string },
): EnvironmentThreadShell {
  return {
    environmentId: EnvironmentId.make("env-1"),
    id: ThreadId.make(overrides.id),
    projectId: ProjectId.make("proj-1"),
    title: overrides.id,
    modelSelection: { provider: "codex", instanceId: "codex-1" as never, model: "gpt-5" },
    interactionMode: "default",
    runtimeMode: "full-access",
    branch: null,
    worktreePath: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    archivedAt: null,
    latestTurn: null,
    latestRun: null,
    runtime: undefined,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    blockedOnThreadWait: false,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      sideChat: false,
      workflowStep: false,
      rootThreadId: ThreadId.make(overrides.id),
      depth: 0,
    },
    queuedMessages: [],
    ...overrides,
  } as EnvironmentThreadShell;
}

describe("threadSubagentSummary", () => {
  it("counts delegated and subagent child threads per parent key with running counts", () => {
    const parent = makeShell({ id: "parent-1" });
    const subRunning = makeShell({
      id: "sub-1",
      lineage: {
        parentThreadId: ThreadId.make("parent-1"),
        relationshipToParent: "subagent",
        sideChat: false,
        workflowStep: false,
        rootThreadId: ThreadId.make("parent-1"),
        depth: 1,
      },
      runtime: { status: "running", activeRunId: "run-1" as never },
    });
    const delegatedDone = makeShell({
      id: "sub-2",
      delegatedFrom: {
        environmentId: EnvironmentId.make("env-1"),
        threadId: ThreadId.make("parent-1"),
        title: "parent-1",
      },
    });
    const sideChat = makeShell({
      id: "side-1",
      lineage: {
        parentThreadId: ThreadId.make("parent-1"),
        relationshipToParent: "side_chat",
        sideChat: true,
        workflowStep: false,
        rootThreadId: ThreadId.make("parent-1"),
        depth: 1,
      },
    });

    const summary = buildThreadSubagentSummaryByParentKey([
      parent,
      subRunning,
      delegatedDone,
      sideChat,
    ]);
    expect(summary.get(scopedThreadKey(parent.environmentId, parent.id))).toEqual({
      total: 2,
      running: 1,
    });
  });
});
