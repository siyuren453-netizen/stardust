// @effect-diagnostics nodeBuiltinImport:off -- Host filesystem browsing, drive probing, and streaming file I/O require Node fs, os, path, and crypto APIs.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Option from "effect/Option";
import * as Mime from "effect/http/Mime";
import {
  OPEN_READ_NOFOLLOW_FLAGS,
  HostFsValidationError,
  HostFsBinaryFileError,
  HostFsForbiddenError,
  type HostFsError,
  mapFsError,
  validateAndResolveHostPath,
  isProtectedSystemPath,
  verifyNoSymlinkInPath,
} from "./fileTransferHostFsSecurity.ts";

export const HOST_FS_TEXT_PREVIEW_MAX_BYTES = 256 * 1024;

export const DOWNLOAD_MIME_TYPE_PATTERN = /^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/;
export const XML_DOCUMENT_MIME_TYPE_PATTERN = /(?:\/xml(?:$|-)|\+xml$)/i;

const SAFE_RASTER_MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
};

export interface HostFsTextPreviewResult {
  readonly kind: "text";
  readonly content: string;
  readonly truncated: boolean;
  readonly sizeBytes: number;
  readonly mimeType: string;
}

export function isSafeRasterImageFileName(fileName: string): boolean {
  const ext = NodePath.extname(fileName).toLowerCase();
  return Object.hasOwn(SAFE_RASTER_MIME_BY_EXTENSION, ext);
}

export function getSafeRasterImageMimeType(fileName: string): string | null {
  const ext = NodePath.extname(fileName).toLowerCase();
  return SAFE_RASTER_MIME_BY_EXTENSION[ext] ?? null;
}

const KNOWN_BINARY_FILE_EXTENSIONS: ReadonlySet<string> = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".bmp",
  ".avif",
  ".ico",
  ".icns",
  ".tif",
  ".tiff",
  ".heic",
  ".heif",
  ".psd",
  ".pdf",
  ".zip",
  ".gz",
  ".tgz",
  ".bz2",
  ".xz",
  ".zst",
  ".7z",
  ".rar",
  ".tar",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".bin",
  ".wasm",
  ".ipa",
  ".apk",
  ".aab",
  ".dmg",
  ".pkg",
  ".msi",
  ".deb",
  ".rpm",
  ".iso",
  ".mp3",
  ".wav",
  ".flac",
  ".ogg",
  ".m4a",
  ".aac",
  ".mp4",
  ".mov",
  ".avi",
  ".mkv",
  ".webm",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".sqlite",
  ".sqlite3",
  ".db",
  ".docx",
  ".xlsx",
  ".pptx",
  ".doc",
  ".xls",
  ".ppt",
]);

const KNOWN_BINARY_EXACT_MIME_TYPES: ReadonlySet<string> = new Set([
  "application/pdf",
  "application/zip",
  "application/gzip",
  "application/x-gzip",
  "application/x-tar",
  "application/x-bzip2",
  "application/x-xz",
  "application/x-7z-compressed",
  "application/vnd.rar",
  "application/x-rar-compressed",
  "application/wasm",
  "application/x-msdownload",
  "application/x-dosexec",
  "application/x-mach-binary",
  "application/x-elf",
  "application/vnd.sqlite3",
  "application/x-sqlite3",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

const TEXT_PREVIEW_MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  ".txt": "text/plain",
  ".log": "text/plain",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".json": "application/json",
  ".jsonc": "application/json",
  ".jsonl": "application/x-ndjson",
  ".yaml": "application/yaml",
  ".yml": "application/yaml",
  ".toml": "application/toml",
  ".csv": "text/csv",
  ".tsv": "text/tab-separated-values",
  ".xml": "application/xml",
  ".svg": "image/svg+xml",
  ".html": "text/html",
  ".htm": "text/html",
  ".css": "text/css",
  ".scss": "text/x-scss",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".cjs": "text/javascript",
  ".jsx": "text/javascript",
  ".ts": "text/typescript",
  ".tsx": "text/typescript",
  ".mts": "text/typescript",
  ".cts": "text/typescript",
  ".py": "text/x-python",
  ".rs": "text/x-rust",
  ".go": "text/x-go",
  ".java": "text/x-java",
  ".kt": "text/x-kotlin",
  ".swift": "text/x-swift",
  ".c": "text/x-c",
  ".h": "text/x-c",
  ".cpp": "text/x-c++",
  ".hpp": "text/x-c++",
  ".sh": "text/x-shellscript",
  ".bash": "text/x-shellscript",
  ".zsh": "text/x-shellscript",
  ".ps1": "text/plain",
  ".sql": "application/sql",
  ".ini": "text/plain",
  ".env": "text/plain",
  ".conf": "text/plain",
  ".cfg": "text/plain",
};

export function decodeUtf8PrefixSafely(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) {
    return "";
  }
  let end = bytes.byteLength;
  let continuationCount = 0;
  while (end > 0 && continuationCount < 3 && (bytes[end - 1]! & 0xc0) === 0x80) {
    end -= 1;
    continuationCount += 1;
  }
  if (end > 0) {
    const leadIndex = end - 1;
    const lead = bytes[leadIndex]!;
    let expectedLength = 1;
    if ((lead & 0x80) === 0x00) {
      expectedLength = 1;
    } else if ((lead & 0xe0) === 0xc0) {
      expectedLength = 2;
    } else if ((lead & 0xf0) === 0xe0) {
      expectedLength = 3;
    } else if ((lead & 0xf8) === 0xf0) {
      expectedLength = 4;
    } else {
      expectedLength = 0;
    }
    const available = bytes.byteLength - leadIndex;
    if (expectedLength > 0 && available < expectedLength) {
      return Buffer.from(bytes.buffer, bytes.byteOffset, leadIndex).toString("utf8");
    }
  }
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf8");
}

export function truncateUtf8Text(
  text: string,
  maxBytes: number,
): {
  readonly content: string;
  readonly truncated: boolean;
  readonly sizeBytes: number;
} {
  const safeMax = Math.max(1, Math.trunc(maxBytes));
  const buffer = Buffer.from(text, "utf8");
  if (buffer.byteLength <= safeMax) {
    return {
      content: text,
      truncated: false,
      sizeBytes: buffer.byteLength,
    };
  }
  return {
    content: decodeUtf8PrefixSafely(buffer.subarray(0, safeMax)),
    truncated: true,
    sizeBytes: buffer.byteLength,
  };
}

export function isKnownBinaryMimeOrExtension(fileName: string, mimeType: string): boolean {
  const ext = NodePath.extname(fileName).toLowerCase();
  if (Object.hasOwn(TEXT_PREVIEW_MIME_BY_EXTENSION, ext)) {
    // Source extensions like .ts/.mts map to video/mp2t in MIME tables; let NUL-byte sniffing decide.
    return false;
  }
  if (KNOWN_BINARY_FILE_EXTENSIONS.has(ext)) {
    return true;
  }
  const normalizedMime = mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return (
    (normalizedMime.startsWith("image/") && normalizedMime !== "image/svg+xml") ||
    normalizedMime.startsWith("audio/") ||
    normalizedMime.startsWith("video/") ||
    normalizedMime.startsWith("font/") ||
    KNOWN_BINARY_EXACT_MIME_TYPES.has(normalizedMime)
  );
}

function inferHostFsTextPreviewMimeType(fileName: string): string {
  const ext = NodePath.extname(fileName).toLowerCase();
  if (Object.hasOwn(TEXT_PREVIEW_MIME_BY_EXTENSION, ext)) {
    return TEXT_PREVIEW_MIME_BY_EXTENSION[ext]!;
  }
  return Option.getOrElse(Mime.getType(fileName), () => "text/plain");
}

export async function readBoundedSafeTextFile(input: {
  readonly filePath: string;
  readonly maxBytes: number;
  readonly sniffBytes?: number | undefined;
}): Promise<
  | {
      readonly ok: true;
      readonly binary: false;
      readonly content: string;
      readonly truncated: boolean;
      readonly sizeBytes: number;
    }
  | {
      readonly ok: true;
      readonly binary: true;
      readonly sizeBytes: number;
    }
  | { readonly ok: false; readonly error: HostFsError }
> {
  const safeMax = Math.max(1, Math.min(HOST_FS_TEXT_PREVIEW_MAX_BYTES, Math.trunc(input.maxBytes)));
  const sniffLimit = Math.max(
    safeMax + 1,
    Math.min(HOST_FS_TEXT_PREVIEW_MAX_BYTES + 1, Math.trunc(input.sniffBytes ?? 8_192)),
  );

  let initialStat: NodeFS.Stats;
  try {
    initialStat = await NodeFSP.lstat(input.filePath);
  } catch (error) {
    return { ok: false, error: mapFsError(error, "无法读取文件信息。") };
  }
  if (initialStat.isSymbolicLink()) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "拒绝通过符号链接读取文件。" }),
    };
  }
  if (initialStat.isDirectory()) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "目标路径是文件夹，无法按文本读取。" }),
    };
  }
  if (!initialStat.isFile()) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "目标路径不是可读取的普通文件。" }),
    };
  }

  let handle: NodeFSP.FileHandle;
  try {
    handle = await NodeFSP.open(input.filePath, OPEN_READ_NOFOLLOW_FLAGS);
  } catch (error) {
    return { ok: false, error: mapFsError(error, "无法打开目标文件。") };
  }

  try {
    const openedStat = await handle.stat();
    if (!openedStat.isFile()) {
      return {
        ok: false,
        error: new HostFsValidationError({ message: "目标路径不是可读取的普通文件。" }),
      };
    }
    const postStat = await NodeFSP.lstat(input.filePath).catch(() => null);
    if (
      postStat === null ||
      postStat.isSymbolicLink() ||
      (postStat.ino !== 0 && openedStat.ino !== 0 && postStat.ino !== openedStat.ino)
    ) {
      return {
        ok: false,
        error: new HostFsForbiddenError({
          message: "文件在读取前发生变化或指向符号链接，已拒绝。",
        }),
      };
    }

    const allocateSize = Math.min(
      sniffLimit,
      openedStat.size > 0 ? Math.max(openedStat.size + 1, 1) : 4_096,
    );
    const buffer = Buffer.allocUnsafe(allocateSize);
    let totalRead = 0;
    while (totalRead < buffer.length) {
      const { bytesRead } = await handle.read(
        buffer,
        totalRead,
        buffer.length - totalRead,
        totalRead,
      );
      if (bytesRead <= 0) {
        break;
      }
      totalRead += bytesRead;
    }

    const readSlice = buffer.subarray(0, totalRead);
    if (readSlice.includes(0)) {
      return {
        ok: true,
        binary: true,
        sizeBytes: Math.max(openedStat.size, totalRead),
      };
    }

    const sizeBytes = Math.max(openedStat.size, totalRead);
    const truncated = sizeBytes > safeMax || totalRead > safeMax;
    const contentSlice = totalRead > safeMax ? readSlice.subarray(0, safeMax) : readSlice;
    const content = truncated
      ? decodeUtf8PrefixSafely(contentSlice)
      : contentSlice.toString("utf8");

    return {
      ok: true,
      binary: false,
      content,
      truncated,
      sizeBytes,
    };
  } catch (error) {
    return { ok: false, error: mapFsError(error, "读取文件内容失败。") };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

export async function previewHostFsTextFile(input: {
  readonly rawPath: string | null | undefined;
  readonly maxBytes?: number | undefined;
  readonly platform: NodeJS.Platform;
}): Promise<
  | { readonly ok: true; readonly data: HostFsTextPreviewResult }
  | { readonly ok: false; readonly error: HostFsError }
> {
  const pathMod = input.platform === "win32" ? NodePath.win32 : NodePath.posix;
  const validated = validateAndResolveHostPath(input.rawPath, input.platform);
  if (!validated.ok) {
    return { ok: false, error: new HostFsValidationError({ message: validated.message }) };
  }
  if (isProtectedSystemPath(validated.path, input.platform, "read")) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "拒绝预览受保护的系统敏感路径。" }),
    };
  }

  const verified = await verifyNoSymlinkInPath(validated.path, input.platform);
  if (!verified.ok) {
    return verified;
  }
  if (isProtectedSystemPath(verified.realPath, input.platform, "read")) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "拒绝预览受保护的系统敏感路径。" }),
    };
  }
  if (verified.lstat.isDirectory()) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "不能预览文件夹，请选择具体文件。" }),
    };
  }
  if (!verified.lstat.isFile()) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "目标路径不是可预览的普通文件。" }),
    };
  }

  const read = await readBoundedSafeTextFile({
    filePath: verified.realPath,
    maxBytes: input.maxBytes ?? HOST_FS_TEXT_PREVIEW_MAX_BYTES,
  });
  if (!read.ok) {
    return read;
  }
  if (read.binary) {
    return {
      ok: false,
      error: new HostFsBinaryFileError({ message: "该文件为二进制文件，不支持文本预览。" }),
    };
  }

  const fileName = pathMod.basename(validated.path);
  return {
    ok: true,
    data: {
      kind: "text",
      content: read.content,
      truncated: read.truncated,
      sizeBytes: read.sizeBytes,
      mimeType: inferHostFsTextPreviewMimeType(fileName),
    },
  };
}

export async function resolvePreviewableHostImageFile(
  rawPath: string | null | undefined,
  platform: NodeJS.Platform,
): Promise<
  | {
      readonly ok: true;
      readonly filePath: string;
      readonly fileName: string;
      readonly sizeBytes: number;
      readonly mimeType: string;
    }
  | { readonly ok: false; readonly error: HostFsError }
> {
  const pathMod = platform === "win32" ? NodePath.win32 : NodePath.posix;
  const validated = validateAndResolveHostPath(rawPath, platform);
  if (!validated.ok) {
    return { ok: false, error: new HostFsValidationError({ message: validated.message }) };
  }
  if (isProtectedSystemPath(validated.path, platform, "read")) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "拒绝预览受保护的系统敏感路径。" }),
    };
  }

  const verified = await verifyNoSymlinkInPath(validated.path, platform);
  if (!verified.ok) {
    return verified;
  }
  if (isProtectedSystemPath(verified.realPath, platform, "read")) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "拒绝预览受保护的系统敏感路径。" }),
    };
  }
  if (verified.lstat.isDirectory()) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "不能预览文件夹，请选择具体图片文件。" }),
    };
  }
  if (!verified.lstat.isFile()) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "目标路径不是可预览的普通文件。" }),
    };
  }

  const fileName = pathMod.basename(validated.path) || "preview";
  const safeRasterMime = getSafeRasterImageMimeType(fileName);
  if (safeRasterMime === null) {
    return {
      ok: false,
      error: new HostFsValidationError({
        message: "仅支持安全光栅图片预览，文本文件请传入 mode=text。",
      }),
    };
  }

  let handle: NodeFSP.FileHandle;
  try {
    handle = await NodeFSP.open(verified.realPath, OPEN_READ_NOFOLLOW_FLAGS);
  } catch (error) {
    return { ok: false, error: mapFsError(error, "无法打开图片文件。") };
  }
  try {
    const openedStat = await handle.stat();
    if (!openedStat.isFile()) {
      return {
        ok: false,
        error: new HostFsValidationError({ message: "目标路径不是可预览的普通文件。" }),
      };
    }
    return {
      ok: true,
      filePath: verified.realPath,
      fileName,
      sizeBytes: openedStat.size,
      mimeType: safeRasterMime,
    };
  } catch (error) {
    return { ok: false, error: mapFsError(error, "无法读取图片文件信息。") };
  } finally {
    await handle.close().catch(() => undefined);
  }
}
