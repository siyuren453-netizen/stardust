// @effect-diagnostics nodeBuiltinImport:off -- Host filesystem browsing, drive probing, and streaming file I/O require Node fs, os, path, and crypto APIs.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeStream from "@effect/platform-node/NodeStream";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import {
  splitFileNameStemAndExt,
  MAX_UPLOAD_FILENAME_LENGTH,
  OPEN_READ_NOFOLLOW_FLAGS,
  HostFsValidationError,
  HostFsConflictError,
  HostFsForbiddenError,
  HostFsTooLargeError,
  HostFsIoError,
  type HostFsError,
  readErrnoCode,
  mapFsError,
  truncateCodeUnitsSafely,
  validateAndResolveHostPath,
  validateAndSanitizeUploadFileName,
  isHostFsError,
  isProtectedSystemPath,
  validateHostFsEntryName,
  verifyNoSymlinkInPath,
  verifyHostPathAccess,
} from "./fileTransferHostFsSecurity.ts";
import { type HostFsEntry } from "./fileTransferHostFsBrowse.ts";
import {
  DOWNLOAD_MIME_TYPE_PATTERN,
  XML_DOCUMENT_MIME_TYPE_PATTERN,
  isSafeRasterImageFileName,
} from "./fileTransferHostFsPreview.ts";

export const HOST_FS_MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024;

const MAX_COLLISION_ATTEMPTS = 9_999;

export interface HostFsUploadResult {
  readonly entry: HostFsEntry;
  readonly renamedFrom?: string | undefined;
}

export interface HostFsEntryMutationResult {
  readonly entry: HostFsEntry;
}

const fallbackPromotionLocks = new Map<string, Promise<void>>();

async function withDirectoryLock<T>(dirKey: string, task: () => Promise<T>): Promise<T> {
  const previous = fallbackPromotionLocks.get(dirKey) ?? Promise.resolve();
  let releaseCurrent!: () => void;
  const current = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });
  const chained = previous.then(() => current);
  fallbackPromotionLocks.set(dirKey, chained);
  await previous;
  try {
    return await task();
  } finally {
    releaseCurrent();
    if (fallbackPromotionLocks.get(dirKey) === chained) {
      fallbackPromotionLocks.delete(dirKey);
    }
  }
}

export function formatByteLimitLabel(maxBytes: number): string {
  const gb = maxBytes / (1024 * 1024 * 1024);
  if (gb >= 1 && Number.isInteger(gb)) {
    return `${gb} GB`;
  }
  if (gb >= 1) {
    return `${gb.toFixed(1)} GB`;
  }
  const mb = maxBytes / (1024 * 1024);
  if (mb >= 1 && Number.isInteger(mb)) {
    return `${mb} MB`;
  }
  if (mb >= 1) {
    return `${mb.toFixed(1)} MB`;
  }
  return `${maxBytes} 字节`;
}

export function buildNonCollidingFileNameCandidate(baseName: string, attempt: number): string {
  if (attempt <= 0) {
    return baseName;
  }
  const { stem, ext } = splitFileNameStemAndExt(baseName);
  const suffix = ` (${attempt})`;
  const maxStemLength = Math.max(1, MAX_UPLOAD_FILENAME_LENGTH - suffix.length - ext.length);
  const safeStem = truncateCodeUnitsSafely(stem, maxStemLength).trimEnd() || "file";
  return `${safeStem}${suffix}${ext}`;
}

export function safeDownloadMimeType(mimeType: string): string {
  const base = mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (
    !DOWNLOAD_MIME_TYPE_PATTERN.test(base) ||
    base === "text/html" ||
    XML_DOCUMENT_MIME_TYPE_PATTERN.test(base)
  ) {
    return "application/octet-stream";
  }
  return base;
}

export function parseByteRange(
  header: string,
  totalSize: number,
):
  | { readonly _tag: "Unsatisfiable" }
  | {
      readonly _tag: "Range";
      readonly start: number;
      readonly end: number;
      readonly length: number;
      readonly contentRange: string;
    }
  | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2])) {
    return null;
  }
  const first = match[1] ? Number(match[1]) : null;
  const last = match[2] ? Number(match[2]) : null;
  if (
    (first !== null && (!Number.isSafeInteger(first) || first < 0)) ||
    (last !== null && (!Number.isSafeInteger(last) || last < 0))
  ) {
    return { _tag: "Unsatisfiable" };
  }
  if (first !== null && last !== null && last < first) {
    return null;
  }
  if (totalSize === 0 || (first !== null && first >= totalSize) || (first === null && last === 0)) {
    return { _tag: "Unsatisfiable" };
  }
  const start = first ?? Math.max(0, totalSize - last!);
  const end = first === null || last === null || last >= totalSize ? totalSize - 1 : last;
  return {
    _tag: "Range",
    start,
    end,
    length: end - start + 1,
    contentRange: `bytes ${start}-${end}/${totalSize}`,
  };
}

export function createHostFileReadStream(
  file: string | NodeFSP.FileHandle,
  start: number,
  end: number,
): Stream.Stream<Uint8Array, unknown> {
  return NodeStream.fromReadable<Uint8Array>({
    evaluate: () => {
      const options = { start, end, autoClose: true, highWaterMark: 256 * 1024 };
      return typeof file === "string"
        ? NodeFS.createReadStream(file, options)
        : file.createReadStream(options);
    },
    closeOnDone: true,
  });
}

export async function resolveDownloadableHostFile(
  rawPath: string | null | undefined,
  platform: NodeJS.Platform,
): Promise<
  | {
      readonly ok: true;
      readonly filePath: string;
      readonly fileName: string;
      readonly sizeBytes: number;
      readonly handle: NodeFSP.FileHandle;
    }
  | { readonly ok: false; readonly error: HostFsError }
> {
  const pathMod = platform === "win32" ? NodePath.win32 : NodePath.posix;
  const validated = validateAndResolveHostPath(rawPath, platform);
  if (!validated.ok) {
    return { ok: false, error: new HostFsValidationError({ message: validated.message }) };
  }

  const verified = await verifyHostPathAccess(validated.path, platform, "read");
  if (!verified.ok) return verified;
  const { realPath: filePath, lstat } = verified;
  if (!lstat.isFile()) {
    return {
      ok: false,
      error: new HostFsValidationError({
        message: lstat.isDirectory()
          ? "不能直接下载文件夹，请选择具体文件。"
          : "目标路径不是可下载的普通文件。",
      }),
    };
  }

  let handle: NodeFSP.FileHandle | undefined;
  try {
    handle = await NodeFSP.open(
      filePath,
      OPEN_READ_NOFOLLOW_FLAGS | (NodeFS.constants.O_NONBLOCK ?? 0),
    );
    const openedStat = await handle.stat();
    if (!openedStat.isFile() || openedStat.dev !== lstat.dev || openedStat.ino !== lstat.ino) {
      throw new HostFsForbiddenError({ message: "校验后目标文件已变更。" });
    }
    return {
      ok: true,
      filePath,
      fileName: pathMod.basename(filePath) || "download",
      sizeBytes: openedStat.size,
      handle,
    };
  } catch (error) {
    await handle?.close().catch(() => undefined);
    return {
      ok: false,
      error: isHostFsError(error) ? error : mapFsError(error, "无法读取目标文件。"),
    };
  }
}

export async function verifyReadableHostFsFileForTicket(
  rawPath: string,
  platform: NodeJS.Platform,
) {
  const resolved = await resolveDownloadableHostFile(rawPath, platform);
  if (!resolved.ok) return resolved;
  await resolved.handle.close().catch(() => undefined);
  return { ok: true as const, filePath: resolved.filePath };
}

function openPartWriteStream(partPath: string): Effect.Effect<NodeFS.WriteStream, HostFsError> {
  return Effect.callback<NodeFS.WriteStream, HostFsError>((resume) => {
    const writeStream = NodeFS.createWriteStream(partPath, {
      flags: "wx",
      highWaterMark: 256 * 1024,
    });
    let settled = false;
    const onOpen = () => {
      if (settled) return;
      settled = true;
      writeStream.off("error", onError);
      writeStream.on("error", () => undefined);
      resume(Effect.succeed(writeStream));
    };
    const onError = (error: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      writeStream.off("open", onOpen);
      resume(Effect.fail(mapFsError(error, "无法在目标目录创建上传临时文件。")));
    };
    writeStream.once("open", onOpen);
    writeStream.once("error", onError);
    return Effect.sync(() => {
      writeStream.off("open", onOpen);
      writeStream.off("error", onError);
      if (!settled && !writeStream.closed) {
        writeStream.destroy();
      }
    });
  });
}

function writeChunkWithBackpressure(
  writeStream: NodeFS.WriteStream,
  chunk: Uint8Array,
): Effect.Effect<void, HostFsError> {
  return Effect.callback<void, HostFsError>((resume) => {
    if (writeStream.destroyed || writeStream.errored) {
      resume(Effect.fail(mapFsError(writeStream.errored, "写入上传文件失败。")));
      return;
    }

    const cleanup = () => {
      writeStream.off("error", onError);
      writeStream.off("drain", onDrain);
      writeStream.off("close", onClose);
    };
    const onError = (error: Error) => {
      cleanup();
      resume(Effect.fail(mapFsError(error, "写入上传文件失败。")));
    };
    const onDrain = () => {
      cleanup();
      resume(Effect.void);
    };
    const onClose = () => {
      cleanup();
      resume(Effect.fail(new HostFsIoError({ message: "文件写入流意外关闭。", status: 500 })));
    };

    writeStream.once("error", onError);
    const canContinue = writeStream.write(chunk);
    if (canContinue) {
      cleanup();
      resume(Effect.void);
      return;
    }
    writeStream.once("drain", onDrain);
    writeStream.once("close", onClose);
    return Effect.sync(cleanup);
  });
}

function finishWriteStream(writeStream: NodeFS.WriteStream): Effect.Effect<void, HostFsError> {
  return Effect.callback<void, HostFsError>((resume) => {
    if (writeStream.errored) {
      resume(Effect.fail(mapFsError(writeStream.errored, "完成文件写入失败。")));
      return;
    }
    if (writeStream.closed) {
      resume(Effect.void);
      return;
    }
    let finished = writeStream.writableFinished;
    let settled = false;
    const cleanup = () => {
      writeStream.off("error", onError);
      writeStream.off("finish", onFinish);
      writeStream.off("close", onClose);
    };
    const done = (effect: Effect.Effect<void, HostFsError>) => {
      if (settled) return;
      settled = true;
      cleanup();
      resume(effect);
    };
    const onError = (error: Error) => {
      done(Effect.fail(mapFsError(error, "完成文件写入失败。")));
    };
    const onFinish = () => {
      finished = true;
      if (writeStream.closed) {
        done(Effect.void);
      }
    };
    // Wait for close after finish so Windows releases the handle before link/rename.
    const onClose = () => {
      if (finished || writeStream.writableFinished) {
        done(Effect.void);
        return;
      }
      done(Effect.fail(new HostFsIoError({ message: "文件写入尚未刷新便已关闭。", status: 500 })));
    };
    writeStream.once("error", onError);
    writeStream.once("finish", onFinish);
    writeStream.once("close", onClose);
    writeStream.end();
    return Effect.sync(cleanup);
  });
}

function closeWriteStreamSafely(writeStream: NodeFS.WriteStream): Promise<void> {
  if (writeStream.closed) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const finish = () => {
      writeStream.off("close", finish);
      writeStream.off("error", finish);
      resolve();
    };
    writeStream.once("close", finish);
    writeStream.once("error", finish);
    writeStream.destroy();
  });
}

export async function promotePartFileWithoutOverwrite(input: {
  readonly dirPath: string;
  readonly partPath: string;
  readonly sanitizedName: string;
  readonly platform: NodeJS.Platform;
}): Promise<{
  readonly finalName: string;
  readonly finalPath: string;
  readonly renamedFrom?: string | undefined;
}> {
  const pathMod = input.platform === "win32" ? NodePath.win32 : NodePath.posix;
  const resolveCandidate = (
    attempt: number,
  ): { readonly name: string; readonly fullPath: string } => {
    const name = buildNonCollidingFileNameCandidate(input.sanitizedName, attempt);
    const fullPath = pathMod.join(input.dirPath, name);
    if (pathMod.dirname(fullPath) !== input.dirPath) {
      throw new HostFsValidationError({ message: "上传目标路径校验失败。" });
    }
    if (isProtectedSystemPath(fullPath, input.platform, "write")) {
      throw new HostFsForbiddenError({ message: "拒绝写入受保护的系统路径。" });
    }
    return { name, fullPath };
  };

  let hardLinkUnsupported = false;

  for (let attempt = 0; attempt <= MAX_COLLISION_ATTEMPTS; attempt += 1) {
    const candidate = resolveCandidate(attempt);
    try {
      await NodeFSP.link(input.partPath, candidate.fullPath);
      await NodeFSP.unlink(input.partPath).catch(() => undefined);
      return {
        finalName: candidate.name,
        finalPath: candidate.fullPath,
        ...(attempt > 0 ? { renamedFrom: input.sanitizedName } : {}),
      };
    } catch (error) {
      const code = readErrnoCode(error);
      if (code === "EEXIST") {
        continue;
      }
      if (code === "EPERM" || code === "EACCES") {
        const existing = await NodeFSP.lstat(candidate.fullPath).catch(() => null);
        if (existing !== null) {
          continue;
        }
        if (code === "EPERM") {
          hardLinkUnsupported = true;
          break;
        }
        throw error;
      }
      if (code === "ENOTSUP" || code === "EOPNOTSUPP" || code === "EXDEV" || code === "EINVAL") {
        hardLinkUnsupported = true;
        break;
      }
      throw error;
    }
  }

  if (hardLinkUnsupported) {
    // Filesystems without hard links (e.g. FAT32/exFAT removable drives) fall back to serialized existence check + rename.
    return withDirectoryLock(input.dirPath, async () => {
      for (let attempt = 0; attempt <= MAX_COLLISION_ATTEMPTS; attempt += 1) {
        const candidate = resolveCandidate(attempt);
        const existing = await NodeFSP.lstat(candidate.fullPath).catch(() => null);
        if (existing !== null) {
          continue;
        }
        await NodeFSP.rename(input.partPath, candidate.fullPath);
        return {
          finalName: candidate.name,
          finalPath: candidate.fullPath,
          ...(attempt > 0 ? { renamedFrom: input.sanitizedName } : {}),
        };
      }
      throw new HostFsIoError({ message: "同名文件数量过多，无法自动重命名保存。", status: 409 });
    });
  }

  throw new HostFsIoError({ message: "同名文件数量过多，无法自动重命名保存。", status: 409 });
}

export async function createHostFsDirectory(input: {
  readonly rawParentPath: string | null | undefined;
  readonly rawName: string | null | undefined;
  readonly platform: NodeJS.Platform;
}): Promise<
  | { readonly ok: true; readonly data: HostFsEntryMutationResult }
  | { readonly ok: false; readonly error: HostFsError }
> {
  const pathMod = input.platform === "win32" ? NodePath.win32 : NodePath.posix;
  const validatedParent = validateAndResolveHostPath(input.rawParentPath, input.platform);
  if (!validatedParent.ok) {
    return { ok: false, error: new HostFsValidationError({ message: validatedParent.message }) };
  }
  const validatedName = validateHostFsEntryName(input.rawName, "文件夹名称");
  if (!validatedName.ok) {
    return { ok: false, error: new HostFsValidationError({ message: validatedName.message }) };
  }

  if (isProtectedSystemPath(validatedParent.path, input.platform, "write")) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "拒绝在受保护的系统目录中新建文件夹。" }),
    };
  }

  const verifiedParent = await verifyNoSymlinkInPath(validatedParent.path, input.platform);
  if (!verifiedParent.ok) {
    return verifiedParent;
  }
  if (isProtectedSystemPath(verifiedParent.realPath, input.platform, "write")) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "拒绝在受保护的系统目录中新建文件夹。" }),
    };
  }
  if (!verifiedParent.lstat.isDirectory()) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "父级路径不是文件夹。" }),
    };
  }

  const targetPath = pathMod.join(validatedParent.path, validatedName.name);
  const realTargetPath = pathMod.join(verifiedParent.realPath, validatedName.name);
  if (
    pathMod.dirname(targetPath) !== validatedParent.path ||
    pathMod.dirname(realTargetPath) !== verifiedParent.realPath ||
    !validateAndResolveHostPath(targetPath, input.platform).ok
  ) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "目标文件夹路径校验失败。" }),
    };
  }
  if (
    isProtectedSystemPath(targetPath, input.platform, "write") ||
    isProtectedSystemPath(realTargetPath, input.platform, "write")
  ) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "目标路径属于受保护的系统目录，已拒绝创建。" }),
    };
  }

  try {
    const entry = await withDirectoryLock(
      verifiedParent.realPath,
      async (): Promise<HostFsEntry> => {
        const existing = await NodeFSP.lstat(realTargetPath).catch(() => null);
        if (existing !== null) {
          throw new HostFsConflictError({ message: "目标文件夹或同名文件已存在。" });
        }
        await NodeFSP.mkdir(realTargetPath, { recursive: false });
        const createdStat = await NodeFSP.lstat(realTargetPath);
        return {
          name: validatedName.name,
          path: targetPath,
          kind: "directory",
          size: 0,
          mtimeMs: Math.trunc(createdStat.mtimeMs),
          isImage: false,
        };
      },
    );
    return { ok: true, data: { entry } };
  } catch (error) {
    return {
      ok: false,
      error: isHostFsError(error) ? error : mapFsError(error, "创建文件夹失败。"),
    };
  }
}

export async function renameHostFsEntry(input: {
  readonly rawPath: string | null | undefined;
  readonly rawNewName: string | null | undefined;
  readonly platform: NodeJS.Platform;
}): Promise<
  | { readonly ok: true; readonly data: HostFsEntryMutationResult }
  | { readonly ok: false; readonly error: HostFsError }
> {
  const pathMod = input.platform === "win32" ? NodePath.win32 : NodePath.posix;
  const validatedPath = validateAndResolveHostPath(input.rawPath, input.platform);
  if (!validatedPath.ok) {
    return { ok: false, error: new HostFsValidationError({ message: validatedPath.message }) };
  }
  const validatedName = validateHostFsEntryName(input.rawNewName, "新名称");
  if (!validatedName.ok) {
    return { ok: false, error: new HostFsValidationError({ message: validatedName.message }) };
  }

  const parentDir = pathMod.dirname(validatedPath.path);
  if (parentDir === validatedPath.path) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "不能重命名磁盘根目录。" }),
    };
  }
  if (
    isProtectedSystemPath(validatedPath.path, input.platform, "write") ||
    isProtectedSystemPath(parentDir, input.platform, "write")
  ) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "拒绝重命名受保护的系统路径。" }),
    };
  }

  const verifiedSource = await verifyNoSymlinkInPath(validatedPath.path, input.platform);
  if (!verifiedSource.ok) {
    return verifiedSource;
  }
  const realParentDir = pathMod.dirname(verifiedSource.realPath);
  if (
    realParentDir === verifiedSource.realPath ||
    isProtectedSystemPath(verifiedSource.realPath, input.platform, "write") ||
    isProtectedSystemPath(realParentDir, input.platform, "write")
  ) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "拒绝重命名受保护的系统路径。" }),
    };
  }
  if (!verifiedSource.lstat.isFile() && !verifiedSource.lstat.isDirectory()) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "仅支持重命名普通文件或文件夹。" }),
    };
  }

  const oldName = pathMod.basename(validatedPath.path);
  if (
    validatedName.name === oldName ||
    validatedName.name.toLowerCase() === oldName.toLowerCase()
  ) {
    return {
      ok: false,
      error: new HostFsConflictError({
        message: "新名称与原名称相同或仅大小写不同，已拒绝重命名。",
      }),
    };
  }

  const targetPath = pathMod.join(parentDir, validatedName.name);
  const realTargetPath = pathMod.join(realParentDir, validatedName.name);
  if (
    pathMod.dirname(targetPath) !== parentDir ||
    pathMod.dirname(realTargetPath) !== realParentDir ||
    !validateAndResolveHostPath(targetPath, input.platform).ok
  ) {
    return {
      ok: false,
      error: new HostFsValidationError({ message: "重命名目标路径校验失败。" }),
    };
  }
  if (
    isProtectedSystemPath(targetPath, input.platform, "write") ||
    isProtectedSystemPath(realTargetPath, input.platform, "write")
  ) {
    return {
      ok: false,
      error: new HostFsForbiddenError({ message: "重命名目标属于受保护的系统路径，已拒绝。" }),
    };
  }

  try {
    const entry = await withDirectoryLock(realParentDir, async (): Promise<HostFsEntry> => {
      const currentSource = await NodeFSP.lstat(verifiedSource.realPath);
      if (currentSource.isSymbolicLink()) {
        throw new HostFsForbiddenError({ message: "不支持重命名符号链接。" });
      }
      const existingTarget = await NodeFSP.lstat(realTargetPath).catch(() => null);
      if (existingTarget !== null) {
        throw new HostFsConflictError({ message: "目标名称已存在，无法覆盖。" });
      }
      await NodeFSP.rename(verifiedSource.realPath, realTargetPath);
      const renamedStat = await NodeFSP.lstat(realTargetPath);
      const isDir = renamedStat.isDirectory();
      return {
        name: validatedName.name,
        path: targetPath,
        kind: isDir ? "directory" : "file",
        size: isDir ? 0 : renamedStat.size,
        mtimeMs: Math.trunc(renamedStat.mtimeMs),
        isImage: isDir ? false : isSafeRasterImageFileName(validatedName.name),
      };
    });
    return { ok: true, data: { entry } };
  } catch (error) {
    return {
      ok: false,
      error: isHostFsError(error) ? error : mapFsError(error, "重命名失败。"),
    };
  }
}

export const uploadToHostFsDirectory = Effect.fn("HostFs.uploadToDirectory")(function* <E>(input: {
  readonly rawDir: string | null | undefined;
  readonly rawName: string | null | undefined;
  readonly expectedBytes?: number | undefined;
  readonly maxUploadBytes?: number | undefined;
  readonly platform?: NodeJS.Platform | undefined;
  readonly stream: Stream.Stream<Uint8Array, E>;
}) {
  const platform = input.platform ?? (yield* HostProcess.Platform);
  const pathMod = platform === "win32" ? NodePath.win32 : NodePath.posix;
  const maxUploadBytes = Math.max(1, Math.trunc(input.maxUploadBytes ?? HOST_FS_MAX_UPLOAD_BYTES));

  const validatedDir = validateAndResolveHostPath(input.rawDir, platform);
  if (!validatedDir.ok) {
    return yield* new HostFsValidationError({ message: validatedDir.message });
  }
  const validatedName = validateAndSanitizeUploadFileName(input.rawName);
  if (!validatedName.ok) {
    return yield* new HostFsValidationError({ message: validatedName.message });
  }

  if (
    typeof input.expectedBytes === "number" &&
    Number.isFinite(input.expectedBytes) &&
    input.expectedBytes > maxUploadBytes
  ) {
    return yield* new HostFsTooLargeError({
      message: `文件大小超过上限（最大 ${formatByteLimitLabel(maxUploadBytes)}）。`,
      maxBytes: maxUploadBytes,
    });
  }

  const checkedDir = yield* Effect.promise(() =>
    verifyHostPathAccess(validatedDir.path, platform, "write"),
  );
  if (!checkedDir.ok) return yield* checkedDir.error;
  const dirPath = checkedDir.realPath;
  const sanitizedName = validatedName.name;
  if (!checkedDir.lstat.isDirectory()) {
    return yield* new HostFsValidationError({ message: "目标路径不是文件夹。" });
  }
  if (isProtectedSystemPath(pathMod.join(dirPath, sanitizedName), platform, "write")) {
    return yield* new HostFsForbiddenError({ message: "拒绝写入受保护的系统路径。" });
  }

  const partName = `.glimmer-upload-${NodeCrypto.randomBytes(8).toString("hex")}.part`;
  const partPath = pathMod.join(dirPath, partName);
  if (pathMod.dirname(partPath) !== dirPath) {
    return yield* new HostFsValidationError({ message: "上传临时文件路径校验失败。" });
  }

  let writtenBytes = 0;
  let promoted = false;

  const mappedInputStream = Stream.mapError(
    input.stream,
    () => new HostFsIoError({ message: "上传连接已中断。", status: 499 }),
  );

  const promotedResult = yield* Effect.acquireUseRelease(
    openPartWriteStream(partPath),
    (writeStream) =>
      Effect.gen(function* () {
        yield* Stream.runForEach(mappedInputStream, (chunk): Effect.Effect<void, HostFsError> => {
          if (chunk.byteLength === 0) {
            return Effect.void;
          }
          const nextTotal = writtenBytes + chunk.byteLength;
          if (nextTotal > maxUploadBytes) {
            return Effect.fail(
              new HostFsTooLargeError({
                message: `文件大小超过上限（最大 ${formatByteLimitLabel(maxUploadBytes)}）。`,
                maxBytes: maxUploadBytes,
              }),
            );
          }
          writtenBytes = nextTotal;
          return writeChunkWithBackpressure(writeStream, chunk);
        });
        yield* finishWriteStream(writeStream);
        const currentDir = yield* Effect.promise(() =>
          verifyHostPathAccess(dirPath, platform, "write"),
        );
        if (!currentDir.ok) return yield* currentDir.error;
        if (
          currentDir.lstat.dev !== checkedDir.lstat.dev ||
          currentDir.lstat.ino !== checkedDir.lstat.ino
        ) {
          return yield* new HostFsForbiddenError({ message: "上传期间目标目录已变更。" });
        }
        const result = yield* Effect.tryPromise({
          try: () =>
            promotePartFileWithoutOverwrite({
              dirPath,
              partPath,
              sanitizedName,
              platform,
            }),
          catch: (error) =>
            isHostFsError(error) ? error : mapFsError(error, "保存上传文件失败。"),
        });
        promoted = true;
        return result;
      }),
    (writeStream) =>
      Effect.promise(async () => {
        if (!promoted) {
          await closeWriteStreamSafely(writeStream);
          await NodeFSP.rm(partPath, { force: true }).catch(() => undefined);
        }
      }),
  );

  const finalStat = yield* Effect.promise(() =>
    NodeFSP.stat(promotedResult.finalPath).catch(() => null),
  );
  const nowMs = yield* Clock.currentTimeMillis;
  const entry: HostFsEntry = {
    name: promotedResult.finalName,
    path: promotedResult.finalPath,
    kind: "file",
    size: finalStat?.size ?? writtenBytes,
    mtimeMs: finalStat ? Math.trunc(finalStat.mtimeMs) : nowMs,
    isImage: isSafeRasterImageFileName(promotedResult.finalName),
  };

  return {
    entry,
    ...(promotedResult.renamedFrom !== undefined
      ? { renamedFrom: promotedResult.renamedFrom }
      : {}),
  };
});
