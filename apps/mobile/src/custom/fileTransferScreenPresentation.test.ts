import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildFileTransferStatusHeader,
  classifyDropboxItemCategory,
  countDropboxItemsByCategory,
  filterDropboxItems,
  isDropboxItemPreviewableMedia,
  resolveFileTransferConnectionStatus,
  resolveFileTransferUploadDestination,
} from "./fileTransferScreenPresentation";

it("only offers uploads to the inbox or a loaded computer directory", () => {
  const directory = { currentPath: "/Users/Projects", listLoading: false, listError: null };
  expect(resolveFileTransferUploadDestination("dropbox", directory)).toEqual({ scope: "dropbox" });
  expect(resolveFileTransferUploadDestination("host-fs", directory)).toEqual({
    scope: "host-fs",
    path: "/Users/Projects",
  });
  expect(resolveFileTransferUploadDestination("host-fs", null)).toBeNull();
  expect(
    resolveFileTransferUploadDestination("host-fs", { ...directory, listLoading: true }),
  ).toBeNull();
  expect(
    resolveFileTransferUploadDestination("host-fs", { ...directory, listError: "Missing folder" }),
  ).toBeNull();
  expect(resolveFileTransferUploadDestination("downloads", directory)).toBeNull();
});

it("distinguishes an unselected online computer from an offline or preparing connection", () => {
  const online = { environmentId: EnvironmentId.make("mac"), label: "Mac", connected: true };
  const offline = { environmentId: EnvironmentId.make("pc"), label: "PC", connected: false };
  const environments = [online, offline, { ...online, environmentId: EnvironmentId.make("mac-2") }];
  const status = (selectedEnvironmentId: EnvironmentId | null, choices = environments) =>
    resolveFileTransferConnectionStatus({
      connection: null,
      selectedEnvironmentId,
      environments: choices,
    });

  expect(status(null)).toBe("select-computer");
  expect(status(null, [offline])).toBe("offline");
  expect(status(offline.environmentId)).toBe("offline");
  expect(status(online.environmentId)).toBe("connecting");
});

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

function findOpeningTagEnd(source: string, openTagStart: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = openTagStart; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (ch === "\\" && i + 1 < source.length) {
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth = Math.max(0, depth - 1);
    } else if (ch === ">" && depth === 0) {
      return i;
    }
  }
  return -1;
}

describe("TransferItemCard Menu flex layout guard", () => {
  it("gives <Menu> horizontal flex space and long-press activation so row titles cannot collapse to 0 width", () => {
    const customDir = import.meta.dirname;
    const cardPath = NodePath.join(customDir, "FileTransferItemCard.tsx");
    const cardSource = NodeFS.readFileSync(cardPath, "utf8");
    const menuStart = cardSource.indexOf("<Menu");
    expect(menuStart, "Expected TransferItemCard to render <Menu>").toBeGreaterThan(-1);
    const menuEnd = findOpeningTagEnd(cardSource, menuStart);
    expect(menuEnd).toBeGreaterThan(menuStart);
    const menuAttrs = cardSource.slice(menuStart, menuEnd + 1);
    const pressableStart = cardSource.indexOf("<Pressable", menuEnd);
    expect(pressableStart).toBeGreaterThan(menuEnd);
    const pressableEnd = findOpeningTagEnd(cardSource, pressableStart);
    const pressableAttrs = cardSource.slice(pressableStart, pressableEnd + 1);

    expect(
      menuAttrs,
      "Menu inside a horizontal row must set style={{ flex: 1, minWidth: 0 }} so Yoga does not collapse the title column to 0 width.",
    ).toMatch(/style=\{\{\s*flex:\s*1,\s*minWidth:\s*0\s*\}\}/);
    expect(
      menuAttrs,
      "Menu wrapping a Pressable with onPress must set shouldOpenOnLongPress so single tap activates the row instead of opening the delete menu.",
    ).toContain("shouldOpenOnLongPress");
    expect(
      pressableAttrs,
      "Pressable directly inside column-axis <Menu> must not set flex: 1 (vertical flexBasis: 0); keep flex: 1 on <Menu> instead.",
    ).not.toMatch(/\bflex:\s*1\b/);

    for (const entry of NodeFS.readdirSync(customDir)) {
      if (!entry.endsWith(".tsx")) continue;
      const source = NodeFS.readFileSync(NodePath.join(customDir, entry), "utf8");
      let cursor = 0;
      while ((cursor = source.indexOf("<Menu", cursor)) !== -1) {
        const nextChar = source[cursor + 5] ?? "";
        if (!/[\s>]/.test(nextChar)) {
          cursor += 5;
          continue;
        }
        const openEnd = findOpeningTagEnd(source, cursor);
        const closeStart = source.indexOf("</Menu>", openEnd);
        if (openEnd === -1 || closeStart === -1) break;
        const attrs = source.slice(cursor, openEnd + 1);
        const body = source.slice(openEnd + 1, closeStart);
        if (/\bonPress\s*=/.test(body)) {
          expect(
            attrs,
            `${entry}: <Menu> wrapping a child with onPress must pass shouldOpenOnLongPress.`,
          ).toContain("shouldOpenOnLongPress");
        }
        cursor = closeStart + "</Menu>".length;
      }
    }
  });
});

it("includes Downloads in the shared file transfer segments", () => {
  const header = NodeFS.readFileSync(
    NodePath.join(import.meta.dirname, "FileTransferScreenHeader.tsx"),
    "utf8",
  );
  const segments = header.slice(
    header.indexOf('accessibilityRole="tablist"'),
    header.indexOf('testID="file-transfer-clear-expired"'),
  );
  expect(
    [...segments.matchAll(/id: "(dropbox|host-fs|downloads)"/g)].map((match) => match[1]),
  ).toEqual(["dropbox", "host-fs", "downloads"]);
});

it("filters dropbox items by query and category and identifies previewable images and PDFs", () => {
  const items = [
    {
      id: "1",
      kind: "file" as const,
      name: "design.png",
      mimeType: "image/png",
      sizeBytes: 1200,
      isImage: true,
      sourceClient: "ios" as const,
      sourceLabel: "iOS",
      createdAt: "2026-12-20T01:00:00.000Z",
      expiresAt: "2026-12-27T01:00:00.000Z",
    },
    {
      id: "2",
      kind: "file" as const,
      name: "report.pdf",
      mimeType: "application/pdf",
      sizeBytes: 2400,
      isImage: false,
      sourceClient: "desktop" as const,
      sourceLabel: "Mac",
      createdAt: "2026-12-20T02:00:00.000Z",
      expiresAt: "2026-12-27T02:00:00.000Z",
    },
    {
      id: "3",
      kind: "text" as const,
      name: "snippet",
      mimeType: "text/plain",
      sizeBytes: 32,
      isImage: false,
      textPreview: "API endpoint notes",
      sourceClient: "ios" as const,
      sourceLabel: "iOS",
      createdAt: "2026-12-20T03:00:00.000Z",
      expiresAt: "2026-12-27T03:00:00.000Z",
    },
    {
      id: "4",
      kind: "file" as const,
      name: "build.apk",
      mimeType: "application/vnd.android.package-archive",
      sizeBytes: 8000,
      isImage: false,
      sourceClient: "desktop" as const,
      sourceLabel: "Mac",
      createdAt: "2026-12-20T04:00:00.000Z",
      expiresAt: "2026-12-27T04:00:00.000Z",
    },
  ];

  expect(items.map(classifyDropboxItemCategory)).toEqual(["image", "document", "text", "other"]);
  expect(countDropboxItemsByCategory(items)).toEqual({
    all: 4,
    image: 1,
    text: 1,
    document: 1,
    other: 1,
  });
  expect(items.map(isDropboxItemPreviewableMedia)).toEqual(["image", "pdf", null, null]);
  expect(filterDropboxItems(items, { query: "report", category: "all" }).map((i) => i.id)).toEqual([
    "2",
  ]);
  expect(
    filterDropboxItems(items, { query: "endpoint", category: "text" }).map((i) => i.id),
  ).toEqual(["3"]);
  expect(filterDropboxItems(items, { query: "", category: "image" }).map((i) => i.id)).toEqual([
    "1",
  ]);
});
