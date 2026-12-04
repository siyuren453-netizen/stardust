import { EnvironmentId, ProjectId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  OPEN_IN_SPLIT_EVENT,
  buildAssistantsPanoramicData,
  buildOrthogonalEdgePath,
  buildSessionsPanoramicData,
  classifyPanoramicThreadStatus,
  dispatchOpenInSplitEvent,
  extractModelEffort,
  panoramicModelPresentation,
  formatCanvasTimestamp,
  formatCompactRelativeTime,
  isPanoramicSwarmBoardActive,
  isWithinTimeRange,
  resolveHoverChain,
  shortModelName,
  type PanoramicThreadInput,
} from "./panoramicDashboard.logic";

function makeRuntime(
  status: NonNullable<PanoramicThreadInput["runtime"]>["status"],
  lastError: string | null = null,
): NonNullable<PanoramicThreadInput["runtime"]> {
  return {
    status,
    activeRunId:
      status === "running" || status === "starting" || status === "queued" || status === "waiting"
        ? RunId.make("run-live")
        : null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError,
    updatedAt: "2026-11-27T11:00:00.000Z",
  };
}

function makeLatestRun(
  status: NonNullable<PanoramicThreadInput["latestRun"]>["status"],
): NonNullable<PanoramicThreadInput["latestRun"]> {
  return {
    runId: RunId.make("run-1"),
    status,
    requestedAt: "2026-11-27T10:00:00.000Z",
    startedAt: "2026-11-27T10:00:01.000Z",
    completedAt: "2026-11-27T10:05:00.000Z",
    assistantMessageId: null,
  };
}

function makeThread(overrides: Partial<PanoramicThreadInput> = {}): PanoramicThreadInput {
  return {
    id: ThreadId.make("t-1"),
    environmentId: EnvironmentId.make("env-local"),
    projectId: ProjectId.make("proj-alpha"),
    title: "测试线程",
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
    latestRun: makeLatestRun("completed"),
    runtime: null,
    lineage: {
      relationshipToParent: null,
      parentThreadId: null,
    },
    delegatedFrom: null,
    branch: "main",
    ...overrides,
  };
}

const PROJECTS = [
  {
    environmentId: EnvironmentId.make("env-local"),
    id: ProjectId.make("proj-alpha"),
    title: "微光主仓",
  },
  {
    environmentId: EnvironmentId.make("env-local"),
    id: ProjectId.make("proj-beta"),
    title: "实验脚本",
  },
];

describe("panoramicDashboard.logic", () => {
  it("classifies thread status and excludes deleted/archived threads", () => {
    expect(
      classifyPanoramicThreadStatus(makeThread({ deletedAt: "2026-11-27T10:01:00.000Z" })),
    ).toBeNull();
    expect(
      classifyPanoramicThreadStatus(makeThread({ archivedAt: "2026-11-27T10:01:00.000Z" })),
    ).toBeNull();

    expect(classifyPanoramicThreadStatus(makeThread({ runtime: makeRuntime("running") }))).toEqual({
      column: "running",
      labelKey: "Running",
    });
    expect(classifyPanoramicThreadStatus(makeThread({ hasPendingApprovals: true }))).toEqual({
      column: "needs_you",
      labelKey: "Needs approval",
    });
    expect(
      classifyPanoramicThreadStatus(makeThread({ latestRun: makeLatestRun("completed") })),
    ).toEqual({ column: "done", labelKey: "Completed" });
    expect(
      classifyPanoramicThreadStatus(makeThread({ latestRun: makeLatestRun("failed") })),
    ).toEqual({ column: "error", labelKey: "Run failed" });
  });

  it("formats compact relative time, short model names, and dispatches stardust:open-in-split event", () => {
    expect(shortModelName("openai/gpt-5.4-codex")).toBe("GPT 5.4 Codex");
    expect(shortModelName("gemini-4-neon")).toBe("Gemini 4 Neon");
    expect(shortModelName("claude-opus-5-5")).toBe("Claude Opus 5.5");
    expect(shortModelName("gpt-6.2-astra")).toBe("GPT 6.2 Astra");
    expect(shortModelName("   ")).toBeNull();
    expect(shortModelName(null)).toBeNull();
    const now = Date.parse("2026-11-27T12:00:00.000Z");
    expect(formatCompactRelativeTime("2026-11-27T11:59:40.000Z", now, "zh-CN")).toBe("刚刚");
    expect(formatCompactRelativeTime("2026-11-27T11:59:10.000Z", now, "zh-CN")).toBe("1 分钟前");
    expect(formatCompactRelativeTime("2026-11-27T11:55:00.000Z", now, "zh-CN")).toBe("5 分钟前");
    expect(formatCompactRelativeTime("2026-11-27T10:00:00.000Z", now, "en")).toBe("2h ago");

    const received: unknown[] = [];
    const dispatchSpy = vi.fn((event: Event) => {
      received.push((event as CustomEvent).detail);
      return true;
    });
    vi.stubGlobal("window", { dispatchEvent: dispatchSpy });
    try {
      const ok = dispatchOpenInSplitEvent({
        environmentId: EnvironmentId.make("env-1"),
        threadId: ThreadId.make("thread-9"),
        title: "分屏目标",
      });
      expect(ok).toBe(true);
      expect(dispatchSpy).toHaveBeenCalledTimes(1);
      const dispatchedEvent = dispatchSpy.mock.calls[0]?.[0] as CustomEvent | undefined;
      expect(dispatchedEvent?.type).toBe(OPEN_IN_SPLIT_EVENT);
      expect(received[0]).toEqual({
        environmentId: EnvironmentId.make("env-1"),
        threadId: ThreadId.make("thread-9"),
        title: "分屏目标",
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("builds rounded orthogonal SVG edge paths and resolves focused hover chains", () => {
    const straight = buildOrthogonalEdgePath({ x: 200, y: 80 }, { x: 260, y: 80 });
    expect(straight).toBe("M 200 80 L 260 80");

    const curved = buildOrthogonalEdgePath({ x: 200, y: 80 }, { x: 260, y: 160 }, 10);
    expect(curved).toContain("Q 230 80 230 90");
    expect(curved).toContain("Q 230 160 240 160");

    const edges = [
      { id: "g1->s1", fromNodeId: "g1", toNodeId: "s1", stage: "left-to-mid" as const },
      { id: "g1->s2", fromNodeId: "g1", toNodeId: "s2", stage: "left-to-mid" as const },
      { id: "s1->c1", fromNodeId: "s1", toNodeId: "c1", stage: "mid-to-right" as const },
      { id: "s1->c2", fromNodeId: "s1", toNodeId: "c2", stage: "mid-to-right" as const },
    ];

    // Hovering s2 highlights only g1 <-> s2, leaving s1 and its children dimmed.
    const midChain = resolveHoverChain("s2", edges);
    expect([...midChain.activeNodeIds].sort()).toEqual(["g1", "s2"]);
    expect([...midChain.activeEdgeIds]).toEqual(["g1->s2"]);

    // Hovering child c1 highlights the exact ancestor path g1 -> s1 -> c1.
    const childChain = resolveHoverChain("c1", edges);
    expect([...childChain.activeNodeIds].sort()).toEqual(["c1", "g1", "s1"]);
    expect([...childChain.activeEdgeIds].sort()).toEqual(["g1->s1", "s1->c1"]);

    // Hovering left group g1 highlights all its sessions and subagents.
    const groupChain = resolveHoverChain("g1", edges);
    expect([...groupChain.activeNodeIds].sort()).toEqual(["c1", "c2", "g1", "s1", "s2"]);
    expect(groupChain.activeEdgeIds.size).toBe(4);
  });

  it("builds 3-column sessions panoramic data, excludes idle assistant stubs, and supports grouping/time/archive filters", () => {
    const nowMs = Date.parse("2026-11-28T12:00:00.000Z");
    const idleAssistantStub = makeThread({
      id: ThreadId.make("bot-stub"),
      title: "科研助理",
      latestRun: null,
      visibleItemCount: 0,
      assistantProfile: {
        kind: "assistant",
        preset: "research",
        role: "科研",
      },
      updatedAt: "2026-11-28T11:00:00.000Z",
    });
    const sessionRecent = makeThread({
      id: ThreadId.make("sess-1"),
      title: "重构微光全景画布",
      createdAt: "2026-11-28T09:00:00.000Z",
      updatedAt: "2026-11-28T11:50:00.000Z",
      runtime: makeRuntime("running"),
      modelSelection: {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model: "claude-opus-4-6",
        options: [{ id: "effort", value: "xhigh" }],
      },
    });
    const subagentRunning = makeThread({
      id: ThreadId.make("sub-1"),
      title: "检查 SVG 连线坐标",
      updatedAt: "2026-11-28T11:52:00.000Z",
      runtime: makeRuntime("running"),
      lineage: { relationshipToParent: "subagent", parentThreadId: sessionRecent.id },
    });
    const sessionOld = makeThread({
      id: ThreadId.make("sess-old"),
      projectId: ProjectId.make("proj-beta"),
      title: "两周前的旧会话",
      updatedAt: "2026-11-10T10:00:00.000Z",
    });
    const sessionArchived = makeThread({
      id: ThreadId.make("sess-arch"),
      title: "已归档会话",
      archivedAt: "2026-11-28T08:00:00.000Z",
      updatedAt: "2026-11-28T08:00:00.000Z",
    });

    expect(extractModelEffort(sessionRecent.modelSelection)).toBe("xhigh");
    expect(isWithinTimeRange(Date.parse(sessionOld.updatedAt), "7d", nowMs)).toBe(false);
    expect(isWithinTimeRange(Date.parse(sessionRecent.updatedAt), "today", nowMs)).toBe(true);
    expect(formatCanvasTimestamp("2026-11-28T09:05:00.000Z", nowMs)).toMatch(/^\d{2}:\d{2}$/);
    expect(formatCanvasTimestamp("2026-11-10T09:05:00.000Z", nowMs)).toMatch(
      /^\d{2}-\d{2} \d{2}:\d{2}$/,
    );

    const byProject = buildSessionsPanoramicData({
      threads: [idleAssistantStub, sessionRecent, subagentRunning, sessionOld, sessionArchived],
      projects: PROJECTS,
      groupBy: "project",
      timeRange: "7d",
      includeArchived: false,
      nowMs,
    });
    expect(byProject.totalAvailableSessions).toBe(2);
    expect(byProject.kpi).toEqual({ total: 1, needsYou: 0, error: 0, running: 1, done: 0 });
    expect(byProject.totalSubagents).toBe(1);
    expect(byProject.runningSubagents).toBe(1);
    expect(byProject.groups[0]?.title).toBe("微光主仓");
    expect(byProject.groups[0]?.sessions[0]?.subagents.map((c) => c.thread.id)).toEqual([
      subagentRunning.id,
    ]);
    expect(byProject.edges).toHaveLength(2);

    const byConversationWithArchived = buildSessionsPanoramicData({
      threads: [idleAssistantStub, sessionRecent, subagentRunning, sessionOld, sessionArchived],
      projects: PROJECTS,
      groupBy: "conversation",
      timeRange: "all",
      includeArchived: true,
      nowMs,
    });
    expect(byConversationWithArchived.groups).toHaveLength(1);
    expect(byConversationWithArchived.groups[0]?.kind).toBe("standalone");
    expect(byConversationWithArchived.totalSessions).toBe(3);
  });

  it("builds 3-column assistants panoramic data with idle toggle, assistant chat toggle, and delegated tasks", () => {
    const nowMs = Date.parse("2026-11-28T12:00:00.000Z");
    const butler = makeThread({
      id: ThreadId.make("bot-butler"),
      title: "微光管家",
      latestRun: null,
      visibleItemCount: 0,
      assistantProfile: {
        kind: "butler",
        preset: "butler",
        role: "管家",
      },
      updatedAt: "2026-11-28T10:00:00.000Z",
    });
    const devAssistant = makeThread({
      id: ThreadId.make("bot-dev"),
      title: "代码开发",
      latestRun: makeLatestRun("completed"),
      latestUserMessageAt: "2026-11-28T11:00:00.000Z",
      assistantProfile: {
        kind: "assistant",
        preset: "development",
        role: "开发",
      },
      updatedAt: "2026-11-28T11:10:00.000Z",
    });
    const delegatedTask = makeThread({
      id: ThreadId.make("bot-dev-task"),
      projectId: ProjectId.make("proj-beta"),
      title: "补齐全景画布测试",
      runtime: makeRuntime("running"),
      delegatedFrom: {
        environmentId: devAssistant.environmentId,
        threadId: devAssistant.id,
      },
      updatedAt: "2026-11-28T11:45:00.000Z",
    });

    const withIdle = buildAssistantsPanoramicData({
      threads: [butler, devAssistant, delegatedTask],
      projects: PROJECTS,
      timeRange: "7d",
      includeAssistantChats: true,
      includeIdleAssistants: true,
      nowMs,
    });
    expect(withIdle.totalAssistantCount).toBe(2);
    expect(withIdle.activeAssistantCount).toBe(1);
    expect(withIdle.kpi).toEqual({ total: 2, needsYou: 0, error: 0, running: 1, done: 1 });
    expect(withIdle.assistants.map((row) => row.assistant.id)).toEqual([
      butler.id,
      devAssistant.id,
    ]);
    expect(withIdle.assistants[0]?.sessions).toHaveLength(0);
    expect(withIdle.assistants[1]?.sessions).toHaveLength(2);
    expect(withIdle.initiators).toHaveLength(2);

    const delegatedOnlyNoIdle = buildAssistantsPanoramicData({
      threads: [butler, devAssistant, delegatedTask],
      projects: PROJECTS,
      timeRange: "7d",
      includeAssistantChats: false,
      includeIdleAssistants: false,
      nowMs,
    });
    expect(delegatedOnlyNoIdle.assistants.map((row) => row.assistant.id)).toEqual([
      devAssistant.id,
    ]);
    expect(delegatedOnlyNoIdle.assistants[0]?.sessions.map((item) => item.thread.id)).toEqual([
      delegatedTask.id,
    ]);

    const devRow = withIdle.assistants[1]!;
    const chatSession = devRow.sessions.find((item) => item.kind === "assistant_chat")!;
    const taskSession = devRow.sessions.find((item) => item.kind === "delegated_task")!;
    expect(chatSession.initiatorNodeId).not.toBe(taskSession.initiatorNodeId);

    const initiatorChain = resolveHoverChain(chatSession.initiatorNodeId, withIdle.edges);
    expect(initiatorChain.activeNodeIds.has(chatSession.nodeId)).toBe(true);
    expect(initiatorChain.activeNodeIds.has(taskSession.nodeId)).toBe(false);

    const sessionChain = resolveHoverChain(taskSession.nodeId, withIdle.edges);
    expect([...sessionChain.activeNodeIds].sort()).toEqual(
      [taskSession.nodeId, devRow.nodeId, taskSession.initiatorNodeId].sort(),
    );

    const assistantChain = resolveHoverChain(devRow.nodeId, withIdle.edges);
    expect(assistantChain.activeNodeIds.has(chatSession.initiatorNodeId)).toBe(true);
    expect(assistantChain.activeNodeIds.has(taskSession.initiatorNodeId)).toBe(true);
  });

  it("enriches native subagents with external projection statuses, swarm phases, and summary counts", () => {
    const nowMs = Date.parse("2026-11-28T12:00:00.000Z");
    const parent = makeThread({
      id: ThreadId.make("parent-1"),
      title: "常驻管家",
      updatedAt: "2026-11-28T11:50:00.000Z",
      latestRun: makeLatestRun("completed"),
      pendingBackgroundTasks: [
        {
          taskId: "bg-1",
          kind: "subagent",
          childThreadId: ThreadId.make("thread:subagent:bg"),
        },
      ],
    });
    const subSwarmRunning = makeThread({
      id: ThreadId.make("thread:subagent:swarm-run"),
      title: "@mobile-pages-ui",
      latestRun: null,
      runtime: null,
      lineage: { relationshipToParent: "subagent", parentThreadId: parent.id },
      updatedAt: "2026-11-28T11:51:00.000Z",
    });
    const subSwarmWaiting = makeThread({
      id: ThreadId.make("thread:subagent:swarm-wait"),
      title: "@mobile-reconnect",
      latestRun: null,
      runtime: null,
      lineage: { relationshipToParent: "subagent", parentThreadId: parent.id },
      updatedAt: "2026-11-28T11:52:00.000Z",
    });
    const subNativeFailed = makeThread({
      id: ThreadId.make("thread:subagent:native-fail"),
      title: "代码审查子代理",
      latestRun: null,
      runtime: null,
      lineage: { relationshipToParent: "subagent", parentThreadId: parent.id },
      updatedAt: "2026-11-28T11:49:00.000Z",
    });
    const subPendingBg = makeThread({
      id: ThreadId.make("thread:subagent:bg"),
      title: "后台巡检",
      latestRun: null,
      runtime: null,
      lineage: { relationshipToParent: "subagent", parentThreadId: parent.id },
      updatedAt: "2026-11-28T11:48:00.000Z",
    });

    const result = buildSessionsPanoramicData({
      threads: [parent, subSwarmRunning, subSwarmWaiting, subNativeFailed, subPendingBg],
      projects: PROJECTS,
      externalSubagentStatuses: [
        {
          environmentId: "other-host",
          childThreadId: "thread:subagent:native-fail",
          status: "running",
        },
        {
          environmentId: parent.environmentId,
          childThreadId: "thread:subagent:swarm-run",
          status: "running",
          title: "@mobile-pages-ui",
        },
        {
          environmentId: parent.environmentId,
          childThreadId: "thread:subagent:swarm-wait",
          status: "running",
          title: "@mobile-reconnect",
        },
        {
          environmentId: parent.environmentId,
          childThreadId: "thread:subagent:native-fail",
          status: "failed",
          title: "代码审查子代理",
        },
      ],
      swarmMembers: [
        {
          environmentId: "other-host",
          swarmId: "swarm-other",
          name: "mobile-pages-ui",
          role: "worker",
          phase: "KILLED",
          killed: true,
          updatedAt: "2026-11-28T11:59:00.000Z",
        },
        {
          environmentId: parent.environmentId,
          swarmId: "swarm-1",
          name: "mobile-pages-ui",
          role: "worker",
          model: "gemini-pro-orchestrator-neon",
          phase: "RUNNING",
          killed: false,
          updatedAt: "2026-11-28T11:55:00.000Z",
        },
        {
          environmentId: parent.environmentId,
          swarmId: "swarm-1",
          name: "mobile-reconnect",
          role: "worker",
          model: "gemini-pro-orchestrator-neon",
          phase: "WAITING",
          killed: false,
          updatedAt: "2026-11-28T11:56:00.000Z",
        },
      ],
      groupBy: "project",
      timeRange: "today",
      nowMs,
    });

    expect(result.totalSubagents).toBe(4);
    expect(result.runningSubagents).toBe(2);
    const session = result.groups[0]?.sessions[0];
    expect(session?.effectiveColumn).toBe("running");
    expect(session?.subagentSummary).toEqual({
      total: 4,
      running: 2,
      waiting: 1,
      needsYou: 0,
      error: 1,
      done: 0,
    });
    const byId = new Map(session?.subagents.map((child) => [String(child.thread.id), child]));
    expect(byId.get("thread:subagent:swarm-run")?.status).toEqual({
      column: "running",
      labelKey: "Running",
    });
    expect(byId.get("thread:subagent:swarm-run")?.modelLabel).toBe("Gemini Pro Orchestrator Neon");
    expect(byId.get("thread:subagent:swarm-wait")?.status).toEqual({
      column: "done",
      labelKey: "Phase WAITING",
    });
    expect(byId.get("thread:subagent:native-fail")?.status).toEqual({
      column: "error",
      labelKey: "Run failed",
    });
    expect(byId.get("thread:subagent:bg")?.status).toEqual({
      column: "running",
      labelKey: "Running",
    });

    const edgeById = new Map(result.edges.map((edge) => [edge.id, edge]));
    const parentNodeId = session!.nodeId;
    const groupNodeId = result.groups[0]!.nodeId;
    expect(edgeById.get(`${groupNodeId}->${parentNodeId}`)?.isRunning).toBe(true);
    expect(
      edgeById.get(`${parentNodeId}->sub:env-local:thread:subagent:swarm-run`)?.isRunning,
    ).toBe(true);
    expect(edgeById.get(`${parentNodeId}->sub:env-local:thread:subagent:bg`)?.isRunning).toBe(true);
    expect(
      edgeById.get(`${parentNodeId}->sub:env-local:thread:subagent:swarm-wait`)?.isRunning,
    ).toBe(false);
    expect(
      edgeById.get(`${parentNodeId}->sub:env-local:thread:subagent:native-fail`)?.isRunning,
    ).toBe(false);
  });

  it("identifies active vs completed swarm boards and avoids animating completed swarm members", () => {
    const nowMs = Date.parse("2026-11-29T14:00:00.000Z");

    expect(
      isPanoramicSwarmBoardActive(
        {
          status: "completed",
          updatedAt: "2026-11-29T13:59:00.000Z",
          members: [{ role: "worker", phase: "RUNNING", killed: false }],
        },
        nowMs,
      ),
    ).toBe(false);

    expect(
      isPanoramicSwarmBoardActive(
        {
          updatedAt: "2026-11-29T13:55:00.000Z",
          members: [
            { role: "coordinator", phase: "WAITING", killed: false },
            { role: "worker", phase: "KILLED", killed: true },
          ],
        },
        nowMs,
      ),
    ).toBe(false);

    expect(
      isPanoramicSwarmBoardActive(
        {
          updatedAt: "2026-11-29T13:10:00.000Z",
          members: [
            { role: "coordinator", phase: "WAITING", killed: false },
            { role: "worker", phase: "WAITING", killed: false },
          ],
        },
        nowMs,
      ),
    ).toBe(false);

    expect(
      isPanoramicSwarmBoardActive(
        {
          updatedAt: "2026-11-29T13:58:00.000Z",
          members: [
            { role: "coordinator", phase: "WAITING", killed: false },
            { role: "worker", phase: "RUNNING", killed: false },
          ],
        },
        nowMs,
      ),
    ).toBe(true);

    const parent = makeThread({
      id: ThreadId.make("parent-completed"),
      title: "历史总控",
      updatedAt: "2026-11-29T13:50:00.000Z",
    });
    const child = makeThread({
      id: ThreadId.make("sub-completed"),
      title: "@worker-old",
      latestRun: null,
      runtime: null,
      lineage: { relationshipToParent: "subagent", parentThreadId: parent.id },
      updatedAt: "2026-11-29T13:51:00.000Z",
    });
    const result = buildSessionsPanoramicData({
      threads: [parent, child],
      projects: PROJECTS,
      swarmMembers: [
        {
          environmentId: parent.environmentId,
          swarmId: "swarm-old",
          boardStatus: "completed",
          name: "worker-old",
          role: "worker",
          phase: "RUNNING",
          killed: false,
          updatedAt: "2026-11-29T13:52:00.000Z",
        },
      ],
      groupBy: "project",
      timeRange: "all",
      nowMs,
    });
    expect(result.runningSubagents).toBe(0);
    expect(result.groups[0]?.sessions[0]?.subagents[0]?.status).toEqual({
      column: "done",
      labelKey: "Phase KILLED",
    });
  });

  it("separates error sessions into their own KPI count and bucket filter distinct from needs_you", () => {
    const nowMs = Date.parse("2026-11-28T12:00:00.000Z");
    const waitingSession = makeThread({
      id: ThreadId.make("s-waiting"),
      title: "待审批任务",
      hasPendingApprovals: true,
      updatedAt: "2026-11-28T11:50:00.000Z",
    });
    const failedSession = makeThread({
      id: ThreadId.make("s-failed"),
      title: "构建异常会话",
      latestRun: makeLatestRun("failed"),
      updatedAt: "2026-11-28T11:55:00.000Z",
    });

    const allData = buildSessionsPanoramicData({
      threads: [waitingSession, failedSession],
      projects: PROJECTS,
      groupBy: "project",
      timeRange: "all",
      nowMs,
    });
    expect(allData.kpi).toEqual({ total: 2, needsYou: 1, error: 1, running: 0, done: 0 });

    const errorOnly = buildSessionsPanoramicData({
      threads: [waitingSession, failedSession],
      projects: PROJECTS,
      groupBy: "project",
      timeRange: "all",
      statusFilter: "error",
      nowMs,
    });
    expect(errorOnly.totalSessions).toBe(1);
    expect(errorOnly.groups[0]?.sessions.map((s) => s.thread.id)).toEqual([failedSession.id]);

    const needsYouOnly = buildSessionsPanoramicData({
      threads: [waitingSession, failedSession],
      projects: PROJECTS,
      groupBy: "project",
      timeRange: "all",
      statusFilter: "needs_you",
      nowMs,
    });
    expect(needsYouOnly.totalSessions).toBe(1);
    expect(needsYouOnly.groups[0]?.sessions.map((s) => s.thread.id)).toEqual([waitingSession.id]);
  });
});

it("uses the full picker model name and its effort option label", () => {
  const selection = {
    instanceId: ProviderInstanceId.make("codex"),
    model: "astra-alias",
    options: [{ id: "reasoningEffort", value: "xhigh" }],
  };
  const models = [
    {
      slug: "gpt-6.2-astra",
      aliases: ["astra-alias"],
      name: "GPT 6.2 Astra",
      shortName: "6.2 Astra",
      isCustom: false,
      capabilities: createModelCapabilities({
        optionDescriptors: [
          {
            id: "reasoningEffort",
            label: "Reasoning",
            type: "select",
            role: "reasoning",
            options: [{ id: "xhigh", label: "Extra High" }],
          },
        ],
      }),
    },
  ];
  expect(panoramicModelPresentation(selection, models)).toEqual({
    modelDisplayName: "GPT 6.2 Astra",
    effortLabel: "Extra High",
  });
});
