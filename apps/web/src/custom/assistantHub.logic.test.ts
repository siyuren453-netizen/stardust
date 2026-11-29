import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildAssistantGroups,
  createAssistantPreset,
  filterAssistantHub,
  hasUnreadAssistantReply,
  latestAssistantReplyPreview,
  SPECIALIST_PRESETS,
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

  it("excludes subagent and delegated threads even when they inherit an assistantProfile", () => {
    const butler = thread("butler", {
      assistantProfile: createAssistantPreset("butler", "zh").profile,
    });
    const swarmWorker = thread("swarm-worker", {
      assistantProfile: butler.assistantProfile,
      lineage: {
        parentThreadId: butler.id,
        rootThreadId: butler.id,
        relationshipToParent: "subagent",
      },
    });
    const delegatedChild = thread("delegated-child", {
      assistantProfile: butler.assistantProfile,
      delegatedFrom: { environmentId: local, threadId: butler.id, title: butler.title },
    });
    const groups = buildAssistantGroups([butler, swarmWorker, delegatedChild], local);
    expect(groups.map(({ assistant }) => assistant.id)).toEqual([butler.id]);
  });
});
