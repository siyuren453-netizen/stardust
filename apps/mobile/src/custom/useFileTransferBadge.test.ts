import { expect, it, vi } from "vite-plus/test";

vi.mock("../lib/appState", () => ({
  useAppActive: () => true,
}));
vi.mock("../state/environments", () => ({
  useEnvironments: () => ({ environments: [] }),
}));
vi.mock("../state/session", () => ({
  environmentSession: {
    preparedConnectionValueAtom: vi.fn(),
  },
  usePreparedConnection: () => ({ _tag: "None" }),
}));
vi.mock("../state/presentation", () => ({
  environmentPresentations: {
    presentationsAtom: {},
  },
}));
vi.mock("./fileTransferManager", () => ({
  resolveFileTransferHostKey: (environmentId: string, connection: { httpBaseUrl: string }) =>
    `${environmentId}:${connection.httpBaseUrl}`,
}));

import {
  acquireFileTransferBadgeSubscription,
  getUnreadFileTransferCountSnapshot,
  markFileTransferItemsSeen,
} from "./useFileTransferBadge";
import {
  subscribeTransferList,
  type MobileFileTransferListResult,
  type FileTransferItem,
} from "./fileTransfer";
vi.mock("./fileTransfer", () => ({ subscribeTransferList: vi.fn() }));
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

it("keeps unread state isolated for each connected host", () => {
  vi.mocked(subscribeTransferList).mockReturnValue(vi.fn());
  const releaseOne = acquireFileTransferBadgeSubscription("host-one", {
    httpBaseUrl: "https://one.test",
  });
  const receiveOne = vi.mocked(subscribeTransferList).mock.lastCall![1];
  const releaseTwo = acquireFileTransferBadgeSubscription("host-two", {
    httpBaseUrl: "https://two.test",
  });
  const receiveTwo = vi.mocked(subscribeTransferList).mock.lastCall![1];
  const itemOne = makeItem("one", "2026-12-01T00:00:00Z");
  const itemTwo = makeItem("two", "2026-12-01T01:00:00Z");
  receiveOne({ ok: true, items: [itemOne], version: 1, retentionDays: 7, maxFileBytes: 1000 });
  receiveTwo({ ok: true, items: [itemTwo], version: 1, retentionDays: 7, maxFileBytes: 1000 });
  receiveOne({
    ok: true,
    items: [itemOne, itemTwo],
    version: 2,
    retentionDays: 7,
    maxFileBytes: 1000,
  });
  expect(getUnreadFileTransferCountSnapshot("host-one")).toBe(1);
  expect(getUnreadFileTransferCountSnapshot("host-two")).toBe(0);
  releaseOne();
  releaseTwo();
});

it("counts only items newer than the host's seen watermark", () => {
  const stop = vi.fn();
  vi.mocked(subscribeTransferList).mockReturnValue(stop);
  const release = acquireFileTransferBadgeSubscription("host", {
    httpBaseUrl: "https://host.test",
  });
  const receive = vi.mocked(subscribeTransferList).mock.lastCall![1];
  const first = makeItem("a", "2026-11-30T00:00:00Z");
  const second = makeItem("b", "2026-11-30T01:00:00Z");
  const list: MobileFileTransferListResult = {
    ok: true,
    items: [first],
    version: 1,
    retentionDays: 7,
    maxFileBytes: 1000,
  };
  receive(list);
  expect(getUnreadFileTransferCountSnapshot("host")).toBe(0);
  receive({ ...list, items: [first, second], version: 2 });
  expect(getUnreadFileTransferCountSnapshot("host")).toBe(1);
  markFileTransferItemsSeen("host", [second]);
  expect(getUnreadFileTransferCountSnapshot("host")).toBe(0);
  release();
  expect(stop).toHaveBeenCalledOnce();
});
