import {
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2Subagent,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  subagentStatusOverviewKey,
  summarizeThreadSubagents,
  toSubagentAgentStatus,
} from "./threadSubagentsPopover.logic";

function makeSubagent(
  overrides: Omit<Partial<OrchestrationV2Subagent>, "id"> & { readonly id: string },
): OrchestrationV2Subagent {
  const { id, ...rest } = overrides;
  return {
    id: NodeId.make(id),
    threadId: ThreadId.make("thread-parent"),
    runId: null,
    parentNodeId: NodeId.make("node-parent"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerThreadId: null,
    childThreadId: ThreadId.make(`thread-${id}`),
    nativeTaskRef: null,
    prompt: "Investigate module",
    title: "Worker",
    status: "completed",
    model: "gpt-5.4",
    result: null,
    startedAt: DateTime.makeUnsafe("2026-12-04T08:00:00.000Z"),
    completedAt: DateTime.makeUnsafe("2026-12-04T08:02:00.000Z"),
    updatedAt: DateTime.makeUnsafe("2026-12-04T08:02:00.000Z"),
    ...rest,
  };
}

describe("summarizeThreadSubagents", () => {
  it("counts running/waiting/failed subagents and sorts running first then newest", () => {
    const doneOld = makeSubagent({
      id: "done-old",
      title: "Older worker",
      status: "completed",
      completedAt: DateTime.makeUnsafe("2026-12-04T08:01:00.000Z"),
    });
    const failed = makeSubagent({
      id: "failed",
      title: "Failed worker",
      status: "failed",
      completedAt: DateTime.makeUnsafe("2026-12-04T08:03:00.000Z"),
    });
    const running = makeSubagent({
      id: "running",
      title: "Live worker",
      status: "running",
      completedAt: null,
      startedAt: DateTime.makeUnsafe("2026-12-04T08:05:00.000Z"),
    });
    const doneNew = makeSubagent({
      id: "done-new",
      title: "Newer worker",
      status: "completed",
      completedAt: DateTime.makeUnsafe("2026-12-04T08:04:00.000Z"),
    });

    const summary = summarizeThreadSubagents([doneOld, failed, running, doneNew]);

    expect(summary.total).toBe(4);
    expect(summary.runningCount).toBe(1);
    expect(summary.failedCount).toBe(1);
    expect(summary.firstRunning?.id).toBe(NodeId.make("running"));
    expect(summary.sorted.map((item) => item.id)).toEqual([
      NodeId.make("running"),
      NodeId.make("failed"),
      NodeId.make("done-new"),
      NodeId.make("done-old"),
    ]);
  });

  it("maps subagent statuses to AgentStatusMark and overview copy keys", () => {
    expect(toSubagentAgentStatus("running")).toBe("running");
    expect(toSubagentAgentStatus("pending")).toBe("running");
    expect(toSubagentAgentStatus("waiting")).toBe("waiting");
    expect(toSubagentAgentStatus("failed")).toBe("error");
    expect(toSubagentAgentStatus("completed")).toBe("idle");

    expect(subagentStatusOverviewKey("running")).toBe("Running");
    expect(subagentStatusOverviewKey("completed")).toBe("Completed");
    expect(subagentStatusOverviewKey("failed")).toBe("Run failed");
    expect(subagentStatusOverviewKey("waiting")).toBe("Waiting");
  });
});
