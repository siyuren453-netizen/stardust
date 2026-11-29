import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildMobileAssistantCards,
  collectMobileAssistantFamilyRoots,
  createAssistantPresetDraft,
  hasUnreadDelegatedTask,
  recordMobileLocalVisit,
  summarizeMobileAssistantHubStatus,
  type MobileAssistantThread,
} from "./assistantProfiles";

const ENV_ID = EnvironmentId.make("env-sync-test");

function makeThread(
  id: string,
  overrides: Partial<MobileAssistantThread> = {},
): MobileAssistantThread {
  return {
    id,
    environmentId: ENV_ID,
    title: id,
    createdAt: "2026-11-29T01:00:00.000Z",
    updatedAt: "2026-11-29T01:00:00.000Z",
    deletedAt: null,
    archivedAt: null,
    ...overrides,
  };
}

describe("mobile assistant delegated task status and unread badge sync", () => {
  it("propagates live delegated task running/waiting/error/unread counts onto assistant cards and hub summary", () => {
    const butler = makeThread("t-butler", {
      title: "常驻管家",
      assistantProfile: createAssistantPresetDraft("butler").profile,
      lastVisitedAt: "2026-11-29T05:00:00.000Z",
    });
    const butlerFollowUp = makeThread("t-butler-conv-2", {
      title: "统筹对话",
      assistantConversationOf: "t-butler",
      createdAt: "2026-11-29T04:00:00.000Z",
      lastVisitedAt: "2026-11-29T05:00:00.000Z",
    });
    const butlerWaitingTask = makeThread("t-delegated-wait", {
      title: "等待审批的子任务",
      delegatedFrom: { environmentId: ENV_ID, threadId: "t-butler-conv-2" } as never,
      hasPendingApprovals: true,
      runtime: { status: "running" },
      updatedAt: "2026-11-29T05:10:00.000Z",
    });
    const butlerDoneUnread = makeThread("t-delegated-done", {
      title: "已完成未读任务",
      delegatedFrom: { environmentId: ENV_ID, threadId: "t-butler-conv-2" } as never,
      lastVisitedAt: "2026-11-29T04:30:00.000Z",
      latestRun: {
        status: "completed",
        completedAt: "2026-11-29T05:12:00.000Z",
      },
      updatedAt: "2026-11-29T05:12:00.000Z",
    });

    const dev = makeThread("t-dev", {
      title: "代码开发",
      assistantProfile: createAssistantPresetDraft("development").profile,
      lastVisitedAt: "2026-11-29T05:00:00.000Z",
    });
    const devRunningChild = makeThread("t-dev-child", {
      title: "后台构建任务",
      lineage: { relationshipToParent: "subagent", parentThreadId: "t-dev" },
      runtime: { status: "running" },
      updatedAt: "2026-11-29T05:15:00.000Z",
    });

    const writer = makeThread("t-writer", {
      title: "写作",
      assistantProfile: createAssistantPresetDraft("writing").profile,
      lastVisitedAt: "2026-11-29T05:00:00.000Z",
    });
    const writerFailedChild = makeThread("t-writer-child", {
      title: "失败的排版任务",
      delegatedFrom: { environmentId: ENV_ID, threadId: "t-writer" } as never,
      latestRun: { status: "failed", completedAt: "2026-11-29T05:14:00.000Z" },
      updatedAt: "2026-11-29T05:14:00.000Z",
    });

    const threads = [
      butler,
      butlerFollowUp,
      butlerWaitingTask,
      butlerDoneUnread,
      dev,
      devRunningChild,
      writer,
      writerFailedChild,
    ];

    const hub = buildMobileAssistantCards({ threads, environmentId: ENV_ID });

    const butlerCard = hub.configured.find((card) => card.thread.id === "t-butler");
    const devCard = hub.configured.find((card) => card.thread.id === "t-dev");
    const writerCard = hub.configured.find((card) => card.thread.id === "t-writer");

    // Butler itself is idle, but its delegated child requires approval -> waiting mood + badge counts
    expect(butlerCard).toMatchObject({
      mood: "waiting",
      waitingCount: 1,
      delegatedCount: 2,
      unreadCount: 1,
      unread: true,
    });
    expect(devCard).toMatchObject({
      mood: "working",
      runningCount: 1,
      delegatedCount: 1,
    });
    expect(writerCard).toMatchObject({
      mood: "error",
      errorCount: 1,
      delegatedCount: 1,
      unreadCount: 1,
    });

    // Hub-wide summary prioritizes waiting > error > working > unread
    expect(hub.summary).toEqual({
      runningCount: 1,
      waitingCount: 1,
      errorCount: 1,
      unreadCount: 2,
      delegatedCount: 4,
      badgeKind: "waiting",
    });
    expect(summarizeMobileAssistantHubStatus({ threads, environmentId: ENV_ID })).toEqual(
      hub.summary,
    );

    // Family roots cover both assistant roots and their follow-up conversations
    const roots = collectMobileAssistantFamilyRoots(hub.groups);
    expect(roots.map((ref) => String(ref.threadId))).toEqual(
      expect.arrayContaining(["t-butler", "t-butler-conv-2", "t-dev", "t-writer"]),
    );
  });

  it("clears unread badges immediately when recording local visits for conversations or delegated tasks", () => {
    const butler = makeThread("t-butler", {
      assistantProfile: createAssistantPresetDraft("butler").profile,
      assistantReply: { text: "新进展已整理", updatedAt: "2026-11-29T06:00:00.000Z" },
      lastVisitedAt: "2026-11-29T05:00:00.000Z",
    });
    const delegated = makeThread("t-del", {
      delegatedFrom: { environmentId: ENV_ID, threadId: "t-butler" } as never,
      latestRun: { status: "completed", completedAt: "2026-11-29T06:05:00.000Z" },
      lastVisitedAt: "2026-11-29T05:00:00.000Z",
    });

    expect(hasUnreadDelegatedTask(delegated)).toBe(true);

    let visits: Record<string, string> = {};
    visits = recordMobileLocalVisit(visits, `${ENV_ID}:t-butler`, "2026-11-29T06:10:00.000Z");
    visits = recordMobileLocalVisit(visits, `${ENV_ID}:t-del`, "2026-11-29T06:10:00.000Z");

    expect(hasUnreadDelegatedTask(delegated, visits[`${ENV_ID}:t-del`])).toBe(false);

    const afterVisit = buildMobileAssistantCards({
      threads: [butler, delegated],
      environmentId: ENV_ID,
      localVisitsByKey: visits,
    });
    expect(afterVisit.configured[0]?.unread).toBe(false);
    expect(afterVisit.configured[0]?.unreadCount).toBe(0);
    expect(afterVisit.tasks[0]?.unread).toBe(false);
    expect(afterVisit.summary.unreadCount).toBe(0);
    expect(afterVisit.summary.badgeKind).toBe("none");
  });
});
