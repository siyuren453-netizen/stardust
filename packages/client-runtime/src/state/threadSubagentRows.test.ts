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
  type ServerSettings,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import type { MFunctionType } from "gt-i18n/types";
import { describe, expect, it } from "vite-plus/test";

import {
  buildThreadSubagentRows,
  filterNonSubagentBackgroundTasks,
  selectEligibleThreadSubagents,
  summarizeThreadSubagentRows,
} from "./threadSubagentRows.ts";

const THREAD_ID = ThreadId.make("thread-parent");

const PROVIDERS: ReadonlyArray<ServerProvider> = [
  {
    instanceId: ProviderInstanceId.make("antigravity"),
    driver: ProviderDriverKind.make("antigravity"),
    displayName: "Antigravity",
    enabled: true,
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
    enabled: true,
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
    prompt: "Inspect mobile layout",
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

describe("threadSubagentRows", () => {
  it("derives model display, effort, status priority, stop mode, and activity across subagent kinds", () => {
    const runningChild = ThreadId.make("child-running");
    const questionChild = ThreadId.make("child-question");

    const rows = buildThreadSubagentRows({
      threadId: THREAD_ID,
      subagents: [
        makeSubagent({
          id: "running",
          title: "整理移动端样式",
          childThreadId: runningChild,
          status: "waiting",
          startedAt: DateTime.makeUnsafe("2026-12-05T08:00:10.000Z"),
        }),
        makeSubagent({
          id: "question",
          title: "确认配色方案",
          childThreadId: questionChild,
          driver: ProviderDriverKind.make("codex"),
          providerInstanceId: ProviderInstanceId.make("codex"),
          model: "gpt-6.2-sol",
          modelSelection: {
            instanceId: ProviderInstanceId.make("codex"),
            model: "gpt-6.2-sol",
            options: [{ id: "reasoningEffort", value: "high" }],
          },
          status: "running",
          startedAt: DateTime.makeUnsafe("2026-12-05T08:00:20.000Z"),
        }),
        makeSubagent({
          id: "workflow",
          title: "并行审查",
          origin: "provider_native",
          driver: ProviderDriverKind.make("claudeAgent"),
          providerInstanceId: ProviderInstanceId.make("claudeAgent"),
          childThreadId: null,
          model: "claude-opus-4-6",
          status: "running",
          startedAt: DateTime.makeUnsafe("2026-12-05T08:00:05.000Z"),
          workflow: {
            name: "代码审查流程",
            agents: [
              {
                id: "w-1",
                label: "核对边界条件",
                prompt: "Check edge cases",
                state: "running",
              },
            ],
          } as unknown as OrchestrationV2Subagent["workflow"],
        }),
      ],
      runs: [makeRun("run-1", 1, "running")],
      childShells: [
        makeShell(runningChild, {
          latestVisibleMessage: {
            id: MessageId.make("m-1"),
            role: "assistant",
            text: "正在检查 **ThreadDetailScreen.tsx** 底部空间",
            updatedAt: DateTime.makeUnsafe("2026-12-05T08:01:00.000Z"),
          },
        }),
        makeShell(questionChild, {
          providerInstanceId: ProviderInstanceId.make("codex"),
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("req-q"),
            kind: "user_input",
            blocking: true,
            createdAt: DateTime.makeUnsafe("2026-12-05T08:01:00.000Z"),
          },
        }),
      ],
      providers: PROVIDERS,
      canOperateThread: true,
      canOperateWorkflow: true,
      scope: "inline",
    });

    // needs_user ranks first; active rows keep start-time ordering.
    expect(rows.map((row) => row.id)).toEqual([
      NodeId.make("question"),
      NodeId.make("workflow"),
      NodeId.make("running"),
    ]);

    expect(rows[0]).toMatchObject({
      statusKind: "needs_user",
      statusLabel: "Needs you",
      modelDisplay: "GPT 6.2 Sol · High",
      activityText: "Waiting for your answer",
      stopMode: "subagent",
    });
    expect(rows[1]).toMatchObject({
      title: "代码审查流程",
      statusKind: "running",
      activityText: "核对边界条件",
      stopMode: "workflow",
    });
    expect(rows[2]).toMatchObject({
      statusKind: "running",
      modelDisplay: "Gemini 4 Neon · Extra High",
      activityText: "正在检查 ThreadDetailScreen.tsx 底部空间",
      stopMode: "subagent",
    });

    expect(summarizeThreadSubagentRows(rows)).toMatchObject({
      total: 3,
      runningCount: 2,
      needsUserCount: 1,
      failedCount: 0,
      firstActive: rows[0],
    });
  });

  it("freezes a finished delegation while its parent runs and ignores an idle native shell", () => {
    const finished = DateTime.makeUnsafe("2026-12-05T08:02:00.000Z");
    const rows = buildThreadSubagentRows({
      threadId: THREAD_ID,
      subagents: [
        makeSubagent({ id: "owned" }),
        makeSubagent({ id: "native", origin: "provider_native" }),
        makeSubagent({ id: "finished-native", origin: "provider_native" }),
        makeSubagent({ id: "resumed", status: "completed", completedAt: finished }),
        makeSubagent({
          id: "reported",
          origin: "provider_native",
          status: "idle",
          updatedAt: finished,
        }),
      ],
      runs: [makeRun("run-1", 1, "running")],
      childShells: [
        ...["owned", "native"].map((id) =>
          makeShell(`child-${id}`, { status: "idle", latestRunCompletedAt: finished }),
        ),
        makeShell("child-finished-native", {
          status: "completed",
          latestRunId: RunId.make("child-run"),
          latestRunCompletedAt: finished,
        }),
        makeShell("child-reported", {
          activityRunStatus: "running",
          activityRunStartedAt: DateTime.makeUnsafe("2026-12-05T08:00:00.000Z"),
        }),
        makeShell("child-resumed", {
          activityRunStatus: "running",
          activityRunStartedAt: DateTime.makeUnsafe("2026-12-05T08:03:00.000Z"),
        }),
      ],
      providers: PROVIDERS,
      scope: "inline",
    });
    for (const id of ["owned", "reported", "finished-native"]) {
      expect(rows.find((row) => row.id === id)).toMatchObject({
        statusKind: "completed",
        elapsedAgent: { completedAt: DateTime.formatIso(finished) },
      });
    }
    expect(rows.find((row) => row.id === "resumed")?.statusKind).toBe("running");
    expect(rows.find((row) => row.id === "native")).toMatchObject({
      statusKind: "running",
      elapsedAgent: { completedAt: null },
    });
  });

  it("filters rolled-back runs, retains settled rows only for the latest turn in inline scope, and deduplicates by child thread", () => {
    const sharedChild = ThreadId.make("child-shared");
    const subagents: ReadonlyArray<OrchestrationV2Subagent> = [
      makeSubagent({
        id: "rolled-back",
        runId: RunId.make("run-0"),
        title: "已回滚",
        status: "completed",
      }),
      makeSubagent({
        id: "old-settled",
        runId: RunId.make("run-1"),
        childThreadId: sharedChild,
        title: "第一次委派",
        status: "completed",
        result: "旧结果",
        updatedAt: DateTime.makeUnsafe("2026-12-05T08:01:00.000Z"),
        completedAt: DateTime.makeUnsafe("2026-12-05T08:01:00.000Z"),
      }),
      makeSubagent({
        id: "follow-up-active",
        runId: RunId.make("run-1"),
        childThreadId: sharedChild,
        title: "续跑任务",
        status: "running",
        progress: "继续核对测试",
        updatedAt: DateTime.makeUnsafe("2026-12-05T08:02:00.000Z"),
      }),
      makeSubagent({
        id: "stopped-turn-1",
        runId: RunId.make("run-1"),
        title: "已手动停止",
        status: "cancelled",
        completedAt: DateTime.makeUnsafe("2026-12-05T08:02:30.000Z"),
      }),
    ];

    const runs = [
      makeRun("run-0", 0, "rolled_back", "2026-12-05T07:55:00.000Z"),
      makeRun("run-1", 1, "completed", "2026-12-05T08:00:00.000Z"),
    ];
    expect(selectEligibleThreadSubagents(subagents, runs).map((item) => item.id)).toEqual([
      NodeId.make("old-settled"),
      NodeId.make("follow-up-active"),
      NodeId.make("stopped-turn-1"),
    ]);

    const sameTurnRows = buildThreadSubagentRows({
      threadId: THREAD_ID,
      subagents,
      runs,
      providers: PROVIDERS,
      scope: "inline",
    });
    expect(sameTurnRows.map((row) => [row.id, row.statusKind])).toEqual([
      [NodeId.make("follow-up-active"), "running"],
      [NodeId.make("stopped-turn-1"), "stopped"],
    ]);

    const nextTurnRows = buildThreadSubagentRows({
      threadId: THREAD_ID,
      subagents,
      runs: [...runs, makeRun("run-2", 2, "running", "2026-12-05T08:05:00.000Z")],
      providers: PROVIDERS,
      scope: "inline",
    });
    expect(nextTurnRows.map((row) => row.id)).toEqual([NodeId.make("follow-up-active")]);

    const allScopeRows = buildThreadSubagentRows({
      threadId: THREAD_ID,
      subagents,
      runs: [...runs, makeRun("run-2", 2, "running", "2026-12-05T08:05:00.000Z")],
      providers: PROVIDERS,
      scope: "all",
    });
    expect(allScopeRows.map((row) => row.id)).toEqual([
      NodeId.make("follow-up-active"),
      NodeId.make("stopped-turn-1"),
    ]);
  });

  it("supports custom model label formatter, message resolver, ACP settings branding, and pending background task synthesis", () => {
    const acpProvider = {
      instanceId: ProviderInstanceId.make("acp-devin"),
      driver: ProviderDriverKind.make("acpRegistry"),
      displayName: "Devin",
      enabled: true,
      iconUrl: "https://example.invalid/default.svg",
      models: [{ slug: "swe-2", name: "SWE-2" }],
    } as unknown as ServerProvider;
    const settings = {
      providerInstances: {
        "acp-devin": {
          driver: "acpRegistry",
          enabled: true,
          config: {
            agentId: "devin-cli",
            registryIconUrl: "https://example.invalid/custom.svg",
          },
        },
      },
      projectSettingsOverrides: {},
    } as unknown as Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">;

    const resolveZh = ((message: string) => {
      if (message.includes("Running")) return "运行中";
      if (message.includes("Subagent")) return "子智能体";
      return message;
    }) as MFunctionType;

    const tasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask> = [
      {
        taskId: "bg-sub-1",
        kind: "subagent",
        description: "后台检查",
        providerInstanceId: ProviderInstanceId.make("acp-devin"),
      },
      {
        taskId: "bg-cmd-1",
        kind: "command",
        description: "vp test",
      },
    ];
    const turnItems: ReadonlyArray<OrchestrationV2TurnItem> = [
      {
        id: TurnItemId.make("item-bg"),
        threadId: THREAD_ID,
        runId: RunId.make("run-1"),
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: {
          driver: ProviderDriverKind.make("acpRegistry"),
          nativeId: "bg-sub-1",
          strength: "strong",
        },
        parentItemId: null,
        ordinal: 1,
        status: "running",
        title: "后台检查",
        startedAt: DateTime.makeUnsafe("2026-12-05T08:00:00.000Z"),
        completedAt: null,
        updatedAt: DateTime.makeUnsafe("2026-12-05T08:01:00.000Z"),
        type: "subagent",
        subagentId: NodeId.make("sub-bg-1"),
        origin: "provider_native",
        driver: ProviderDriverKind.make("acpRegistry"),
        providerInstanceId: ProviderInstanceId.make("acp-devin"),
        childThreadId: null,
        prompt: "Background check",
        progress: "Scanning files",
        result: null,
      },
    ];

    const rows = buildThreadSubagentRows({
      threadId: THREAD_ID,
      subagents: [
        makeSubagent({
          id: "acp-worker",
          title: null,
          prompt: "",
          childThreadId: null,
          driver: ProviderDriverKind.make("acpRegistry"),
          providerInstanceId: ProviderInstanceId.make("acp-devin"),
          model: "swe-2",
        }),
      ],
      turnItems,
      pendingBackgroundTasks: tasks,
      providers: [acpProvider],
      serverSettings: settings,
      canOperateThread: true,
      runIsLive: false,
      scope: "inline",
      resolveMessages: resolveZh,
      formatModelLabel: ({ modelLabel }) => `Mobile ${modelLabel}`,
    });

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      id: NodeId.make("acp-worker"),
      title: "子智能体",
      modelLabel: "Mobile SWE-2",
      modelDisplay: "Mobile SWE-2",
      providerIconUrl: "https://example.invalid/custom.svg",
      acpRegistryAgentId: "devin-cli",
      statusLabel: "运行中",
    });
    expect(rows[1]).toMatchObject({
      id: "pending:bg-sub-1",
      title: "后台检查",
      providerIconUrl: "https://example.invalid/custom.svg",
      acpRegistryAgentId: "devin-cli",
      statusLabel: "运行中",
      stopMode: "background",
    });

    expect(filterNonSubagentBackgroundTasks(tasks).map((task) => task.taskId)).toEqual([
      "bg-cmd-1",
    ]);
  });

  it("reads remote environment providers when remoteChild targets another environment", () => {
    const remoteEnv = EnvironmentId.make("env-remote");
    const remoteProviders: ReadonlyArray<ServerProvider> = [
      {
        instanceId: ProviderInstanceId.make("remote-codex"),
        driver: ProviderDriverKind.make("codex"),
        displayName: "Remote Codex",
        enabled: true,
        models: [{ slug: "gpt-6.2-astra", name: "GPT 6.2 Astra" }],
      } as unknown as ServerProvider,
    ];

    const rows = buildThreadSubagentRows({
      threadId: THREAD_ID,
      subagents: [
        makeSubagent({
          id: "remote-1",
          title: "远端构建",
          childThreadId: null,
          driver: ProviderDriverKind.make("codex"),
          providerInstanceId: ProviderInstanceId.make("remote-codex"),
          model: "gpt-6.2-astra",
          remoteChild: {
            environmentId: remoteEnv,
            threadId: ThreadId.make("remote-thread-1"),
            label: "Mac Studio",
            title: "远端构建",
          },
        }),
      ],
      providers: PROVIDERS,
      providersByEnvironment: new Map([[remoteEnv, remoteProviders]]),
      scope: "inline",
    });

    expect(rows[0]).toMatchObject({
      providerDisplayName: "Remote Codex",
      modelDisplay: "GPT 6.2 Astra",
    });
  });
});
