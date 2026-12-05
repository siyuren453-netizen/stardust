import { expect, it, describe } from "vite-plus/test";
import {
  filterSessionThreads,
  formatBytes,
  isProtectedSessionThread,
  sessionThreadBytes,
  summarizeSelectedSessions,
  estimateCleanableBucketBytes,
  getCleanableSessionDataBucketId,
  estimateSessionDataThreadBytes,
  type SessionDataThread,
  type SessionDataBucket,
} from "@t3tools/shared/custom/session-data";
const thread = (overrides: Partial<SessionDataThread>): SessionDataThread => ({
  threadId: "thread",
  title: "A session",
  projectId: "project",
  projectName: "Project",
  archived: false,
  pinned: false,
  active: false,
  isSubagent: false,
  messageCount: 2,
  turnItemCount: 2,
  estimatedBytes: 100,
  attachmentBytes: 20,
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

describe("session data", () => {
  it("filters, searches, and sorts sessions by their full estimated footprint", () => {
    const result = filterSessionThreads(
      [
        thread({ threadId: "small", title: "Old", estimatedBytes: 5, updatedAt: "2025-01-01" }),
        thread({
          threadId: "large",
          title: "Agent task",
          isSubagent: true,
          estimatedBytes: 20,
          attachmentBytes: 100,
        }),
      ],
      { filter: "subagents", search: "agent", sort: "size" },
    );
    expect(result.map(({ threadId }) => threadId)).toEqual(["large"]);
    expect(formatBytes(sessionThreadBytes(result[0]!))).toBe("120 B");
  });

  it("excludes pinned, active, and protected assistant sessions from deletion totals", () => {
    const threads = [
      thread({ threadId: "safe" }),
      thread({ threadId: "pinned", pinned: true }),
      thread({ threadId: "active", active: true }),
      thread({ threadId: "butler", protectedAssistant: true }),
    ];
    expect(isProtectedSessionThread(threads[1]!)).toBe(true);
    expect(isProtectedSessionThread(threads[3]!)).toBe(true);
    expect(
      summarizeSelectedSessions(threads, new Set(["safe", "pinned", "active", "butler"])),
    ).toEqual({
      threadIds: ["safe"],
      count: 1,
      bytes: 120,
    });
  });
  it("estimates retention only at the scanned horizon and protects managed files", () => {
    const bucket: SessionDataBucket = {
      id: "attachments",
      label: "",
      description: "",
      totalBytes: 100,
      cleanableBytes: 25,
      itemCount: 3,
      cleanableItemCount: 1,
      cleanable: true,
      olderThanDaysDefault: 30,
    };
    expect(getCleanableSessionDataBucketId(bucket)).toBe("orphan-attachments");
    expect(estimateCleanableBucketBytes(bucket, 30)).toBe(25);
    expect(estimateCleanableBucketBytes(bucket, 7)).toBeNull();
    expect(estimateCleanableBucketBytes({ ...bucket, id: "file-transfer" }, 30)).toBe(0);
    expect(estimateSessionDataThreadBytes([thread({}), thread({ active: true })])).toEqual({
      estimatedBytes: 100,
      attachmentBytes: 20,
    });
    expect(formatBytes(1024 * 1023.6)).toBe("1.00 MB");
  });
});
