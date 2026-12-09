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
  removeGroupRoomParticipant,
  updateGroupRoom,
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
  readonly sessionLastError?: string | undefined;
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
    providerSessions:
      input.sessionLastError !== undefined ? [{ lastError: input.sessionLastError }] : [],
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
  readonly parallelSoftTimeoutMs?: number | undefined;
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
    parallelSoftTimeoutMs: options?.parallelSoftTimeoutMs ?? 0,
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
      autoSummary: false,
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
    expect(reply.error).toContain("3 分钟 空闲");

    const systemNotice = persistedRoom.messages.find((m) => m.role === "system")!;
    expect(systemNotice.status).toBe("error");
    expect(systemNotice.text).toContain("Codex");
    expect(systemNotice.text).toContain("3 分钟 空闲");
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
    expect(reply.error).toContain("超过 20 分钟 上限");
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

  it("defaults to approval-required readonly mode, forwards modelOptions, and feeds delta-only prompts in round 2", async () => {
    const harness = createHarness();
    const room = createGroupRoom({
      name: "Hermes Delta 测试室",
      projectKey: `${ENV_ID}:${PROJECT_ID}`,
      mode: "parallel",
      maxRounds: 2,
    })!;
    addGroupRoomParticipant(room.id, {
      name: "Claude",
      handle: "claude",
      providerInstanceId: "claude-default",
      model: "claude-opus-4-6",
      modelOptions: [{ id: "effort", value: "high" }],
      rolePrompt: "专注架构风险评估",
    });
    addGroupRoomParticipant(room.id, {
      name: "Codex",
      handle: "codex",
      providerInstanceId: "codex-default",
      model: "gpt-6.2-sol",
      modelOptions: [{ id: "reasoningEffort", value: "high" }],
      rolePrompt: "专注工程性能分析",
    });
    const hydratedRoom = getGroupRoomsSnapshot().rooms.find((r) => r.id === room.id)!;

    const runPromise = harness.manager.startRoomRun({
      room: hydratedRoom,
      project: makeProject(),
      userMessage: "讨论缓存策略",
      targetParticipants: hydratedRoom.participants,
      autoSummary: false,
      locale: "zh-CN",
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(harness.startedTurns).toHaveLength(2);
    const r1Claude = harness.startedTurns[0]!;
    const r1Codex = harness.startedTurns[1]!;

    // Default readonly executionMode enforces approval-required and forwards modelSelection.options.
    expect(r1Claude.input.runtimeMode).toBe("approval-required");
    expect(r1Claude.input.bootstrap?.createThread.runtimeMode).toBe("approval-required");
    expect(r1Claude.input.modelSelection.options).toEqual([{ id: "effort", value: "high" }]);
    expect(r1Codex.input.modelSelection.options).toEqual([
      { id: "reasoningEffort", value: "high" },
    ]);
    expect(r1Claude.input.message.text).toContain("专注架构风险评估");
    expect(r1Claude.input.message.text).toContain("只读讨论");

    harness.emitProjection(
      r1Claude.input.threadId,
      makeProjection({
        threadId: r1Claude.input.threadId,
        runId: "run-d1",
        userMessageId: r1Claude.input.message.messageId,
        status: "completed",
        assistantText: "Claude 第一轮观点：先做内存 LRU。",
      }),
      false,
    );
    harness.emitProjection(
      r1Codex.input.threadId,
      makeProjection({
        threadId: r1Codex.input.threadId,
        runId: "run-d2",
        userMessageId: r1Codex.input.message.messageId,
        status: "completed",
        assistantText: "Codex 第一轮观点：注意多实例一致性。",
      }),
      false,
    );

    await vi.advanceTimersByTimeAsync(0);
    expect(harness.startedTurns).toHaveLength(4);
    const r2Claude = harness.startedTurns[2]!;
    const r2Codex = harness.startedTurns[3]!;

    // Round 2 reuses threads and feeds ONLY unseen peer messages wrapped in <peer_message>.
    expect(r2Claude.input.bootstrap).toBeUndefined();
    expect(r2Claude.input.message.text).not.toContain("专注架构风险评估");
    expect(r2Claude.input.message.text).not.toContain("Claude 第一轮观点");
    expect(r2Claude.input.message.text).toContain(
      '<peer_message speaker="Codex" handle="codex" round="1">',
    );
    expect(r2Claude.input.message.text).toContain("Codex 第一轮观点：注意多实例一致性。");

    expect(r2Codex.input.message.text).not.toContain("专注工程性能分析");
    expect(r2Codex.input.message.text).not.toContain("Codex 第一轮观点");
    expect(r2Codex.input.message.text).toContain(
      '<peer_message speaker="Claude" handle="claude" round="1">',
    );

    harness.emitProjection(
      r2Claude.input.threadId,
      makeProjection({
        threadId: r2Claude.input.threadId,
        runId: "run-d3",
        userMessageId: r2Claude.input.message.messageId,
        status: "completed",
        assistantText: "同意预留分布式接口。",
      }),
      false,
    );
    harness.emitProjection(
      r2Codex.input.threadId,
      makeProjection({
        threadId: r2Codex.input.threadId,
        runId: "run-d4",
        userMessageId: r2Codex.input.message.messageId,
        status: "completed",
        assistantText: "已收敛。",
      }),
      false,
    );

    await runPromise;

    // Collaborative mode uses project default runtimeMode instead of forcing approval-required.
    updateGroupRoom(room.id, { executionMode: "collaborative" });
    const collabRoom = getGroupRoomsSnapshot().rooms.find((r) => r.id === room.id)!;
    const collabPromise = harness.manager.startRoomRun({
      room: collabRoom,
      project: makeProject(),
      userMessage: "协作执行验证",
      maxRounds: 1,
      targetParticipants: [collabRoom.participants[0]!],
      autoSummary: false,
      locale: "zh-CN",
    });
    await vi.advanceTimersByTimeAsync(0);
    const collabTurn = harness.startedTurns[4]!;
    expect(collabTurn.input.runtimeMode).toBe("full-access");
    harness.emitProjection(
      collabTurn.input.threadId,
      makeProjection({
        threadId: collabTurn.input.threadId,
        runId: "run-collab-1",
        userMessageId: collabTurn.input.message.messageId,
        status: "completed",
        assistantText: "完成协作检查",
      }),
      false,
    );
    await collabPromise;
  });

  it("stops remaining rounds early when all active members reply [PASS] and generates a real host summary", async () => {
    const harness = createHarness();
    const room = createTwoMemberRoom(4);
    const project = makeProject();

    const runPromise = harness.manager.startRoomRun({
      room,
      project,
      userMessage: "评审 API 命名规范",
      targetParticipants: room.participants,
      hostParticipantId: room.participants[0]!.id,
      locale: "zh-CN",
    });

    await vi.advanceTimersByTimeAsync(0);
    const r1t1 = harness.startedTurns[0]!;
    const r1t2 = harness.startedTurns[1]!;

    harness.emitProjection(
      r1t1.input.threadId,
      makeProjection({
        threadId: r1t1.input.threadId,
        runId: "run-p1",
        userMessageId: r1t1.input.message.messageId,
        status: "completed",
        assistantText: "建议统一用 kebab-case 路径。",
      }),
      false,
    );
    harness.emitProjection(
      r1t2.input.threadId,
      makeProjection({
        threadId: r1t2.input.threadId,
        runId: "run-p2",
        userMessageId: r1t2.input.message.messageId,
        status: "completed",
        assistantText: "赞同，补充版本前缀 /v1。",
      }),
      false,
    );

    // Round 2: both members return [PASS] -> rounds 3 & 4 must be skipped, followed by 1 real host summary turn!
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.startedTurns).toHaveLength(4);
    const r2t1 = harness.startedTurns[2]!;
    const r2t2 = harness.startedTurns[3]!;

    harness.emitProjection(
      r2t1.input.threadId,
      makeProjection({
        threadId: r2t1.input.threadId,
        runId: "run-p3",
        userMessageId: r2t1.input.message.messageId,
        status: "completed",
        assistantText: "[PASS]",
      }),
      false,
    );
    harness.emitProjection(
      r2t2.input.threadId,
      makeProjection({
        threadId: r2t2.input.threadId,
        runId: "run-p4",
        userMessageId: r2t2.input.message.messageId,
        status: "completed",
        assistantText: "[PASS]",
      }),
      false,
    );

    // 5th turn is the single real host summary call (not round 3!).
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.startedTurns).toHaveLength(5);
    const summaryTurn = harness.startedTurns[4]!;
    expect(summaryTurn.input.threadId).toBe(r1t1.input.threadId);
    expect(summaryTurn.input.message.text).toContain("## 共识");
    expect(summaryTurn.input.message.text).toContain("## 下一步行动");

    harness.emitProjection(
      summaryTurn.input.threadId,
      makeProjection({
        threadId: summaryTurn.input.threadId,
        runId: "run-summary",
        userMessageId: summaryTurn.input.message.messageId,
        status: "completed",
        assistantText: "## 共识\n- 路径采用 /v1 + kebab-case\n\n## 下一步行动\n- 更新路由表",
      }),
      false,
    );

    await runPromise;

    expect(harness.startedTurns).toHaveLength(5);
    const persisted = getGroupRoomsSnapshot().rooms.find((r) => r.id === room.id)!;
    const passMessages = persisted.messages.filter((m) => m.isPass === true);
    expect(passMessages).toHaveLength(2);
    const summaryMessage = persisted.messages.find((m) => m.kind === "summary")!;
    expect(summaryMessage.status).toBe("done");
    expect(summaryMessage.text).toContain("## 共识");
    expect(persisted.messages.at(-1)?.text).toContain("[PASS]");
    expect(persisted.messages.at(-1)?.round).toBe(2);
  });

  it("does not resurrect removed participants and skips fatally failed members in subsequent rounds", async () => {
    const harness = createHarness();
    const room = createGroupRoom({
      name: "故障隔离室",
      projectKey: `${ENV_ID}:${PROJECT_ID}`,
      mode: "parallel",
      maxRounds: 2,
    })!;
    const p1 = addGroupRoomParticipant(room.id, {
      name: "Claude",
      handle: "claude",
      providerInstanceId: "claude-default",
      model: "claude-opus-4-6",
    })!;
    const p2 = addGroupRoomParticipant(room.id, {
      name: "Removed",
      handle: "removed",
      providerInstanceId: "codex-default",
      model: "gpt-6.2-sol",
    })!;
    const p3 = addGroupRoomParticipant(room.id, {
      name: "AuthFailed",
      handle: "authfailed",
      providerInstanceId: "gemini-default",
      model: "gemini-4-neon",
    })!;
    const hydratedRoom = getGroupRoomsSnapshot().rooms.find((r) => r.id === room.id)!;

    const runPromise = harness.manager.startRoomRun({
      room: hydratedRoom,
      project: makeProject(),
      userMessage: "排查并发稳定性",
      targetParticipants: [p1, p2, p3],
      autoSummary: false,
      locale: "zh-CN",
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(harness.startedTurns).toHaveLength(3);
    const [t1, t2, t3] = harness.startedTurns;

    // Delete p2 mid-run while round 1 is still executing.
    removeGroupRoomParticipant(room.id, p2.id);

    harness.emitProjection(
      t1!.input.threadId,
      makeProjection({
        threadId: t1!.input.threadId,
        runId: "run-f1",
        userMessageId: t1!.input.message.messageId,
        status: "completed",
        assistantText: "Claude 正常完成",
      }),
      false,
    );
    harness.emitProjection(
      t2!.input.threadId,
      makeProjection({
        threadId: t2!.input.threadId,
        runId: "run-f2",
        userMessageId: t2!.input.message.messageId,
        status: "completed",
        assistantText: "被删成员完成第一轮",
      }),
      false,
    );
    // p3 fails with a fatal 401 unauthorized error.
    harness.emitProjection(
      t3!.input.threadId,
      makeProjection({
        threadId: t3!.input.threadId,
        runId: "run-f3",
        userMessageId: t3!.input.message.messageId,
        status: "failed",
        sessionLastError: "401 Unauthorized: invalid api key",
      }),
      false,
    );

    // Round 2: ONLY p1 survives; p2 (deleted) and p3 (401 fatal) must NOT run in round 2.
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.startedTurns).toHaveLength(4);
    expect(harness.startedTurns[3]!.input.threadId).toBe(t1!.input.threadId);

    harness.emitProjection(
      harness.startedTurns[3]!.input.threadId,
      makeProjection({
        threadId: harness.startedTurns[3]!.input.threadId,
        runId: "run-f4",
        userMessageId: harness.startedTurns[3]!.input.message.messageId,
        status: "completed",
        assistantText: "Claude 第二轮收尾",
      }),
      false,
    );
    await runPromise;
  });

  it("continues a discussion without duplicating user bubbles and retries a failed member in-place", async () => {
    const harness = createHarness();
    const room = createTwoMemberRoom(1);
    const project = makeProject();

    const firstRun = harness.manager.startRoomRun({
      room,
      project,
      userMessage: "原议题：如何拆分前端模块",
      targetParticipants: room.participants,
      autoSummary: false,
      locale: "zh-CN",
    });

    await vi.advanceTimersByTimeAsync(0);
    const [t1, t2] = harness.startedTurns;
    harness.emitProjection(
      t1!.input.threadId,
      makeProjection({
        threadId: t1!.input.threadId,
        runId: "run-c1",
        userMessageId: t1!.input.message.messageId,
        status: "completed",
        assistantText: "按页面拆分侧栏与主区",
      }),
      false,
    );
    harness.emitProjection(
      t2!.input.threadId,
      makeProjection({
        threadId: t2!.input.threadId,
        runId: "run-c2",
        userMessageId: t2!.input.message.messageId,
        status: "failed",
      }),
      false,
    );
    await firstRun;

    const afterFirstRun = getGroupRoomsSnapshot().rooms.find((r) => r.id === room.id)!;
    const failedMsg = afterFirstRun.messages.find((m) => m.status === "error")!;
    expect(failedMsg).toBeDefined();

    // Retry only the failed member in-place.
    const retryPromise = harness.manager.retryParticipantMessage({
      room: afterFirstRun,
      project,
      messageId: failedMsg.id,
      locale: "zh-CN",
    });
    await vi.advanceTimersByTimeAsync(0);
    const retryTurn = harness.startedTurns[2]!;
    harness.emitProjection(
      retryTurn.input.threadId,
      makeProjection({
        threadId: retryTurn.input.threadId,
        runId: "run-retry",
        userMessageId: retryTurn.input.message.messageId,
        status: "completed",
        assistantText: "重试后的完整回复",
      }),
      false,
    );
    await retryPromise;

    const afterRetry = getGroupRoomsSnapshot().rooms.find((r) => r.id === room.id)!;
    expect(afterRetry.messages.find((m) => m.id === failedMsg.id)?.status).toBe("done");
    expect(afterRetry.messages.find((m) => m.id === failedMsg.id)?.text).toBe("重试后的完整回复");

    // Continue discussion ("再来一轮") must advance to round 2 without adding a duplicate user bubble.
    const userCountBefore = afterRetry.messages.filter((m) => m.role === "user").length;
    const continuePromise = harness.manager.continueRoomRun({
      room: afterRetry,
      project,
      targetParticipants: afterRetry.participants,
      autoSummary: false,
      locale: "zh-CN",
    });
    await vi.advanceTimersByTimeAsync(0);
    const c1 = harness.startedTurns[3]!;
    const c2 = harness.startedTurns[4]!;
    harness.emitProjection(
      c1.input.threadId,
      makeProjection({
        threadId: c1.input.threadId,
        runId: "run-cont-1",
        userMessageId: c1.input.message.messageId,
        status: "completed",
        assistantText: "第二轮续跑观点 A",
      }),
      false,
    );
    harness.emitProjection(
      c2.input.threadId,
      makeProjection({
        threadId: c2.input.threadId,
        runId: "run-cont-2",
        userMessageId: c2.input.message.messageId,
        status: "completed",
        assistantText: "第二轮续跑观点 B",
      }),
      false,
    );
    await continuePromise;

    const afterContinue = getGroupRoomsSnapshot().rooms.find((r) => r.id === room.id)!;
    expect(afterContinue.messages.filter((m) => m.role === "user")).toHaveLength(userCountBefore);
    const round2Replies = afterContinue.messages.filter(
      (m) => m.role === "assistant" && m.round === 2,
    );
    expect(round2Replies).toHaveLength(2);
  });

  it.each([false, true])(
    "schedules an explicit handoff and ends after a cycle or stop (stop=%s)",
    async (stop) => {
      const harness = createHarness();
      const room = createTwoMemberRoom(1);
      const run = harness.manager.startRoomRun({
        room,
        project: makeProject(),
        userMessage: "@claude 请先看这个问题",
        targetParticipants: room.participants.slice(0, 1),
        autoSummary: false,
        locale: "zh-CN",
      });

      const finishTurn = async (index: number, assistantText: string) => {
        await vi.advanceTimersByTimeAsync(0);
        expect(harness.startedTurns).toHaveLength(index + 1);
        const turn = harness.startedTurns[index]!;
        harness.emitProjection(
          turn.input.threadId,
          makeProjection({
            threadId: turn.input.threadId,
            runId: `handoff-${index}`,
            userMessageId: turn.input.message.messageId,
            status: "completed",
            assistantText,
          }),
          false,
        );
      };

      await finishTurn(0, "@codex 请继续检查。");
      if (stop) {
        await harness.manager.stopRoom(room.id);
      } else {
        await finishTurn(1, "@claude 请继续检查。");
      }
      await run;
      expect(harness.startedTurns.map(({ input }) => input.modelSelection.model)).toEqual(
        stop ? ["claude-opus-4-6"] : ["claude-opus-4-6", "gpt-5-codex"],
      );
    },
  );

  it("runs scout first on round 1 when scoutFirst is enabled and shares its summary with peers", async () => {
    const harness = createHarness();
    const room = createTwoMemberRoom(1);
    updateGroupRoom(room.id, { scoutFirst: true });
    const scoutRoom = getGroupRoomsSnapshot().rooms.find((r) => r.id === room.id)!;

    const runPromise = harness.manager.startRoomRun({
      room: scoutRoom,
      project: makeProject(),
      userMessage: "排查启动慢的根因",
      targetParticipants: scoutRoom.participants,
      hostParticipantId: scoutRoom.participants[0]!.id,
      autoSummary: false,
      locale: "zh-CN",
    });

    await vi.advanceTimersByTimeAsync(0);
    // Only the scout should start first before the remaining peer starts.
    expect(harness.startedTurns).toHaveLength(1);
    const scoutTurn = harness.startedTurns[0]!;
    expect(scoutTurn.input.message.text).toContain("首轮侦察员");

    harness.emitProjection(
      scoutTurn.input.threadId,
      makeProjection({
        threadId: scoutTurn.input.threadId,
        runId: "run-scout-1",
        userMessageId: scoutTurn.input.message.messageId,
        status: "completed",
        assistantText: "侦察摘要：瓶颈在静态导入了 5 个保活页面。",
      }),
      false,
    );

    await vi.advanceTimersByTimeAsync(0);
    expect(harness.startedTurns).toHaveLength(2);
    const peerTurn = harness.startedTurns[1]!;
    expect(peerTurn.input.message.text).toContain("侦察摘要：瓶颈在静态导入了 5 个保活页面。");

    harness.emitProjection(
      peerTurn.input.threadId,
      makeProjection({
        threadId: peerTurn.input.threadId,
        runId: "run-peer-1",
        userMessageId: peerTurn.input.message.messageId,
        status: "completed",
        assistantText: "基于侦察结果，建议改为 React.lazy。",
      }),
      false,
    );
    await runPromise;
  });

  it("softly skips a slow straggler after parallelSoftTimeoutMs so fast peers stay within prompt cache", async () => {
    const harness = createHarness({ parallelSoftTimeoutMs: 5_000 });
    const room = createTwoMemberRoom(1);

    const runPromise = harness.manager.startRoomRun({
      room,
      project: makeProject(),
      userMessage: "快速评审方案",
      targetParticipants: room.participants,
      autoSummary: false,
      locale: "zh-CN",
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(harness.startedTurns).toHaveLength(2);
    const fastTurn = harness.startedTurns[0]!;
    const slowTurn = harness.startedTurns[1]!;

    harness.emitProjection(
      fastTurn.input.threadId,
      makeProjection({
        threadId: fastTurn.input.threadId,
        runId: "run-fast-1",
        userMessageId: fastTurn.input.message.messageId,
        status: "completed",
        assistantText: "快速完成评审。",
      }),
      false,
    );

    // Advance past the 5s soft cache-guard timeout while slowTurn stays running.
    await vi.advanceTimersByTimeAsync(5_001);
    await runPromise;

    expect(harness.interruptedThreads).toEqual([
      { environmentId: ENV_ID, threadId: slowTurn.input.threadId },
    ]);
    const finalRoom = getGroupRoomsSnapshot().rooms.find((r) => r.id === room.id)!;
    const slowMessage = finalRoom.messages.find(
      (m) => m.participantId === room.participants[1]!.id,
    );
    expect(slowMessage?.status).toBe("error");
    expect(slowMessage?.error).toContain("5 分钟");
  });
});
