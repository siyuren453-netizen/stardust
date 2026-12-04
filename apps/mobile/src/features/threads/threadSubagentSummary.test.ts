import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  EnvironmentId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2Subagent,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  buildThreadSubagentSummaryByParentKey,
  mergeThreadAllSubagents,
} from "./threadSubagentSummary";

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

  it("merges non-rolled-back multi-turn subagents and deduplicates delegated child threads", () => {
    const envId = EnvironmentId.make("env-1");
    const remoteEnvId = EnvironmentId.make("env-remote");
    const parentId = ThreadId.make("parent-1");
    const oldSub: OrchestrationV2Subagent = {
      id: NodeId.make("sub-turn-1"),
      threadId: parentId,
      runId: RunId.make("run-1"),
      parentNodeId: NodeId.make("msg-1"),
      origin: "provider_native",
      createdBy: "agent",
      driver: ProviderDriverKind.make("claudeAgent"),
      providerInstanceId: ProviderInstanceId.make("claude"),
      providerThreadId: null,
      childThreadId: ThreadId.make("native-child-1"),
      nativeTaskRef: null,
      prompt: "old turn",
      title: "历史轮次子代理",
      model: "claude-opus-4-6",
      status: "completed",
      result: "ok",
      startedAt: DateTime.makeUnsafe("2026-01-01T00:01:00Z"),
      completedAt: DateTime.makeUnsafe("2026-01-01T00:02:00Z"),
      updatedAt: DateTime.makeUnsafe("2026-01-01T00:02:00Z"),
      promptOmitted: false,
      resultOmitted: false,
    };
    const rolledBackSub: OrchestrationV2Subagent = {
      ...oldSub,
      id: NodeId.make("sub-rolled-back"),
      runId: RunId.make("run-rolled-back"),
      childThreadId: null,
      title: "已回滚",
    };

    const nativeChildDup = makeShell({
      id: "native-child-1",
      lineage: {
        parentThreadId: parentId,
        relationshipToParent: "subagent",
        sideChat: false,
        workflowStep: false,
        rootThreadId: parentId,
        depth: 1,
      },
      updatedAt: "2026-01-01T00:02:00Z",
    });
    const remoteDelegatedRunning = makeShell({
      id: "remote-child-1",
      environmentId: remoteEnvId,
      title: "远程委派任务",
      delegatedFrom: { environmentId: envId, threadId: parentId, title: "parent-1" },
      modelSelection: {
        instanceId: ProviderInstanceId.make("codex-remote"),
        model: "gpt-6.2-astra",
      },
      runtime: {
        status: "running",
        activeRunId: RunId.make("r-run"),
        providerInstanceId: ProviderInstanceId.make("codex-remote"),
        providerName: "Codex",
        lastError: null,
        updatedAt: "2026-01-01T00:05:00Z",
      },
      updatedAt: "2026-01-01T00:05:00Z",
    });

    const merged = mergeThreadAllSubagents({
      target: { environmentId: envId, threadId: parentId },
      projection: {
        runs: [
          {
            id: RunId.make("run-1"),
            ordinal: 1,
            status: "completed",
            requestedAt: null,
            startedAt: null,
            completedAt: null,
            assistantMessageId: null,
          } as never,
          {
            id: RunId.make("run-rolled-back"),
            ordinal: 2,
            status: "rolled_back",
            requestedAt: null,
            startedAt: null,
            completedAt: null,
            assistantMessageId: null,
          } as never,
        ],
        subagents: [oldSub, rolledBackSub],
      },
      threads: [nativeChildDup, remoteDelegatedRunning],
    });

    expect(merged.totalCount).toBe(2);
    expect(merged.liveCount).toBe(1);
    expect(merged.subagents[0]?.title).toBe("远程委派任务");
    expect(merged.subagents[0]?.remoteChild).toEqual({
      environmentId: remoteEnvId,
      threadId: ThreadId.make("remote-child-1"),
    });
    expect(merged.subagents[1]?.id).toBe(oldSub.id);
  });
});
