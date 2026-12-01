import { describe, expect, it, vi } from "@effect/vitest";

import {
  archiveSubagentCandidate,
  cleanProviderSessionData,
  compactSessionDatabase,
  deleteSessionDataThreads,
  deleteSubagentArchive,
  estimateCleanableBucketBytes,
  estimateSessionDataThreadBytes,
  fetchSessionDataOverview,
  fetchSubagentArchives,
  filterSessionDataThreads,
  formatSessionDataBytes,
  getCleanableSessionDataBucketId,
  isSessionDataThreadProtected,
  restoreSubagentArchive,
  type SessionDataBucket,
  type SessionDataThread,
} from "./sessionDataClient";

const TEST_CONNECTION = {
  httpBaseUrl: "https://relay.t3.local",
  bearerToken: "test-token",
};

const SAMPLE_THREADS: readonly SessionDataThread[] = [
  {
    threadId: "t-pinned",
    title: "置顶主线",
    projectId: "p-1",
    projectName: "Glimmer",
    archived: false,
    pinned: true,
    active: false,
    isSubagent: false,
    messageCount: 120,
    turnItemCount: 800,
    estimatedBytes: 5_000_000,
    attachmentBytes: 1_000_000,
    updatedAt: "2026-11-30T10:00:00.000Z",
  },
  {
    threadId: "t-archived-big",
    title: "旧归档大线程",
    projectId: "p-1",
    projectName: "Glimmer",
    archived: true,
    pinned: false,
    active: false,
    isSubagent: false,
    messageCount: 80,
    turnItemCount: 500,
    estimatedBytes: 9_000_000,
    attachmentBytes: 500_000,
    updatedAt: "2026-11-20T10:00:00.000Z",
  },
  {
    threadId: "t-subagent-running",
    title: "运行中子代理",
    projectId: "p-1",
    projectName: "Glimmer",
    archived: false,
    pinned: false,
    active: true,
    isSubagent: true,
    messageCount: 15,
    turnItemCount: 40,
    estimatedBytes: 2_000_000,
    attachmentBytes: 0,
    updatedAt: "2026-11-30T12:00:00.000Z",
  },
  {
    threadId: "t-subagent-old",
    title: "历史子代理",
    projectId: "p-2",
    projectName: "Surge",
    archived: true,
    pinned: false,
    active: false,
    isSubagent: true,
    messageCount: 25,
    turnItemCount: 90,
    estimatedBytes: 1_200_000,
    attachmentBytes: 300_000,
    updatedAt: "2026-11-18T10:00:00.000Z",
  },
];

describe("sessionDataClient helpers", () => {
  it("filters and sorts threads by combined bytes descending", () => {
    expect(filterSessionDataThreads(SAMPLE_THREADS, "all").map((t) => t.threadId)).toEqual([
      "t-archived-big",
      "t-pinned",
      "t-subagent-running",
      "t-subagent-old",
    ]);
    expect(filterSessionDataThreads(SAMPLE_THREADS, "archived").map((t) => t.threadId)).toEqual([
      "t-archived-big",
      "t-subagent-old",
    ]);
    expect(filterSessionDataThreads(SAMPLE_THREADS, "subagents").map((t) => t.threadId)).toEqual([
      "t-subagent-running",
      "t-subagent-old",
    ]);
  });

  it("protects pinned and active threads and excludes them from deletion estimates", () => {
    expect(isSessionDataThreadProtected(SAMPLE_THREADS[0]!)).toBe(true);
    expect(isSessionDataThreadProtected(SAMPLE_THREADS[1]!)).toBe(false);
    expect(isSessionDataThreadProtected(SAMPLE_THREADS[2]!)).toBe(true);
    expect(isSessionDataThreadProtected(SAMPLE_THREADS[3]!)).toBe(false);

    expect(estimateSessionDataThreadBytes(SAMPLE_THREADS)).toEqual({
      estimatedBytes: 10_200_000,
      attachmentBytes: 800_000,
    });

    const unpinnedAssistant: SessionDataThread = {
      ...SAMPLE_THREADS[1]!,
      threadId: "t-assistant-butler",
      title: "常驻管家",
      pinned: false,
      active: false,
      protectedAssistant: true,
    };
    expect(isSessionDataThreadProtected(unpinnedAssistant)).toBe(true);
    expect(estimateSessionDataThreadBytes([unpinnedAssistant])).toEqual({
      estimatedBytes: 0,
      attachmentBytes: 0,
    });
  });

  it("maps cleanable bucket IDs and keeps file-transfer un-cleanable", () => {
    const fileTransferBucket: SessionDataBucket = {
      id: "file-transfer",
      label: "中转箱",
      description: "保留用户文件",
      totalBytes: 100_000,
      cleanableBytes: 0,
      itemCount: 3,
      cleanableItemCount: 0,
      cleanable: false,
      olderThanDaysDefault: 7,
    };
    const attachmentsBucket: SessionDataBucket = {
      id: "attachments",
      label: "附件",
      description: "孤儿附件",
      totalBytes: 200_000,
      cleanableBytes: 50_000,
      itemCount: 10,
      cleanableItemCount: 2,
      cleanable: true,
      olderThanDaysDefault: 7,
    };

    expect(getCleanableSessionDataBucketId(fileTransferBucket)).toBeNull();
    expect(estimateCleanableBucketBytes(fileTransferBucket, 7)).toBe(0);
    expect(getCleanableSessionDataBucketId(attachmentsBucket)).toBe("orphan-attachments");
    expect(estimateCleanableBucketBytes(attachmentsBucket, 7)).toBe(50_000);
    expect(estimateCleanableBucketBytes(attachmentsBucket, 14)).toBeNull();
  });

  it("formats non-finite and negative byte values safely", () => {
    expect(formatSessionDataBytes(-10)).toBe("0 B");
    expect(formatSessionDataBytes(Number.NaN)).toBe("0 B");
    expect(formatSessionDataBytes(1024 * 1024)).toContain("1");
  });
});

describe("sessionDataClient API requests", () => {
  it("fetches and decodes overview, compact, delete, and clean responses", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (url) => {
      const textUrl = String(url);
      if (textUrl.endsWith("/api/custom/session-data/overview")) {
        return new Response(
          JSON.stringify({
            scannedAt: "2026-11-30T14:00:00.000Z",
            totalBytes: 123_456,
            database: {
              fileBytes: 100_000,
              walBytes: 2_000,
              reclaimableBytes: 4_000,
              eventsBytes: 50_000,
              projectionBytes: 30_000,
              activeThreadCount: 2,
              archivedThreadCount: 10,
              deletedThreadCount: 3,
              incrementalVacuumEnabled: true,
            },
            buckets: [],
            threads: SAMPLE_THREADS,
            retention: {
              archivedThreadsAfterDays: 14,
              providerSessionDataAfterDays: 7,
              logsAfterDays: null,
              browserArtifactsAfterDays: null,
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (textUrl.endsWith("/api/custom/session-data/delete-threads")) {
        return new Response(
          JSON.stringify({
            ok: true,
            deletedCount: 2,
            skippedCount: 1,
            purgedRowCount: 40,
            freedAttachmentBytes: 800_000,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (textUrl.endsWith("/api/custom/session-data/compact-database")) {
        return new Response(
          JSON.stringify({
            ok: true,
            beforeBytes: 100_000,
            afterBytes: 60_000,
            freedBytes: 40_000,
            deletedEventCount: 500,
            purgedRowCount: 20,
            reclaimedPages: 10,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          removedCount: 5,
          freedBytes: 1_500_000,
          skippedCount: 1,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const overview = await fetchSessionDataOverview(TEST_CONNECTION, { fetchImpl });
    expect(overview.totalBytes).toBe(123_456);
    expect(overview.threads).toHaveLength(4);

    const deleted = await deleteSessionDataThreads(
      TEST_CONNECTION,
      { archivedOlderThanDays: 14 },
      { fetchImpl },
    );
    expect(deleted.deletedCount).toBe(2);

    const compacted = await compactSessionDatabase(TEST_CONNECTION, { fetchImpl });
    expect(compacted.freedBytes).toBe(40_000);

    const cleaned = await cleanProviderSessionData(
      TEST_CONNECTION,
      { bucketIds: ["logs", "orphan-attachments"], olderThanDays: 7 },
      { fetchImpl },
    );
    expect(cleaned.removedCount).toBe(5);
  });

  it("rejects empty delete/clean inputs before hitting the network", () => {
    expect(() => deleteSessionDataThreads(TEST_CONNECTION, {})).toThrow("请先选择");
    expect(() => cleanProviderSessionData(TEST_CONNECTION, { bucketIds: [] })).toThrow(
      "没有可清理",
    );
  });

  it("lists, archives, restores, and permanently deletes subagent archives", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (url) => {
      const textUrl = String(url);
      if (textUrl.endsWith("/api/custom/subagent-archives")) {
        return new Response(
          JSON.stringify({
            scannedAt: "2026-12-01T10:00:00.000Z",
            staleAfterDays: 7,
            candidates: [
              {
                id: "cand-0123456789abcdef01234567",
                name: "old-brain",
                sourceKind: "antigravity-brain",
                path: "/host/brain/old-brain",
                fileCount: 4,
                totalBytes: 25_000,
                modifiedAt: "2026-11-10T00:00:00.000Z",
                ageDays: 21,
              },
            ],
            archives: [
              {
                id: "arc-abc123",
                originalPath: "/host/brain/old-brain",
                name: "old-brain",
                sourceKind: "antigravity-brain",
                archivedAt: "2026-12-01T09:00:00.000Z",
                fileCount: 4,
                totalBytes: 25_000,
                sha256Sample: "deadbeef",
                originalExists: false,
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (textUrl.endsWith("/api/custom/subagent-archives/delete")) {
        return new Response(
          JSON.stringify({
            ok: true,
            archiveId: "arc-abc123",
            freedBytes: 25_000,
            deletedFiles: 4,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const overview = await fetchSubagentArchives(TEST_CONNECTION, { fetchImpl });
    expect(overview.archives).toHaveLength(1);
    expect(overview.candidates).toHaveLength(1);

    await archiveSubagentCandidate(TEST_CONNECTION, "cand-0123456789abcdef01234567", { fetchImpl });
    await restoreSubagentArchive(TEST_CONNECTION, "arc-abc123", { fetchImpl });
    const deleted = await deleteSubagentArchive(TEST_CONNECTION, "arc-abc123", { fetchImpl });
    expect(deleted).toEqual({ archiveId: "arc-abc123", freedBytes: 25_000, fileCount: 4 });
  });
});
