import {
  TurnItemId,
  type ChatAttachment,
  type MessageId,
  type ModelSelection,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import {
  saveLocalMessage,
  type LocalAssistantRoundSegment,
  type LocalMessageRecord,
  type LocalToolCallRecord,
} from "./phoneLocalDb";
import { utcToIso } from "./phoneLocalProjection";
import { nextId } from "./phoneLocalState";

export type LocalRunTerminalStatus = "completed" | "failed" | "interrupted";
export type LocalAssistantPhase = "commentary" | "partial_answer" | "final_answer";

export interface MutableRoundState {
  readonly messageId: MessageId;
  readonly assistantItemId: TurnItemId;
  readonly reasoningItemId: TurnItemId;
  readonly startedAt: DateTime.Utc;
  reasoningText: string;
  assistantText: string;
  emittedReasoningTextLength: number;
  emittedAssistantTextLength: number;
  reasoningOrdinal: number | null;
  assistantOrdinal: number | null;
  reasoningStreaming: boolean;
  assistantStreaming: boolean;
  assistantPhase: LocalAssistantPhase;
  toolCalls: LocalToolCallRecord[];
  status: LocalRunTerminalStatus;
}

export interface ActiveToolCallMeta {
  readonly id: TurnItemId;
  readonly ordinal: number;
  readonly startedAt: DateTime.Utc;
  readonly name: string;
  readonly input: Record<string, unknown>;
  readonly round: MutableRoundState;
}

export function createRoundState(messageId: MessageId): MutableRoundState {
  return {
    messageId,
    assistantItemId: TurnItemId.make(nextId("item_a")),
    reasoningItemId: TurnItemId.make(nextId("item_r")),
    startedAt: DateTime.nowUnsafe(),
    reasoningText: "",
    assistantText: "",
    emittedReasoningTextLength: 0,
    emittedAssistantTextLength: 0,
    reasoningOrdinal: null,
    assistantOrdinal: null,
    reasoningStreaming: false,
    assistantStreaming: false,
    assistantPhase: "partial_answer",
    toolCalls: [],
    status: "completed",
  };
}

export function isRoundEmpty(round: MutableRoundState): boolean {
  return (
    round.toolCalls.length === 0 &&
    round.reasoningOrdinal === null &&
    round.assistantOrdinal === null &&
    round.reasoningText.length === 0 &&
    round.assistantText.length === 0
  );
}

export function hasRoundsOutput(
  completedRounds: ReadonlyArray<MutableRoundState>,
  currentRound: MutableRoundState,
): boolean {
  const hasAnyAssistantText =
    completedRounds.some((round) => round.assistantText.trim().length > 0) ||
    currentRound.assistantText.trim().length > 0;
  const hasAnyToolCalls =
    completedRounds.some((round) => round.toolCalls.length > 0) ||
    currentRound.toolCalls.length > 0;
  return hasAnyAssistantText || hasAnyToolCalls;
}

export function buildAssistantRoundSegments(
  allRounds: ReadonlyArray<MutableRoundState>,
  terminalStatus: LocalRunTerminalStatus,
  at: DateTime.Utc,
): LocalAssistantRoundSegment[] {
  const segments: LocalAssistantRoundSegment[] = [];
  for (let index = 0; index < allRounds.length; index += 1) {
    const round = allRounds[index]!;
    if (
      round.reasoningText.length === 0 &&
      round.assistantText.length === 0 &&
      round.toolCalls.length === 0
    ) {
      continue;
    }
    const isLast = index === allRounds.length - 1;
    const segStatus = isLast ? terminalStatus : round.status;
    const segPhase: LocalAssistantPhase =
      round.toolCalls.length > 0
        ? "commentary"
        : round.assistantPhase === "commentary"
          ? "commentary"
          : "final_answer";
    segments.push({
      messageId: round.messageId,
      reasoning: round.reasoningText,
      text: round.assistantText,
      toolCalls: [...round.toolCalls],
      phase: segPhase,
      status: segStatus,
      createdAt: utcToIso(isLast ? at : round.startedAt),
    });
  }
  return segments;
}

export function buildPersistedAssistantMessage(input: {
  readonly id: MessageId;
  readonly threadId: ThreadId;
  readonly segments: ReadonlyArray<LocalAssistantRoundSegment>;
  readonly at: DateTime.Utc;
  readonly sequence: number;
}): LocalMessageRecord {
  const combinedText = input.segments
    .map((seg) => seg.text)
    .filter((text) => text.length > 0)
    .join("\n\n");
  const combinedReasoning = input.segments
    .map((seg) => seg.reasoning)
    .filter((reasoning) => reasoning.length > 0)
    .join("\n\n");
  const allToolCalls = input.segments.flatMap((seg) => seg.toolCalls);

  return {
    id: input.id,
    threadId: input.threadId,
    role: "assistant",
    text: combinedText,
    reasoning: combinedReasoning,
    toolCalls: allToolCalls,
    attachments: [],
    segments: input.segments,
    createdAt: utcToIso(input.at),
    sequence: input.sequence,
  };
}

export function createAssistantOutputPersister(input: {
  readonly runMessageId: MessageId;
  readonly threadId: ThreadId;
  readonly isLive: () => boolean;
  readonly allocateSequence: () => number;
  readonly getRounds: () => ReadonlyArray<MutableRoundState>;
}): (terminalStatus: LocalRunTerminalStatus, at: DateTime.Utc) => void {
  let allocatedMessageSequence: number | null = null;
  let lastPersistedFingerprint: string | null = null;

  return (terminalStatus, at) => {
    if (!input.isLive()) return;
    const segments = buildAssistantRoundSegments(input.getRounds(), terminalStatus, at);
    if (segments.length === 0) return;

    const fingerprint = JSON.stringify(segments);
    if (fingerprint === lastPersistedFingerprint) return;
    lastPersistedFingerprint = fingerprint;

    if (allocatedMessageSequence === null) {
      allocatedMessageSequence = input.allocateSequence();
    }

    void saveLocalMessage(
      buildPersistedAssistantMessage({
        id: input.runMessageId,
        threadId: input.threadId,
        segments,
        at,
        sequence: allocatedMessageSequence,
      }),
    );
  };
}

export function persistUserLocalMessage(input: {
  readonly message: OrchestrationV2ConversationMessage;
  readonly threadId: ThreadId;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly createdAt: DateTime.Utc;
  readonly sequence: number;
}): void {
  void saveLocalMessage({
    id: input.message.id,
    threadId: input.threadId,
    role: "user",
    text: input.message.text,
    reasoning: "",
    toolCalls: [],
    attachments: [...input.attachments],
    createdAt: utcToIso(input.createdAt),
    sequence: input.sequence,
  });
}

export function finalizeInterruptedTurnItem(
  candidate: OrchestrationV2TurnItem,
  stoppedAt: DateTime.Utc,
): OrchestrationV2TurnItem | null {
  const isStreamingItem =
    (candidate.type === "assistant_message" || candidate.type === "reasoning") &&
    candidate.streaming;
  if (
    candidate.status !== "running" &&
    candidate.status !== "pending" &&
    candidate.status !== "waiting" &&
    !isStreamingItem
  ) {
    return null;
  }
  return candidate.type === "assistant_message"
    ? {
        ...candidate,
        status: "interrupted",
        phase: "final_answer",
        streaming: false,
        completedAt: stoppedAt,
        updatedAt: stoppedAt,
      }
    : candidate.type === "reasoning"
      ? {
          ...candidate,
          status: "interrupted",
          streaming: false,
          completedAt: stoppedAt,
          updatedAt: stoppedAt,
        }
      : {
          ...candidate,
          status: "interrupted",
          completedAt: stoppedAt,
          updatedAt: stoppedAt,
        };
}

export function buildUserConversationMessage(input: {
  readonly messageId: MessageId;
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly now: DateTime.Utc;
}): OrchestrationV2ConversationMessage {
  return {
    createdBy: "user",
    creationSource: "mobile",
    id: input.messageId,
    threadId: input.threadId,
    runId: input.runId,
    nodeId: null,
    role: "user",
    text: input.text,
    attachments: [...input.attachments],
    streaming: false,
    createdAt: input.now,
    updatedAt: input.now,
  };
}

export function buildUserTurnItem(input: {
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly messageId: MessageId;
  readonly ordinal: number;
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly now: DateTime.Utc;
}): OrchestrationV2TurnItem {
  return {
    id: TurnItemId.make(nextId("item_u")),
    threadId: input.threadId,
    runId: input.runId,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: input.ordinal,
    status: "completed",
    title: null,
    startedAt: input.now,
    completedAt: input.now,
    updatedAt: input.now,
    createdBy: "user",
    creationSource: "mobile",
    type: "user_message",
    messageId: input.messageId,
    inputIntent: "turn_start",
    text: input.text,
    attachments: [...input.attachments],
  };
}

export function buildInitialLocalRun(input: {
  readonly runId: RunId;
  readonly threadId: ThreadId;
  readonly ordinal: number;
  readonly modelSelection: ModelSelection;
  readonly userMessageId: MessageId;
  readonly now: DateTime.Utc;
}): OrchestrationV2Run {
  return {
    id: input.runId,
    threadId: input.threadId,
    ordinal: input.ordinal,
    providerInstanceId: input.modelSelection.instanceId,
    modelSelection: input.modelSelection,
    providerThreadId: null,
    userMessageId: input.userMessageId,
    rootNodeId: null,
    activeAttemptId: null,
    status: "running",
    requestedAt: input.now,
    startedAt: input.now,
    completedAt: null,
    checkpointId: null,
    contextHandoffId: null,
  };
}

export function buildReasoningTurnItem(input: {
  readonly id: TurnItemId;
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly ordinal: number;
  readonly startedAt: DateTime.Utc;
  readonly at: DateTime.Utc;
  readonly text: string;
  readonly streaming: boolean;
  readonly terminalStatus: LocalRunTerminalStatus;
}): OrchestrationV2TurnItem {
  return {
    id: input.id,
    threadId: input.threadId,
    runId: input.runId,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: input.ordinal,
    status: input.streaming ? "running" : input.terminalStatus,
    title: null,
    startedAt: input.startedAt,
    completedAt: input.streaming ? null : input.at,
    updatedAt: input.at,
    type: "reasoning",
    text: input.text,
    streaming: input.streaming,
  };
}

export function buildAssistantConversationMessage(input: {
  readonly id: MessageId;
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly text: string;
  readonly streaming: boolean;
  readonly startedAt: DateTime.Utc;
  readonly at: DateTime.Utc;
}): OrchestrationV2ConversationMessage {
  return {
    createdBy: "agent",
    creationSource: "mobile",
    id: input.id,
    threadId: input.threadId,
    runId: input.runId,
    nodeId: null,
    role: "assistant",
    text: input.text,
    attachments: [],
    streaming: input.streaming,
    createdAt: input.startedAt,
    updatedAt: input.at,
  };
}

export function buildAssistantTurnItem(input: {
  readonly id: TurnItemId;
  readonly messageId: MessageId;
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly ordinal: number;
  readonly startedAt: DateTime.Utc;
  readonly at: DateTime.Utc;
  readonly text: string;
  readonly phase: LocalAssistantPhase;
  readonly streaming: boolean;
  readonly terminalStatus: LocalRunTerminalStatus;
}): OrchestrationV2TurnItem {
  return {
    id: input.id,
    threadId: input.threadId,
    runId: input.runId,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: input.ordinal,
    status: input.streaming ? "running" : input.terminalStatus,
    title: null,
    startedAt: input.startedAt,
    completedAt: input.streaming ? null : input.at,
    updatedAt: input.at,
    type: "assistant_message",
    phase: input.phase,
    messageId: input.messageId,
    text: input.text,
    streaming: input.streaming,
  };
}

export function buildDynamicToolTurnItem(input: {
  readonly id: TurnItemId;
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly ordinal: number;
  readonly status: "running" | LocalRunTerminalStatus;
  readonly toolName: string;
  readonly input: Record<string, unknown>;
  readonly startedAt: DateTime.Utc;
  readonly completedAt: DateTime.Utc | null;
  readonly updatedAt: DateTime.Utc;
  readonly output?: unknown;
}): OrchestrationV2TurnItem {
  return {
    id: input.id,
    threadId: input.threadId,
    runId: input.runId,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: input.ordinal,
    status: input.status,
    title: input.toolName,
    startedAt: input.startedAt,
    completedAt: input.completedAt,
    updatedAt: input.updatedAt,
    type: "dynamic_tool",
    toolName: input.toolName,
    input: input.input,
    ...("output" in input ? { output: input.output } : {}),
  };
}

export function buildErrorTurnItem(input: {
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly ordinal: number;
  readonly title: string;
  readonly message: string;
  readonly at: DateTime.Utc;
}): OrchestrationV2TurnItem {
  return {
    id: TurnItemId.make(nextId("item_err")),
    threadId: input.threadId,
    runId: input.runId,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: input.ordinal,
    status: "failed",
    title: input.title,
    startedAt: input.at,
    completedAt: input.at,
    updatedAt: input.at,
    type: "error",
    failure: {
      class: "provider_error",
      message: input.message,
      code: null,
      retryable: true,
    },
  };
}
