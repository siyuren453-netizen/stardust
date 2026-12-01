import type { EnvironmentId } from "@t3tools/contracts";

import { formatBytes } from "../lib/formatBytes";
import { fetchWebCustomApi } from "./customHttpClient";

export { formatBytes };

export type SessionDataBucketId =
  | "antigravity-conversations"
  | "antigravity-brain"
  | "antigravity-tmp"
  | "codex-cache"
  | "attachments"
  | "logs"
  | "file-transfer";

export type CleanableBucketId =
  | Exclude<SessionDataBucketId, "attachments" | "file-transfer">
  | "orphan-attachments";

export interface SessionDataBucket {
  readonly id: SessionDataBucketId;
  readonly label: string;
  readonly description: string;
  readonly totalBytes: number;
  readonly cleanableBytes: number;
  readonly itemCount: number;
  readonly cleanableItemCount: number;
  readonly cleanable: boolean;
  readonly olderThanDaysDefault: number;
}

export interface SessionDataThread {
  readonly threadId: string;
  readonly title: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly archived: boolean;
  readonly pinned: boolean;
  readonly active: boolean;
  readonly isSubagent: boolean;
  readonly protectedAssistant?: boolean;
  readonly messageCount: number;
  readonly turnItemCount: number;
  readonly estimatedBytes: number;
  readonly attachmentBytes: number;
  readonly updatedAt: string;
}

export interface SessionDataOverview {
  readonly scannedAt: string;
  readonly totalBytes: number;
  readonly database: {
    readonly fileBytes: number;
    readonly walBytes: number;
    readonly reclaimableBytes: number;
    readonly eventsBytes: number;
    readonly projectionBytes: number;
    readonly activeThreadCount: number;
    readonly archivedThreadCount: number;
    readonly deletedThreadCount: number;
    readonly incrementalVacuumEnabled: boolean;
  };
  readonly buckets: ReadonlyArray<SessionDataBucket>;
  readonly threads: ReadonlyArray<SessionDataThread>;
  readonly retention: {
    readonly archivedThreadsAfterDays: number | null;
    readonly providerSessionDataAfterDays: number | null;
    readonly logsAfterDays: number | null;
    readonly browserArtifactsAfterDays: number | null;
  };
}

export interface DeleteSessionThreadsInput {
  readonly threadIds?: ReadonlyArray<string>;
  readonly archivedOlderThanDays?: number;
  readonly includeSubagentsOnly?: boolean;
}

type SessionDataResult<T> = { readonly ok: true; readonly data: T } | { readonly ok: false };

async function fetchSessionData<T>(
  environmentId: EnvironmentId,
  action: string,
  isPayload: (value: Record<string, unknown>) => boolean,
  options?: { readonly body?: object; readonly signal?: AbortSignal },
): Promise<SessionDataResult<T>> {
  try {
    const response = await fetchWebCustomApi(`/api/custom/session-data/${action}`, {
      environmentId,
      ...(options?.signal === undefined ? {} : { signal: options.signal }),
      ...(options?.body === undefined
        ? { headers: { Accept: "application/json" } }
        : {
            method: "POST",
            headers: { Accept: "application/json", "Content-Type": "application/json" },
            body: JSON.stringify(options.body),
          }),
    });
    const data = (await response.json()) as Record<string, unknown> | null;
    return response.ok && data !== null && typeof data === "object" && isPayload(data)
      ? { ok: true, data: data as T }
      : { ok: false };
  } catch {
    return { ok: false };
  }
}

function isDeleteThreadsResult(value: Record<string, unknown>): boolean {
  return (
    value.ok === true &&
    typeof value.deletedCount === "number" &&
    typeof value.skippedCount === "number" &&
    typeof value.purgedRowCount === "number" &&
    typeof value.freedAttachmentBytes === "number"
  );
}

function isCompactDatabaseResult(value: Record<string, unknown>): boolean {
  return (
    value.ok === true &&
    typeof value.beforeBytes === "number" &&
    typeof value.afterBytes === "number" &&
    typeof value.freedBytes === "number" &&
    typeof value.deletedEventCount === "number" &&
    typeof value.purgedRowCount === "number" &&
    typeof value.reclaimedPages === "number"
  );
}

function isCleanProviderResult(value: Record<string, unknown>): boolean {
  return (
    value.ok === true &&
    typeof value.removedCount === "number" &&
    typeof value.freedBytes === "number" &&
    typeof value.skippedCount === "number"
  );
}

export function getSessionDataOverview(environmentId: EnvironmentId, signal?: AbortSignal) {
  return fetchSessionData<SessionDataOverview>(
    environmentId,
    "overview",
    (data) =>
      typeof data.totalBytes === "number" &&
      typeof data.scannedAt === "string" &&
      Boolean(data.database && data.retention) &&
      Array.isArray(data.buckets) &&
      Array.isArray(data.threads),
    signal === undefined ? undefined : { signal },
  );
}

export function deleteSessionThreads(
  environmentId: EnvironmentId,
  body: DeleteSessionThreadsInput,
) {
  return fetchSessionData<{
    readonly ok: true;
    readonly deletedCount: number;
    readonly skippedCount: number;
    readonly purgedRowCount: number;
    readonly freedAttachmentBytes: number;
  }>(environmentId, "delete-threads", isDeleteThreadsResult, { body });
}

export function compactSessionDatabase(environmentId: EnvironmentId) {
  return fetchSessionData<{
    readonly ok: true;
    readonly beforeBytes: number;
    readonly afterBytes: number;
    readonly freedBytes: number;
    readonly deletedEventCount: number;
    readonly purgedRowCount: number;
    readonly reclaimedPages: number;
  }>(environmentId, "compact-database", isCompactDatabaseResult, { body: {} });
}

export function cleanProviderSessionData(
  environmentId: EnvironmentId,
  body: { readonly bucketIds: ReadonlyArray<CleanableBucketId>; readonly olderThanDays?: number },
) {
  return fetchSessionData<{
    readonly ok: true;
    readonly removedCount: number;
    readonly freedBytes: number;
    readonly skippedCount: number;
  }>(environmentId, "clean-provider-data", isCleanProviderResult, { body });
}

export type SessionThreadFilter = "all" | "archived" | "subagents";
export type SessionThreadSort = "size" | "recent";

export function isProtectedSessionThread(thread: SessionDataThread): boolean {
  return thread.pinned || thread.active || thread.protectedAssistant === true;
}

export function sessionThreadBytes(thread: SessionDataThread): number {
  return thread.estimatedBytes + thread.attachmentBytes;
}

export function filterSessionThreads(
  threads: ReadonlyArray<SessionDataThread>,
  {
    filter,
    search,
    sort,
  }: {
    readonly filter: SessionThreadFilter;
    readonly search: string;
    readonly sort: SessionThreadSort;
  },
): SessionDataThread[] {
  const terms = search.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  return threads
    .filter((thread) => {
      if (filter === "archived" && !thread.archived) return false;
      if (filter === "subagents" && !thread.isSubagent) return false;
      const text = `${thread.title} ${thread.projectName}`.toLowerCase();
      return terms.every((term) => text.includes(term));
    })
    .sort(
      (a, b) =>
        (sort === "size" ? sessionThreadBytes(b) - sessionThreadBytes(a) : 0) ||
        Date.parse(b.updatedAt) - Date.parse(a.updatedAt) ||
        a.threadId.localeCompare(b.threadId),
    );
}

export function summarizeSelectedSessions(
  threads: ReadonlyArray<SessionDataThread>,
  selected: ReadonlySet<string>,
) {
  const threadIds: string[] = [];
  let bytes = 0;
  for (const thread of threads) {
    if (!selected.has(thread.threadId) || isProtectedSessionThread(thread)) continue;
    threadIds.push(thread.threadId);
    bytes += sessionThreadBytes(thread);
  }
  return { threadIds, count: threadIds.length, bytes };
}
