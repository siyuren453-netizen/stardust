import { afterEach, describe, expect, it } from "@effect/vitest";

import {
  DOWNLOADED_FILE_CATEGORY_OPTIONS,
  MOBILE_DOWNLOADED_FILE_META_NAME,
  classifyDownloadedFileCategory,
  clearAllDownloadedMobileFiles,
  computeDownloadedFilesTotalBytes,
  configureDownloadedFilesStorage,
  countDownloadedFilesByCategory,
  deleteDownloadedMobileFile,
  filterDownloadedMobileFiles,
  formatDownloadedFileSourceLabel,
  inferDownloadedFileMimeType,
  inferDownloadedFileSourceFromBucket,
  isDownloadedImageFile,
  listDownloadedMobileFiles,
  parseDownloadedFileMetadata,
  serializeDownloadedFileMetadata,
  type DownloadedFilesStorageAdapter,
  type StorageEntry,
} from "./downloadedFiles";

interface MemoryFileNode {
  readonly kind: "file";
  readonly name: string;
  sizeBytes: number;
  modifiedAtMs: number | null;
  textContent: string;
  exists: boolean;
}

interface MemoryDirNode {
  readonly kind: "directory";
  readonly name: string;
  readonly children: Map<string, MemoryFileNode | MemoryDirNode>;
}

function normalizeUri(uri: string): string {
  return uri.replace(/\/+$/u, "");
}

function createInMemoryStorageHarness() {
  const persistentRootUri = "file:///sandbox/Documents/glimmer-downloads";
  const legacyCacheRootUri = "file:///sandbox/Caches/file-transfer";
  const roots = new Map<string, MemoryDirNode>();

  const ensureDir = (dirUri: string): MemoryDirNode => {
    const normalized = normalizeUri(dirUri);
    for (const [rootUri, rootDir] of roots) {
      if (normalized === rootUri) return rootDir;
      if (normalized.startsWith(`${rootUri}/`)) {
        const rel = normalized.slice(rootUri.length + 1).split("/");
        let current = rootDir;
        for (const segment of rel) {
          const existing = current.children.get(segment);
          if (existing && existing.kind === "directory") {
            current = existing;
          } else {
            const next: MemoryDirNode = {
              kind: "directory",
              name: segment,
              children: new Map(),
            };
            current.children.set(segment, next);
            current = next;
          }
        }
        return current;
      }
    }
    const created: MemoryDirNode = {
      kind: "directory",
      name: normalized.split("/").pop() ?? "",
      children: new Map(),
    };
    roots.set(normalized, created);
    return created;
  };

  const resolveNode = (
    uri: string,
  ): {
    readonly parent: MemoryDirNode | null;
    readonly key: string;
    readonly node: MemoryFileNode | MemoryDirNode | null;
  } => {
    const normalized = normalizeUri(uri);
    for (const [rootUri, rootDir] of roots) {
      if (normalized === rootUri) {
        return { parent: null, key: rootUri, node: rootDir };
      }
      if (normalized.startsWith(`${rootUri}/`)) {
        const rel = normalized.slice(rootUri.length + 1).split("/");
        let current: MemoryDirNode = rootDir;
        for (let i = 0; i < rel.length; i += 1) {
          const segment = rel[i]!;
          const next = current.children.get(segment);
          if (!next) {
            return { parent: current, key: segment, node: null };
          }
          if (i === rel.length - 1) {
            return { parent: current, key: segment, node: next };
          }
          if (next.kind !== "directory") {
            return { parent: null, key: segment, node: null };
          }
          current = next;
        }
      }
    }
    return { parent: null, key: normalized, node: null };
  };

  const joinUri = (baseUri: string, ...segments: ReadonlyArray<string>): string => {
    let acc = normalizeUri(baseUri);
    for (const seg of segments) {
      const cleaned = seg.replace(/^\/+|\/+$/gu, "");
      if (cleaned.length > 0) {
        acc = `${acc}/${cleaned}`;
      }
    }
    return acc;
  };

  const putFile = (input: {
    readonly root: "persistent" | "legacy";
    readonly bucket?: string | undefined;
    readonly fileName: string;
    readonly sizeBytes: number;
    readonly modifiedAtMs?: number | null | undefined;
    readonly textContent?: string | undefined;
    readonly exists?: boolean | undefined;
  }): string => {
    const rootUri = input.root === "persistent" ? persistentRootUri : legacyCacheRootUri;
    const rootDir = ensureDir(rootUri);
    const parentDir = input.bucket ? ensureDir(joinUri(rootUri, input.bucket)) : rootDir;
    const fileNode: MemoryFileNode = {
      kind: "file",
      name: input.fileName,
      sizeBytes: input.sizeBytes,
      modifiedAtMs: input.modifiedAtMs ?? null,
      textContent: input.textContent ?? "",
      exists: input.exists ?? true,
    };
    parentDir.children.set(input.fileName, fileNode);
    return input.bucket
      ? joinUri(rootUri, input.bucket, input.fileName)
      : joinUri(rootUri, input.fileName);
  };

  const adapter: DownloadedFilesStorageAdapter = {
    persistentRootUri,
    legacyCacheRootUri,
    directoryExists: (dirUri) => {
      const resolved = resolveNode(dirUri);
      return resolved.node?.kind === "directory";
    },
    listDirectory: (dirUri) => {
      const resolved = resolveNode(dirUri);
      if (resolved.node?.kind !== "directory") return [];
      const entries: StorageEntry[] = [];
      for (const child of resolved.node.children.values()) {
        const childUri = joinUri(dirUri, child.name);
        if (child.kind === "directory") {
          entries.push({
            kind: "directory",
            name: child.name,
            uri: childUri,
            exists: true,
          });
        } else {
          entries.push({
            kind: "file",
            name: child.name,
            uri: childUri,
            exists: child.exists,
            sizeBytes: child.sizeBytes,
            modifiedAtMs: child.modifiedAtMs,
          });
        }
      }
      return entries;
    },
    readTextFile: (fileUri) => {
      const resolved = resolveNode(fileUri);
      if (resolved.node?.kind !== "file" || !resolved.node.exists) return null;
      return resolved.node.textContent;
    },
    writeTextFile: (fileUri, content) => {
      const normalized = normalizeUri(fileUri);
      const lastSlash = normalized.lastIndexOf("/");
      const parentUri = normalized.slice(0, lastSlash);
      const fileName = normalized.slice(lastSlash + 1);
      const dir = ensureDir(parentUri);
      dir.children.set(fileName, {
        kind: "file",
        name: fileName,
        sizeBytes: Buffer.byteLength(content, "utf8"),
        modifiedAtMs: 1_760_000_000_000,
        textContent: content,
        exists: true,
      });
    },
    deleteFile: (fileUri) => {
      const resolved = resolveNode(fileUri);
      if (resolved.parent && resolved.node?.kind === "file") {
        resolved.parent.children.delete(resolved.key);
      }
    },
    deleteDirectory: (dirUri) => {
      const normalized = normalizeUri(dirUri);
      const resolved = resolveNode(normalized);
      if (resolved.parent && resolved.node?.kind === "directory") {
        resolved.parent.children.delete(resolved.key);
        return;
      }
      if (roots.has(normalized)) {
        roots.delete(normalized);
      }
    },
    joinUri,
  };

  return {
    adapter,
    persistentRootUri,
    legacyCacheRootUri,
    putFile,
    hasPath: (uri: string) => resolveNode(uri).node !== null,
  };
}

afterEach(() => {
  configureDownloadedFilesStorage(null);
});

describe("downloadedFiles pure helpers", () => {
  it("classifies categories, infers mime types, and formats source labels accurately", () => {
    expect(DOWNLOADED_FILE_CATEGORY_OPTIONS.map((item) => item.id)).toEqual([
      "all",
      "image",
      "installer",
      "document",
      "other",
    ]);

    expect(inferDownloadedFileMimeType("Glimmer-v1.apk")).toBe(
      "application/vnd.android.package-archive",
    );
    expect(inferDownloadedFileMimeType("report.PDF")).toBe("application/pdf");
    expect(inferDownloadedFileMimeType("photo.heic")).toBe("image/heic");
    expect(inferDownloadedFileMimeType("archive.zip")).toBe("application/zip");
    expect(inferDownloadedFileMimeType("unknown")).toBe("application/octet-stream");

    expect(isDownloadedImageFile("shot.png")).toBe(true);
    expect(isDownloadedImageFile("notes.pdf", "application/pdf")).toBe(false);
    expect(isDownloadedImageFile("preview", "image/webp")).toBe(true);

    expect(classifyDownloadedFileCategory("Glimmer.apk")).toBe("installer");
    expect(classifyDownloadedFileCategory("T3Code.ipa")).toBe("installer");
    expect(classifyDownloadedFileCategory("setup.exe")).toBe("installer");
    expect(classifyDownloadedFileCategory("photo.jpg")).toBe("image");
    expect(classifyDownloadedFileCategory("周报.docx")).toBe("document");
    expect(classifyDownloadedFileCategory("readme.md")).toBe("document");
    expect(classifyDownloadedFileCategory("movie.mp4")).toBe("other");
    expect(classifyDownloadedFileCategory("bundle.zip")).toBe("other");

    expect(inferDownloadedFileSourceFromBucket("host-8a1b2c3d")).toBe("host-fs");
    expect(inferDownloadedFileSourceFromBucket("ft-99")).toBe("dropbox");
    expect(formatDownloadedFileSourceLabel("host-fs")).toBe("电脑文件");
    expect(formatDownloadedFileSourceLabel("dropbox")).toBe("中转箱");
  });

  it("serializes and parses metadata safely while tolerating malformed JSON", () => {
    const raw = serializeDownloadedFileMetadata({
      version: 1,
      bucketId: "host-a1b2c3d4",
      fileName: "Glimmer.apk",
      originalName: "Glimmer [release].apk",
      source: "host-fs",
      originPath: "C:\\Users\\HP\\Downloads\\Glimmer [release].apk",
      mimeType: "application/vnd.android.package-archive",
      sizeBytes: 12_345_678,
      downloadedAtMs: 1_760_000_000_000,
    });
    const parsed = parseDownloadedFileMetadata(raw);
    expect(parsed).toEqual({
      version: 1,
      bucketId: "host-a1b2c3d4",
      fileName: "Glimmer.apk",
      originalName: "Glimmer [release].apk",
      source: "host-fs",
      originPath: "C:\\Users\\HP\\Downloads\\Glimmer [release].apk",
      mimeType: "application/vnd.android.package-archive",
      sizeBytes: 12_345_678,
      downloadedAtMs: 1_760_000_000_000,
    });

    expect(parseDownloadedFileMetadata(null)).toBeNull();
    expect(parseDownloadedFileMetadata("not-json")).toBeNull();
    expect(parseDownloadedFileMetadata(JSON.stringify({ fileName: "" }))).toBeNull();
  });
});

describe("downloadedFiles storage scanning, deletion, clear-all, and filtering", () => {
  it("scans persistent glimmer-downloads and legacy cache, filters 0-byte remnants, preserves same-named files, and sorts newest first", async () => {
    const harness = createInMemoryStorageHarness();

    // Persistent host-fs APK with metadata
    harness.putFile({
      root: "persistent",
      bucket: "host-11111111",
      fileName: "Glimmer.apk",
      sizeBytes: 30 * 1024 * 1024,
      modifiedAtMs: 1_760_000_010_000,
    });
    harness.putFile({
      root: "persistent",
      bucket: "host-11111111",
      fileName: MOBILE_DOWNLOADED_FILE_META_NAME,
      sizeBytes: 220,
      textContent: serializeDownloadedFileMetadata({
        version: 1,
        bucketId: "host-11111111",
        fileName: "Glimmer.apk",
        originalName: "Glimmer-arm64.apk",
        source: "host-fs",
        originPath: "D:\\Builds\\Glimmer-arm64.apk",
        mimeType: "application/vnd.android.package-archive",
        downloadedAtMs: 1_760_000_500_000,
      }),
    });

    // Two same-named PDFs in different buckets (must not overwrite each other)
    harness.putFile({
      root: "persistent",
      bucket: "host-22222222",
      fileName: "report.pdf",
      sizeBytes: 2_000_000,
      modifiedAtMs: 1_760_000_200_000,
    });
    harness.putFile({
      root: "persistent",
      bucket: "host-22222222",
      fileName: MOBILE_DOWNLOADED_FILE_META_NAME,
      sizeBytes: 180,
      textContent: serializeDownloadedFileMetadata({
        version: 1,
        bucketId: "host-22222222",
        fileName: "report.pdf",
        source: "host-fs",
        originPath: "C:\\Work\\report.pdf",
        mimeType: "application/pdf",
        downloadedAtMs: 1_760_000_200_000,
      }),
    });
    harness.putFile({
      root: "persistent",
      bucket: "ft-item-9",
      fileName: "report.pdf",
      sizeBytes: 1_500_000,
      modifiedAtMs: 1_760_000_300_000,
    });
    harness.putFile({
      root: "persistent",
      bucket: "ft-item-9",
      fileName: MOBILE_DOWNLOADED_FILE_META_NAME,
      sizeBytes: 160,
      textContent: serializeDownloadedFileMetadata({
        version: 1,
        bucketId: "ft-item-9",
        fileName: "report.pdf",
        source: "dropbox",
        sourceLabel: "Windows 桌面端",
        mimeType: "application/pdf",
        downloadedAtMs: 1_760_000_300_000,
      }),
    });

    // 0-byte broken partial file & non-existent entry (must be filtered out)
    harness.putFile({
      root: "persistent",
      bucket: "ft-broken",
      fileName: "partial.zip",
      sizeBytes: 0,
      modifiedAtMs: 1_760_000_999_000,
    });
    harness.putFile({
      root: "persistent",
      bucket: "ft-ghost",
      fileName: "ghost.png",
      sizeBytes: 4096,
      exists: false,
      modifiedAtMs: 1_760_000_999_000,
    });

    // Legacy cache files without metadata (one host-fs image, one dropbox archive)
    harness.putFile({
      root: "legacy",
      bucket: "host-deadbeef",
      fileName: "screenshot.png",
      sizeBytes: 500_000,
      modifiedAtMs: 1_760_000_400_000,
    });
    harness.putFile({
      root: "legacy",
      bucket: "legacy-item-1",
      fileName: "backup.zip",
      sizeBytes: 1_000_000,
      modifiedAtMs: 1_760_000_100_000,
    });

    const snapshot = await listDownloadedMobileFiles({ adapter: harness.adapter });

    expect(snapshot.files).toHaveLength(5);
    expect(snapshot.totalBytes).toBe(
      30 * 1024 * 1024 + 2_000_000 + 1_500_000 + 500_000 + 1_000_000,
    );

    // Sorted strictly by downloadedAtMs descending
    expect(snapshot.files.map((item) => item.name)).toEqual([
      "Glimmer-arm64.apk",
      "screenshot.png",
      "report.pdf",
      "report.pdf",
      "backup.zip",
    ]);

    expect(snapshot.files[0]).toMatchObject({
      category: "installer",
      source: "host-fs",
      originPath: "D:\\Builds\\Glimmer-arm64.apk",
      storageLocation: "persistent",
    });
    expect(snapshot.files[1]).toMatchObject({
      category: "image",
      isImage: true,
      source: "host-fs",
      storageLocation: "legacy-cache",
    });
    expect(snapshot.files[2]).toMatchObject({
      source: "dropbox",
      bucketId: "ft-item-9",
      storageLocation: "persistent",
    });
    expect(snapshot.files[3]).toMatchObject({
      source: "host-fs",
      bucketId: "host-22222222",
      originPath: "C:\\Work\\report.pdf",
      storageLocation: "persistent",
    });
    expect(snapshot.files[4]).toMatchObject({
      category: "other",
      source: "dropbox",
      storageLocation: "legacy-cache",
    });

    // Category counts & search/category filtering
    expect(countDownloadedFilesByCategory(snapshot.files)).toEqual({
      all: 5,
      image: 1,
      installer: 1,
      document: 2,
      other: 1,
    });
    expect(
      filterDownloadedMobileFiles(snapshot.files, { category: "installer" }).map((f) => f.fileName),
    ).toEqual(["Glimmer.apk"]);
    expect(
      filterDownloadedMobileFiles(snapshot.files, { category: "document", query: "work" }).map(
        (f) => f.bucketId,
      ),
    ).toEqual(["host-22222222"]);
    expect(
      filterDownloadedMobileFiles(snapshot.files, { query: "SCREENSHOT" }).map((f) => f.fileName),
    ).toEqual(["screenshot.png"]);
    expect(computeDownloadedFilesTotalBytes(snapshot.files)).toBe(snapshot.totalBytes);
  });

  it("deletes a single downloaded file along with its metadata and empty bucket directory", async () => {
    const harness = createInMemoryStorageHarness();

    harness.putFile({
      root: "persistent",
      bucket: "ft-1",
      fileName: "photo.jpg",
      sizeBytes: 250_000,
      modifiedAtMs: 1_760_000_200_000,
    });
    harness.putFile({
      root: "persistent",
      bucket: "ft-1",
      fileName: MOBILE_DOWNLOADED_FILE_META_NAME,
      sizeBytes: 120,
      textContent: serializeDownloadedFileMetadata({
        version: 1,
        bucketId: "ft-1",
        fileName: "photo.jpg",
        source: "dropbox",
        mimeType: "image/jpeg",
        downloadedAtMs: 1_760_000_200_000,
      }),
    });
    harness.putFile({
      root: "legacy",
      bucket: "host-12345678",
      fileName: "notes.txt",
      sizeBytes: 4_096,
      modifiedAtMs: 1_760_000_100_000,
    });

    configureDownloadedFilesStorage(harness.adapter);
    const before = await listDownloadedMobileFiles();
    expect(before.files).toHaveLength(2);

    const photo = before.files[0]!;
    const deleteResult = await deleteDownloadedMobileFile(photo);
    expect(deleteResult).toEqual({ deleted: true, freedBytes: 250_000 });
    expect(harness.hasPath(photo.localUri)).toBe(false);
    expect(harness.hasPath(photo.bucketDirUri!)).toBe(false);

    // Second delete on the already-removed file reports deleted: false
    const repeatDelete = await deleteDownloadedMobileFile(photo);
    expect(repeatDelete).toEqual({ deleted: false, freedBytes: 0 });

    const after = await listDownloadedMobileFiles();
    expect(after.files).toHaveLength(1);
    expect(after.files[0]?.fileName).toBe("notes.txt");
    expect(after.totalBytes).toBe(4_096);
  });

  it("clears all downloaded files across persistent and legacy cache directories including 0-byte remnants", async () => {
    const harness = createInMemoryStorageHarness();

    harness.putFile({
      root: "persistent",
      bucket: "host-aaa",
      fileName: "app.apk",
      sizeBytes: 5_000_000,
      modifiedAtMs: 1_760_000_200_000,
    });
    harness.putFile({
      root: "persistent",
      bucket: "host-aaa",
      fileName: MOBILE_DOWNLOADED_FILE_META_NAME,
      sizeBytes: 140,
      textContent: "{}",
    });
    harness.putFile({
      root: "persistent",
      bucket: "broken-zero",
      fileName: "empty.bin",
      sizeBytes: 0,
      modifiedAtMs: 1_760_000_150_000,
    });
    harness.putFile({
      root: "legacy",
      bucket: "ft-old",
      fileName: "deck.pdf",
      sizeBytes: 1_200_000,
      modifiedAtMs: 1_760_000_100_000,
    });

    const cleared = await clearAllDownloadedMobileFiles({ adapter: harness.adapter });
    expect(cleared).toEqual({
      deletedCount: 2,
      freedBytes: 6_200_000,
    });

    const remaining = await listDownloadedMobileFiles({ adapter: harness.adapter });
    expect(remaining).toEqual({ files: [], totalBytes: 0 });
    expect(harness.hasPath(`${harness.persistentRootUri}/broken-zero`)).toBe(false);
    expect(harness.hasPath(`${harness.legacyCacheRootUri}/ft-old`)).toBe(false);
  });
});
