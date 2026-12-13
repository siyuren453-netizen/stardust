import type { ChatAttachment } from "@t3tools/contracts";
import type { LocalAssistantRoundSegment, LocalToolCallRecord } from "./phoneLocalDb";

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function parseAttachmentsJson(
  raw: string | null | undefined,
): ReadonlyArray<ChatAttachment> {
  const parsed = safeJsonParse<unknown>(raw, []);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (entry): entry is ChatAttachment =>
      entry !== null &&
      typeof entry === "object" &&
      typeof (entry as { readonly id?: unknown }).id === "string" &&
      typeof (entry as { readonly type?: unknown }).type === "string",
  );
}

export function parseSegmentsJson(
  raw: string | null | undefined,
): ReadonlyArray<LocalAssistantRoundSegment> | undefined {
  if (!raw) return undefined;
  const parsed = safeJsonParse<unknown>(raw, null);
  if (!Array.isArray(parsed) || parsed.length === 0) return undefined;
  const normalized: LocalAssistantRoundSegment[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const candidate = item as Record<string, unknown>;
    const toolCalls = Array.isArray(candidate.toolCalls)
      ? (candidate.toolCalls as ReadonlyArray<LocalToolCallRecord>)
      : [];
    const phase =
      candidate.phase === "commentary" ||
      candidate.phase === "partial_answer" ||
      candidate.phase === "final_answer"
        ? candidate.phase
        : undefined;
    const status =
      candidate.status === "completed" ||
      candidate.status === "failed" ||
      candidate.status === "interrupted"
        ? candidate.status
        : undefined;
    normalized.push({
      ...(typeof candidate.messageId === "string" && candidate.messageId.length > 0
        ? { messageId: candidate.messageId }
        : {}),
      reasoning: typeof candidate.reasoning === "string" ? candidate.reasoning : "",
      text: typeof candidate.text === "string" ? candidate.text : "",
      toolCalls,
      ...(phase ? { phase } : {}),
      ...(status ? { status } : {}),
      ...(typeof candidate.createdAt === "string" ? { createdAt: candidate.createdAt } : {}),
    });
  }
  return normalized.length > 0 ? normalized : undefined;
}
