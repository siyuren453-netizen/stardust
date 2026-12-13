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

export interface LocalAttachmentDiskAdapter {
  readonly write: (attachmentId: string, serializedJson: string) => Promise<void>;
  readonly read: (attachmentId: string) => Promise<string | null>;
  readonly remove: (attachmentId: string) => Promise<void>;
}

const ATTACHMENTS_DIR_NAME = "glimmer-local-attachments";
const storedAttachments = new Map<string, StoredLocalAttachment>();
const pendingUploadSlots = new Map<string, PendingUploadSlot>();
const pendingDiskOps = new Map<string, Promise<void>>();
let uploadCounter = 0;
let diskAdapterOverrideForTests: LocalAttachmentDiskAdapter | null = null;
let expoDiskAdapterPromise: Promise<LocalAttachmentDiskAdapter | null> | null = null;

function sanitizeAttachmentFileName(attachmentId: string): string {
  const cleaned = attachmentId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 120);
  return `${cleaned || "att"}.json`;
}

function isValidStoredLocalAttachment(value: unknown): value is StoredLocalAttachment {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === "string" &&
    candidate.id.length > 0 &&
    (candidate.type === "image" || candidate.type === "file") &&
    typeof candidate.name === "string" &&
    typeof candidate.mimeType === "string" &&
    typeof candidate.sizeBytes === "number" &&
    Number.isFinite(candidate.sizeBytes) &&
    (candidate.dataUrl === undefined || typeof candidate.dataUrl === "string") &&
    (candidate.textContent === undefined || typeof candidate.textContent === "string")
  );
}

async function resolveDiskAdapter(): Promise<LocalAttachmentDiskAdapter | null> {
  if (diskAdapterOverrideForTests !== null) {
    return diskAdapterOverrideForTests;
  }
  if (expoDiskAdapterPromise !== null) {
    return expoDiskAdapterPromise;
  }
  expoDiskAdapterPromise = (async () => {
    try {
      const expoFs = await import("expo-file-system");
      if (
        !expoFs ||
        typeof expoFs.Directory !== "function" ||
        typeof expoFs.File !== "function" ||
        !expoFs.Paths
      ) {
        return null;
      }
      const documentDir = expoFs.Paths.document;
      if (!documentDir || typeof documentDir.uri !== "string" || documentDir.uri.length === 0) {
        return null;
      }
      const getRootDir = () => new expoFs.Directory(documentDir, ATTACHMENTS_DIR_NAME);
      return {
        write: async (attachmentId: string, serializedJson: string) => {
          const rootDir = getRootDir();
          if (!rootDir.exists) {
            rootDir.create({ intermediates: true, idempotent: true });
          }
          const targetFile = new expoFs.File(rootDir, sanitizeAttachmentFileName(attachmentId));
          targetFile.create({ intermediates: true, overwrite: true });
          await targetFile.write(serializedJson);
        },
        read: async (attachmentId: string) => {
          const rootDir = getRootDir();
          if (!rootDir.exists) return null;
          const targetFile = new expoFs.File(rootDir, sanitizeAttachmentFileName(attachmentId));
          if (!targetFile.exists) return null;
          return targetFile.text();
        },
        remove: async (attachmentId: string) => {
          const rootDir = getRootDir();
          if (!rootDir.exists) return;
          const targetFile = new expoFs.File(rootDir, sanitizeAttachmentFileName(attachmentId));
          if (targetFile.exists) {
            targetFile.delete();
          }
        },
      };
    } catch {
      return null;
    }
  })();
  return expoDiskAdapterPromise;
}

function enqueueDiskOp(attachmentId: string, task: () => Promise<void>): Promise<void> {
  const previous = pendingDiskOps.get(attachmentId) ?? Promise.resolve();
  const next = previous
    .catch(() => undefined)
    .then(task)
    .catch(() => undefined);
  pendingDiskOps.set(attachmentId, next);
  void next.finally(() => {
    if (pendingDiskOps.get(attachmentId) === next) {
      pendingDiskOps.delete(attachmentId);
    }
  });
  return next;
}

export function __setAttachmentDiskAdapterForTests(
  adapter: LocalAttachmentDiskAdapter | null,
): void {
  diskAdapterOverrideForTests = adapter;
  expoDiskAdapterPromise = null;
}

export async function flushPendingLocalAttachmentDiskOps(): Promise<void> {
  while (pendingDiskOps.size > 0) {
    await Promise.all(pendingDiskOps.values());
  }
}

export function __clearInMemoryAttachmentsCacheForTests(): void {
  storedAttachments.clear();
}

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

export function pruneExpiredUploadSlots(now: number = Date.now()): number {
  let pruned = 0;
  for (const [token, slot] of pendingUploadSlots.entries()) {
    if (slot.expiresAt <= now) {
      pendingUploadSlots.delete(token);
      pruned += 1;
    }
  }
  return pruned;
}

export function getPendingUploadSlotCountForTests(): number {
  return pendingUploadSlots.size;
}

export function storeLocalAttachment(entry: StoredLocalAttachment): void {
  storedAttachments.set(entry.id, entry);
  const serialized = JSON.stringify(entry);
  void enqueueDiskOp(entry.id, async () => {
    const adapter = await resolveDiskAdapter();
    if (!adapter) return;
    await adapter.write(entry.id, serialized);
  });
}

export function getLocalAttachment(attachmentId: string): StoredLocalAttachment | null {
  return storedAttachments.get(attachmentId) ?? null;
}

export async function ensureLocalAttachmentLoaded(
  attachmentId: string,
): Promise<StoredLocalAttachment | null> {
  const cached = storedAttachments.get(attachmentId);
  if (cached) return cached;
  const inflight = pendingDiskOps.get(attachmentId);
  if (inflight) {
    await inflight;
    const afterInflight = storedAttachments.get(attachmentId);
    if (afterInflight) return afterInflight;
  }
  const adapter = await resolveDiskAdapter();
  if (!adapter) return null;
  try {
    const raw = await adapter.read(attachmentId);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isValidStoredLocalAttachment(parsed)) return null;
    storedAttachments.set(parsed.id, parsed);
    return parsed;
  } catch {
    return null;
  }
}

export async function hydratePersistedLocalAttachments(
  attachmentIds: Iterable<string>,
): Promise<void> {
  const uniqueIds = new Set<string>();
  for (const id of attachmentIds) {
    if (id && !storedAttachments.has(id)) {
      uniqueIds.add(id);
    }
  }
  if (uniqueIds.size === 0) return;
  const pending = uniqueIds.values();
  const load = async () => {
    for (const id of pending) await ensureLocalAttachmentLoaded(id);
  };
  await Promise.all(Array.from({ length: Math.min(4, uniqueIds.size) }, load));
}

export function deleteLocalAttachment(attachmentId: string): void {
  storedAttachments.delete(attachmentId);
  void enqueueDiskOp(attachmentId, async () => {
    const adapter = await resolveDiskAdapter();
    if (!adapter) return;
    await adapter.remove(attachmentId);
  });
}

export function deleteLocalAttachments(attachmentIds: Iterable<string>): void {
  const seen = new Set<string>();
  for (const id of attachmentIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    deleteLocalAttachment(id);
  }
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
  const now = Date.now();
  pruneExpiredUploadSlots(now);
  uploadCounter += 1;
  const token = `platt_${now.toString(36)}_${uploadCounter}`;
  const expiresAt = now + 10 * 60_000;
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
  const now = Date.now();
  pruneExpiredUploadSlots(now);
  const slot = pendingUploadSlots.get(token);
  if (!slot) return null;
  pendingUploadSlots.delete(token);
  if (slot.expiresAt <= now) return null;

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
    storeLocalAttachment(record);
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
  storeLocalAttachment(record);
  return record;
}

export function __resetPhoneLocalAttachmentsForTests(): void {
  storedAttachments.clear();
  pendingUploadSlots.clear();
  pendingDiskOps.clear();
  uploadCounter = 0;
  diskAdapterOverrideForTests = null;
  expoDiskAdapterPromise = null;
}
