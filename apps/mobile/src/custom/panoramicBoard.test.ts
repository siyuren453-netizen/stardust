import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadShellFixture } from "../test-fixtures";
import {
  BOARD_NO_PROJECT_KEY,
  boardParentKey,
  boardProjectKey,
  boardShortModelName,
  boardShortTitle,
  boardStatus,
  buildPanoramicBoard,
  boardThreadModelName,
  classifyBoardStatus,
  classifySwarmMemberState,
  deriveSwarmBoardStatus,
  fetchSwarmBoardsSnapshot,
  formatBoardRelativeTime,
  formatSwarmMemberSummary,
  matchSwarmThreadTarget,
  mergeMultiHostSwarmBoards,
  parseSwarmBoardsResponse,
  partitionSwarmBoards,
  projectDisplayName,
  summarizeBoardError,
} from "./panoramicBoard";

describe("panoramic board", () => {
  it("classifies all 4 statuses with accurate priorities and Chinese labels", () => {
    const approval = makeThreadShellFixture({
      id: ThreadId.make("approval"),
      hasPendingApprovals: true,
    });
    const plan = makeThreadShellFixture({
      id: ThreadId.make("plan"),
      interactionMode: "plan",
      hasActionableProposedPlan: true,
    });
    const running = makeThreadShellFixture({
      id: ThreadId.make("running"),
      runtime: {
        status: "running",
        activeRunId: null,
        providerInstanceId: approval.providerInstanceId,
        providerName: "Codex",
        lastError: null,
        updatedAt: approval.updatedAt,
      },
    });
    const error = makeThreadShellFixture({
      id: ThreadId.make("error"),
      runtime: {
        status: "failed",
        activeRunId: null,
        providerInstanceId: approval.providerInstanceId,
        providerName: null,
        lastError: "rate limited",
        updatedAt: approval.updatedAt,
      },
    });
    const settled = makeThreadShellFixture({
      id: ThreadId.make("settled"),
      settledOverride: "settled",
    });

    expect(classifyBoardStatus(approval)).toEqual({
      status: "needs_you",
      label: "Needs approval",
    });
    expect(classifyBoardStatus(plan)).toEqual({ status: "needs_you", label: "Plan ready" });
    expect(classifyBoardStatus(running)).toEqual({ status: "running", label: "Running" });
    expect(classifyBoardStatus(error)).toEqual({ status: "error", label: "Failed" });
    expect(classifyBoardStatus(settled)).toEqual({ status: "done", label: "Settled" });
    expect(boardStatus(approval)).toBe("needs_you");

    const needsYouView = buildPanoramicBoard({
      threads: [settled, running, error, approval],
      projects: [],
      range: "all",
      bucket: "needs_you",
    });
    expect(needsYouView.counts).toEqual({
      total: 4,
      needsYou: 1,
      running: 1,
      done: 1,
      error: 1,
    });
    expect(
      needsYouView.counts.running +
        needsYouView.counts.needsYou +
        needsYouView.counts.error +
        needsYouView.counts.done,
    ).toBe(needsYouView.counts.total);
    expect(needsYouView.items.map((item) => item.thread.id)).toEqual([approval.id]);

    const errorOnlyView = buildPanoramicBoard({
      threads: [settled, running, error, approval],
      projects: [],
      range: "all",
      bucket: "error",
    });
    expect(errorOnlyView.items.map((item) => item.thread.id)).toEqual([error.id]);

    const runningOnlyView = buildPanoramicBoard({
      threads: [settled, running, error, approval],
      projects: [],
      range: "all",
      bucket: "running",
    });
    expect(runningOnlyView.items.map((item) => item.thread.id)).toEqual([running.id]);

    const doneOnlyView = buildPanoramicBoard({
      threads: [settled, running, error, approval],
      projects: [],
      range: "all",
      bucket: "done",
    });
    expect(doneOnlyView.items.map((item) => item.thread.id)).toEqual([settled.id]);
  });

  it("keeps status bucket counts strictly mutually exclusive and reconciles with total", () => {
    const base = makeThreadShellFixture({ id: ThreadId.make("base") });
    const makeRunning = (id: string) =>
      makeThreadShellFixture({
        id: ThreadId.make(id),
        runtime: {
          status: "running",
          activeRunId: null,
          providerInstanceId: base.providerInstanceId,
          providerName: "Codex",
          lastError: null,
          updatedAt: base.updatedAt,
        },
      });
    const failed = makeThreadShellFixture({
      id: ThreadId.make("failed-1"),
      runtime: {
        status: "failed",
        activeRunId: null,
        providerInstanceId: base.providerInstanceId,
        providerName: "Antigravity",
        lastError: "Failed to open antigravity provider session",
        updatedAt: base.updatedAt,
      },
    });

    const board = buildPanoramicBoard({
      threads: [makeRunning("r-1"), makeRunning("r-2"), makeRunning("r-3"), failed],
      projects: [],
      range: "all",
      bucket: "all",
    });
    expect(board.counts).toEqual({
      total: 4,
      running: 3,
      needsYou: 0,
      error: 1,
      done: 0,
    });
    expect(
      board.counts.running + board.counts.needsYou + board.counts.error + board.counts.done,
    ).toBe(board.counts.total);
  });

  it("maps raw technical errors into gentle Chinese summaries and collapses unknown errors", () => {
    expect(summarizeBoardError("")).toBeNull();
    expect(summarizeBoardError("   ")).toBeNull();

    expect(
      summarizeBoardError("Failed to open antigravity provider session: spawn antigravity ENOENT"),
    ).toEqual({
      summary: "Failed to start provider session. Retry or switch models.",
      detail: "Failed to open antigravity provider session: spawn antigravity ENOENT",
      matched: true,
    });

    expect(summarizeBoardError("Request timed out after 30000ms")).toMatchObject({
      summary: "Request timed out. Try again later.",
      matched: true,
    });

    expect(summarizeBoardError("fetch failed: ECONNREFUSED 127.0.0.1:3773")).toMatchObject({
      summary: "Network error. Check your host or connection.",
      matched: true,
    });

    expect(summarizeBoardError("HTTP 401 Unauthorized: token expired")).toMatchObject({
      summary: "Sign-in or authorization expired. Re-authenticate to continue.",
      matched: true,
    });

    expect(summarizeBoardError("429 Too Many Requests: rate limit exceeded")).toMatchObject({
      summary: "Quota or rate limit reached. Try again later.",
      matched: true,
    });

    expect(
      summarizeBoardError("Error: Unexpected widget state\n    at renderWidget (app.ts:42)"),
    ).toEqual({
      summary: "Unexpected widget state",
      detail: "Error: Unexpected widget state\n    at renderWidget (app.ts:42)",
      matched: false,
    });
  });

  it("filters by time range (today, 7d, 30d, all) and drops deleted or archived threads", () => {
    const now = new Date(2026, 10, 29, 15, 0, 0).getTime();
    const today = makeThreadShellFixture({
      id: ThreadId.make("today"),
      updatedAt: new Date(2026, 10, 29, 10, 0, 0).toISOString(),
    });
    const week = makeThreadShellFixture({
      id: ThreadId.make("week"),
      updatedAt: new Date(2026, 10, 25, 10, 0, 0).toISOString(),
    });
    const month = makeThreadShellFixture({
      id: ThreadId.make("month"),
      updatedAt: new Date(2026, 10, 5, 10, 0, 0).toISOString(),
    });
    const older = makeThreadShellFixture({
      id: ThreadId.make("older"),
      updatedAt: new Date(2026, 8, 1, 10, 0, 0).toISOString(),
    });
    const archived = makeThreadShellFixture({
      id: ThreadId.make("archived"),
      updatedAt: "2026-11-29T12:00:00Z",
      archivedAt: "2026-11-29T12:00:00Z",
    });
    const deleted = makeThreadShellFixture({
      id: ThreadId.make("deleted"),
      updatedAt: "2026-11-29T12:00:00Z",
      deletedAt: "2026-11-29T12:00:00Z",
    });
    const allThreads = [today, week, month, older, archived, deleted];

    expect(
      buildPanoramicBoard({
        threads: allThreads,
        projects: [],
        range: "today",
        bucket: "all",
        now,
      }).items.map((item) => item.thread.id),
    ).toEqual([today.id]);
    expect(
      buildPanoramicBoard({
        threads: allThreads,
        projects: [],
        range: "7d",
        bucket: "all",
        now,
      }).items.map((item) => item.thread.id),
    ).toEqual([today.id, week.id]);
    expect(
      buildPanoramicBoard({
        threads: allThreads,
        projects: [],
        range: "30d",
        bucket: "all",
        now,
      }).items.map((item) => item.thread.id),
    ).toEqual([today.id, week.id, month.id]);
    expect(
      buildPanoramicBoard({ threads: allThreads, projects: [], range: "all", bucket: "all", now })
        .counts.total,
    ).toBe(4);
  });

  it("normalizes No project and scratch projects to 无项目 and supports project/query filters", () => {
    const envId = EnvironmentId.make("env-1");
    const appProjectId = ProjectId.make("proj-app");
    const scratchProjectId = ProjectId.make("proj-scratch");
    const noProjectId = ProjectId.make("proj-none");

    const projects = [
      { environmentId: envId, id: appProjectId, title: "微光客户端" },
      { environmentId: envId, id: scratchProjectId, title: "Scratch", isScratch: true as const },
      { environmentId: envId, id: noProjectId, title: "No project" },
    ];
    const appThread = makeThreadShellFixture({
      environmentId: envId,
      projectId: appProjectId,
      id: ThreadId.make("t-app"),
      title: "升级底部导航栏",
      branch: "feat/nav",
    });
    const scratchThread = makeThreadShellFixture({
      environmentId: envId,
      projectId: scratchProjectId,
      id: ThreadId.make("t-scratch"),
      title: "随手问个问题",
    });
    const noProjectThread = makeThreadShellFixture({
      environmentId: envId,
      projectId: noProjectId,
      id: ThreadId.make("t-none"),
      title: "临时备忘",
    });

    expect(projectDisplayName("No project")).toBe("No project");
    expect(projectDisplayName("Scratch", true)).toBe("No project");
    expect(projectDisplayName("  微光客户端  ")).toBe("微光客户端");

    const full = buildPanoramicBoard({
      threads: [appThread, scratchThread, noProjectThread],
      projects,
      range: "all",
      bucket: "all",
    });
    expect(full.projectOptions).toEqual([
      {
        projectKey: boardProjectKey(envId, appProjectId),
        name: "微光客户端",
        count: 1,
      },
      {
        projectKey: BOARD_NO_PROJECT_KEY,
        name: "No project",
        count: 2,
      },
    ]);

    const onlyNoProject = buildPanoramicBoard({
      threads: [appThread, scratchThread, noProjectThread],
      projects,
      range: "all",
      bucket: "all",
      projectKey: BOARD_NO_PROJECT_KEY,
    });
    expect(onlyNoProject.counts.total).toBe(2);
    expect(onlyNoProject.items.every((item) => item.isScratchProject)).toBe(true);
    expect(onlyNoProject.items.every((item) => item.projectName === "No project")).toBe(true);

    const byProject = buildPanoramicBoard({
      threads: [appThread, scratchThread, noProjectThread],
      projects,
      range: "all",
      bucket: "all",
      projectKey: boardProjectKey(envId, appProjectId),
    });
    expect(byProject.items.map((item) => item.thread.id)).toEqual([appThread.id]);

    const byQuery = buildPanoramicBoard({
      threads: [appThread, scratchThread, noProjectThread],
      projects,
      range: "all",
      bucket: "all",
      query: "feat/nav",
    });
    expect(byQuery.items.map((item) => item.thread.id)).toEqual([appThread.id]);
  });

  it("aggregates multi-level delegation trees, lifts child status, and guards against cycles", () => {
    const now = Date.parse("2026-11-29T13:00:00Z");
    const envId = EnvironmentId.make("env-1");
    const root = makeThreadShellFixture({
      environmentId: envId,
      id: ThreadId.make("root"),
      title: "总控任务",
      updatedAt: "2026-11-29T11:00:00Z",
    });
    const subagent = makeThreadShellFixture({
      environmentId: envId,
      id: ThreadId.make("sub-1"),
      title: "实现全景看板",
      updatedAt: "2026-11-29T12:00:00Z",
      lineage: {
        rootThreadId: root.id,
        parentThreadId: root.id,
        relationshipToParent: "subagent",
      },
      runtime: {
        status: "running",
        activeRunId: null,
        providerInstanceId: root.providerInstanceId,
        providerName: "Gemini",
        lastError: null,
        updatedAt: "2026-11-29T12:00:00Z",
      },
    });
    const grandChild = makeThreadShellFixture({
      environmentId: envId,
      id: ThreadId.make("sub-2"),
      title: "跨环境委派验证",
      updatedAt: "2026-11-29T12:30:00Z",
      delegatedFrom: {
        environmentId: envId,
        threadId: subagent.id,
        title: subagent.title,
      },
      hasPendingUserInput: true,
    });
    const fork = makeThreadShellFixture({
      environmentId: envId,
      id: ThreadId.make("fork-1"),
      title: "分叉对比方案",
      updatedAt: "2026-11-29T11:30:00Z",
      lineage: {
        rootThreadId: root.id,
        parentThreadId: root.id,
        relationshipToParent: "fork",
      },
    });
    const cycleA = makeThreadShellFixture({
      environmentId: envId,
      id: ThreadId.make("cycle-a"),
      updatedAt: "2026-11-29T10:00:00Z",
      delegatedFrom: { environmentId: envId, threadId: ThreadId.make("cycle-b"), title: "cycle-b" },
    });
    const cycleB = makeThreadShellFixture({
      environmentId: envId,
      id: ThreadId.make("cycle-b"),
      updatedAt: "2026-11-29T10:00:00Z",
      delegatedFrom: { environmentId: envId, threadId: cycleA.id, title: "cycle-a" },
    });

    expect(boardParentKey(fork)).toBeNull();
    expect(boardParentKey(subagent)).not.toBeNull();

    const result = buildPanoramicBoard({
      threads: [root, subagent, grandChild, fork, cycleA, cycleB],
      projects: [],
      range: "7d",
      bucket: "all",
      now,
    });

    const rootItem = result.items.find((item) => item.thread.id === root.id);
    expect(rootItem).toBeDefined();
    expect(rootItem?.status).toBe("needs_you");
    expect(rootItem?.activeChildren).toBe(1);
    expect(rootItem?.needsYouChildren).toBe(1);
    expect(
      rootItem?.childItems.map((child) => ({ id: child.thread.id, depth: child.depth })),
    ).toEqual([
      { id: subagent.id, depth: 1 },
      { id: grandChild.id, depth: 2 },
    ]);
    expect(result.items.some((item) => item.thread.id === subagent.id)).toBe(false);
    expect(result.items.some((item) => item.thread.id === fork.id)).toBe(true);

    expect(result.delegationTrees).toHaveLength(1);
    expect(result.delegationTrees[0]).toMatchObject({
      totalChildren: 2,
      runningChildren: 1,
      needsYouChildren: 1,
      errorChildren: 0,
      doneChildren: 0,
    });
    expect(result.totalActiveSubagents).toBe(1);

    const childQuery = buildPanoramicBoard({
      threads: [root, subagent, grandChild],
      projects: [],
      range: "7d",
      bucket: "all",
      query: "跨环境委派",
      now,
    });
    expect(childQuery.items).toHaveLength(1);
    expect(childQuery.items[0]?.childItems.map((child) => child.thread.id)).toEqual([
      grandChild.id,
    ]);
  });

  it("formats model names and compact Chinese relative timestamps", () => {
    const now = Date.parse("2026-11-29T12:00:00Z");
    expect(boardShortModelName("openai/gpt-5.4")).toBe("gpt-5.4");
    expect(boardShortModelName("  ")).toBeNull();
    expect(formatBoardRelativeTime("2026-11-29T11:59:40Z", now)).toBe("Just now");
    expect(formatBoardRelativeTime("2026-11-29T11:45:00Z", now)).toBe("15m ago");
    expect(formatBoardRelativeTime("2026-11-29T09:00:00Z", now)).toBe("3h ago");
    expect(formatBoardRelativeTime("2026-11-26T12:00:00Z", now)).toBe("3d ago");
    expect(formatBoardRelativeTime("2026-10-05T12:00:00Z", now)).toBe("10-05");
  });

  it("parses and sorts native swarm boards and fetches snapshot with auth headers", async () => {
    expect(classifySwarmMemberState({ phase: "RUNNING" })).toEqual({
      state: "running",
      label: "Running",
    });
    expect(classifySwarmMemberState({ phase: "WAITING" })).toEqual({
      state: "waiting",
      label: "Waiting",
    });
    expect(classifySwarmMemberState({ phase: "RUNNING", killed: true })).toEqual({
      state: "killed",
      label: "Ended",
    });

    const parsed = parseSwarmBoardsResponse(
      {
        boards: [
          {
            swarmId: "swarm-idle",
            conversationId: "conv-1",
            title: "已完成调研",
            updatedAt: "2026-11-29T12:30:00Z",
            members: [{ name: "researcher", role: "worker", phase: "WAITING", killed: false }],
            messages: [],
            counts: {
              totalMembers: 1,
              activeMembers: 1,
              runningMembers: 0,
              waitingMembers: 1,
              messageCount: 0,
            },
          },
          {
            swarmId: "swarm-live",
            conversationId: "conv-2",
            title: "手机看板升级",
            updatedAt: "2026-11-29T12:00:00Z",
            goal: { title: "交付原生看板", line: "三段切换与实时追踪" },
            members: [
              {
                name: "verifier",
                role: "worker",
                phase: "WAITING",
                killed: false,
                model: "openai/gpt-6.2-sol",
              },
              {
                name: "board-dev",
                role: "worker",
                phase: "RUNNING",
                killed: false,
                model: "google/gemini-neon",
              },
            ],
            messages: [
              { seq: 1, agent: "coordinator", text: "开始施工", time: "17:00", kind: "brief" },
              { seq: 2, agent: "board-dev", text: "看板逻辑已完成", time: "17:20", kind: null },
            ],
            counts: {
              totalMembers: 2,
              activeMembers: 2,
              runningMembers: 1,
              waitingMembers: 1,
              messageCount: 2,
            },
          },
        ],
      },
      Date.parse("2026-11-29T12:40:00Z"),
    );
    expect(parsed.map((board) => board.swarmId)).toEqual(["swarm-live", "swarm-idle"]);
    expect(parsed[0]?.status).toBe("active");
    expect(parsed[0]?.members.map((member) => member.name)).toEqual(["board-dev", "verifier"]);
    expect(parsed[0]?.members[0]?.model).toBe("Gemini Neon");
    expect(parsed[0]?.latestMessage?.text).toBe("看板逻辑已完成");
    expect(formatSwarmMemberSummary(parsed[0]!)).toBe("1 running · 1 waiting");

    let seenUrl = "";
    let seenAuth = "";
    const result = await fetchSwarmBoardsSnapshot({
      connection: { httpBaseUrl: "https://glimmer.test/", bearerToken: "tok-1" },
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        seenUrl = String(input);
        seenAuth = String(
          (init?.headers as Record<string, string> | undefined)?.Authorization ?? "",
        );
        return new Response(
          JSON.stringify({
            boards: [
              {
                swarmId: "swarm-live",
                conversationId: "conv-2",
                title: "手机看板升级",
                updatedAt: "2026-11-29T12:00:00Z",
                members: [],
                messages: [],
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch,
    });
    expect(seenUrl).toBe("https://glimmer.test/api/custom/swarm-boards?limit=10&boardTail=8");
    expect(seenAuth).toBe("Bearer tok-1");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.boards).toHaveLength(1);
    }
    await expect(
      fetchSwarmBoardsSnapshot({
        connection: { httpBaseUrl: "https://glimmer.test/" },
        fetchImpl: async () => Response.json({ message: "暂时不可用" }),
      }),
    ).resolves.toMatchObject({ ok: false });
  });

  it("respects explicit swarm status and derives completed status for zombie or stale boards", () => {
    const nowMs = Date.parse("2026-11-29T14:00:00Z");

    expect(
      deriveSwarmBoardStatus({
        rawStatus: "completed",
        members: [{ role: "worker", state: "running", killed: false }],
        runningMembers: 1,
        totalWorkers: 1,
        activeWorkers: 1,
        updatedAtMs: nowMs,
        nowMs,
      }),
    ).toBe("completed");

    const parsed = parseSwarmBoardsResponse(
      {
        boards: [
          {
            swarmId: "swarm-zombie",
            conversationId: "conv-zombie",
            title: "三天前的旧团队",
            updatedAt: "2026-11-29T13:55:00Z",
            members: [
              { name: "coordinator", role: "coordinator", phase: "WAITING", killed: false },
              { name: "worker-a", role: "worker", phase: "KILLED", killed: true },
              { name: "worker-b", role: "worker", phase: "KILLED", killed: true },
            ],
            messages: [],
            counts: {
              totalMembers: 3,
              activeMembers: 1,
              runningMembers: 0,
              waitingMembers: 1,
              messageCount: 0,
            },
          },
          {
            swarmId: "swarm-stale",
            conversationId: "conv-stale",
            title: "超时静默团队",
            updatedAt: "2026-11-29T13:10:00Z",
            members: [
              { name: "coordinator", role: "coordinator", phase: "WAITING", killed: false },
              { name: "worker-1", role: "worker", phase: "WAITING", killed: false },
            ],
            messages: [],
            counts: {
              totalMembers: 2,
              activeMembers: 2,
              runningMembers: 0,
              waitingMembers: 2,
              messageCount: 0,
            },
          },
          {
            swarmId: "swarm-explicit-active",
            conversationId: "conv-active",
            title: "当前活跃团队",
            status: "active",
            updatedAt: "2026-11-29T13:59:00Z",
            members: [
              { name: "coordinator", role: "coordinator", phase: "WAITING", killed: false },
              { name: "dev-1", role: "worker", phase: "RUNNING", killed: false },
              { name: "done-1", role: "worker", phase: "KILLED", killed: true },
            ],
            messages: [],
          },
          {
            swarmId: "swarm-explicit-done",
            conversationId: "conv-done",
            title: "服务端标记已结束",
            status: "completed",
            updatedAt: "2026-11-29T13:59:30Z",
            members: [{ name: "dev-2", role: "worker", phase: "KILLED", killed: true }],
            messages: [],
          },
        ],
      },
      nowMs,
    );

    const partitioned = partitionSwarmBoards(parsed);
    expect(partitioned.active.map((board) => board.swarmId)).toEqual(["swarm-explicit-active"]);
    expect(partitioned.completed.map((board) => board.swarmId)).toEqual([
      "swarm-explicit-done",
      "swarm-zombie",
      "swarm-stale",
    ]);

    const zombie = partitioned.completed.find((board) => board.swarmId === "swarm-zombie");
    expect(zombie?.status).toBe("completed");
    expect(zombie?.activeMembers).toBe(0);
    expect(zombie?.runningMembers).toBe(0);
    expect(zombie?.killedMembers).toBe(3);
    expect(formatSwarmMemberSummary(zombie!)).toBe("3 ended");

    expect(formatSwarmMemberSummary(partitioned.active[0]!)).toBe(
      "1 running · 1 waiting · 1 ended",
    );
  });

  it("traverses multi-level delegation trees in strict DFS pre-order with depth and parentShortTitle", () => {
    const now = Date.parse("2026-11-29T15:00:00Z");
    const envId = EnvironmentId.make("env-dfs");
    const rootA = makeThreadShellFixture({
      environmentId: envId,
      id: ThreadId.make("A"),
      title: "父任务 A：移动端架构重构",
      updatedAt: "2026-11-29T14:00:00Z",
    });
    const childB = makeThreadShellFixture({
      environmentId: envId,
      id: ThreadId.make("B"),
      title: "子任务 B：任务看板卡片指挥台重做",
      updatedAt: "2026-11-29T14:20:00Z",
      lineage: {
        rootThreadId: rootA.id,
        parentThreadId: rootA.id,
        relationshipToParent: "subagent",
      },
      runtime: {
        status: "running",
        activeRunId: null,
        providerInstanceId: rootA.providerInstanceId,
        providerName: "Gemini",
        lastError: null,
        updatedAt: "2026-11-29T14:20:00Z",
      },
    });
    const childC = makeThreadShellFixture({
      environmentId: envId,
      id: ThreadId.make("C"),
      title: "子任务 C：设置子页打磨",
      updatedAt: "2026-11-29T14:10:00Z",
      lineage: {
        rootThreadId: rootA.id,
        parentThreadId: rootA.id,
        relationshipToParent: "subagent",
      },
      runtime: {
        status: "running",
        activeRunId: null,
        providerInstanceId: rootA.providerInstanceId,
        providerName: "Codex",
        lastError: null,
        updatedAt: "2026-11-29T14:10:00Z",
      },
    });
    const grandChildB1 = makeThreadShellFixture({
      environmentId: envId,
      id: ThreadId.make("B1"),
      title: "孙任务 B1：委派树缩进与导轨",
      updatedAt: "2026-11-29T14:05:00Z",
      lineage: {
        rootThreadId: rootA.id,
        parentThreadId: childB.id,
        relationshipToParent: "subagent",
      },
      settledOverride: "settled",
    });
    const greatGrandChildB1a = makeThreadShellFixture({
      environmentId: envId,
      id: ThreadId.make("B1a"),
      title: "曾孙任务 B1a：L3 微徽章对齐",
      updatedAt: "2026-11-29T14:06:00Z",
      delegatedFrom: {
        environmentId: envId,
        threadId: grandChildB1.id,
        title: grandChildB1.title,
      },
      hasPendingApprovals: true,
    });
    const grandChildC1 = makeThreadShellFixture({
      environmentId: envId,
      id: ThreadId.make("C1"),
      title: "孙任务 C1：间距收敛",
      updatedAt: "2026-11-29T14:12:00Z",
      lineage: {
        rootThreadId: rootA.id,
        parentThreadId: childC.id,
        relationshipToParent: "subagent",
      },
    });

    // Basic [B, B1, C] proof (never BFS [B, C, B1]).
    const simpleTree = buildPanoramicBoard({
      threads: [rootA, childC, grandChildB1, childB],
      projects: [],
      range: "all",
      bucket: "all",
      now,
    });
    const simpleRoot = simpleTree.items.find((item) => item.thread.id === rootA.id)!;
    expect(simpleRoot.childItems.map((child) => child.thread.id)).toEqual([
      childB.id,
      grandChildB1.id,
      childC.id,
    ]);
    expect(
      simpleRoot.childItems.map((child) => ({
        id: child.thread.id,
        depth: child.depth,
        parentShortTitle: child.parentShortTitle,
      })),
    ).toEqual([
      {
        id: childB.id,
        depth: 1,
        parentShortTitle: boardShortTitle(rootA.title),
      },
      {
        id: grandChildB1.id,
        depth: 2,
        parentShortTitle: boardShortTitle(childB.title),
      },
      {
        id: childC.id,
        depth: 1,
        parentShortTitle: boardShortTitle(rootA.title),
      },
    ]);

    // Deep 3+ level DFS pre-order [B, B1, B1a, C, C1] with sibling status/recency sorting.
    const deepTree = buildPanoramicBoard({
      threads: [rootA, grandChildC1, greatGrandChildB1a, childC, grandChildB1, childB],
      projects: [],
      range: "all",
      bucket: "all",
      now,
    });
    const deepRoot = deepTree.items.find((item) => item.thread.id === rootA.id)!;
    expect(
      deepRoot.childItems.map((child) => ({
        id: child.thread.id,
        depth: child.depth,
        parentKey: child.parentKey,
      })),
    ).toEqual([
      { id: childB.id, depth: 1, parentKey: deepRoot.threadKey },
      { id: grandChildB1.id, depth: 2, parentKey: deepRoot.childItems[0]!.threadKey },
      { id: greatGrandChildB1a.id, depth: 3, parentKey: deepRoot.childItems[1]!.threadKey },
      { id: childC.id, depth: 1, parentKey: deepRoot.threadKey },
      { id: grandChildC1.id, depth: 2, parentKey: deepRoot.childItems[3]!.threadKey },
    ]);
  });

  it("disambiguates duplicate project names across hosts and filters by environmentId", () => {
    const envMac = EnvironmentId.make("env-mac");
    const envWin = EnvironmentId.make("env-win");
    const projMac = ProjectId.make("p-1");
    const projWin = ProjectId.make("p-1");
    const macThread = makeThreadShellFixture({
      environmentId: envMac,
      projectId: projMac,
      id: ThreadId.make("t-mac"),
      title: "Mac 构建",
    });
    const winThread = makeThreadShellFixture({
      environmentId: envWin,
      projectId: projWin,
      id: ThreadId.make("t-win"),
      title: "Win 构建",
    });
    const envLabels = new Map<string, string>([
      [envMac, "Mac Studio"],
      [envWin, "Windows 台式机"],
    ]);

    const combined = buildPanoramicBoard({
      threads: [macThread, winThread],
      projects: [
        { environmentId: envMac, id: projMac, title: "stardust" },
        { environmentId: envWin, id: projWin, title: "stardust" },
      ],
      range: "all",
      bucket: "all",
      environmentLabels: envLabels,
    });
    expect(combined.projectOptions.map((option) => option.name)).toEqual([
      "stardust · Mac Studio",
      "stardust · Windows 台式机",
    ]);

    const onlyWin = buildPanoramicBoard({
      threads: [macThread, winThread],
      projects: [
        { environmentId: envMac, id: projMac, title: "stardust" },
        { environmentId: envWin, id: projWin, title: "stardust" },
      ],
      range: "all",
      bucket: "all",
      environmentId: envWin,
      environmentLabels: envLabels,
    });
    expect(onlyWin.counts.total).toBe(1);
    expect(onlyWin.items.map((item) => item.thread.id)).toEqual([winThread.id]);
    expect(onlyWin.projectOptions.map((option) => option.name)).toEqual(["stardust"]);
  });

  it("parses full swarm tasks/threads/messages, aggregates multi-host boards, and matches exact T3 thread targets", () => {
    const nowMs = Date.parse("2026-11-29T16:00:00Z");
    const hostABoards = parseSwarmBoardsResponse(
      {
        boards: [
          {
            swarmId: "swarm-a",
            conversationId: "brain-conv-1",
            title: "主机 A 协作",
            status: "active",
            updatedAt: "2026-11-29T15:58:00Z",
            goal: { title: "上线 v2.7.0", line: "双端重构" },
            tasks: [
              { id: "t1", description: "重做看板" },
              { id: "t2", description: "核验测试" },
            ],
            threads: [{ id: "g1", title: "移动端", goal: "卡片指挥台", tasks: ["t1", "t2"] }],
            members: [
              {
                name: "mobile-board",
                conversationId: "provider-thread-xyz",
                role: "worker",
                phase: "RUNNING",
                killed: false,
              },
            ],
            messages: [
              { seq: 1, agent: "coordinator", text: "开工", time: "15:50", kind: "brief" },
              { seq: 2, agent: "mobile-board", text: "推进中", time: "15:58", kind: null },
            ],
          },
        ],
      },
      nowMs,
    );
    expect(hostABoards[0]?.tasks).toEqual([
      { id: "t1", description: "重做看板" },
      { id: "t2", description: "核验测试" },
    ]);
    expect(hostABoards[0]?.threads).toEqual([
      { id: "g1", title: "移动端", goal: "卡片指挥台", tasks: ["t1", "t2"] },
    ]);
    expect(hostABoards[0]?.messages).toHaveLength(2);

    const hostBBoards = parseSwarmBoardsResponse(
      {
        boards: [
          {
            swarmId: "swarm-b",
            conversationId: "brain-conv-2",
            title: "主机 B 协作",
            status: "active",
            updatedAt: "2026-11-29T15:59:00Z",
            members: [{ name: "verifier", role: "worker", phase: "RUNNING", killed: false }],
            messages: [],
          },
        ],
      },
      nowMs,
    );

    const merged = mergeMultiHostSwarmBoards([
      { environmentId: "env-a", environmentLabel: "MacBook", boards: hostABoards },
      { environmentId: "env-b", environmentLabel: "Workstation", boards: hostBBoards },
    ]);
    expect(merged.map((b) => `${b.environmentLabel}:${b.swarmId}`)).toEqual([
      "Workstation:swarm-b",
      "MacBook:swarm-a",
    ]);

    const t1 = makeThreadShellFixture({
      environmentId: EnvironmentId.make("env-a"),
      id: ThreadId.make("t3-thread-1"),
      activeProviderThreadId: "provider-thread-xyz" as never,
    });
    const t2 = makeThreadShellFixture({
      environmentId: EnvironmentId.make("env-a"),
      id: ThreadId.make("direct-thread-id"),
      activeProviderThreadId: null,
    });
    const otherHostThread = makeThreadShellFixture({
      environmentId: EnvironmentId.make("env-b"),
      id: t2.id,
      activeProviderThreadId: t1.activeProviderThreadId,
    });
    const threads = [otherHostThread, t1, t2];
    expect(matchSwarmThreadTarget("provider-thread-xyz", threads, "env-a")).toBe(t1);
    expect(matchSwarmThreadTarget("direct-thread-id", threads, "env-a")).toBe(t2);
    expect(
      matchSwarmThreadTarget("provider-thread-xyz", [otherHostThread, t2], "env-a"),
    ).toBeNull();
    expect(matchSwarmThreadTarget("direct-thread-id", [otherHostThread, t1], "env-a")).toBeNull();
    expect(matchSwarmThreadTarget("provider-thread-xyz", threads)).toBe(otherHostThread);
    expect(matchSwarmThreadTarget("brain-conv-unmatched", [t1, t2], "env-a")).toBeNull();
  });
});

it("uses the full catalog model name on board cards", () => {
  const selection = { instanceId: ProviderInstanceId.make("codex"), model: "astra-alias" };
  const thread = makeThreadShellFixture({ modelSelection: selection });
  const providers = [
    {
      instanceId: selection.instanceId,
      models: [{ slug: "gpt-6.2-astra", aliases: [selection.model], name: "GPT 6.2 Astra" }],
    },
  ];
  expect(boardThreadModelName(thread, providers)).toBe("GPT 6.2 Astra");
});

it("restores completed subagents omitted by shell omitIdleSubagents without duplicating or reviving deleted rows", () => {
  const envId = EnvironmentId.make("env-1");
  const projectId = ProjectId.make("proj-1");
  const rootId = ThreadId.make("root-6");
  const keptChild1 = ThreadId.make("child-1");
  const keptChild2 = ThreadId.make("child-2");
  const deletedChild = ThreadId.make("child-deleted");
  const archivedParent = ThreadId.make("parent-archived");

  const root = makeThreadShellFixture({
    environmentId: envId,
    projectId,
    id: rootId,
    title: "重构移动端看板",
    updatedAt: "2026-11-30T10:00:00.000Z",
  });
  const child1 = makeThreadShellFixture({
    environmentId: envId,
    projectId,
    id: keptChild1,
    title: "保留子任务 1",
    lineage: {
      rootThreadId: rootId,
      parentThreadId: rootId,
      relationshipToParent: "subagent",
    },
    updatedAt: "2026-11-30T09:50:00.000Z",
  });
  const child2 = makeThreadShellFixture({
    environmentId: envId,
    projectId,
    id: keptChild2,
    title: "保留子任务 2",
    lineage: {
      rootThreadId: rootId,
      parentThreadId: rootId,
      relationshipToParent: "subagent",
    },
    updatedAt: "2026-11-30T09:55:00.000Z",
  });
  const deleted = makeThreadShellFixture({
    environmentId: envId,
    projectId,
    id: deletedChild,
    title: "已删子任务",
    deletedAt: "2026-11-30T09:56:00.000Z",
    lineage: {
      rootThreadId: rootId,
      parentThreadId: rootId,
      relationshipToParent: "subagent",
    },
  });
  const archived = makeThreadShellFixture({
    environmentId: envId,
    projectId,
    id: archivedParent,
    title: "已归档父任务",
    archivedAt: "2026-11-30T08:00:00.000Z",
  });

  const board = buildPanoramicBoard({
    threads: [root, child1, child2, deleted, archived],
    projects: [{ environmentId: envId, id: projectId, title: "stardust" }],
    subagentStatuses: [
      // Duplicate of already-present shell child should not be counted twice.
      {
        environmentId: envId,
        subagentId: "sub-1",
        parentThreadId: rootId,
        childThreadId: keptChild1,
        origin: "subagent",
        status: "completed",
        title: "覆盖不应生效",
        role: null,
        providerInstanceId: "codex",
        startedAt: "2026-11-30T09:00:00.000Z",
        completedAt: "2026-11-30T09:10:00.000Z",
        updatedAt: "2026-11-30T09:10:00.000Z",
      },
      // Four completed subagents omitted by omitIdleSubagents (including a depth-2 nested child).
      {
        environmentId: envId,
        subagentId: "sub-3",
        parentThreadId: rootId,
        childThreadId: "child-3",
        origin: "subagent",
        status: "completed",
        title: "已完成子任务 3",
        role: "Researcher",
        providerInstanceId: "claude",
        startedAt: "2026-11-30T09:10:00.000Z",
        completedAt: "2026-11-30T09:20:00.000Z",
        updatedAt: "2026-11-30T09:20:00.000Z",
      },
      {
        environmentId: envId,
        subagentId: "sub-4",
        parentThreadId: rootId,
        childThreadId: "child-4",
        origin: "subagent",
        status: "completed",
        title: "已完成子任务 4",
        role: null,
        providerInstanceId: "codex",
        startedAt: "2026-11-30T09:20:00.000Z",
        completedAt: "2026-11-30T09:30:00.000Z",
        updatedAt: "2026-11-30T09:30:00.000Z",
      },
      {
        environmentId: envId,
        subagentId: "sub-5",
        parentThreadId: "child-4",
        childThreadId: "child-5",
        origin: "subagent",
        status: "completed",
        title: "嵌套子任务 5",
        role: "Reviewer",
        providerInstanceId: "gemini",
        startedAt: "2026-11-30T09:25:00.000Z",
        completedAt: "2026-11-30T09:28:00.000Z",
        updatedAt: "2026-11-30T09:28:00.000Z",
      },
      {
        environmentId: envId,
        subagentId: "sub-6",
        parentThreadId: rootId,
        childThreadId: "child-6",
        origin: "subagent",
        status: "failed",
        title: "失败子任务 6",
        role: null,
        providerInstanceId: "codex",
        startedAt: "2026-11-30T09:30:00.000Z",
        completedAt: "2026-11-30T09:35:00.000Z",
        updatedAt: "2026-11-30T09:35:00.000Z",
      },
      // Deleted child must stay excluded.
      {
        environmentId: envId,
        subagentId: "sub-del",
        parentThreadId: rootId,
        childThreadId: deletedChild,
        origin: "subagent",
        status: "completed",
        title: "不应复活",
        role: null,
        providerInstanceId: null,
        startedAt: null,
        completedAt: null,
        updatedAt: "2026-11-30T09:40:00.000Z",
      },
      // Orphan subagent under archived or unknown parent must not appear as a top-level card.
      {
        environmentId: envId,
        subagentId: "sub-orphan",
        parentThreadId: archivedParent,
        childThreadId: "child-orphan",
        origin: "subagent",
        status: "completed",
        title: "归档父任务的子项",
        role: null,
        providerInstanceId: null,
        startedAt: null,
        completedAt: null,
        updatedAt: "2026-11-30T09:45:00.000Z",
      },
    ],
    range: "all",
    bucket: "all",
    now: Date.parse("2026-11-30T10:05:00.000Z"),
  });

  expect(board.items).toHaveLength(1);
  const rootItem = board.items[0]!;
  expect(rootItem.childItems).toHaveLength(6);
  expect(rootItem.errorChildren).toBe(1);
  expect(rootItem.childItems.find((c) => c.thread.id === keptChild1)?.thread.title).toBe(
    "保留子任务 1",
  );
  const nestedChild = rootItem.childItems.find((c) => c.thread.id === "child-5");
  expect(nestedChild?.depth).toBe(2);
  expect(nestedChild?.parentKey).toBe(JSON.stringify([envId, "child-4"]));
  expect(board.delegationTrees).toHaveLength(1);
  expect(board.delegationTrees[0]?.totalChildren).toBe(6);
  expect(board.delegationTrees[0]?.doneChildren).toBe(5);
  expect(board.delegationTrees[0]?.errorChildren).toBe(1);
});
