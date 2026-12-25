import { msg } from "gt-react-native";
import { readCustomServerError } from "@t3tools/shared/custom/http-payload";

import { m } from "../i18n/messages";
import type { resolveMobileCustomApiConnection } from "./customApiClient";
import { fetchCustomApi } from "./customHttp";
import {
  getThoughtTranslatorApiKey,
  getThoughtTranslatorConfigSnapshot,
} from "./thoughtTranslator";

export type MobileCustomApiConnection = NonNullable<
  ReturnType<typeof resolveMobileCustomApiConnection>
>;
export type MailFolderKey =
  | "inbox"
  | "todo"
  | "bills"
  | "security"
  | "builds"
  | "promo"
  | "archive"
  | "all";
export type MailArchiveFolderKey = "todo" | "bills" | "security" | "builds" | "promo";
export type MailAction = "read" | "unread" | "flag" | "unflag" | "archive" | "move_to_inbox";

export interface MailAccount {
  readonly id: string;
  readonly email: string;
  readonly label: string;
  readonly provider: string;
  readonly inboxCount: number;
  readonly unreadCount: number;
  readonly lastSyncAt: string | null;
}

export interface MailFolder {
  readonly key: MailFolderKey;
  readonly label: string;
  readonly count: number;
  readonly unreadCount: number;
}

export interface MailStatus {
  readonly installed: boolean;
  readonly daemonRunning: boolean;
  readonly lastSyncAt: string | null;
  readonly accounts: readonly MailAccount[];
  readonly folders: readonly MailFolder[];
  readonly totalUnread: number;
}

export interface MailAttachment {
  readonly filename: string;
  readonly contentType: string;
  readonly size: number;
}

export interface MailMessage {
  readonly accountId: string;
  readonly accountEmail: string;
  readonly accountLabel: string;
  readonly uid: string;
  readonly folder: string;
  readonly folderLabel: string;
  readonly fromName: string;
  readonly fromEmail: string;
  readonly subject: string;
  readonly snippet: string;
  readonly date: string;
  readonly isRead: boolean;
  readonly isFlagged: boolean;
  readonly hasAttachments: boolean;
  readonly attachments: readonly MailAttachment[];
}

export interface MailDetail extends Omit<MailMessage, "snippet" | "hasAttachments"> {
  readonly to: readonly string[];
  readonly cc: readonly string[];
  readonly textBody: string;
  readonly htmlBody: string | null;
}

const MAIL_PATH = "/api/custom/mail-butler";
const TRANSLATE_PATH = "/api/custom/translate";
const MAIL_TRANSLATION_MAX_CHUNK_LENGTH = 2400;

export interface MailTranslationParagraph {
  readonly original: string;
  readonly translated: string;
}

export interface MailTranslationResult {
  readonly subject: string;
  readonly paragraphs: readonly MailTranslationParagraph[];
  readonly fullTranslated: string;
}

const mailTranslationCache = new Map<string, MailTranslationResult>();
const MAIL_TRANSLATION_CACHE_LIMIT = 50;

function decodeHtmlEntities(value: string): string {
  const entities: Record<string, string> = {
    amp: "&",
    apos: "'",
    gt: ">",
    lt: "<",
    nbsp: " ",
    quot: '"',
  };
  return value.replace(/&(#x?[\da-f]+|\w+);/gi, (entity, value: string) => {
    if (value.startsWith("#x")) {
      const codePoint = Number.parseInt(value.slice(2), 16);
      return Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : entity;
    }
    if (value.startsWith("#")) {
      const codePoint = Number.parseInt(value.slice(1), 10);
      return Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : entity;
    }
    return entities[value.toLowerCase()] ?? entity;
  });
}

export function htmlToReadableText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(script|style|head)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(
        /<\/(?:p|div|section|article|header|footer|h[1-6]|li|tr|td|th|table|ul|ol|blockquote|pre)>/gi,
        "\n",
      )
      .replace(/<[^>]+>/g, "")
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n[ \t]+/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  );
}

export function readableTextFromDetail(detail: MailDetail): string {
  const textBody = detail.textBody.trim();
  return textBody || htmlToReadableText(detail.htmlBody ?? "");
}

function splitTranslationParagraphs(text: string): string[] {
  const paragraphs = text
    .split(/\n\s*\n/g)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  for (const paragraph of paragraphs) {
    for (let offset = 0; offset < paragraph.length; offset += MAIL_TRANSLATION_MAX_CHUNK_LENGTH) {
      chunks.push(paragraph.slice(offset, offset + MAIL_TRANSLATION_MAX_CHUNK_LENGTH).trim());
    }
  }
  return chunks;
}

async function requestMailTranslation(
  connection: MobileCustomApiConnection,
  text: string,
  targetLang: string,
  kind: "title" | "thought",
  mode: "llm" | "machine",
  signal?: AbortSignal,
): Promise<string> {
  const config = getThoughtTranslatorConfigSnapshot();
  const apiKey = getThoughtTranslatorApiKey();
  const response = await fetchCustomApi({
    connection,
    pathname: TRANSLATE_PATH,
    method: "POST",
    includeJsonContentType: true,
    timeoutMs: 30_000,
    signal,
    body: JSON.stringify({
      mode,
      text,
      targetLang,
      kind,
      ...(mode === "llm"
        ? {
            baseUrl: config.baseUrl,
            model: config.model,
            ...(apiKey ? { apiKey } : {}),
          }
        : {}),
    }),
  });
  const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok || !payload || payload.ok !== true) {
    const message =
      payload && typeof payload.message === "string" && payload.message.trim()
        ? payload.message
        : `HTTP ${response.status}`;
    throw new Error(message);
  }
  const translatedText =
    typeof payload.translatedText === "string" ? payload.translatedText.trim() : "";
  if (!translatedText) throw new Error("服务端返回了空译文。");
  return translatedText;
}

export async function translateMailDetail(
  connection: MobileCustomApiConnection,
  detail: MailDetail,
  targetLang = "zh-CN",
  signal?: AbortSignal,
): Promise<MailTranslationResult> {
  const cacheKey = JSON.stringify([
    connection.httpBaseUrl,
    detail.accountId,
    detail.folder,
    detail.uid,
    targetLang,
  ]);
  const cached = mailTranslationCache.get(cacheKey);
  if (cached) return cached;
  const config = getThoughtTranslatorConfigSnapshot();
  const modes: readonly ("llm" | "machine")[] =
    config.mode === "llm" ? ["llm", "machine"] : ["machine"];
  const translate = async (text: string, kind: "title" | "thought"): Promise<string> => {
    let lastError: unknown = null;
    for (const mode of modes) {
      try {
        const result = await requestMailTranslation(
          connection,
          text,
          targetLang,
          kind,
          mode,
          signal,
        );
        if (signal?.aborted) throw signal.reason;
        return result;
      } catch (error) {
        if (signal?.aborted) throw error;
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error("翻译失败。");
  };
  const subject = detail.subject.trim() ? await translate(detail.subject.trim(), "title") : "";
  const originals = splitTranslationParagraphs(readableTextFromDetail(detail));
  const batches: string[][] = [];
  let currentBatch: string[] = [];
  let currentLength = 0;
  for (const paragraph of originals) {
    const added = currentBatch.length === 0 ? paragraph.length : paragraph.length + 2;
    if (currentBatch.length > 0 && currentLength + added > 1_200) {
      batches.push(currentBatch);
      currentBatch = [paragraph];
      currentLength = paragraph.length;
    } else {
      currentBatch.push(paragraph);
      currentLength += added;
    }
  }
  if (currentBatch.length > 0) batches.push(currentBatch);
  const paragraphs: { readonly original: string; readonly translated: string }[] = [];
  for (const batch of batches) {
    const translatedBatch = await translate(batch.join("\n\n"), "thought");
    if (batch.length === 1) {
      paragraphs.push({ original: batch[0]!, translated: translatedBatch });
      continue;
    }
    const byBlank = translatedBatch
      .split(/\n\s*\n/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (byBlank.length === batch.length) {
      for (let i = 0; i < batch.length; i += 1) {
        paragraphs.push({ original: batch[i]!, translated: byBlank[i]! });
      }
      continue;
    }
    const byLine = translatedBatch
      .split("\n")
      .map((part) => part.trim())
      .filter(Boolean);
    if (byLine.length === batch.length) {
      for (let i = 0; i < batch.length; i += 1) {
        paragraphs.push({ original: batch[i]!, translated: byLine[i]! });
      }
      continue;
    }
    paragraphs.push({ original: batch.join("\n"), translated: translatedBatch });
  }
  const result = {
    subject,
    paragraphs,
    fullTranslated: paragraphs.map((paragraph) => paragraph.translated).join("\n\n"),
  } satisfies MailTranslationResult;
  mailTranslationCache.set(cacheKey, result);
  if (mailTranslationCache.size > MAIL_TRANSLATION_CACHE_LIMIT) {
    mailTranslationCache.delete(mailTranslationCache.keys().next().value!);
  }
  return result;
}

function errorMessage(status: number, payload: unknown): string {
  if (status === 404) {
    return m(msg("Update and restart Stardust on your computer to use Mail."));
  }
  const error = readCustomServerError(payload);
  if (error) return error;
  switch (status) {
    case 401:
      return m(msg("Reconnect to your computer to renew access to Mail."));
    case 403:
      return m(msg("This connection does not have permission to access Mail."));
    case 503:
      return m(msg("Mail is temporarily unavailable on your computer."));
    default:
      return m(msg("Mail request failed (HTTP {status}).", { status }));
  }
}

async function request<T>(
  connection: MobileCustomApiConnection,
  operation: "status" | "messages" | "detail" | "sync" | "action",
  body: object,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetchCustomApi({
    connection,
    pathname: `${MAIL_PATH}/${operation}`,
    method: "POST",
    includeJsonContentType: true,
    body: JSON.stringify(body),
    timeoutMs,
    signal,
  });
  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null);
    throw new Error(errorMessage(response.status, payload));
  }
  return (await response.json()) as T;
}

export function getMailButlerStatus(
  connection: MobileCustomApiConnection,
  signal?: AbortSignal,
): Promise<MailStatus> {
  return request(connection, "status", {}, 20_000, signal);
}

export function getMailButlerMessages(
  connection: MobileCustomApiConnection,
  input: {
    readonly accountId?: string;
    readonly folder?: MailFolderKey;
    readonly query?: string;
    readonly unreadOnly?: boolean;
    readonly flaggedOnly?: boolean;
    readonly limit?: number;
    readonly offset?: number;
  },
  signal?: AbortSignal,
): Promise<{
  readonly items: readonly MailMessage[];
  readonly total: number;
  readonly hasMore: boolean;
  readonly lastSyncAt: string | null;
}> {
  return request(connection, "messages", input, 20_000, signal);
}

export function getMailButlerDetail(
  connection: MobileCustomApiConnection,
  input: { readonly accountId: string; readonly uid: string; readonly folder?: string },
  signal?: AbortSignal,
): Promise<MailDetail> {
  return request(connection, "detail", input, 60_000, signal);
}

export function syncMailButler(
  connection: MobileCustomApiConnection,
  input: { readonly accountId?: string; readonly full?: boolean } = {},
  signal?: AbortSignal,
): Promise<MailStatus & { readonly syncedMessages: number }> {
  return request(connection, "sync", input, 60_000, signal);
}

export function applyMailButlerAction(
  connection: MobileCustomApiConnection,
  input: {
    readonly accountId: string;
    readonly uids: readonly string[];
    readonly sourceFolder?: string;
    readonly action: MailAction;
    readonly targetFolder?: MailArchiveFolderKey;
  },
  signal?: AbortSignal,
): Promise<{ readonly ok: true; readonly updated: number; readonly status: MailStatus }> {
  return request(connection, "action", input, 60_000, signal);
}

export function maskEmailAddress(email: string): string {
  const [local = "", domain] = email.split("@", 2);
  if (!local || !domain) return email;
  if (local.length <= 4) return `${local.slice(0, 1)}•••@${domain}`;
  return `${local.slice(0, 2)}•••${local.slice(-2)}@${domain}`;
}

export function formatMailReference(detail: MailDetail): string {
  return `[${detail.accountEmail}] ${detail.folderLabel} | ${detail.fromName} <${detail.fromEmail}> | ${detail.subject} | ${detail.date} | UID ${detail.uid}`;
}

export interface MailAttachmentDownloadInput {
  readonly accountId: string;
  readonly uid: string;
  readonly folder: string;
  readonly index: number;
  readonly filename: string;
  readonly contentType?: string;
  readonly download?: boolean;
}

export interface DownloadedMailAttachment {
  readonly localUri: string;
  readonly filename: string;
  readonly contentType: string;
  readonly size: number;
}

export function buildMailButlerAttachmentPath(
  input: Pick<MailAttachmentDownloadInput, "accountId" | "uid" | "folder" | "index" | "download">,
): string {
  const params = new URLSearchParams({
    accountId: input.accountId,
    uid: String(input.uid),
    folder: input.folder,
    index: String(input.index),
    download: input.download ? "1" : "0",
  });
  return `${MAIL_PATH}/attachment?${params.toString()}`;
}

function sanitizeMailAttachmentFilename(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[/\\:*?"<>|\u0000-\u001f]+/gu, "_")
    .replace(/^\.+/, "");
  return cleaned.slice(0, 120) || "attachment";
}

export async function downloadMailButlerAttachment(
  connection: MobileCustomApiConnection,
  input: MailAttachmentDownloadInput,
  signal?: AbortSignal,
): Promise<DownloadedMailAttachment> {
  const pathname = buildMailButlerAttachmentPath(input);
  const response = await fetchCustomApi({
    connection,
    pathname,
    method: "GET",
    timeoutMs: 60_000,
    signal,
  });
  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null);
    throw new Error(errorMessage(response.status, payload));
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const contentType =
    response.headers.get("content-type")?.split(";")[0]?.trim() ||
    input.contentType ||
    "application/octet-stream";
  const safeName = sanitizeMailAttachmentFilename(input.filename);
  const keyPrefix = `${input.accountId}_${input.folder}_${input.uid}_${input.index}`.replace(
    /[^a-zA-Z0-9_-]+/gu,
    "_",
  );
  const { Directory, File, Paths } = await import("expo-file-system");
  const dir = new Directory(Paths.cache, "mail-attachments");
  if (!dir.exists) {
    dir.create({ idempotent: true, intermediates: true });
  }
  const file = new File(dir, `${keyPrefix}_${safeName}`);
  file.write(bytes);
  return {
    localUri: file.uri,
    filename: input.filename,
    contentType,
    size: bytes.byteLength,
  };
}
