export const MOBILE_DOWNLOADED_FILES_DIR_NAME = "glimmer-downloads";
export const MOBILE_LEGACY_DOWNLOADED_FILES_DIR_NAME = "file-transfer";
export const MOBILE_DOWNLOADED_FILE_META_NAME = ".glimmer-download-meta.json";

export type DownloadedFileSource = "dropbox" | "host-fs";
export type DownloadedFileStorageLocation = "persistent" | "legacy-cache" | "public-downloads";
export type DownloadedFileCategory = "all" | "installer" | "image" | "document" | "other";
export type DownloadedFileConcreteCategory = Exclude<DownloadedFileCategory, "all">;

export interface DownloadedFileCategoryOption {
  readonly id: DownloadedFileCategory;
  readonly label: string;
}

/* oxlint-disable t3code/no-untranslated-copy -- custom mobile downloaded files helper intentionally uses concise Chinese category and source labels */
export const DOWNLOADED_FILE_CATEGORY_OPTIONS: ReadonlyArray<DownloadedFileCategoryOption> =
  Object.freeze([
    Object.freeze({ id: "all", label: "全部" }),
    Object.freeze({ id: "image", label: "图片" }),
    Object.freeze({ id: "installer", label: "安装包" }),
    Object.freeze({ id: "document", label: "文档" }),
    Object.freeze({ id: "other", label: "其他" }),
  ]);

export interface DownloadedFileMetadata {
  readonly version: 1;
  readonly bucketId: string;
  readonly fileName: string;
  readonly originalName?: string | undefined;
  readonly source: DownloadedFileSource;
  readonly originPath?: string | undefined;
  readonly sourceLabel?: string | undefined;
  readonly mimeType: string;
  readonly sizeBytes?: number | undefined;
  readonly downloadedAtMs: number;
  readonly publicDownloadUri?: string | undefined;
}

export interface PublicDownloadInfo {
  readonly uri: string;
  readonly displayName: string;
  readonly relativePath: string;
  readonly sizeBytes: number;
}

type AndroidDownloadActionResult = {
  readonly status: "opened" | "shared" | "missing" | "no-handler" | "needs-install-permission";
};

interface AndroidDownloadedFilesModule {
  saveFileToPublicDownloads(
    sourceUri: string,
    fileName: string,
    mimeType: string,
  ): Promise<PublicDownloadInfo>;
  getPublicDownloadInfo(uri: string): Promise<PublicDownloadInfo | null>;
  deletePublicDownload(uri: string): Promise<boolean>;
  openDownloadedFile(uri: string, mimeType: string): Promise<AndroidDownloadActionResult>;
  shareDownloadedFile(
    uri: string,
    mimeType: string,
    title: string,
  ): Promise<AndroidDownloadActionResult>;
}

export async function getAndroidDownloadedFilesModule(): Promise<AndroidDownloadedFilesModule> {
  const { requireNativeModule } = await import("expo");
  return requireNativeModule<AndroidDownloadedFilesModule>("T3NativeControls");
}

export async function performAndroidDownloadAction(
  native: Pick<AndroidDownloadedFilesModule, "openDownloadedFile" | "shareDownloadedFile">,
  action: "open" | "share",
  input: { readonly localUri: string; readonly mimeType: string; readonly dialogTitle: string },
): Promise<{ readonly missing: boolean; readonly message: string } | null> {
  const { status } =
    action === "share"
      ? await native.shareDownloadedFile(input.localUri, input.mimeType, input.dialogTitle)
      : await native.openDownloadedFile(input.localUri, input.mimeType);
  switch (status) {
    case "opened":
    case "shared":
      return null;
    case "missing":
      return { missing: true, message: "本地文件已不存在，已刷新列表。" };
    case "needs-install-permission":
      return {
        missing: false,
        message: "请在系统设置里开启允许微光安装应用，再返回点一次安装。",
      };
    case "no-handler":
      return {
        missing: false,
        message: action === "share" ? "没有应用可以接收这个文件。" : "没有应用可以打开这个文件。",
      };
  }
}

export interface DownloadedMobileFile {
  readonly id: string;
  readonly bucketId: string;
  readonly name: string;
  readonly fileName: string;
  readonly localUri: string;
  readonly bucketDirUri: string | null;
  readonly sizeBytes: number;
  readonly mimeType: string;
  readonly isImage: boolean;
  readonly category: DownloadedFileConcreteCategory;
  readonly source: DownloadedFileSource;
  readonly originPath?: string | undefined;
  readonly sourceLabel?: string | undefined;
  readonly downloadedAtMs: number;
  readonly storageLocation: DownloadedFileStorageLocation;
}

export interface DownloadedMobileFilesSnapshot {
  readonly files: ReadonlyArray<DownloadedMobileFile>;
  readonly totalBytes: number;
}

export interface DeleteDownloadedMobileFileResult {
  readonly deleted: boolean;
  readonly freedBytes: number;
  readonly failed?: true;
}

export interface ClearDownloadedMobileFilesResult {
  readonly deletedCount: number;
  readonly freedBytes: number;
  readonly failedCount?: number;
}

export interface StorageFileEntry {
  readonly kind: "file";
  readonly name: string;
  readonly uri: string;
  readonly exists: boolean;
  readonly sizeBytes: number;
  readonly modifiedAtMs: number | null;
}

export interface StorageDirectoryEntry {
  readonly kind: "directory";
  readonly name: string;
  readonly uri: string;
  readonly exists: boolean;
}

export type StorageEntry = StorageFileEntry | StorageDirectoryEntry;

export interface DownloadedFilesStorageAdapter {
  readonly persistentRootUri: string;
  readonly legacyCacheRootUri: string;
  readonly directoryExists: (dirUri: string) => Promise<boolean> | boolean;
  readonly listDirectory: (
    dirUri: string,
  ) => Promise<ReadonlyArray<StorageEntry>> | ReadonlyArray<StorageEntry>;
  readonly readTextFile: (fileUri: string) => Promise<string | null> | string | null;
  readonly writeTextFile: (fileUri: string, content: string) => Promise<void> | void;
  readonly deleteFile: (fileUri: string) => Promise<void> | void;
  readonly deleteDirectory: (dirUri: string) => Promise<void> | void;
  readonly joinUri: (baseUri: string, ...segments: ReadonlyArray<string>) => string;
  readonly getPublicDownloadInfo?: (uri: string) => Promise<PublicDownloadInfo | null>;
  readonly deleteDownload?: (uri: string) => Promise<boolean>;
}

const IGNORED_SYSTEM_FILE_NAMES: ReadonlySet<string> = new Set([
  MOBILE_DOWNLOADED_FILE_META_NAME,
  ".DS_Store",
  "Thumbs.db",
]);

const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "heic",
  "heif",
  "bmp",
  "avif",
]);

const INSTALLER_EXTENSIONS: ReadonlySet<string> = new Set([
  "apk",
  "ipa",
  "aab",
  "xapk",
  "apks",
  "exe",
  "msi",
  "dmg",
  "pkg",
  "deb",
  "rpm",
  "appimage",
]);

const DOCUMENT_EXTENSIONS: ReadonlySet<string> = new Set([
  "pdf",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "txt",
  "md",
  "markdown",
  "csv",
  "rtf",
  "epub",
  "pages",
  "numbers",
  "key",
  "odt",
  "ods",
  "odp",
  "json",
  "xml",
  "yaml",
  "yml",
  "log",
  "html",
  "htm",
]);

let configuredStorageAdapter: DownloadedFilesStorageAdapter | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readFiniteNumber(value: unknown): number | null {
  if (typeof value === "bigint") {
    const converted = Number(value);
    return Number.isFinite(converted) ? converted : null;
  }
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function normalizeEpochMs(raw: unknown): number | null {
  const num = readFiniteNumber(raw);
  if (num === null || num <= 0) return null;
  // Normalize Unix seconds into milliseconds when native stats return second-precision timestamps.
  return num < 10_000_000_000 ? Math.round(num * 1_000) : Math.round(num);
}

function extractExtension(fileName: string): string {
  const baseName = fileName.split(/[/\\]/u).pop()?.trim() ?? "";
  const dotIndex = baseName.lastIndexOf(".");
  if (dotIndex <= 0 || dotIndex === baseName.length - 1) return "";
  return baseName.slice(dotIndex + 1).toLowerCase();
}

export function inferDownloadedFileMimeType(fileName: string): string {
  const ext = extractExtension(fileName);
  switch (ext) {
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "heic":
      return "image/heic";
    case "heif":
      return "image/heif";
    case "bmp":
      return "image/bmp";
    case "avif":
      return "image/avif";
    case "svg":
      return "image/svg+xml";
    case "apk":
      return "application/vnd.android.package-archive";
    case "pdf":
      return "application/pdf";
    case "doc":
      return "application/msword";
    case "docx":
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    case "xls":
      return "application/vnd.ms-excel";
    case "xlsx":
      return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    case "ppt":
      return "application/vnd.ms-powerpoint";
    case "pptx":
      return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
    case "txt":
    case "md":
    case "markdown":
    case "log":
      return "text/plain";
    case "csv":
      return "text/csv";
    case "json":
      return "application/json";
    case "html":
    case "htm":
      return "text/html";
    case "xml":
      return "application/xml";
    case "rtf":
      return "application/rtf";
    case "epub":
      return "application/epub+zip";
    case "zip":
      return "application/zip";
    case "mp4":
    case "m4v":
      return "video/mp4";
    case "mov":
      return "video/quicktime";
    case "mp3":
      return "audio/mpeg";
    case "wav":
      return "audio/wav";
    case "m4a":
      return "audio/mp4";
    default:
      return "application/octet-stream";
  }
}

export function isDownloadedImageFile(fileName: string, mimeType?: string): boolean {
  const ext = extractExtension(fileName);
  if (IMAGE_EXTENSIONS.has(ext)) return true;
  if (!mimeType) return false;
  const normalized = mimeType.trim().toLowerCase();
  return normalized.startsWith("image/") && normalized !== "image/svg+xml";
}

export function classifyDownloadedFileCategory(
  fileName: string,
  mimeType?: string,
): DownloadedFileConcreteCategory {
  const ext = extractExtension(fileName);
  const normalizedMime = mimeType?.trim().toLowerCase() ?? "";
  if (
    INSTALLER_EXTENSIONS.has(ext) ||
    normalizedMime === "application/vnd.android.package-archive"
  ) {
    return "installer";
  }
  if (isDownloadedImageFile(fileName, normalizedMime)) {
    return "image";
  }
  if (
    DOCUMENT_EXTENSIONS.has(ext) ||
    normalizedMime.startsWith("text/") ||
    normalizedMime === "application/pdf" ||
    normalizedMime === "application/json" ||
    normalizedMime === "application/rtf" ||
    normalizedMime === "application/epub+zip" ||
    normalizedMime.includes("word") ||
    normalizedMime.includes("excel") ||
    normalizedMime.includes("spreadsheet") ||
    normalizedMime.includes("presentation") ||
    normalizedMime.includes("powerpoint")
  ) {
    return "document";
  }
  return "other";
}

export function inferDownloadedFileSourceFromBucket(bucketId: string): DownloadedFileSource {
  return bucketId.startsWith("host-") ? "host-fs" : "dropbox";
}

export function formatDownloadedFileSourceLabel(source: DownloadedFileSource): string {
  return source === "host-fs" ? "电脑文件" : "中转箱";
}

export function serializeDownloadedFileMetadata(metadata: DownloadedFileMetadata): string {
  return JSON.stringify(metadata);
}

export function parseDownloadedFileMetadata(raw: string | null): DownloadedFileMetadata | null {
  if (!raw || raw.trim().length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    const fileName = typeof parsed.fileName === "string" ? parsed.fileName.trim() : "";
    if (fileName.length === 0) return null;
    const bucketId = typeof parsed.bucketId === "string" ? parsed.bucketId.trim() : "";
    const source: DownloadedFileSource =
      parsed.source === "host-fs" || parsed.source === "dropbox"
        ? parsed.source
        : inferDownloadedFileSourceFromBucket(bucketId);
    const originalName =
      typeof parsed.originalName === "string" && parsed.originalName.trim().length > 0
        ? parsed.originalName.trim()
        : undefined;
    const originPath =
      typeof parsed.originPath === "string" && parsed.originPath.trim().length > 0
        ? parsed.originPath.trim()
        : undefined;
    const sourceLabel =
      typeof parsed.sourceLabel === "string" && parsed.sourceLabel.trim().length > 0
        ? parsed.sourceLabel.trim()
        : undefined;
    const mimeType =
      typeof parsed.mimeType === "string" && parsed.mimeType.trim().length > 0
        ? parsed.mimeType.trim()
        : inferDownloadedFileMimeType(fileName);
    const sizeBytesRaw = readFiniteNumber(parsed.sizeBytes);
    const sizeBytes =
      sizeBytesRaw !== null && sizeBytesRaw > 0 ? Math.round(sizeBytesRaw) : undefined;
    const downloadedAtMs = normalizeEpochMs(parsed.downloadedAtMs) ?? 0;
    const publicDownloadUri =
      typeof parsed.publicDownloadUri === "string" &&
      /^(?:content:\/\/media\/|file:\/\/\/)/u.test(parsed.publicDownloadUri)
        ? parsed.publicDownloadUri
        : undefined;

    return {
      version: 1,
      bucketId,
      fileName,
      ...(originalName !== undefined ? { originalName } : {}),
      source,
      ...(originPath !== undefined ? { originPath } : {}),
      ...(sourceLabel !== undefined ? { sourceLabel } : {}),
      mimeType,
      ...(sizeBytes !== undefined ? { sizeBytes } : {}),
      downloadedAtMs,
      ...(publicDownloadUri ? { publicDownloadUri } : {}),
    };
  } catch {
    return null;
  }
}

export function computeDownloadedFilesTotalBytes(
  files: ReadonlyArray<Pick<DownloadedMobileFile, "sizeBytes">>,
): number {
  let total = 0;
  for (const file of files) {
    if (Number.isFinite(file.sizeBytes) && file.sizeBytes > 0) {
      total += file.sizeBytes;
    }
  }
  return total;
}

export function filterDownloadedMobileFiles(
  files: ReadonlyArray<DownloadedMobileFile>,
  options: {
    readonly query?: string | undefined;
    readonly category?: DownloadedFileCategory | undefined;
  } = {},
): ReadonlyArray<DownloadedMobileFile> {
  const category = options.category ?? "all";
  const normalizedQuery = options.query?.trim().toLowerCase() ?? "";
  if (category === "all" && normalizedQuery.length === 0) {
    return files;
  }
  return files.filter((file) => {
    if (category !== "all" && file.category !== category) {
      return false;
    }
    if (normalizedQuery.length === 0) {
      return true;
    }
    const inName = file.name.toLowerCase().includes(normalizedQuery);
    const inFileName = file.fileName.toLowerCase().includes(normalizedQuery);
    const inOriginPath = file.originPath
      ? file.originPath.toLowerCase().includes(normalizedQuery)
      : false;
    return inName || inFileName || inOriginPath;
  });
}

export function countDownloadedFilesByCategory(
  files: ReadonlyArray<Pick<DownloadedMobileFile, "category">>,
): Readonly<Record<DownloadedFileCategory, number>> {
  let image = 0;
  let installer = 0;
  let document = 0;
  let other = 0;
  for (const file of files) {
    switch (file.category) {
      case "image":
        image += 1;
        break;
      case "installer":
        installer += 1;
        break;
      case "document":
        document += 1;
        break;
      case "other":
        other += 1;
        break;
    }
  }
  return {
    all: files.length,
    image,
    installer,
    document,
    other,
  };
}

export function configureDownloadedFilesStorage(
  adapter: DownloadedFilesStorageAdapter | null,
): void {
  configuredStorageAdapter = adapter;
}

export async function createExpoDownloadedFilesStorageAdapter(): Promise<DownloadedFilesStorageAdapter | null> {
  try {
    const { Directory, File, Paths } = await import("expo-file-system");
    const { getNativePlatformOS } = await import("./nativePlatform");
    const android =
      getNativePlatformOS() === "android" ? await getAndroidDownloadedFilesModule() : null;
    const persistentRoot = new Directory(Paths.document, MOBILE_DOWNLOADED_FILES_DIR_NAME);
    const legacyCacheRoot = new Directory(Paths.cache, MOBILE_LEGACY_DOWNLOADED_FILES_DIR_NAME);

    return {
      persistentRootUri: persistentRoot.uri,
      legacyCacheRootUri: legacyCacheRoot.uri,
      directoryExists: (dirUri) => {
        try {
          return new Directory(dirUri).exists;
        } catch {
          return false;
        }
      },
      listDirectory: (dirUri) => {
        try {
          const dir = new Directory(dirUri);
          if (!dir.exists) return [];
          const listed = dir.list();
          const entries: StorageEntry[] = [];
          for (const item of listed) {
            if (item instanceof Directory) {
              entries.push({
                kind: "directory",
                name: item.name,
                uri: item.uri,
                exists: item.exists,
              });
            } else {
              const sizeNum = readFiniteNumber(item.size) ?? 0;
              const modifiedAtMs =
                normalizeEpochMs(item.lastModified) ??
                normalizeEpochMs(item.modificationTime) ??
                normalizeEpochMs(item.creationTime);
              entries.push({
                kind: "file",
                name: item.name,
                uri: item.uri,
                exists: item.exists,
                sizeBytes: sizeNum > 0 ? Math.round(sizeNum) : 0,
                modifiedAtMs,
              });
            }
          }
          return entries;
        } catch {
          return [];
        }
      },
      readTextFile: async (fileUri) => {
        try {
          const file = new File(fileUri);
          if (!file.exists) return null;
          return await file.text();
        } catch {
          return null;
        }
      },
      writeTextFile: async (fileUri, content) => {
        const file = new File(fileUri);
        file.create({ intermediates: true, overwrite: true });
        await file.write(content);
      },
      deleteFile: (fileUri) => {
        const file = new File(fileUri);
        if (file.exists) {
          file.delete();
        }
      },
      deleteDirectory: (dirUri) => {
        const dir = new Directory(dirUri);
        if (dir.exists) {
          dir.delete();
        }
      },
      joinUri: (baseUri, ...segments) => new File(new Directory(baseUri), ...segments).uri,
      ...(android
        ? {
            getPublicDownloadInfo: (uri: string) => android.getPublicDownloadInfo(uri),
            deleteDownload: (uri: string) => android.deletePublicDownload(uri),
          }
        : {}),
    };
  } catch {
    return null;
  }
}

async function resolveStorageAdapter(
  override?: DownloadedFilesStorageAdapter | undefined,
): Promise<DownloadedFilesStorageAdapter | null> {
  if (override) return override;
  if (configuredStorageAdapter) return configuredStorageAdapter;
  return createExpoDownloadedFilesStorageAdapter();
}

function isUserVisibleFileEntry(entry: StorageFileEntry): boolean {
  if (IGNORED_SYSTEM_FILE_NAMES.has(entry.name)) return false;
  if (!entry.exists) return false;
  if (!Number.isFinite(entry.sizeBytes) || entry.sizeBytes <= 0) return false;
  return true;
}

function buildDownloadedEntry(input: {
  readonly file: StorageFileEntry;
  readonly bucketId: string;
  readonly bucketDirUri: string | null;
  readonly storageLocation: DownloadedFileStorageLocation;
  readonly metadata: DownloadedFileMetadata | null;
}): DownloadedMobileFile {
  const { file, bucketId, bucketDirUri, storageLocation } = input;
  const metaMatches =
    input.metadata !== null &&
    (storageLocation === "public-downloads" || input.metadata.fileName === file.name);
  const meta = metaMatches ? input.metadata : null;
  const mimeType =
    meta && meta.mimeType.trim().length > 0
      ? meta.mimeType.trim()
      : inferDownloadedFileMimeType(file.name);
  const name =
    storageLocation !== "public-downloads" &&
    meta?.originalName &&
    meta.originalName.trim().length > 0
      ? meta.originalName.trim()
      : file.name;
  const source = meta?.source ?? inferDownloadedFileSourceFromBucket(bucketId);
  const downloadedAtMs =
    meta && meta.downloadedAtMs > 0 ? meta.downloadedAtMs : (file.modifiedAtMs ?? 0);

  return {
    id: file.uri,
    bucketId,
    name,
    fileName: file.name,
    localUri: file.uri,
    bucketDirUri,
    sizeBytes: Math.round(file.sizeBytes),
    mimeType,
    isImage: isDownloadedImageFile(file.name, mimeType),
    category: classifyDownloadedFileCategory(file.name, mimeType),
    source,
    ...(meta?.originPath !== undefined ? { originPath: meta.originPath } : {}),
    ...(meta?.sourceLabel !== undefined ? { sourceLabel: meta.sourceLabel } : {}),
    downloadedAtMs,
    storageLocation,
  };
}

async function scanRootDirectory(
  adapter: DownloadedFilesStorageAdapter,
  rootUri: string,
  storageLocation: DownloadedFileStorageLocation,
): Promise<ReadonlyArray<DownloadedMobileFile>> {
  const exists = await adapter.directoryExists(rootUri);
  if (!exists) return [];

  const rootEntries = await adapter.listDirectory(rootUri);
  const results: DownloadedMobileFile[] = [];

  for (const entry of rootEntries) {
    if (entry.kind === "file") {
      if (!isUserVisibleFileEntry(entry)) continue;
      results.push(
        buildDownloadedEntry({
          file: entry,
          bucketId: "",
          bucketDirUri: null,
          storageLocation,
          metadata: null,
        }),
      );
      continue;
    }

    if (!entry.exists) continue;
    const children = await adapter.listDirectory(entry.uri);
    const metaUri = adapter.joinUri(entry.uri, MOBILE_DOWNLOADED_FILE_META_NAME);
    const rawMeta = await adapter.readTextFile(metaUri);
    const metadata = parseDownloadedFileMetadata(rawMeta);

    if (metadata?.publicDownloadUri && storageLocation === "persistent") {
      const uri = metadata.publicDownloadUri;
      const stored = await adapter.getPublicDownloadInfo?.(uri).catch(() => undefined);
      if (stored === null) continue;
      const resolvedSizeBytes =
        stored && stored.sizeBytes > 0 ? stored.sizeBytes : (metadata.sizeBytes ?? 0);
      results.push(
        buildDownloadedEntry({
          file: {
            kind: "file",
            uri,
            name: stored?.displayName ?? metadata.fileName,
            sizeBytes: resolvedSizeBytes,
            exists: true,
            modifiedAtMs: null,
          },
          bucketId: metadata.bucketId,
          bucketDirUri: entry.uri,
          storageLocation: "public-downloads",
          metadata,
        }),
      );
      continue;
    }

    for (const child of children) {
      if (child.kind !== "file" || !isUserVisibleFileEntry(child)) continue;
      results.push(
        buildDownloadedEntry({
          file: child,
          bucketId: entry.name,
          bucketDirUri: entry.uri,
          storageLocation,
          metadata,
        }),
      );
    }
  }

  return results;
}

export async function listDownloadedMobileFiles(options?: {
  readonly adapter?: DownloadedFilesStorageAdapter | undefined;
}): Promise<DownloadedMobileFilesSnapshot> {
  const adapter = await resolveStorageAdapter(options?.adapter);
  if (!adapter) {
    return { files: [], totalBytes: 0 };
  }

  const [persistentFiles, legacyFiles] = await Promise.all([
    scanRootDirectory(adapter, adapter.persistentRootUri, "persistent"),
    scanRootDirectory(adapter, adapter.legacyCacheRootUri, "legacy-cache"),
  ]);

  const combined = [...persistentFiles, ...legacyFiles].sort((left, right) => {
    if (right.downloadedAtMs !== left.downloadedAtMs) {
      return right.downloadedAtMs - left.downloadedAtMs;
    }
    const nameDiff = left.name.localeCompare(right.name);
    if (nameDiff !== 0) return nameDiff;
    return left.localUri.localeCompare(right.localUri);
  });

  return {
    files: combined,
    totalBytes: computeDownloadedFilesTotalBytes(combined),
  };
}

export async function deleteDownloadedMobileFile(
  entry: Pick<DownloadedMobileFile, "localUri" | "fileName" | "sizeBytes" | "bucketDirUri"> &
    Partial<Pick<DownloadedMobileFile, "storageLocation">>,
  options?: {
    readonly adapter?: DownloadedFilesStorageAdapter | undefined;
  },
): Promise<DeleteDownloadedMobileFileResult> {
  const adapter = await resolveStorageAdapter(options?.adapter);
  if (!adapter) {
    return { deleted: false, freedBytes: 0, failed: true };
  }
  if (entry.storageLocation === "public-downloads" && entry.bucketDirUri) {
    return deleteIndexedPublicDownload(
      adapter,
      entry.localUri,
      entry.bucketDirUri,
      entry.sizeBytes,
    );
  }

  let deleted = false;
  let actualSizeBytes = Math.max(0, Math.round(entry.sizeBytes));

  if (entry.bucketDirUri !== null) {
    if (await adapter.directoryExists(entry.bucketDirUri)) {
      const beforeChildren = await adapter.listDirectory(entry.bucketDirUri);
      const matchedFile = beforeChildren.find(
        (child): child is StorageFileEntry =>
          child.kind === "file" && (child.uri === entry.localUri || child.name === entry.fileName),
      );
      if (matchedFile && matchedFile.exists) {
        if (Number.isFinite(matchedFile.sizeBytes) && matchedFile.sizeBytes > 0) {
          actualSizeBytes = Math.round(matchedFile.sizeBytes);
        }
        try {
          await adapter.deleteFile(matchedFile.uri);
          deleted = true;
        } catch {
          return { deleted: false, freedBytes: 0, failed: true };
        }
      }
    }
  } else {
    const candidateRoots = [adapter.persistentRootUri, adapter.legacyCacheRootUri];
    for (const rootUri of candidateRoots) {
      if (!(await adapter.directoryExists(rootUri))) continue;
      const rootChildren = await adapter.listDirectory(rootUri);
      const matchedFile = rootChildren.find(
        (child): child is StorageFileEntry =>
          child.kind === "file" && child.uri === entry.localUri && child.exists,
      );
      if (!matchedFile) continue;
      if (Number.isFinite(matchedFile.sizeBytes) && matchedFile.sizeBytes > 0) {
        actualSizeBytes = Math.round(matchedFile.sizeBytes);
      }
      try {
        await adapter.deleteFile(matchedFile.uri);
        deleted = true;
      } catch {
        return { deleted: false, freedBytes: 0, failed: true };
      }
      break;
    }
  }

  if (entry.bucketDirUri && (await adapter.directoryExists(entry.bucketDirUri))) {
    const remainingChildren = await adapter.listDirectory(entry.bucketDirUri);
    const remainingRealEntries = remainingChildren.filter((child) => {
      if (child.kind === "directory") return child.exists;
      return child.exists && !IGNORED_SYSTEM_FILE_NAMES.has(child.name);
    });

    const metaUri = adapter.joinUri(entry.bucketDirUri, MOBILE_DOWNLOADED_FILE_META_NAME);
    if (remainingRealEntries.length === 0) {
      try {
        await adapter.deleteFile(metaUri);
      } catch {
        // Ignore missing metadata during empty directory cleanup.
      }
      try {
        await adapter.deleteDirectory(entry.bucketDirUri);
      } catch {
        // Ignore directory removal failure if already removed.
      }
    } else {
      const rawMeta = await adapter.readTextFile(metaUri);
      const parsedMeta = parseDownloadedFileMetadata(rawMeta);
      if (parsedMeta && parsedMeta.fileName === entry.fileName) {
        try {
          await adapter.deleteFile(metaUri);
        } catch {
          // Ignore metadata cleanup failure.
        }
      }
    }
  }

  return {
    deleted,
    freedBytes: deleted ? actualSizeBytes : 0,
  };
}

async function deleteIndexedPublicDownload(
  adapter: DownloadedFilesStorageAdapter,
  uri: string,
  bucketDirUri: string,
  sizeBytes: number,
): Promise<DeleteDownloadedMobileFileResult> {
  if (!adapter.deleteDownload) return { deleted: false, freedBytes: 0, failed: true };
  let deleted: boolean;
  try {
    deleted = await adapter.deleteDownload(uri);
  } catch {
    return { deleted: false, freedBytes: 0, failed: true };
  }
  try {
    await adapter.deleteDirectory(bucketDirUri);
  } catch {
    // A missing public file is excluded from the next scan even if its index could not be removed.
  }
  return { deleted, freedBytes: deleted ? sizeBytes : 0 };
}

async function clearRootDirectory(
  adapter: DownloadedFilesStorageAdapter,
  rootUri: string,
): Promise<ClearDownloadedMobileFilesResult> {
  const exists = await adapter.directoryExists(rootUri);
  if (!exists) {
    return { deletedCount: 0, freedBytes: 0 };
  }

  const rootEntries = await adapter.listDirectory(rootUri);
  let deletedCount = 0;
  let freedBytes = 0;
  let failedCount = 0;

  for (const entry of rootEntries) {
    if (entry.kind === "file") {
      const counted = isUserVisibleFileEntry(entry);
      const fileSize = counted ? Math.round(entry.sizeBytes) : 0;
      try {
        await adapter.deleteFile(entry.uri);
        if (counted) {
          deletedCount += 1;
          freedBytes += fileSize;
        }
      } catch {
        if (counted) failedCount += 1;
      }
      continue;
    }

    if (!entry.exists) continue;
    if (rootUri === adapter.persistentRootUri) {
      const metadata = parseDownloadedFileMetadata(
        await adapter.readTextFile(adapter.joinUri(entry.uri, MOBILE_DOWNLOADED_FILE_META_NAME)),
      );
      if (metadata?.publicDownloadUri) {
        const result = await deleteIndexedPublicDownload(
          adapter,
          metadata.publicDownloadUri,
          entry.uri,
          metadata.sizeBytes ?? 0,
        );
        if (result.deleted) {
          deletedCount += 1;
          freedBytes += result.freedBytes;
        }
        if (result.failed) failedCount += 1;
        continue;
      }
    }
    const children = await adapter.listDirectory(entry.uri);
    let bucketFileCount = 0;
    let bucketBytes = 0;
    for (const child of children) {
      if (child.kind === "file" && isUserVisibleFileEntry(child)) {
        bucketFileCount += 1;
        bucketBytes += Math.round(child.sizeBytes);
      }
    }
    try {
      await adapter.deleteDirectory(entry.uri);
      deletedCount += bucketFileCount;
      freedBytes += bucketBytes;
    } catch {
      failedCount += bucketFileCount;
    }
  }

  return { deletedCount, freedBytes, ...(failedCount > 0 ? { failedCount } : {}) };
}

export async function clearAllDownloadedMobileFiles(options?: {
  readonly adapter?: DownloadedFilesStorageAdapter | undefined;
}): Promise<ClearDownloadedMobileFilesResult> {
  const adapter = await resolveStorageAdapter(options?.adapter);
  if (!adapter) {
    return { deletedCount: 0, freedBytes: 0 };
  }

  const persistentResult = await clearRootDirectory(adapter, adapter.persistentRootUri);
  const legacyResult = await clearRootDirectory(adapter, adapter.legacyCacheRootUri);
  const failedCount = (persistentResult.failedCount ?? 0) + (legacyResult.failedCount ?? 0);

  return {
    deletedCount: persistentResult.deletedCount + legacyResult.deletedCount,
    freedBytes: persistentResult.freedBytes + legacyResult.freedBytes,
    ...(failedCount > 0 ? { failedCount } : {}),
  };
}
/* oxlint-enable t3code/no-untranslated-copy */
