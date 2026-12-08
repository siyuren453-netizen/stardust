import type { ChatAttachment } from "@t3tools/contracts";

export interface StoredLocalAttachment {
  readonly id: string;
  readonly type: "image" | "file";
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly dataUrl?: string | undefined;
  readonly textContent?: string | undefined;
}

interface PendingUploadSlot {
  readonly attachmentId: string;
  readonly type: "image" | "file";
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly expiresAt: number;
}

const storedAttachments = new Map<string, StoredLocalAttachment>();
const pendingUploadSlots = new Map<string, PendingUploadSlot>();
let uploadCounter = 0;

const TEXT_MIME_EXACT = new Set([
  "application/json",
  "application/xml",
  "application/javascript",
  "application/typescript",
  "application/x-javascript",
  "application/x-typescript",
  "application/yaml",
  "application/x-yaml",
  "application/toml",
  "application/sql",
  "application/graphql",
  "application/x-sh",
  "application/csv",
]);

const TEXT_FILE_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".markdown",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".xml",
  ".csv",
  ".tsv",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".rb",
  ".go",
  ".rs",
  ".java",
  ".kt",
  ".swift",
  ".c",
  ".cpp",
  ".h",
  ".hpp",
  ".cs",
  ".sh",
  ".bash",
  ".zsh",
  ".ps1",
  ".html",
  ".css",
  ".scss",
  ".sql",
  ".log",
  ".ini",
  ".env",
]);

export function isSupportedLocalTextAttachment(
  attachment: Pick<ChatAttachment, "type" | "name" | "mimeType"> & {
    readonly source?: unknown;
  },
): boolean {
  if (attachment.type !== "file") return false;
  if (
    attachment.source &&
    typeof attachment.source === "object" &&
    "_tag" in attachment.source &&
    attachment.source._tag === "pasted-text"
  ) {
    return true;
  }
  const normalizedMime = attachment.mimeType.trim().toLowerCase().split(";")[0]?.trim() ?? "";
  if (normalizedMime.startsWith("text/") || TEXT_MIME_EXACT.has(normalizedMime)) {
    return true;
  }
  if (normalizedMime.endsWith("+json") || normalizedMime.endsWith("+xml")) {
    return true;
  }
  const dotIndex = attachment.name.lastIndexOf(".");
  if (dotIndex >= 0) {
    const ext = attachment.name.slice(dotIndex).toLowerCase();
    if (TEXT_FILE_EXTENSIONS.has(ext)) return true;
  }
  return false;
}

export function isSupportedLocalImageAttachment(
  attachment: Pick<ChatAttachment, "type" | "mimeType">,
): boolean {
  return attachment.type === "image" && /^image\//iu.test(attachment.mimeType.trim());
}

export function bytesToBase64(bytes: Uint8Array): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    const triplet = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out += alphabet[(triplet >> 18) & 0x3f];
    out += alphabet[(triplet >> 12) & 0x3f];
    out += b === undefined ? "=" : alphabet[(triplet >> 6) & 0x3f];
    out += c === undefined ? "=" : alphabet[triplet & 0x3f];
  }
  return out;
}

export function storeLocalAttachment(entry: StoredLocalAttachment): void {
  storedAttachments.set(entry.id, entry);
}

export function getLocalAttachment(attachmentId: string): StoredLocalAttachment | null {
  return storedAttachments.get(attachmentId) ?? null;
}

export function deleteLocalAttachment(attachmentId: string): void {
  storedAttachments.delete(attachmentId);
}

export function createLocalAttachmentUploadSlot(input: {
  readonly type: "image" | "file";
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}): {
  readonly attachmentId: string;
  readonly relativeUrl: string;
  readonly expiresAt: number;
} {
  uploadCounter += 1;
  const token = `platt_${Date.now().toString(36)}_${uploadCounter}`;
  const expiresAt = Date.now() + 10 * 60_000;
  pendingUploadSlots.set(token, {
    attachmentId: token,
    type: input.type,
    name: input.name,
    mimeType: input.mimeType,
    sizeBytes: input.sizeBytes,
    expiresAt,
  });
  return {
    attachmentId: token,
    relativeUrl: `/api/attachments/upload/${token}`,
    expiresAt,
  };
}

export function commitLocalAttachmentUpload(
  token: string,
  bytes: Uint8Array,
  overrideMimeType?: string | null,
): StoredLocalAttachment | null {
  const slot = pendingUploadSlots.get(token);
  if (!slot) return null;
  pendingUploadSlots.delete(token);

  const mimeType =
    overrideMimeType && overrideMimeType.trim().length > 0
      ? overrideMimeType.trim().split(";")[0]!.trim()
      : slot.mimeType;

  if (slot.type === "image" || /^image\//iu.test(mimeType)) {
    const dataUrl = `data:${mimeType};base64,${bytesToBase64(bytes)}`;
    const record: StoredLocalAttachment = {
      id: slot.attachmentId,
      type: "image",
      name: slot.name,
      mimeType,
      sizeBytes: bytes.byteLength || slot.sizeBytes,
      dataUrl,
    };
    storedAttachments.set(record.id, record);
    return record;
  }

  const textContent = isSupportedLocalTextAttachment({
    type: "file",
    name: slot.name,
    mimeType,
  })
    ? new TextDecoder("utf-8", { fatal: false }).decode(bytes)
    : undefined;

  const record: StoredLocalAttachment = {
    id: slot.attachmentId,
    type: "file",
    name: slot.name,
    mimeType,
    sizeBytes: bytes.byteLength || slot.sizeBytes,
    ...(textContent !== undefined ? { textContent } : {}),
  };
  storedAttachments.set(record.id, record);
  return record;
}

export function __resetPhoneLocalAttachmentsForTests(): void {
  storedAttachments.clear();
  pendingUploadSlots.clear();
  uploadCounter = 0;
}
