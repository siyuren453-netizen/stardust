// @effect-diagnostics nodeBuiltinImport:off - includes static source guard for assistant conversation timeline.
import { EnvironmentId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  assistantThreadKey,
  buildAssistantGroups,
  collectAssistantFamilyRoots,
  createAssistantPreset,
  filterAssistantHub,
  hasUnreadAssistantReply,
  hasUnreadDelegatedTask,
  latestAssistantReplyPreview,
  SPECIALIST_PRESETS,
  summarizeAssistantHubStatus,
} from "./assistantHub.logic";

type Thread = Parameters<typeof buildAssistantGroups>[0][number];

const local = EnvironmentId.make("local");
const remote = EnvironmentId.make("remote");

function thread(id: string, overrides: Partial<Thread> = {}): Thread {
  const threadId = ThreadId.make(id);
  return {
    environmentId: local,
    id: threadId,
    title: id,
    modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "demo" },
    createdAt: "2026-11-27T10:00:00.000Z",
    updatedAt: "2026-11-27T10:00:00.000Z",
    latestUserMessageAt: null,
    lastVisitedAt: null,
    deletedAt: null,
    archivedAt: null,
    lineage: { parentThreadId: null, rootThreadId: threadId, relationshipToParent: null },
    delegatedFrom: null,
    ...overrides,
  };
}

describe("assistant hub", () => {
  it("generates localized profiles with stable identities and distinct job instructions", () => {
    const profiles = SPECIALIST_PRESETS.map((preset) => createAssistantPreset(preset, "zh"));
    expect(profiles.map(({ name }) => name)).toEqual([
      "情报员",
      "代码开发",
      "设计与调研",
      "写作",
      "PPT 助手",
      "科研助理",
    ]);
    expect(profiles.map(({ profile }) => profile.preset)).toEqual(SPECIALIST_PRESETS);
    expect(new Set(profiles.map(({ profile }) => profile.instructions)).size).toBe(6);
    expect(
      profiles.every(
        ({ profile }) =>
          profile.kind === "assistant" &&
          /\p{Script=Han}/u.test(profile.role) &&
          /\p{Script=Han}/u.test(profile.instructions),
      ),
    ).toBe(true);
    expect(createAssistantPreset("butler", "en").profile).toMatchObject({
      kind: "butler",
      preset: "butler",
    });
  });

  it("pins the butler and searches visible assistants and their conversation history", () => {
    const butler = thread("butler", {
      assistantProfile: createAssistantPreset("butler", "zh").profile,
    });
    const writer = thread("Writer", {
      assistantProfile: createAssistantPreset("writing", "zh").profile,
      updatedAt: "2026-11-28T11:00:00.000Z",
    });
    const chat = thread("Draft", {
      assistantConversationOf: writer.id,
      createdAt: "2026-11-28T10:00:00.000Z",
      assistantReply: { text: "Release draft", updatedAt: "2026-11-28T12:00:00.000Z" },
    });
    const threads = [
      writer,
      chat,
      butler,
      thread("archived", { assistantProfile: writer.assistantProfile, archivedAt: chat.createdAt }),
      thread("other-host", { assistantProfile: writer.assistantProfile, environmentId: remote }),
    ];
    const groups = buildAssistantGroups(threads, local);
    expect(groups.map(({ assistant }) => assistant.id)).toEqual([butler.id, writer.id]);
    expect(groups[1]?.history.map(({ id }) => id)).toEqual([chat.id, writer.id]);
    expect(groups[1]?.latestActivityAt).toBe(chat.assistantReply?.updatedAt);
    const result = filterAssistantHub({
      threads,
      groups,
      filter: "Assistant",
      query: " ＲＥＬＥＡＳＥ ",
    });
    expect(result.assistants.map(({ assistant }) => assistant.id)).toEqual([writer.id]);
    expect(result.tasks).toEqual([]);
    expect(hasUnreadAssistantReply(chat)).toBe(true);
    expect(hasUnreadAssistantReply(chat, chat.assistantReply?.updatedAt)).toBe(false);
  });

  it("lists nested and remote task sessions tied to the selected host's assistants", () => {
    const butler = thread("butler", {
      assistantProfile: createAssistantPreset("butler", "zh").profile,
    });
    const chat = thread("chat", { assistantConversationOf: butler.id });
    const localChild = thread("local-task", {
      lineage: {
        parentThreadId: chat.id,
        rootThreadId: butler.id,
        relationshipToParent: "subagent",
      },
    });
    const linkedChild = thread("linked-task", {
      environmentId: remote,
      delegatedFrom: { environmentId: local, threadId: localChild.id, title: localChild.title },
      updatedAt: "2026-11-29T10:00:00.000Z",
    });
    const fork = thread("ordinary-fork", {
      lineage: { parentThreadId: butler.id, rootThreadId: butler.id, relationshipToParent: "fork" },
    });
    const unrelated = thread("unrelated", {
      environmentId: remote,
      delegatedFrom: { environmentId: remote, threadId: butler.id, title: butler.title },
    });
    const archived = thread("archived", {
      lineage: localChild.lineage,
      archivedAt: chat.createdAt,
    });
    const threads = [fork, unrelated, archived, chat, localChild, linkedChild, butler];
    const groups = buildAssistantGroups(threads, local);
    const result = filterAssistantHub({ threads, groups, filter: "Delegated tasks", query: "" });
    expect(result.assistants).toEqual([]);
    expect(result.tasks).toEqual([
      { assistant: butler, thread: linkedChild },
      { assistant: butler, thread: localChild },
    ]);
    expect(
      filterAssistantHub({ threads, groups, filter: "All", query: "linked" }).tasks.map(
        ({ thread }) => thread.id,
      ),
    ).toEqual([linkedChild.id]);
  });

  it("picks the newest non-empty assistant reply and normalizes line breaks for card preview", () => {
    const emptyNewest = thread("empty", { createdAt: "2026-11-28T13:00:00.000Z" });
    const older = thread("older", {
      assistantReply: {
        text: "Earlier reply",
        updatedAt: "2026-11-28T11:00:00.000Z",
      },
    });
    const newer = thread("newer", {
      assistantReply: {
        text: "  第一行总结\n\n第二行补充  ",
        updatedAt: "2026-11-28T12:30:00.000Z",
      },
    });
    expect(latestAssistantReplyPreview([emptyNewest, older, newer])).toBe("第一行总结 第二行补充");
    expect(latestAssistantReplyPreview([emptyNewest])).toBeNull();
  });

  it("excludes subagent and delegated threads even when they inherit assistant ownership", () => {
    const butler = thread("butler", {
      assistantProfile: createAssistantPreset("butler", "zh").profile,
      createdAt: "2026-11-27T10:00:00.000Z",
    });
    const butlerChat = thread("butler-chat", {
      assistantConversationOf: butler.id,
      createdAt: "2026-11-28T10:00:00.000Z",
    });
    const swarmWorker = thread("swarm-worker", {
      assistantProfile: butler.assistantProfile,
      lineage: {
        parentThreadId: butler.id,
        rootThreadId: butler.id,
        relationshipToParent: "subagent",
      },
    });
    const contaminatedSubagent = thread("subagent-with-conv", {
      assistantConversationOf: butler.id,
      createdAt: "2026-11-29T10:00:00.000Z",
      lineage: {
        parentThreadId: butlerChat.id,
        rootThreadId: butler.id,
        relationshipToParent: "subagent",
      },
    });
    const delegatedChild = thread("delegated-child", {
      assistantProfile: butler.assistantProfile,
      assistantConversationOf: butler.id,
      createdAt: "2026-11-29T11:00:00.000Z",
      delegatedFrom: { environmentId: local, threadId: butler.id, title: butler.title },
    });
    const all = [butler, butlerChat, swarmWorker, contaminatedSubagent, delegatedChild];
    const groups = buildAssistantGroups(all, local);
    expect(groups.map(({ assistant }) => assistant.id)).toEqual([butler.id]);
    expect(groups[0]?.history.map(({ id }) => id)).toEqual([butlerChat.id, butler.id]);
    const tasks = filterAssistantHub({
      threads: all,
      groups,
      filter: "Delegated tasks",
      query: "",
    }).tasks;
    expect(tasks.map(({ thread }) => thread.id)).toContain(contaminatedSubagent.id);
    expect(tasks.map(({ thread }) => thread.id)).toContain(delegatedChild.id);
  });

  it("aggregates live delegated task status, mood priority, and unread counts across assistants", () => {
    const butler = thread("butler", {
      assistantProfile: createAssistantPreset("butler", "zh").profile,
      lastVisitedAt: "2026-11-29T10:00:00.000Z",
    });
    const butlerConv = thread("butler-conv", {
      assistantConversationOf: butler.id,
      createdAt: "2026-11-29T09:00:00.000Z",
      lastVisitedAt: "2026-11-29T10:00:00.000Z",
    });
    const delegatedApproval = thread("delegated-approval", {
      delegatedFrom: { environmentId: local, threadId: butlerConv.id, title: butlerConv.title },
      hasPendingApprovals: true,
      runtime: {
        status: "waiting",
        activeRunId: RunId.make("run-1"),
        providerInstanceId: ProviderInstanceId.make("test"),
        providerName: null,
        lastError: null,
        updatedAt: "2026-11-29T10:05:00.000Z",
      },
    });
    const delegatedCompletedUnread = thread("delegated-done", {
      delegatedFrom: { environmentId: local, threadId: butlerConv.id, title: butlerConv.title },
      lastVisitedAt: "2026-11-29T09:30:00.000Z",
      latestRun: {
        runId: RunId.make("run-2"),
        status: "completed",
        requestedAt: "2026-11-29T09:50:00.000Z",
        startedAt: "2026-11-29T09:51:00.000Z",
        completedAt: "2026-11-29T10:06:00.000Z",
        assistantMessageId: null,
      },
    });

    const dev = thread("dev", {
      assistantProfile: createAssistantPreset("development", "zh").profile,
      lastVisitedAt: "2026-11-29T10:00:00.000Z",
    });
    const devRunningChild = thread("dev-child-running", {
      lineage: {
        parentThreadId: dev.id,
        rootThreadId: dev.id,
        relationshipToParent: "subagent",
      },
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-3"),
        providerInstanceId: ProviderInstanceId.make("test"),
        providerName: null,
        lastError: null,
        updatedAt: "2026-11-29T10:07:00.000Z",
      },
    });

    const writer = thread("writer", {
      assistantProfile: createAssistantPreset("writing", "zh").profile,
      lastVisitedAt: "2026-11-29T08:00:00.000Z",
    });
    const writerFailedChild = thread("writer-child-failed", {
      delegatedFrom: { environmentId: local, threadId: writer.id, title: writer.title },
      latestRun: {
        runId: RunId.make("run-4"),
        status: "failed",
        requestedAt: "2026-11-29T09:00:00.000Z",
        startedAt: "2026-11-29T09:01:00.000Z",
        completedAt: "2026-11-29T09:05:00.000Z",
        assistantMessageId: null,
      },
    });

    const threads = [
      butler,
      butlerConv,
      delegatedApproval,
      delegatedCompletedUnread,
      dev,
      devRunningChild,
      writer,
      writerFailedChild,
    ];
    const summary = summarizeAssistantHubStatus({ threads, environmentId: local });

    // Waiting takes top priority on the hub badge and butler card even while butler itself is idle
    expect(summary.badgeKind).toBe("waiting");
    expect(summary.waitingCount).toBe(1);
    expect(summary.runningCount).toBe(1);
    expect(summary.errorCount).toBe(1);
    expect(summary.delegatedCount).toBe(4);
    expect(summary.unreadCount).toBe(2);

    expect(summary.byAssistantKey.get(assistantThreadKey(butler))).toMatchObject({
      mood: "waiting",
      waitingCount: 1,
      delegatedWaitingCount: 1,
      delegatedCount: 2,
      unreadCount: 1,
    });
    expect(summary.byAssistantKey.get(assistantThreadKey(dev))).toMatchObject({
      mood: "working",
      runningCount: 1,
      delegatedRunningCount: 1,
    });
    expect(summary.byAssistantKey.get(assistantThreadKey(writer))).toMatchObject({
      mood: "error",
      errorCount: 1,
      delegatedErrorCount: 1,
    });

    // Opening a delegated task immediately clears its unread state via localVisitsByKey
    expect(hasUnreadDelegatedTask(delegatedCompletedUnread)).toBe(true);
    expect(hasUnreadDelegatedTask(delegatedCompletedUnread, "2026-11-29T10:10:00.000Z")).toBe(
      false,
    );

    // Family roots include both assistant roots and their follow-up conversations
    const roots = collectAssistantFamilyRoots(summary.groups);
    expect(roots.map((ref) => ref.threadId)).toContain(butler.id);
    expect(roots.map((ref) => ref.threadId)).toContain(butlerConv.id);
    expect(roots.map((ref) => ref.threadId)).toContain(dev.id);
    expect(roots.map((ref) => ref.threadId)).toContain(writer.id);
  });

  it("hides thinking, reasoning, and work-log rows in desktop/web assistant chats while leaving regular sessions untouched", () => {
    const chatViewSource = NodeFS.readFileSync(
      NodePath.resolve(__dirname, "../components/chat/view/ChatViewTimelineSection.tsx"),
      "utf8",
    );
    const timelineSource = NodeFS.readFileSync(
      NodePath.resolve(__dirname, "../components/chat/MessagesTimeline.tsx"),
      "utf8",
    );
    expect(chatViewSource).toContain(
      "assistantConversationMode={props.assistantConversation !== undefined}",
    );
    expect(timelineSource).toContain("assistantConversationMode = false");
    expect(timelineSource).toContain('rawRows.filter((row) => row.kind !== "thinking")');
    expect(timelineSource).toContain("!assistantConversationMode && isWorking");
  });
});

it("displays the latest assistant reply without Markdown or code blocks", () => {
  const text = [
    "### 改好了什么",
    "- 你说的是**自己点一下就换号**",
    "- *额度*为 `-1200`，见[说明](https://example.com)",
    "",
    "```sh",
    "echo hidden",
    "```",
  ].join("\n");
  expect(latestAssistantReplyPreview([{ assistantReply: { text, updatedAt: "2026-12-04" } }])).toBe(
    "改好了什么 你说的是自己点一下就换号 额度为 -1200，见说明",
  );
});
