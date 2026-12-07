// @effect-diagnostics nodeBuiltinImport:off - node lstat distinguishes links from local bot files.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";
import { MAX_BOT_AVATAR_BYTES } from "@t3tools/shared/custom/orca-bot-types";

export const BOT_DOCUMENT_BYTES = 1024 * 1024;

export function pathKindError(cause: unknown, code: string): boolean {
  return cause instanceof Error && "code" in cause && cause.code === code;
}

export async function fileInfo(path: string) {
  try {
    return await NodeFSP.lstat(path);
  } catch (cause) {
    if (pathKindError(cause, "ENOENT") || pathKindError(cause, "ENOTDIR")) return null;
    throw cause;
  }
}

export async function canonicalBotPath(path: string): Promise<string> {
  const absolute = NodePath.resolve(path);
  try {
    return await NodeFSP.realpath(absolute);
  } catch (cause) {
    if (!pathKindError(cause, "ENOENT")) throw cause;
    const parent = NodePath.dirname(absolute);
    if (parent === absolute) throw cause;
    return NodePath.join(await canonicalBotPath(parent), NodePath.basename(absolute));
  }
}

export async function ownPath(root: string, ...parts: string[]) {
  let path = root;
  for (const part of parts) {
    path = NodePath.join(path, part);
    const info = await fileInfo(path);
    if (info?.isSymbolicLink()) throw new Error("Bot path contains a symbolic link");
  }
  return path;
}

export function validBotSegment(value: string): boolean {
  return (
    /^[\p{L}\p{N}][\p{L}\p{N}_-]{0,79}$/u.test(value) &&
    !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])$/iu.test(value)
  );
}

export async function writeBotFile(path: string, contents: string | Uint8Array) {
  const temporary = NodePath.join(NodePath.dirname(path), `.write-${NodeCrypto.randomUUID()}`);
  try {
    await NodeFSP.writeFile(temporary, contents, { flag: "wx", mode: 0o600 });
    await NodeFSP.rename(temporary, path);
  } finally {
    await NodeFSP.rm(temporary, { force: true });
  }
}

export async function readBotBytes(path: string, limit: number): Promise<Uint8Array | null> {
  const info = await fileInfo(path);
  if (!info?.isFile() || info.size > limit || info.nlink !== 1) return null;
  const file = await NodeFSP.open(path, "r");
  try {
    const opened = await file.stat();
    if (opened.ino !== info.ino || opened.dev !== info.dev || opened.nlink !== 1) return null;
    const data = new Uint8Array(info.size + 1);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset, data.length - offset, null);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    return offset <= info.size ? data.subarray(0, offset) : null;
  } finally {
    await file.close();
  }
}

export async function readBotText(path: string, limit = BOT_DOCUMENT_BYTES) {
  const data = await readBotBytes(path, limit);
  return data === null ? null : new TextDecoder().decode(data);
}

export const avatarFormats = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
} as const;

export type BotAvatarUpload = { readonly mime: string; readonly bytes: Uint8Array };

export function avatarFormat({ mime, bytes }: BotAvatarUpload) {
  if (bytes.length > MAX_BOT_AVATAR_BYTES) return null;
  const hex = Buffer.from(bytes.subarray(0, 12)).toString("hex");
  if (mime === avatarFormats.png && hex.startsWith("89504e470d0a1a0a")) return "png";
  if (mime === avatarFormats.jpeg && hex.startsWith("ffd8ff")) return "jpeg";
  if (mime === avatarFormats.webp && hex.startsWith("52494646") && hex.endsWith("57454250")) {
    return "webp";
  }
  if (
    mime === avatarFormats.gif &&
    (hex.startsWith("474946383761") || hex.startsWith("474946383961"))
  ) {
    return "gif";
  }
  return null;
}
