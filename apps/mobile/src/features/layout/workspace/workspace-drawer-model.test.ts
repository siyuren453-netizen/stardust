import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { connectedFeatures } from "./optional-features";
import {
  buildDrawerThreadSummary,
  pendingApprovalSessionKeys,
  DRAWER_FILTER_ORDER,
  DRAWER_PRIMARY_ENTRIES,
  drawerMoreEntries,
} from "./workspace-drawer-model";

const ENV_ID = EnvironmentId.make("env-local");
const PROJ_STARDUST = ProjectId.make("proj-stardust");
const PROJ_THESIS = ProjectId.make("proj-thesis");

function makeThread(
  id: string,
  overrides: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell {
  return {
    environmentId: ENV_ID,
    id: ThreadId.make(id),
    projectId: PROJ_STARDUST,
    title: `Thread ${id}`,
    modelSelection: { provider: "claudeAgent", model: "claude-opus-4-6" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdAt: "2026-12-09T10:00:00.000Z",
    updatedAt: "2026-12-09T12:00:00.000Z",
    archivedAt: null,
    deletedAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    source: {
      id: ThreadId.make(id),
      projectId: PROJ_STARDUST,
      title: `Thread ${id}`,
      createdAt: "2026-12-09T10:00:00.000Z",
      updatedAt: "2026-12-09T12:00:00.000Z",
      modelSelection: { provider: "claudeAgent", model: "claude-opus-4-6" },
      runtimeMode: "approval-required",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      creationSource: "mobile",
      lineage: { parentThreadId: null, relationshipToParent: null },
      latestVisibleMessage: { text: "Done", createdAt: "2026-12-09T12:00:00.000Z" },
      pendingBackgroundTasks: [],
    },
    pendingBackgroundTasks: [],
    runtime: {
      status: "completed",
      providerName: "claudeAgent",
      lastError: null,
      pendingBackgroundTasks: [],
    },
    ...overrides,
  } as unknown as EnvironmentThreadShell;
}

describe("workspace drawer model", () => {
  it("keeps the core tools outside More and preserves all filters", () => {
    expect(
      DRAWER_PRIMARY_ENTRIES.map((entry) => entry.id),
      "Core entries must not move into More or Me.",
    ).toEqual(["fileTransfer", "usage", "aiGuard"]);
    expect(DRAWER_FILTER_ORDER).toEqual(["approval", "all", "running", "subtasks", "archived"]);
  });

  it("ignores missing settings and offline hosts and combines connected hosts", () => {
    const connected = { phase: "connected" };
    const features = connectedFeatures([
      { connection: connected },
      { connection: connected, serverConfig: { settings: {} } },
      {
        connection: { phase: "offline" },
        serverConfig: { settings: { issuesEnabled: true, scheduledTasksEnabled: true } },
      },
      { connection: connected, serverConfig: { settings: { pullRequestsEnabled: true } } },
      { connection: connected, serverConfig: { settings: { workflowsEnabled: true } } },
    ]);
    expect(
      drawerMoreEntries(features).map((entry) => entry.id),
      "Optional entries must follow their switches.",
    ).toEqual(["discussionRoom", "systemMetrics", "workflows", "pullRequests"]);
  });

  it("counts each main session as 1 item, attaches subtasks under parent, and bubbles pending approval", () => {
    const parent = makeThread("main-1", {
      title: "Fix narrow quota bar",
      runtime: {
        status: "running",
        providerName: "claudeAgent",
        lastError: null,
        pendingBackgroundTasks: [],
      } as unknown as EnvironmentThreadShell["runtime"],
    });
    const child = makeThread("sub-1", {
      title: "Inspect CSS media query",
      hasPendingApprovals: true,
      delegatedFrom: {
        environmentId: ENV_ID,
        threadId: ThreadId.make("main-1"),
        title: "Fix narrow quota bar",
      } as EnvironmentThreadShell["delegatedFrom"],
    });
    const completed = makeThread("main-2", {
      hasPendingUserInput: true,
      projectId: PROJ_THESIS,
      title: "Ablation table",
      updatedAt: "2026-12-08T10:00:00.000Z",
    });

    const projectByKey = new Map([
      [`${ENV_ID}:${PROJ_STARDUST}`, { title: "stardust" }],
      [`${ENV_ID}:${PROJ_THESIS}`, { title: "毕设" }],
    ]);

    const summary = buildDrawerThreadSummary({
      threads: [parent, child, completed],
      projectByKey,
      noProjectLabel: "无项目",
      timeBucketLabels: {
        today: "今天",
        yesterday: "昨天",
        last7Days: "近 7 天",
        earlier: "更早",
      },
      filter: "all",
      groupMode: "project",
      query: "",
      nowMs: Date.parse("2026-12-09T14:00:00.000Z"),
    });

    expect(summary.mainThreads).toHaveLength(2);
    expect(summary.subtaskThreads).toHaveLength(1);
    expect(summary.approvalCount).toBe(1);
    expect(
      pendingApprovalSessionKeys([
        { ...parent, hasPendingApprovals: true },
        child,
        completed,
        makeThread("error", { runtime: { ...parent.runtime!, status: "failed" } }),
      ]),
    ).toEqual(new Set([`${ENV_ID}:main-1`]));
    expect(summary.mainThreads[0]?.subtaskCount).toBe(1);
    expect(summary.mainThreads[0]?.statusKind).toBe("approval");
    expect(summary.groups.map((g) => g.title)).toEqual(["stardust", "毕设"]);

    const subtasksOnly = buildDrawerThreadSummary({
      threads: [parent, child, completed],
      projectByKey,
      noProjectLabel: "无项目",
      timeBucketLabels: {
        today: "今天",
        yesterday: "昨天",
        last7Days: "近 7 天",
        earlier: "更早",
      },
      filter: "subtasks",
      groupMode: "time",
      query: "",
      nowMs: Date.parse("2026-12-09T14:00:00.000Z"),
    });

    expect(subtasksOnly.groups).toHaveLength(1);
    expect(subtasksOnly.groups[0]?.title).toBe("今天");
    expect(subtasksOnly.groups[0]?.items.map((item) => item.thread.title)).toEqual([
      "Inspect CSS media query",
    ]);

    const archivedThread = makeThread("arch-1", {
      title: "Archived old layout",
      archivedAt: "2026-12-08T08:00:00.000Z",
      updatedAt: "2026-12-08T08:00:00.000Z",
    });
    const archivedView = buildDrawerThreadSummary({
      threads: [parent, child, completed],
      archivedThreads: [archivedThread],
      projectByKey,
      noProjectLabel: "无项目",
      timeBucketLabels: {
        today: "今天",
        yesterday: "昨天",
        last7Days: "近 7 天",
        earlier: "更早",
      },
      filter: "archived",
      groupMode: "project",
      query: "",
      nowMs: Date.parse("2026-12-09T14:00:00.000Z"),
    });
    expect(archivedView.archivedCount).toBe(1);
    expect(archivedView.groups[0]?.items.map((item) => item.thread.title)).toEqual([
      "Archived old layout",
    ]);
  });
});
