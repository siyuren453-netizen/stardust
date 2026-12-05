import {
  EnvironmentId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2PendingBackgroundTask,
  type OrchestrationV2Run,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2TurnItem,
  type ServerProvider,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  buildThreadSubagentRows,
  filterNonSubagentBackgroundTasks,
  summarizeThreadSubagentRows,
} from "@t3tools/client-runtime/state/thread-subagent-rows";

const THREAD_ID = ThreadId.make("thread-parent");

const PROVIDERS: ReadonlyArray<ServerProvider> = [
  {
    instanceId: ProviderInstanceId.make("antigravity"),
    driver: ProviderDriverKind.make("antigravity"),
    displayName: "Antigravity",
    models: [
      {
        slug: "gemini-4-neon",
        name: "Gemini 4 Neon",
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Thinking",
              type: "select",
              role: "reasoning",
              options: [
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
                { id: "max", label: "Max" },
              ],
            },
          ],
        },
      },
    ],
  } as unknown as ServerProvider,
  {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    displayName: "Codex",
    models: [
      {
        slug: "gpt-6.2-sol",
        name: "GPT 6.2 Sol",
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select",
              role: "reasoning",
              options: [
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
              ],
            },
          ],
        },
      },
    ],
  } as unknown as ServerProvider,
];

function makeSubagent(
  overrides: Omit<Partial<OrchestrationV2Subagent>, "id"> & { readonly id: string },
): OrchestrationV2Subagent {
  const { id, ...rest } = overrides;
  return {
    id: NodeId.make(id),
    threadId: THREAD_ID,
    runId: RunId.make("run-1"),
    parentNodeId: NodeId.make("node-parent"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make("antigravity"),
    providerInstanceId: ProviderInstanceId.make("antigravity"),
    providerThreadId: null,
    childThreadId: ThreadId.make(`child-${id}`),
    nativeTaskRef: null,
    prompt: "Investigate ChatView layout",
    title: "Worker",
    model: "gemini-4-neon",
    status: "running",
    result: null,
    startedAt: DateTime.makeUnsafe("2026-12-05T08:00:00.000Z"),
    completedAt: null,
    updatedAt: DateTime.makeUnsafe("2026-12-05T08:01:00.000Z"),
    ...rest,
  };
}

function makeShell(
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  return {
    id: ThreadId.make(id),
    projectId: ProjectId.make("proj-1"),
    title: "Child thread",
    providerInstanceId: ProviderInstanceId.make("antigravity"),
    modelSelection: {
      instanceId: ProviderInstanceId.make("antigravity"),
      model: "gemini-4-neon",
      options: [{ id: "reasoningEffort", value: "xhigh" }],
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    lineage: {
      parentThreadId: THREAD_ID,
      rootThreadId: THREAD_ID,
      relationshipToParent: "subagent",
    },
    forkedFrom: null,
    activeProviderThreadId: null,
    latestRunId: null,
    activeRunId: null,
    status: "running",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: DateTime.makeUnsafe("2026-12-05T08:00:00.000Z"),
    updatedAt: DateTime.makeUnsafe("2026-12-05T08:01:00.000Z"),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    ...overrides,
  } as unknown as OrchestrationV2ThreadShell;
}

function makeRun(
  id: string,
  ordinal: number,
  status: OrchestrationV2Run["status"],
  startedAt: string | null = "2026-12-05T08:00:00.000Z",
) {
  return {
    id: RunId.make(id),
    ordinal,
    status,
    startedAt: startedAt ? DateTime.makeUnsafe(startedAt) : null,
  };
}

describe("buildThreadSubagentRows", () => {
  it("resolves model full name, thinking effort, accurate status, and activity for both delegated and native subagents", () => {
    const delegatedChildId = ThreadId.make("child-delegated");
    const waitingChildId = ThreadId.make("child-approval");

    const subagents: ReadonlyArray<OrchestrationV2Subagent> = [
      makeSubagent({
        id: "delegated",
        title: "优化样式",
        origin: "app_owned",
        status: "waiting",
        childThreadId: delegatedChildId,
        model: "gemini-4-neon",
      }),
      makeSubagent({
        id: "needs-approval",
        title: "执行构建脚本",
        origin: "app_owned",
        status: "running",
        childThreadId: waitingChildId,
        driver: ProviderDriverKind.make("codex"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        model: "gpt-6.2-sol",
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-6.2-sol",
          options: [{ id: "reasoningEffort", value: "high" }],
        },
      }),
      makeSubagent({
        id: "native-claude",
        title: "检查引用",
        origin: "provider_native",
        driver: ProviderDriverKind.make("claudeAgent"),
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        childThreadId: null,
        model: "claude-opus-4-6",
        status: "running",
        progress: "正在读 `ChatView.tsx`",
        nativeTaskRef: {
          driver: ProviderDriverKind.make("claudeAgent"),
          nativeId: "native-1",
          strength: "strong",
        },
      }),
    ];

    const childShells: ReadonlyArray<OrchestrationV2ThreadShell> = [
      makeShell(delegatedChildId, {
        title: "优化样式",
        latestVisibleMessage: {
          id: MessageId.make("m1"),
          role: "assistant",
          text: "## 进度\n正在读 **ChatView.tsx** 确认布局",
          updatedAt: DateTime.makeUnsafe("2026-12-05T08:01:00.000Z"),
        },
      }),
      makeShell(waitingChildId, {
        title: "执行构建脚本",
        providerInstanceId: ProviderInstanceId.make("codex"),
        pendingRuntimeRequest: {
          id: RuntimeRequestId.make("req-1"),
          kind: "command",
          createdAt: DateTime.makeUnsafe("2026-12-05T08:01:00.000Z"),
        },
      }),
    ];

    const rows = buildThreadSubagentRows({
      threadId: THREAD_ID,
      subagents,
      runs: [makeRun("run-1", 1, "running")],
      childShells,
      providers: PROVIDERS,
      canOperateThread: true,
      scope: "inline",
    });

    expect(rows.map((row) => row.id)).toEqual([
      NodeId.make("needs-approval"),
      NodeId.make("delegated"),
      NodeId.make("native-claude"),
    ]);

    const approvalRow = rows[0]!;
    expect(approvalRow.statusKind).toBe("needs_user");
    expect(approvalRow.statusLabel).toBe("Needs you");
    expect(approvalRow.modelDisplay).toBe("GPT 6.2 Sol · High");
    expect(approvalRow.activityText).toBe("Waiting for your approval");
    expect(approvalRow.stopMode).toBe("subagent");

    const delegatedRow = rows[1]!;
    // A waiting subagent without a pending user request is actively running, not "Waiting".
    expect(delegatedRow.statusKind).toBe("running");
    expect(delegatedRow.statusLabel).toBe("Running");
    expect(delegatedRow.modelDisplay).toBe("Gemini 4 Neon · Extra High");
    expect(delegatedRow.activityText).toBe("进度 正在读 ChatView.tsx 确认布局");
    expect(delegatedRow.stopMode).toBe("subagent");

    const nativeRow = rows[2]!;
    expect(nativeRow.statusKind).toBe("running");
    expect(nativeRow.modelDisplay).toBe("Claude Opus 4.6");
    expect(nativeRow.activityText).toBe("正在读 ChatView.tsx");
    expect(nativeRow.stopMode).toBe("subagent");

    const summary = summarizeThreadSubagentRows(rows);
    expect(summary).toMatchObject({
      total: 3,
      runningCount: 2,
      needsUserCount: 1,
      failedCount: 0,
    });
  });

  it("keeps settled subagents from the latest turn until the next turn starts, while keeping active ones", () => {
    const subagents: ReadonlyArray<OrchestrationV2Subagent> = [
      makeSubagent({
        id: "done-run1",
        runId: RunId.make("run-1"),
        title: "上一轮已完成",
        status: "completed",
        result: "已移除产物页签",
        completedAt: DateTime.makeUnsafe("2026-12-05T08:02:00.000Z"),
      }),
      makeSubagent({
        id: "failed-run1",
        runId: RunId.make("run-1"),
        title: "上一轮失败",
        status: "failed",
        result: "类型检查报错",
        completedAt: DateTime.makeUnsafe("2026-12-05T08:02:10.000Z"),
      }),
      makeSubagent({
        id: "still-running",
        runId: RunId.make("run-1"),
        title: "后台仍在跑",
        status: "running",
      }),
    ];

    const sameTurnRows = buildThreadSubagentRows({
      threadId: THREAD_ID,
      subagents,
      runs: [makeRun("run-1", 1, "completed")],
      providers: PROVIDERS,
      scope: "inline",
    });
    expect(sameTurnRows.map((row) => [row.id, row.statusKind, row.activityText])).toEqual([
      [NodeId.make("still-running"), "running", null],
      [NodeId.make("failed-run1"), "failed", "类型检查报错"],
      [NodeId.make("done-run1"), "completed", "已移除产物页签"],
    ]);

    // Once turn 2 starts, settled agents from turn 1 clear out while active ones remain visible.
    const nextTurnRows = buildThreadSubagentRows({
      threadId: THREAD_ID,
      subagents,
      runs: [
        makeRun("run-1", 1, "completed"),
        makeRun("run-2", 2, "running", "2026-12-05T08:05:00.000Z"),
      ],
      providers: PROVIDERS,
      scope: "inline",
    });
    expect(nextTurnRows.map((row) => row.id)).toEqual([NodeId.make("still-running")]);

    // In "all" scope (topbar popover & Details -> Subtask tab), all eligible subagents stay listed.
    const allRows = buildThreadSubagentRows({
      threadId: THREAD_ID,
      subagents,
      runs: [
        makeRun("run-1", 1, "completed"),
        makeRun("run-2", 2, "running", "2026-12-05T08:05:00.000Z"),
      ],
      providers: PROVIDERS,
      scope: "all",
    });
    expect(allRows).toHaveLength(3);
  });

  it("synthesizes unmatched pending background subagent tasks and filters them out of legacy background work", () => {
    const tasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask> = [
      {
        taskId: "bg-subagent",
        kind: "subagent",
        description: "后台复核样式",
        providerInstanceId: ProviderInstanceId.make("codex"),
      },
      {
        taskId: "bg-cmd",
        kind: "command",
        description: "vp test",
      },
    ];

    const turnItems: ReadonlyArray<OrchestrationV2TurnItem> = [
      {
        id: TurnItemId.make("item-1"),
        threadId: THREAD_ID,
        runId: RunId.make("run-1"),
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: {
          driver: ProviderDriverKind.make("codex"),
          nativeId: "bg-subagent",
          strength: "strong",
        },
        parentItemId: null,
        ordinal: 1,
        status: "running",
        title: "后台复核样式",
        startedAt: DateTime.makeUnsafe("2026-12-05T08:00:00.000Z"),
        completedAt: null,
        updatedAt: DateTime.makeUnsafe("2026-12-05T08:01:00.000Z"),
        type: "subagent",
        subagentId: NodeId.make("sub-bg"),
        origin: "provider_native",
        driver: ProviderDriverKind.make("codex"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        childThreadId: null,
        prompt: "Review styles",
        progress: "Checking dark mode borders",
        result: null,
      },
    ];

    const rows = buildThreadSubagentRows({
      threadId: THREAD_ID,
      subagents: [],
      turnItems,
      pendingBackgroundTasks: tasks,
      providers: PROVIDERS,
      canOperateThread: true,
      runIsLive: false,
      scope: "inline",
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      title: "后台复核样式",
      statusKind: "running",
      activityText: "Checking dark mode borders",
      stopMode: "background",
    });

    expect(filterNonSubagentBackgroundTasks(tasks).map((task) => task.taskId)).toEqual(["bg-cmd"]);
  });

  it("ignores user messages as live activity and skips boilerplate child task status text", () => {
    const childId = ThreadId.make("child-clean");
    const subagent = makeSubagent({
      id: "clean",
      childThreadId: childId,
      status: "completed",
      result: "Child task ended with status completed",
      completedAt: DateTime.makeUnsafe("2026-12-05T08:02:00.000Z"),
    });
    const shellWithUserOnly = makeShell(childId, {
      status: "completed",
      latestVisibleMessage: {
        id: MessageId.make("m-user"),
        role: "user",
        text: "Please inspect everything",
        updatedAt: DateTime.makeUnsafe("2026-12-05T08:00:00.000Z"),
      },
    });

    const rows = buildThreadSubagentRows({
      threadId: THREAD_ID,
      subagents: [subagent],
      childShells: [shellWithUserOnly],
      providers: PROVIDERS,
      scope: "inline",
    });

    expect(rows[0]?.activityText).toBeNull();
  });
});

// Keep EnvironmentId referenced if tests later extend multi-env lookup.
void EnvironmentId;
