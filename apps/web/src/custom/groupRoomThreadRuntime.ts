import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadState } from "@t3tools/client-runtime/state/threads";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ScopedThreadRef,
  type ServerConfig,
  type ThreadId,
} from "@t3tools/contracts";
import type { AsyncResult } from "effect/reactivity";
import { newMessageId, newThreadId } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShell } from "../state/entities";
import { environmentSummaries } from "../state/presentation";
import { environmentServerConfigsAtom } from "../state/server";
import { readEnvironmentScope } from "../state/session";
import { environmentThreadStateAtom, threadEnvironment } from "../state/threads";
import { classifyPersonalActiveThread } from "./activeThreadStatus";
import { orchestratorRoomsText } from "./i18n/orchestratorRoomsText";
import type {
  StartParticipantTurnInput,
  StartParticipantTurnOutcome,
  GroupRoomRunManagerDeps,
} from "./groupRoomRunTypes";

export const GROUP_ROOM_TURN_IDLE_TIMEOUT_MS = 3 * 60 * 1000;
export const GROUP_ROOM_TURN_MAX_DURATION_MS = 20 * 60 * 1000;
const GROUP_ROOM_PARALLEL_SOFT_TIMEOUT_MS = 90 * 1000;

export function isGroupRoomThreadRunning(
  shell: EnvironmentThreadShell | null | undefined,
): boolean {
  return shell != null && classifyPersonalActiveThread(shell)?.kind === "running";
}

function defaultInterruptParticipantThread(ref: ScopedThreadRef): Promise<unknown> {
  if (!readEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope)) {
    return Promise.resolve();
  }
  return runAtomCommand(
    appAtomRegistry,
    threadEnvironment.interruptTurn,
    {
      environmentId: ref.environmentId,
      input: { threadId: ref.threadId },
    },
    { reportFailure: false },
  ).catch(() => undefined);
}

async function defaultStartParticipantTurn(
  payload: StartParticipantTurnInput,
): Promise<StartParticipantTurnOutcome> {
  if (!readEnvironmentScope(payload.environmentId, AuthOrchestrationOperateScope)) {
    return {
      ok: false,
      error: orchestratorRoomsText("Room no operate scope"),
    };
  }
  const result = await runAtomCommand(appAtomRegistry, threadEnvironment.startTurn, payload, {
    reportFailure: false,
  });
  if (result._tag === "Failure") {
    const error = squashAtomCommandFailure(result);
    return {
      ok: false,
      error: error instanceof Error ? error.message : undefined,
    };
  }
  return { ok: true };
}

function defaultGetServerConfig(environmentId: EnvironmentId): ServerConfig | undefined {
  return appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId);
}

function defaultSubscribeThreadState(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  listener: (state: AsyncResult.AsyncResult<EnvironmentThreadState, unknown>) => void,
): () => void {
  return appAtomRegistry.subscribe(environmentThreadStateAtom(environmentId, threadId), listener);
}

function defaultGetThreadState(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): AsyncResult.AsyncResult<EnvironmentThreadState, unknown> {
  return appAtomRegistry.get(environmentThreadStateAtom(environmentId, threadId));
}

function defaultSubscribeConnectedEnvironments(
  listener: (connectedIds: ReadonlyArray<EnvironmentId>) => void,
): () => void {
  return appAtomRegistry.subscribe(environmentSummaries.connectedEnvironmentIdsAtom, listener);
}

function defaultGetConnectedEnvironments(): ReadonlyArray<EnvironmentId> {
  return appAtomRegistry.get(environmentSummaries.connectedEnvironmentIdsAtom);
}

export function resolveGroupRoomThreadRuntime(deps: GroupRoomRunManagerDeps) {
  const idleTimeoutMs = deps.idleTimeoutMs ?? GROUP_ROOM_TURN_IDLE_TIMEOUT_MS;
  const maxDurationMs = deps.maxDurationMs ?? GROUP_ROOM_TURN_MAX_DURATION_MS;
  const parallelSoftTimeoutMs = deps.parallelSoftTimeoutMs ?? GROUP_ROOM_PARALLEL_SOFT_TIMEOUT_MS;
  const createThreadId = deps.newThreadId ?? newThreadId;
  const createMessageId = deps.newMessageId ?? newMessageId;
  const readShell = deps.readThreadShell ?? readThreadShell;
  const getServerConfig = deps.getServerConfig ?? defaultGetServerConfig;
  const startTurn = deps.startTurn ?? defaultStartParticipantTurn;
  const interruptThread = deps.interruptThread ?? defaultInterruptParticipantThread;
  const subscribeThreadState = deps.subscribeThreadState ?? defaultSubscribeThreadState;
  const getThreadState = deps.getThreadState ?? defaultGetThreadState;
  const subscribeConnectedEnvironments =
    deps.subscribeConnectedEnvironments ?? defaultSubscribeConnectedEnvironments;
  const getConnectedEnvironments = deps.getConnectedEnvironments ?? defaultGetConnectedEnvironments;

  return {
    idleTimeoutMs,
    maxDurationMs,
    parallelSoftTimeoutMs,
    createThreadId,
    createMessageId,
    readShell,
    getServerConfig,
    startTurn,
    interruptThread,
    subscribeThreadState,
    getThreadState,
    subscribeConnectedEnvironments,
    getConnectedEnvironments,
  };
}

export type GroupRoomThreadRuntime = ReturnType<typeof resolveGroupRoomThreadRuntime>;
