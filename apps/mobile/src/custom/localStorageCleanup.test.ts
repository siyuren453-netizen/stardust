import { describe, expect, it, vi } from "@effect/vitest";

import {
  cleanupDocumentPickerSandboxFile,
  clearMobileTempCaches,
  inspectMobileTempCacheSummary,
  isActivePublicDownloadCacheDir,
  isDocumentPickerSandboxUri,
  registerActivePublicDownloadCacheDir,
  type TempCacheStorageAdapter,
  type TempCacheStorageEntry,
} from "./localStorageCleanup";

interface MemoryNode {
  readonly kind: "file" | "directory";
  readonly name: string;
  readonly sizeBytes?: number;
  readonly children?: Map<string, MemoryNode>;
}

function createMemoryCacheAdapter(): {
  readonly adapter: TempCacheStorageAdapter;
  readonly putFile: (segments: ReadonlyArray<string>, sizeBytes: number) => void;
  readonly hasPath: (segments: ReadonlyArray<string>) => boolean;
} {
  const rootUri = "file:///sandbox/Caches";
  const root: MemoryNode = { kind: "directory", name: "Caches", children: new Map() };

  const normalize = (uri: string) => uri.replace(/\/+$/u, "");
  const toSegments = (uri: string): string[] => {
    const cleaned = normalize(uri);
    if (cleaned === rootUri) return [];
    if (!cleaned.startsWith(`${rootUri}/`)) return ["__outside__"];
    return cleaned.slice(rootUri.length + 1).split("/");
  };

  const resolve = (segments: ReadonlyArray<string>): MemoryNode | null => {
    let cur: MemoryNode = root;
    for (const seg of segments) {
      if (cur.kind !== "directory" || !cur.children) return null;
      const next = cur.children.get(seg);
      if (!next) return null;
      cur = next;
    }
    return cur;
  };

  const putFile = (segments: ReadonlyArray<string>, sizeBytes: number) => {
    let cur = root;
    for (let i = 0; i < segments.length - 1; i += 1) {
      const seg = segments[i]!;
      let next = cur.children!.get(seg);
      if (!next || next.kind !== "directory") {
        next = { kind: "directory", name: seg, children: new Map() };
        cur.children!.set(seg, next);
      }
      cur = next;
    }
    const fileName = segments.at(-1)!;
    cur.children!.set(fileName, { kind: "file", name: fileName, sizeBytes });
  };

  const removeAt = (uri: string) => {
    const segs = toSegments(uri);
    if (segs.length === 0) return;
    const parent = resolve(segs.slice(0, -1));
    parent?.children?.delete(segs.at(-1)!);
  };

  const adapter: TempCacheStorageAdapter = {
    cacheRootUri: rootUri,
    directoryExists: (uri) => resolve(toSegments(uri))?.kind === "directory",
    listDirectory: (uri) => {
      const node = resolve(toSegments(uri));
      if (!node || node.kind !== "directory" || !node.children) return [];
      const base = normalize(uri);
      const result: TempCacheStorageEntry[] = [];
      for (const child of node.children.values()) {
        result.push({
          kind: child.kind,
          name: child.name,
          uri: `${base}/${child.name}`,
          exists: true,
          ...(child.kind === "file" ? { sizeBytes: child.sizeBytes ?? 0 } : {}),
        });
      }
      return result;
    },
    deleteFile: removeAt,
    deleteDirectory: removeAt,
    joinUri: (baseUri, ...segments) => [normalize(baseUri), ...segments].join("/"),
  };

  return {
    adapter,
    putFile,
    hasPath: (segments) => resolve(segments) !== null,
  };
}

describe("localStorageCleanup", () => {
  it("measures and clears known temp cache directories and stray upload files while keeping unrelated cache entries", async () => {
    const harness = createMemoryCacheAdapter();
    harness.putFile(["t3-attachment-downloads", "100-abc", "report.pdf"], 12_000);
    harness.putFile(["t3-composer-previews", "img-1.jpg"], 4_500);
    harness.putFile(["t3-diagrams", "diag-1.png"], 3_500);
    harness.putFile(["t3-upload-deadbeef"], 8_000);
    harness.putFile(["other-system-cache", "keep.bin"], 99_000);

    const before = await inspectMobileTempCacheSummary({ adapter: harness.adapter });
    expect(before).toEqual({ fileCount: 4, totalBytes: 28_000 });

    const clearImageCache = vi.fn(async () => {});
    const cleared = await clearMobileTempCaches({
      adapter: harness.adapter,
      clearImageCache,
    });
    expect(cleared).toEqual({
      deletedFiles: 4,
      freedBytes: 28_000,
      imageCacheCleared: true,
    });
    expect(clearImageCache).toHaveBeenCalledTimes(1);

    const after = await inspectMobileTempCacheSummary({ adapter: harness.adapter });
    expect(after).toEqual({ fileCount: 0, totalBytes: 0 });
    expect(harness.hasPath(["other-system-cache", "keep.bin"])).toBe(true);
  });

  it("includes DocumentPicker sandbox copies in temp cache cleanup and deletes only verified sandbox URIs", async () => {
    const harness = createMemoryCacheAdapter();
    harness.putFile(["DocumentPicker", "big-video.mp4"], 45_000);
    harness.putFile(["other-dir", "important.txt"], 1_000);

    expect(
      isDocumentPickerSandboxUri(
        "file:///sandbox/Caches/DocumentPicker/big-video.mp4",
        harness.adapter.cacheRootUri,
      ),
    ).toBe(true);
    expect(
      isDocumentPickerSandboxUri(
        "file:///sandbox/Caches/other-dir/important.txt",
        harness.adapter.cacheRootUri,
      ),
    ).toBe(false);
    expect(
      isDocumentPickerSandboxUri(
        "file:///sandbox/Caches/DocumentPicker/../other-dir/important.txt",
        harness.adapter.cacheRootUri,
      ),
    ).toBe(false);

    expect(
      await cleanupDocumentPickerSandboxFile("file:///sandbox/Caches/other-dir/important.txt", {
        adapter: harness.adapter,
      }),
    ).toBe(false);
    expect(harness.hasPath(["other-dir", "important.txt"])).toBe(true);

    expect(await inspectMobileTempCacheSummary({ adapter: harness.adapter })).toEqual({
      fileCount: 1,
      totalBytes: 45_000,
    });

    expect(
      await cleanupDocumentPickerSandboxFile(
        "file:///sandbox/Caches/DocumentPicker/big-video.mp4",
        { adapter: harness.adapter },
      ),
    ).toBe(true);
    expect(harness.hasPath(["DocumentPicker", "big-video.mp4"])).toBe(false);
  });

  it("scans and clears inactive public-* download staging directories while preserving active ones", async () => {
    const harness = createMemoryCacheAdapter();
    harness.putFile(["public-stale-1", "report.pdf"], 15_000);
    harness.putFile(["public-active-2", "video.mp4"], 80_000);
    harness.putFile(["public-"], 1_000);

    const releaseActive = registerActivePublicDownloadCacheDir("public-active-2");
    try {
      expect(isActivePublicDownloadCacheDir("public-active-2")).toBe(true);
      expect(isActivePublicDownloadCacheDir("public-stale-1")).toBe(false);

      const summary = await inspectMobileTempCacheSummary({ adapter: harness.adapter });
      expect(summary).toEqual({ fileCount: 1, totalBytes: 15_000 });

      const cleared = await clearMobileTempCaches({ adapter: harness.adapter });
      expect(cleared).toEqual({
        deletedFiles: 1,
        freedBytes: 15_000,
        imageCacheCleared: false,
      });
      expect(harness.hasPath(["public-stale-1", "report.pdf"])).toBe(false);
      expect(harness.hasPath(["public-active-2", "video.mp4"])).toBe(true);
      expect(harness.hasPath(["public-"])).toBe(true);
    } finally {
      releaseActive();
    }

    expect(isActivePublicDownloadCacheDir("public-active-2")).toBe(false);
    expect(await inspectMobileTempCacheSummary({ adapter: harness.adapter })).toEqual({
      fileCount: 1,
      totalBytes: 80_000,
    });
    const clearedAfterRelease = await clearMobileTempCaches({ adapter: harness.adapter });
    expect(clearedAfterRelease).toEqual({
      deletedFiles: 1,
      freedBytes: 80_000,
      imageCacheCleared: false,
    });
    expect(harness.hasPath(["public-active-2", "video.mp4"])).toBe(false);
  });
});
