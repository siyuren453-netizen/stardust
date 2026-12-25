import type { CleanableBucketId, SessionDataOverview } from "@t3tools/shared/custom/session-data";
export {
  type CleanableBucketId,
  type SessionDataBucketId,
  type SessionDataBucket,
  type SessionDataThread,
  type SessionDataOverview,
  type SessionThreadFilter,
  type SessionThreadSort,
  formatBytes,
  isProtectedSessionThread,
  sessionThreadBytes,
  filterSessionThreads,
  summarizeSelectedSessions,
} from "@t3tools/shared/custom/session-data";
import type { EnvironmentId } from "@t3tools/contracts";

import { fetchWebCustomApi } from "./customHttpClient";

export interface DeleteSessionThreadsInput {
  readonly threadIds?: ReadonlyArray<string>;
  readonly archivedOlderThanDays?: number;
  readonly includeSubagentsOnly?: boolean;
}

type SessionDataResult<T> = { readonly ok: true; readonly data: T } | { readonly ok: false };

const SESSION_DATA_TIMEOUT_MS = 60_000;

async function fetchSessionData<T>(
  environmentId: EnvironmentId,
  action: string,
  isPayload: (value: Record<string, unknown>) => boolean,
  options?: { readonly body?: object; readonly signal?: AbortSignal },
): Promise<SessionDataResult<T>> {
  try {
    const response = await fetchWebCustomApi(`/api/custom/session-data/${action}`, {
      environmentId,
      timeoutMs: SESSION_DATA_TIMEOUT_MS,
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

export function getSessionDataOverview(
  environmentId: EnvironmentId,
  signal?: AbortSignal,
  options?: { readonly refresh?: boolean },
) {
  return fetchSessionData<SessionDataOverview>(
    environmentId,
    options?.refresh ? "overview?refresh=1" : "overview",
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

export function requestSessionReclaim(environmentId: EnvironmentId) {
  return fetchSessionData<{ readonly ok: true; readonly scheduled: true }>(
    environmentId,
    "request-reclaim",
    (data) => data.ok === true && data.scheduled === true,
    { body: {} },
  );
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
