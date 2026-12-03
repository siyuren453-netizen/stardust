import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadState } from "@t3tools/client-runtime/state/threads";
import type {
  EnvironmentId,
  MessageId,
  OrchestrationV2Run,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
  ProjectId,
  RunId,
  ScopedThreadRef,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  createGroupRoomRunManager,
  GROUP_ROOM_TURN_IDLE_TIMEOUT_MS,
  GROUP_ROOM_TURN_MAX_DURATION_MS,
  type StartParticipantTurnInput,
} from "./groupRoomRunManager";
import {
  __resetOrchestratorRoomsForTests,
  addGroupRoomParticipant,
  appendGroupRoomMessage,
  createGroupRoom,
  getGroupRoomsSnapshot,
} from "./orchestratorRooms";

const ENV_ID = "env-local" as EnvironmentId;
const PROJECT_ID = "proj-1" as ProjectId;

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key) {
      return data.get(key) ?? null;
    },
    key(index) {
      return [...data.keys()][index] ?? null;
    },
    removeItem(key) {
      data.delete(key);
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
  };
}

function makeProject(): EnvironmentProject {
  return {
    id: PROJECT_ID,
    environmentId: ENV_ID,
    title: "Stardust",
    cwd: "D:/ai/stardust",
  } as unknown as EnvironmentProject;
}

function makeThreadShell(threadId: ThreadId, running: boolean): EnvironmentThreadShell {
  return {
    id: threadId,
    environmentId: ENV_ID,
    projectId: PROJECT_ID,
    title: "Member Thread",
    updatedAt: "2026-11-30T00:00:00.000Z",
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
    latestRun: { status: running ? "running" : "completed" },
    runtime: running ? { status: "running", lastError: null } : { status: "idle", lastError: null },
  } as unknown as EnvironmentThreadShell;
}

function makeProjection(input: {
  readonly threadId: ThreadId;
  readonly runId: string;
  readonly userMessageId: MessageId;
  readonly status: OrchestrationV2Run["status"];
  readonly assistantText?: string | undefined;
  readonly reasoningText?: string | undefined;
  readonly commandItem?:
    | {
        readonly id: string;
        readonly status: "pending" | "running" | "completed";
        readonly output?: string | undefined;
        readonly exitCode?: number | undefined;
      }
    | undefined;
  readonly updatedAtMs?: number | undefined;
  readonly projectionUpdatedAtMs?: number | undefined;
  readonly runtimeRequests?: OrchestrationV2ThreadProjection["runtimeRequests"] | undefined;
}): OrchestrationV2ThreadProjection {
  const itemUpdatedAt = DateTime.makeUnsafe(input.updatedAtMs ?? 1_700_000_000_000);
  const projectionUpdatedAt = DateTime.makeUnsafe(
    input.projectionUpdatedAtMs ?? input.updatedAtMs ?? 1_700_000_000_000,
  );
  const runId = input.runId as RunId;
  const visibleItems: OrchestrationV2TurnItem[] = [];

  if (input.reasoningText !== undefined) {
    visibleItems.push({
      id: `reason-${input.runId}` as TurnItemId,
      threadId: input.threadId,
      runId,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status: input.status === "completed" ? "completed" : "running",
      title: null,
      startedAt: itemUpdatedAt,
      completedAt: null,
      updatedAt: itemUpdatedAt,
      type: "reasoning",
      text: input.reasoningText,
      streaming: input.status !== "completed",
    } as unknown as OrchestrationV2TurnItem);
  }

  if (input.commandItem !== undefined) {
    visibleItems.push({
      id: input.commandItem.id as TurnItemId,
      threadId: input.threadId,
      runId,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 2,
      status: input.commandItem.status,
      title: null,
      startedAt: itemUpdatedAt,
      completedAt: input.commandItem.status === "completed" ? itemUpdatedAt : null,
      updatedAt: itemUpdatedAt,
      type: "command_execution",
      input: "vp test",
      ...(input.commandItem.output !== undefined ? { output: input.commandItem.output } : {}),
      ...(input.commandItem.exitCode !== undefined ? { exitCode: input.commandItem.exitCode } : {}),
    } as unknown as OrchestrationV2TurnItem);
  }

  if (input.assistantText !== undefined) {
    visibleItems.push({
      id: `assistant-${input.runId}` as TurnItemId,
      threadId: input.threadId,
      runId,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 3,
      status: input.status === "completed" ? "completed" : "running",
      title: null,
      startedAt: itemUpdatedAt,
      completedAt: input.status === "completed" ? itemUpdatedAt : null,
      updatedAt: itemUpdatedAt,
      type: "assistant_message",
      messageId: `msg-${input.runId}` as MessageId,
      text: input.assistantText,
      streaming: input.status !== "completed",
    } as unknown as OrchestrationV2TurnItem);
  }

  return {
    thread: { id: input.threadId },
    runs: [
      {
        id: runId,
        threadId: input.threadId,
        ordinal: 1,
        userMessageId: input.userMessageId,
        activeAttemptId: null,
        status: input.status,
        requestedAt: itemUpdatedAt,
        startedAt: itemUpdatedAt,
        completedAt: input.status === "completed" ? itemUpdatedAt : null,
      },
    ],
    attempts: [],
    nodes: [],
    subagents: [],
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    runtimeRequests: input.runtimeRequests ?? [],
    messages: [],
    plans: [],
    turnItems: visibleItems,
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    visibleTurnItems: visibleItems.map((item, position) => ({
      position,
      visibility: "local",
      sourceThreadId: input.threadId,
      sourceItemId: item.id,
      item,
    })),
    updatedAt: projectionUpdatedAt,
  } as unknown as OrchestrationV2ThreadProjection;
}

function createHarness(options?: {
  readonly idleTimeoutMs?: number | undefined;
  readonly maxDurationMs?: number | undefined;
}) {
  let threadSeq = 0;
  let messageSeq = 0;

  const startedTurns: StartParticipantTurnInput[] = [];
  const interruptedThreads: ScopedThreadRef[] = [];
  const threadStates = new Map<string, AsyncResult.AsyncResult<EnvironmentThreadState, unknown>>();
  const threadListeners = new Map<
    string,
    Set<(state: AsyncResult.AsyncResult<EnvironmentThreadState, unknown>) => void>
  >();
  const connectedListeners = new Set<(ids: ReadonlyArray<EnvironmentId>) => void>();
  const shells = new Map<string, EnvironmentThreadShell>();
  let connectedIds: ReadonlyArray<EnvironmentId> = [ENV_ID];

  const keyFor = (environmentId: EnvironmentId, threadId: ThreadId) =>
    `${environmentId}:${threadId}`;

  const emptyState = (): AsyncResult.AsyncResult<EnvironmentThreadState, unknown> =>
    AsyncResult.success({
      status: "live",
      data: Option.none(),
      error: Option.none(),
    } as unknown as EnvironmentThreadState);

  const emitProjection = (
    threadId: ThreadId,
    projection: OrchestrationV2ThreadProjection,
    running = true,
  ) => {
    const key = keyFor(ENV_ID, threadId);
    shells.set(key, makeThreadShell(threadId, running));
    const nextState = AsyncResult.success({
      status: "live",
      data: Option.some(projection),
      error: Option.none(),
    } as unknown as EnvironmentThreadState);
    threadStates.set(key, nextState);
    for (const listener of threadListeners.get(key) ?? []) {
      listener(nextState);
    }
  };

  const countActiveThreadListeners = () => {
    let total = 0;
    for (const set of threadListeners.values()) {
      total += set.size;
    }
    return total;
  };

  const manager = createGroupRoomRunManager({
    idleTimeoutMs: options?.idleTimeoutMs ?? GROUP_ROOM_TURN_IDLE_TIMEOUT_MS,
    maxDurationMs: options?.maxDurationMs ?? GROUP_ROOM_TURN_MAX_DURATION_MS,
    newThreadId: () => {
      threadSeq += 1;
      return `thread-${threadSeq}` as ThreadId;
    },
    newMessageId: () => {
      messageSeq += 1;
      return `user-msg-${messageSeq}` as MessageId;
    },
    readThreadShell: (ref) => shells.get(keyFor(ref.environmentId, ref.threadId)) ?? null,
    getServerConfig: () => undefined,
    startTurn: async (payload) => {
      startedTurns.push(payload);
      shells.set(
        keyFor(payload.environmentId, payload.input.threadId),
        makeThreadShell(payload.input.threadId, true),
      );
      return { ok: true };
    },
    interruptThread: async (ref) => {
      interruptedThreads.push(ref);
      shells.set(keyFor(ref.environmentId, ref.threadId), makeThreadShell(ref.threadId, false));
    },
    subscribeThreadState: (environmentId, threadId, listener) => {
      const key = keyFor(environmentId, threadId);
      let listeners = threadListeners.get(key);
      if (!listeners) {
        listeners = new Set();
        threadListeners.set(key, listeners);
      }
      listeners.add(listener);
      return () => {
        const current = threadListeners.get(key);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) {
          threadListeners.delete(key);
        }
      };
    },
    getThreadState: (environmentId, threadId) =>
      threadStates.get(keyFor(environmentId, threadId)) ?? emptyState(),
    subscribeConnectedEnvironments: (listener) => {
      connectedListeners.add(listener);
      return () => {
        connectedListeners.delete(listener);
      };
    },
    getConnectedEnvironments: () => connectedIds,
  });

  return {
    manager,
    startedTurns,
    interruptedThreads,
    emitProjection,
    setThreadShell: (threadId: ThreadId, shell: EnvironmentThreadShell) => {
      shells.set(keyFor(ENV_ID, threadId), shell);
    },
    countActiveThreadListeners,
    countConnectedListeners: () => connectedListeners.size,
    setConnectedIds: (next: ReadonlyArray<EnvironmentId>) => {
      connectedIds = next;
      for (const listener of connectedListeners) {
        listener(next);
      }
    },
  };
}

function createTwoMemberRoom(maxRounds = 2) {
  const room = createGroupRoom({
    name: "架构评审群聊",
    projectKey: `${ENV_ID}:${PROJECT_ID}`,
    mode: "parallel",
    maxRounds,
  })!;
  addGroupRoomParticipant(room.id, {
    name: "Claude",
    handle: "claude",
    providerInstanceId: "claude-default",
    model: "claude-opus-4-6",
  });
  addGroupRoomParticipant(room.id, {
    name: "Codex",
    handle: "codex",
    providerInstanceId: "codex-default",
    model: "gpt-5-codex",
  });
  return getGroupRoomsSnapshot().rooms.find((candidate) => candidate.id === room.id)!;
}

describe("groupRoomRunManager", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("localStorage", createMemoryStorage());
    __resetOrchestratorRoomsForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    __resetOrchestratorRoomsForTests();
  });

  it("keeps runs alive when view subscribers unmount and restores in-progress and finished state by roomId", async () => {
    const harness = createHarness();
    const room = createTwoMemberRoom(2);
    const project = makeProject();

    const subscriberA = vi.fn();
    const subscriberB = vi.fn();
    const unsubA = harness.manager.subscribe(subscriberA, room.id);
    const unsubB = harness.manager.subscribe(subscriberB, room.id);

    const runPromise = harness.manager.startRoomRun({
      room,
      project,
      userMessage: "请分别评估缓存层设计",
      targetParticipants: room.participants,
      locale: "zh-CN",
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(harness.startedTurns).toHaveLength(2);
    const turn1 = harness.startedTurns[0]!;
    const turn2 = harness.startedTurns[1]!;

    harness.emitProjection(
      turn1.input.threadId,
      makeProjection({
        threadId: turn1.input.threadId,
        runId: "run-r1-1",
        userMessageId: turn1.input.message.messageId,
        status: "running",
        assistantText: "第一段分析",
      }),
    );

    const liveBeforeUnmount = harness.manager.getRoomSnapshot(room.id);
    expect(liveBeforeUnmount.isRunning).toBe(true);
    expect(liveBeforeUnmount.currentRound).toBe(1);
    expect(liveBeforeUnmount.inProgressMessageIds).toHaveLength(2);
    const msg1Id = liveBeforeUnmount.inProgressMessageIds[0]!;
    expect(liveBeforeUnmount.liveReplyByMessageId[msg1Id]).toBe("第一段分析");
    expect(subscriberA).toHaveBeenCalled();
    expect(subscriberB).toHaveBeenCalled();

    // Simulate navigating away (e.g. clicking "Open source thread" or another sidebar page).
    unsubA();
    unsubB();
    expect(harness.interruptedThreads).toHaveLength(0);
    expect(harness.manager.getRoomSnapshot(room.id).isRunning).toBe(true);

    // Streaming continues while unmounted.
    harness.emitProjection(
      turn1.input.threadId,
      makeProjection({
        threadId: turn1.input.threadId,
        runId: "run-r1-1",
        userMessageId: turn1.input.message.messageId,
        status: "running",
        assistantText: "第一段分析，补充切页后继续输出的内容",
      }),
    );

    // Remount and re-subscribe: immediately restores latest streamed progress for this roomId.
    const remountListener = vi.fn();
    const unsubRemount = harness.manager.subscribe(remountListener, room.id);
    const restoredMidRun = harness.manager.getRoomSnapshot(room.id);
    expect(restoredMidRun.isRunning).toBe(true);
    expect(restoredMidRun.currentRound).toBe(1);
    expect(restoredMidRun.liveReplyByMessageId[msg1Id]).toBe(
      "第一段分析，补充切页后继续输出的内容",
    );

    // Unmount again and let both round 1 and round 2 complete in the background.
    unsubRemount();

    harness.emitProjection(
      turn1.input.threadId,
      makeProjection({
        threadId: turn1.input.threadId,
        runId: "run-r1-1",
        userMessageId: turn1.input.message.messageId,
        status: "completed",
        assistantText: "Claude 第一轮完整结论",
      }),
      false,
    );
    harness.emitProjection(
      turn2.input.threadId,
      makeProjection({
        threadId: turn2.input.threadId,
        runId: "run-r1-2",
        userMessageId: turn2.input.message.messageId,
        status: "completed",
        assistantText: "Codex 第一轮完整结论",
      }),
      false,
    );

    await vi.advanceTimersByTimeAsync(0);
    expect(harness.startedTurns).toHaveLength(4);
    const turn3 = harness.startedTurns[2]!;
    const turn4 = harness.startedTurns[3]!;
    // Round 2 reuses the threads bound in round 1.
    expect(turn3.input.threadId).toBe(turn1.input.threadId);
    expect(turn4.input.threadId).toBe(turn2.input.threadId);

    harness.emitProjection(
      turn3.input.threadId,
      makeProjection({
        threadId: turn3.input.threadId,
        runId: "run-r2-1",
        userMessageId: turn3.input.message.messageId,
        status: "completed",
        assistantText: "Claude 第二轮回应",
      }),
      false,
    );
    harness.emitProjection(
      turn4.input.threadId,
      makeProjection({
        threadId: turn4.input.threadId,
        runId: "run-r2-2",
        userMessageId: turn4.input.message.messageId,
        status: "completed",
        assistantText: "Codex 第二轮回应",
      }),
      false,
    );

    await runPromise;

    const finalSnapshot = harness.manager.getRoomSnapshot(room.id);
    expect(finalSnapshot.isRunning).toBe(false);
    expect(finalSnapshot.currentRound).toBe(2);
    expect(finalSnapshot.inProgressMessageIds).toEqual([]);
    expect(finalSnapshot.liveReplyByMessageId).toEqual({});
    expect(harness.interruptedThreads).toHaveLength(0);
    expect(harness.countActiveThreadListeners()).toBe(0);
    expect(harness.countConnectedListeners()).toBe(0);

    const persistedRoom = getGroupRoomsSnapshot().rooms.find((r) => r.id === room.id)!;
    expect(persistedRoom.messages.at(-1)).toMatchObject({
      role: "system",
      round: 2,
      discussionCompleted: true,
    });
    const assistantReplies = persistedRoom.messages.filter((m) => m.role === "assistant");
    expect(assistantReplies.map((m) => m.text)).toEqual([
      "Claude 第一轮完整结论",
      "Codex 第一轮完整结论",
      "Claude 第二轮回应",
      "Codex 第二轮回应",
    ]);
    expect(assistantReplies.every((m) => m.status === "done")).toBe(true);
  });

  it("aborts member threads and locks remaining rounds only on explicit stopRoom", async () => {
    const harness = createHarness();
    const room = createTwoMemberRoom(2);
    const project = makeProject();

    const unsub = harness.manager.subscribe(() => {}, room.id);
    const runPromise = harness.manager.startRoomRun({
      room,
      project,
      userMessage: "开始两轮评审",
      targetParticipants: room.participants,
      locale: "zh-CN",
    });

    await vi.advanceTimersByTimeAsync(0);
    const turn1 = harness.startedTurns[0]!;
    const turn2 = harness.startedTurns[1]!;

    harness.emitProjection(
      turn1.input.threadId,
      makeProjection({
        threadId: turn1.input.threadId,
        runId: "run-stop-1",
        userMessageId: turn1.input.message.messageId,
        status: "running",
        assistantText: "已输出的半截观点",
      }),
    );

    // Unsubscribing view must not interrupt anything.
    unsub();
    expect(harness.interruptedThreads).toHaveLength(0);

    // Explicit stop interrupts all active member threads and cancels round 2.
    const stopped = await harness.manager.stopRoom(room.id, {
      appendAbortNotice: true,
      locale: "zh-CN",
    });
    await runPromise;

    expect(stopped).toBe(true);
    expect(harness.interruptedThreads.map((ref) => ref.threadId)).toEqual([
      turn1.input.threadId,
      turn2.input.threadId,
    ]);
    expect(harness.startedTurns).toHaveLength(2);
    expect(harness.countActiveThreadListeners()).toBe(0);
    expect(harness.countConnectedListeners()).toBe(0);

    const snapshot = harness.manager.getRoomSnapshot(room.id);
    expect(snapshot.isRunning).toBe(false);
    expect(snapshot.stopping).toBe(false);
    expect(snapshot.inProgressMessageIds).toEqual([]);
    expect(snapshot.liveReplyByMessageId).toEqual({});

    const persistedRoom = getGroupRoomsSnapshot().rooms.find((r) => r.id === room.id)!;
    const assistantMessages = persistedRoom.messages.filter((m) => m.role === "assistant");
    expect(assistantMessages).toHaveLength(2);
    expect(assistantMessages[0]?.status).toBe("aborted");
    expect(assistantMessages[0]?.text).toBe("已输出的半截观点");
    expect(assistantMessages[1]?.status).toBe("aborted");
    expect(persistedRoom.messages.some((m) => m.role === "system" && m.status === "aborted")).toBe(
      true,
    );
  });

  it("renews idle timeout automatically across reasoning, tool execution, and streaming text past 3 minutes", async () => {
    const harness = createHarness({
      idleTimeoutMs: GROUP_ROOM_TURN_IDLE_TIMEOUT_MS,
      maxDurationMs: GROUP_ROOM_TURN_MAX_DURATION_MS,
    });
    const room = createGroupRoom({
      name: "长任务单成员室",
      projectKey: `${ENV_ID}:${PROJECT_ID}`,
      mode: "parallel",
      maxRounds: 1,
    })!;
    addGroupRoomParticipant(room.id, {
      name: "Claude",
      handle: "claude",
      providerInstanceId: "claude-default",
      model: "claude-opus-4-6",
    });
    const hydratedRoom = getGroupRoomsSnapshot().rooms.find((r) => r.id === room.id)!;

    const runPromise = harness.manager.startRoomRun({
      room: hydratedRoom,
      project: makeProject(),
      userMessage: "执行完整的深度代码分析与测试",
      targetParticipants: hydratedRoom.participants,
      locale: "zh-CN",
    });

    await vi.advanceTimersByTimeAsync(0);
    const turn = harness.startedTurns[0]!;

    // t = 2m: model streams reasoning without any assistant_message yet.
    await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
    harness.emitProjection(
      turn.input.threadId,
      makeProjection({
        threadId: turn.input.threadId,
        runId: "run-long-1",
        userMessageId: turn.input.message.messageId,
        status: "running",
        reasoningText: "正在分析依赖图...",
        updatedAtMs: 1_700_000_120_000,
      }),
    );

    // t = 4m (past old 3m hard limit): still alive; starts a tool command.
    await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
    expect(harness.manager.getRoomSnapshot(room.id).isRunning).toBe(true);
    expect(harness.interruptedThreads).toHaveLength(0);
    harness.emitProjection(
      turn.input.threadId,
      makeProjection({
        threadId: turn.input.threadId,
        runId: "run-long-1",
        userMessageId: turn.input.message.messageId,
        status: "running",
        reasoningText: "正在分析依赖图...",
        commandItem: { id: "cmd-1", status: "running", output: "running suite..." },
        updatedAtMs: 1_700_000_240_000,
      }),
    );

    // t = 6m: tool finishes with more output -> renews idle timeout again.
    await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
    expect(harness.manager.getRoomSnapshot(room.id).isRunning).toBe(true);
    harness.emitProjection(
      turn.input.threadId,
      makeProjection({
        threadId: turn.input.threadId,
        runId: "run-long-1",
        userMessageId: turn.input.message.messageId,
        status: "running",
        reasoningText: "正在分析依赖图...",
        commandItem: { id: "cmd-1", status: "completed", output: "all passed", exitCode: 0 },
        updatedAtMs: 1_700_000_360_000,
      }),
    );

    // t = 8m: assistant text streams in chunks.
    await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
    expect(harness.manager.getRoomSnapshot(room.id).isRunning).toBe(true);
    harness.emitProjection(
      turn.input.threadId,
      makeProjection({
        threadId: turn.input.threadId,
        runId: "run-long-1",
        userMessageId: turn.input.message.messageId,
        status: "running",
        assistantText: "第一部分报告",
        updatedAtMs: 1_700_000_480_000,
      }),
    );

    // t = 10m: assistant text completes cleanly.
    await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
    expect(harness.manager.getRoomSnapshot(room.id).isRunning).toBe(true);
    harness.emitProjection(
      turn.input.threadId,
      makeProjection({
        threadId: turn.input.threadId,
        runId: "run-long-1",
        userMessageId: turn.input.message.messageId,
        status: "completed",
        assistantText: "第一部分报告\n第二部分最终结论",
        updatedAtMs: 1_700_000_600_000,
      }),
      false,
    );

    await runPromise;

    expect(harness.interruptedThreads).toHaveLength(0);
    expect(harness.countActiveThreadListeners()).toBe(0);
    expect(harness.manager.getRoomSnapshot(room.id).isRunning).toBe(false);
    const persistedRoom = getGroupRoomsSnapshot().rooms.find((r) => r.id === room.id)!;
    const reply = persistedRoom.messages.find((m) => m.role === "assistant")!;
    expect(reply.status).toBe("done");
    expect(reply.text).toBe("第一部分报告\n第二部分最终结论");
  });

  it("triggers idle timeout cleanup when silent for 3 minutes and ignores unchanged projection updates", async () => {
    const harness = createHarness({
      idleTimeoutMs: GROUP_ROOM_TURN_IDLE_TIMEOUT_MS,
      maxDurationMs: GROUP_ROOM_TURN_MAX_DURATION_MS,
    });
    const room = createGroupRoom({
      name: "静默超时室",
      projectKey: `${ENV_ID}:${PROJECT_ID}`,
      mode: "parallel",
      maxRounds: 1,
    })!;
    addGroupRoomParticipant(room.id, {
      name: "Codex",
      handle: "codex",
      providerInstanceId: "codex-default",
      model: "gpt-5-codex",
    });
    const hydratedRoom = getGroupRoomsSnapshot().rooms.find((r) => r.id === room.id)!;

    const runPromise = harness.manager.startRoomRun({
      room: hydratedRoom,
      project: makeProject(),
      userMessage: "排查卡死问题",
      targetParticipants: hydratedRoom.participants,
      locale: "zh-CN",
    });

    await vi.advanceTimersByTimeAsync(0);
    const turn = harness.startedTurns[0]!;

    // Activity at t = 30s renews idle deadline to t = 3m30s.
    await vi.advanceTimersByTimeAsync(30 * 1000);
    harness.emitProjection(
      turn.input.threadId,
      makeProjection({
        threadId: turn.input.threadId,
        runId: "run-idle-1",
        userMessageId: turn.input.message.messageId,
        status: "running",
        assistantText: "卡住前已输出的片段",
        updatedAtMs: 1_700_000_030_000,
      }),
    );

    // Unrelated projection update at t = 2m with identical run activity must NOT renew idle timer.
    await vi.advanceTimersByTimeAsync(90 * 1000);
    harness.emitProjection(
      turn.input.threadId,
      makeProjection({
        threadId: turn.input.threadId,
        runId: "run-idle-1",
        userMessageId: turn.input.message.messageId,
        status: "running",
        assistantText: "卡住前已输出的片段",
        updatedAtMs: 1_700_000_030_000,
        projectionUpdatedAtMs: 1_700_000_120_000,
      }),
    );

    // At t = 3m29s, still waiting.
    await vi.advanceTimersByTimeAsync(89 * 1000);
    expect(harness.manager.getRoomSnapshot(room.id).isRunning).toBe(true);
    expect(harness.interruptedThreads).toHaveLength(0);

    // At t = 3m30s, idle timeout fires and cleans up the stalled turn.
    await vi.advanceTimersByTimeAsync(1 * 1000);
    await runPromise;

    expect(harness.interruptedThreads.map((ref) => ref.threadId)).toEqual([turn.input.threadId]);
    expect(harness.countActiveThreadListeners()).toBe(0);
    expect(harness.countConnectedListeners()).toBe(0);

    const snapshot = harness.manager.getRoomSnapshot(room.id);
    expect(snapshot.isRunning).toBe(false);
    expect(snapshot.inProgressMessageIds).toEqual([]);
    expect(snapshot.liveReplyByMessageId).toEqual({});

    const persistedRoom = getGroupRoomsSnapshot().rooms.find((r) => r.id === room.id)!;
    const reply = persistedRoom.messages.find((m) => m.role === "assistant")!;
    expect(reply.status).toBe("error");
    expect(reply.text).toBe("卡住前已输出的片段");
    expect(reply.error).toContain("3m 空闲");

    const systemNotice = persistedRoom.messages.find((m) => m.role === "system")!;
    expect(systemNotice.status).toBe("error");
    expect(systemNotice.text).toContain("Codex");
    expect(systemNotice.text).toContain("3m 空闲");
  });

  it("enforces the overall 20-minute max duration ceiling even with continuous activity", async () => {
    const harness = createHarness({
      idleTimeoutMs: GROUP_ROOM_TURN_IDLE_TIMEOUT_MS,
      maxDurationMs: GROUP_ROOM_TURN_MAX_DURATION_MS,
    });
    const room = createGroupRoom({
      name: "总上限保护室",
      projectKey: `${ENV_ID}:${PROJECT_ID}`,
      mode: "parallel",
      maxRounds: 1,
    })!;
    addGroupRoomParticipant(room.id, {
      name: "Gemini",
      handle: "gemini",
      providerInstanceId: "gemini-default",
      model: "gemini-2.5-pro",
    });
    const hydratedRoom = getGroupRoomsSnapshot().rooms.find((r) => r.id === room.id)!;

    const runPromise = harness.manager.startRoomRun({
      room: hydratedRoom,
      project: makeProject(),
      userMessage: "持续流式输出测试",
      targetParticipants: hydratedRoom.participants,
      locale: "zh-CN",
    });

    await vi.advanceTimersByTimeAsync(0);
    const turn = harness.startedTurns[0]!;

    // Emit new text every 2 minutes so idle timer never fires, up to 18m.
    for (let step = 1; step <= 9; step += 1) {
      await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
      expect(harness.manager.getRoomSnapshot(room.id).isRunning).toBe(true);
      harness.emitProjection(
        turn.input.threadId,
        makeProjection({
          threadId: turn.input.threadId,
          runId: "run-max-1",
          userMessageId: turn.input.message.messageId,
          status: "running",
          assistantText: `持续输出阶段 ${step}`,
          updatedAtMs: 1_700_000_000_000 + step * 120_000,
        }),
      );
    }

    // Advance the final 2 minutes to hit the 20m hard ceiling.
    await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
    await runPromise;

    expect(harness.interruptedThreads.map((ref) => ref.threadId)).toEqual([turn.input.threadId]);
    expect(harness.countActiveThreadListeners()).toBe(0);
    expect(harness.manager.getRoomSnapshot(room.id).isRunning).toBe(false);

    const persistedRoom = getGroupRoomsSnapshot().rooms.find((r) => r.id === room.id)!;
    const reply = persistedRoom.messages.find((m) => m.role === "assistant")!;
    expect(reply.status).toBe("error");
    expect(reply.text).toBe("持续输出阶段 9");
    expect(reply.error).toContain("20m max");
  });

  it("pauses idle timeout while a participant waits on an inline approval and exposes pendingRequestsByMessageId", async () => {
    const harness = createHarness({
      idleTimeoutMs: GROUP_ROOM_TURN_IDLE_TIMEOUT_MS,
      maxDurationMs: GROUP_ROOM_TURN_MAX_DURATION_MS,
    });
    const room = createGroupRoom({
      name: "审批暂停室",
      projectKey: `${ENV_ID}:${PROJECT_ID}`,
      mode: "parallel",
      maxRounds: 1,
    })!;
    addGroupRoomParticipant(room.id, {
      name: "Claude",
      handle: "claude",
      providerInstanceId: "claude-default",
      model: "claude-opus-4-6",
    });
    const hydratedRoom = getGroupRoomsSnapshot().rooms.find((r) => r.id === room.id)!;

    const runPromise = harness.manager.startRoomRun({
      room: hydratedRoom,
      project: makeProject(),
      userMessage: "帮我运行命令并汇报",
      targetParticipants: hydratedRoom.participants,
      locale: "zh-CN",
    });

    await vi.advanceTimersByTimeAsync(0);
    const turn = harness.startedTurns[0]!;
    const msgId = harness.manager.getRoomSnapshot(room.id).inProgressMessageIds[0]!;

    harness.emitProjection(
      turn.input.threadId,
      makeProjection({
        threadId: turn.input.threadId,
        runId: "run-approval-1",
        userMessageId: turn.input.message.messageId,
        status: "running",
        assistantText: "准备执行命令…",
        runtimeRequests: [
          {
            id: "req-approve-1",
            kind: "approval",
            status: "pending",
            requestKind: "command",
            detail: "pnpm test",
            createdAt: DateTime.makeUnsafe(1_700_000_000_000),
            responseCapability: { type: "live" },
          } as never,
        ],
      }),
    );

    const snapshotWithApproval = harness.manager.getRoomSnapshot(room.id);
    expect(snapshotWithApproval.pendingRequestsByMessageId[msgId]?.approvals).toHaveLength(1);

    // Waiting 5 minutes (> 3m idle timeout) for user approval must NOT time out the member.
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(harness.manager.getRoomSnapshot(room.id).isRunning).toBe(true);
    expect(harness.interruptedThreads).toHaveLength(0);

    // User approves and the run completes cleanly.
    harness.emitProjection(
      turn.input.threadId,
      makeProjection({
        threadId: turn.input.threadId,
        runId: "run-approval-1",
        userMessageId: turn.input.message.messageId,
        status: "completed",
        assistantText: "命令执行成功",
        runtimeRequests: [],
      }),
    );
    await runPromise;

    const finalRoom = getGroupRoomsSnapshot().rooms.find((r) => r.id === room.id)!;
    const finalReply = finalRoom.messages.find((m) => m.id === msgId)!;
    expect(finalReply.status).toBe("done");
    expect(finalReply.text).toBe("命令执行成功");
    expect(harness.manager.getRoomSnapshot(room.id).pendingRequestsByMessageId).toEqual({});
  });

  it("recovers stale streaming messages after page reload from server thread projections", () => {
    const harness = createHarness();
    const room = createGroupRoom({
      name: "刷新恢复室",
      projectKey: `${ENV_ID}:${PROJECT_ID}`,
      mode: "parallel",
      maxRounds: 1,
    })!;
    const completedThreadId = "thread-completed-on-server" as ThreadId;
    const lostThreadId = "thread-idle-on-server" as ThreadId;

    const staleCompleted = appendGroupRoomMessage(room.id, {
      role: "assistant",
      authorName: "Claude",
      text: "",
      round: 1,
      status: "streaming",
      sourceRunId: "run-done-99",
      threadRef: { environmentId: ENV_ID, threadId: completedThreadId },
    })!;
    const staleLost = appendGroupRoomMessage(room.id, {
      role: "assistant",
      authorName: "Codex",
      text: "半截输出",
      round: 1,
      status: "streaming",
      threadRef: { environmentId: ENV_ID, threadId: lostThreadId },
    })!;

    harness.emitProjection(
      completedThreadId,
      makeProjection({
        threadId: completedThreadId,
        runId: "run-done-99",
        userMessageId: "user-99" as MessageId,
        status: "completed",
        assistantText: "刷新后完整恢复的结论",
      }),
    );
    harness.setThreadShell(lostThreadId, makeThreadShell(lostThreadId, false));

    harness.manager.reconcileRoomAfterReload(room.id, "zh-CN");

    const updatedRoom = getGroupRoomsSnapshot().rooms.find((r) => r.id === room.id)!;
    const recoveredDone = updatedRoom.messages.find((m) => m.id === staleCompleted.id)!;
    const recoveredLost = updatedRoom.messages.find((m) => m.id === staleLost.id)!;
    expect(recoveredDone.status).toBe("done");
    expect(recoveredDone.text).toBe("刷新后完整恢复的结论");
    expect(recoveredLost.status).toBe("aborted");
    expect(recoveredLost.text).toBe("半截输出");
  });
});
