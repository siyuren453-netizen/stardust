import {
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import type { QuotaAccount } from "@t3tools/shared/usageLimits";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  OPEN_IN_SPLIT_EVENT,
  PANORAMIC_COLUMN_ORDER,
  buildPanoramicDashboard,
  buildPanoramicQuotaSummary,
  classifyPanoramicThreadStatus,
  dispatchOpenInSplitEvent,
  formatCompactRelativeTime,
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
    expect(PANORAMIC_COLUMN_ORDER).toEqual(["running", "needs_you", "done", "error"]);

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

  it("summarizes multi-account quota windows sorted by tightest remaining percentage", () => {
    const now = Date.parse("2026-11-27T12:00:00.000Z");
    const accounts: QuotaAccount[] = [
      {
        id: "acc-codex",
        driver: ProviderDriverKind.make("codex"),
        label: "Codex",
        alias: "1 · Plus",
        title: "Codex 主号",
        name: "Codex 主号",
        connected: true,
        failed: false,
        instances: [],
        limits: {
          checkedAt: "2026-11-27T11:58:00.000Z",
          windows: [
            {
              id: "weekly",
              kind: "weekly",
              label: "Weekly",
              usedPercent: 30,
              resetsAt: "2026-12-01T00:00:00.000Z",
              windowDurationMins: 10080,
            },
            {
              id: "session",
              kind: "session",
              label: "5h",
              usedPercent: 88,
              resetsAt: "2026-11-27T14:30:00.000Z",
              windowDurationMins: 300,
            },
          ],
        },
      },
      {
        id: "acc-claude",
        driver: ProviderDriverKind.make("claudeAgent"),
        label: "Claude",
        alias: "1 · Max",
        title: "Claude",
        name: "",
        connected: true,
        failed: false,
        instances: [],
        limits: {
          checkedAt: "2026-11-27T11:59:00.000Z",
          windows: [
            {
              id: "session",
              kind: "session",
              label: "5h",
              usedPercent: 25,
              resetsAt: "2026-11-27T15:00:00.000Z",
              windowDurationMins: 300,
            },
          ],
        },
      },
      {
        id: "acc-unsupported",
        driver: ProviderDriverKind.make("pi"),
        label: "Pi",
        alias: "1",
        title: "Pi",
        name: "",
        connected: true,
        failed: false,
        instances: [],
        limits: {
          checkedAt: "2026-11-27T11:59:00.000Z",
          windows: [],
          unavailable: { reason: "unsupported", message: "none" },
        },
      },
    ];

    const summary = buildPanoramicQuotaSummary(accounts, now);
    expect(summary.accountCount).toBe(2);
    expect(summary.lowestRemaining).toBe(12);
    expect(summary.tightAccountCount).toBe(1);
    expect(summary.tone).toBe("danger");
    expect(summary.accounts[0]?.id).toBe("acc-codex");
    expect(summary.accounts[0]?.primaryWindow.kind).toBe("session");
    expect(summary.accounts[0]?.weeklyWindow?.remainingPercent).toBe(70);
    expect(summary.accounts[1]?.tone).toBe("healthy");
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
