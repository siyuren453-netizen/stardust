import {
  EventId,
  MessageId,
  RunId,
  TurnItemId,
  type ChatAttachment,
  type ModelSelection,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { getModelSelectionStringOptionValue } from "@t3tools/shared/model";
import * as DateTime from "effect/DateTime";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { hydratePersistedLocalAttachments } from "./phoneLocalAttachments";
import {
  readLocalProviderApiKeyStrict,
  saveLocalMessage,
  type LocalAssistantRoundSegment,
  type LocalToolCallRecord,
} from "./phoneLocalDb";
import { deriveTitleFromPrompt, utcToIso, type ThreadRuntimeState } from "./phoneLocalProjection";
import { MAX_AGENT_TOOL_ROUNDS, runPhoneLocalAgentTurn } from "./phoneLocalProviderClient";
import {
  emitThreadEvent,
  emitThreadShellUpdated,
  isLiveThreadState,
  nextId,
  persistThreadMetadata,
  upsertMessage,
  upsertRun,
  upsertTurnItem,
} from "./phoneLocalState";
import { PHONE_LOCAL_TOOL_DEFINITIONS, executePhoneLocalTool } from "./phoneLocalTools";
import {
  buildConversationHistory,
  resolveProviderForSelection,
  type ProviderResolution,
} from "./phoneLocalTurnContext";

export { resolveProviderForSelection, type ProviderResolution };

let fetchOverrideForTests: typeof globalThis.fetch | undefined;

export function __setPhoneLocalFetchOverrideForTests(
  override: typeof globalThis.fetch | undefined,
): void {
  fetchOverrideForTests = override;
}

export function interruptActiveLocalRun(
  state: ThreadRuntimeState,
  options: {
    readonly userRequested: boolean;
    readonly at?: DateTime.Utc | undefined;
  },
): boolean {
  const activeRunId = state.activeRunId;
  const controller = state.abortController;
  if (options.userRequested) {
    state.userStopped = true;
    state.queuedDispatches.length = 0;
  }
  if (activeRunId === null && controller === null) {
    return false;
  }

  const stoppedAt = options.at ?? DateTime.nowUnsafe();

  // Clear activeRunId before aborting so late async callbacks immediately see they are stale.
  state.activeRunId = null;
  state.abortController = null;
  controller?.abort();

  if (activeRunId !== null && isLiveThreadState(state.thread.id, state)) {
    for (let index = 0; index < state.messages.length; index += 1) {
      const candidate = state.messages[index]!;
      if (candidate.runId === activeRunId && candidate.streaming) {
        const finalizedMessage: OrchestrationV2ConversationMessage = {
          ...candidate,
          streaming: false,
          updatedAt: stoppedAt,
        };
        state.messages[index] = finalizedMessage;
        emitThreadEvent(state, {
          id: EventId.make(nextId("evt")),
          threadId: state.thread.id,
          runId: activeRunId,
          occurredAt: stoppedAt,
          type: "message.updated",
          payload: finalizedMessage,
        });
      }
    }

    for (let index = 0; index < state.turnItems.length; index += 1) {
      const candidate = state.turnItems[index]!;
      if (candidate.runId !== activeRunId) continue;
      const isStreamingItem =
        (candidate.type === "assistant_message" || candidate.type === "reasoning") &&
        candidate.streaming;
      if (
        candidate.status === "running" ||
        candidate.status === "pending" ||
        candidate.status === "waiting" ||
        isStreamingItem
      ) {
        const finalizedItem: OrchestrationV2TurnItem =
          candidate.type === "assistant_message"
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
        state.turnItems[index] = finalizedItem;
        emitThreadEvent(state, {
          id: EventId.make(nextId("evt")),
          threadId: state.thread.id,
          runId: activeRunId,
          occurredAt: stoppedAt,
          type: "turn-item.updated",
          payload: finalizedItem,
        });
      }
    }

    const existingRun = state.runs.find((candidate) => candidate.id === activeRunId);
    if (existingRun && existingRun.status === "running") {
      const interruptedRun: OrchestrationV2Run = {
        ...existingRun,
        status: "interrupted",
        completedAt: stoppedAt,
      };
      upsertRun(state, interruptedRun);
      emitThreadEvent(state, {
        id: EventId.make(nextId("evt")),
        threadId: state.thread.id,
        runId: activeRunId,
        occurredAt: stoppedAt,
        type: "run.updated",
        payload: interruptedRun,
      });
    }

    state.thread = { ...state.thread, updatedAt: stoppedAt };
    emitThreadShellUpdated(state);
    persistThreadMetadata(state);
  }

  return true;
}

function drainNextQueuedDispatch(state: ThreadRuntimeState): void {
  if (!isLiveThreadState(state.thread.id, state)) return;
  if (state.thread.archivedAt !== null) return;
  if (state.userStopped) return;
  if (state.activeRunId !== null) return;
  const next = state.queuedDispatches.shift();
  if (!next) return;
  startLocalAgentRun(state, next);
}

export function startLocalAgentRun(
  state: ThreadRuntimeState,
  input: {
    readonly messageId: MessageId;
    readonly text: string;
    readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
    readonly modelSelection?: ModelSelection | undefined;
  },
): number {
  if (!isLiveThreadState(state.thread.id, state)) {
    return state.sequence;
  }

  const now = DateTime.nowUnsafe();
  // Cleanly interrupt any previous active run on this thread before switching activeRunId.
  if (state.activeRunId !== null || state.abortController !== null) {
    interruptActiveLocalRun(state, { userRequested: false, at: now });
  }
  state.userStopped = false;

  const attachments = input.attachments ?? [];
  const effectiveSelection = input.modelSelection ?? state.thread.modelSelection;
  if (effectiveSelection !== state.thread.modelSelection) {
    state.thread = {
      ...state.thread,
      providerInstanceId: effectiveSelection.instanceId,
      modelSelection: effectiveSelection,
      updatedAt: now,
    };
  }
  if (
    state.messages.length === 0 &&
    (state.thread.title === "New thread" ||
      state.thread.title === "手机本机对话" ||
      state.thread.title === m(msg("Phone Local Chat")) ||
      state.thread.title.trim().length === 0)
  ) {
    state.thread = {
      ...state.thread,
      title: deriveTitleFromPrompt(input.text, state.thread.title),
      updatedAt: now,
    };
  }

  const runId = RunId.make(nextId("run"));
  const runOrdinal = state.nextRunOrdinal++;
  const userMessage: OrchestrationV2ConversationMessage = {
    createdBy: "user",
    creationSource: "mobile",
    id: input.messageId,
    threadId: state.thread.id,
    runId,
    nodeId: null,
    role: "user",
    text: input.text,
    attachments: [...attachments],
    streaming: false,
    createdAt: now,
    updatedAt: now,
  };
  upsertMessage(state, userMessage);

  const userItem: OrchestrationV2TurnItem = {
    id: TurnItemId.make(nextId("item_u")),
    threadId: state.thread.id,
    runId,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: state.nextItemOrdinal++,
    status: "completed",
    title: null,
    startedAt: now,
    completedAt: now,
    updatedAt: now,
    createdBy: "user",
    creationSource: "mobile",
    type: "user_message",
    messageId: input.messageId,
    inputIntent: "turn_start",
    text: input.text,
    attachments: [...attachments],
  };
  upsertTurnItem(state, userItem);

  const run: OrchestrationV2Run = {
    id: runId,
    threadId: state.thread.id,
    ordinal: runOrdinal,
    providerInstanceId: effectiveSelection.instanceId,
    modelSelection: effectiveSelection,
    providerThreadId: null,
    userMessageId: input.messageId,
    rootNodeId: null,
    activeAttemptId: null,
    status: "running",
    requestedAt: now,
    startedAt: now,
    completedAt: null,
    checkpointId: null,
    contextHandoffId: null,
  };
  upsertRun(state, run);
  state.activeRunId = runId;
  state.latestRunId = runId;
  state.lastError = null;
  state.thread = { ...state.thread, updatedAt: now };

  emitThreadEvent(state, {
    id: EventId.make(nextId("evt")),
    threadId: state.thread.id,
    runId,
    occurredAt: now,
    type: "run.created",
    payload: run,
  });
  emitThreadEvent(state, {
    id: EventId.make(nextId("evt")),
    threadId: state.thread.id,
    runId,
    occurredAt: now,
    type: "message.updated",
    payload: userMessage,
  });
  emitThreadEvent(state, {
    id: EventId.make(nextId("evt")),
    threadId: state.thread.id,
    runId,
    occurredAt: now,
    type: "turn-item.updated",
    payload: userItem,
  });
  const seq = emitThreadShellUpdated(state);
  persistThreadMetadata(state);
  const userMessageSequence = state.nextMessageSequence++;
  void saveLocalMessage({
    id: userMessage.id,
    threadId: state.thread.id,
    role: "user",
    text: userMessage.text,
    reasoning: "",
    toolCalls: [],
    attachments: [...attachments],
    createdAt: utcToIso(now),
    sequence: userMessageSequence,
  });

  const controller = new AbortController();
  state.abortController = controller;

  void executeLocalAgentLoop(state, run, effectiveSelection, input.messageId, controller);

  return seq;
}

interface MutableRoundState {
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
  assistantPhase: "commentary" | "partial_answer" | "final_answer";
  toolCalls: LocalToolCallRecord[];
  status: "completed" | "failed" | "interrupted";
}

function createRoundState(messageId: MessageId): MutableRoundState {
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

async function executeLocalAgentLoop(
  state: ThreadRuntimeState,
  initialRun: OrchestrationV2Run,
  selection: ModelSelection,
  latestMessageId: MessageId,
  controller: AbortController,
): Promise<void> {
  const runId = initialRun.id;
  const threadId = state.thread.id;
  const isCurrentRun = () => isLiveThreadState(threadId, state) && state.activeRunId === runId;

  const runMessageId = MessageId.make(nextId("msg_a"));
  let allocatedMessageSequence: number | null = null;
  let lastPersistedFingerprint: string | null = null;

  const completedRounds: MutableRoundState[] = [];
  let currentRound = createRoundState(runMessageId);
  const activeToolCalls = new Map<
    string,
    {
      readonly id: TurnItemId;
      readonly ordinal: number;
      readonly startedAt: DateTime.Utc;
      readonly name: string;
      readonly input: Record<string, unknown>;
      readonly round: MutableRoundState;
    }
  >();

  let lastStreamEmitAt = 0;

  const advanceToNextRoundIfNeeded = () => {
    if (
      currentRound.toolCalls.length === 0 &&
      currentRound.reasoningOrdinal === null &&
      currentRound.assistantOrdinal === null &&
      currentRound.reasoningText.length === 0 &&
      currentRound.assistantText.length === 0
    ) {
      return;
    }
    currentRound.status = "completed";
    completedRounds.push(currentRound);
    currentRound = createRoundState(MessageId.make(nextId("msg_a")));
  };

  const emitReasoningStream = (
    streaming: boolean,
    terminalStatus: "completed" | "failed" | "interrupted" = "completed",
    at: DateTime.Utc = DateTime.nowUnsafe(),
    allowWhenInactive = false,
  ) => {
    if (!(allowWhenInactive ? isLiveThreadState(threadId, state) : isCurrentRun())) return;
    if (!currentRound.reasoningText && currentRound.reasoningOrdinal === null) return;
    if (currentRound.reasoningOrdinal === null) {
      currentRound.reasoningOrdinal = state.nextItemOrdinal++;
    }
    currentRound.reasoningStreaming = streaming;
    currentRound.emittedReasoningTextLength = currentRound.reasoningText.length;
    const reasoningItem: OrchestrationV2TurnItem = {
      id: currentRound.reasoningItemId,
      threadId,
      runId,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: currentRound.reasoningOrdinal,
      status: streaming ? "running" : terminalStatus,
      title: null,
      startedAt: currentRound.startedAt,
      completedAt: streaming ? null : at,
      updatedAt: at,
      type: "reasoning",
      text: currentRound.reasoningText,
      streaming,
    };
    upsertTurnItem(state, reasoningItem);
    emitThreadEvent(state, {
      id: EventId.make(nextId("evt")),
      threadId,
      runId,
      occurredAt: at,
      type: "turn-item.updated",
      payload: reasoningItem,
    });
  };

  const emitAssistantStream = (
    streaming: boolean,
    terminalStatus: "completed" | "failed" | "interrupted" = "completed",
    at: DateTime.Utc = DateTime.nowUnsafe(),
    phaseOverride?: "commentary" | "partial_answer" | "final_answer",
    allowWhenInactive = false,
  ) => {
    if (!(allowWhenInactive ? isLiveThreadState(threadId, state) : isCurrentRun())) return;
    // Preserve reasoning -> assistant_message ordering when reasoning was still buffered in the throttle window.
    if (
      currentRound.reasoningText.length > 0 &&
      (currentRound.reasoningOrdinal === null || currentRound.reasoningStreaming)
    ) {
      emitReasoningStream(false, terminalStatus, at, allowWhenInactive);
    }
    if (currentRound.assistantOrdinal === null) {
      currentRound.assistantOrdinal = state.nextItemOrdinal++;
    }
    const phase =
      phaseOverride ??
      (streaming
        ? "partial_answer"
        : currentRound.toolCalls.length > 0
          ? "commentary"
          : "final_answer");
    currentRound.assistantStreaming = streaming;
    currentRound.assistantPhase = phase;
    currentRound.emittedAssistantTextLength = currentRound.assistantText.length;
    const assistantMessage: OrchestrationV2ConversationMessage = {
      createdBy: "agent",
      creationSource: "mobile",
      id: currentRound.messageId,
      threadId,
      runId,
      nodeId: null,
      role: "assistant",
      text: currentRound.assistantText,
      attachments: [],
      streaming,
      createdAt: currentRound.startedAt,
      updatedAt: at,
    };
    upsertMessage(state, assistantMessage);

    const assistantItem: OrchestrationV2TurnItem = {
      id: currentRound.assistantItemId,
      threadId,
      runId,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: currentRound.assistantOrdinal,
      status: streaming ? "running" : terminalStatus,
      title: null,
      startedAt: currentRound.startedAt,
      completedAt: streaming ? null : at,
      updatedAt: at,
      type: "assistant_message",
      phase,
      messageId: currentRound.messageId,
      text: currentRound.assistantText,
      streaming,
    };
    upsertTurnItem(state, assistantItem);
    emitThreadEvent(state, {
      id: EventId.make(nextId("evt")),
      threadId,
      runId,
      occurredAt: at,
      type: "message.updated",
      payload: assistantMessage,
    });
    emitThreadEvent(state, {
      id: EventId.make(nextId("evt")),
      threadId,
      runId,
      occurredAt: at,
      type: "turn-item.updated",
      payload: assistantItem,
    });
  };

  const finalizeInFlightItems = (
    terminalStatus: "completed" | "failed" | "interrupted",
    at: DateTime.Utc,
    allowWhenInactive = false,
  ) => {
    if (!(allowWhenInactive ? isLiveThreadState(threadId, state) : isCurrentRun())) return;
    if (
      currentRound.reasoningStreaming ||
      (currentRound.reasoningText.length > 0 &&
        currentRound.reasoningText.length !== currentRound.emittedReasoningTextLength)
    ) {
      emitReasoningStream(false, terminalStatus, at, allowWhenInactive);
    }
    if (
      currentRound.assistantStreaming ||
      (currentRound.assistantText.length > 0 &&
        currentRound.assistantText.length !== currentRound.emittedAssistantTextLength)
    ) {
      emitAssistantStream(false, terminalStatus, at, undefined, allowWhenInactive);
    }
    for (const [callId, meta] of activeToolCalls.entries()) {
      const finalizedToolItem: OrchestrationV2TurnItem = {
        id: meta.id,
        threadId,
        runId,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: meta.ordinal,
        status: terminalStatus,
        title: meta.name,
        startedAt: meta.startedAt,
        completedAt: at,
        updatedAt: at,
        type: "dynamic_tool",
        toolName: meta.name,
        input: meta.input,
      };
      upsertTurnItem(state, finalizedToolItem);
      if (!meta.round.toolCalls.some((entry) => entry.id === callId)) {
        meta.round.toolCalls.push({
          id: callId,
          name: meta.name,
          input: meta.input,
          status: terminalStatus,
          startedAt: utcToIso(meta.startedAt),
          completedAt: utcToIso(at),
        });
      }
      emitThreadEvent(state, {
        id: EventId.make(nextId("evt")),
        threadId,
        runId,
        occurredAt: at,
        type: "turn-item.updated",
        payload: finalizedToolItem,
      });
      activeToolCalls.delete(callId);
    }
  };

  const persistGeneratedOutput = (
    terminalStatus: "completed" | "failed" | "interrupted",
    at: DateTime.Utc,
  ) => {
    if (!isLiveThreadState(threadId, state)) return;
    const allRounds = [...completedRounds, currentRound];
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
      const segPhase: "commentary" | "partial_answer" | "final_answer" =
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
    if (segments.length === 0) return;

    const fingerprint = JSON.stringify(segments);
    if (fingerprint === lastPersistedFingerprint) return;
    lastPersistedFingerprint = fingerprint;

    if (allocatedMessageSequence === null) {
      allocatedMessageSequence = state.nextMessageSequence++;
    }

    const combinedText = segments
      .map((seg) => seg.text)
      .filter((text) => text.length > 0)
      .join("\n\n");
    const combinedReasoning = segments
      .map((seg) => seg.reasoning)
      .filter((reasoning) => reasoning.length > 0)
      .join("\n\n");
    const allToolCalls = segments.flatMap((seg) => seg.toolCalls);

    void saveLocalMessage({
      id: runMessageId,
      threadId,
      role: "assistant",
      text: combinedText,
      reasoning: combinedReasoning,
      toolCalls: allToolCalls,
      attachments: [],
      segments,
      createdAt: utcToIso(at),
      sequence: allocatedMessageSequence,
    });
  };

  // Flush and persist synchronously on abort so user stops (which clear activeRunId before aborting)
  // never lose streamed output or get ordered after a superseding user message.
  const handleAbort = () => {
    if (!isLiveThreadState(threadId, state)) return;
    const stoppedAt = DateTime.nowUnsafe();
    finalizeInFlightItems("interrupted", stoppedAt, true);
    persistGeneratedOutput("interrupted", stoppedAt);
  };
  controller.signal.addEventListener("abort", handleAbort, { once: true });

  const finishWithError = (errorMessage: string) => {
    if (!isCurrentRun()) return;
    const failedAt = DateTime.nowUnsafe();
    finalizeInFlightItems("failed", failedAt);
    persistGeneratedOutput("failed", failedAt);
    state.lastError = errorMessage;
    const errorItem: OrchestrationV2TurnItem = {
      id: TurnItemId.make(nextId("item_err")),
      threadId,
      runId,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: state.nextItemOrdinal++,
      status: "failed",
      title: m(msg("Execution failed")),
      startedAt: failedAt,
      completedAt: failedAt,
      updatedAt: failedAt,
      type: "error",
      failure: {
        class: "provider_error",
        message: errorMessage.slice(0, 4000) || m(msg("On-device model call failed")),
        code: null,
        retryable: true,
      },
    };
    upsertTurnItem(state, errorItem);
    const failedRun: OrchestrationV2Run = {
      ...initialRun,
      status: "failed",
      completedAt: failedAt,
    };
    upsertRun(state, failedRun);
    state.activeRunId = null;
    state.abortController = null;
    state.thread = { ...state.thread, updatedAt: failedAt };
    emitThreadEvent(state, {
      id: EventId.make(nextId("evt")),
      threadId,
      runId,
      occurredAt: failedAt,
      type: "turn-item.updated",
      payload: errorItem,
    });
    emitThreadEvent(state, {
      id: EventId.make(nextId("evt")),
      threadId,
      runId,
      occurredAt: failedAt,
      type: "run.updated",
      payload: failedRun,
    });
    emitThreadShellUpdated(state);
    persistThreadMetadata(state);
    drainNextQueuedDispatch(state);
  };

  const finishInterrupted = () => {
    if (!isCurrentRun()) return;
    const stoppedAt = DateTime.nowUnsafe();
    finalizeInFlightItems("interrupted", stoppedAt);
    persistGeneratedOutput("interrupted", stoppedAt);
    const interruptedRun: OrchestrationV2Run = {
      ...initialRun,
      status: "interrupted",
      completedAt: stoppedAt,
    };
    upsertRun(state, interruptedRun);
    state.activeRunId = null;
    state.abortController = null;
    state.thread = { ...state.thread, updatedAt: stoppedAt };
    emitThreadEvent(state, {
      id: EventId.make(nextId("evt")),
      threadId,
      runId,
      occurredAt: stoppedAt,
      type: "run.updated",
      payload: interruptedRun,
    });
    emitThreadShellUpdated(state);
    persistThreadMetadata(state);
    drainNextQueuedDispatch(state);
  };

  try {
    if (!isCurrentRun()) return;

    const initialResolution = resolveProviderForSelection(selection);
    if (!initialResolution.ok) {
      finishWithError(initialResolution.errorMessage);
      return;
    }

    let apiKey: string | null = null;
    try {
      apiKey = await readLocalProviderApiKeyStrict(initialResolution.provider.id);
    } catch (error) {
      if (!isCurrentRun()) return;
      finishWithError(
        m(
          msg("Could not read API key for “{name}”: {reason}", {
            name: initialResolution.provider.name,
            reason: error instanceof Error ? error.message : String(error),
          }),
        ),
      );
      return;
    }
    if (!isCurrentRun()) return;

    // Re-verify provider still exists and remains enabled right before sending the request.
    const verifiedResolution = resolveProviderForSelection(selection);
    if (!verifiedResolution.ok) {
      finishWithError(verifiedResolution.errorMessage);
      return;
    }
    if (verifiedResolution.provider.id !== initialResolution.provider.id) {
      finishWithError(m(msg("Provider configuration changed before sending. Please retry.")));
      return;
    }
    const { provider, model } = verifiedResolution;
    if (provider.protocol !== "ollama" && (!apiKey || apiKey.trim().length === 0)) {
      finishWithError(
        m(
          msg("API key for “{name}” is missing or unreadable. Re-enter it in Settings.", {
            name: provider.name,
          }),
        ),
      );
      return;
    }

    const messageAttachmentIds: string[] = [];
    for (const msgEntry of state.messages) {
      for (const att of msgEntry.attachments) {
        if (att.id) messageAttachmentIds.push(att.id);
      }
    }
    if (messageAttachmentIds.length > 0) {
      await hydratePersistedLocalAttachments(messageAttachmentIds);
      if (!isCurrentRun()) return;
    }

    const historyResult = buildConversationHistory(
      state,
      latestMessageId,
      runId,
      provider.protocol,
    );
    if (!historyResult.ok) {
      finishWithError(historyResult.errorMessage);
      return;
    }

    const reasoningEffort =
      getModelSelectionStringOptionValue(selection, "reasoningEffort") ?? "medium";

    try {
      const turnResult = await runPhoneLocalAgentTurn({
        config: {
          protocol: provider.protocol,
          baseUrl: provider.baseUrl,
          apiKey,
        },
        model,
        history: historyResult.history,
        tools: PHONE_LOCAL_TOOL_DEFINITIONS,
        ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
        signal: controller.signal,
        ...(fetchOverrideForTests ? { fetchImpl: fetchOverrideForTests } : {}),
        beforeRound: (round) => {
          if (!isCurrentRun()) {
            controller.abort();
            return;
          }
          const rechecked = resolveProviderForSelection(selection);
          if (!rechecked.ok || rechecked.provider.id !== provider.id) {
            throw new Error(
              rechecked.ok
                ? m(msg("Provider configuration changed before sending. Please retry."))
                : rechecked.errorMessage,
            );
          }
          if (round > 1) {
            advanceToNextRoundIfNeeded();
          }
        },
        executeTool: (name, args) =>
          executePhoneLocalTool(name, args, {
            taskId: String(threadId),
            signal: controller.signal,
            runtimeMode: state.thread.runtimeMode,
            interactionMode: state.thread.interactionMode,
          }),
        callbacks: {
          onReasoningDelta: (delta) => {
            if (!isCurrentRun() || controller.signal.aborted) return;
            if (currentRound.toolCalls.length > 0 || activeToolCalls.size > 0) {
              advanceToNextRoundIfNeeded();
            }
            currentRound.reasoningText += delta;
            const nowMs = Date.now();
            if (nowMs - lastStreamEmitAt >= 60) {
              lastStreamEmitAt = nowMs;
              emitReasoningStream(true);
            }
          },
          onTextDelta: (delta) => {
            if (!isCurrentRun() || controller.signal.aborted) return;
            if (currentRound.toolCalls.length > 0 || activeToolCalls.size > 0) {
              advanceToNextRoundIfNeeded();
            }
            currentRound.assistantText += delta;
            const nowMs = Date.now();
            if (nowMs - lastStreamEmitAt >= 48) {
              lastStreamEmitAt = nowMs;
              emitAssistantStream(true);
            }
          },
          onToolCallStart: (call) => {
            if (!isCurrentRun() || controller.signal.aborted) return;
            const now = DateTime.nowUnsafe();
            if (
              currentRound.reasoningStreaming ||
              (currentRound.reasoningText.length > 0 &&
                currentRound.reasoningText.length !== currentRound.emittedReasoningTextLength)
            ) {
              emitReasoningStream(false, "completed", now);
            }
            if (
              currentRound.assistantText.length > 0 &&
              (currentRound.assistantStreaming ||
                currentRound.assistantText.length !== currentRound.emittedAssistantTextLength ||
                currentRound.assistantPhase !== "commentary")
            ) {
              emitAssistantStream(false, "completed", now, "commentary");
            }
            const itemId = TurnItemId.make(nextId("item_tool"));
            const ordinal = state.nextItemOrdinal++;
            activeToolCalls.set(call.id, {
              id: itemId,
              ordinal,
              startedAt: now,
              name: call.name,
              input: call.arguments,
              round: currentRound,
            });
            const toolItem: OrchestrationV2TurnItem = {
              id: itemId,
              threadId,
              runId,
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal,
              status: "running",
              title: call.name,
              startedAt: now,
              completedAt: null,
              updatedAt: now,
              type: "dynamic_tool",
              toolName: call.name,
              input: call.arguments,
            };
            upsertTurnItem(state, toolItem);
            emitThreadEvent(state, {
              id: EventId.make(nextId("evt")),
              threadId,
              runId,
              occurredAt: now,
              type: "turn-item.updated",
              payload: toolItem,
            });
          },
          onToolCallFinish: (call, outcome) => {
            if (!isCurrentRun()) return;
            const meta = activeToolCalls.get(call.id);
            activeToolCalls.delete(call.id);
            const now = DateTime.nowUnsafe();
            const itemId = meta?.id ?? TurnItemId.make(nextId("item_tool"));
            const ordinal = meta?.ordinal ?? state.nextItemOrdinal++;
            const toolStart = meta?.startedAt ?? now;
            const targetRound = meta?.round ?? currentRound;
            const toolItem: OrchestrationV2TurnItem = {
              id: itemId,
              threadId,
              runId,
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal,
              status: outcome.ok ? "completed" : "failed",
              title: call.name,
              startedAt: toolStart,
              completedAt: now,
              updatedAt: now,
              type: "dynamic_tool",
              toolName: call.name,
              input: call.arguments,
              output: outcome.result,
            };
            upsertTurnItem(state, toolItem);
            targetRound.toolCalls.push({
              id: call.id,
              name: call.name,
              input: call.arguments,
              output: outcome.result,
              status: outcome.ok ? "completed" : "failed",
              startedAt: utcToIso(toolStart),
              completedAt: utcToIso(now),
            });
            emitThreadEvent(state, {
              id: EventId.make(nextId("evt")),
              threadId,
              runId,
              occurredAt: now,
              type: "turn-item.updated",
              payload: toolItem,
            });
          },
        },
      });

      if (controller.signal.aborted) {
        if (isCurrentRun()) {
          finishInterrupted();
        } else if (isLiveThreadState(threadId, state)) {
          const stoppedAt = DateTime.nowUnsafe();
          finalizeInFlightItems("interrupted", stoppedAt, true);
          persistGeneratedOutput("interrupted", stoppedAt);
        }
        return;
      }

      if (!isCurrentRun()) return;

      if (turnResult.reachedMaxRounds) {
        finishWithError(
          m(
            msg("Reached the maximum tool call round limit ({max}).", {
              max: MAX_AGENT_TOOL_ROUNDS,
            }),
          ),
        );
        return;
      }

      const hasAnyAssistantText =
        completedRounds.some((round) => round.assistantText.trim().length > 0) ||
        currentRound.assistantText.trim().length > 0;
      const hasAnyToolCalls =
        completedRounds.some((round) => round.toolCalls.length > 0) ||
        currentRound.toolCalls.length > 0;

      if (!hasAnyAssistantText && !hasAnyToolCalls) {
        finishWithError(m(msg("Model returned an empty response.")));
        return;
      }

      const completedAt = DateTime.nowUnsafe();
      finalizeInFlightItems("completed", completedAt);
      if (currentRound.assistantText.length > 0 && currentRound.assistantOrdinal === null) {
        emitAssistantStream(false, "completed", completedAt, "final_answer");
      }

      const finishedRun: OrchestrationV2Run = {
        ...initialRun,
        status: "completed",
        completedAt,
      };
      upsertRun(state, finishedRun);
      state.activeRunId = null;
      state.abortController = null;
      state.thread = { ...state.thread, updatedAt: completedAt };
      emitThreadEvent(state, {
        id: EventId.make(nextId("evt")),
        threadId,
        runId,
        occurredAt: completedAt,
        type: "run.updated",
        payload: finishedRun,
      });
      emitThreadShellUpdated(state);
      persistThreadMetadata(state);
      persistGeneratedOutput("completed", completedAt);

      drainNextQueuedDispatch(state);
    } catch (error) {
      if (controller.signal.aborted) {
        if (isCurrentRun()) {
          finishInterrupted();
        } else if (isLiveThreadState(threadId, state)) {
          const stoppedAt = DateTime.nowUnsafe();
          finalizeInFlightItems("interrupted", stoppedAt, true);
          persistGeneratedOutput("interrupted", stoppedAt);
        }
        return;
      }
      if (!isCurrentRun()) return;
      finishWithError(error instanceof Error ? error.message : String(error));
    }
  } finally {
    controller.signal.removeEventListener("abort", handleAbort);
    if (controller.signal.aborted && isLiveThreadState(threadId, state)) {
      persistGeneratedOutput("interrupted", DateTime.nowUnsafe());
    }
  }
}
