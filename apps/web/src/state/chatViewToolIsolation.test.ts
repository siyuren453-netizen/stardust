import { describe, expect, it } from "vite-plus/test";
import type {
  EnvironmentThreadStructure,
  ThreadStructure,
  ThreadStructureTurnItem,
  ThreadStructureVisibleTurnItem,
} from "@t3tools/client-runtime/state/shell";
import {
  EnvironmentId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { sameChatViewProjectionApartFromToolCalls } from "./chatViewToolIsolation";

const ENV_ID = EnvironmentId.make("env-1");
const THREAD_ID = ThreadId.make("thread-1");
const PROJECT_ID = ProjectId.make("project-1");
const RUN_ID = RunId.make("run-1");
const NODE_ID = NodeId.make("node-1");
const NOW = DateTime.makeUnsafe("2026-12-25T10:00:00.000Z");

function visibleRow(
  item: ThreadStructureTurnItem,
  position: number,
): ThreadStructureVisibleTurnItem {
  return {
    position,
    visibility: "local",
    sourceThreadId: THREAD_ID,
    sourceItemId: item.id,
    item,
  };
}

function makeStructure(
  items: ReadonlyArray<ThreadStructureTurnItem>,
  overrides: Partial<ThreadStructure> = {},
): EnvironmentThreadStructure {
  const visibleTurnItems = items.map((item, index) => visibleRow(item, index));
  const projection = {
    thread: {
      id: THREAD_ID,
      projectId: PROJECT_ID,
      providerInstanceId: ProviderInstanceId.make("codex"),
      title: "Tool isolation test",
      activeProviderThreadId: null,
      modelSelection: {
        provider: "codex",
        instanceId: ProviderInstanceId.make("codex"),
        model: "gpt-6.2-sol",
      },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdAt: NOW,
      archivedAt: null,
      deletedAt: null,
      pinnedAt: null,
      snoozedUntil: null,
      settledOverride: null,
      limitRecovery: null,
      source: { kind: "app" },
      lineage: {
        relationshipToParent: null,
        parentThreadId: null,
        rootThreadId: THREAD_ID,
        sideChat: false,
      },
      pullRequests: [],
      issues: [],
      linkedPullRequest: null,
      branchPullRequest: null,
      guestShare: null,
      workflowRun: null,
      delegatedFrom: null,
      assistantProfile: null,
      latestUserMessageAt: null,
      tags: [],
    },
    runs: [
      {
        id: RUN_ID,
        threadId: THREAD_ID,
        ordinal: 1,
        status: "running",
        providerInstanceId: ProviderInstanceId.make("codex"),
        modelSelection: {
          provider: "codex",
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-6.2-sol",
        },
        userMessageId: MessageId.make("msg-1"),
        queueHeld: false,
        startedAt: NOW,
        completedAt: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    messages: [],
    runtimeRequests: [],
    plans: [],
    subagents: [],
    checkpoints: [],
    checkpointScopes: [],
    attempts: [],
    nodes: [],
    providerThreads: [],
    providerSessions: [],
    providerTurns: [],
    turnItems: items,
    visibleTurnItems,
    ...overrides,
  } as unknown as ThreadStructure;
  return { environmentId: ENV_ID, projection };
}

function commandItem(
  id: string,
  ordinal: number,
  status: "pending" | "running" | "completed",
  output: string,
): ThreadStructureTurnItem {
  return {
    id: TurnItemId.make(id),
    threadId: THREAD_ID,
    runId: RUN_ID,
    attemptId: null,
    nodeId: NODE_ID,
    ordinal,
    status,
    title: "Run tests",
    createdAt: NOW,
    updatedAt: NOW,
    startedAt: NOW,
    completedAt: status === "completed" ? NOW : null,
    type: "command_execution",
    input: "pnpm test",
    output,
  } as unknown as ThreadStructureTurnItem;
}

function searchItem(
  id: string,
  ordinal: number,
  status: "running" | "completed",
): ThreadStructureTurnItem {
  return {
    id: TurnItemId.make(id),
    threadId: THREAD_ID,
    runId: RUN_ID,
    attemptId: null,
    nodeId: NODE_ID,
    ordinal,
    status,
    title: "Search workspace",
    createdAt: NOW,
    updatedAt: NOW,
    startedAt: NOW,
    completedAt: status === "completed" ? NOW : null,
    type: "file_search",
    pattern: "ChatView",
    results: [],
  } as unknown as ThreadStructureTurnItem;
}

function userMessageItem(): ThreadStructureTurnItem {
  return {
    id: TurnItemId.make("item-user"),
    threadId: THREAD_ID,
    runId: RUN_ID,
    attemptId: null,
    nodeId: NODE_ID,
    ordinal: 0,
    status: "completed",
    createdAt: NOW,
    updatedAt: NOW,
    startedAt: NOW,
    completedAt: NOW,
    type: "user_message",
    messageId: MessageId.make("msg-1"),
    inputIntent: "foreground",
    text: "Run the test suite",
    attachments: [],
  } as unknown as ThreadStructureTurnItem;
}

describe("sameChatViewProjectionApartFromToolCalls", () => {
  it("isolates streaming tool output and additional live tool calls after the first tool", () => {
    const user = userMessageItem();
    const first = makeStructure([user, commandItem("cmd-1", 1, "running", "line 1")]);
    const streamedOutput = makeStructure(
      [user, commandItem("cmd-1", 1, "running", "line 1\nline 2\nline 3")],
      {
        thread: first.projection.thread,
        runs: first.projection.runs,
        messages: first.projection.messages,
        runtimeRequests: first.projection.runtimeRequests,
        plans: first.projection.plans,
        subagents: first.projection.subagents,
        checkpoints: first.projection.checkpoints,
        checkpointScopes: first.projection.checkpointScopes,
        attempts: first.projection.attempts,
        nodes: first.projection.nodes,
        providerThreads: first.projection.providerThreads,
        providerSessions: first.projection.providerSessions,
        providerTurns: first.projection.providerTurns,
      },
    );
    const withReadOnlySearch = makeStructure(
      [
        user,
        commandItem("cmd-1", 1, "running", "line 1\nline 2\nline 3"),
        searchItem("search-1", 2, "completed"),
      ],
      {
        thread: first.projection.thread,
        runs: first.projection.runs,
        messages: first.projection.messages,
        runtimeRequests: first.projection.runtimeRequests,
        plans: first.projection.plans,
        subagents: first.projection.subagents,
        checkpoints: first.projection.checkpoints,
        checkpointScopes: first.projection.checkpointScopes,
        attempts: first.projection.attempts,
        nodes: first.projection.nodes,
        providerThreads: first.projection.providerThreads,
        providerSessions: first.projection.providerSessions,
        providerTurns: first.projection.providerTurns,
      },
    );

    expect(sameChatViewProjectionApartFromToolCalls(first, streamedOutput)).toBe(true);
    expect(sameChatViewProjectionApartFromToolCalls(streamedOutput, withReadOnlySearch)).toBe(true);
  });

  it("notifies ChatView on the first tool call of a live run and when a mutating tool completes", () => {
    const user = userMessageItem();
    const beforeTools = makeStructure([user]);
    const shared = {
      thread: beforeTools.projection.thread,
      runs: beforeTools.projection.runs,
      messages: beforeTools.projection.messages,
      runtimeRequests: beforeTools.projection.runtimeRequests,
      plans: beforeTools.projection.plans,
      subagents: beforeTools.projection.subagents,
      checkpoints: beforeTools.projection.checkpoints,
      checkpointScopes: beforeTools.projection.checkpointScopes,
      attempts: beforeTools.projection.attempts,
      nodes: beforeTools.projection.nodes,
      providerThreads: beforeTools.projection.providerThreads,
      providerSessions: beforeTools.projection.providerSessions,
      providerTurns: beforeTools.projection.providerTurns,
    };
    const firstTool = makeStructure([user, commandItem("cmd-1", 1, "running", "starting")], shared);
    const completedTool = makeStructure(
      [user, commandItem("cmd-1", 1, "completed", "done")],
      shared,
    );

    expect(sameChatViewProjectionApartFromToolCalls(beforeTools, firstTool)).toBe(false);
    expect(sameChatViewProjectionApartFromToolCalls(firstTool, completedTool)).toBe(false);
  });

  it("notifies ChatView when a non-tool item changes", () => {
    const user = userMessageItem();
    const before = makeStructure([user, commandItem("cmd-1", 1, "running", "ok")]);
    const notice = {
      id: TurnItemId.make("notice-1"),
      threadId: THREAD_ID,
      runId: RUN_ID,
      attemptId: null,
      nodeId: NODE_ID,
      ordinal: 2,
      status: "completed",
      createdAt: NOW,
      updatedAt: NOW,
      startedAt: NOW,
      completedAt: NOW,
      type: "system_notice",
      message: "Switched model",
    } as unknown as ThreadStructureTurnItem;
    const after = makeStructure([user, commandItem("cmd-1", 1, "running", "ok"), notice], {
      thread: before.projection.thread,
      runs: before.projection.runs,
      messages: before.projection.messages,
      runtimeRequests: before.projection.runtimeRequests,
      plans: before.projection.plans,
      subagents: before.projection.subagents,
      checkpoints: before.projection.checkpoints,
      checkpointScopes: before.projection.checkpointScopes,
      attempts: before.projection.attempts,
      nodes: before.projection.nodes,
      providerThreads: before.projection.providerThreads,
      providerSessions: before.projection.providerSessions,
      providerTurns: before.projection.providerTurns,
    });

    expect(sameChatViewProjectionApartFromToolCalls(before, after)).toBe(false);
  });
});
