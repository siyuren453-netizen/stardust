import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { describe, expect, it } from "vite-plus/test";
import { makeThreadFixture } from "../../test-fixtures";
import { summarizeThreadSubagents } from "./threadSubagentCounts";

const ENV_ID = EnvironmentId.make("environment-test");

function keyOf(id: string): string {
  return scopedThreadKey(scopeThreadRef(ENV_ID, ThreadId.make(id)));
}

describe("summarizeThreadSubagents", () => {
  it("counts direct, nested, and delegated subagents including running vs completed", () => {
    const parent = makeThreadFixture({ id: ThreadId.make("parent") });
    const runningChild = makeThreadFixture({
      id: ThreadId.make("child-running"),
      lineage: {
        rootThreadId: parent.id,
        parentThreadId: parent.id,
        relationshipToParent: "subagent",
      },
      runtime: {
        status: "running",
        activeRunId: null,
        providerInstanceId: parent.providerInstanceId,
        providerName: "Codex",
        lastError: null,
        updatedAt: "2026-01-01T00:00:00.000Z",
        activityStartedAt: "2026-01-01T00:00:00.000Z",
      },
    });
    const completedChild = makeThreadFixture({
      id: ThreadId.make("child-done"),
      lineage: {
        rootThreadId: parent.id,
        parentThreadId: parent.id,
        relationshipToParent: "subagent",
      },
    });
    const nestedRunningChild = makeThreadFixture({
      id: ThreadId.make("child-nested"),
      lineage: {
        rootThreadId: parent.id,
        parentThreadId: completedChild.id,
        relationshipToParent: "subagent",
      },
      runtime: {
        status: "preparing",
        activeRunId: null,
        providerInstanceId: parent.providerInstanceId,
        providerName: "Codex",
        lastError: null,
        updatedAt: "2026-01-01T00:00:00.000Z",
        activityStartedAt: "2026-01-01T00:00:00.000Z",
      },
    });
    const delegatedChild = makeThreadFixture({
      id: ThreadId.make("child-delegated"),
      delegatedFrom: {
        environmentId: ENV_ID,
        threadId: parent.id,
        title: "Parent",
      },
    });
    const archivedChild = makeThreadFixture({
      id: ThreadId.make("child-archived"),
      archivedAt: "2026-01-02T00:00:00.000Z",
      lineage: {
        rootThreadId: parent.id,
        parentThreadId: parent.id,
        relationshipToParent: "subagent",
      },
    });

    const summary = summarizeThreadSubagents([
      parent,
      runningChild,
      completedChild,
      nestedRunningChild,
      delegatedChild,
      archivedChild,
    ]);

    expect(summary.get(keyOf("parent"))).toEqual({ total: 4, running: 2, failed: 0 });
    expect(summary.get(keyOf("child-done"))).toEqual({ total: 1, running: 1, failed: 0 });
  });

  it("includes unmaterialized subagent background tasks without double counting materialized child threads", () => {
    const runningChildId = ThreadId.make("child-1");
    const parent = makeThreadFixture({
      id: ThreadId.make("parent-tasks"),
      pendingBackgroundTasks: [
        { kind: "subagent", taskId: "t-materialized", childThreadId: runningChildId },
        { kind: "subagent", taskId: "t-pending-only" },
        { kind: "command", taskId: "cmd-ignore" },
      ],
    });
    const child = makeThreadFixture({
      id: runningChildId,
      lineage: {
        rootThreadId: parent.id,
        parentThreadId: parent.id,
        relationshipToParent: "subagent",
      },
      runtime: {
        status: "running",
        activeRunId: null,
        providerInstanceId: parent.providerInstanceId,
        providerName: "Codex",
        lastError: null,
        updatedAt: "2026-01-01T00:00:00.000Z",
        activityStartedAt: "2026-01-01T00:00:00.000Z",
      },
    });

    const summary = summarizeThreadSubagents([parent, child]);
    expect(summary.get(keyOf("parent-tasks"))).toEqual({ total: 2, running: 2, failed: 0 });
  });

  it("ignores forks and terminates safely on cyclic lineage", () => {
    const aId = ThreadId.make("cycle-a");
    const bId = ThreadId.make("cycle-b");
    const forkChild = makeThreadFixture({
      id: ThreadId.make("fork-child"),
      lineage: {
        rootThreadId: aId,
        parentThreadId: aId,
        relationshipToParent: "fork",
      },
    });
    const cycleA = makeThreadFixture({
      id: aId,
      lineage: {
        rootThreadId: aId,
        parentThreadId: bId,
        relationshipToParent: "subagent",
      },
    });
    const cycleB = makeThreadFixture({
      id: bId,
      lineage: {
        rootThreadId: aId,
        parentThreadId: aId,
        relationshipToParent: "subagent",
      },
    });

    const summary = summarizeThreadSubagents([forkChild, cycleA, cycleB]);
    expect(summary.get(keyOf("cycle-a"))).toEqual({ total: 1, running: 0, failed: 0 });
    expect(summary.get(keyOf("cycle-b"))).toEqual({ total: 1, running: 0, failed: 0 });
  });

  it("counts a read but unresolved child failure for its parent", () => {
    const parent = makeThreadFixture({ id: ThreadId.make("failed-parent") });
    const child = makeThreadFixture({
      id: ThreadId.make("failed-child"),
      lineage: {
        rootThreadId: parent.id,
        parentThreadId: parent.id,
        relationshipToParent: "subagent",
      },
      lastVisitedAt: "2026-01-01T00:02:00.000Z",
      latestRun: {
        runId: "failed-run" as never,
        status: "failed",
        requestedAt: "2026-01-01T00:01:00.000Z",
        startedAt: "2026-01-01T00:01:01.000Z",
        completedAt: "2026-01-01T00:01:02.000Z",
        assistantMessageId: null,
      },
      runtime: null,
    });
    expect(summarizeThreadSubagents([parent, child]).get(keyOf("failed-parent"))).toEqual({
      total: 1,
      running: 0,
      failed: 1,
    });
  });
});
