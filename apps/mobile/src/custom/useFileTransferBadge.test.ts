import { expect, it, vi } from "vite-plus/test";

vi.mock("../lib/appState", () => ({
  useAppActive: () => true,
}));
vi.mock("../state/environments", () => ({
  useEnvironments: () => ({ environments: [] }),
}));
vi.mock("../state/session", () => ({
  usePreparedConnection: () => ({ _tag: "None" }),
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
