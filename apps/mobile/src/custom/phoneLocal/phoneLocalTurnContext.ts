import {
  type ChatAttachment,
  type MessageId,
  type ModelSelection,
  type OrchestrationV2TurnItem,
  type PhoneLocalProviderProtocol,
  type RunId,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import {
  getLocalAttachment,
  isSupportedLocalImageAttachment,
  isSupportedLocalTextAttachment,
} from "./phoneLocalAttachments";
import { getLocalProvidersSnapshot, type LocalProviderRecord } from "./phoneLocalDb";
import {
  FALLBACK_INSTANCE_ID,
  FALLBACK_MODEL_SLUG,
  toLocalProviderInstanceId,
  type ThreadRuntimeState,
} from "./phoneLocalProjection";
import type {
  LocalChatAttachmentPart,
  LocalChatMessage,
  LocalChatToolCall,
} from "./phoneLocalProviderClient";

export type ProviderResolution =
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

function asToolArgumentsRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function serializeToolOutputForHistory(output: unknown): string {
  const serialized = JSON.stringify(output ?? { ok: true });
  return serialized.length > 24_000 ? `${serialized.slice(0, 24_000)}…` : serialized;
}

export const DEFAULT_CONVERSATION_HISTORY_CHAR_BUDGET = 120_000;
const IMAGE_ATTACHMENT_BUDGET_CHARS = 2_000;

interface ReconstructedRunRound {
  readonly reasoning: string;
  readonly text: string;
  readonly tools: ReadonlyArray<Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>>;
}

interface AtomicHistoryGroup {
  readonly messages: ReadonlyArray<LocalChatMessage>;
  readonly chars: number;
}

interface HistoryTurnBlock {
  readonly userMessage: Extract<LocalChatMessage, { role: "user" }> | null;
  readonly userChars: number;
  readonly responseGroups: ReadonlyArray<AtomicHistoryGroup>;
  readonly totalChars: number;
  readonly isLatest: boolean;
}

function estimateChatMessageChars(msg: LocalChatMessage): number {
  if (msg.role === "user") {
    let total = msg.content.length;
    for (const att of msg.attachments ?? []) {
      total +=
        att.kind === "text"
          ? att.name.length + att.text.length + 24
          : IMAGE_ATTACHMENT_BUDGET_CHARS;
    }
    return total;
  }
  if (msg.role === "tool") {
    return msg.toolName.length + msg.content.length + 16;
  }
  let total = msg.content.length + (msg.reasoning?.length ?? 0);
  for (const call of msg.toolCalls ?? []) {
    total += call.name.length + JSON.stringify(call.arguments).length + 16;
  }
  return total;
}

function makeAtomicGroup(messages: ReadonlyArray<LocalChatMessage>): AtomicHistoryGroup {
  let chars = 0;
  for (const entry of messages) {
    chars += estimateChatMessageChars(entry);
  }
  return { messages, chars };
}

function groupRunItemsIntoRounds(
  runItems: ReadonlyArray<OrchestrationV2TurnItem>,
): ReadonlyArray<ReconstructedRunRound> {
  const sorted = [...runItems].sort((left, right) => left.ordinal - right.ordinal);
  const rounds: ReconstructedRunRound[] = [];
  let reasoningParts: string[] = [];
  let textParts: string[] = [];
  let tools: Array<Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>> = [];
  let seenTool = false;

  const flushRound = () => {
    const reasoning = reasoningParts.join("");
    const text = textParts.join("\n").trim();
    if (reasoning.length > 0 || text.length > 0 || tools.length > 0) {
      rounds.push({ reasoning, text, tools });
    }
    reasoningParts = [];
    textParts = [];
    tools = [];
    seenTool = false;
  };

  for (const item of sorted) {
    if (item.type === "reasoning") {
      if (seenTool) flushRound();
      if (item.text.length > 0) reasoningParts.push(item.text);
    } else if (item.type === "assistant_message") {
      if (seenTool) flushRound();
      if (item.text.length > 0) textParts.push(item.text);
    } else if (item.type === "dynamic_tool") {
      seenTool = true;
      if (item.status === "completed" || item.status === "failed") {
        tools.push(item);
      }
    }
  }
  flushRound();
  return rounds;
}

function buildResponseGroupsForRun(
  runItems: ReadonlyArray<OrchestrationV2TurnItem>,
  protocol: PhoneLocalProviderProtocol,
  hasLaterTurnMessage: boolean,
): ReadonlyArray<AtomicHistoryGroup> {
  const rounds = groupRunItemsIntoRounds(runItems);
  if (rounds.length === 0) return [];

  if (protocol === "gemini") {
    // Prior turns persisted in SQLite lack Gemini thoughtSignature; fold multi-round tool context in order.
    const sections: string[] = [];
    for (const round of rounds) {
      if (round.text.length > 0) {
        sections.push(round.text);
      }
      if (round.tools.length > 0) {
        const lines = round.tools.map(
          (tool) =>
            `[Tool ${tool.toolName ?? tool.title ?? "unknown_tool"} (${tool.status})]: ${serializeToolOutputForHistory(tool.output).slice(0, 600)}`,
        );
        sections.push(lines.join("\n"));
      }
    }
    const combined = sections.join("\n\n").trim();
    return combined.length > 0 ? [makeAtomicGroup([{ role: "assistant", content: combined }])] : [];
  }

  const groups: AtomicHistoryGroup[] = [];
  let lastGroupEndedWithTool = false;

  for (const round of rounds) {
    if (round.tools.length > 0) {
      const toolCalls: LocalChatToolCall[] = round.tools.map((tool) => ({
        id: tool.id,
        name: tool.toolName ?? tool.title ?? "unknown_tool",
        arguments: asToolArgumentsRecord(tool.input),
      }));
      const pairMessages: LocalChatMessage[] = [
        {
          role: "assistant",
          content: round.text,
          ...(round.reasoning.length > 0 ? { reasoning: round.reasoning } : {}),
          toolCalls,
        },
        ...round.tools.map((tool): LocalChatMessage => ({
          role: "tool",
          toolCallId: tool.id,
          toolName: tool.toolName ?? tool.title ?? "unknown_tool",
          content: serializeToolOutputForHistory(tool.output),
        })),
      ];
      groups.push(makeAtomicGroup(pairMessages));
      lastGroupEndedWithTool = true;
    } else if (round.text.length > 0) {
      groups.push(
        makeAtomicGroup([
          {
            role: "assistant",
            content: round.text,
            ...(round.reasoning.length > 0 ? { reasoning: round.reasoning } : {}),
          },
        ]),
      );
      lastGroupEndedWithTool = false;
    }
  }

  if (lastGroupEndedWithTool && hasLaterTurnMessage) {
    groups.push(
      makeAtomicGroup([
        {
          role: "assistant",
          content: "[Tool execution completed]",
        },
      ]),
    );
  }

  return groups;
}

function trimTurnBlocksToBudget(
  blocks: ReadonlyArray<HistoryTurnBlock>,
  maxHistoryChars: number,
): ReadonlyArray<LocalChatMessage> {
  const budget = Math.max(0, Math.floor(maxHistoryChars));
  const selectedReversed: Array<ReadonlyArray<LocalChatMessage>> = [];
  let usedChars = 0;

  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index]!;
    if (block.isLatest) {
      const latestMessages: LocalChatMessage[] = [];
      if (block.userMessage) latestMessages.push(block.userMessage);
      for (const group of block.responseGroups) {
        latestMessages.push(...group.messages);
      }
      selectedReversed.push(latestMessages);
      usedChars += block.totalChars;
      continue;
    }

    const remaining = budget - usedChars;
    if (remaining <= 0) break;

    if (block.totalChars <= remaining) {
      const fullMessages: LocalChatMessage[] = [];
      if (block.userMessage) fullMessages.push(block.userMessage);
      for (const group of block.responseGroups) {
        fullMessages.push(...group.messages);
      }
      selectedReversed.push(fullMessages);
      usedChars += block.totalChars;
      continue;
    }

    // If a single recent turn exceeds remaining budget, keep its user prompt plus as many
    // of its newest complete tool-call pairs / assistant replies as fit.
    if (block.userMessage && block.userChars <= remaining && block.responseGroups.length > 0) {
      let groupRemaining = remaining - block.userChars;
      const keptGroupsReversed: AtomicHistoryGroup[] = [];
      for (let gIdx = block.responseGroups.length - 1; gIdx >= 0; gIdx -= 1) {
        const group = block.responseGroups[gIdx]!;
        if (group.chars <= groupRemaining) {
          keptGroupsReversed.push(group);
          groupRemaining -= group.chars;
        } else {
          break;
        }
      }
      if (keptGroupsReversed.length > 0) {
        const partialMessages: LocalChatMessage[] = [block.userMessage];
        for (let kIdx = keptGroupsReversed.length - 1; kIdx >= 0; kIdx -= 1) {
          partialMessages.push(...keptGroupsReversed[kIdx]!.messages);
        }
        if (partialMessages.at(-1)?.role === "tool") {
          partialMessages.push({
            role: "assistant",
            content: "[Tool execution completed]",
          });
        }
        selectedReversed.push(partialMessages);
        usedChars += remaining - groupRemaining;
      }
    }
    break;
  }

  const out: LocalChatMessage[] = [];
  for (let index = selectedReversed.length - 1; index >= 0; index -= 1) {
    out.push(...selectedReversed[index]!);
  }
  while (out.length > 1 && out[0]!.role !== "user") {
    out.shift();
  }
  return out;
}

export function buildConversationHistory(
  state: ThreadRuntimeState,
  latestMessageId: MessageId,
  activeRunId: RunId,
  protocol: PhoneLocalProviderProtocol,
  options?: {
    readonly maxHistoryChars?: number | undefined;
  },
):
  | { readonly ok: true; readonly history: ReadonlyArray<LocalChatMessage> }
  | { readonly ok: false; readonly errorMessage: string } {
  const turnItemsByRun = new Map<RunId, OrchestrationV2TurnItem[]>();
  for (const item of state.turnItems) {
    if (item.runId === null || item.runId === activeRunId) continue;
    const list = turnItemsByRun.get(item.runId) ?? [];
    list.push(item);
    turnItemsByRun.set(item.runId, list);
  }

  const emittedRunIds = new Set<RunId>();
  const blocks: HistoryTurnBlock[] = [];

  for (let index = 0; index < state.messages.length; index += 1) {
    const message = state.messages[index]!;
    if (message.role === "user") {
      const strict = message.id === latestMessageId;
      const resolved = resolveUserAttachments(message.attachments, strict);
      if (!resolved.ok) {
        return resolved;
      }
      const userMessage: Extract<LocalChatMessage, { role: "user" }> = {
        role: "user",
        content: message.text,
        ...(resolved.parts.length > 0 ? { attachments: resolved.parts } : {}),
      };
      const userChars = estimateChatMessageChars(userMessage);
      let responseGroups: ReadonlyArray<AtomicHistoryGroup> = [];

      if (message.runId !== null && message.runId !== activeRunId) {
        const runItems = turnItemsByRun.get(message.runId);
        if (runItems && runItems.length > 0) {
          emittedRunIds.add(message.runId);
          const hasLaterTurnMessage = state.messages
            .slice(index + 1)
            .some((candidate) => candidate.runId !== message.runId);
          responseGroups = buildResponseGroupsForRun(runItems, protocol, hasLaterTurnMessage);
        }
      }

      const responseChars = responseGroups.reduce((sum, group) => sum + group.chars, 0);
      blocks.push({
        userMessage,
        userChars,
        responseGroups,
        totalChars: userChars + responseChars,
        isLatest: strict || message.runId === activeRunId,
      });
    } else if (message.role === "assistant") {
      if (message.runId !== null && emittedRunIds.has(message.runId)) {
        continue;
      }
      if (message.text.trim().length > 0) {
        const group = makeAtomicGroup([{ role: "assistant", content: message.text }]);
        const prev = blocks.at(-1);
        if (prev && !prev.isLatest && prev.responseGroups.length === 0) {
          blocks[blocks.length - 1] = {
            ...prev,
            responseGroups: [group],
            totalChars: prev.totalChars + group.chars,
          };
        } else {
          blocks.push({
            userMessage: null,
            userChars: 0,
            responseGroups: [group],
            totalChars: group.chars,
            isLatest: false,
          });
        }
      }
    }
  }

  const maxHistoryChars = options?.maxHistoryChars ?? DEFAULT_CONVERSATION_HISTORY_CHAR_BUDGET;
  return {
    ok: true,
    history: trimTurnBlocksToBudget(blocks, maxHistoryChars),
  };
}
