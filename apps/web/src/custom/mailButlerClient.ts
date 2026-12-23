import { fetchWebCustomApi } from "./customHttpClient";

export type MailFolderKey =
  | "inbox"
  | "todo"
  | "bills"
  | "security"
  | "builds"
  | "promo"
  | "archive"
  | "all";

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

const SAFE_MAIL_TAGS = new Set([
  "p",
  "div",
  "span",
  "br",
  "hr",
  "a",
  "b",
  "strong",
  "i",
  "em",
  "u",
  "s",
  "del",
  "ins",
  "small",
  "sub",
  "sup",
  "mark",
  "ul",
  "ol",
  "li",
  "dl",
  "dt",
  "dd",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "pre",
  "code",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "td",
  "th",
  "caption",
  "colgroup",
  "col",
]);
const DROP_MAIL_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "link",
  "meta",
  "base",
  "noscript",
  "svg",
  "math",
  "canvas",
  "video",
  "audio",
  "source",
  "template",
  "img",
]);
const SAFE_MAIL_ATTRIBUTES = new Set(["colspan", "rowspan", "align", "valign", "dir"]);

export function sanitizeMailHtml(html: string, _isDark: boolean): string {
  if (typeof DOMParser === "undefined" || html.trim().length === 0) return "";
  const source = new DOMParser().parseFromString(html, "text/html");
  const output = document.createElement("div");

  const appendChildren = (parent: Node, children: NodeListOf<ChildNode>) => {
    for (const child of Array.from(children)) {
      if (child.nodeType === Node.TEXT_NODE) {
        parent.appendChild(document.createTextNode(child.textContent ?? ""));
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const element = child as HTMLElement;
      const tagName = element.tagName.toLowerCase();
      if (DROP_MAIL_TAGS.has(tagName)) continue;
      if (tagName === "form") {
        appendChildren(parent, element.childNodes);
        continue;
      }
      if (!SAFE_MAIL_TAGS.has(tagName)) {
        appendChildren(parent, element.childNodes);
        continue;
      }
      const clean = document.createElement(tagName);
      for (const attribute of Array.from(element.attributes)) {
        const name = attribute.name.toLowerCase();
        if (name === "href" && tagName === "a") {
          const value = attribute.value.trim();
          if (!/^(?:https?:|mailto:)/i.test(value)) continue;
          clean.setAttribute("href", value);
          clean.setAttribute("target", "_blank");
          clean.setAttribute("rel", "noopener noreferrer");
        } else if (SAFE_MAIL_ATTRIBUTES.has(name)) {
          clean.setAttribute(name, attribute.value);
        }
      }
      appendChildren(clean, element.childNodes);
      parent.appendChild(clean);
    }
  };

  appendChildren(output, source.body.childNodes);
  return output.innerHTML;
}

export function htmlToReadableText(html: string): string {
  if (typeof DOMParser === "undefined" || html.trim().length === 0) return "";
  const source = new DOMParser().parseFromString(sanitizeMailHtml(html, false), "text/html");
  const blockTags = new Set([
    "p",
    "div",
    "li",
    "dt",
    "dd",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "blockquote",
    "pre",
    "tr",
  ]);
  const chunks: string[] = [];
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      chunks.push(node.textContent ?? "");
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as HTMLElement;
    const tagName = element.tagName.toLowerCase();
    if (tagName === "br") {
      chunks.push("\n");
      return;
    }
    for (const child of Array.from(element.childNodes)) visit(child);
    if (blockTags.has(tagName)) chunks.push("\n");
  };
  visit(source.body);
  return chunks
    .join("")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

export interface MailTranslation {
  readonly subject: string;
  readonly paragraphs: readonly {
    readonly id?: string;
    readonly original: string;
    readonly translated: string;
  }[];
  readonly fullTranslated: string;
}

const mailTranslationCache = new Map<string, MailTranslation>();
const MAIL_TRANSLATION_CACHE_LIMIT = 50;
const MAIL_TRANSLATION_BATCH_LENGTH = 1200;

function groupTranslationBatches(paragraphs: readonly string[]): string[][] {
  const batches: string[][] = [];
  let current: string[] = [];
  let currentLength = 0;
  for (const paragraph of paragraphs) {
    if (paragraph.length > MAIL_TRANSLATION_BATCH_LENGTH) {
      if (current.length > 0) {
        batches.push(current);
        current = [];
        currentLength = 0;
      }
      for (let start = 0; start < paragraph.length; start += MAIL_TRANSLATION_BATCH_LENGTH) {
        batches.push([paragraph.slice(start, start + MAIL_TRANSLATION_BATCH_LENGTH)]);
      }
      continue;
    }
    const added = current.length === 0 ? paragraph.length : paragraph.length + 2;
    if (current.length > 0 && currentLength + added > MAIL_TRANSLATION_BATCH_LENGTH) {
      batches.push(current);
      current = [paragraph];
      currentLength = paragraph.length;
    } else {
      current.push(paragraph);
      currentLength += added;
    }
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

function alignBatchTranslation(
  batch: readonly string[],
  translated: string,
): { readonly original: string; readonly translated: string }[] {
  if (batch.length === 1) {
    return [{ original: batch[0]!, translated }];
  }
  const byBlank = translated
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (byBlank.length === batch.length) {
    return batch.map((original, index) => ({ original, translated: byBlank[index]! }));
  }
  const byLine = translated
    .split("\n")
    .map((part) => part.trim())
    .filter(Boolean);
  if (byLine.length === batch.length) {
    return batch.map((original, index) => ({ original, translated: byLine[index]! }));
  }
  return [{ original: batch.join("\n"), translated }];
}

async function translateMailText(
  text: string,
  targetLang: string,
  mode: "machine" | "llm",
  config?: { readonly baseUrl: string; readonly model: string },
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const response = await fetchWebCustomApi("/api/custom/translate", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      mode,
      text,
      targetLang,
      kind: "thought",
      ...(mode === "llm" && config ? { baseUrl: config.baseUrl, model: config.model } : {}),
    }),
    throwOnHttpError: true,
    ...(signal === undefined ? {} : { signal }),
  });
  const payload = (await response.json()) as { readonly translatedText?: unknown };
  if (typeof payload.translatedText !== "string" || payload.translatedText.trim().length === 0) {
    throw new Error("Empty translation returned");
  }
  return payload.translatedText.trim();
}

export async function translateMailDetail(
  detail: MailDetail,
  targetLang = "zh-CN",
  signal?: AbortSignal,
): Promise<MailTranslation> {
  const cacheKey = `${detail.accountId}:${detail.folder}:${detail.uid}:${targetLang}`;
  const cached = mailTranslationCache.get(cacheKey);
  if (cached) return cached;
  const readableBody = detail.textBody.trim() || htmlToReadableText(detail.htmlBody ?? "");
  const sourceParagraphs = readableBody
    .split(/\n\s*\n|\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  const { getThoughtTranslatorConfigSnapshot } = await import("./thoughtTranslator");
  const translatorConfig = getThoughtTranslatorConfigSnapshot();
  const configuredMode = translatorConfig.mode;
  const preferredMode = configuredMode === "llm" ? "llm" : "machine";
  const requestText = async (text: string) => {
    signal?.throwIfAborted();
    try {
      return await translateMailText(text, targetLang, preferredMode, translatorConfig, signal);
    } catch (error) {
      if (preferredMode !== "llm") throw error;
      signal?.throwIfAborted();
      return translateMailText(text, targetLang, "machine", undefined, signal);
    }
  };
  const translatedSubject = detail.subject.trim() ? await requestText(detail.subject.trim()) : "";
  const translatedParagraphs: { readonly original: string; readonly translated: string }[] = [];
  for (const batch of groupTranslationBatches(sourceParagraphs)) {
    signal?.throwIfAborted();
    const translatedBatch = await requestText(batch.join("\n\n"));
    translatedParagraphs.push(...alignBatchTranslation(batch, translatedBatch));
  }
  const result: MailTranslation = {
    subject: translatedSubject,
    paragraphs: translatedParagraphs.map((paragraph, index) => ({
      id: `p-${index + 1}`,
      ...paragraph,
    })),
    fullTranslated: translatedParagraphs.map((paragraph) => paragraph.translated).join("\n\n"),
  };
  mailTranslationCache.set(cacheKey, result);
  while (mailTranslationCache.size > MAIL_TRANSLATION_CACHE_LIMIT) {
    const oldest = mailTranslationCache.keys().next().value;
    if (oldest === undefined) break;
    mailTranslationCache.delete(oldest);
  }
  return result;
}

async function mailButlerRequest<T>(operation: string, body: unknown): Promise<T> {
  const response = await fetchWebCustomApi(`/api/custom/mail-butler/${operation}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    throwOnHttpError: true,
  });
  return (await response.json()) as T;
}

export function getMailButlerStatus(): Promise<MailStatus> {
  return mailButlerRequest("status", {});
}

export function getMailButlerMessages(input: {
  readonly accountId?: string;
  readonly folder?: MailFolderKey;
  readonly query?: string;
  readonly unreadOnly?: boolean;
  readonly flaggedOnly?: boolean;
  readonly limit?: number;
  readonly offset?: number;
}): Promise<{
  readonly items: readonly MailMessage[];
  readonly total: number;
  readonly hasMore: boolean;
  readonly lastSyncAt: string | null;
}> {
  return mailButlerRequest("messages", input);
}

export function getMailButlerDetail(
  accountId: string,
  uid: string,
  folder?: string,
): Promise<MailDetail> {
  return mailButlerRequest("detail", { accountId, uid, folder });
}

export function syncMailButler(
  input: { readonly accountId?: string; readonly full?: boolean } = {},
): Promise<MailStatus & { readonly syncedMessages: number }> {
  return mailButlerRequest("sync", input);
}

export type MailAction = "read" | "unread" | "flag" | "unflag" | "archive" | "move_to_inbox";

export function applyMailButlerAction(input: {
  readonly accountId: string;
  readonly uids: readonly string[];
  readonly sourceFolder?: string;
  readonly action: MailAction;
  readonly targetFolder?: MailFolderKey;
}): Promise<{ readonly ok: true; readonly updated: number; readonly status: MailStatus }> {
  return mailButlerRequest("action", input);
}
