// @effect-diagnostics nodeBuiltinImport:off - read provider attachment assets through bounded file handles.
import * as NodeFSP from "node:fs/promises";
import {
  type ChatAttachment,
  isProviderSendTurnSupportedImageMimeType,
  type MessageId,
  type ModelSelection,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2ProviderCapabilities,
  type OrchestrationV2ProviderFailure,
  type OrchestrationV2ProviderRef,
  type OrchestrationV2ProviderSession,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2ProviderTurnTokenUsage,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2TurnItem,
  type ProviderApprovalDecision,
  ProviderDriverKind,
  type ProviderInstanceId,
  type ProviderThreadId,
  type ProviderTurnId,
  type RuntimeMode,
  type RuntimeRequestId,
  type ThreadId,
  type CustomApiProtocol,
  type TurnTokenUsage,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import {
  makeProviderFailure,
  makeProviderFailureTurnItem,
} from "@t3tools/provider-core/server/failure";
import { turnScopedSelectionTransition } from "@t3tools/provider-core/server/selectionTransition";
import { resolveSniffedImageMimeType } from "@t3tools/shared/image";
import { getModelSelectionStringOptionValue } from "@t3tools/shared/model";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as PubSub from "effect/PubSub";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import {
  CustomApiClientError,
  isCustomApiClientError,
  resolveEffectiveCustomApiBaseUrl,
  streamCustomApiChat,
  type CustomApiChatMessage,
  type CustomApiChatResult,
  type CustomApiDnsLookup,
  type CustomApiImage,
  type CustomApiStreamDelta,
  type CustomApiToolCall,
} from "./CustomApiClient.ts";
import {
  CUSTOM_API_BUILTIN_TOOLS,
  callThreadMcpTool,
  customApiApprovalKindForTool,
  customApiApprovalSessionKey,
  discoverThreadMcpTools,
  executeCustomApiBuiltinTool,
  extractCustomApiCommandProgram,
  formatCustomApiApprovalPrompt,
  isThreadMcpToolName,
  requiresCustomApiToolApproval,
  type DiscoveredThreadMcpTool,
} from "./CustomApiTools.ts";

export const CUSTOM_API_DRIVER_KIND = ProviderDriverKind.make("customApi");

const MAX_TOOL_ROUNDS = 120;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_TURN_IMAGE_BYTES = 16 * 1024 * 1024;

async function readAttachedImages(
  attachments: ReadonlyArray<ChatAttachment>,
  resolvePath: (attachment: ChatAttachment) => string | null,
): Promise<ReadonlyArray<CustomApiImage>> {
  const images: CustomApiImage[] = [];
  let remainingBytes = MAX_TURN_IMAGE_BYTES;
  for (const attachment of attachments) {
    if (
      !isProviderSendTurnSupportedImageMimeType(attachment.mimeType) ||
      attachment.sizeBytes > MAX_IMAGE_BYTES ||
      attachment.sizeBytes > remainingBytes
    )
      continue;
    const path = resolvePath(attachment);
    if (path === null) continue;
    const file = await NodeFSP.open(path, "r").catch(() => null);
    if (file === null) continue;
    try {
      const stat = await file.stat();
      if (
        !stat.isFile() ||
        stat.size === 0 ||
        stat.size > Math.min(MAX_IMAGE_BYTES, remainingBytes)
      )
        continue;
      const content = Buffer.alloc(stat.size);
      const { bytesRead } = await file.read(content);
      if (bytesRead !== stat.size) continue;
      const mimeType = resolveSniffedImageMimeType(content, attachment.mimeType);
      if (!isProviderSendTurnSupportedImageMimeType(mimeType)) continue;
      images.push({ mimeType, base64: content.toString("base64") });
      remainingBytes -= bytesRead;
    } catch {
      // The file may have been removed after the attachment was queued.
    } finally {
      await file.close();
    }
  }
  return images;
}

function contextTokenEstimate(messages: ReadonlyArray<CustomApiChatMessage>): number {
  return messages.reduce(
    (sum, message) =>
      sum +
      4 +
      Math.ceil(Buffer.byteLength(message.content) / 4) +
      1_600 * (message.images?.length ?? 0) +
      Math.ceil(JSON.stringify(message.toolCalls ?? []).length / 4),
    0,
  );
}

export function summarizeOlderCustomApiTools(
  history: Array<CustomApiChatMessage>,
  keep: number,
): void {
  let toolResults = 0;
  for (let index = history.length - 1; index >= 0; index--) {
    const message = history[index];
    if (
      message?.role !== "tool" ||
      ++toolResults <= keep ||
      message.content.length <= 1_500 ||
      message.content.startsWith("[Earlier tool output:")
    )
      continue;
    history[index] = {
      ...message,
      content: `[Earlier tool output: ${message.content.length} characters]\n${message.content.slice(0, 750)}\n…\n${message.content.slice(-500)}`,
    };
  }
}

const CustomApiProviderCapabilitiesV2 = {
  runtimePolicy: { enforcement: "client-boundary" },
  sessions: {
    supportsMultipleProviderThreadsPerSession: true,
    supportsModelSwitchInSession: true,
    supportsProviderSwitchingViaHandoff: true,
    supportsRuntimeModeSwitchInSession: true,
    pendingRequestsSurviveRestart: false,
  },
  threads: {
    canCreateEmptyThread: true,
    canReadThreadSnapshot: true,
    canRollbackThread: false,
    canForkThread: false,
    canForkFromTurn: false,
    canForkFromSubagentThread: false,
    exposesNativeThreadId: true,
  },
  turns: {
    exposesNativeTurnId: true,
    emitsTurnStarted: true,
    emitsTurnCompleted: true,
    supportsInterrupt: true,
    supportsNativeResume: false,
    supportsActiveSteering: false,
    supportsSteeringByInterruptRestart: true,
    supportsQueuedMessages: true,
    terminalStatusQuality: "strong",
  },
  streaming: {
    streamsAssistantText: true,
    streamsReasoning: true,
    streamsToolOutput: true,
    streamsPlanText: false,
    emitsMessageCompleted: true,
  },
  tools: {
    exposesToolItemIds: true,
    emitsToolStarted: true,
    emitsToolCompleted: true,
    emitsToolOutput: true,
    supportsMcpTools: true,
    supportsDynamicToolCallbacks: false,
  },
  approvals: {
    supportsCommandApproval: true,
    supportsFileReadApproval: false,
    supportsFileChangeApproval: true,
    supportsApplyPatchApproval: false,
    approvalsHaveNativeRequestIds: true,
    approvalCallbacksAreLiveOnly: true,
    approvalsCanOriginateFromSubagents: false,
  },
  planning: {
    emitsPlanUpdated: false,
    emitsTodoList: false,
    emitsProposedPlan: false,
    supportsStructuredQuestions: false,
    planDeltasHaveItemIds: false,
  },
  subagents: {
    supportsSubagents: false,
    exposesSubagentThreadIds: false,
    emitsSubagentLifecycle: false,
    canWaitForSubagents: false,
    canCloseSubagents: false,
    canForkSubagentThread: false,
  },
  context: {
    acceptsSystemContext: true,
    acceptsDeveloperContext: false,
    acceptsSyntheticUserContext: true,
    canGenerateSummaries: false,
    canConsumeHandoffSummaries: true,
    supportsDeltaHandoff: true,
    supportsFullThreadHandoff: true,
    maxRecommendedHandoffChars: null,
  },
  checkpointing: {
    appCanCheckpointFilesystem: true,
    supportsNestedCheckpointScopes: false,
    providerCanRollbackConversation: false,
    providerRollbackReturnsSnapshot: false,
    providerCanReadConversationSnapshot: true,
  },
  identity: {
    nativeThreadIds: "strong",
    nativeTurnIds: "strong",
    nativeItemIds: "strong",
    nativeRequestIds: "strong",
  },
} satisfies OrchestrationV2ProviderCapabilities;

export interface CustomApiAdapterV2Options {
  readonly instanceId: ProviderInstanceId;
  readonly protocol: CustomApiProtocol;
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly environment?: NodeJS.ProcessEnv | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly dnsLookup?: CustomApiDnsLookup | undefined;
  /** A host may impose a smaller cap, never a larger one. */
  readonly maxToolRounds?: number;
}

interface PendingApprovalEntry {
  readonly requestId: RuntimeRequestId;
  readonly deferred: Deferred.Deferred<ProviderApprovalDecision>;
  readonly runtimeRequest: OrchestrationV2RuntimeRequest;
  readonly turnItem: Extract<OrchestrationV2TurnItem, { readonly type: "approval_request" }>;
  readonly node: OrchestrationV2ExecutionNode;
}

interface ActiveTurnState {
  readonly providerTurnId: ProviderTurnId;
  readonly abortController: AbortController;
  readonly pendingApprovals: Map<RuntimeRequestId, PendingApprovalEntry>;
  interrupted: boolean;
  fiber: Fiber.Fiber<void, never> | null;
}

interface ThreadRuntimeState {
  providerThread: OrchestrationV2ProviderThread;
  readonly history: Array<CustomApiChatMessage>;
  readonly messages: Array<OrchestrationV2ConversationMessage>;
  readonly reasoningMessageIds: Array<MessageId>;
  readonly sessionApprovedTools: Set<string>;
  lastRuntimeMode: RuntimeMode | null;
  activeTurn: ActiveTurnState | null;
  turnCounter: number;
}

function providerRef(nativeId: string): OrchestrationV2ProviderRef {
  return {
    driver: CUSTOM_API_DRIVER_KIND,
    nativeId,
    strength: "strong",
  };
}

function buildSystemPrompt(input: {
  readonly cwd: string | null;
  readonly extraRoots: ReadonlyArray<string>;
  readonly runtimeMode: RuntimeMode;
  readonly hasMcpTools: boolean;
}): string {
  const lines = [
    "You are a coding assistant running inside T3 Code via a direct Custom API connection.",
    "Be concise, accurate, and verify changes using the available workspace tools.",
  ];
  if (input.cwd) {
    lines.push(`Workspace directory: ${input.cwd}`);
  }
  if (input.extraRoots.length > 0) {
    lines.push(`Additional accessible workspace folders: ${input.extraRoots.join(", ")}`);
  }
  lines.push(
    "You may only read, write, edit, search, or run commands inside the workspace directory and any listed workspace folders.",
  );
  if (input.runtimeMode !== "full-access") {
    lines.push(
      "Sensitive actions may require explicit user approval. If a tool call is declined by the user, respect the refusal and continue without retrying the same declined action.",
    );
  }
  if (input.hasMcpTools) {
    lines.push("T3 MCP tools prefixed with `t3_mcp__` are also available when helpful.");
  }
  return lines.join("\n");
}

function formatUserPrompt(input: {
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly resolveAttachmentPath: (attachment: ChatAttachment) => string | null;
  readonly appContext?: ProviderAdapter.ProviderAdapterV2TurnInput["appContext"];
}): string {
  const parts: string[] = [];
  if (input.appContext && input.appContext.length > 0) {
    for (const note of input.appContext) {
      if (note.text.trim().length > 0) {
        parts.push(`[Context: ${note.key}]\n${note.text}`);
      }
    }
  }
  if (input.text.length > 0) {
    parts.push(input.text);
  }
  if (input.attachments.length > 0) {
    const attachmentLines: string[] = [];
    for (const attachment of input.attachments) {
      const resolved = input.resolveAttachmentPath(attachment);
      attachmentLines.push(
        resolved
          ? `- ${attachment.name} (${attachment.mimeType}): ${resolved}`
          : `- ${attachment.name} (${attachment.mimeType})`,
      );
    }
    parts.push(`Attached files:\n${attachmentLines.join("\n")}`);
  }
  return parts.join("\n\n");
}

function mapClientErrorToFailure(
  cause: unknown,
  occurredAt: DateTime.Utc,
): OrchestrationV2ProviderFailure {
  if (isCustomApiClientError(cause)) {
    if (cause.status === 429 || cause.code === "rate_limit") {
      const resetAt =
        cause.retryAfterMs !== undefined
          ? DateTime.formatIso(
              DateTime.makeUnsafe(DateTime.toEpochMillis(occurredAt) + cause.retryAfterMs),
            )
          : undefined;
      return makeProviderFailure({
        class: "usage_limit",
        code: cause.code,
        message: cause.message,
        retryable: true,
        ...(resetAt ? { resetAt } : {}),
      });
    }
    if (cause.status === 401 || cause.status === 403 || cause.code === "auth_error") {
      return makeProviderFailure({
        class: "permission_error",
        code: cause.code,
        message: cause.message,
        retryable: false,
      });
    }
    if (
      cause.code === "invalid_url" ||
      cause.code === "ssrf_blocked" ||
      cause.code === "redirect_blocked"
    ) {
      return makeProviderFailure({
        class: "validation_error",
        code: cause.code,
        message: cause.message,
        retryable: false,
      });
    }
    if (
      cause.code === "network_error" ||
      cause.code === "timeout" ||
      cause.code === "stream_truncated"
    ) {
      return makeProviderFailure({
        class: "transport_error",
        code: cause.code,
        message: cause.message,
        retryable: true,
      });
    }
    return makeProviderFailure({
      class: "provider_error",
      code: cause.code,
      message: cause.message,
      retryable: cause.retryable ?? false,
    });
  }
  return makeProviderFailure({
    cause,
    class: "provider_error",
    message: cause instanceof Error ? cause.message : "Custom API request failed.",
  });
}

function totalTurnUsage(rounds: ReadonlyArray<CustomApiChatResult["usage"]>): TurnTokenUsage {
  const sum = (key: "inputTokens" | "outputTokens" | "cachedInputTokens" | "reasoningTokens") => {
    let total: number | undefined;
    for (const round of rounds) {
      const count = round?.[key];
      if (count !== undefined) total = (total ?? 0) + count;
    }
    return total;
  };
  const inputTokens = sum("inputTokens");
  const outputTokens = sum("outputTokens");
  const common = {
    usageScope: "main_agent" as const,
    hasSubagents: false,
    cachedInputTokens: sum("cachedInputTokens"),
    reasoningTokens: sum("reasoningTokens"),
  };
  if (
    inputTokens !== undefined &&
    outputTokens !== undefined &&
    rounds.every((r) => r?.inputTokens !== undefined && r.outputTokens !== undefined)
  ) {
    return { ...common, usageStatus: "complete", inputTokens, outputTokens };
  }
  return {
    ...common,
    usageStatus:
      inputTokens === undefined && outputTokens === undefined ? "unavailable" : "partial",
    inputTokens,
    outputTokens,
  };
}

function buildTokenUsage(
  usage: CustomApiChatResult["usage"],
  occurredAt: DateTime.Utc,
): OrchestrationV2ProviderTurnTokenUsage | undefined {
  if (!usage) return undefined;
  const inputTokens = usage.inputTokens ?? 0;
  const outputTokens = usage.outputTokens ?? 0;
  const usedTokens = Math.max(0, inputTokens + outputTokens);
  return {
    usedTokens,
    ...(usage.inputTokens !== undefined ? { inputTokens: usage.inputTokens } : {}),
    ...(usage.outputTokens !== undefined ? { outputTokens: usage.outputTokens } : {}),
    ...(usage.cachedInputTokens !== undefined
      ? { cachedInputTokens: usage.cachedInputTokens }
      : {}),
    ...(usage.reasoningTokens !== undefined
      ? { reasoningOutputTokens: usage.reasoningTokens }
      : {}),
    updatedAt: DateTime.formatIso(occurredAt),
  };
}

export const makeCustomApiAdapterV2 = Effect.fn("CustomApiAdapterV2.make")(function* (
  options: CustomApiAdapterV2Options,
): Effect.fn.Return<
  ProviderAdapter.ProviderAdapterV2["Service"],
  never,
  IdAllocator.IdAllocatorV2 | McpProviderSessions.McpProviderSessions | ProviderHost.ProviderHost
> {
  const idAllocator = yield* IdAllocator.IdAllocatorV2;
  const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
  const host = yield* ProviderHost.ProviderHost;
  const defaultContextWindow = yield* Config.String("GLIMMER_CUSTOM_API_CONTEXT_TOKENS").pipe(
    Effect.orElseSucceed(() => "128000"),
  );
  const effectiveBaseUrl = resolveEffectiveCustomApiBaseUrl(options.protocol, options.baseUrl);

  const openSession: ProviderAdapter.ProviderAdapterV2["Service"]["openSession"] = Effect.fn(
    "CustomApiAdapterV2.openSession",
  )(function* (openInput) {
    const scope = yield* Effect.scope;
    const eventsPubSub = yield* Effect.acquireRelease(
      PubSub.unbounded<ProviderAdapter.ProviderAdapterV2Event>(),
      PubSub.shutdown,
    );

    const emit = (event: ProviderAdapter.ProviderAdapterV2Event) =>
      PubSub.publish(eventsPubSub, event).pipe(Effect.asVoid);

    const createdAt = yield* DateTime.now;
    const cwd = openInput.runtimePolicy.cwd ?? host.paths.cwd;
    let providerSession: OrchestrationV2ProviderSession = {
      id: openInput.providerSessionId,
      driver: CUSTOM_API_DRIVER_KIND,
      providerInstanceId: options.instanceId,
      status: "ready",
      cwd,
      model: openInput.modelSelection.model,
      capabilities: CustomApiProviderCapabilitiesV2,
      extensionStatuses: [],
      createdAt,
      updatedAt: createdAt,
      lastError: null,
    };

    const threads = new Map<ProviderThreadId, ThreadRuntimeState>();
    let nativeThreadSequence = 0;

    const updateSessionStatus = Effect.fn("CustomApiAdapterV2.updateSessionStatus")(function* (
      status: OrchestrationV2ProviderSession["status"],
      extra?: { readonly model?: string | null; readonly lastError?: string | null },
    ) {
      const updatedAt = yield* DateTime.now;
      providerSession = {
        ...providerSession,
        status,
        ...(extra?.model !== undefined ? { model: extra.model } : {}),
        ...(extra?.lastError !== undefined ? { lastError: extra.lastError } : {}),
        updatedAt,
      };
      yield* emit({
        type: "provider_session.updated",
        driver: CUSTOM_API_DRIVER_KIND,
        providerSession,
      });
    });

    const cancelPendingApprovals = Effect.fn("CustomApiAdapterV2.cancelPendingApprovals")(
      function* (activeTurn: ActiveTurnState) {
        for (const pending of activeTurn.pendingApprovals.values()) {
          yield* Deferred.succeed(pending.deferred, "cancel").pipe(Effect.ignore);
        }
      },
    );

    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        for (const thread of threads.values()) {
          thread.sessionApprovedTools.clear();
          if (thread.activeTurn) {
            thread.activeTurn.interrupted = true;
            thread.activeTurn.abortController.abort();
            yield* cancelPendingApprovals(thread.activeTurn);
            if (thread.activeTurn.fiber) {
              yield* Fiber.interrupt(thread.activeTurn.fiber).pipe(Effect.ignore);
            }
            thread.activeTurn = null;
          }
        }
      }),
    );

    const syncRuntimeModeSessionApprovals = (
      state: ThreadRuntimeState,
      nextRuntimeMode: RuntimeMode | undefined,
    ) => {
      if (nextRuntimeMode === undefined) return;
      if (
        state.lastRuntimeMode !== null &&
        state.lastRuntimeMode !== nextRuntimeMode &&
        (nextRuntimeMode === "approval-required" || nextRuntimeMode === "auto")
      ) {
        state.sessionApprovedTools.clear();
      }
      state.lastRuntimeMode = nextRuntimeMode;
    };

    const getOrCreateThreadState = Effect.fn("CustomApiAdapterV2.getOrCreateThreadState")(
      function* (
        threadId: ThreadId,
        existing?: OrchestrationV2ProviderThread,
        modelSelection?: ModelSelection,
      ) {
        const ts = yield* DateTime.now;
        if (existing) {
          const found = threads.get(existing.id);
          if (found) return found;
          const normalized: OrchestrationV2ProviderThread = {
            ...existing,
            providerSessionId: openInput.providerSessionId,
            status: existing.status === "active" ? "idle" : existing.status,
            updatedAt: ts,
          };
          const state: ThreadRuntimeState = {
            providerThread: normalized,
            history: [],
            messages: [],
            reasoningMessageIds: [],
            sessionApprovedTools: new Set(),
            lastRuntimeMode: null,
            activeTurn: null,
            turnCounter: existing.lastRunOrdinal ?? 0,
          };
          threads.set(normalized.id, state);
          return state;
        }

        const nativeThreadId = `custom-api-${options.instanceId}-${++nativeThreadSequence}-${DateTime.toEpochMillis(ts)}`;
        const providerThreadId = idAllocator.derive.providerThread({
          driver: CUSTOM_API_DRIVER_KIND,
          providerInstanceId: options.instanceId,
          nativeThreadId,
        });
        const providerThread: OrchestrationV2ProviderThread = {
          id: providerThreadId,
          driver: CUSTOM_API_DRIVER_KIND,
          providerInstanceId: options.instanceId,
          providerSessionId: openInput.providerSessionId,
          appThreadId: threadId,
          ownerNodeId: null,
          nativeThreadRef: providerRef(nativeThreadId),
          nativeConversationHeadRef: null,
          status: "idle",
          firstRunOrdinal: null,
          lastRunOrdinal: null,
          handoffIds: [],
          forkedFrom: null,
          pendingBackgroundTasks: [],
          contextUsage: null,
          nativeMetadata: modelSelection ? { modelSelection } : null,
          goal: null,
          createdAt: ts,
          updatedAt: ts,
        };
        const state: ThreadRuntimeState = {
          providerThread,
          history: [],
          messages: [],
          reasoningMessageIds: [],
          sessionApprovedTools: new Set(),
          lastRuntimeMode: null,
          activeTurn: null,
          turnCounter: 0,
        };
        threads.set(providerThreadId, state);
        return state;
      },
    );

    const ensureThread: ProviderAdapter.ProviderAdapterV2SessionRuntime["ensureThread"] = Effect.fn(
      "CustomApiAdapterV2.ensureThread",
    )(function* (input) {
      const state = yield* getOrCreateThreadState(
        input.threadId,
        input.forceNewNativeThread ? undefined : input.existingProviderThread,
        input.modelSelection,
      );
      if (state.providerThread.providerSessionId !== openInput.providerSessionId) {
        state.sessionApprovedTools.clear();
      }
      syncRuntimeModeSessionApprovals(state, input.runtimePolicy.runtimeMode);
      yield* emit({
        type: "provider_thread.updated",
        driver: CUSTOM_API_DRIVER_KIND,
        providerThread: state.providerThread,
      });
      return state.providerThread;
    });

    const resumeThread: ProviderAdapter.ProviderAdapterV2SessionRuntime["resumeThread"] = Effect.fn(
      "CustomApiAdapterV2.resumeThread",
    )(function* (input) {
      const state = yield* getOrCreateThreadState(
        input.threadId ?? input.providerThread.appThreadId ?? openInput.threadId,
        input.providerThread,
        input.modelSelection,
      );
      state.sessionApprovedTools.clear();
      state.lastRuntimeMode = input.runtimePolicy?.runtimeMode ?? null;
      state.providerThread = {
        ...state.providerThread,
        providerSessionId: openInput.providerSessionId,
        status: "idle",
        updatedAt: yield* DateTime.now,
      };
      yield* emit({
        type: "provider_thread.updated",
        driver: CUSTOM_API_DRIVER_KIND,
        providerThread: state.providerThread,
      });
      return state.providerThread;
    });

    const injectHistory: NonNullable<
      ProviderAdapter.ProviderAdapterV2SessionRuntime["injectHistory"]
    > = Effect.fn("CustomApiAdapterV2.injectHistory")(function* (input) {
      const state = yield* getOrCreateThreadState(
        input.providerThread.appThreadId ?? openInput.threadId,
        input.providerThread,
      );
      if (input.context.trim().length > 0) {
        state.history.push({
          role: "user",
          content: `[Previous conversation context]\n${input.context}`,
        });
      }
      for (const message of input.messages) {
        if (message.text.trim().length === 0) continue;
        state.history.push({
          role: message.role === "assistant" ? "assistant" : "user",
          content: message.text,
        });
      }
      return true;
    });

    const executeTurnLoop = Effect.fn("CustomApiAdapterV2.executeTurnLoop")(function* (
      threadState: ThreadRuntimeState,
      turnInput: ProviderAdapter.ProviderAdapterV2TurnInput,
      activeTurn: ActiveTurnState,
      providerTurnBase: OrchestrationV2ProviderTurn,
    ) {
      const providerThreadId = threadState.providerThread.id;
      const providerTurnId = providerTurnBase.id;
      const threadId = turnInput.threadId;
      const runId = turnInput.runId;
      const rootNodeId = turnInput.rootNodeId;
      const cwd = turnInput.runtimePolicy.cwd ?? host.paths.cwd;
      const extraRoots = turnInput.runtimePolicy.workspace?.extraRoots ?? [];
      const runtimeMode = turnInput.runtimePolicy.runtimeMode;
      syncRuntimeModeSessionApprovals(threadState, runtimeMode);
      const model = turnInput.modelSelection.model;
      const reasoningEffort = getModelSelectionStringOptionValue(
        turnInput.modelSelection,
        "reasoningEffort",
      );

      let nextItemOrdinal = 1;
      let lastUsage: CustomApiChatResult["usage"] | undefined;
      let reportedModel: string | undefined;
      const roundUsage: Array<CustomApiChatResult["usage"]> = [];
      const tokenStats = (at: DateTime.Utc) => ({
        ...(lastUsage ? { tokenUsage: buildTokenUsage(lastUsage, at) } : {}),
        turnTokenUsage: totalTurnUsage(roundUsage),
      });

      const mcpSession = yield* mcpSessions.read(threadId);
      const discoveredMcpTools = yield* Effect.promise(() =>
        discoverThreadMcpTools(mcpSession, activeTurn.abortController.signal, options.fetchImpl),
      );
      const mcpByName = new Map<string, DiscoveredThreadMcpTool>(
        discoveredMcpTools.map((tool) => [tool.exposedName, tool]),
      );
      const allToolDefinitions = [
        ...CUSTOM_API_BUILTIN_TOOLS,
        ...discoveredMcpTools.map((tool) => tool.definition),
      ];

      const systemPrompt = buildSystemPrompt({
        cwd,
        extraRoots,
        runtimeMode,
        hasMcpTools: discoveredMcpTools.length > 0,
      });

      const userPrompt = formatUserPrompt({
        text: turnInput.message.text,
        attachments: turnInput.message.attachments,
        resolveAttachmentPath: host.resolveAttachmentPath,
        appContext: turnInput.appContext,
      });

      let previousUserTurn = true;
      for (let index = threadState.history.length - 1; index >= 0; index--) {
        const message = threadState.history[index]!;
        if (message.role !== "user") continue;
        if (!previousUserTurn && message.images) {
          threadState.history[index] = { role: message.role, content: message.content };
        }
        previousUserTurn = false;
      }

      const images =
        options.protocol === "ollama"
          ? []
          : yield* Effect.promise(() =>
              readAttachedImages(turnInput.message.attachments, host.resolveAttachmentPath),
            );
      if (userPrompt.length > 0 || images.length > 0) {
        threadState.history.push({
          role: "user",
          content: userPrompt,
          ...(images.length === 0 ? {} : { images }),
        });
      }
      const configuredContextWindow = Number(
        options.environment?.GLIMMER_CUSTOM_API_CONTEXT_TOKENS ?? defaultContextWindow,
      );
      const contextWindow =
        Number.isSafeInteger(configuredContextWindow) && configuredContextWindow > 0
          ? configuredContextWindow
          : 128_000;

      const clearActiveTurn = () => {
        if (threadState.activeTurn === activeTurn) {
          threadState.activeTurn = null;
        }
      };

      const settleInterrupted = Effect.fn("CustomApiAdapterV2.settleInterrupted")(function* () {
        const ts = yield* DateTime.now;
        const finalTurn: OrchestrationV2ProviderTurn = {
          ...providerTurnBase,
          status: "interrupted",
          completedAt: ts,
          ...tokenStats(ts),
          ...(reportedModel ? { model: reportedModel } : {}),
        };
        yield* emit({
          type: "provider_turn.updated",
          driver: CUSTOM_API_DRIVER_KIND,
          threadId,
          providerTurn: finalTurn,
        });
        threadState.providerThread = {
          ...threadState.providerThread,
          status: "idle",
          updatedAt: ts,
        };
        yield* emit({
          type: "provider_thread.updated",
          driver: CUSTOM_API_DRIVER_KIND,
          providerThread: threadState.providerThread,
        });
        yield* updateSessionStatus("ready");
        clearActiveTurn();
        yield* emit({
          type: "turn.terminal",
          driver: CUSTOM_API_DRIVER_KIND,
          providerThreadId,
          providerTurnId,
          runOrdinal: turnInput.runOrdinal,
          status: "interrupted",
          failure: null,
          threadDisposition: "reusable",
        });
      });

      const settleFailed = Effect.fn("CustomApiAdapterV2.settleFailed")(function* (cause: unknown) {
        const ts = yield* DateTime.now;
        const failure = mapClientErrorToFailure(cause, ts);
        const failureItemOrdinal = nextItemOrdinal++;
        const failureItem = makeProviderFailureTurnItem({
          driver: CUSTOM_API_DRIVER_KIND,
          threadId,
          runId,
          nodeId: rootNodeId,
          providerThreadId,
          providerTurnId,
          itemOrdinal: failureItemOrdinal,
          failure,
          occurredAt: ts,
        });
        yield* emit({
          type: "turn_item.updated",
          driver: CUSTOM_API_DRIVER_KIND,
          turnItem: failureItem,
        });
        const finalTurn: OrchestrationV2ProviderTurn = {
          ...providerTurnBase,
          status: "failed",
          completedAt: ts,
          ...tokenStats(ts),
          ...(reportedModel ? { model: reportedModel } : {}),
        };
        yield* emit({
          type: "provider_turn.updated",
          driver: CUSTOM_API_DRIVER_KIND,
          threadId,
          providerTurn: finalTurn,
        });
        threadState.providerThread = {
          ...threadState.providerThread,
          status: "idle",
          updatedAt: ts,
        };
        yield* emit({
          type: "provider_thread.updated",
          driver: CUSTOM_API_DRIVER_KIND,
          providerThread: threadState.providerThread,
        });
        yield* updateSessionStatus("ready", { lastError: failure.message });
        clearActiveTurn();
        yield* emit({
          type: "turn.terminal",
          driver: CUSTOM_API_DRIVER_KIND,
          providerThreadId,
          providerTurnId,
          runOrdinal: turnInput.runOrdinal,
          failureItemOrdinal,
          failureItemId: failureItem.id,
          status: "failed",
          failure,
          threadDisposition: "reusable",
        });
      });

      const requestApproval = Effect.fn("CustomApiAdapterV2.requestApproval")(function* (
        call: CustomApiToolCall,
        sessionApprovalKey: string | null,
      ) {
        const requestKind = customApiApprovalKindForTool(call.name);
        const requestId = yield* idAllocator.allocate
          .runtimeRequest({
            driver: CUSTOM_API_DRIVER_KIND,
            providerTurnId,
            nativeRequestId: `${providerTurnId}:${call.id}`,
          })
          .pipe(Effect.orDie);
        const approvalNodeId = idAllocator.derive.approvalNode({ requestId });
        const approvalItemId = idAllocator.derive.approvalTurnItem({ requestId });
        const createdAt = yield* DateTime.now;
        const approvalDeferred = yield* Deferred.make<ProviderApprovalDecision>();

        const runtimeRequest: OrchestrationV2RuntimeRequest = {
          id: requestId,
          nodeId: approvalNodeId,
          providerTurnId,
          nativeRequestRef: providerRef(call.id),
          kind: requestKind,
          status: "pending",
          responseCapability: {
            type: "live",
            providerSessionId: openInput.providerSessionId,
            supportsFeedback: true,
          },
          createdAt,
          resolvedAt: null,
        };

        const approvalNode: OrchestrationV2ExecutionNode = {
          id: approvalNodeId,
          threadId,
          runId,
          parentNodeId: rootNodeId,
          rootNodeId,
          kind: "approval_request",
          status: "waiting",
          countsForRun: false,
          providerThreadId,
          providerTurnId,
          nativeItemRef: providerRef(call.id),
          runtimeRequestId: requestId,
          checkpointScopeId: null,
          startedAt: createdAt,
          completedAt: null,
        };

        const commandProgram =
          call.name === "run_command" && typeof call.arguments.command === "string"
            ? extractCustomApiCommandProgram(call.arguments.command)
            : null;
        const approvalOptions: Array<{
          readonly decision: ProviderApprovalDecision;
          readonly label: string;
        }> = [{ decision: "accept", label: "Allow once" }];
        if (sessionApprovalKey !== null) {
          approvalOptions.push({
            decision: "acceptForSession",
            label: commandProgram ? `Allow "${commandProgram}" for session` : "Allow for session",
          });
        }
        approvalOptions.push({ decision: "decline", label: "Decline" });

        const approvalItemOrdinal = nextItemOrdinal++;
        const approvalItem: Extract<
          OrchestrationV2TurnItem,
          { readonly type: "approval_request" }
        > = {
          id: approvalItemId,
          threadId,
          runId,
          nodeId: approvalNodeId,
          providerThreadId,
          providerTurnId,
          nativeItemRef: providerRef(call.id),
          parentItemId: null,
          ordinal: approvalItemOrdinal,
          status: "waiting",
          title: `Approval required: ${call.name}`,
          startedAt: createdAt,
          completedAt: null,
          updatedAt: createdAt,
          type: "approval_request",
          requestId,
          requestKind,
          prompt: formatCustomApiApprovalPrompt(call.name, call.arguments),
          options: approvalOptions,
        };

        if (activeTurn.abortController.signal.aborted) return "cancel";
        activeTurn.pendingApprovals.set(requestId, {
          requestId,
          deferred: approvalDeferred,
          runtimeRequest,
          turnItem: approvalItem,
          node: approvalNode,
        });

        yield* emit({
          type: "node.updated",
          driver: CUSTOM_API_DRIVER_KIND,
          node: approvalNode,
        });
        yield* emit({
          type: "runtime_request.updated",
          driver: CUSTOM_API_DRIVER_KIND,
          threadId,
          runtimeRequest,
        });
        yield* emit({
          type: "turn_item.updated",
          driver: CUSTOM_API_DRIVER_KIND,
          turnItem: approvalItem,
        });
        yield* updateSessionStatus("waiting");

        const decision = yield* Deferred.await(approvalDeferred);
        activeTurn.pendingApprovals.delete(requestId);

        const resolvedAt = yield* DateTime.now;
        const approved =
          decision === "accept" || decision === "acceptForSession" || decision === "acceptAlways";
        const requestStatus: OrchestrationV2RuntimeRequest["status"] =
          decision === "cancel" ? "cancelled" : "resolved";

        yield* emit({
          type: "runtime_request.updated",
          driver: CUSTOM_API_DRIVER_KIND,
          threadId,
          runtimeRequest: {
            ...runtimeRequest,
            status: requestStatus,
            decision,
            resolvedAt,
          },
        });
        yield* emit({
          type: "node.updated",
          driver: CUSTOM_API_DRIVER_KIND,
          node: {
            ...approvalNode,
            status: approved ? "completed" : "cancelled",
            completedAt: resolvedAt,
          },
        });
        yield* emit({
          type: "turn_item.updated",
          driver: CUSTOM_API_DRIVER_KIND,
          turnItem: {
            ...approvalItem,
            status: approved ? "completed" : "cancelled",
            completedAt: resolvedAt,
            updatedAt: resolvedAt,
          },
        });
        yield* updateSessionStatus("running");
        return decision;
      });

      const runOneModelRound = Effect.fn("CustomApiAdapterV2.runOneModelRound")(function* (
        roundIndex: number,
      ) {
        const deltas: CustomApiStreamDelta[] = [];
        let wake: (() => void) | null = null;
        let finished = false;
        let chatResult: CustomApiChatResult | null = null;
        let chatError: unknown = null;

        const notify = () => {
          const fn = wake;
          wake = null;
          fn?.();
        };

        const estimate = contextTokenEstimate(threadState.history);
        summarizeOlderCustomApiTools(threadState.history, estimate > contextWindow * 0.75 ? 4 : 12);
        const roundMessages: CustomApiChatMessage[] = [
          { role: "system", content: systemPrompt },
          ...threadState.history,
        ];

        const completion = streamCustomApiChat({
          protocol: options.protocol,
          baseUrl: effectiveBaseUrl,
          apiKey: options.apiKey,
          model,
          messages: roundMessages,
          tools: allToolDefinitions,
          reasoningEffort,
          signal: activeTurn.abortController.signal,
          fetchImpl: options.fetchImpl,
          dnsLookup: options.dnsLookup,
          onDelta: (delta) => {
            deltas.push(delta);
            notify();
          },
        }).then(
          (res) => {
            chatResult = res;
            finished = true;
            notify();
          },
          (err) => {
            chatError = err;
            finished = true;
            notify();
          },
        );

        const reasoningNativeId = `${providerTurnId}:r${roundIndex}:reasoning`;
        const messageNativeId = `${providerTurnId}:r${roundIndex}:assistant`;
        const reasoningItemId = idAllocator.derive.turnItemFromProviderItem({
          driver: CUSTOM_API_DRIVER_KIND,
          nativeItemId: reasoningNativeId,
        });
        const reasoningNodeId = idAllocator.derive.nodeFromProviderItem({
          driver: CUSTOM_API_DRIVER_KIND,
          nativeItemId: reasoningNativeId,
        });
        const assistantItemId = idAllocator.derive.turnItemFromProviderItem({
          driver: CUSTOM_API_DRIVER_KIND,
          nativeItemId: messageNativeId,
        });
        const assistantNodeId = idAllocator.derive.nodeFromProviderItem({
          driver: CUSTOM_API_DRIVER_KIND,
          nativeItemId: messageNativeId,
        });
        const assistantMessageId = idAllocator.derive.messageFromProviderItem({
          driver: CUSTOM_API_DRIVER_KIND,
          nativeItemId: messageNativeId,
        });

        let reasoningStartedAt: DateTime.Utc | null = null;
        let reasoningOrdinal: number | null = null;
        let reasoningText = "";

        let assistantStartedAt: DateTime.Utc | null = null;
        let assistantOrdinal: number | null = null;
        let assistantText = "";

        const publishReasoning = Effect.fn("CustomApiAdapterV2.publishReasoning")(function* (
          streaming: boolean,
          status: "running" | "completed" | "failed" | "interrupted",
        ) {
          const ts = yield* DateTime.now;
          reasoningStartedAt ??= ts;
          reasoningOrdinal ??= nextItemOrdinal++;
          yield* emit({
            type: "turn_item.updated",
            driver: CUSTOM_API_DRIVER_KIND,
            turnItem: {
              id: reasoningItemId,
              threadId,
              runId,
              nodeId: reasoningNodeId,
              providerThreadId,
              providerTurnId,
              nativeItemRef: providerRef(reasoningNativeId),
              parentItemId: null,
              ordinal: reasoningOrdinal,
              status,
              title: "Reasoning",
              startedAt: reasoningStartedAt,
              completedAt: streaming ? null : ts,
              updatedAt: ts,
              type: "reasoning",
              text: reasoningText,
              streaming,
            },
          });
        });

        const publishAssistant = Effect.fn("CustomApiAdapterV2.publishAssistant")(function* (
          streaming: boolean,
          status: "running" | "completed" | "failed" | "interrupted",
          phase?: "commentary" | "final_answer",
        ) {
          const ts = yield* DateTime.now;
          assistantStartedAt ??= ts;
          assistantOrdinal ??= nextItemOrdinal++;
          const convMessage: OrchestrationV2ConversationMessage = {
            id: assistantMessageId,
            threadId,
            runId,
            nodeId: assistantNodeId,
            role: "assistant",
            text: assistantText,
            attachments: [],
            streaming,
            createdBy: "agent",
            creationSource: "provider",
            createdAt: assistantStartedAt,
            updatedAt: ts,
          };
          const existingIdx = threadState.messages.findIndex((m) => m.id === assistantMessageId);
          if (existingIdx >= 0) {
            threadState.messages[existingIdx] = convMessage;
          } else {
            threadState.messages.push(convMessage);
          }
          yield* emit({
            type: "message.updated",
            driver: CUSTOM_API_DRIVER_KIND,
            message: convMessage,
          });
          yield* emit({
            type: "turn_item.updated",
            driver: CUSTOM_API_DRIVER_KIND,
            turnItem: {
              id: assistantItemId,
              threadId,
              runId,
              nodeId: assistantNodeId,
              providerThreadId,
              providerTurnId,
              nativeItemRef: providerRef(messageNativeId),
              parentItemId: null,
              ordinal: assistantOrdinal,
              status,
              title: null,
              startedAt: assistantStartedAt,
              completedAt: streaming ? null : ts,
              updatedAt: ts,
              type: "assistant_message",
              ...(phase ? { phase } : {}),
              messageId: assistantMessageId,
              text: assistantText,
              streaming,
            },
          });
        });

        for (;;) {
          if (deltas.length === 0) {
            if (finished) break;
            yield* Effect.promise(
              () =>
                new Promise<void>((resolve) => {
                  if (finished || deltas.length > 0) {
                    resolve();
                  } else {
                    wake = resolve;
                  }
                }),
            );
            continue;
          }
          if (!finished) {
            yield* Effect.promise(() => completion).pipe(
              Effect.timeoutOrElse({ duration: "64 millis", orElse: () => Effect.void }),
            );
          }
          const batch = deltas.splice(0, deltas.length);
          let sawReasoning = false;
          let sawText = false;
          for (const delta of batch) {
            if (delta.type === "reasoning") {
              reasoningText += delta.delta;
              sawReasoning = true;
            } else {
              assistantText += delta.delta;
              sawText = true;
            }
          }
          if (!finished && sawReasoning) {
            yield* publishReasoning(true, "running");
          }
          if (!finished && sawText) {
            yield* publishAssistant(true, "running");
          }
        }

        const finalStatus = activeTurn.interrupted
          ? "interrupted"
          : chatError !== null
            ? "failed"
            : "completed";
        if (reasoningText.length > 0) {
          yield* publishReasoning(false, finalStatus);
        }
        if (chatError !== null) {
          if (assistantText.length > 0) {
            yield* publishAssistant(false, finalStatus);
          }
          return { ok: false as const, cause: chatError };
        }
        const res = chatResult!;
        if (assistantText.length > 0) {
          yield* publishAssistant(
            false,
            finalStatus,
            res.toolCalls.length > 0 ? "commentary" : "final_answer",
          );
        }
        return { ok: true as const, result: res };
      });

      const maxRounds = Math.max(
        1,
        Math.min(MAX_TOOL_ROUNDS, Math.trunc(options.maxToolRounds ?? MAX_TOOL_ROUNDS)),
      );
      let finished = false;
      for (let round = 1; round <= maxRounds; round++) {
        if (activeTurn.interrupted || activeTurn.abortController.signal.aborted) {
          yield* settleInterrupted();
          return;
        }

        const roundOutcome = yield* runOneModelRound(round);
        roundUsage.push(roundOutcome.ok ? roundOutcome.result.usage : undefined);
        if (!roundOutcome.ok) {
          if (activeTurn.interrupted || activeTurn.abortController.signal.aborted) {
            yield* settleInterrupted();
            return;
          }
          yield* settleFailed(roundOutcome.cause);
          return;
        }

        const result = roundOutcome.result;
        if (result.usage) lastUsage = result.usage;
        if (result.model) reportedModel = result.model;

        if (result.toolCalls.length === 0) {
          finished = true;
          if (result.text.length > 0) {
            threadState.history.push({
              role: "assistant",
              content: result.text,
              ...(result.reasoning ? { reasoning: result.reasoning } : {}),
            });
          }
          break;
        }

        const assistantMessage: CustomApiChatMessage = {
          role: "assistant",
          content: result.text,
          ...(result.reasoning ? { reasoning: result.reasoning } : {}),
          toolCalls: result.toolCalls,
        };
        const toolResults: CustomApiChatMessage[] = [];
        const cancelledToolResult = {
          ok: false,
          output: "Tool call cancelled because the turn was stopped.",
        };

        for (let callIdx = 0; callIdx < result.toolCalls.length; callIdx++) {
          const call = result.toolCalls[callIdx]!;
          if (activeTurn.abortController.signal.aborted) break;

          const mcpTool = mcpByName.get(call.name);
          const sessionApprovalKey = customApiApprovalSessionKey(call.name, call.arguments);
          const needsApproval =
            requiresCustomApiToolApproval(call.name, runtimeMode, {
              readOnlyHint: mcpTool?.readOnlyHint,
            }) &&
            (sessionApprovalKey === null ||
              !threadState.sessionApprovedTools.has(sessionApprovalKey));

          if (needsApproval) {
            const decision = yield* requestApproval(call, sessionApprovalKey);
            if (activeTurn.abortController.signal.aborted) break;
            if (decision === "acceptForSession" || decision === "acceptAlways") {
              if (sessionApprovalKey !== null) {
                threadState.sessionApprovedTools.add(sessionApprovalKey);
              }
            } else if (decision !== "accept") {
              const deniedTs = yield* DateTime.now;
              const deniedNativeId = `${providerTurnId}:r${round}:tool:${callIdx}:${call.id}`;
              const deniedItemId = idAllocator.derive.turnItemFromProviderItem({
                driver: CUSTOM_API_DRIVER_KIND,
                nativeItemId: deniedNativeId,
              });
              const deniedNodeId = idAllocator.derive.nodeFromProviderItem({
                driver: CUSTOM_API_DRIVER_KIND,
                nativeItemId: deniedNativeId,
              });
              yield* emit({
                type: "turn_item.updated",
                driver: CUSTOM_API_DRIVER_KIND,
                turnItem: {
                  id: deniedItemId,
                  threadId,
                  runId,
                  nodeId: deniedNodeId,
                  providerThreadId,
                  providerTurnId,
                  nativeItemRef: providerRef(deniedNativeId),
                  parentItemId: null,
                  ordinal: nextItemOrdinal++,
                  status: "cancelled",
                  title: `${call.name} (declined)`,
                  startedAt: deniedTs,
                  completedAt: deniedTs,
                  updatedAt: deniedTs,
                  type: "dynamic_tool",
                  toolName: call.name,
                  input: call.arguments,
                  output: "Permission denied by user.",
                },
              });
              toolResults.push({
                role: "tool",
                toolCallId: call.id,
                toolName: call.name,
                content: `Permission denied by user for tool "${call.name}". Do not retry without asking the user.`,
              });
              continue;
            }
          }

          const toolNativeId = `${providerTurnId}:r${round}:tool:${callIdx}:${call.id}`;
          const toolItemId = idAllocator.derive.turnItemFromProviderItem({
            driver: CUSTOM_API_DRIVER_KIND,
            nativeItemId: toolNativeId,
          });
          const toolNodeId = idAllocator.derive.nodeFromProviderItem({
            driver: CUSTOM_API_DRIVER_KIND,
            nativeItemId: toolNativeId,
          });
          const toolOrdinal = nextItemOrdinal++;
          const toolStartedAt = yield* DateTime.now;

          const emitToolItem = (
            status: "running" | "completed" | "failed" | "interrupted",
            completedAt: DateTime.Utc | null,
            toolResult?: Awaited<ReturnType<typeof executeCustomApiBuiltinTool>>,
          ) => {
            const updatedAt = completedAt ?? toolStartedAt;
            if (call.name === "run_command") {
              const commandText =
                typeof call.arguments.command === "string" ? call.arguments.command : "";
              return emit({
                type: "turn_item.updated",
                driver: CUSTOM_API_DRIVER_KIND,
                turnItem: {
                  id: toolItemId,
                  threadId,
                  runId,
                  nodeId: toolNodeId,
                  providerThreadId,
                  providerTurnId,
                  nativeItemRef: providerRef(toolNativeId),
                  parentItemId: null,
                  ordinal: toolOrdinal,
                  status,
                  title: commandText || "Run command",
                  startedAt: toolStartedAt,
                  completedAt,
                  updatedAt,
                  type: "command_execution",
                  input: commandText,
                  ...(toolResult ? { output: toolResult.output } : {}),
                  ...(toolResult?.exitCode !== undefined ? { exitCode: toolResult.exitCode } : {}),
                  ...(toolResult && !toolResult.ok ? { outputIndicatesFailure: true } : {}),
                },
              });
            }
            if (call.name === "write_file" || call.name === "edit_file") {
              const fileName =
                toolResult?.filePath ??
                (typeof call.arguments.path === "string" && call.arguments.path.trim()
                  ? call.arguments.path.trim()
                  : "file");
              return emit({
                type: "turn_item.updated",
                driver: CUSTOM_API_DRIVER_KIND,
                turnItem: {
                  id: toolItemId,
                  threadId,
                  runId,
                  nodeId: toolNodeId,
                  providerThreadId,
                  providerTurnId,
                  nativeItemRef: providerRef(toolNativeId),
                  parentItemId: null,
                  ordinal: toolOrdinal,
                  status,
                  title: `${call.name}: ${fileName}`,
                  startedAt: toolStartedAt,
                  completedAt,
                  updatedAt,
                  type: "file_change",
                  fileName,
                  ...(toolResult?.additions !== undefined
                    ? { additions: toolResult.additions }
                    : {}),
                  ...(toolResult?.deletions !== undefined
                    ? { deletions: toolResult.deletions }
                    : {}),
                  changes: [
                    {
                      operation:
                        toolResult?.fileOperation ??
                        (call.name === "write_file" ? "create" : "edit"),
                      path: fileName,
                    },
                  ],
                },
              });
            }
            if (call.name === "search_files") {
              const pattern =
                typeof call.arguments.pattern === "string" ? call.arguments.pattern : "";
              return emit({
                type: "turn_item.updated",
                driver: CUSTOM_API_DRIVER_KIND,
                turnItem: {
                  id: toolItemId,
                  threadId,
                  runId,
                  nodeId: toolNodeId,
                  providerThreadId,
                  providerTurnId,
                  nativeItemRef: providerRef(toolNativeId),
                  parentItemId: null,
                  ordinal: toolOrdinal,
                  status,
                  title: pattern ? `Search: ${pattern}` : "Search files",
                  startedAt: toolStartedAt,
                  completedAt,
                  updatedAt,
                  type: "file_search",
                  ...(pattern ? { pattern } : {}),
                  ...(toolResult?.searchMatches ? { results: [...toolResult.searchMatches] } : {}),
                },
              });
            }
            return emit({
              type: "turn_item.updated",
              driver: CUSTOM_API_DRIVER_KIND,
              turnItem: {
                id: toolItemId,
                threadId,
                runId,
                nodeId: toolNodeId,
                providerThreadId,
                providerTurnId,
                nativeItemRef: providerRef(toolNativeId),
                parentItemId: null,
                ordinal: toolOrdinal,
                status,
                title: call.name,
                startedAt: toolStartedAt,
                completedAt,
                updatedAt,
                type: "dynamic_tool",
                toolName: call.name,
                input: call.arguments,
                ...(toolResult ? { output: toolResult.output } : {}),
              },
            });
          };

          yield* emitToolItem("running", null);
          const signal = activeTurn.abortController.signal;
          if (signal.aborted) {
            yield* emitToolItem("interrupted", yield* DateTime.now, cancelledToolResult);
            break;
          }

          const cmdChunks: string[] = [];
          let cmdWake: (() => void) | null = null;
          let toolDone = false;
          let toolInterrupted = false;
          let toolOutcome: Awaited<ReturnType<typeof executeCustomApiBuiltinTool>> = {
            ok: false,
            output: "Tool execution did not complete.",
          };
          const notifyCmd = () => {
            const fn = cmdWake;
            cmdWake = null;
            fn?.();
          };

          const toolPromise =
            isThreadMcpToolName(call.name) && mcpSession && mcpTool
              ? callThreadMcpTool(
                  mcpSession,
                  mcpTool.mcpName,
                  call.arguments,
                  signal,
                  options.fetchImpl,
                )
              : executeCustomApiBuiltinTool(call.name, call.arguments, {
                  cwd,
                  extraRoots,
                  env: options.environment,
                  signal,
                  onCommandOutputDelta: (chunk) => {
                    cmdChunks.push(chunk);
                    notifyCmd();
                  },
                });

          void toolPromise.then(
            (res) => {
              toolInterrupted = signal.aborted && !res.ok;
              toolOutcome = toolInterrupted ? cancelledToolResult : res;
              toolDone = true;
              notifyCmd();
            },
            (err) => {
              toolInterrupted = signal.aborted;
              toolOutcome = toolInterrupted
                ? cancelledToolResult
                : { ok: false, output: err instanceof Error ? err.message : String(err) };
              toolDone = true;
              notifyCmd();
            },
          );

          for (;;) {
            if (cmdChunks.length === 0) {
              if (toolDone) break;
              yield* Effect.promise(
                () =>
                  new Promise<void>((resolve) => {
                    if (toolDone || cmdChunks.length > 0) {
                      resolve();
                    } else {
                      cmdWake = resolve;
                    }
                  }),
              );
              continue;
            }
            const joined = cmdChunks.splice(0, cmdChunks.length).join("");
            if (call.name === "run_command" && joined.length > 0) {
              yield* emit({
                type: "command_output.delta",
                driver: CUSTOM_API_DRIVER_KIND,
                threadId,
                itemId: toolItemId,
                chunk: joined,
              });
            }
          }

          const toolFinishedAt = yield* DateTime.now;
          const toolStatus = toolInterrupted
            ? "interrupted"
            : toolOutcome.ok
              ? "completed"
              : "failed";
          yield* emitToolItem(toolStatus, toolFinishedAt, toolOutcome);

          toolResults.push({
            role: "tool",
            toolCallId: call.id,
            toolName: call.name,
            content: toolOutcome.output,
          });
        }
        // Strict providers require one result for every call before the next message.
        for (const call of result.toolCalls.slice(toolResults.length)) {
          toolResults.push({
            role: "tool",
            toolCallId: call.id,
            toolName: call.name,
            content: cancelledToolResult.output,
          });
        }
        threadState.history.push(assistantMessage, ...toolResults);
      }

      if (activeTurn.interrupted || activeTurn.abortController.signal.aborted) {
        yield* settleInterrupted();
        return;
      }

      if (!finished) {
        // Keep every completed tool result in history; retrying the turn could
        // replay a side effect. Only a response without tool calls is final.
        yield* settleFailed(
          new CustomApiClientError({
            code: "tool_round_limit",
            message: `已达到 ${maxRounds} 轮工具调用上限，已保留执行结果，但尚未生成最终答复。`,
            retryable: false,
          }),
        );
        return;
      }
      const completedAt = yield* DateTime.now;
      const finalTurn: OrchestrationV2ProviderTurn = {
        ...providerTurnBase,
        status: "completed",
        completedAt,
        ...tokenStats(completedAt),
        ...(reportedModel ? { model: reportedModel } : {}),
      };
      yield* emit({
        type: "provider_turn.updated",
        driver: CUSTOM_API_DRIVER_KIND,
        threadId,
        providerTurn: finalTurn,
      });
      threadState.providerThread = {
        ...threadState.providerThread,
        status: "idle",
        contextUsage: {
          usedTokens:
            lastUsage?.inputTokens !== undefined
              ? lastUsage.inputTokens + (lastUsage.outputTokens ?? 0)
              : contextTokenEstimate([
                  { role: "system", content: systemPrompt },
                  ...threadState.history,
                ]),
          maxTokens: contextWindow,
        },
        lastRunOrdinal: turnInput.runOrdinal,
        firstRunOrdinal: threadState.providerThread.firstRunOrdinal ?? turnInput.runOrdinal,
        updatedAt: completedAt,
      };
      yield* emit({
        type: "provider_thread.updated",
        driver: CUSTOM_API_DRIVER_KIND,
        providerThread: threadState.providerThread,
      });
      yield* updateSessionStatus("ready", { lastError: null });
      clearActiveTurn();
      yield* emit({
        type: "turn.terminal",
        driver: CUSTOM_API_DRIVER_KIND,
        providerThreadId,
        providerTurnId,
        runOrdinal: turnInput.runOrdinal,
        status: "completed",
        failure: null,
        threadDisposition: "reusable",
      });
    });

    const startTurn: ProviderAdapter.ProviderAdapterV2SessionRuntime["startTurn"] = Effect.fn(
      "CustomApiAdapterV2.startTurn",
    )(function* (turnInput) {
      const threadState = yield* getOrCreateThreadState(
        turnInput.threadId,
        turnInput.providerThread,
        turnInput.modelSelection,
      );
      if (threadState.activeTurn !== null) {
        return yield* new ProviderAdapter.ProviderAdapterTurnStartError({
          driver: CUSTOM_API_DRIVER_KIND,
          threadId: turnInput.threadId,
          providerThreadId: threadState.providerThread.id,
          runId: turnInput.runId,
          refusedBeforePrompt: true,
          cause: new ProviderAdapter.ProviderAdapterProtocolError({
            driver: CUSTOM_API_DRIVER_KIND,
            detail: "A turn is already active on this custom API thread.",
            reason: "previous_turn_active",
          }),
        });
      }

      const nativeTurnId = `${threadState.providerThread.id}:turn:${++threadState.turnCounter}`;
      const providerTurnId = idAllocator.derive.providerTurn({
        driver: CUSTOM_API_DRIVER_KIND,
        nativeTurnId,
      });
      const startedAt = yield* DateTime.now;
      const providerTurnBase: OrchestrationV2ProviderTurn = {
        id: providerTurnId,
        providerThreadId: threadState.providerThread.id,
        nodeId: turnInput.rootNodeId,
        runAttemptId: turnInput.attemptId,
        nativeTurnRef: providerRef(nativeTurnId),
        ordinal: turnInput.providerTurnOrdinal,
        status: "running",
        startedAt,
        completedAt: null,
        model: turnInput.modelSelection.model,
      };

      const activeTurn: ActiveTurnState = {
        providerTurnId,
        // @effect-diagnostics-next-line abortControllerInEffect:off -- Bridges Effect turn interruption into raw fetch and child_process AbortSignal cancellation.
        abortController: new AbortController(),
        pendingApprovals: new Map(),
        interrupted: false,
        fiber: null,
      };
      threadState.activeTurn = activeTurn;

      threadState.providerThread = {
        ...threadState.providerThread,
        status: "active",
        updatedAt: startedAt,
      };
      yield* updateSessionStatus("running", { model: turnInput.modelSelection.model });
      yield* emit({
        type: "provider_thread.updated",
        driver: CUSTOM_API_DRIVER_KIND,
        providerThread: threadState.providerThread,
      });
      yield* emit({
        type: "provider_turn.updated",
        driver: CUSTOM_API_DRIVER_KIND,
        threadId: turnInput.threadId,
        providerTurn: providerTurnBase,
      });

      const fiber = yield* executeTurnLoop(
        threadState,
        turnInput,
        activeTurn,
        providerTurnBase,
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (threadState.activeTurn === activeTurn) {
              threadState.activeTurn = null;
            }
          }),
        ),
        Effect.forkIn(scope),
      );
      activeTurn.fiber = fiber;
    });

    const interruptTurn: ProviderAdapter.ProviderAdapterV2SessionRuntime["interruptTurn"] =
      Effect.fn("CustomApiAdapterV2.interruptTurn")(function* (input) {
        const threadState = threads.get(input.providerThread.id);
        const activeTurn = threadState?.activeTurn;
        if (!activeTurn || activeTurn.providerTurnId !== input.providerTurnId) {
          return;
        }
        activeTurn.interrupted = true;
        activeTurn.abortController.abort();
        yield* cancelPendingApprovals(activeTurn);
      });

    const respondToRuntimeRequest: ProviderAdapter.ProviderAdapterV2SessionRuntime["respondToRuntimeRequest"] =
      Effect.fn("CustomApiAdapterV2.respondToRuntimeRequest")(function* (input) {
        for (const thread of threads.values()) {
          const pending = thread.activeTurn?.pendingApprovals.get(input.requestId);
          if (pending) {
            yield* Deferred.succeed(pending.deferred, input.decision ?? "decline");
            return;
          }
        }
        return yield* new ProviderAdapter.ProviderAdapterRuntimeRequestResponseError({
          driver: CUSTOM_API_DRIVER_KIND,
          requestId: input.requestId,
        });
      });

    const readThreadSnapshot: ProviderAdapter.ProviderAdapterV2SessionRuntime["readThreadSnapshot"] =
      Effect.fn("CustomApiAdapterV2.readThreadSnapshot")(function* (input) {
        const threadState = yield* getOrCreateThreadState(
          input.providerThread.appThreadId ?? openInput.threadId,
          input.providerThread,
        );
        const runtimeRequests = threadState.activeTurn
          ? [...threadState.activeTurn.pendingApprovals.values()].map(
              (entry) => entry.runtimeRequest,
            )
          : [];
        return {
          providerThread: threadState.providerThread,
          messages: [...threadState.messages],
          reasoningMessageIds: [...threadState.reasoningMessageIds],
          runtimeRequests,
        };
      });

    const steerTurn: ProviderAdapter.ProviderAdapterV2SessionRuntime["steerTurn"] = (input) =>
      Effect.fail(
        new ProviderAdapter.ProviderAdapterSteerRunUnsupportedError({
          driver: CUSTOM_API_DRIVER_KIND,
          providerThreadId: input.providerThread.id,
        }),
      );

    const rollbackThread: ProviderAdapter.ProviderAdapterV2SessionRuntime["rollbackThread"] = (
      input,
    ) =>
      Effect.fail(
        new ProviderAdapter.ProviderAdapterRollbackThreadError({
          driver: CUSTOM_API_DRIVER_KIND,
          providerThreadId: input.providerThread.id,
          checkpointId: input.target.checkpointId,
        }),
      );

    const forkThread: ProviderAdapter.ProviderAdapterV2SessionRuntime["forkThread"] = (input) =>
      Effect.fail(
        new ProviderAdapter.ProviderAdapterForkThreadError({
          driver: CUSTOM_API_DRIVER_KIND,
          providerThreadId: input.sourceProviderThread.id,
        }),
      );

    const subscribeEvents: Effect.Effect<ProviderAdapter.ProviderAdapterV2EventSubscription> =
      Effect.gen(function* () {
        const subScope = yield* Scope.make();
        const subscription = yield* PubSub.subscribe(eventsPubSub).pipe(
          Effect.provideService(Scope.Scope, subScope),
        );
        return {
          events: Stream.fromSubscription(subscription),
          close: Scope.close(subScope, { _tag: "Success", value: undefined } as never).pipe(
            Effect.ignore,
          ),
        };
      });

    return {
      instanceId: options.instanceId,
      driver: CUSTOM_API_DRIVER_KIND,
      providerSessionId: openInput.providerSessionId,
      providerSession,
      canResumeAfterRestart: true,
      events: Stream.fromPubSub(eventsPubSub),
      subscribeEvents,
      ensureThread,
      resumeThread,
      injectHistory,
      startTurn,
      steerTurn,
      interruptTurn,
      respondToRuntimeRequest,
      readThreadSnapshot,
      rollbackThread,
      forkThread,
    } satisfies ProviderAdapter.ProviderAdapterV2SessionRuntime;
  });

  return ProviderAdapter.ProviderAdapterV2.of({
    instanceId: options.instanceId,
    driver: CUSTOM_API_DRIVER_KIND,
    getCapabilities: Effect.fn("CustomApiAdapterV2.getCapabilities")(() =>
      Effect.succeed(CustomApiProviderCapabilitiesV2),
    ),
    planSelectionTransition: Effect.fn("CustomApiAdapterV2.planSelectionTransition")(() =>
      Effect.succeed(turnScopedSelectionTransition()),
    ),
    openSession,
  });
});
