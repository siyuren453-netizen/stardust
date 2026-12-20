import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { isSidebarUtilityPage } from "../components/sidebar/mainAppLocation";
import { summarizeAssistantHubStatus } from "./assistantHub.logic";
import {
  collectActiveAssistantFamilyRoots,
  createIncrementalThreadFamilyMounter,
  isDedicatedDockPath,
  resolveButlerSidebarIndicator,
  resolveOverviewSidebarIndicator,
  resolvePrimaryNavigationActiveFlags,
} from "./AssistantSidebarEntry";

const ENV_ID = EnvironmentId.make("env-sidebar-test");
const PROJ_ID = ProjectId.make("proj-sidebar");

function makeThread(
  overrides: Partial<EnvironmentThreadShell> & { readonly id: ThreadId; readonly title: string },
): EnvironmentThreadShell {
  return {
    environmentId: ENV_ID,
    projectId: PROJ_ID,
    providerInstanceId: ProviderInstanceId.make("claudeAgent"),
    modelSelection: {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-opus-4-6",
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    lineage: { relationshipToParent: null, parentThreadId: null, rootThreadId: overrides.id },
    forkedFrom: null,
    linkOrigin: null,
    delegatedFrom: null,
    workflowRun: null,
    activeProviderThreadId: null,
    latestRun: null,
    runtime: null,
    blockedOnThreadWait: false,
    latestUserMessageAt: "2026-11-30T00:00:00.000Z",
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    goal: null,
    itemCount: 2,
    visibleItemCount: 2,
    createdAt: "2026-11-30T00:00:00.000Z",
    updatedAt: "2026-11-30T00:00:00.000Z",
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    pinOrderKey: null,
    activeOrderKey: null,
    pullRequests: [],
    deletedAt: null,
    source: {} as EnvironmentThreadShell["source"],
    ...overrides,
  };
}

describe("AssistantSidebarEntry incremental active-family mounting", () => {
  it("mounts zero families when all assistants and conversations are idle", () => {
    const idleAssistant = makeThread({
      id: ThreadId.make("assistant-idle"),
      title: "Idle Assistant",
      assistantProfile: { kind: "assistant", preset: "research", role: "Research" },
      assistantReply: {
        text: "Finished yesterday",
        updatedAt: "2026-11-29T00:00:00.000Z",
      },
      latestRun: {
        runId: RunId.make("run-done"),
        status: "completed",
        requestedAt: "2026-11-29T00:00:00.000Z",
        startedAt: "2026-11-29T00:00:01.000Z",
        completedAt: "2026-11-29T00:01:00.000Z",
        assistantMessageId: null,
      },
    });
    const idleFollowUp = makeThread({
      id: ThreadId.make("conv-idle"),
      title: "Old follow-up",
      assistantConversationOf: idleAssistant.id,
    });

    const summary = summarizeAssistantHubStatus({
      threads: [idleAssistant, idleFollowUp],
      environmentId: ENV_ID,
    });

    expect(collectActiveAssistantFamilyRoots(summary)).toEqual([]);
  });

  it("collects only active/running assistant conversations and parents of running delegated tasks", () => {
    const idleAssistant = makeThread({
      id: ThreadId.make("assistant-idle"),
      title: "Idle Assistant",
      assistantProfile: { kind: "assistant", preset: "writing", role: "Writing" },
    });
    const activeAssistant = makeThread({
      id: ThreadId.make("assistant-active"),
      title: "Dev Assistant",
      assistantProfile: { kind: "assistant", preset: "development", role: "Dev" },
    });
    const idleConv = makeThread({
      id: ThreadId.make("conv-old"),
      title: "Old finished conversation",
      assistantConversationOf: activeAssistant.id,
    });
    const runningConv = makeThread({
      id: ThreadId.make("conv-running"),
      title: "Running conversation",
      assistantConversationOf: activeAssistant.id,
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-1"),
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        providerName: "Claude",
        lastError: null,
        updatedAt: "2026-11-30T01:00:00.000Z",
      },
    });
    const delegatedHostConv = makeThread({
      id: ThreadId.make("conv-delegated-host"),
      title: "Conversation that delegated work",
      assistantConversationOf: activeAssistant.id,
    });
    const runningDelegatedTask = makeThread({
      id: ThreadId.make("task-running"),
      title: "Delegated child task",
      delegatedFrom: {
        ...scopeThreadRef(ENV_ID, delegatedHostConv.id),
        title: delegatedHostConv.title,
      },
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-2"),
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        providerName: "Claude",
        lastError: null,
        updatedAt: "2026-11-30T01:02:00.000Z",
      },
    });

    const summary = summarizeAssistantHubStatus({
      threads: [
        idleAssistant,
        activeAssistant,
        idleConv,
        runningConv,
        delegatedHostConv,
        runningDelegatedTask,
      ],
      environmentId: ENV_ID,
    });

    const roots = collectActiveAssistantFamilyRoots(summary);
    const keys = roots.map(scopedThreadKey);
    expect(keys).toEqual([
      scopedThreadKey(scopeThreadRef(ENV_ID, runningConv.id)),
      scopedThreadKey(scopeThreadRef(ENV_ID, delegatedHostConv.id)),
    ]);
    expect(keys).not.toContain(scopedThreadKey(scopeThreadRef(ENV_ID, idleAssistant.id)));
    expect(keys).not.toContain(scopedThreadKey(scopeThreadRef(ENV_ID, idleConv.id)));
  });

  it("incrementally mounts only added IDs and unmounts only removed IDs without churning unchanged entries on reorder", () => {
    const refA = scopeThreadRef(ENV_ID, ThreadId.make("fam-a"));
    const refB = scopeThreadRef(ENV_ID, ThreadId.make("fam-b"));
    const refC = scopeThreadRef(ENV_ID, ThreadId.make("fam-c"));

    const mountedEvents: string[] = [];
    const unmountedEvents: string[] = [];
    const mountFamily = vi.fn((environmentId: EnvironmentId, threadId: ThreadId) => {
      const key = `${environmentId}:${threadId}`;
      mountedEvents.push(key);
      return () => {
        unmountedEvents.push(key);
      };
    });

    const mounter = createIncrementalThreadFamilyMounter(mountFamily);

    // Initial mount of [A, B]
    mounter.sync([refA, refB]);
    expect(mountedEvents).toEqual([`${ENV_ID}:fam-a`, `${ENV_ID}:fam-b`]);
    expect(unmountedEvents).toEqual([]);

    // Reordering to [B, A] must NOT unmount or remount anything!
    mounter.sync([refB, refA]);
    expect(mountedEvents).toEqual([`${ENV_ID}:fam-a`, `${ENV_ID}:fam-b`]);
    expect(unmountedEvents).toEqual([]);

    // Adding C mounts ONLY C.
    mounter.sync([refB, refC, refA]);
    expect(mountedEvents).toEqual([`${ENV_ID}:fam-a`, `${ENV_ID}:fam-b`, `${ENV_ID}:fam-c`]);
    expect(unmountedEvents).toEqual([]);

    // Removing A unmounts ONLY A; B and C stay untouched.
    mounter.sync([refC, refB]);
    expect(mountedEvents).toEqual([`${ENV_ID}:fam-a`, `${ENV_ID}:fam-b`, `${ENV_ID}:fam-c`]);
    expect(unmountedEvents).toEqual([`${ENV_ID}:fam-a`]);
    expect(mounter.mountedKeys()).toEqual([scopedThreadKey(refB), scopedThreadKey(refC)]);

    // Dispose releases remaining mounted entries cleanly.
    mounter.dispose();
    expect(unmountedEvents).toEqual([`${ENV_ID}:fam-a`, `${ENV_ID}:fam-b`, `${ENV_ID}:fam-c`]);
    expect(mounter.mountedKeys()).toEqual([]);
  });

  it("resolves lightweight butler sidebar row status in priority order and stays silent when idle", () => {
    expect(
      resolveButlerSidebarIndicator({
        badgeKind: "none",
        waitingCount: 0,
        errorCount: 0,
        runningCount: 0,
        unreadCount: 0,
      }),
    ).toBeNull();
    expect(
      resolveButlerSidebarIndicator({
        badgeKind: "waiting",
        waitingCount: 2,
        errorCount: 1,
        runningCount: 3,
        unreadCount: 4,
      }),
    ).toEqual({ kind: "waiting", count: 2 });
    expect(
      resolveButlerSidebarIndicator({
        badgeKind: "error",
        waitingCount: 0,
        errorCount: 1,
        runningCount: 2,
        unreadCount: 1,
      }),
    ).toEqual({ kind: "error", count: 1 });
    expect(
      resolveButlerSidebarIndicator({
        badgeKind: "working",
        waitingCount: 0,
        errorCount: 0,
        runningCount: 3,
        unreadCount: 2,
      }),
    ).toEqual({ kind: "working", count: 3 });
    expect(
      resolveButlerSidebarIndicator({
        badgeKind: "unread",
        waitingCount: 0,
        errorCount: 0,
        runningCount: 0,
        unreadCount: 5,
      }),
    ).toEqual({ kind: "unread", count: 5 });
  });

  it("aggregates assistant statuses across multiple connected hosts via environmentIds", () => {
    const hostA = EnvironmentId.make("env-host-a");
    const hostB = EnvironmentId.make("env-host-b");
    const botA = makeThread({
      environmentId: hostA,
      id: ThreadId.make("bot-a"),
      title: "Host A Butler",
      assistantProfile: { kind: "butler", preset: "butler", role: "Butler" },
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-a"),
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        providerName: "Claude",
        lastError: null,
        updatedAt: "2026-11-30T02:00:00.000Z",
      },
    });
    const botB = makeThread({
      environmentId: hostB,
      id: ThreadId.make("bot-b"),
      title: "Host B Dev",
      assistantProfile: { kind: "assistant", preset: "development", role: "Dev" },
      hasPendingApprovals: true,
    });
    const ignoredHostC = makeThread({
      environmentId: EnvironmentId.make("env-host-c"),
      id: ThreadId.make("bot-c"),
      title: "Host C Bot",
      assistantProfile: { kind: "assistant", preset: "research", role: "Research" },
      hasPendingApprovals: true,
    });

    const summary = summarizeAssistantHubStatus({
      threads: [botA, botB, ignoredHostC],
      environmentId: null,
      environmentIds: [hostA, hostB],
    });
    expect(summary.groups).toHaveLength(2);
    expect(summary.runningCount).toBe(1);
    expect(summary.waitingCount).toBe(1);
    expect(summary.badgeKind).toBe("waiting");
  });

  it("treats /overview, /board and other dedicated dock routes as non-chat paths", () => {
    expect(isSidebarUtilityPage("/overview")).toBe(true);
    expect(isSidebarUtilityPage("/board")).toBe(true);
    expect(isDedicatedDockPath("/overview")).toBe(true);
    expect(isDedicatedDockPath("/board")).toBe(true);
    expect(isDedicatedDockPath("/bots")).toBe(true);
    expect(isDedicatedDockPath("/bots/detail")).toBe(true);
    expect(isDedicatedDockPath("/transfer")).toBe(true);
    expect(isDedicatedDockPath("/metrics")).toBe(true);
    expect(isDedicatedDockPath("/mail")).toBe(true);
    expect(isDedicatedDockPath("/settings/general")).toBe(true);
    expect(isDedicatedDockPath("/usage")).toBe(true);
    expect(isDedicatedDockPath("/")).toBe(false);
    expect(isDedicatedDockPath("/env-1/thread-1")).toBe(false);
  });

  it("maps /overview and /board to distinct active primary rail items", () => {
    expect(resolvePrimaryNavigationActiveFlags("/overview")).toMatchObject({
      isOverview: true,
      isBoard: false,
      isChat: false,
    });
    expect(resolvePrimaryNavigationActiveFlags("/board")).toMatchObject({
      isOverview: false,
      isBoard: true,
      isChat: false,
    });
    expect(resolvePrimaryNavigationActiveFlags("/env-1/thread-1")).toMatchObject({
      isOverview: false,
      isBoard: false,
      isChat: true,
    });
  });

  it("keeps Bots active when viewing Bot settings", () => {
    const pathname = "/bots/assistant-one/settings";
    expect(isSidebarUtilityPage(pathname)).toBe(true);
    expect(resolvePrimaryNavigationActiveFlags(pathname)).toMatchObject({
      isBots: true,
      isChat: false,
    });
  });

  it("resolves overview board activity dot prioritizing attention over running and respecting readable environments", () => {
    const readable = new Set([ENV_ID]);
    const idleThread = makeThread({ id: ThreadId.make("t-idle"), title: "Idle" });
    const runningThread = makeThread({
      id: ThreadId.make("t-run"),
      title: "Running",
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-live"),
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        providerName: "Claude",
        lastError: null,
        updatedAt: "2026-11-30T03:00:00.000Z",
      },
    });
    const attentionThread = makeThread({
      id: ThreadId.make("t-wait"),
      title: "Needs approval",
      hasPendingApprovals: true,
    });
    const otherHostAttention = makeThread({
      environmentId: EnvironmentId.make("env-other"),
      id: ThreadId.make("t-other"),
      title: "Other host",
      hasPendingApprovals: true,
    });

    expect(resolveOverviewSidebarIndicator([idleThread, otherHostAttention], readable)).toBeNull();
    expect(resolveOverviewSidebarIndicator([idleThread, runningThread], readable)).toEqual({
      kind: "running",
      count: 1,
    });
    expect(
      resolveOverviewSidebarIndicator([idleThread, runningThread, attentionThread], readable),
    ).toEqual({
      kind: "attention",
      count: 1,
    });
  });
});
