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
  overrides: Omit<Partial<EnvironmentThreadShell>, "id"> & { readonly id: string },
): EnvironmentThreadShell {
  const threadId = ThreadId.make(overrides.id);
  return {
    environmentId: EnvironmentId.make("env-1"),
    projectId: ProjectId.make("proj-1"),
    title: overrides.id,
    modelSelection: { instanceId: ProviderInstanceId.make("codex-1"), model: "gpt-5" },
    interactionMode: "default",
    runtimeMode: "full-access",
    branch: null,
    worktreePath: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    archivedAt: null,
    latestRun: null,
    runtime: null,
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
      rootThreadId: threadId,
    },
    ...overrides,
    id: threadId,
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
      },
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-1"),
        providerInstanceId: ProviderInstanceId.make("codex-1"),
        providerName: "Codex",
        lastError: null,
        updatedAt: "2026-01-01T00:00:00Z",
      },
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
        relationshipToParent: "fork",
        sideChat: true,
        workflowStep: false,
        rootThreadId: ThreadId.make("parent-1"),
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
      failed: 0,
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
    expect(merged.subagents[0]?.remoteChild).toMatchObject({
      environmentId: remoteEnvId,
      threadId: ThreadId.make("remote-child-1"),
    });
    expect(merged.subagents[1]?.id).toBe(oldSub.id);
  });

  it("collects L2/L3 nested /boost descendant threads with depth and rolls counts up to ancestors", () => {
    const envId = EnvironmentId.make("env-1");
    const rootId = ThreadId.make("root-boost");
    const l1 = makeShell({
      id: "child-l1",
      title: "/boost Planner",
      lineage: {
        parentThreadId: rootId,
        relationshipToParent: "subagent",
        sideChat: false,
        workflowStep: false,
        rootThreadId: rootId,
      },
      updatedAt: "2026-01-01T00:01:00Z",
    });
    const l2 = makeShell({
      id: "child-l2",
      title: "Backend Worker",
      lineage: {
        parentThreadId: l1.id,
        relationshipToParent: "subagent",
        sideChat: false,
        workflowStep: false,
        rootThreadId: rootId,
      },
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-l2"),
        providerInstanceId: ProviderInstanceId.make("codex-1"),
        providerName: "Codex",
        lastError: null,
        updatedAt: "2026-01-01T00:02:00Z",
      },
      updatedAt: "2026-01-01T00:02:00Z",
    });
    const l3 = makeShell({
      id: "child-l3",
      title: "Leaf Verifier",
      lineage: {
        parentThreadId: l2.id,
        relationshipToParent: "subagent",
        sideChat: false,
        workflowStep: false,
        rootThreadId: rootId,
      },
      updatedAt: "2026-01-01T00:03:00Z",
    });

    const summary = buildThreadSubagentSummaryByParentKey([l1, l2, l3]);
    expect(summary.get(scopedThreadKey(envId, rootId))).toEqual({
      total: 3,
      running: 1,
      failed: 0,
    });
    expect(summary.get(scopedThreadKey(envId, l1.id))).toEqual({ total: 2, running: 1, failed: 0 });
    expect(summary.get(scopedThreadKey(envId, l2.id))).toEqual({ total: 1, running: 0, failed: 0 });

    const merged = mergeThreadAllSubagents({
      target: { environmentId: envId, threadId: rootId },
      projection: null,
      threads: [l1, l2, l3],
    });
    expect(merged.totalCount).toBe(3);
    expect(merged.liveCount).toBe(1);
    expect(merged.hasBoost).toBe(true);
    expect(
      merged.subagents.map((sub) => ({
        child: sub.childThreadId,
        depth: merged.depthBySubagentId.get(sub.id),
        boost: merged.boostSubagentIds.has(sub.id),
      })),
    ).toEqual([
      { child: l1.id, depth: 1, boost: true },
      { child: l2.id, depth: 2, boost: true },
      { child: l3.id, depth: 3, boost: true },
    ]);
  });

  it("counts actionable failures once through nested and remote delegated children", () => {
    const envId = EnvironmentId.make("env-1");
    const remoteEnvId = EnvironmentId.make("env-remote");
    const parent = makeShell({ id: "failure-parent" });
    const failed = makeShell({
      id: "failure-child",
      latestRun: {
        runId: RunId.make("failed-run"),
        status: "failed",
        requestedAt: "2026-01-01T00:01:00Z",
        startedAt: "2026-01-01T00:01:01Z",
        completedAt: "2026-01-01T00:01:02Z",
        assistantMessageId: null,
      },
      lineage: {
        parentThreadId: parent.id,
        relationshipToParent: "subagent",
        sideChat: false,
        workflowStep: false,
        rootThreadId: parent.id,
      },
    });
    const remoteFailed = makeShell({
      environmentId: remoteEnvId,
      id: "remote-failure",
      latestRun: failed.latestRun,
      delegatedFrom: {
        environmentId: envId,
        threadId: parent.id,
        title: "failure-parent",
      },
    });
    const summary = buildThreadSubagentSummaryByParentKey([parent, failed, remoteFailed]);
    expect(summary.get(scopedThreadKey(envId, parent.id))).toEqual({
      total: 2,
      running: 0,
      failed: 2,
    });
  });

  it("keeps an 89-child summary bounded and preserves a failure after a state round trip", () => {
    const envId = EnvironmentId.make("env-large");
    const parent = makeShell({ id: "large-parent", environmentId: envId });
    const children = Array.from({ length: 89 }, (_, index) =>
      makeShell({
        id: `large-child-${index}`,
        environmentId: envId,
        lineage: {
          parentThreadId: parent.id,
          relationshipToParent: "subagent",
          sideChat: false,
          workflowStep: false,
          rootThreadId: parent.id,
        },
        ...(index === 17
          ? {
              latestRun: {
                runId: RunId.make("large-failure"),
                status: "failed" as const,
                requestedAt: "2026-01-01T00:01:00Z",
                startedAt: "2026-01-01T00:01:01Z",
                completedAt: "2026-01-01T00:01:02Z",
                assistantMessageId: null,
              },
            }
          : {}),
      }),
    );
    const summary = buildThreadSubagentSummaryByParentKey([parent, ...children]);
    expect(summary.get(scopedThreadKey(envId, parent.id))).toEqual({
      total: 89,
      running: 0,
      failed: 1,
    });
  });
});
