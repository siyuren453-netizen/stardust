// @effect-diagnostics nodeBuiltinImport:off -- Host filesystem browsing, drive probing, and streaming file I/O require Node fs, os, path, and crypto APIs.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";
const COMPOUND_EXTENSIONS = [".tar.gz", ".tar.bz2", ".tar.xz", ".tar.zst"] as const;

export function splitFileNameStemAndExt(fileName: string): {
  readonly stem: string;
  readonly ext: string;
} {
  const lower = fileName.toLowerCase();
  for (const compound of COMPOUND_EXTENSIONS) {
    if (lower.endsWith(compound) && fileName.length > compound.length) {
      const stem = fileName.slice(0, fileName.length - compound.length);
      if (stem.length > 0 && !stem.startsWith(".")) {
        return {
          stem,
          ext: fileName.slice(fileName.length - compound.length),
        };
      }
    }
  }
  const dotIndex = fileName.lastIndexOf(".");
  if (dotIndex <= 0) {
    return { stem: fileName, ext: "" };
  }
  return {
    stem: fileName.slice(0, dotIndex),
    ext: fileName.slice(dotIndex),
  };
}

export const MAX_UPLOAD_FILENAME_LENGTH = 200;
const MAX_HOST_FS_ENTRY_NAME_LENGTH = 200;
export const OPEN_READ_NOFOLLOW_FLAGS =
  NodeFS.constants.O_RDONLY | (NodeFS.constants.O_NOFOLLOW ?? 0);

const DARWIN_SYSTEM_ROOT_SYMLINKS: Readonly<Record<string, string>> = {
  "/tmp": "/private/tmp",
  "/var": "/private/var",
  "/etc": "/private/etc",
};

const WINDOWS_RESERVED_DEVICE_NAME_PATTERN = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
const WINDOWS_DEVICE_NAMESPACE_PATTERN = /^[/\\]{2}[.?](?:[/\\]|$)/;
const WINDOWS_DRIVE_ONLY_PATTERN = /^[A-Za-z]:$/;

export class HostFsValidationError extends Schema.TaggedError<HostFsValidationError>()(
  "HostFsValidationError",
  {
    message: Schema.String,
  },
) {}

export class HostFsBinaryFileError extends Schema.TaggedError<HostFsBinaryFileError>()(
  "HostFsBinaryFileError",
  {
    message: Schema.String,
  },
) {}

export class HostFsConflictError extends Schema.TaggedError<HostFsConflictError>()(
  "HostFsConflictError",
  {
    message: Schema.String,
  },
) {}

export class HostFsForbiddenError extends Schema.TaggedError<HostFsForbiddenError>()(
  "HostFsForbiddenError",
  {
    message: Schema.String,
  },
) {}

export class HostFsNotFoundError extends Schema.TaggedError<HostFsNotFoundError>()(
  "HostFsNotFoundError",
  {
    message: Schema.String,
  },
) {}

export class HostFsTooLargeError extends Schema.TaggedError<HostFsTooLargeError>()(
  "HostFsTooLargeError",
  {
    message: Schema.String,
    maxBytes: Schema.Number,
  },
) {}

export class HostFsIoError extends Schema.TaggedError<HostFsIoError>()("HostFsIoError", {
  message: Schema.String,
  status: Schema.Number,
}) {}

export type HostFsError =
  | HostFsValidationError
  | HostFsBinaryFileError
  | HostFsConflictError
  | HostFsForbiddenError
  | HostFsNotFoundError
  | HostFsTooLargeError
  | HostFsIoError;

export function readErrnoCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }
  const code = (error as { readonly code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

export function mapFsError(error: unknown, fallbackMessage: string): HostFsError {
  const code = readErrnoCode(error);
  if (code === "ENOENT") {
    return new HostFsNotFoundError({ message: "路径不存在或已被移动。" });
  }
  if (code === "EEXIST") {
    return new HostFsConflictError({ message: "目标路径已存在，无法覆盖。" });
  }
  if (code === "ELOOP") {
    return new HostFsForbiddenError({ message: "拒绝访问符号链接。" });
  }
  if (code === "ENOTDIR") {
    return new HostFsValidationError({ message: "目标路径不是文件夹。" });
  }
  if (code === "EISDIR") {
    return new HostFsValidationError({ message: "目标路径是文件夹，无法按文件操作。" });
  }
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
    return new HostFsForbiddenError({ message: "没有权限访问或写入该路径。" });
  }
  if (code === "EBUSY" || code === "ETXTBSY") {
    return new HostFsForbiddenError({ message: "目标文件或文件夹正被系统占用，暂时无法访问。" });
  }
  if (code === "ENOSPC") {
    return new HostFsIoError({ message: "目标磁盘空间不足，无法完成写入。", status: 507 });
  }
  if (code === "ENAMETOOLONG") {
    return new HostFsValidationError({ message: "文件路径或文件名过长。" });
  }
  return new HostFsIoError({ message: fallbackMessage, status: 500 });
}

export function truncateCodeUnitsSafely(input: string, maxLength: number): string {
  if (input.length <= maxLength) {
    return input;
  }
  let cut = Math.max(0, maxLength);
  if (cut > 0) {
    const code = input.charCodeAt(cut - 1);
    if (code >= 0xd800 && code <= 0xdbff) {
      cut -= 1;
    }
  }
  return input.slice(0, cut);
}

export function isWindowsReservedDeviceName(segment: string): boolean {
  const trimmed = segment.replace(/[. ]+$/u, "");
  if (trimmed.length === 0) {
    return false;
  }
  const base = trimmed.split(".", 1)[0] ?? "";
  return WINDOWS_RESERVED_DEVICE_NAME_PATTERN.test(base);
}

function hasReservedSegment(rawPath: string): boolean {
  const segments = rawPath.split(/[/\\]+/u);
  for (const segment of segments) {
    if (segment.length === 0 || segment === "." || segment === "..") {
      continue;
    }
    if (WINDOWS_DRIVE_ONLY_PATTERN.test(segment)) {
      continue;
    }
    if (isWindowsReservedDeviceName(segment)) {
      return true;
    }
  }
  return false;
}

export function validateAndResolveHostPath(
  rawPath: string | null | undefined,
  platform: NodeJS.Platform,
): { readonly ok: true; readonly path: string } | { readonly ok: false; readonly message: string } {
  if (typeof rawPath !== "string" || rawPath.trim().length === 0) {
    return { ok: false, message: "路径不能为空。" };
  }
  if (rawPath.includes("\0")) {
    return { ok: false, message: "路径包含非法空字符。" };
  }
  if (WINDOWS_DEVICE_NAMESPACE_PATTERN.test(rawPath)) {
    return { ok: false, message: "不支持访问系统设备路径。" };
  }
  if (hasReservedSegment(rawPath)) {
    return { ok: false, message: "路径包含 Windows 保留设备名称，已拒绝访问。" };
  }

  const normalizedInput =
    platform === "win32" && WINDOWS_DRIVE_ONLY_PATTERN.test(rawPath.trim())
      ? `${rawPath.trim().toUpperCase()}\\`
      : rawPath;
  const pathMod = platform === "win32" ? NodePath.win32 : NodePath.posix;
  const resolved = pathMod.resolve(normalizedInput);

  if (resolved.includes("\0") || hasReservedSegment(resolved)) {
    return { ok: false, message: "路径包含非法字符或保留设备名称。" };
  }
  return { ok: true, path: resolved };
}

export function validateAndSanitizeUploadFileName(
  rawName: string | null | undefined,
): { readonly ok: true; readonly name: string } | { readonly ok: false; readonly message: string } {
  if (typeof rawName !== "string" || rawName.trim().length === 0) {
    return { ok: false, message: "上传文件名不能为空。" };
  }
  if (rawName.includes("\0")) {
    return { ok: false, message: "上传文件名包含非法空字符。" };
  }
  if (rawName.includes("/") || rawName.includes("\\")) {
    return { ok: false, message: "上传文件名不能包含路径分隔符。" };
  }
  const rawTrimmed = rawName.trim();
  if (rawTrimmed === "." || rawTrimmed === "..") {
    return { ok: false, message: "上传文件名无效。" };
  }
  if (isWindowsReservedDeviceName(rawTrimmed)) {
    return { ok: false, message: "上传文件名不能使用 Windows 保留设备名称。" };
  }

  const cleaned = rawName
    .toWellFormed()
    .replace(/[\u0001-\u001f\u007f-\u009f]/gu, "")
    .replace(/[<>:"|?*]/gu, "_")
    .trim()
    .replace(/[. ]+$/u, "");

  if (cleaned.length === 0 || cleaned === "." || cleaned === "..") {
    return { ok: false, message: "上传文件名无效。" };
  }
  if (isWindowsReservedDeviceName(cleaned)) {
    return { ok: false, message: "上传文件名不能使用 Windows 保留设备名称。" };
  }

  if (cleaned.length <= MAX_UPLOAD_FILENAME_LENGTH) {
    return { ok: true, name: cleaned };
  }

  const { stem, ext } = splitFileNameStemAndExt(cleaned);
  if (ext.length > 0 && ext.length < MAX_UPLOAD_FILENAME_LENGTH) {
    const truncatedStem = truncateCodeUnitsSafely(
      stem,
      MAX_UPLOAD_FILENAME_LENGTH - ext.length,
    ).trimEnd();
    const truncated = truncatedStem.length > 0 ? `${truncatedStem}${ext}` : "";
    if (truncated.length > 0 && !isWindowsReservedDeviceName(truncated)) {
      return { ok: true, name: truncated };
    }
  }

  const fallback = truncateCodeUnitsSafely(cleaned, MAX_UPLOAD_FILENAME_LENGTH)
    .trim()
    .replace(/[. ]+$/u, "");
  if (fallback.length === 0 || fallback === "." || fallback === "..") {
    return { ok: false, message: "上传文件名无效。" };
  }
  if (isWindowsReservedDeviceName(fallback)) {
    return { ok: false, message: "上传文件名不能使用 Windows 保留设备名称。" };
  }
  return { ok: true, name: fallback };
}

const isHostFsValidationError = Schema.is(HostFsValidationError);
const isHostFsBinaryFileError = Schema.is(HostFsBinaryFileError);
const isHostFsConflictError = Schema.is(HostFsConflictError);
const isHostFsForbiddenError = Schema.is(HostFsForbiddenError);
const isHostFsNotFoundError = Schema.is(HostFsNotFoundError);
const isHostFsTooLargeError = Schema.is(HostFsTooLargeError);
const isHostFsIoError = Schema.is(HostFsIoError);

export const isHostFsError = (error: unknown): error is HostFsError =>
  isHostFsValidationError(error) ||
  isHostFsBinaryFileError(error) ||
  isHostFsConflictError(error) ||
  isHostFsForbiddenError(error) ||
  isHostFsNotFoundError(error) ||
  isHostFsTooLargeError(error) ||
  isHostFsIoError(error);

export const HOST_FS_SEARCH_SKIP_DIRS: ReadonlySet<string> = new Set([
  "node_modules",
  "dist",
  ".git",
  "target",
  ".next",
  "build",
  "out",
  ".turbo",
  ".nuxt",
  ".cache",
  "coverage",
  "__pycache__",
  ".venv",
  "venv",
]);

const WINDOWS_ALWAYS_PROTECTED_RELATIVE_PREFIXES: readonly string[] = [
  "windows\\system32",
  "windows\\syswow64",
  "windows\\winsxs",
  "windows\\boot",
  "windows\\system",
  "windows\\security",
  "windows\\csc",
  "system volume information",
  "$recycle.bin",
  "$winreagent",
  "recovery",
  "boot",
  "config.msi",
  "pagefile.sys",
  "hiberfil.sys",
  "swapfile.sys",
  "bootmgr",
  "bootnxt",
];

const WINDOWS_WRITE_PROTECTED_RELATIVE_PREFIXES: readonly string[] = [
  "windows\\inf",
  "windows\\servicing",
  "windows\\systemapps",
  "windows\\resources",
  "program files",
  "program files (x86)",
  "programdata\\microsoft",
];

const POSIX_ALWAYS_PROTECTED_PREFIXES: readonly string[] = [
  "/proc",
  "/sys",
  "/dev",
  "/etc/shadow",
  "/etc/gshadow",
  "/etc/master.passwd",
  "/etc/sudoers",
  "/etc/sudoers.d",
  "/private/etc/shadow",
  "/private/etc/master.passwd",
  "/private/etc/sudoers",
  "/private/etc/sudoers.d",
];

const POSIX_WRITE_PROTECTED_PREFIXES: readonly string[] = [
  "/etc",
  "/private/etc",
  "/boot",
  "/sbin",
  "/usr/sbin",
  "/bin",
  "/usr/bin",
  "/lib",
  "/lib64",
  "/usr/lib",
  "/System",
  "/private/var/db",
];

function matchesPrefixWithSeparator(value: string, prefix: string, sep: string): boolean {
  return value === prefix || value.startsWith(`${prefix}${sep}`);
}

export function isProtectedSystemPath(
  rawPath: string,
  platform: NodeJS.Platform,
  mode: "read" | "write" = "write",
): boolean {
  if (platform === "win32") {
    const resolved = NodePath.win32.resolve(rawPath);
    const normalized = resolved.replace(/\//gu, "\\").replace(/\\+$/u, "").toLowerCase();
    const segments = normalized.split("\\").filter((segment) => segment.length > 0);
    for (const segment of segments) {
      if (segment === "$recycle.bin" || segment === "system volume information") {
        return true;
      }
    }
    const driveMatch = /^[a-z]:(?:\\(.*))?$/u.exec(normalized);
    if (!driveMatch) {
      return false;
    }
    const rel = driveMatch[1] ?? "";
    if (rel.length === 0) {
      return false;
    }
    for (const prefix of WINDOWS_ALWAYS_PROTECTED_RELATIVE_PREFIXES) {
      if (matchesPrefixWithSeparator(rel, prefix, "\\")) {
        return true;
      }
    }
    if (mode === "write") {
      if (rel === "windows") {
        return true;
      }
      for (const prefix of WINDOWS_WRITE_PROTECTED_RELATIVE_PREFIXES) {
        if (matchesPrefixWithSeparator(rel, prefix, "\\")) {
          return true;
        }
      }
    }
    return false;
  }

  const resolved = NodePath.posix.resolve(rawPath);
  const normalized = resolved === "/" ? "/" : resolved.replace(/\/+$/u, "");
  for (const prefix of POSIX_ALWAYS_PROTECTED_PREFIXES) {
    if (matchesPrefixWithSeparator(normalized, prefix, "/")) {
      return true;
    }
  }
  if (mode === "write") {
    for (const prefix of POSIX_WRITE_PROTECTED_PREFIXES) {
      if (matchesPrefixWithSeparator(normalized, prefix, "/")) {
        return true;
      }
    }
  }
  return false;
}

export function validateHostFsEntryName(
  rawName: string | null | undefined,
  label = "名称",
): { readonly ok: true; readonly name: string } | { readonly ok: false; readonly message: string } {
  if (typeof rawName !== "string") {
    return { ok: false, message: `${label}不能为空。` };
  }
  if (rawName.includes("\0") || /[\u0000-\u001f\u007f-\u009f]/u.test(rawName)) {
    return { ok: false, message: `${label}包含非法控制字符。` };
  }
  if (rawName.includes("/") || rawName.includes("\\")) {
    return { ok: false, message: `${label}不能包含路径分隔符。` };
  }
  const trimmed = rawName.trim();
  if (trimmed.length === 0) {
    return { ok: false, message: `${label}不能为空。` };
  }
  if (trimmed === "." || trimmed === "..") {
    return { ok: false, message: `${label}无效。` };
  }
  if (trimmed.endsWith(".")) {
    return { ok: false, message: `${label}不能以点号结尾。` };
  }
  if (/[<>:"|?*]/u.test(trimmed)) {
    return { ok: false, message: `${label}包含不支持的特殊字符。` };
  }
  if (isWindowsReservedDeviceName(trimmed)) {
    return { ok: false, message: `${label}不能使用 Windows 保留设备名称。` };
  }
  if (trimmed.length > MAX_HOST_FS_ENTRY_NAME_LENGTH) {
    return { ok: false, message: `${label}过长（最多 ${MAX_HOST_FS_ENTRY_NAME_LENGTH} 个字符）。` };
  }
  return { ok: true, name: trimmed };
}

export async function verifyNoSymlinkInPath(
  resolvedPath: string,
  platform: NodeJS.Platform,
): Promise<
  | { readonly ok: true; readonly lstat: NodeFS.Stats; readonly realPath: string }
  | { readonly ok: false; readonly error: HostFsError }
> {
  const pathMod = platform === "win32" ? NodePath.win32 : NodePath.posix;
  let targetStat: NodeFS.Stats;
  try {
    targetStat = await NodeFSP.lstat(resolvedPath);
  } catch (error) {
    return { ok: false, error: mapFsError(error, "无法读取路径信息。") };
  }
  if (targetStat.isSymbolicLink()) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "不支持访问或操作符号链接路径。" }),
    };
  }

  let cursor = pathMod.dirname(resolvedPath);
  for (let depth = 0; depth < 128; depth += 1) {
    const parent = pathMod.dirname(cursor);
    if (cursor === parent) {
      break;
    }
    try {
      const ancestorStat = await NodeFSP.lstat(cursor);
      if (ancestorStat.isSymbolicLink()) {
        const expectedDarwinAlias =
          platform === "darwin" ? DARWIN_SYSTEM_ROOT_SYMLINKS[cursor] : undefined;
        if (expectedDarwinAlias !== undefined) {
          const aliasReal = await NodeFSP.realpath(cursor).catch(() => "");
          if (aliasReal === expectedDarwinAlias) {
            cursor = parent;
            continue;
          }
        }
        return {
          ok: false,
          error: new HostFsForbiddenError({ message: "路径包含符号链接目录，已拒绝访问。" }),
        };
      }
    } catch (error) {
      const code = readErrnoCode(error);
      if (code === "EACCES" || code === "EPERM") {
        break;
      }
      return { ok: false, error: mapFsError(error, "无法校验路径祖先目录。") };
    }
    cursor = parent;
  }

  let realPath: string;
  try {
    realPath = await NodeFSP.realpath(resolvedPath);
  } catch (error) {
    return { ok: false, error: mapFsError(error, "无法解析目标真实路径。") };
  }

  const realValidated = validateAndResolveHostPath(realPath, platform);
  if (!realValidated.ok) {
    return { ok: false, error: new HostFsForbiddenError({ message: realValidated.message }) };
  }

  return { ok: true, lstat: targetStat, realPath: realValidated.path };
}

export async function verifyHostPathAccess(
  path: string,
  platform: NodeJS.Platform,
  mode: "read" | "write",
): ReturnType<typeof verifyNoSymlinkInPath> {
  const forbidden = {
    ok: false as const,
    error: new HostFsForbiddenError({ message: "拒绝访问受保护的系统路径。" }),
  };
  if (isProtectedSystemPath(path, platform, mode)) return forbidden;
  const verified = await verifyNoSymlinkInPath(path, platform);
  if (!verified.ok) return verified;
  return isProtectedSystemPath(verified.realPath, platform, mode) ? forbidden : verified;
}
