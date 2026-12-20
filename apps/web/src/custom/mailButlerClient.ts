import { fetchWebCustomApi } from "./customHttpClient";

export type MailFolderKey = "inbox" | "todo" | "bills" | "security" | "builds" | "promo" | "all";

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
