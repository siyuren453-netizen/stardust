export const MOBILE_DOCUMENT_PICKER_CACHE_DIR = "DocumentPicker";
export const MOBILE_PUBLIC_DOWNLOAD_CACHE_DIR_PREFIX = "public-";

export const MOBILE_TEMP_CACHE_DIRS = [
  "t3-attachment-downloads",
  "t3-composer-previews",
  "t3-diagrams",
  MOBILE_DOCUMENT_PICKER_CACHE_DIR,
] as const;

const MOBILE_TEMP_CACHE_FILE_PREFIX = "t3-upload-";
const activePublicDownloadCacheDirs = new Set<string>();

export function registerActivePublicDownloadCacheDir(dirName: string): () => void {
  const trimmed = dirName.trim();
  if (!trimmed) return () => {};
  activePublicDownloadCacheDirs.add(trimmed);
  return () => {
    activePublicDownloadCacheDirs.delete(trimmed);
  };
}

export function isActivePublicDownloadCacheDir(dirName: string): boolean {
  return activePublicDownloadCacheDirs.has(dirName);
}

export interface TempCacheStorageEntry {
  readonly kind: "file" | "directory";
  readonly name: string;
  readonly uri: string;
  readonly exists: boolean;
  readonly sizeBytes?: number | undefined;
}

export interface TempCacheStorageAdapter {
  readonly cacheRootUri: string;
  readonly directoryExists: (uri: string) => Promise<boolean> | boolean;
  readonly listDirectory: (
    uri: string,
  ) => Promise<ReadonlyArray<TempCacheStorageEntry>> | ReadonlyArray<TempCacheStorageEntry>;
  readonly deleteFile: (uri: string) => Promise<void> | void;
  readonly deleteDirectory: (uri: string) => Promise<void> | void;
  readonly joinUri: (baseUri: string, ...segments: ReadonlyArray<string>) => string;
}

export interface MobileTempCacheSummary {
  readonly fileCount: number;
  readonly totalBytes: number;
}

export interface ClearMobileTempCacheResult {
  readonly deletedFiles: number;
  readonly freedBytes: number;
  readonly imageCacheCleared: boolean;
}

function readSafeBytes(value: unknown): number {
  if (typeof value === "bigint") {
    const converted = Number(value);
    return Number.isFinite(converted) && converted > 0 ? Math.round(converted) : 0;
  }
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

async function createExpoTempCacheStorageAdapter(): Promise<TempCacheStorageAdapter | null> {
  try {
    const { Directory, File, Paths } = await import("expo-file-system");
    const rawCacheRoot = Paths.cache as string | { readonly uri?: string } | undefined;
    if (!rawCacheRoot) return null;
    const cacheRootUri =
      typeof rawCacheRoot === "string"
        ? rawCacheRoot
        : typeof rawCacheRoot.uri === "string" && rawCacheRoot.uri.length > 0
          ? rawCacheRoot.uri
          : new Directory(Paths.cache).uri;
    return {
      cacheRootUri,
      directoryExists: (uri) => {
        try {
          return new Directory(uri).exists;
        } catch {
          return false;
        }
      },
      listDirectory: (uri) => {
        try {
          const dir = new Directory(uri);
          if (!dir.exists) return [];
          const entries: TempCacheStorageEntry[] = [];
          for (const item of dir.list()) {
            if (item instanceof Directory) {
              entries.push({
                kind: "directory",
                name: item.name,
                uri: item.uri,
                exists: item.exists,
              });
            } else {
              entries.push({
                kind: "file",
                name: item.name,
                uri: item.uri,
                exists: item.exists,
                sizeBytes: readSafeBytes(item.size),
              });
            }
          }
          return entries;
        } catch {
          return [];
        }
      },
      deleteFile: (uri) => {
        const file = new File(uri);
        if (file.exists) {
          file.delete();
        }
      },
      deleteDirectory: (uri) => {
        const dir = new Directory(uri);
        if (dir.exists) {
          dir.delete();
        }
      },
      joinUri: (baseUri, ...segments) => new Directory(baseUri, ...segments).uri,
    };
  } catch {
    return null;
  }
}

async function measureDirectoryRecursive(
  adapter: TempCacheStorageAdapter,
  dirUri: string,
  depth = 0,
): Promise<MobileTempCacheSummary> {
  if (depth > 8 || !(await adapter.directoryExists(dirUri))) {
    return { fileCount: 0, totalBytes: 0 };
  }
  const entries = await adapter.listDirectory(dirUri);
  let fileCount = 0;
  let totalBytes = 0;
  for (const entry of entries) {
    if (!entry.exists) continue;
    if (entry.kind === "file") {
      fileCount += 1;
      totalBytes += readSafeBytes(entry.sizeBytes);
    } else {
      const nested = await measureDirectoryRecursive(adapter, entry.uri, depth + 1);
      fileCount += nested.fileCount;
      totalBytes += nested.totalBytes;
    }
  }
  return { fileCount, totalBytes };
}

function normalizeFileUriForCompare(uri: string): string {
  return uri.trim().replace(/\\/gu, "/").replace(/\/+$/u, "");
}

export function isDocumentPickerSandboxUri(uri: string, cacheRootUri?: string): boolean {
  const normalized = normalizeFileUriForCompare(uri);
  if (!normalized.startsWith("file://")) return false;
  if (normalized.split("/").some((segment) => segment === "..")) return false;
  if (cacheRootUri) {
    const pickerRoot = `${normalizeFileUriForCompare(cacheRootUri)}/${MOBILE_DOCUMENT_PICKER_CACHE_DIR}/`;
    return normalized.startsWith(pickerRoot) && normalized.length > pickerRoot.length;
  }
  return /\/(?:cache|caches|tmp|temp)\/DocumentPicker\/[^/]+/iu.test(normalized);
}

function resolveActivePublicDownloadDirs(
  extra?: ReadonlySet<string> | ReadonlyArray<string> | undefined,
): ReadonlySet<string> {
  if (!extra) return activePublicDownloadCacheDirs;
  const merged = new Set<string>(activePublicDownloadCacheDirs);
  for (const name of extra) {
    const trimmed = name.trim();
    if (trimmed) merged.add(trimmed);
  }
  return merged;
}

function isStalePublicDownloadCacheEntry(
  entry: TempCacheStorageEntry,
  activeDirs: ReadonlySet<string>,
): boolean {
  return (
    entry.kind === "directory" &&
    entry.exists &&
    entry.name.startsWith(MOBILE_PUBLIC_DOWNLOAD_CACHE_DIR_PREFIX) &&
    entry.name.length > MOBILE_PUBLIC_DOWNLOAD_CACHE_DIR_PREFIX.length &&
    !activeDirs.has(entry.name)
  );
}

export async function cleanupDocumentPickerSandboxFile(
  uri: string,
  options?: { readonly adapter?: TempCacheStorageAdapter | undefined },
): Promise<boolean> {
  if (!uri || !uri.trim().startsWith("file://")) return false;
  const adapter = options?.adapter ?? (await createExpoTempCacheStorageAdapter());
  if (adapter) {
    if (!isDocumentPickerSandboxUri(uri, adapter.cacheRootUri)) return false;
    try {
      await adapter.deleteFile(uri);
      return true;
    } catch {
      return false;
    }
  }
  if (!isDocumentPickerSandboxUri(uri)) return false;
  try {
    const { File } = await import("expo-file-system");
    const file = new File(uri);
    if (file.exists) {
      file.delete();
    }
    return true;
  } catch {
    return false;
  }
}

export async function inspectMobileTempCacheSummary(options?: {
  readonly adapter?: TempCacheStorageAdapter | undefined;
  readonly activePublicDownloadDirs?: ReadonlySet<string> | ReadonlyArray<string> | undefined;
}): Promise<MobileTempCacheSummary> {
  const adapter = options?.adapter ?? (await createExpoTempCacheStorageAdapter());
  if (!adapter) {
    return { fileCount: 0, totalBytes: 0 };
  }
  const activePublicDirs = resolveActivePublicDownloadDirs(options?.activePublicDownloadDirs);
  let fileCount = 0;
  let totalBytes = 0;
  for (const dirName of MOBILE_TEMP_CACHE_DIRS) {
    const measured = await measureDirectoryRecursive(
      adapter,
      adapter.joinUri(adapter.cacheRootUri, dirName),
    );
    fileCount += measured.fileCount;
    totalBytes += measured.totalBytes;
  }
  if (await adapter.directoryExists(adapter.cacheRootUri)) {
    const rootEntries = await adapter.listDirectory(adapter.cacheRootUri);
    for (const entry of rootEntries) {
      if (
        entry.kind === "file" &&
        entry.exists &&
        entry.name.startsWith(MOBILE_TEMP_CACHE_FILE_PREFIX)
      ) {
        fileCount += 1;
        totalBytes += readSafeBytes(entry.sizeBytes);
        continue;
      }
      if (isStalePublicDownloadCacheEntry(entry, activePublicDirs)) {
        const measured = await measureDirectoryRecursive(adapter, entry.uri);
        fileCount += measured.fileCount;
        totalBytes += measured.totalBytes;
      }
    }
  }
  return { fileCount, totalBytes };
}

export async function clearMobileTempCaches(options?: {
  readonly adapter?: TempCacheStorageAdapter | undefined;
  readonly clearImageCache?: (() => Promise<void>) | undefined;
  readonly activePublicDownloadDirs?: ReadonlySet<string> | ReadonlyArray<string> | undefined;
}): Promise<ClearMobileTempCacheResult> {
  const adapter = options?.adapter ?? (await createExpoTempCacheStorageAdapter());
  const activePublicDirs = resolveActivePublicDownloadDirs(options?.activePublicDownloadDirs);
  let deletedFiles = 0;
  let freedBytes = 0;

  if (adapter) {
    for (const dirName of MOBILE_TEMP_CACHE_DIRS) {
      const dirUri = adapter.joinUri(adapter.cacheRootUri, dirName);
      if (!(await adapter.directoryExists(dirUri))) continue;
      const measured = await measureDirectoryRecursive(adapter, dirUri);
      try {
        await adapter.deleteDirectory(dirUri);
        deletedFiles += measured.fileCount;
        freedBytes += measured.totalBytes;
      } catch {
        // Continue clearing other cache directories even if one file is temporarily locked.
      }
    }

    if (await adapter.directoryExists(adapter.cacheRootUri)) {
      const rootEntries = await adapter.listDirectory(adapter.cacheRootUri);
      for (const entry of rootEntries) {
        if (
          entry.kind === "file" &&
          entry.exists &&
          entry.name.startsWith(MOBILE_TEMP_CACHE_FILE_PREFIX)
        ) {
          try {
            await adapter.deleteFile(entry.uri);
            deletedFiles += 1;
            freedBytes += readSafeBytes(entry.sizeBytes);
          } catch {
            // Ignore individual locked temporary upload files.
          }
          continue;
        }
        if (isStalePublicDownloadCacheEntry(entry, activePublicDirs)) {
          const measured = await measureDirectoryRecursive(adapter, entry.uri);
          try {
            await adapter.deleteDirectory(entry.uri);
            deletedFiles += measured.fileCount;
            freedBytes += measured.totalBytes;
          } catch {
            // Ignore active or locked public download staging directories.
          }
        }
      }
    }
  }

  let imageCacheCleared = false;
  if (options?.clearImageCache) {
    try {
      await options.clearImageCache();
      imageCacheCleared = true;
    } catch {
      imageCacheCleared = false;
    }
  }

  return { deletedFiles, freedBytes, imageCacheCleared };
}
