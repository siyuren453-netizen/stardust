import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";

export interface LocalChatToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: Record<string, unknown>;
  readonly argumentError?: string | undefined;
  readonly rawArguments?: string | undefined;
}

export type ParsedToolCallArguments =
  | { readonly ok: true; readonly value: Record<string, unknown> }
  | { readonly ok: false; readonly error: string; readonly raw: string };

export function parseToolCallArguments(raw: string): ParsedToolCallArguments {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: true, value: {} };
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { ok: true, value: parsed as Record<string, unknown> };
    }
    return {
      ok: false,
      error: m(msg("Tool call arguments must be a valid JSON object.")),
      raw: trimmed,
    };
  } catch (error) {
    return {
      ok: false,
      error: m(
        msg("Invalid or incomplete JSON tool arguments: {reason}", {
          reason: error instanceof Error ? error.message : String(error),
        }),
      ),
      raw: trimmed,
    };
  }
}

export type LocalChatAttachmentPart =
  | {
      readonly kind: "image";
      readonly name: string;
      readonly mimeType: string;
      readonly dataUrl: string;
    }
  | {
      readonly kind: "text";
      readonly name: string;
      readonly mimeType: string;
      readonly text: string;
    };

export type LocalChatMessage =
  | {
      readonly role: "user";
      readonly content: string;
      readonly attachments?: ReadonlyArray<LocalChatAttachmentPart> | undefined;
    }
  | {
      readonly role: "assistant";
      readonly content: string;
      readonly reasoning?: string | undefined;
      readonly preserveEmptyReasoning?: boolean | undefined;
      readonly toolCalls?: ReadonlyArray<LocalChatToolCall> | undefined;
      readonly rawGeminiParts?: ReadonlyArray<Record<string, unknown>> | undefined;
      readonly rawAnthropicThinkingBlocks?: ReadonlyArray<Record<string, unknown>> | undefined;
    }
  | {
      readonly role: "tool";
      readonly toolCallId: string;
      readonly toolName: string;
      readonly content: string;
    };

export function safeJsonParseObject(raw: string): Record<string, unknown> {
  if (!raw || raw.trim().length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { value: parsed };
  } catch {
    return { raw };
  }
}

function splitDataUrl(
  dataUrl: string,
  fallbackMimeType: string,
): {
  readonly mimeType: string;
  readonly base64: string;
} {
  const match = /^data:([^;,]+);base64,([\s\S]+)$/iu.exec(dataUrl.trim());
  if (match?.[1] && match[2]) {
    return { mimeType: match[1].trim(), base64: match[2].trim() };
  }
  const commaIdx = dataUrl.indexOf(",");
  return {
    mimeType: fallbackMimeType,
    base64: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1).trim() : dataUrl.trim(),
  };
}

function formatTextAttachmentBlock(name: string, text: string): string {
  return `[Attached file: ${name}]\n${text}`;
}

export function buildOpenAiMessages(
  systemPrompt: string,
  messages: ReadonlyArray<LocalChatMessage>,
): ReadonlyArray<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [{ role: "system", content: systemPrompt }];
  for (const msg of messages) {
    if (msg.role === "user") {
      const attachments = msg.attachments ?? [];
      if (attachments.length === 0) {
        out.push({ role: "user", content: msg.content });
      } else {
        const parts: Array<Record<string, unknown>> = [];
        const textChunks: string[] = [];
        if (msg.content.trim().length > 0) textChunks.push(msg.content);
        for (const att of attachments) {
          if (att.kind === "text") {
            textChunks.push(formatTextAttachmentBlock(att.name, att.text));
          }
        }
        if (textChunks.length > 0) {
          parts.push({ type: "text", text: textChunks.join("\n\n") });
        }
        for (const att of attachments) {
          if (att.kind === "image") {
            parts.push({
              type: "image_url",
              image_url: { url: att.dataUrl },
            });
          }
        }
        out.push({ role: "user", content: parts.length > 0 ? parts : msg.content });
      }
    } else if (msg.role === "assistant") {
      const entry: Record<string, unknown> = {
        role: "assistant",
        content: msg.content || null,
      };
      if (
        typeof msg.reasoning === "string" &&
        (msg.reasoning.length > 0 || msg.preserveEmptyReasoning === true)
      ) {
        entry.reasoning_content = msg.reasoning;
      }
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        entry.tool_calls = msg.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: JSON.stringify(call.arguments) },
        }));
      }
      out.push(entry);
    } else {
      out.push({
        role: "tool",
        tool_call_id: msg.toolCallId,
        name: msg.toolName,
        content: msg.content,
      });
    }
  }
  return out;
}

export function buildAnthropicMessages(
  messages: ReadonlyArray<LocalChatMessage>,
): ReadonlyArray<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const msg of messages) {
    if (msg.role === "user") {
      const attachments = msg.attachments ?? [];
      if (attachments.length === 0) {
        out.push({ role: "user", content: msg.content });
      } else {
        const blocks: Array<Record<string, unknown>> = [];
        for (const att of attachments) {
          if (att.kind === "image") {
            const { mimeType, base64 } = splitDataUrl(att.dataUrl, att.mimeType);
            blocks.push({
              type: "image",
              source: { type: "base64", media_type: mimeType, data: base64 },
            });
          } else {
            blocks.push({ type: "text", text: formatTextAttachmentBlock(att.name, att.text) });
          }
        }
        if (msg.content.trim().length > 0 || blocks.length === 0) {
          blocks.push({ type: "text", text: msg.content });
        }
        out.push({ role: "user", content: blocks });
      }
    } else if (msg.role === "assistant") {
      const blocks: Array<Record<string, unknown>> = [];
      for (const thinkingBlock of msg.rawAnthropicThinkingBlocks ?? []) {
        blocks.push(thinkingBlock);
      }
      if (msg.content) {
        blocks.push({ type: "text", text: msg.content });
      }
      for (const call of msg.toolCalls ?? []) {
        blocks.push({
          type: "tool_use",
          id: call.id,
          name: call.name,
          input: call.arguments,
        });
      }
      out.push({ role: "assistant", content: blocks.length > 0 ? blocks : "" });
    } else {
      const toolResultBlock = {
        type: "tool_result",
        tool_use_id: msg.toolCallId,
        content: msg.content,
      };
      const previous = out.at(-1);
      if (previous && previous.role === "user" && Array.isArray(previous.content)) {
        (previous.content as Array<Record<string, unknown>>).push(toolResultBlock);
      } else {
        out.push({ role: "user", content: [toolResultBlock] });
      }
    }
  }
  return out;
}

export function buildGeminiContents(
  messages: ReadonlyArray<LocalChatMessage>,
): ReadonlyArray<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const msg of messages) {
    if (msg.role === "user") {
      const parts: Array<Record<string, unknown>> = [];
      if (msg.content.length > 0 || (msg.attachments?.length ?? 0) === 0) {
        parts.push({ text: msg.content });
      }
      for (const att of msg.attachments ?? []) {
        if (att.kind === "text") {
          parts.push({ text: formatTextAttachmentBlock(att.name, att.text) });
        } else {
          const { mimeType, base64 } = splitDataUrl(att.dataUrl, att.mimeType);
          parts.push({ inlineData: { mimeType, data: base64 } });
        }
      }
      out.push({ role: "user", parts });
    } else if (msg.role === "assistant") {
      // Preserve exact raw parts returned by Gemini (including thought / thoughtSignature / functionCall)
      // so Gemini 2.5/3/4 tool roundtrips never fail with missing thoughtSignature 400 errors.
      if (msg.rawGeminiParts && msg.rawGeminiParts.length > 0) {
        out.push({ role: "model", parts: [...msg.rawGeminiParts] });
        continue;
      }
      const parts: Array<Record<string, unknown>> = [];
      if (msg.content) {
        parts.push({ text: msg.content });
      }
      for (const call of msg.toolCalls ?? []) {
        parts.push({ functionCall: { name: call.name, args: call.arguments } });
      }
      if (parts.length > 0) {
        out.push({ role: "model", parts });
      }
    } else {
      const responsePart = {
        functionResponse: {
          name: msg.toolName,
          response: safeJsonParseObject(msg.content),
        },
      };
      const previous = out.at(-1);
      if (
        previous &&
        previous.role === "user" &&
        Array.isArray(previous.parts) &&
        (previous.parts as Array<Record<string, unknown>>).every((p) => "functionResponse" in p)
      ) {
        (previous.parts as Array<Record<string, unknown>>).push(responsePart);
      } else {
        out.push({ role: "user", parts: [responsePart] });
      }
    }
  }
  return out;
}

export function buildOllamaMessages(
  systemPrompt: string,
  messages: ReadonlyArray<LocalChatMessage>,
): ReadonlyArray<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [{ role: "system", content: systemPrompt }];
  for (const msg of messages) {
    if (msg.role === "user") {
      const attachments = msg.attachments ?? [];
      if (attachments.length === 0) {
        out.push({ role: "user", content: msg.content });
      } else {
        const textChunks: string[] = [];
        if (msg.content.trim().length > 0) textChunks.push(msg.content);
        const images: string[] = [];
        for (const att of attachments) {
          if (att.kind === "text") {
            textChunks.push(formatTextAttachmentBlock(att.name, att.text));
          } else {
            images.push(splitDataUrl(att.dataUrl, att.mimeType).base64);
          }
        }
        out.push({
          role: "user",
          content: textChunks.join("\n\n"),
          ...(images.length > 0 ? { images } : {}),
        });
      }
    } else if (msg.role === "assistant") {
      out.push({
        role: "assistant",
        content: msg.content,
        ...(msg.toolCalls && msg.toolCalls.length > 0
          ? {
              tool_calls: msg.toolCalls.map((call) => ({
                function: { name: call.name, arguments: call.arguments },
              })),
            }
          : {}),
      });
    } else {
      out.push({
        role: "tool",
        tool_name: msg.toolName,
        content: msg.content,
      });
    }
  }
  return out;
}
