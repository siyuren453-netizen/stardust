import { msg } from "gt-react-native";
import { readCustomServerError } from "@t3tools/shared/custom/http-payload";

import { m } from "../i18n/messages";
import type { resolveMobileCustomApiConnection } from "./customApiClient";
import { fetchCustomApi } from "./customHttp";

export type MobileCustomApiConnection = NonNullable<
  ReturnType<typeof resolveMobileCustomApiConnection>
>;
export type MailFolderKey = "inbox" | "todo" | "bills" | "security" | "builds" | "promo" | "all";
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
