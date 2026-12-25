import type { EnvironmentId } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import type { MailDetail, MailFolderKey, MailMessage, MailStatus } from "./mailButlerClient";

export interface MailMessagesCacheEntry {
  readonly items: readonly MailMessage[];
  readonly total: number;
  readonly hasMore: boolean;
  readonly lastSyncAt: string | null;
}

const MAIL_STATUS_CACHE = new Map<string, MailStatus>();
const MAIL_MESSAGES_CACHE = new Map<string, MailMessagesCacheEntry>();
const MAIL_DETAIL_CACHE = new Map<string, MailDetail>();
const MAIL_MESSAGES_CACHE_LIMIT = 40;
const MAIL_DETAIL_CACHE_LIMIT = 60;

function trimCache<K, V>(cache: Map<K, V>, limit: number): void {
  while (cache.size > limit) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export function mailMessagesCacheKey(
  hostBaseUrl: string,
  params: {
    readonly accountId?: string;
    readonly folder: MailFolderKey;
    readonly query?: string;
    readonly unreadOnly?: boolean;
    readonly flaggedOnly?: boolean;
  },
): string {
  return JSON.stringify([
    hostBaseUrl,
    params.accountId ?? "",
    params.folder,
    params.query ?? "",
    Boolean(params.unreadOnly),
    Boolean(params.flaggedOnly),
  ]);
}

export function mailDetailCacheKey(
  hostBaseUrl: string,
  message: Pick<MailMessage, "accountId" | "folder" | "uid">,
): string {
  return `${hostBaseUrl}\0${message.accountId}:${message.folder}:${message.uid}`;
}

export function getCachedMailStatus(hostBaseUrl: string | undefined): MailStatus | null {
  if (!hostBaseUrl) return null;
  return MAIL_STATUS_CACHE.get(hostBaseUrl) ?? null;
}

export function setCachedMailStatus(hostBaseUrl: string | undefined, status: MailStatus): void {
  if (!hostBaseUrl) return;
  MAIL_STATUS_CACHE.set(hostBaseUrl, status);
}

export function getCachedMailMessages(
  hostBaseUrl: string | undefined,
  params: Parameters<typeof mailMessagesCacheKey>[1],
): MailMessagesCacheEntry | null {
  if (!hostBaseUrl) return null;
  const key = mailMessagesCacheKey(hostBaseUrl, params);
  const value = MAIL_MESSAGES_CACHE.get(key) ?? null;
  if (value !== null) {
    MAIL_MESSAGES_CACHE.delete(key);
    MAIL_MESSAGES_CACHE.set(key, value);
  }
  return value;
}

export function setCachedMailMessages(
  hostBaseUrl: string | undefined,
  params: Parameters<typeof mailMessagesCacheKey>[1],
  entry: MailMessagesCacheEntry,
): void {
  if (!hostBaseUrl) return;
  const key = mailMessagesCacheKey(hostBaseUrl, params);
  MAIL_MESSAGES_CACHE.delete(key);
  MAIL_MESSAGES_CACHE.set(key, entry);
  trimCache(MAIL_MESSAGES_CACHE, MAIL_MESSAGES_CACHE_LIMIT);
}

export function getCachedMailDetail(
  hostBaseUrl: string | undefined,
  message: Pick<MailMessage, "accountId" | "folder" | "uid">,
): MailDetail | null {
  if (!hostBaseUrl) return null;
  const key = mailDetailCacheKey(hostBaseUrl, message);
  const value = MAIL_DETAIL_CACHE.get(key) ?? null;
  if (value !== null) {
    MAIL_DETAIL_CACHE.delete(key);
    MAIL_DETAIL_CACHE.set(key, value);
  }
  return value;
}

export function setCachedMailDetail(hostBaseUrl: string | undefined, detail: MailDetail): void {
  if (!hostBaseUrl) return;
  const key = mailDetailCacheKey(hostBaseUrl, detail);
  MAIL_DETAIL_CACHE.delete(key);
  MAIL_DETAIL_CACHE.set(key, detail);
  trimCache(MAIL_DETAIL_CACHE, MAIL_DETAIL_CACHE_LIMIT);
}

export function invalidateMailHostCache(hostBaseUrl: string | undefined): void {
  if (!hostBaseUrl) return;
  const prefix = JSON.stringify([hostBaseUrl]).slice(0, -1);
  for (const key of MAIL_MESSAGES_CACHE.keys()) {
    if (key.startsWith(prefix)) MAIL_MESSAGES_CACHE.delete(key);
  }
}

export function clearMailButlerCache(): void {
  MAIL_STATUS_CACHE.clear();
  MAIL_MESSAGES_CACHE.clear();
  MAIL_DETAIL_CACHE.clear();
}

const IMAGE_EXTENSION_RE = /\.(?:png|jpe?g|gif|webp|heic|heif|bmp|avif)$/iu;
const PDF_EXTENSION_RE = /\.pdf$/iu;

export type MailAttachmentPreviewKind = "image" | "pdf" | "other";

export function classifyMailAttachmentPreviewKind(
  filename: string,
  contentType: string,
): MailAttachmentPreviewKind {
  const mime = contentType.trim().toLowerCase();
  if (mime.startsWith("image/") && !mime.includes("svg")) return "image";
  if (mime === "application/pdf" || mime.endsWith("/pdf")) return "pdf";
  const name = filename.trim();
  if (IMAGE_EXTENSION_RE.test(name)) return "image";
  if (PDF_EXTENSION_RE.test(name)) return "pdf";
  return "other";
}

export type MailExternalLinkClassification =
  | { readonly kind: "ignore" }
  | { readonly kind: "blocked" }
  | { readonly kind: "claude-risk"; readonly url: string; readonly host: string }
  | { readonly kind: "external"; readonly url: string; readonly host: string };

const CLAUDE_RISK_HOST_RE = /(?:^|\.)(?:anthropic\.com|claude\.ai|claude\.com)$/iu;
const CLAUDE_RISK_URL_RE = /\b(?:anthropic|claude)\b/iu;

export function classifyMailExternalLink(
  rawUrl: string,
  options?: { readonly messageMentionsClaude?: boolean },
): MailExternalLinkClassification {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed === "about:blank" || trimmed.startsWith("#")) {
    return { kind: "ignore" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { kind: "blocked" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { kind: "blocked" };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    CLAUDE_RISK_HOST_RE.test(host) ||
    CLAUDE_RISK_URL_RE.test(host) ||
    (options?.messageMentionsClaude === true &&
      /(?:verify|magic|login|signin|auth|confirm|token|oauth)/iu.test(
        parsed.pathname + parsed.search,
      ))
  ) {
    return { kind: "claude-risk", url: parsed.toString(), host };
  }
  return { kind: "external", url: parsed.toString(), host };
}

const MAIL_BUTLER_NAME_RE = /邮箱|邮件|\bmail\b/iu;

function isRootAssistantOrButlerThread(
  thread: Pick<
    MailButlerThreadCandidate,
    | "environmentId"
    | "deletedAt"
    | "archivedAt"
    | "delegatedFrom"
    | "assistantConversationOf"
    | "lineage"
  >,
  environmentId: EnvironmentId,
): boolean {
  if (thread.environmentId !== environmentId) return false;
  if (thread.deletedAt != null || thread.archivedAt != null) return false;
  if (thread.delegatedFrom != null) return false;
  if (thread.assistantConversationOf != null) return false;
  if (thread.lineage?.relationshipToParent === "subagent") return false;
  if (thread.lineage?.sideChat === true) return false;
  return true;
}

export type MailButlerThreadCandidate = Pick<
  EnvironmentThreadShell,
  | "id"
  | "environmentId"
  | "title"
  | "deletedAt"
  | "archivedAt"
  | "delegatedFrom"
  | "assistantConversationOf"
  | "assistantProfile"
  | "updatedAt"
> & {
  readonly lineage?: EnvironmentThreadShell["lineage"] | undefined;
};

export function findMailButlerThreadId(
  threads: ReadonlyArray<MailButlerThreadCandidate>,
  environmentId: EnvironmentId | null,
): string | null {
  if (!environmentId) return null;
  const candidates = threads
    .filter((thread) => isRootAssistantOrButlerThread(thread, environmentId))
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));

  // 1. Dedicated Mail Butler / mail assistant thread on this host
  const mailNamed = candidates.find((thread) => {
    const profileRole = thread.assistantProfile?.role ?? "";
    return MAIL_BUTLER_NAME_RE.test(profileRole) || MAIL_BUTLER_NAME_RE.test(thread.title);
  });
  if (mailNamed) return String(mailNamed.id);

  // 2. Host's persistent general butler thread
  const butler = candidates.find(
    (thread) =>
      thread.assistantProfile?.kind === "butler" || thread.assistantProfile?.preset === "butler",
  );
  if (butler) return String(butler.id);

  // 3. Any configured root assistant thread on this host
  const anyAssistant = candidates.find((thread) => thread.assistantProfile !== undefined);
  return anyAssistant ? String(anyAssistant.id) : null;
}

export function formatMailButlerDraft(
  detail: MailDetail,
  bodyExcerpt: string,
  options?: { readonly claudeRiskWarning?: boolean },
): string {
  const from = detail.fromName ? `${detail.fromName} <${detail.fromEmail}>` : detail.fromEmail;
  const trimmedExcerpt = bodyExcerpt.trim().slice(0, 1200);
  const lines = [
    "请帮我处理这封邮件：",
    `主题：${detail.subject || "(无主题)"}`,
    `发件人：${from}`,
    `账号：${detail.accountEmail}`,
    `位置：${detail.folderLabel} · UID ${detail.uid}`,
    `时间：${detail.date}`,
  ];
  if (detail.attachments.length > 0) {
    lines.push(`附件：${detail.attachments.map((attachment) => attachment.filename).join("、")}`);
  }
  if (options?.claudeRiskWarning) {
    lines.push("注意：此邮件涉及 Anthropic / Claude，请勿在普通浏览器直接访问其中验证链接。");
  }
  if (trimmedExcerpt) {
    lines.push("", "正文摘要：", trimmedExcerpt);
  }
  return lines.join("\n");
}

export function groupMailMessagesByAccountAndFolder(
  messages: ReadonlyArray<Pick<MailMessage, "accountId" | "folder" | "uid">>,
): ReadonlyArray<{
  readonly accountId: string;
  readonly sourceFolder: string;
  readonly uids: readonly string[];
}> {
  const groups = new Map<
    string,
    { readonly accountId: string; readonly sourceFolder: string; readonly uids: string[] }
  >();
  for (const message of messages) {
    const key = `${message.accountId}\0${message.folder}`;
    const existing = groups.get(key);
    if (existing) {
      if (!existing.uids.includes(message.uid)) existing.uids.push(message.uid);
    } else {
      groups.set(key, {
        accountId: message.accountId,
        sourceFolder: message.folder,
        uids: [message.uid],
      });
    }
  }
  return [...groups.values()];
}
