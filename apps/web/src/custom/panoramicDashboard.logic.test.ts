import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  OPEN_IN_SPLIT_EVENT,
  PANORAMIC_COLUMN_ORDER,
  buildPanoramicDashboard,
  classifyPanoramicThreadStatus,
  collectArchivableCompletedSubtasks,
  dispatchOpenInSplitEvent,
  formatCompactRelativeTime,
  groupPanoramicRoots,
  splitPanoramicChildren,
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
    title: "星尘主仓",
  },
  {
    environmentId: EnvironmentId.make("env-local"),
    id: ProjectId.make("proj-beta"),
    title: "实验脚本",
  },
];

describe("panoramicDashboard.logic", () => {
  it("classifies threads into the 4 kanban columns and excludes deleted/archived threads", () => {
    expect(PANORAMIC_COLUMN_ORDER).toEqual(["needs_you", "error", "running", "done"]);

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

  it("nests subagents inline in tree mode, promotes parent column when child needs attention/runs, and flattens in flat mode", () => {
    const parentIdle = makeThread({
      id: ThreadId.make("parent-1"),
      title: "主控会话",
      updatedAt: "2026-11-27T10:00:00.000Z",
    });
    const childRunning = makeThread({
      id: ThreadId.make("sub-running"),
      title: "子代理 A",
      updatedAt: "2026-11-27T11:30:00.000Z",
      runtime: makeRuntime("running"),
      lineage: {
        relationshipToParent: "subagent",
        parentThreadId: parentIdle.id,
      },
    });
    const grandchildNeedsYou = makeThread({
      id: ThreadId.make("sub-needs"),
      title: "孙代理审批",
      updatedAt: "2026-11-27T11:45:00.000Z",
      hasPendingUserInput: true,
      lineage: {
        relationshipToParent: "subagent",
        parentThreadId: childRunning.id,
      },
    });
    const standaloneDone = makeThread({
      id: ThreadId.make("done-1"),
      projectId: ProjectId.make("proj-beta"),
      title: "已完成文档整理",
      updatedAt: "2026-11-27T09:00:00.000Z",
    });
    const standaloneError = makeThread({
      id: ThreadId.make("err-1"),
      title: "构建报错排查",
      latestRun: makeLatestRun("failed"),
      updatedAt: "2026-11-27T10:30:00.000Z",
    });

    const threads = [parentIdle, childRunning, grandchildNeedsYou, standaloneDone, standaloneError];

    const treeResult = buildPanoramicDashboard({
      threads,
      projects: PROJECTS,
      viewMode: "tree",
    });

    expect(treeResult.totalVisibleThreads).toBe(5);
    expect(treeResult.totalFilteredThreads).toBe(5);
    // Parent promotes to needs_you because grandchild awaits user input
    expect(treeResult.columns.needs_you.map((node) => node.thread.id)).toEqual([parentIdle.id]);
    expect(treeResult.columns.needs_you[0]?.descendantCounts).toEqual({
      total: 2,
      running: 1,
      needsYou: 1,
      done: 0,
      error: 0,
    });
    expect(treeResult.columns.needs_you[0]?.children[0]?.thread.id).toBe(childRunning.id);
    expect(treeResult.columns.needs_you[0]?.children[0]?.children[0]?.thread.id).toBe(
      grandchildNeedsYou.id,
    );
    expect(treeResult.columns.done.map((node) => node.thread.id)).toEqual([standaloneDone.id]);
    expect(treeResult.columns.error.map((node) => node.thread.id)).toEqual([standaloneError.id]);

    const flatResult = buildPanoramicDashboard({
      threads,
      projects: PROJECTS,
      viewMode: "flat",
    });

    expect(flatResult.columns.needs_you.map((node) => node.thread.id)).toEqual([
      grandchildNeedsYou.id,
    ]);
    expect(flatResult.columns.needs_you[0]?.parentTitle).toBe("子代理 A");
    expect(flatResult.columns.running.map((node) => node.thread.id)).toEqual([childRunning.id]);
    expect(flatResult.columns.done.map((node) => node.thread.id)).toEqual([
      parentIdle.id,
      standaloneDone.id,
    ]);
    expect(flatResult.columns.error.map((node) => node.thread.id)).toEqual([standaloneError.id]);
  });

  it("filters by query and project while keeping ancestor context for matching subagents", () => {
    const parent = makeThread({
      id: ThreadId.make("p-root"),
      title: "总任务",
    });
    const matchingChild = makeThread({
      id: ThreadId.make("p-child-hit"),
      title: "修复 Swarm 权限检查",
      lineage: { relationshipToParent: "subagent", parentThreadId: parent.id },
    });
    const nonMatchingChild = makeThread({
      id: ThreadId.make("p-child-miss"),
      title: "更新样式变量",
      lineage: { relationshipToParent: "subagent", parentThreadId: parent.id },
    });
    const otherProjectThread = makeThread({
      id: ThreadId.make("other-proj"),
      projectId: ProjectId.make("proj-beta"),
      title: "实验脚本测试",
    });

    const queryResult = buildPanoramicDashboard({
      threads: [parent, matchingChild, nonMatchingChild, otherProjectThread],
      projects: PROJECTS,
      query: "swarm",
      viewMode: "tree",
    });
    expect(queryResult.columns.done).toHaveLength(1);
    expect(queryResult.columns.done[0]?.thread.id).toBe(parent.id);
    expect(queryResult.columns.done[0]?.children.map((node) => node.thread.id)).toEqual([
      matchingChild.id,
    ]);

    const projectResult = buildPanoramicDashboard({
      threads: [parent, matchingChild, otherProjectThread],
      projects: PROJECTS,
      projectKey: `${EnvironmentId.make("env-local")}:${ProjectId.make("proj-beta")}`,
      viewMode: "tree",
    });
    expect(projectResult.columns.done.map((node) => node.thread.id)).toEqual([
      otherProjectThread.id,
    ]);
    expect(projectResult.projectOptions).toHaveLength(2);
  });

  it("groups three dispatched children under their parent even when that parent is outside the project filter", () => {
    const parent = makeThread({ id: ThreadId.make("dispatch-parent"), title: "审查问题清单" });
    const remote = EnvironmentId.make("env-remote");
    const remoteProject = { ...PROJECTS[1]!, environmentId: remote };
    const sameIdInRemote = makeThread({ ...parent, environmentId: remote, title: "无关会话" });
    const localProject = PROJECTS[0]!;
    const children = ["发版检查", "切号衔接", "修复提示词"].map((title, index) =>
      makeThread({
        id: ThreadId.make(`thread:delegated-task:${index}`),
        title,
        runtime: makeRuntime("running"),
        lineage: { parentThreadId: parent.id, relationshipToParent: "subagent" },
      }),
    );
    const linkedChild = makeThread({
      id: ThreadId.make("linked-task"),
      environmentId: remote,
      projectId: remoteProject.id,
      title: "联机任务",
      hasPendingApprovals: true,
      delegatedFrom: { environmentId: parent.environmentId, threadId: parent.id },
    });
    const threads = [sameIdInRemote, ...children, linkedChild, parent];
    const projects = [localProject, { ...localProject, environmentId: remote }, remoteProject];
    const result = buildPanoramicDashboard({ threads, projects });
    expect(result.columns.needs_you[0]?.children.map(({ thread }) => thread)).toEqual([
      linkedChild,
      ...children,
    ]);
    expect(result.columns.done[0]?.thread).toBe(sameIdInRemote);
    const missingParent = buildPanoramicDashboard({
      threads: [sameIdInRemote, ...children, linkedChild],
      projects,
    });
    expect(missingParent.columns.running.map(({ thread }) => thread)).toEqual(children);
    expect(missingParent.columns.needs_you[0]?.thread).toBe(linkedChild);
    expect(missingParent.columns.done[0]?.children).toEqual([]);

    const statusBoard = buildPanoramicDashboard({ threads, projects, viewMode: "flat" });
    expect(statusBoard.columns.needs_you[0]).toMatchObject({
      thread: linkedChild,
      parentTitle: parent.title,
      ownStatus: { labelKey: "Needs approval" },
    });
    const filtered = buildPanoramicDashboard({
      threads,
      projects,
      query: parent.title,
      projectKey: `${remote}:${remoteProject.id}`,
    });
    expect(filtered.columns.needs_you[0]?.thread).toBe(parent);
    expect(filtered.columns.needs_you[0]?.children.map(({ thread }) => thread)).toEqual([
      linkedChild,
    ]);
    expect(filtered.totalFilteredThreads).toBe(2);
    expect(
      groupPanoramicRoots(result.columns).map(({ roots }) => roots.map(({ thread }) => thread)),
    ).toEqual([[parent], [sameIdInRemote]]);
  });

  it("keeps children outside the selected project out of a matching parent's branch", () => {
    const parent = makeThread({ id: ThreadId.make("parent"), title: "总任务" });
    const child = makeThread({
      id: ThreadId.make("child"),
      projectId: ProjectId.make("proj-beta"),
      lineage: { parentThreadId: parent.id, relationshipToParent: "subagent" },
      runtime: makeRuntime("running"),
    });
    const result = buildPanoramicDashboard({
      threads: [parent, child],
      projects: PROJECTS,
      projectKey: `${parent.environmentId}:${parent.projectId}`,
    });
    expect(result.columns.done[0]?.thread).toBe(parent);
    expect(result.columns.done[0]?.children).toEqual([]);
    expect(result.totalFilteredThreads).toBe(1);
  });

  it("summarizes individual threads, filters by status, and sorts attention/running before done", () => {
    const doneFirstByTime = makeThread({
      id: ThreadId.make("done-new"),
      projectId: ProjectId.make("proj-alpha"),
      title: "刚完成的会话",
      updatedAt: "2026-11-27T12:00:00.000Z",
    });
    const failedOlder = makeThread({
      id: ThreadId.make("err-older"),
      projectId: ProjectId.make("proj-alpha"),
      title: "运行失败会话",
      latestRun: makeLatestRun("failed"),
      updatedAt: "2026-11-27T10:00:00.000Z",
    });
    const runningChild = makeThread({
      id: ThreadId.make("child-run"),
      projectId: ProjectId.make("proj-alpha"),
      title: "运行中子任务",
      runtime: makeRuntime("running"),
      lineage: { relationshipToParent: "subagent", parentThreadId: failedOlder.id },
      updatedAt: "2026-11-27T10:30:00.000Z",
    });
    const doneChild = makeThread({
      id: ThreadId.make("child-done"),
      projectId: ProjectId.make("proj-alpha"),
      title: "已完成子任务",
      lineage: { relationshipToParent: "subagent", parentThreadId: failedOlder.id },
      updatedAt: "2026-11-27T10:15:00.000Z",
    });
    const betaDone = makeThread({
      id: ThreadId.make("beta-done"),
      projectId: ProjectId.make("proj-beta"),
      title: "另一项目已完成",
      updatedAt: "2026-11-27T12:30:00.000Z",
    });

    const allThreads = [doneFirstByTime, failedOlder, runningChild, doneChild, betaDone];

    const allDashboard = buildPanoramicDashboard({ threads: allThreads, projects: PROJECTS });
    expect(allDashboard.summaryCounts).toEqual({
      total: 5,
      running: 1,
      attention: 1,
      needsYou: 0,
      error: 1,
      done: 3,
    });

    const groups = groupPanoramicRoots(allDashboard.columns);
    // proj-alpha has an error/running tree so it sorts before proj-beta even though proj-beta is newer.
    expect(groups.map((group) => group.title)).toEqual(["星尘主仓", "实验脚本"]);
    expect(groups[0]?.threadCount).toBe(4);
    expect(groups[0]?.roots.map((root) => root.thread.id)).toEqual([
      failedOlder.id,
      doneFirstByTime.id,
    ]);

    const attentionOnly = buildPanoramicDashboard({
      threads: allThreads,
      projects: PROJECTS,
      statusFilter: "attention",
    });
    // Summary counts stay based on pre-status threads so filter pills remain navigable.
    expect(attentionOnly.summaryCounts.total).toBe(5);
    expect(attentionOnly.totalFilteredThreads).toBe(1);
    expect(attentionOnly.columns.error[0]?.thread.id).toBe(failedOlder.id);
    expect(attentionOnly.columns.error[0]?.children).toEqual([]);

    const runningOnly = buildPanoramicDashboard({
      threads: allThreads,
      projects: PROJECTS,
      statusFilter: "running",
    });
    const runningGroups = groupPanoramicRoots(runningOnly.columns);
    expect(runningGroups[0]?.roots[0]?.thread.id).toBe(failedOlder.id);
    expect(runningGroups[0]?.roots[0]?.children.map((child) => child.thread.id)).toEqual([
      runningChild.id,
    ]);
  });

  it("collapses completed children beyond 3 and only archives safe completed subtasks", () => {
    const parent = makeThread({
      id: ThreadId.make("p-main"),
      title: "主控会话",
      latestRun: makeLatestRun("failed"),
    });
    const runningSub = makeThread({
      id: ThreadId.make("sub-run"),
      title: "运行中子任务",
      runtime: makeRuntime("running"),
      lineage: { relationshipToParent: "subagent", parentThreadId: parent.id },
      updatedAt: "2026-11-27T11:50:00.000Z",
    });
    const errorSub = makeThread({
      id: ThreadId.make("sub-err"),
      title: "失败子任务",
      latestRun: makeLatestRun("failed"),
      lineage: { relationshipToParent: "subagent", parentThreadId: parent.id },
      updatedAt: "2026-11-27T11:40:00.000Z",
    });
    const doneWithActiveGrandchild = makeThread({
      id: ThreadId.make("sub-done-parent"),
      title: "挂载活跃孙任务的已完成子任务",
      lineage: { relationshipToParent: "subagent", parentThreadId: parent.id },
      updatedAt: "2026-11-27T11:30:00.000Z",
    });
    const activeGrandchild = makeThread({
      id: ThreadId.make("grand-run"),
      title: "活跃孙任务",
      runtime: makeRuntime("running"),
      lineage: { relationshipToParent: "subagent", parentThreadId: doneWithActiveGrandchild.id },
      updatedAt: "2026-11-27T11:35:00.000Z",
    });
    const completedSubs = [1, 2, 3, 4, 5].map((index) =>
      makeThread({
        id: ThreadId.make(`sub-done-${index}`),
        title: `已完成子任务 ${index}`,
        lineage: { relationshipToParent: "subagent", parentThreadId: parent.id },
        updatedAt: `2026-11-27T10:0${index}:00.000Z`,
      }),
    );
    const completedGrandchild = makeThread({
      id: ThreadId.make("grand-done"),
      title: "已完成孙任务",
      lineage: { relationshipToParent: "subagent", parentThreadId: completedSubs[0]!.id },
      updatedAt: "2026-11-27T10:00:30.000Z",
    });

    const threads = [
      parent,
      runningSub,
      errorSub,
      doneWithActiveGrandchild,
      activeGrandchild,
      ...completedSubs,
      completedGrandchild,
    ];

    const dashboard = buildPanoramicDashboard({ threads, projects: PROJECTS });
    const parentNode = dashboard.columns.error[0] ?? dashboard.columns.running[0];
    expect(parentNode?.thread.id).toBe(parent.id);

    const split = splitPanoramicChildren(parentNode!.children);
    expect(split.active.map((node) => node.thread.id)).toEqual([
      errorSub.id,
      runningSub.id,
      doneWithActiveGrandchild.id,
    ]);
    expect(split.completed).toHaveLength(5);
    expect(split.visible).toHaveLength(6);
    expect(split.hiddenCompleted).toHaveLength(2);

    const archivable = collectArchivableCompletedSubtasks(parentNode!);
    const archivableIds = archivable.map((node) => node.thread.id);
    expect(archivableIds).toContain(completedGrandchild.id);
    for (const sub of completedSubs) {
      expect(archivableIds).toContain(sub.id);
    }
    expect(archivableIds).not.toContain(runningSub.id);
    expect(archivableIds).not.toContain(errorSub.id);
    expect(archivableIds).not.toContain(doneWithActiveGrandchild.id);
    expect(archivableIds).not.toContain(activeGrandchild.id);
    // Deepest completed grandchild comes before its completed parent.
    expect(archivableIds.indexOf(completedGrandchild.id)).toBeLessThan(
      archivableIds.indexOf(completedSubs[0]!.id),
    );

    // Even when filtered to "done", archivableCompletedByParent still protects doneWithActiveGrandchild.
    const doneOnlyDashboard = buildPanoramicDashboard({
      threads,
      projects: PROJECTS,
      statusFilter: "done",
    });
    const safeMapIds = (
      doneOnlyDashboard.archivableCompletedByParent.get(parentNode!.key) ?? []
    ).map((node) => node.thread.id);
    expect(safeMapIds).not.toContain(doneWithActiveGrandchild.id);
    expect(safeMapIds).toHaveLength(6);
  });

  it("formats compact relative time and dispatches stardust:open-in-split event", () => {
    const now = Date.parse("2026-11-27T12:00:00.000Z");
    expect(formatCompactRelativeTime("2026-11-27T11:59:40.000Z", now, "zh-CN")).toBe("刚刚");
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
});
