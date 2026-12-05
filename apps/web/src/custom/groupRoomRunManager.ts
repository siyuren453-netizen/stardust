import type { UploadChatImageAttachment } from "@t3tools/contracts";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  derivePendingThreadRequests,
  type PendingThreadRequests,
  type ThreadPendingApproval,
  type ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadState } from "@t3tools/client-runtime/state/threads";
import {
  AuthOrchestrationOperateScope,
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type MessageId,
  type ModelSelection,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
  type ProviderInstanceId,
  type ScopedThreadRef,
  type ServerConfig,
  type ThreadId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-react";
import { useSyncExternalStore } from "react";

import type { UiLocale } from "~/i18n";
import { m } from "~/i18n/messages";
import { newMessageId, newThreadId } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShell } from "../state/entities";
import { environmentSummaries } from "../state/presentation";
import { environmentServerConfigsAtom } from "../state/server";
import { readEnvironmentScope } from "../state/session";
import { environmentThreadStateAtom, threadEnvironment } from "../state/threads";
import { DEFAULT_INTERACTION_MODE, DEFAULT_RUNTIME_MODE } from "../types";
import { classifyPersonalActiveThread } from "./activeThreadStatus";
import { stopGroupRoomRuns, type ActiveRoomRunSession } from "./groupRoomRuns";
import {
  GROUP_ROOM_FATAL_ERROR_LOCALIZED_TOKENS,
  orchestratorRoomsText,
} from "./i18n/orchestratorRoomsText";
import {
  appendGroupRoomMessage,
  bindGroupRoomParticipantThread,
  buildRoomSummaryPrompt,
  buildRoomTurnPrompt,
  canAdvanceGroupRoomRound,
  clampGroupRoomMaxRounds,
  getGroupRoomsSnapshot,
  isGroupRoomPassReply,
  updateGroupRoomMessage,
  updateGroupRoomParticipant,
  type GroupChatRoom,
  type GroupRoomMessage,
  type GroupRoomMessageAttachment,
  type GroupRoomParticipant,
} from "./orchestratorRooms";

export const GROUP_ROOM_TURN_IDLE_TIMEOUT_MS = 3 * 60 * 1000;
export const GROUP_ROOM_TURN_MAX_DURATION_MS = 20 * 60 * 1000;
const GROUP_ROOM_PARALLEL_SOFT_TIMEOUT_MS = 90 * 1000;

export interface GroupRoomMessagePendingRequests {
  readonly threadRef: ScopedThreadRef;
  readonly approvals: readonly ThreadPendingApproval[];
  readonly userInputs: readonly ThreadPendingUserInput[];
}

export interface GroupRoomRunSnapshot {
  readonly roomId: string | null;
  readonly isRunning: boolean;
  readonly stopping: boolean;
  readonly currentRound: number;
  readonly inProgressMessageIds: readonly string[];
  readonly liveReplyByMessageId: Readonly<Record<string, string>>;
  readonly pendingRequestsByMessageId: Readonly<Record<string, GroupRoomMessagePendingRequests>>;
}

export interface StartGroupRoomRunInput {
  readonly room: GroupChatRoom;
  readonly project: EnvironmentProject;
  readonly userMessage: string;
  readonly maxRounds?: number | undefined;
  readonly attachments?: readonly UploadChatImageAttachment[] | undefined;
  readonly messageAttachments?: readonly GroupRoomMessageAttachment[] | undefined;
  readonly targetParticipants: readonly GroupRoomParticipant[];
  readonly hostParticipantId?: string | undefined;
  readonly autoSummary?: boolean | undefined;
  readonly locale: UiLocale;
}

export interface ContinueGroupRoomRunInput {
  readonly room: GroupChatRoom;
  readonly project: EnvironmentProject;
  readonly targetParticipants: readonly GroupRoomParticipant[];
  readonly hostParticipantId?: string | undefined;
  readonly autoSummary?: boolean | undefined;
  readonly locale: UiLocale;
}

export interface RetryGroupRoomMessageInput {
  readonly room: GroupChatRoom;
  readonly project: EnvironmentProject;
  readonly messageId: string;
  readonly locale: UiLocale;
}

export interface SummarizeGroupRoomInput {
  readonly room: GroupChatRoom;
  readonly project: EnvironmentProject;
  readonly hostParticipantId?: string | undefined;
  readonly retryMessageId?: string | undefined;
  readonly locale: UiLocale;
}

export interface StopGroupRoomRunOptions {
  readonly appendAbortNotice?: boolean | undefined;
  readonly locale?: UiLocale | undefined;
  readonly resetAfterStop?: boolean | undefined;
}

export interface StartParticipantTurnInput {
  readonly environmentId: EnvironmentId;
  readonly input: {
    readonly threadId: ThreadId;
    readonly message: {
      readonly messageId: MessageId;
      readonly role: "user";
      readonly text: string;
      readonly attachments: readonly UploadChatImageAttachment[];
    };
    readonly modelSelection: ModelSelection;
    readonly titleSeed: string;
    readonly runtimeMode:
      | typeof DEFAULT_RUNTIME_MODE
      | "approval-required"
      | "auto-accept-edits"
      | "auto"
      | "full-access";
    readonly interactionMode: typeof DEFAULT_INTERACTION_MODE;
    readonly bootstrap?: {
      readonly createThread: {
        readonly projectId: EnvironmentProject["id"];
        readonly title: string;
        readonly modelSelection: ModelSelection;
        readonly runtimeMode:
          | typeof DEFAULT_RUNTIME_MODE
          | "approval-required"
          | "auto-accept-edits"
          | "auto"
          | "full-access";
        readonly interactionMode: typeof DEFAULT_INTERACTION_MODE;
        readonly branch: null;
        readonly worktreePath: null;
        readonly createdAt: string;
      };
    };
    readonly createdAt: string;
  };
}

export type StartParticipantTurnOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly error?: string | undefined };

export interface GroupRoomRunManagerDeps {
  readonly idleTimeoutMs?: number | undefined;
  readonly maxDurationMs?: number | undefined;
  readonly parallelSoftTimeoutMs?: number | undefined;
  readonly newThreadId?: (() => ThreadId) | undefined;
  readonly newMessageId?: (() => MessageId) | undefined;
  readonly readThreadShell?: ((ref: ScopedThreadRef) => EnvironmentThreadShell | null) | undefined;
  readonly getServerConfig?:
    | ((environmentId: EnvironmentId) => ServerConfig | undefined)
    | undefined;
  readonly startTurn?:
    | ((payload: StartParticipantTurnInput) => Promise<StartParticipantTurnOutcome>)
    | undefined;
  readonly interruptThread?: ((ref: ScopedThreadRef) => Promise<unknown>) | undefined;
  readonly subscribeThreadState?:
    | ((
        environmentId: EnvironmentId,
        threadId: ThreadId,
        listener: (state: AsyncResult.AsyncResult<EnvironmentThreadState, unknown>) => void,
      ) => () => void)
    | undefined;
  readonly getThreadState?:
    | ((
        environmentId: EnvironmentId,
        threadId: ThreadId,
      ) => AsyncResult.AsyncResult<EnvironmentThreadState, unknown>)
    | undefined;
  readonly subscribeConnectedEnvironments?:
    | ((listener: (connectedIds: ReadonlyArray<EnvironmentId>) => void) => () => void)
    | undefined;
  readonly getConnectedEnvironments?: (() => ReadonlyArray<EnvironmentId>) | undefined;
}

export interface GroupRoomRunManager {
  readonly getRoomSnapshot: (roomId: string | null) => GroupRoomRunSnapshot;
  readonly subscribe: (listener: () => void, roomId?: string | null) => () => void;
  readonly startRoomRun: (input: StartGroupRoomRunInput) => Promise<void>;
  readonly continueRoomRun: (input: ContinueGroupRoomRunInput) => Promise<void>;
  readonly retryParticipantMessage: (input: RetryGroupRoomMessageInput) => Promise<void>;
  readonly summarizeRoom: (input: SummarizeGroupRoomInput) => Promise<void>;
  readonly stopRoom: (roomId: string, options?: StopGroupRoomRunOptions) => Promise<boolean>;
  readonly resetIdleRoom: (roomId: string) => void;
  readonly reconcileRoomAfterReload: (roomId: string, locale: UiLocale) => void;
}

interface TurnWaitResult {
  readonly outcome: "done" | "error" | "aborted";
  readonly text: string;
  readonly runId?: string | undefined;
  readonly error?: string | undefined;
  readonly reason?: "timeout" | "offline" | undefined;
  readonly timeoutKind?: "idle" | "max-duration" | undefined;
  readonly threadDeleted?: true | undefined;
}

interface SingleTurnExecutionResult {
  readonly message: GroupRoomMessage | null;
  readonly fatal: boolean;
}

const FATAL_PARTICIPANT_ERROR_PATTERN =
  /\b(401|403|429)\b|unauthoriz|unauthenticat|invalid api key|forbidden|permission|operate scope|quota|rate.?limit|usage.?limit|billing|insufficient|credit|thread.*deleted|not found/i;

function isFatalParticipantError(error: string | undefined, threadDeleted = false): boolean {
  if (threadDeleted) return true;
  if (!error) return false;
  if (FATAL_PARTICIPANT_ERROR_PATTERN.test(error)) return true;
  return GROUP_ROOM_FATAL_ERROR_LOCALIZED_TOKENS.some((token) => error.includes(token));
}

interface MutableRoomRunEntry {
  readonly roomId: string;
  session: ActiveRoomRunSession | null;
  stopping: boolean;
  currentRound: number;
  inProgressMessageIds: string[];
  liveReplyByMessageId: Record<string, string>;
  pendingRequestsByMessageId: Record<string, GroupRoomMessagePendingRequests>;
  recoverySubscriptions: Map<string, () => void>;
  snapshot: GroupRoomRunSnapshot;
}

const EMPTY_IN_PROGRESS_IDS: readonly string[] = Object.freeze([]);
const EMPTY_LIVE_REPLIES: Readonly<Record<string, string>> = Object.freeze({});
const EMPTY_PENDING_REQUESTS: Readonly<Record<string, GroupRoomMessagePendingRequests>> =
  Object.freeze({});

const IDLE_ROOM_RUN_SNAPSHOT: GroupRoomRunSnapshot = Object.freeze({
  roomId: null,
  isRunning: false,
  stopping: false,
  currentRound: 0,
  inProgressMessageIds: EMPTY_IN_PROGRESS_IDS,
  liveReplyByMessageId: EMPTY_LIVE_REPLIES,
  pendingRequestsByMessageId: EMPTY_PENDING_REQUESTS,
});

export function isGroupRoomThreadRunning(
  shell: EnvironmentThreadShell | null | undefined,
): boolean {
  return shell != null && classifyPersonalActiveThread(shell)?.kind === "running";
}

function formatMinutesLabel(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return `${minutes}m`;
}

function formatTurnGuardNotice(
  reason: "idle-timeout" | "max-duration" | "offline",
  locale: UiLocale,
  participantName?: string,
  timeoutMs?: number,
): string {
  if (reason === "offline") {
    return orchestratorRoomsText("Room environment offline", undefined, locale);
  }
  const timedOut = m(msg("Timed out"));
  const fallback = orchestratorRoomsText("System run failed fallback", undefined, locale);
  const duration = formatMinutesLabel(
    timeoutMs ??
      (reason === "max-duration"
        ? GROUP_ROOM_TURN_MAX_DURATION_MS
        : GROUP_ROOM_TURN_IDLE_TIMEOUT_MS),
  );
  const detail =
    reason === "max-duration"
      ? `${duration} max`
      : `${duration} ${orchestratorRoomsText("Status idle", undefined, locale)}`;
  const summary = `${timedOut} (${detail}) · ${fallback}`;
  return participantName ? `${participantName}: ${summary}` : summary;
}

function timestampToken(value: DateTime.Utc | null | undefined): string {
  if (value == null) return "";
  return String(DateTime.toEpochMillis(value));
}

function formatTurnItemActivity(item: OrchestrationV2TurnItem): string {
  const base = `${item.id}:${item.type}:${item.status}:${timestampToken(item.updatedAt)}`;
  switch (item.type) {
    case "assistant_message":
      return `${base}:t${item.text.length}:${item.streaming ? 1 : 0}`;
    case "reasoning":
      return `${base}:r${item.text.length}:${item.streaming ? 1 : 0}`;
    case "proposed_plan":
      return `${base}:p${item.markdown.length}:${item.streaming ? 1 : 0}`;
    case "command_execution":
      return `${base}:o${item.output?.length ?? 0}:e${item.exitCode ?? ""}`;
    case "file_change":
      return `${base}:d${item.diffStr?.length ?? 0}:c${item.changes?.length ?? 0}:+${item.additions ?? 0}:-${item.deletions ?? 0}`;
    case "file_search":
    case "web_search":
      return `${base}:s${item.results?.length ?? 0}`;
    case "subagent":
      return `${base}:g${item.progress?.length ?? 0}:res${item.result?.length ?? 0}`;
    case "todo_list":
      return `${base}:todo${item.steps.map((step) => `${step.id}=${step.status}`).join(",")}`;
    case "dynamic_tool":
      return `${base}:out${item.output !== undefined ? 1 : 0}`;
    default:
      return base;
  }
}

function computeRunActivitySignature(
  projection: OrchestrationV2ThreadProjection,
  run: OrchestrationV2Run,
): string {
  const parts: string[] = [
    `run:${run.id}:${run.status}:${run.activeAttemptId ?? ""}:${timestampToken(run.startedAt)}:${timestampToken(run.workStartedAt)}`,
  ];

  const seenItemIds = new Set<string>();
  for (const row of projection.visibleTurnItems) {
    if (row.item.runId !== run.id) continue;
    seenItemIds.add(row.item.id);
    parts.push(`vi:${formatTurnItemActivity(row.item)}`);
  }
  for (const item of projection.turnItems) {
    if (item.runId !== run.id || seenItemIds.has(item.id)) continue;
    seenItemIds.add(item.id);
    parts.push(`ti:${formatTurnItemActivity(item)}`);
  }

  for (const message of projection.messages) {
    if (message.runId !== run.id) continue;
    parts.push(
      `msg:${message.id}:${message.role}:${message.text.length}:${message.streaming ? 1 : 0}:${timestampToken(message.updatedAt)}`,
    );
  }

  for (const subagent of projection.subagents) {
    if (subagent.runId !== run.id) continue;
    parts.push(
      `sub:${subagent.id}:${subagent.status}:${subagent.progress?.length ?? 0}:${subagent.result?.length ?? 0}:${timestampToken(subagent.updatedAt)}`,
    );
  }

  for (const attempt of projection.attempts) {
    if (attempt.runId !== run.id) continue;
    parts.push(`att:${attempt.id}:${attempt.status}`);
  }

  for (const node of projection.nodes) {
    if (node.runId !== run.id) continue;
    parts.push(`node:${node.id}:${node.status}`);
  }

  for (const plan of projection.plans) {
    if (plan.runId !== run.id) continue;
    const size = plan.kind === "proposed_plan" ? plan.markdown.length : plan.steps.length;
    parts.push(`plan:${plan.id}:${plan.status}:${size}`);
  }

  for (const request of projection.runtimeRequests ?? []) {
    parts.push(`req:${request.id}:${request.kind}:${request.status}`);
  }

  return parts.join("|");
}

function extractRunAssistantReply(
  projection: OrchestrationV2ThreadProjection,
  runId: string,
): string {
  const itemTexts: string[] = [];
  for (const row of projection.visibleTurnItems) {
    if (row.item.type === "assistant_message" && row.item.runId === runId) {
      const trimmed = row.item.text.trim();
      if (trimmed.length > 0) {
        itemTexts.push(trimmed);
      }
    }
  }
  if (itemTexts.length > 0) {
    return itemTexts.join("\n\n");
  }
  const messageTexts: string[] = [];
  for (const message of projection.messages) {
    if (message.role === "assistant" && message.runId === runId) {
      const trimmed = message.text.trim();
      if (trimmed.length > 0) {
        messageTexts.push(trimmed);
      }
    }
  }
  return messageTexts.join("\n\n");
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

function buildEntrySnapshot(entry: MutableRoomRunEntry): GroupRoomRunSnapshot {
  return Object.freeze({
    roomId: entry.roomId,
    isRunning: entry.session !== null,
    stopping: entry.stopping,
    currentRound: entry.currentRound,
    inProgressMessageIds:
      entry.inProgressMessageIds.length === 0
        ? EMPTY_IN_PROGRESS_IDS
        : Object.freeze([...entry.inProgressMessageIds]),
    liveReplyByMessageId:
      Object.keys(entry.liveReplyByMessageId).length === 0
        ? EMPTY_LIVE_REPLIES
        : Object.freeze({ ...entry.liveReplyByMessageId }),
    pendingRequestsByMessageId:
      Object.keys(entry.pendingRequestsByMessageId).length === 0
        ? EMPTY_PENDING_REQUESTS
        : Object.freeze({ ...entry.pendingRequestsByMessageId }),
  });
}

export function createGroupRoomRunManager(deps: GroupRoomRunManagerDeps = {}): GroupRoomRunManager {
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

  const entries = new Map<string, MutableRoomRunEntry>();
  const globalListeners = new Set<() => void>();
  const roomListeners = new Map<string, Set<() => void>>();

  const notifyRoom = (roomId: string) => {
    const scoped = roomListeners.get(roomId);
    if (scoped) {
      for (const listener of scoped) {
        listener();
      }
    }
    for (const listener of globalListeners) {
      listener();
    }
  };

  const getOrCreateEntry = (roomId: string): MutableRoomRunEntry => {
    const existing = entries.get(roomId);
    if (existing) return existing;
    const created: MutableRoomRunEntry = {
      roomId,
      session: null,
      stopping: false,
      currentRound: 0,
      inProgressMessageIds: [],
      liveReplyByMessageId: {},
      pendingRequestsByMessageId: {},
      recoverySubscriptions: new Map(),
      snapshot: IDLE_ROOM_RUN_SNAPSHOT,
    };
    created.snapshot = buildEntrySnapshot(created);
    entries.set(roomId, created);
    return created;
  };

  const disposeRecoverySubscriptions = (entry: MutableRoomRunEntry) => {
    for (const unsubscribe of entry.recoverySubscriptions.values()) {
      unsubscribe();
    }
    entry.recoverySubscriptions.clear();
  };

  const commitEntry = (entry: MutableRoomRunEntry) => {
    entry.snapshot = buildEntrySnapshot(entry);
    notifyRoom(entry.roomId);
  };

  const addInProgressMessage = (entry: MutableRoomRunEntry, messageId: string) => {
    if (entry.inProgressMessageIds.includes(messageId)) return;
    entry.inProgressMessageIds.push(messageId);
    commitEntry(entry);
  };

  const setLiveReply = (entry: MutableRoomRunEntry, messageId: string, text: string) => {
    if (entry.liveReplyByMessageId[messageId] === text) return;
    entry.liveReplyByMessageId[messageId] = text;
    commitEntry(entry);
  };

  const setPendingRequests = (
    entry: MutableRoomRunEntry,
    messageId: string,
    threadRef: ScopedThreadRef,
    pending: PendingThreadRequests,
  ) => {
    const hasPending = pending.approvals.length > 0 || pending.userInputs.length > 0;
    const prev = entry.pendingRequestsByMessageId[messageId];
    if (!hasPending) {
      if (!prev) return;
      delete entry.pendingRequestsByMessageId[messageId];
      commitEntry(entry);
      return;
    }
    const nextSignature = `${pending.approvals.map((item) => `${item.requestId}:${item.responseCapability}`).join(",")}|${pending.userInputs.map((item) => `${item.requestId}:${item.responseCapability}`).join(",")}`;
    const prevSignature = prev
      ? `${prev.approvals.map((item) => `${item.requestId}:${item.responseCapability}`).join(",")}|${prev.userInputs.map((item) => `${item.requestId}:${item.responseCapability}`).join(",")}`
      : "";
    if (prev && prevSignature === nextSignature) return;
    entry.pendingRequestsByMessageId[messageId] = {
      threadRef,
      approvals: pending.approvals,
      userInputs: pending.userInputs,
    };
    commitEntry(entry);
  };

  const clearInProgressMessage = (entry: MutableRoomRunEntry, messageId: string) => {
    const hadId = entry.inProgressMessageIds.includes(messageId);
    const hadText = Object.hasOwn(entry.liveReplyByMessageId, messageId);
    const hadPending = Object.hasOwn(entry.pendingRequestsByMessageId, messageId);
    if (!hadId && !hadText && !hadPending) return;
    if (hadId) {
      entry.inProgressMessageIds = entry.inProgressMessageIds.filter((id) => id !== messageId);
    }
    if (hadText) {
      delete entry.liveReplyByMessageId[messageId];
    }
    if (hadPending) {
      delete entry.pendingRequestsByMessageId[messageId];
    }
    commitEntry(entry);
  };

  const waitForParticipantTurnOutcome = (input: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly userMessageId: MessageId;
    readonly signal: AbortSignal;
    readonly locale: UiLocale;
    readonly onStreamText: (text: string) => void;
    readonly onRunId: (runId: string) => void;
    readonly onPendingRequests?: (pending: PendingThreadRequests) => void;
  }): Promise<TurnWaitResult> => {
    if (input.signal.aborted) {
      return Promise.resolve({ outcome: "aborted", text: "" });
    }

    const threadRef = scopeThreadRef(input.environmentId, input.threadId);

    return new Promise<TurnWaitResult>((resolve) => {
      let settled = false;
      let latestText = "";
      let trackedRunId: string | undefined;
      let lastActivitySignature: string | null = null;
      let awaitingUserAction = false;
      let unsubscribeThread: (() => void) | null = null;
      let unsubscribeConnected: (() => void) | null = null;
      let unsubscribeThreadWhenReady = false;
      let unsubscribeConnectedWhenReady = false;
      let idleTimerId: ReturnType<typeof setTimeout> | null = null;
      let maxTimerId: ReturnType<typeof setTimeout> | null = null;

      const clearIdleTimer = () => {
        if (idleTimerId !== null) {
          clearTimeout(idleTimerId);
          idleTimerId = null;
        }
      };

      const finish = (result: TurnWaitResult) => {
        if (settled) return;
        settled = true;
        clearIdleTimer();
        if (maxTimerId !== null) {
          clearTimeout(maxTimerId);
          maxTimerId = null;
        }
        input.onPendingRequests?.({ approvals: [], userInputs: [] });
        input.signal.removeEventListener("abort", handleAbort);
        if (unsubscribeThread === null) {
          unsubscribeThreadWhenReady = true;
        } else {
          unsubscribeThread();
        }
        if (unsubscribeConnected === null) {
          unsubscribeConnectedWhenReady = true;
        } else {
          unsubscribeConnected();
        }
        resolve(result);
      };

      const armIdleTimer = () => {
        if (settled || awaitingUserAction) return;
        clearIdleTimer();
        idleTimerId = setTimeout(() => {
          finish({
            outcome: "error",
            text: latestText,
            ...(trackedRunId !== undefined ? { runId: trackedRunId } : {}),
            error: formatTurnGuardNotice("idle-timeout", input.locale, undefined, idleTimeoutMs),
            reason: "timeout",
            timeoutKind: "idle",
          });
        }, idleTimeoutMs);
      };

      const handleAbort = () => {
        finish({
          outcome: "aborted",
          text: latestText,
          ...(trackedRunId !== undefined ? { runId: trackedRunId } : {}),
        });
      };

      const inspectConnected = (connectedIds: ReadonlyArray<EnvironmentId>) => {
        if (settled) return;
        if (!connectedIds.includes(input.environmentId)) {
          finish({
            outcome: "error",
            text: latestText,
            ...(trackedRunId !== undefined ? { runId: trackedRunId } : {}),
            error: formatTurnGuardNotice("offline", input.locale),
            reason: "offline",
          });
        }
      };

      const inspect = (asyncState: AsyncResult.AsyncResult<EnvironmentThreadState, unknown>) => {
        if (settled) return;
        if (!AsyncResult.isSuccess(asyncState)) return;
        const threadState = asyncState.value;

        if (threadState.status === "deleted") {
          finish({
            outcome: "error",
            text: latestText,
            error: orchestratorRoomsText("System member deleted error", undefined, input.locale),
            threadDeleted: true,
          });
          return;
        }

        const projection = Option.getOrNull(threadState.data);
        if (!projection) return;

        const matchedRun = projection.runs.find(
          (candidate) => candidate.userMessageId === input.userMessageId,
        );
        if (!matchedRun) return;

        if (trackedRunId !== matchedRun.id) {
          trackedRunId = matchedRun.id;
          input.onRunId(matchedRun.id);
        }

        const pendingRequests = derivePendingThreadRequests(projection);
        const hasPendingPrompt =
          pendingRequests.approvals.length > 0 || pendingRequests.userInputs.length > 0;
        input.onPendingRequests?.(pendingRequests);

        // Pause the idle timer while waiting on user approval/input so the member is never timed out silently.
        if (hasPendingPrompt !== awaitingUserAction) {
          awaitingUserAction = hasPendingPrompt;
          if (awaitingUserAction) {
            clearIdleTimer();
          } else {
            armIdleTimer();
          }
        }

        const activitySignature = computeRunActivitySignature(projection, matchedRun);
        if (activitySignature !== lastActivitySignature) {
          lastActivitySignature = activitySignature;
          if (!awaitingUserAction) {
            armIdleTimer();
          }
        }

        const replyText = extractRunAssistantReply(projection, matchedRun.id);
        if (replyText.length > 0 && replyText !== latestText) {
          latestText = replyText;
          input.onStreamText(replyText);
        }

        if (matchedRun.status === "completed") {
          finish({
            outcome: "done",
            text: latestText,
            runId: matchedRun.id,
          });
          return;
        }

        if (matchedRun.status === "failed") {
          const shell = readShell(threadRef);
          const sessionError =
            projection.providerSessions.findLast((session) => session.lastError !== null)
              ?.lastError ?? undefined;
          finish({
            outcome: "error",
            text: latestText,
            runId: matchedRun.id,
            error:
              shell?.runtime?.lastError ??
              sessionError ??
              orchestratorRoomsText("System run failed fallback", undefined, input.locale),
          });
          return;
        }

        if (
          matchedRun.status === "interrupted" ||
          matchedRun.status === "cancelled" ||
          matchedRun.status === "rolled_back"
        ) {
          finish({
            outcome: "aborted",
            text: latestText,
            runId: matchedRun.id,
          });
        }
      };

      armIdleTimer();
      maxTimerId = setTimeout(() => {
        finish({
          outcome: "error",
          text: latestText,
          ...(trackedRunId !== undefined ? { runId: trackedRunId } : {}),
          error: formatTurnGuardNotice("max-duration", input.locale, undefined, maxDurationMs),
          reason: "timeout",
          timeoutKind: "max-duration",
        });
      }, maxDurationMs);

      input.signal.addEventListener("abort", handleAbort, { once: true });
      unsubscribeConnected = subscribeConnectedEnvironments(inspectConnected);
      if (unsubscribeConnectedWhenReady) {
        unsubscribeConnected();
        return;
      }
      inspectConnected(getConnectedEnvironments());
      if (settled) return;

      unsubscribeThread = subscribeThreadState(input.environmentId, input.threadId, inspect);
      if (unsubscribeThreadWhenReady) {
        unsubscribeThread();
        return;
      }
      inspect(getThreadState(input.environmentId, input.threadId));
    });
  };

  const runSingleParticipantTurn = async (params: {
    readonly entry: MutableRoomRunEntry;
    readonly session: ActiveRoomRunSession;
    readonly roomId: string;
    readonly roomSnapshot: Pick<
      GroupChatRoom,
      "name" | "mode" | "executionMode" | "maxRounds" | "participants"
    >;
    readonly project: EnvironmentProject;
    readonly participant: GroupRoomParticipant;
    readonly userMessage: string;
    readonly attachments?: readonly UploadChatImageAttachment[] | undefined;
    readonly roundNumber: number;
    readonly recentTranscript: readonly GroupRoomMessage[];
    readonly locale: UiLocale;
    readonly existingMessageId?: string | undefined;
    readonly isContinueRound?: boolean | undefined;
    readonly isScoutTurn?: boolean | undefined;
    readonly isSummaryTurn?: boolean | undefined;
    readonly summaryTotalRounds?: number | undefined;
    readonly softAbortSignal?: AbortSignal | undefined;
  }): Promise<SingleTurnExecutionResult> => {
    const {
      entry,
      session,
      roomId,
      roomSnapshot,
      project,
      participant,
      userMessage,
      attachments,
      roundNumber,
      recentTranscript,
      locale,
      existingMessageId,
      isContinueRound,
      isScoutTurn,
      isSummaryTurn,
      summaryTotalRounds,
      softAbortSignal,
    } = params;
    if (session.aborted || softAbortSignal?.aborted) return { message: null, fatal: false };

    const environmentId = project.environmentId;
    const existingBinding = participant.threadRef;
    const existingShell =
      existingBinding && existingBinding.environmentId === environmentId
        ? readShell(
            scopeThreadRef(
              existingBinding.environmentId as EnvironmentId,
              existingBinding.threadId as ThreadId,
            ),
          )
        : null;
    // Only reuse a live thread that still belongs to the room's current project.
    const reusableRef =
      existingBinding &&
      existingShell !== null &&
      existingShell.deletedAt == null &&
      existingShell.projectId === project.id
        ? scopeThreadRef(
            existingBinding.environmentId as EnvironmentId,
            existingBinding.threadId as ThreadId,
          )
        : null;

    const prompt = isSummaryTurn
      ? buildRoomSummaryPrompt({
          room: roomSnapshot,
          host: participant,
          userMessage,
          discussionMessages: recentTranscript,
          totalRounds: summaryTotalRounds ?? roundNumber,
          reuseThread: reusableRef !== null,
          lastSeenMessageId: participant.lastSeenMessageId,
          locale,
        })
      : buildRoomTurnPrompt({
          room: roomSnapshot,
          participant,
          userMessage,
          recentTranscript,
          round: roundNumber,
          reuseThread: reusableRef !== null,
          isContinueRound,
          isScoutTurn,
          lastSeenMessageId: participant.lastSeenMessageId,
          locale,
        });

    const targetThreadId: ThreadId = reusableRef ? reusableRef.threadId : createThreadId();
    const targetThreadRef = scopeThreadRef(environmentId, targetThreadId);
    const threadMapKey = scopedThreadKey(targetThreadRef);
    session.activeThreads.set(threadMapKey, targetThreadRef);

    const placeholder =
      existingMessageId !== undefined
        ? updateGroupRoomMessage(roomId, existingMessageId, {
            text: "",
            status: "streaming",
            error: null,
            isPass: null,
            threadRef: targetThreadRef,
          })
        : appendGroupRoomMessage(roomId, {
            role: "assistant",
            ...(isSummaryTurn ? { kind: "summary" as const } : {}),
            participantId: participant.id,
            authorName: participant.name,
            handle: participant.handle,
            model: participant.model,
            text: "",
            round: roundNumber,
            status: "streaming",
            threadRef: targetThreadRef,
          });
    if (!placeholder) {
      session.activeThreads.delete(threadMapKey);
      return { message: null, fatal: false };
    }

    addInProgressMessage(entry, placeholder.id);

    const serverConfig = getServerConfig(environmentId);
    const projectSettings = resolveProjectSettings(
      serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS,
      project.id,
      project,
    );
    const isReadonlyMode = (roomSnapshot.executionMode ?? "readonly") === "readonly";
    const runtimeMode =
      isReadonlyMode || isSummaryTurn
        ? "approval-required"
        : (projectSettings.settings.defaultRuntimeMode ?? DEFAULT_RUNTIME_MODE);

    const assistantShell =
      participant.assistantRef !== undefined
        ? readShell(
            scopeThreadRef(
              participant.assistantRef.environmentId as EnvironmentId,
              participant.assistantRef.threadId as ThreadId,
            ),
          )
        : null;
    const effectiveModelOptions =
      participant.modelOptions && participant.modelOptions.length > 0
        ? participant.modelOptions
        : assistantShell?.modelSelection.options;
    const modelSelection: ModelSelection = {
      instanceId: participant.providerInstanceId as ProviderInstanceId,
      model: participant.model,
      ...(effectiveModelOptions && effectiveModelOptions.length > 0
        ? { options: effectiveModelOptions }
        : {}),
    };
    const userMessageId = createMessageId();
    const createdAt = new Date().toISOString();

    const startResult = await startTurn({
      environmentId,
      input: {
        threadId: targetThreadId,
        message: {
          messageId: userMessageId,
          role: "user",
          text: prompt,
          attachments: !isSummaryTurn && roundNumber === 1 ? (attachments ?? []) : [],
        },
        modelSelection,
        titleSeed: `[${roomSnapshot.name}] ${participant.name}`,
        runtimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        ...(reusableRef === null
          ? {
              bootstrap: {
                createThread: {
                  projectId: project.id,
                  title: `[${roomSnapshot.name}] ${participant.name}`,
                  modelSelection,
                  runtimeMode,
                  interactionMode: DEFAULT_INTERACTION_MODE,
                  branch: null,
                  worktreePath: null,
                  createdAt,
                },
              },
            }
          : {}),
        createdAt,
      },
    }).catch((error): StartParticipantTurnOutcome => ({
      ok: false,
      error: error instanceof Error ? error.message : undefined,
    }));

    if (!startResult.ok) {
      session.activeThreads.delete(threadMapKey);
      if (session.aborted || session.abortController.signal.aborted) {
        const updated = updateGroupRoomMessage(roomId, placeholder.id, {
          status: "aborted",
        });
        clearInProgressMessage(entry, placeholder.id);
        return { message: updated, fatal: false };
      }
      const errorText =
        startResult.error ?? orchestratorRoomsText("System run failed fallback", undefined, locale);
      const updated = updateGroupRoomMessage(roomId, placeholder.id, {
        status: "error",
        error: errorText,
      });
      clearInProgressMessage(entry, placeholder.id);
      return { message: updated, fatal: isFatalParticipantError(errorText) };
    }

    if (reusableRef === null) {
      bindGroupRoomParticipantThread(roomId, participant.id, targetThreadRef);
    }

    // The first interrupt may have arrived before the server created the turn.
    if (session.aborted || session.abortController.signal.aborted) {
      session.activeThreads.delete(threadMapKey);
      await interruptThread(targetThreadRef).catch(() => undefined);
      const updated = updateGroupRoomMessage(roomId, placeholder.id, {
        status: "aborted",
      });
      clearInProgressMessage(entry, placeholder.id);
      return { message: updated, fatal: false };
    }

    let capturedRunId: string | undefined;
    const turnAbortController = new AbortController();
    const forwardAbort = () => turnAbortController.abort();
    if (session.abortController.signal.aborted || softAbortSignal?.aborted) {
      turnAbortController.abort();
    } else {
      session.abortController.signal.addEventListener("abort", forwardAbort, { once: true });
      softAbortSignal?.addEventListener("abort", forwardAbort, { once: true });
    }
    let waitResult: TurnWaitResult;
    try {
      waitResult = await waitForParticipantTurnOutcome({
        environmentId,
        threadId: targetThreadId,
        userMessageId,
        signal: turnAbortController.signal,
        locale,
        onRunId: (runId) => {
          capturedRunId = runId;
          updateGroupRoomMessage(roomId, placeholder.id, { sourceRunId: runId });
        },
        onStreamText: (text) => {
          setLiveReply(entry, placeholder.id, text);
        },
        onPendingRequests: (pending) => {
          setPendingRequests(entry, placeholder.id, targetThreadRef, pending);
        },
      });
    } finally {
      session.abortController.signal.removeEventListener("abort", forwardAbort);
      softAbortSignal?.removeEventListener("abort", forwardAbort);
    }

    session.activeThreads.delete(threadMapKey);

    const timedOutBySoftGuard =
      waitResult.outcome === "aborted" &&
      softAbortSignal?.aborted === true &&
      !session.aborted &&
      !session.abortController.signal.aborted;
    if (timedOutBySoftGuard) {
      void interruptThread(targetThreadRef).catch(() => undefined);
      const updated = updateGroupRoomMessage(roomId, placeholder.id, {
        text: waitResult.text.trim(),
        status: "error",
        error: orchestratorRoomsText("Soft timeout skipped", undefined, locale),
        isPass: null,
        ...((waitResult.runId ?? capturedRunId)
          ? { sourceRunId: waitResult.runId ?? capturedRunId }
          : {}),
      });
      clearInProgressMessage(entry, placeholder.id);
      return { message: updated, fatal: false };
    }

    if (waitResult.reason === "timeout") {
      void interruptThread(targetThreadRef).catch(() => undefined);
      const timeoutReason =
        waitResult.timeoutKind === "max-duration" ? "max-duration" : "idle-timeout";
      const timeoutLimit =
        waitResult.timeoutKind === "max-duration" ? maxDurationMs : idleTimeoutMs;
      appendGroupRoomMessage(roomId, {
        role: "system",
        authorName: orchestratorRoomsText("System label", undefined, locale),
        text: formatTurnGuardNotice(timeoutReason, locale, participant.name, timeoutLimit),
        round: roundNumber,
        status: "error",
      });
    } else if (waitResult.reason === "offline") {
      session.aborted = true;
      session.abortController.abort();
      if (!session.offlineNotified) {
        session.offlineNotified = true;
        appendGroupRoomMessage(roomId, {
          role: "system",
          authorName: orchestratorRoomsText("System label", undefined, locale),
          text: formatTurnGuardNotice("offline", locale),
          round: roundNumber,
          status: "error",
        });
      }
    }

    const trimmedReply = waitResult.text.trim();
    const isPass =
      waitResult.outcome === "done" && !isSummaryTurn && isGroupRoomPassReply(trimmedReply);
    const finalText = isPass
      ? "[PASS]"
      : trimmedReply.length > 0
        ? trimmedReply
        : waitResult.outcome === "done"
          ? orchestratorRoomsText("Empty reply fallback", undefined, locale)
          : "";

    const updated = updateGroupRoomMessage(roomId, placeholder.id, {
      text: finalText,
      status: waitResult.outcome,
      ...(waitResult.error ? { error: waitResult.error } : { error: null }),
      ...(isPass ? { isPass: true } : { isPass: null }),
      ...((waitResult.runId ?? capturedRunId)
        ? { sourceRunId: waitResult.runId ?? capturedRunId }
        : {}),
    });

    if (waitResult.outcome === "done") {
      let seenCursorId: string | undefined;
      for (let index = recentTranscript.length - 1; index >= 0; index -= 1) {
        const candidate = recentTranscript[index];
        if (candidate && candidate.id !== placeholder.id) {
          seenCursorId = candidate.id;
          break;
        }
      }
      updateGroupRoomParticipant(roomId, participant.id, {
        lastSeenMessageId: seenCursorId ?? placeholder.id,
      });
    }

    clearInProgressMessage(entry, placeholder.id);
    const fatal =
      waitResult.outcome === "error" &&
      isFatalParticipantError(waitResult.error, waitResult.threadDeleted);
    return { message: updated, fatal };
  };

  const resolveSummaryHost = (
    room: GroupChatRoom,
    preferredParticipants: readonly GroupRoomParticipant[],
    hostParticipantId: string | undefined,
    fatallyFailedIds: ReadonlySet<string>,
  ): GroupRoomParticipant | null => {
    const isEligible = (member: GroupRoomParticipant | undefined): member is GroupRoomParticipant =>
      member !== undefined && !fatallyFailedIds.has(member.id);
    if (hostParticipantId) {
      const preferred = room.participants.find((member) => member.id === hostParticipantId);
      if (isEligible(preferred)) return preferred;
    }
    for (const candidate of preferredParticipants) {
      const live = room.participants.find((member) => member.id === candidate.id);
      if (isEligible(live)) return live;
    }
    return room.participants.find((member) => isEligible(member)) ?? null;
  };

  const finalizeSession = (
    roomId: string,
    session: ActiveRoomRunSession,
    completedRounds: number,
  ) => {
    const entry = entries.get(roomId);
    if (!entry || entry.session !== session) return;
    entry.session = null;
    entry.currentRound = completedRounds;
    entry.inProgressMessageIds = [];
    entry.liveReplyByMessageId = {};
    entry.pendingRequestsByMessageId = {};
    commitEntry(entry);
  };

  const createSessionForRoom = (
    roomId: string,
  ): {
    readonly entry: MutableRoomRunEntry;
    readonly session: ActiveRoomRunSession;
  } | null => {
    const entry = getOrCreateEntry(roomId);
    if (entry.session !== null || entry.stopping) {
      return null;
    }
    const session: ActiveRoomRunSession = {
      roomId,
      aborted: false,
      offlineNotified: false,
      abortController: new AbortController(),
      activeThreads: new Map(),
    };
    disposeRecoverySubscriptions(entry);
    entry.session = session;
    entry.stopping = false;
    entry.currentRound = 0;
    entry.inProgressMessageIds = [];
    entry.liveReplyByMessageId = {};
    entry.pendingRequestsByMessageId = {};
    commitEntry(entry);
    return { entry, session };
  };

  const sliceCurrentDiscussionMessages = (
    messages: readonly GroupRoomMessage[],
  ): { readonly topic: string; readonly messages: readonly GroupRoomMessage[] } => {
    let lastUserIndex = -1;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index]?.role === "user") {
        lastUserIndex = index;
        break;
      }
    }
    if (lastUserIndex < 0) {
      return { topic: "", messages };
    }
    return {
      topic: messages[lastUserIndex]!.text,
      messages: messages.slice(lastUserIndex),
    };
  };

  const runRoundsAndSummary = async (params: {
    readonly entry: MutableRoomRunEntry;
    readonly session: ActiveRoomRunSession;
    readonly roomId: string;
    readonly project: EnvironmentProject;
    readonly userMessage: string;
    readonly attachments?: readonly UploadChatImageAttachment[] | undefined;
    readonly targetParticipants: readonly GroupRoomParticipant[];
    readonly hostParticipantId?: string | undefined;
    readonly autoSummary?: boolean | undefined;
    readonly startRoundOffset: number;
    readonly roundsToRun: number;
    readonly effectiveMaxRounds: number;
    readonly isContinueRound: boolean;
    readonly initialTranscript: GroupRoomMessage[];
    readonly locale: UiLocale;
  }): Promise<number> => {
    const {
      entry,
      session,
      roomId,
      project,
      userMessage,
      attachments,
      targetParticipants,
      hostParticipantId,
      autoSummary,
      startRoundOffset,
      roundsToRun,
      effectiveMaxRounds,
      isContinueRound,
      initialTranscript,
      locale,
    } = params;

    const transcript = initialTranscript;
    const fatallyFailedParticipantIds = new Set<string>();
    let completedSteps = 0;
    let lastCompletedRound = startRoundOffset;
    let stoppedByConsensusPass = false;

    while (
      canAdvanceGroupRoomRound({
        currentRound: completedSteps,
        maxRounds: roundsToRun,
        aborted: session.aborted,
      })
    ) {
      const roundNumber = startRoundOffset + completedSteps + 1;
      if (entry.session === session) {
        entry.currentRound = roundNumber;
        commitEntry(entry);
      }

      // Refresh live room members without resurrecting removed participants or fatally failed members.
      const latestRoom = getGroupRoomsSnapshot().rooms.find((candidate) => candidate.id === roomId);
      if (!latestRoom) break;

      const activeParticipants = targetParticipants
        .map((target) => latestRoom.participants.find((member) => member.id === target.id))
        .filter(
          (member): member is GroupRoomParticipant =>
            member !== undefined && !fatallyFailedParticipantIds.has(member.id),
        );
      if (activeParticipants.length === 0) break;

      const roundRoomSnapshot =
        isContinueRound && roundNumber > latestRoom.maxRounds
          ? { ...latestRoom, maxRounds: roundNumber }
          : latestRoom;

      const roundReplies: GroupRoomMessage[] = [];
      if (latestRoom.mode === "parallel") {
        let parallelBatch = activeParticipants;
        if (
          roundNumber === 1 &&
          !isContinueRound &&
          latestRoom.scoutFirst === true &&
          activeParticipants.length >= 2
        ) {
          const scout =
            (hostParticipantId
              ? activeParticipants.find((member) => member.id === hostParticipantId)
              : undefined) ?? activeParticipants[0]!;
          const scoutOutcome = await runSingleParticipantTurn({
            entry,
            session,
            roomId: latestRoom.id,
            roomSnapshot: roundRoomSnapshot,
            project,
            participant: scout,
            userMessage,
            attachments,
            roundNumber,
            recentTranscript: [...transcript],
            isContinueRound,
            isScoutTurn: true,
            locale,
          });
          if (scoutOutcome.fatal) {
            fatallyFailedParticipantIds.add(scout.id);
          }
          if (scoutOutcome.message) {
            transcript.push(scoutOutcome.message);
            roundReplies.push(scoutOutcome.message);
          }
          parallelBatch = activeParticipants.filter((member) => member.id !== scout.id);
        }

        if (!session.aborted && parallelBatch.length > 0) {
          const roundBaselineTranscript = [...transcript];
          const roundSoftAbortController =
            parallelBatch.length >= 2 && parallelSoftTimeoutMs > 0 ? new AbortController() : null;
          let softGuardTimer: ReturnType<typeof setTimeout> | null = null;
          const armSoftGuardOnFirstPeerComplete = () => {
            if (
              roundSoftAbortController === null ||
              softGuardTimer !== null ||
              session.aborted ||
              roundSoftAbortController.signal.aborted
            ) {
              return;
            }
            softGuardTimer = setTimeout(() => {
              roundSoftAbortController.abort();
            }, parallelSoftTimeoutMs);
          };

          let results: SingleTurnExecutionResult[];
          try {
            results = await Promise.all(
              parallelBatch.map((participant) =>
                runSingleParticipantTurn({
                  entry,
                  session,
                  roomId: latestRoom.id,
                  roomSnapshot: roundRoomSnapshot,
                  project,
                  participant,
                  userMessage,
                  attachments,
                  roundNumber,
                  recentTranscript: roundBaselineTranscript,
                  isContinueRound,
                  locale,
                  softAbortSignal: roundSoftAbortController?.signal,
                }).then((outcome) => {
                  if (outcome.message?.status === "done") {
                    armSoftGuardOnFirstPeerComplete();
                  }
                  return outcome;
                }),
              ),
            );
          } finally {
            if (softGuardTimer !== null) {
              clearTimeout(softGuardTimer);
            }
          }

          for (let index = 0; index < results.length; index += 1) {
            const outcome = results[index];
            const participant = parallelBatch[index];
            if (!outcome) continue;
            if (outcome.fatal && participant) {
              fatallyFailedParticipantIds.add(participant.id);
            }
            if (outcome.message) {
              transcript.push(outcome.message);
              roundReplies.push(outcome.message);
            }
          }
        }
      } else {
        for (const participant of activeParticipants) {
          if (
            session.aborted ||
            !canAdvanceGroupRoomRound({
              currentRound: completedSteps,
              maxRounds: roundsToRun,
              aborted: session.aborted,
            })
          ) {
            break;
          }
          const outcome = await runSingleParticipantTurn({
            entry,
            session,
            roomId: latestRoom.id,
            roomSnapshot: roundRoomSnapshot,
            project,
            participant,
            userMessage,
            attachments,
            roundNumber,
            recentTranscript: [...transcript],
            isContinueRound,
            locale,
          });
          if (outcome.fatal) {
            fatallyFailedParticipantIds.add(participant.id);
          }
          if (outcome.message) {
            transcript.push(outcome.message);
            roundReplies.push(outcome.message);
          }
        }
      }

      completedSteps += 1;
      lastCompletedRound = roundNumber;
      if (session.aborted) break;

      if (
        roundReplies.length > 0 &&
        roundReplies.every((reply) => reply.status === "done" && reply.isPass === true)
      ) {
        stoppedByConsensusPass = true;
        break;
      }

      // Avoid a single targeted model talking to itself across extra rounds.
      if (activeParticipants.length < 2) break;
    }

    if (!session.aborted && completedSteps > 0) {
      const latestRoomAfterRounds = getGroupRoomsSnapshot().rooms.find(
        (candidate) => candidate.id === roomId,
      );
      if (latestRoomAfterRounds) {
        const discussion = sliceCurrentDiscussionMessages(latestRoomAfterRounds.messages);
        const substantiveReplies = discussion.messages.filter(
          (message) =>
            message.role === "assistant" &&
            message.kind !== "summary" &&
            message.status === "done" &&
            message.isPass !== true &&
            message.text.trim().length > 0 &&
            !isGroupRoomPassReply(message.text),
        );
        const distinctSpeakers = new Set(
          substantiveReplies.map((message) => message.participantId ?? message.authorName),
        ).size;
        const shouldSummarize = autoSummary ?? distinctSpeakers >= 2;
        if (shouldSummarize && substantiveReplies.length > 0) {
          const host = resolveSummaryHost(
            latestRoomAfterRounds,
            targetParticipants,
            hostParticipantId,
            fatallyFailedParticipantIds,
          );
          if (host) {
            await runSingleParticipantTurn({
              entry,
              session,
              roomId,
              roomSnapshot: latestRoomAfterRounds,
              project,
              participant: host,
              userMessage: discussion.topic || userMessage,
              roundNumber: lastCompletedRound,
              recentTranscript: discussion.messages,
              isSummaryTurn: true,
              summaryTotalRounds: lastCompletedRound,
              locale,
            });
          }
        }
      }

      if (!session.aborted) {
        const usedRoundBudget =
          !stoppedByConsensusPass &&
          !isContinueRound &&
          completedSteps >= effectiveMaxRounds &&
          targetParticipants.length >= 2;
        appendGroupRoomMessage(roomId, {
          role: "system",
          authorName: orchestratorRoomsText("System label", undefined, locale),
          text: stoppedByConsensusPass
            ? orchestratorRoomsText("System pass consensus notice", undefined, locale)
            : usedRoundBudget
              ? orchestratorRoomsText(
                  "System budget finished notice",
                  { max: effectiveMaxRounds },
                  locale,
                )
              : orchestratorRoomsText("System discussion finished notice", undefined, locale),
          round: lastCompletedRound,
          status: "done",
          discussionCompleted: true,
        });
      }
    }

    return lastCompletedRound;
  };

  const startRoomRun = (input: StartGroupRoomRunInput): Promise<void> => {
    const {
      room,
      project,
      userMessage,
      attachments,
      messageAttachments,
      targetParticipants,
      hostParticipantId,
      autoSummary,
      locale,
    } = input;
    const started = createSessionForRoom(room.id);
    if (!started) return Promise.resolve();
    const { entry, session } = started;

    const latestInitialRoom =
      getGroupRoomsSnapshot().rooms.find((candidate) => candidate.id === room.id) ?? room;
    const userMsg = appendGroupRoomMessage(room.id, {
      role: "user",
      authorName: orchestratorRoomsText("You label", undefined, locale),
      text: userMessage,
      round: 0,
      status: "done",
      ...(messageAttachments && messageAttachments.length > 0
        ? { attachments: messageAttachments }
        : {}),
    });

    const effectiveMaxRounds = clampGroupRoomMaxRounds(
      input.maxRounds ?? latestInitialRoom.maxRounds,
    );
    const initialTranscript: GroupRoomMessage[] = [
      ...latestInitialRoom.messages,
      ...(userMsg ? [userMsg] : []),
    ];

    let finalRound = 0;
    return runRoundsAndSummary({
      entry,
      session,
      roomId: room.id,
      project,
      userMessage,
      attachments,
      targetParticipants,
      hostParticipantId,
      autoSummary,
      startRoundOffset: 0,
      roundsToRun: effectiveMaxRounds,
      effectiveMaxRounds,
      isContinueRound: false,
      initialTranscript,
      locale,
    })
      .then((round) => {
        finalRound = round;
      })
      .catch(() => undefined)
      .then(() => {
        finalizeSession(room.id, session, finalRound);
      });
  };

  const continueRoomRun = (input: ContinueGroupRoomRunInput): Promise<void> => {
    const { room, project, targetParticipants, hostParticipantId, autoSummary, locale } = input;
    const latestInitialRoom =
      getGroupRoomsSnapshot().rooms.find((candidate) => candidate.id === room.id) ?? room;
    const discussion = sliceCurrentDiscussionMessages(latestInitialRoom.messages);
    if (discussion.topic.trim().length === 0) {
      return Promise.resolve();
    }

    const started = createSessionForRoom(room.id);
    if (!started) return Promise.resolve();
    const { entry, session } = started;

    const previousMaxRound = Math.max(0, ...discussion.messages.map((message) => message.round));
    const effectiveMaxRounds = Math.max(
      clampGroupRoomMaxRounds(latestInitialRoom.maxRounds),
      previousMaxRound + 1,
    );

    let finalRound = previousMaxRound;
    return runRoundsAndSummary({
      entry,
      session,
      roomId: room.id,
      project,
      userMessage: discussion.topic,
      targetParticipants,
      hostParticipantId,
      autoSummary,
      startRoundOffset: previousMaxRound,
      roundsToRun: 1,
      effectiveMaxRounds,
      isContinueRound: true,
      initialTranscript: [...latestInitialRoom.messages],
      locale,
    })
      .then((round) => {
        finalRound = round;
      })
      .catch(() => undefined)
      .then(() => {
        finalizeSession(room.id, session, finalRound);
      });
  };

  const retryParticipantMessage = (input: RetryGroupRoomMessageInput): Promise<void> => {
    const { room, project, messageId, locale } = input;
    const latestRoom =
      getGroupRoomsSnapshot().rooms.find((candidate) => candidate.id === room.id) ?? room;
    const targetIndex = latestRoom.messages.findIndex((message) => message.id === messageId);
    if (targetIndex < 0) return Promise.resolve();
    const targetMessage = latestRoom.messages[targetIndex]!;
    if (
      targetMessage.role !== "assistant" ||
      (targetMessage.status !== "error" && targetMessage.status !== "aborted")
    ) {
      return Promise.resolve();
    }
    const participant = targetMessage.participantId
      ? latestRoom.participants.find((member) => member.id === targetMessage.participantId)
      : undefined;
    if (!participant) return Promise.resolve();

    const started = createSessionForRoom(room.id);
    if (!started) return Promise.resolve();
    const { entry, session } = started;

    const priorMessages = latestRoom.messages.slice(0, targetIndex);
    const discussion = sliceCurrentDiscussionMessages(priorMessages);
    const retryRound = Math.max(1, targetMessage.round || 1);
    entry.currentRound = retryRound;
    commitEntry(entry);

    return runSingleParticipantTurn({
      entry,
      session,
      roomId: latestRoom.id,
      roomSnapshot: latestRoom,
      project,
      participant,
      userMessage: discussion.topic,
      roundNumber: retryRound,
      recentTranscript: targetMessage.kind === "summary" ? discussion.messages : priorMessages,
      existingMessageId: targetMessage.id,
      isSummaryTurn: targetMessage.kind === "summary",
      summaryTotalRounds: retryRound,
      locale,
    })
      .catch(() => undefined)
      .then(() => {
        finalizeSession(room.id, session, retryRound);
      });
  };

  const summarizeRoom = (input: SummarizeGroupRoomInput): Promise<void> => {
    const { room, project, hostParticipantId, retryMessageId, locale } = input;
    const latestRoom =
      getGroupRoomsSnapshot().rooms.find((candidate) => candidate.id === room.id) ?? room;
    const discussion = sliceCurrentDiscussionMessages(latestRoom.messages);
    const substantiveReplies = discussion.messages.filter(
      (message) =>
        message.role === "assistant" &&
        message.kind !== "summary" &&
        message.status === "done" &&
        message.isPass !== true &&
        message.text.trim().length > 0,
    );
    if (substantiveReplies.length === 0) return Promise.resolve();
    const host = resolveSummaryHost(
      latestRoom,
      latestRoom.participants,
      hostParticipantId,
      new Set(),
    );
    if (!host) return Promise.resolve();

    const started = createSessionForRoom(room.id);
    if (!started) return Promise.resolve();
    const { entry, session } = started;

    const totalRounds = Math.max(1, ...discussion.messages.map((message) => message.round));
    entry.currentRound = totalRounds;
    commitEntry(entry);

    return runSingleParticipantTurn({
      entry,
      session,
      roomId: latestRoom.id,
      roomSnapshot: latestRoom,
      project,
      participant: host,
      userMessage: discussion.topic,
      roundNumber: totalRounds,
      recentTranscript: discussion.messages,
      existingMessageId: retryMessageId,
      isSummaryTurn: true,
      summaryTotalRounds: totalRounds,
      locale,
    })
      .catch(() => undefined)
      .then(() => {
        finalizeSession(room.id, session, totalRounds);
      });
  };

  const stopRoom = async (
    roomId: string,
    options: StopGroupRoomRunOptions = {},
  ): Promise<boolean> => {
    const entry = getOrCreateEntry(roomId);
    if (entry.stopping) return false;

    const session = entry.session;
    const round = entry.currentRound;
    const capturedLiveReplies = { ...entry.liveReplyByMessageId };

    entry.stopping = true;
    commitEntry(entry);

    await stopGroupRoomRuns(
      roomId,
      session,
      (ref) => isGroupRoomThreadRunning(readShell(ref)),
      (ref) => interruptThread(ref).catch(() => undefined),
    );

    const latestRoom = getGroupRoomsSnapshot().rooms.find((room) => room.id === roomId);
    if (latestRoom) {
      for (const message of latestRoom.messages) {
        if (message.status === "pending" || message.status === "streaming") {
          updateGroupRoomMessage(roomId, message.id, {
            status: "aborted",
            text: capturedLiveReplies[message.id] ?? message.text,
          });
        }
      }
      if (options.appendAbortNotice !== false) {
        appendGroupRoomMessage(roomId, {
          role: "system",
          authorName: orchestratorRoomsText("System label", undefined, options.locale),
          text: orchestratorRoomsText("System aborted notice", undefined, options.locale),
          round,
          status: "aborted",
        });
      }
    }

    disposeRecoverySubscriptions(entry);
    if (options.resetAfterStop) {
      entries.delete(roomId);
      notifyRoom(roomId);
      return true;
    }

    entry.stopping = false;
    if (entry.session === session) {
      entry.session = null;
    }
    entry.inProgressMessageIds = [];
    entry.liveReplyByMessageId = {};
    entry.pendingRequestsByMessageId = {};
    commitEntry(entry);
    return true;
  };

  const resetIdleRoom = (roomId: string) => {
    const entry = entries.get(roomId);
    if (!entry || entry.session !== null || entry.stopping) return;
    disposeRecoverySubscriptions(entry);
    entries.delete(roomId);
    notifyRoom(roomId);
  };

  const reconcileRoomAfterReload = (roomId: string, locale: UiLocale) => {
    const entry = getOrCreateEntry(roomId);
    if (entry.session !== null || entry.stopping) return;
    const latestRoom = getGroupRoomsSnapshot().rooms.find((room) => room.id === roomId);
    if (!latestRoom) return;

    for (const message of latestRoom.messages) {
      if (message.status !== "streaming" && message.status !== "pending") continue;
      if (entry.recoverySubscriptions.has(message.id)) continue;

      if (!message.threadRef) {
        updateGroupRoomMessage(roomId, message.id, {
          status: "aborted",
          ...(message.text.trim().length === 0
            ? { error: orchestratorRoomsText("Interrupted by page reload", undefined, locale) }
            : {}),
        });
        continue;
      }

      const envId = message.threadRef.environmentId as EnvironmentId;
      const threadId = message.threadRef.threadId as ThreadId;
      const threadRef = scopeThreadRef(envId, threadId);

      const reconcileProjection = (
        asyncState: AsyncResult.AsyncResult<EnvironmentThreadState, unknown>,
      ): boolean => {
        if (!AsyncResult.isSuccess(asyncState)) {
          const shell = readShell(threadRef);
          if (shell && !isGroupRoomThreadRunning(shell)) {
            updateGroupRoomMessage(roomId, message.id, {
              status: "aborted",
              ...(message.text.trim().length === 0
                ? { error: orchestratorRoomsText("Interrupted by page reload", undefined, locale) }
                : {}),
            });
            return true;
          }
          return false;
        }
        const threadState = asyncState.value;
        if (threadState.status === "deleted") {
          updateGroupRoomMessage(roomId, message.id, {
            status: "error",
            error: orchestratorRoomsText("System member deleted error", undefined, locale),
          });
          clearInProgressMessage(entry, message.id);
          return true;
        }
        const projection = Option.getOrNull(threadState.data);
        if (!projection) {
          const shell = readShell(threadRef);
          if (!shell || !isGroupRoomThreadRunning(shell)) {
            updateGroupRoomMessage(roomId, message.id, {
              status: "aborted",
              ...(message.text.trim().length === 0
                ? { error: orchestratorRoomsText("Interrupted by page reload", undefined, locale) }
                : {}),
            });
            clearInProgressMessage(entry, message.id);
            return true;
          }
          return false;
        }
        const matchedRun = message.sourceRunId
          ? projection.runs.find((candidate) => candidate.id === message.sourceRunId)
          : projection.runs.at(-1);
        if (!matchedRun) {
          updateGroupRoomMessage(roomId, message.id, {
            status: "aborted",
            ...(message.text.trim().length === 0
              ? { error: orchestratorRoomsText("Interrupted by page reload", undefined, locale) }
              : {}),
          });
          clearInProgressMessage(entry, message.id);
          return true;
        }

        const replyText = extractRunAssistantReply(projection, matchedRun.id);
        if (replyText.length > 0) {
          setLiveReply(entry, message.id, replyText);
        }
        const pendingRequests = derivePendingThreadRequests(projection);
        setPendingRequests(entry, message.id, threadRef, pendingRequests);

        if (matchedRun.status === "completed") {
          const finalText =
            replyText.trim().length > 0
              ? replyText.trim()
              : message.text.trim().length > 0
                ? message.text.trim()
                : orchestratorRoomsText("Empty reply fallback", undefined, locale);
          updateGroupRoomMessage(roomId, message.id, {
            text: finalText,
            status: "done",
            sourceRunId: matchedRun.id,
          });
          clearInProgressMessage(entry, message.id);
          return true;
        }
        if (matchedRun.status === "failed") {
          const shell = readShell(threadRef);
          const sessionError =
            projection.providerSessions.findLast((session) => session.lastError !== null)
              ?.lastError ?? undefined;
          updateGroupRoomMessage(roomId, message.id, {
            text: replyText.trim() || message.text,
            status: "error",
            error:
              shell?.runtime?.lastError ??
              sessionError ??
              orchestratorRoomsText("System run failed fallback", undefined, locale),
            sourceRunId: matchedRun.id,
          });
          clearInProgressMessage(entry, message.id);
          return true;
        }
        if (
          matchedRun.status === "interrupted" ||
          matchedRun.status === "cancelled" ||
          matchedRun.status === "rolled_back"
        ) {
          updateGroupRoomMessage(roomId, message.id, {
            text: replyText.trim() || message.text,
            status: "aborted",
            sourceRunId: matchedRun.id,
          });
          clearInProgressMessage(entry, message.id);
          return true;
        }
        addInProgressMessage(entry, message.id);
        return false;
      };

      if (reconcileProjection(getThreadState(envId, threadId))) {
        continue;
      }

      let unsubscribeRef: (() => void) | null = null;
      let doneEarly = false;
      unsubscribeRef = subscribeThreadState(envId, threadId, (nextState) => {
        if (reconcileProjection(nextState)) {
          doneEarly = true;
          entry.recoverySubscriptions.delete(message.id);
          unsubscribeRef?.();
        }
      });
      if (doneEarly) {
        unsubscribeRef();
      } else {
        entry.recoverySubscriptions.set(message.id, unsubscribeRef);
      }
    }
  };

  const getRoomSnapshot = (roomId: string | null): GroupRoomRunSnapshot => {
    if (roomId === null) return IDLE_ROOM_RUN_SNAPSHOT;
    return entries.get(roomId)?.snapshot ?? IDLE_ROOM_RUN_SNAPSHOT;
  };

  const subscribe = (listener: () => void, roomId?: string | null): (() => void) => {
    if (roomId === null) {
      return () => {};
    }
    if (roomId === undefined) {
      globalListeners.add(listener);
      return () => {
        globalListeners.delete(listener);
      };
    }
    let listeners = roomListeners.get(roomId);
    if (!listeners) {
      listeners = new Set();
      roomListeners.set(roomId, listeners);
    }
    listeners.add(listener);
    return () => {
      const current = roomListeners.get(roomId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        roomListeners.delete(roomId);
      }
    };
  };

  return {
    getRoomSnapshot,
    subscribe,
    startRoomRun,
    continueRoomRun,
    retryParticipantMessage,
    summarizeRoom,
    stopRoom,
    resetIdleRoom,
    reconcileRoomAfterReload,
  };
}

const defaultGroupRoomRunManager = createGroupRoomRunManager();

export function useActiveGroupRoomCount(roomIds: readonly string[]): number {
  return useSyncExternalStore(
    (listener) => defaultGroupRoomRunManager.subscribe(listener),
    () => roomIds.filter((id) => defaultGroupRoomRunManager.getRoomSnapshot(id).isRunning).length,
    () => 0,
  );
}

export function useGroupRoomRunSnapshot(roomId: string | null): GroupRoomRunSnapshot {
  return useSyncExternalStore(
    (listener) => defaultGroupRoomRunManager.subscribe(listener, roomId),
    () => defaultGroupRoomRunManager.getRoomSnapshot(roomId),
    () => IDLE_ROOM_RUN_SNAPSHOT,
  );
}

export function startGroupRoomRun(input: StartGroupRoomRunInput): Promise<void> {
  return defaultGroupRoomRunManager.startRoomRun(input);
}

export function continueGroupRoomRun(input: ContinueGroupRoomRunInput): Promise<void> {
  return defaultGroupRoomRunManager.continueRoomRun(input);
}

export function retryGroupRoomMessage(input: RetryGroupRoomMessageInput): Promise<void> {
  return defaultGroupRoomRunManager.retryParticipantMessage(input);
}

export function summarizeGroupRoom(input: SummarizeGroupRoomInput): Promise<void> {
  return defaultGroupRoomRunManager.summarizeRoom(input);
}

export function stopGroupRoomRun(
  roomId: string,
  options?: StopGroupRoomRunOptions,
): Promise<boolean> {
  return defaultGroupRoomRunManager.stopRoom(roomId, options);
}

export function resetIdleGroupRoomRun(roomId: string): void {
  defaultGroupRoomRunManager.resetIdleRoom(roomId);
}

export function reconcileGroupRoomAfterReload(roomId: string, locale: UiLocale): void {
  defaultGroupRoomRunManager.reconcileRoomAfterReload(roomId, locale);
}
