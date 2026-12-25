function formatScaled(value: number): string {
  const twoDecimals = value.toFixed(2);
  if (Number(twoDecimals) < 10) return twoDecimals;
  const oneDecimal = value.toFixed(1);
  if (Number(oneDecimal) < 100) return oneDecimal;
  return value.toFixed(0);
}

export function formatBytes(value: number): string {
  if (Math.round(value) < 1_024) return `${Math.round(value)} B`;
  const units = ["KB", "MB", "GB", "TB"] as const;
  let next = value / 1_024;
  let unitIndex = 0;
  // Pick the unit after rounding, so 1023.6 KB reads "1.00 MB", not "1024 KB".
  while (Number(formatScaled(next)) >= 1_024 && unitIndex < units.length - 1) {
    next /= 1_024;
    unitIndex += 1;
  }
  return `${formatScaled(next)} ${units[unitIndex]}`;
}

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
  /** Counts and bytes are lower bounds when a directory was unreadable or the scan was capped. */
  readonly incomplete?: boolean;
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
  readonly heavyDataDir?: {
    readonly configuredPath: string | null;
    readonly activePath: string | null;
    readonly mounted: boolean;
    readonly warning: string | null;
  };
  readonly reclaimScheduled?: boolean;
  readonly scannedAt: string;
  readonly totalBytes: number;
  readonly database: {
    readonly breakdown?: {
      readonly turnItemsBytes: number;
      readonly nodesBytes: number;
      readonly eventsBytes: number;
      readonly legacyEventsBytes: number;
      readonly messagesBytes: number;
      readonly indexesBytes: number;
      readonly freelistBytes: number;
    };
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

export function getCleanableSessionDataBucketId(
  bucket: SessionDataBucket,
): CleanableBucketId | null {
  if (!bucket.cleanable || bucket.id === "file-transfer") return null;
  return bucket.id === "attachments" ? "orphan-attachments" : bucket.id;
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

export function estimateSessionDataThreadBytes(threads: readonly SessionDataThread[]) {
  return threads.reduce(
    (total, thread) => {
      if (!isProtectedSessionThread(thread)) {
        total.estimatedBytes += thread.estimatedBytes;
        total.attachmentBytes += thread.attachmentBytes;
      }
      return total;
    },
    { estimatedBytes: 0, attachmentBytes: 0 },
  );
}

export function estimateCleanableBucketBytes(bucket: SessionDataBucket, olderThanDays: number) {
  if (getCleanableSessionDataBucketId(bucket) === null) return 0;
  return bucket.olderThanDaysDefault === olderThanDays ? bucket.cleanableBytes : null;
}
