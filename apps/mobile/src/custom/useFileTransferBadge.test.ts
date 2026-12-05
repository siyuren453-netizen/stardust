import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("../lib/appState", () => ({
  useAppActive: () => true,
}));
vi.mock("../state/environments", () => ({
  useEnvironments: () => ({ environments: [] }),
}));
vi.mock("../state/session", () => ({
  usePreparedConnection: () => ({ _tag: "None" }),
}));

import type { CustomServerConnection } from "./customHttp";
import type { FileTransferItem, MobileFileTransferWaitResult } from "./fileTransfer";
import {
  FILE_TRANSFER_BADGE_INITIAL_BACKOFF_MS,
  FILE_TRANSFER_BADGE_MAX_BACKOFF_MS,
  __configureFileTransferBadgeForTests,
  acquireFileTransferBadgeSubscription,
  getUnreadFileTransferCountSnapshot,
  markFileTransferItemsSeen,
  nextFileTransferBadgeBackoffMs,
} from "./useFileTransferBadge";

function makeItem(id: string, createdAt: string): FileTransferItem {
  return {
    id,
    kind: "text",
    name: id,
    mimeType: "text/plain",
    sizeBytes: 12,
    isImage: false,
    sourceClient: "web",
    sourceLabel: "Web",
    createdAt,
    expiresAt: "2026-12-07T00:00:00.000Z",
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const CONNECTION: CustomServerConnection = {
  httpBaseUrl: "http://127.0.0.1:3773",
  bearerToken: "tok",
};

afterEach(() => {
  __configureFileTransferBadgeForTests(null);
  vi.useRealTimers();
});

describe("useFileTransferBadge singleton subscription", () => {
  it("deduplicates concurrent subscribers per hostKey, reconnects with exponential backoff up to 10s, and stops on final release", async () => {
    vi.useFakeTimers();

    expect(nextFileTransferBadgeBackoffMs(2_000)).toBe(4_000);
    expect(nextFileTransferBadgeBackoffMs(4_000)).toBe(8_000);
    expect(nextFileTransferBadgeBackoffMs(8_000)).toBe(FILE_TRANSFER_BADGE_MAX_BACKOFF_MS);
    expect(nextFileTransferBadgeBackoffMs(10_000)).toBe(FILE_TRANSFER_BADGE_MAX_BACKOFF_MS);

    let listAttempts = 0;
    const waitCalls: Array<{
      readonly signal: AbortSignal | undefined;
      readonly deferred: ReturnType<typeof createDeferred<MobileFileTransferWaitResult>>;
    }> = [];

    __configureFileTransferBadgeForTests({
      listItems: async () => {
        listAttempts += 1;
        if (listAttempts <= 2) {
          return { ok: false, error: "temporary outage" };
        }
        return {
          ok: true,
          version: listAttempts,
          retentionDays: 7,
          maxFileBytes: 1024,
          items: [
            makeItem("item-1", "2026-11-30T01:00:00.000Z"),
            ...(listAttempts >= 4 ? [makeItem("item-2", "2026-11-30T01:05:00.000Z")] : []),
          ],
        };
      },
      waitForChange: ({ signal }) => {
        const deferred = createDeferred<MobileFileTransferWaitResult>();
        waitCalls.push({ signal, deferred });
        return deferred.promise;
      },
    });

    const releaseFirst = acquireFileTransferBadgeSubscription("env-1", CONNECTION);
    const releaseSecond = acquireFileTransferBadgeSubscription("env-1", CONNECTION);

    // Two subscribers on the same hostKey trigger only one initial list attempt.
    await Promise.resolve();
    expect(listAttempts).toBe(1);

    // First retry fires after 2s initial backoff.
    await vi.advanceTimersByTimeAsync(FILE_TRANSFER_BADGE_INITIAL_BACKOFF_MS - 1);
    expect(listAttempts).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(listAttempts).toBe(2);

    // Second retry backs off to 4s and succeeds.
    await vi.advanceTimersByTimeAsync(3_999);
    expect(listAttempts).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(listAttempts).toBe(3);
    expect(getUnreadFileTransferCountSnapshot("env-1")).toBe(0);
    expect(waitCalls).toHaveLength(1);

    // Server reports a new item; unread count becomes 1 and clears immediately when marked seen.
    waitCalls[0]!.deferred.resolve({ ok: true, changed: true, version: 4 });
    await vi.waitFor(() => {
      expect(getUnreadFileTransferCountSnapshot("env-1")).toBe(1);
    });
    markFileTransferItemsSeen("env-1", [makeItem("item-2", "2026-11-30T01:05:00.000Z")]);
    expect(getUnreadFileTransferCountSnapshot("env-1")).toBe(0);

    // Releasing one subscriber keeps the shared wait alive; releasing the last aborts it.
    releaseFirst();
    expect(waitCalls[1]?.signal?.aborted).toBe(false);
    releaseSecond();
    expect(waitCalls[1]?.signal?.aborted).toBe(true);
  });
});
