import { EnvironmentId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { fetchWebCustomApi } from "./customHttpClient";
import {
  cleanProviderSessionData,
  compactSessionDatabase,
  deleteSessionThreads,
  filterSessionThreads,
  formatBytes,
  getSessionDataOverview,
  isProtectedSessionThread,
  sessionThreadBytes,
  summarizeSelectedSessions,
  type SessionDataThread,
} from "./sessionDataClient";

vi.mock("./customHttpClient", () => ({
  fetchWebCustomApi: vi.fn(),
}));

const environmentId = EnvironmentId.make("desktop");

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

describe("session data helpers", () => {
  beforeEach(() => {
    vi.mocked(fetchWebCustomApi).mockReset();
  });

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

  it("aligns overview, delete, compact, and clean requests with server routes and payloads", async () => {
    const overviewPayload = {
      scannedAt: "2026-01-01T00:00:00.000Z",
      totalBytes: 4096,
      database: {
        fileBytes: 2048,
        walBytes: 512,
        reclaimableBytes: 256,
        eventsBytes: 1024,
        projectionBytes: 768,
        activeThreadCount: 1,
        archivedThreadCount: 2,
        deletedThreadCount: 0,
        incrementalVacuumEnabled: true,
      },
      buckets: [],
      threads: [],
      retention: {
        archivedThreadsAfterDays: 30,
        providerSessionDataAfterDays: 7,
        logsAfterDays: null,
        browserArtifactsAfterDays: null,
      },
    };
    vi.mocked(fetchWebCustomApi).mockResolvedValueOnce(Response.json(overviewPayload));
    const overview = await getSessionDataOverview(environmentId);
    expect(fetchWebCustomApi).toHaveBeenLastCalledWith("/api/custom/session-data/overview", {
      environmentId,
      timeoutMs: 60_000,
      headers: { Accept: "application/json" },
    });
    expect(overview).toEqual({ ok: true, data: overviewPayload });

    const deletePayload = {
      ok: true,
      deletedCount: 2,
      skippedCount: 1,
      purgedRowCount: 10,
      freedAttachmentBytes: 512,
    };
    vi.mocked(fetchWebCustomApi).mockResolvedValueOnce(Response.json(deletePayload));
    const deleted = await deleteSessionThreads(environmentId, {
      threadIds: ["t1", "t2"],
      includeSubagentsOnly: false,
    });
    expect(fetchWebCustomApi).toHaveBeenLastCalledWith("/api/custom/session-data/delete-threads", {
      environmentId,
      timeoutMs: 60_000,
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ threadIds: ["t1", "t2"], includeSubagentsOnly: false }),
    });
    expect(deleted).toEqual({ ok: true, data: deletePayload });

    const compactPayload = {
      ok: true,
      beforeBytes: 4096,
      afterBytes: 2048,
      freedBytes: 2048,
      deletedEventCount: 5,
      purgedRowCount: 3,
      reclaimedPages: 8,
    };
    vi.mocked(fetchWebCustomApi).mockResolvedValueOnce(Response.json(compactPayload));
    const compacted = await compactSessionDatabase(environmentId);
    expect(fetchWebCustomApi).toHaveBeenLastCalledWith(
      "/api/custom/session-data/compact-database",
      {
        environmentId,
        timeoutMs: 60_000,
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    expect(compacted).toEqual({ ok: true, data: compactPayload });

    const cleanPayload = {
      ok: true,
      removedCount: 3,
      freedBytes: 1024,
      skippedCount: 1,
    };
    vi.mocked(fetchWebCustomApi).mockResolvedValueOnce(Response.json(cleanPayload));
    const cleaned = await cleanProviderSessionData(environmentId, {
      bucketIds: ["logs", "orphan-attachments"],
      olderThanDays: 14,
    });
    expect(fetchWebCustomApi).toHaveBeenLastCalledWith(
      "/api/custom/session-data/clean-provider-data",
      {
        environmentId,
        timeoutMs: 60_000,
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ bucketIds: ["logs", "orphan-attachments"], olderThanDays: 14 }),
      },
    );
    expect(cleaned).toEqual({ ok: true, data: cleanPayload });

    vi.mocked(fetchWebCustomApi).mockResolvedValueOnce(Response.json({ ok: true }));
    expect(await compactSessionDatabase(environmentId)).toEqual({ ok: false });
  });
});
