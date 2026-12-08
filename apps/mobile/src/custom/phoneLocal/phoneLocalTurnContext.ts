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

export function buildConversationHistory(
  state: ThreadRuntimeState,
  latestMessageId: MessageId,
  activeRunId: RunId,
  protocol: PhoneLocalProviderProtocol,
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
  const history: LocalChatMessage[] = [];

  for (let index = 0; index < state.messages.length; index += 1) {
    const message = state.messages[index]!;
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

      if (message.runId !== null && message.runId !== activeRunId) {
        const runItems = turnItemsByRun.get(message.runId);
        if (runItems && runItems.length > 0) {
          emittedRunIds.add(message.runId);
          const reasoningText = runItems
            .filter(
              (item): item is Extract<OrchestrationV2TurnItem, { type: "reasoning" }> =>
                item.type === "reasoning",
            )
            .map((item) => item.text)
            .join("");
          const toolItems = runItems.filter(
            (item): item is Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }> =>
              item.type === "dynamic_tool" &&
              (item.status === "completed" || item.status === "failed"),
          );
          const assistantText = runItems
            .filter(
              (item): item is Extract<OrchestrationV2TurnItem, { type: "assistant_message" }> =>
                item.type === "assistant_message",
            )
            .map((item) => item.text)
            .join("\n")
            .trim();

          if (toolItems.length > 0) {
            if (protocol === "gemini") {
              // Prior turns persisted in SQLite lack Gemini thoughtSignature; fold tool context into text.
              const summaryLines = toolItems.map(
                (tool) =>
                  `[Tool ${tool.toolName} (${tool.status})]: ${serializeToolOutputForHistory(tool.output).slice(0, 600)}`,
              );
              const combined = [summaryLines.join("\n"), assistantText]
                .filter(Boolean)
                .join("\n\n");
              if (combined.length > 0) {
                history.push({ role: "assistant", content: combined });
              }
            } else {
              const toolCalls: LocalChatToolCall[] = toolItems.map((tool) => ({
                id: tool.id,
                name: tool.toolName ?? tool.title ?? "unknown_tool",
                arguments: asToolArgumentsRecord(tool.input),
              }));
              history.push({
                role: "assistant",
                content: "",
                ...(reasoningText.length > 0 ? { reasoning: reasoningText } : {}),
                toolCalls,
              });
              for (const tool of toolItems) {
                history.push({
                  role: "tool",
                  toolCallId: tool.id,
                  toolName: tool.toolName ?? tool.title ?? "unknown_tool",
                  content: serializeToolOutputForHistory(tool.output),
                });
              }
              const hasLaterMessage = index < state.messages.length - 1;
              if (assistantText.length > 0 || hasLaterMessage) {
                history.push({
                  role: "assistant",
                  content: assistantText || "[Tool execution completed]",
                });
              }
            }
          } else if (assistantText.length > 0) {
            history.push({
              role: "assistant",
              content: assistantText,
              ...(reasoningText.length > 0 ? { reasoning: reasoningText } : {}),
            });
          }
        }
      }
    } else if (message.role === "assistant") {
      if (message.runId !== null && emittedRunIds.has(message.runId)) {
        continue;
      }
      if (message.text.trim().length > 0) {
        history.push({ role: "assistant", content: message.text });
      }
    }
  }
  return { ok: true, history };
}
