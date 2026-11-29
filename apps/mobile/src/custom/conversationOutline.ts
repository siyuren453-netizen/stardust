import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import type { MessageId } from "@t3tools/contracts";
import {
  assistantCitationsToPlainText,
  splitsSurrogatePair,
} from "@t3tools/shared/assistantCitations";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";

import type { ThreadFeedEntry } from "../lib/threadActivity";

const MAX_SOURCE_CHARS = 1_200;
const MAX_SUMMARY_CHARS = 84;
const COMPACT_COMMAND_PATTERN = /^\/compact(?:\s|$)/i;

export interface MobileConversationOutlineItem {
  readonly index: number;
  readonly messageId: MessageId;
  readonly summary: string;
  readonly createdAt: string;
  readonly timeLabel: string;
  readonly attachmentCount: number;
  readonly searchText: string;
}

function safeSlice(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const end = splitsSurrogatePair(text, maxChars) ? maxChars - 1 : maxChars;
  return text.slice(0, end);
}

export function cleanOutlineSummaryText(rawText: string): string {
  const bounded = safeSlice(rawText, MAX_SOURCE_CHARS);
  const expanded = assistantCitationsToPlainText(
    replaceComposerContextReferences(bounded, (reference) => reference.label),
  );
  const cleaned = expanded
    .replace(/```[^\n]*\n?/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/[*_~`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= MAX_SUMMARY_CHARS) return cleaned;
  return `${safeSlice(cleaned, MAX_SUMMARY_CHARS - 1).trimEnd()}…`;
}

export function formatOutlineTimeLabel(isoTimestamp: string, nowMs = Date.now()): string {
  const parsed = Date.parse(isoTimestamp);
  if (!Number.isFinite(parsed)) return "";
  const date = new Date(parsed);
  const now = new Date(nowMs);
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return `${hours}:${minutes}`;
  }
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${month}/${day} ${hours}:${minutes}`;
}

export function extractConversationOutlineItems(
  feed: ReadonlyArray<ThreadFeedEntry>,
  nowMs = Date.now(),
): ReadonlyArray<MobileConversationOutlineItem> {
  const items: MobileConversationOutlineItem[] = [];
  for (const entry of feed) {
    if (entry.type !== "message" || entry.message.role !== "user") continue;
    const { message } = entry;
    const attachmentCount = message.attachments?.length ?? 0;
    const trimmedRaw = message.text.trim();
    if (attachmentCount === 0 && COMPACT_COMMAND_PATTERN.test(trimmedRaw)) {
      continue;
    }
    const presentation = resolveUserMessagePresentation(message);
    const cleaned = cleanOutlineSummaryText(presentation.text);
    if (cleaned.length === 0 && attachmentCount === 0) {
      continue;
    }
    const index = items.length + 1;
    const summary =
      cleaned.length > 0
        ? cleaned
        : attachmentCount === 1
          ? "[附件消息]"
          : `[${attachmentCount} 个附件]`;
    items.push({
      index,
      messageId: message.id,
      summary,
      createdAt: message.createdAt,
      timeLabel: formatOutlineTimeLabel(message.createdAt, nowMs),
      attachmentCount,
      searchText: `#${index} ${summary}`.toLowerCase(),
    });
  }
  return items;
}

export function filterConversationOutline(
  items: ReadonlyArray<MobileConversationOutlineItem>,
  query: string,
): ReadonlyArray<MobileConversationOutlineItem> {
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0) return items;
  const tokens = normalized.split(/\s+/).filter((token) => token.length > 0);
  if (tokens.length === 0) return items;
  return items.filter((item) => tokens.every((token) => item.searchText.includes(token)));
}
