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
import * as DateTime from "effect/DateTime";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import {
  getLocalAttachment,
  isSupportedLocalImageAttachment,
  isSupportedLocalTextAttachment,
} from "./phoneLocalAttachments";
import {
  getLocalProviderApiKey,
  getLocalProvidersSnapshot,
  saveLocalMessage,
  type LocalProviderRecord,
  type LocalToolCallRecord,
} from "./phoneLocalDb";
import {
  FALLBACK_INSTANCE_ID,
  FALLBACK_MODEL_SLUG,
  deriveTitleFromPrompt,
  toLocalProviderInstanceId,
  utcToIso,
  type ThreadRuntimeState,
} from "./phoneLocalProjection";
import {
  runPhoneLocalAgentTurn,
  type LocalChatAttachmentPart,
  type LocalChatMessage,
} from "./phoneLocalProviderClient";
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

let fetchOverrideForTests: typeof globalThis.fetch | undefined;

export function __setPhoneLocalFetchOverrideForTests(
  override: typeof globalThis.fetch | undefined,
): void {
  fetchOverrideForTests = override;
}

type ProviderResolution =
  | {
      readonly ok: true;
      readonly provider: LocalProviderRecord;
      readonly model: string;
    }
  | {
      readonly ok: false;
      readonly errorMessage: string;
    };

export function resolveProviderForSelection(selection: ModelSelection): ProviderResolution {
  const allRecords = getLocalProvidersSnapshot();

  // Never silently route an existing thread's history to a different provider when its bound
  // provider was disabled or deleted.
  if (selection.instanceId !== FALLBACK_INSTANCE_ID) {
    const bound = allRecords.find(
      (record) => toLocalProviderInstanceId(record.id) === selection.instanceId,
    );
    if (!bound) {
      return {
        ok: false,
        errorMessage: m(
          msg(
            "This thread's model provider was removed. Choose another provider before sending so history is not sent unexpectedly.",
          ),
        ),
      };
    }
    if (!bound.enabled) {
      return {
        ok: false,
        errorMessage: m(
          msg(
            "Provider “{name}” is disabled. Re-enable it in Settings or switch this thread to another model before sending.",
            { name: bound.name },
          ),
        ),
      };
    }
    const model =
      selection.model && selection.model !== FALLBACK_MODEL_SLUG
        ? selection.model
        : (bound.models[0] ?? selection.model);
    if (!model || model === FALLBACK_MODEL_SLUG) {
      return {
        ok: false,
        errorMessage: m(
          msg("No model ID is configured for this provider. Scan or enter a model ID in Settings."),
        ),
      };
    }
    return { ok: true, provider: bound, model };
  }

  const enabledRecords = allRecords.filter((record) => record.enabled);
  const fallback =
    enabledRecords.find((record) => record.models.length > 0) ?? enabledRecords[0] ?? null;
  if (!fallback) {
    return {
      ok: false,
      errorMessage: m(
        msg(
          "No direct API provider is configured yet. Open Settings → On-Device & Phone Control to add an OpenAI, Anthropic, Gemini, or Ollama endpoint.",
        ),
      ),
    };
  }
  const model =
    (selection.model && selection.model !== FALLBACK_MODEL_SLUG
      ? selection.model
      : fallback.models[0]) ?? selection.model;
  if (!model || model === FALLBACK_MODEL_SLUG) {
    return {
      ok: false,
      errorMessage: m(
        msg("No model ID is configured for this provider. Scan or enter a model ID in Settings."),
      ),
    };
  }
  return { ok: true, provider: fallback, model };
}

function resolveUserAttachments(
  attachments: ReadonlyArray<ChatAttachment>,
  strict: boolean,
):
  | { readonly ok: true; readonly parts: ReadonlyArray<LocalChatAttachmentPart> }
  | { readonly ok: false; readonly errorMessage: string } {
  const parts: LocalChatAttachmentPart[] = [];
  for (const attachment of attachments) {
    if (isSupportedLocalImageAttachment(attachment)) {
      const stored = getLocalAttachment(attachment.id);
      if (stored?.dataUrl) {
        parts.push({
          kind: "image",
          name: attachment.name,
          mimeType: stored.mimeType || attachment.mimeType,
          dataUrl: stored.dataUrl,
        });
      } else if (strict) {
        return {
          ok: false,
          errorMessage: m(
            msg("Attachment “{name}” is not available on this phone. Re-attach it and try again.", {
              name: attachment.name,
            }),
          ),
        };
      }
      continue;
    }

    if (isSupportedLocalTextAttachment(attachment)) {
      const stored = getLocalAttachment(attachment.id);
      if (stored?.textContent !== undefined) {
        parts.push({
          kind: "text",
          name: attachment.name,
          mimeType: stored.mimeType || attachment.mimeType,
          text: stored.textContent,
        });
      } else if (strict) {
        return {
          ok: false,
          errorMessage: m(
            msg(
              "Text attachment “{name}” could not be read on this phone. Re-attach it and try again.",
              {
                name: attachment.name,
              },
            ),
          ),
        };
      }
      continue;
    }

    if (strict) {
      return {
        ok: false,
        errorMessage: m(
          msg(
            "Unsupported attachment “{name}” ({mimeType}). Phone-local mode currently supports images and UTF-8 text files only.",
            { name: attachment.name, mimeType: attachment.mimeType },
          ),
        ),
      };
    }
  }
  return { ok: true, parts };
}

function buildConversationHistory(
  messages: ReadonlyArray<OrchestrationV2ConversationMessage>,
  latestMessageId: MessageId,
):
  | { readonly ok: true; readonly history: ReadonlyArray<LocalChatMessage> }
  | { readonly ok: false; readonly errorMessage: string } {
  const history: LocalChatMessage[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      const strict = message.id === latestMessageId;
      const resolved = resolveUserAttachments(message.attachments, strict);
      if (!resolved.ok) {
        return resolved;
      }
      history.push({
        role: "user",
        content: message.text,
        ...(resolved.parts.length > 0 ? { attachments: resolved.parts } : {}),
      });
    } else if (message.role === "assistant" && message.text.trim().length > 0) {
      history.push({ role: "assistant", content: message.text });
    }
  }
  return { ok: true, history };
}

function drainNextQueuedDispatch(state: ThreadRuntimeState): void {
  if (!isLiveThreadState(state.thread.id, state)) return;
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

  // Abort any previous active run on this thread cleanly.
  if (state.abortController) {
    state.abortController.abort();
    state.abortController = null;
  }

  const now = DateTime.nowUnsafe();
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
  void saveLocalMessage({
    id: userMessage.id,
    threadId: state.thread.id,
    role: "user",
    text: userMessage.text,
    reasoning: "",
    toolCalls: [],
    createdAt: utcToIso(now),
    sequence: state.messages.length,
  });

  const controller = new AbortController();
  state.abortController = controller;

  const historyResult = buildConversationHistory(state.messages, input.messageId);
  void executeLocalAgentLoop(state, run, effectiveSelection, historyResult, controller);

  return seq;
}

async function executeLocalAgentLoop(
  state: ThreadRuntimeState,
  initialRun: OrchestrationV2Run,
  selection: ModelSelection,
  historyResult:
    | { readonly ok: true; readonly history: ReadonlyArray<LocalChatMessage> }
    | { readonly ok: false; readonly errorMessage: string },
  controller: AbortController,
): Promise<void> {
  const isAlive = () => isLiveThreadState(state.thread.id, state);
  const assistantMessageId = MessageId.make(nextId("msg_a"));
  const assistantItemId = TurnItemId.make(nextId("item_a"));
  const reasoningItemId = TurnItemId.make(nextId("item_r"));
  const startedAt = DateTime.nowUnsafe();

  let assistantText = "";
  let reasoningText = "";
  let reasoningOrdinal: number | null = null;
  let assistantOrdinal: number | null = null;
  const recordedToolCalls: LocalToolCallRecord[] = [];
  const toolItemByCallId = new Map<
    string,
    { readonly id: TurnItemId; readonly ordinal: number; readonly startedAt: DateTime.Utc }
  >();

  const finishWithError = (errorMessage: string) => {
    if (!isAlive()) return;
    const failedAt = DateTime.nowUnsafe();
    state.lastError = errorMessage;
    const errorItem: OrchestrationV2TurnItem = {
      id: TurnItemId.make(nextId("item_err")),
      threadId: state.thread.id,
      runId: initialRun.id,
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
    if (state.activeRunId === initialRun.id) {
      state.activeRunId = null;
      state.abortController = null;
    }
    state.thread = { ...state.thread, updatedAt: failedAt };
    emitThreadEvent(state, {
      id: EventId.make(nextId("evt")),
      threadId: state.thread.id,
      runId: initialRun.id,
      occurredAt: failedAt,
      type: "turn-item.updated",
      payload: errorItem,
    });
    emitThreadEvent(state, {
      id: EventId.make(nextId("evt")),
      threadId: state.thread.id,
      runId: initialRun.id,
      occurredAt: failedAt,
      type: "run.updated",
      payload: failedRun,
    });
    emitThreadShellUpdated(state);
    persistThreadMetadata(state);
    drainNextQueuedDispatch(state);
  };

  if (!isAlive()) return;

  if (!historyResult.ok) {
    finishWithError(historyResult.errorMessage);
    return;
  }

  const providerResolution = resolveProviderForSelection(selection);
  if (!providerResolution.ok) {
    finishWithError(providerResolution.errorMessage);
    return;
  }

  const { provider, model } = providerResolution;
  const apiKey = await getLocalProviderApiKey(provider.id);
  if (!isAlive()) return;

  let lastStreamEmitAt = 0;
  const emitAssistantStream = (streaming: boolean) => {
    if (!isAlive()) return;
    const now = DateTime.nowUnsafe();
    if (assistantOrdinal === null) {
      assistantOrdinal = state.nextItemOrdinal++;
    }
    const assistantMessage: OrchestrationV2ConversationMessage = {
      createdBy: "agent",
      creationSource: "mobile",
      id: assistantMessageId,
      threadId: state.thread.id,
      runId: initialRun.id,
      nodeId: null,
      role: "assistant",
      text: assistantText,
      attachments: [],
      streaming,
      createdAt: startedAt,
      updatedAt: now,
    };
    upsertMessage(state, assistantMessage);

    const assistantItem: OrchestrationV2TurnItem = {
      id: assistantItemId,
      threadId: state.thread.id,
      runId: initialRun.id,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: assistantOrdinal,
      status: streaming ? "running" : controller.signal.aborted ? "interrupted" : "completed",
      title: null,
      startedAt,
      completedAt: streaming ? null : now,
      updatedAt: now,
      type: "assistant_message",
      phase: streaming ? "partial_answer" : "final_answer",
      messageId: assistantMessageId,
      text: assistantText,
      streaming,
    };
    upsertTurnItem(state, assistantItem);
    emitThreadEvent(state, {
      id: EventId.make(nextId("evt")),
      threadId: state.thread.id,
      runId: initialRun.id,
      occurredAt: now,
      type: "message.updated",
      payload: assistantMessage,
    });
    emitThreadEvent(state, {
      id: EventId.make(nextId("evt")),
      threadId: state.thread.id,
      runId: initialRun.id,
      occurredAt: now,
      type: "turn-item.updated",
      payload: assistantItem,
    });
  };

  const emitReasoningStream = (streaming: boolean) => {
    if (!reasoningText || !isAlive()) return;
    const now = DateTime.nowUnsafe();
    if (reasoningOrdinal === null) {
      reasoningOrdinal = state.nextItemOrdinal++;
    }
    const reasoningItem: OrchestrationV2TurnItem = {
      id: reasoningItemId,
      threadId: state.thread.id,
      runId: initialRun.id,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: reasoningOrdinal,
      status: streaming ? "running" : controller.signal.aborted ? "interrupted" : "completed",
      title: null,
      startedAt,
      completedAt: streaming ? null : now,
      updatedAt: now,
      type: "reasoning",
      text: reasoningText,
      streaming,
    };
    upsertTurnItem(state, reasoningItem);
    emitThreadEvent(state, {
      id: EventId.make(nextId("evt")),
      threadId: state.thread.id,
      runId: initialRun.id,
      occurredAt: now,
      type: "turn-item.updated",
      payload: reasoningItem,
    });
  };

  try {
    await runPhoneLocalAgentTurn({
      config: {
        protocol: provider.protocol,
        baseUrl: provider.baseUrl,
        apiKey,
      },
      model,
      history: historyResult.history,
      tools: PHONE_LOCAL_TOOL_DEFINITIONS,
      signal: controller.signal,
      ...(fetchOverrideForTests ? { fetchImpl: fetchOverrideForTests } : {}),
      executeTool: (name, args) => executePhoneLocalTool(name, args, { signal: controller.signal }),
      callbacks: {
        onReasoningDelta: (delta) => {
          if (!isAlive()) return;
          reasoningText += delta;
          const nowMs = Date.now();
          if (nowMs - lastStreamEmitAt >= 60) {
            lastStreamEmitAt = nowMs;
            emitReasoningStream(true);
          }
        },
        onTextDelta: (delta) => {
          if (!isAlive()) return;
          assistantText += delta;
          const nowMs = Date.now();
          if (nowMs - lastStreamEmitAt >= 48) {
            lastStreamEmitAt = nowMs;
            emitAssistantStream(true);
          }
        },
        onToolCallStart: (call) => {
          if (!isAlive()) return;
          emitReasoningStream(false);
          const now = DateTime.nowUnsafe();
          const itemId = TurnItemId.make(nextId("item_tool"));
          const ordinal = state.nextItemOrdinal++;
          toolItemByCallId.set(call.id, { id: itemId, ordinal, startedAt: now });
          const toolItem: OrchestrationV2TurnItem = {
            id: itemId,
            threadId: state.thread.id,
            runId: initialRun.id,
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
            threadId: state.thread.id,
            runId: initialRun.id,
            occurredAt: now,
            type: "turn-item.updated",
            payload: toolItem,
          });
        },
        onToolCallFinish: (call, outcome) => {
          if (!isAlive()) return;
          const meta = toolItemByCallId.get(call.id);
          const now = DateTime.nowUnsafe();
          const itemId = meta?.id ?? TurnItemId.make(nextId("item_tool"));
          const ordinal = meta?.ordinal ?? state.nextItemOrdinal++;
          const toolStart = meta?.startedAt ?? now;
          const toolItem: OrchestrationV2TurnItem = {
            id: itemId,
            threadId: state.thread.id,
            runId: initialRun.id,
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
          recordedToolCalls.push({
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
            threadId: state.thread.id,
            runId: initialRun.id,
            occurredAt: now,
            type: "turn-item.updated",
            payload: toolItem,
          });
        },
      },
    });

    if (!isAlive()) return;

    const completedAt = DateTime.nowUnsafe();
    if (reasoningText.length > 0) {
      emitReasoningStream(false);
    }
    if (assistantText.length > 0 || recordedToolCalls.length === 0) {
      emitAssistantStream(false);
    }

    const finalStatus = controller.signal.aborted ? "interrupted" : "completed";
    const finishedRun: OrchestrationV2Run = {
      ...initialRun,
      status: finalStatus,
      completedAt,
    };
    upsertRun(state, finishedRun);
    if (state.activeRunId === initialRun.id) {
      state.activeRunId = null;
      state.abortController = null;
    }
    state.thread = { ...state.thread, updatedAt: completedAt };
    emitThreadEvent(state, {
      id: EventId.make(nextId("evt")),
      threadId: state.thread.id,
      runId: initialRun.id,
      occurredAt: completedAt,
      type: "run.updated",
      payload: finishedRun,
    });
    emitThreadShellUpdated(state);
    persistThreadMetadata(state);

    void saveLocalMessage({
      id: assistantMessageId,
      threadId: state.thread.id,
      role: "assistant",
      text: assistantText,
      reasoning: reasoningText,
      toolCalls: recordedToolCalls,
      createdAt: utcToIso(completedAt),
      sequence: state.messages.length,
    });

    drainNextQueuedDispatch(state);
  } catch (error) {
    if (!isAlive()) return;
    if (controller.signal.aborted) {
      const stoppedAt = DateTime.nowUnsafe();
      if (reasoningText.length > 0) emitReasoningStream(false);
      if (assistantText.length > 0) emitAssistantStream(false);
      const interruptedRun: OrchestrationV2Run = {
        ...initialRun,
        status: "interrupted",
        completedAt: stoppedAt,
      };
      upsertRun(state, interruptedRun);
      if (state.activeRunId === initialRun.id) {
        state.activeRunId = null;
        state.abortController = null;
      }
      state.thread = { ...state.thread, updatedAt: stoppedAt };
      emitThreadEvent(state, {
        id: EventId.make(nextId("evt")),
        threadId: state.thread.id,
        runId: initialRun.id,
        occurredAt: stoppedAt,
        type: "run.updated",
        payload: interruptedRun,
      });
      emitThreadShellUpdated(state);
      persistThreadMetadata(state);
      drainNextQueuedDispatch(state);
      return;
    }
    finishWithError(error instanceof Error ? error.message : String(error));
  }
}
