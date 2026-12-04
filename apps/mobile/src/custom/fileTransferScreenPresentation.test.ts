import { describe, expect, it } from "vite-plus/test";

import { buildFileTransferStatusHeader } from "./fileTransferScreenPresentation";

describe("buildFileTransferStatusHeader", () => {
  it("formats connection, policy, and live-sync badge without leading dots or double spaces", () => {
    const header = buildFileTransferStatusHeader({
      environmentLabel: " DESKTOP-GKL51MT ",
      isConnected: true,
      activeTab: "dropbox",
      onlineLabel: "在线",
      offlineLabel: "离线",
      maxSizeLabel: "最大 500 MB",
      retentionLabel: "保留 7 天",
      liveSyncLabel: "实时同步中",
    });

    expect(header).toEqual({
      connectionLine: "DESKTOP-GKL51MT · 在线",
      policyLine: "最大 500 MB · 保留 7 天",
      liveSyncBadge: "实时同步中",
    });
    for (const text of [header.connectionLine, header.policyLine, header.liveSyncBadge ?? ""]) {
      expect(text.startsWith("·")).toBe(false);
      expect(text).not.toContain("  ");
    }
  });

  it("omits live-sync badge when offline or viewing non-dropbox tabs, and handles missing environment label", () => {
    expect(
      buildFileTransferStatusHeader({
        environmentLabel: null,
        isConnected: false,
        activeTab: "dropbox",
        onlineLabel: "在线",
        offlineLabel: "离线",
        maxSizeLabel: "最大 500 MB",
        retentionLabel: "保留 7 天",
        liveSyncLabel: "实时同步中",
      }),
    ).toEqual({
      connectionLine: "离线",
      policyLine: "最大 500 MB · 保留 7 天",
      liveSyncBadge: null,
    });

    expect(
      buildFileTransferStatusHeader({
        environmentLabel: "DESKTOP-GKL51MT",
        isConnected: true,
        activeTab: "host-fs",
        onlineLabel: "在线",
        offlineLabel: "离线",
        maxSizeLabel: "最大 500 MB",
        retentionLabel: "保留 7 天",
        liveSyncLabel: "实时同步中",
      }).liveSyncBadge,
    ).toBeNull();
  });
});
