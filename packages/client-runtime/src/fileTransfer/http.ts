import type {
  FileTransferSourceClient,
  FileTransferItem,
  HostFsRoot,
  HostFsBreadcrumb,
  HostFsEntry,
} from "@t3tools/contracts/file-transfer";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

export function readFiniteNumber(value: unknown, fallback = 0): number {
  if (typeof value === "bigint") {
    return Number(value);
  }
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

const VALID_SOURCE_CLIENTS = new Set<FileTransferSourceClient>([
  "windows-desktop",
  "web",
  "ios",
  "android",
  "desktop",
  "unknown",
]);

function normalizeSourceClient(value: unknown): FileTransferSourceClient {
  if (typeof value === "string" && VALID_SOURCE_CLIENTS.has(value as FileTransferSourceClient)) {
    return value as FileTransferSourceClient;
  }
  return "unknown";
}

export function parseFileTransferItem(
  raw: unknown,
  legacyNames?: { readonly text: string; readonly file: string },
): FileTransferItem | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const rawId = readString(record.id);
  const id = legacyNames ? rawId.trim() : rawId;
  const kind =
    record.kind === "file" || record.kind === "text" ? record.kind : legacyNames ? "file" : null;
  if (!id || !kind) return null;

  const name = readString(record.name);
  const mimeType = legacyNames
    ? readString(record.mimeType).trim() ||
      (kind === "text" ? "text/plain; charset=utf-8" : "application/octet-stream")
    : readString(record.mimeType, "application/octet-stream");
  const textContent = typeof record.textContent === "string" ? record.textContent : undefined;
  const textPreview =
    typeof record.textPreview === "string"
      ? record.textPreview
      : legacyNames
        ? textContent?.slice(0, 200)
        : undefined;
  return {
    id,
    kind,
    name: legacyNames ? name.trim() || legacyNames[kind] : name,
    mimeType,
    sizeBytes: Math.max(0, readFiniteNumber(record.sizeBytes)),
    ...(textContent !== undefined ? { textContent } : {}),
    ...(textPreview !== undefined ? { textPreview } : {}),
    ...(!legacyNames &&
    typeof record.textSizeBytes === "number" &&
    Number.isFinite(record.textSizeBytes)
      ? { textSizeBytes: Math.max(0, Math.trunc(record.textSizeBytes)) }
      : {}),
    ...(typeof record.hasFullText === "boolean" ? { hasFullText: record.hasFullText } : {}),
    isImage:
      record.isImage === true ||
      (legacyNames !== undefined && kind === "file" && mimeType.toLowerCase().startsWith("image/")),
    sourceClient: normalizeSourceClient(record.sourceClient),
    sourceLabel: legacyNames
      ? readString(record.sourceLabel).trim()
      : readString(record.sourceLabel),
    createdAt: typeof record.createdAt === "string" ? record.createdAt : "",
    expiresAt: typeof record.expiresAt === "string" ? record.expiresAt : "",
  };
}

export function parseHostFsRoot(raw: unknown, trimLabels = false): HostFsRoot | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const rawId = readString(record.id);
  const rawLabel = readString(record.label);
  const id = trimLabels ? rawId.trim() : rawId;
  const label = trimLabels ? rawLabel.trim() : rawLabel;
  const path = typeof record.path === "string" ? record.path : "";
  const kind = record.kind === "shortcut" || record.kind === "drive" ? record.kind : null;
  if (!id || !label || !path || !kind) return null;
  return { id, label, path, kind };
}

export function parseHostFsBreadcrumb(raw: unknown): HostFsBreadcrumb | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name : "";
  const path = typeof record.path === "string" ? record.path : "";
  if (!name || !path) return null;
  return { name, path };
}

export function parseHostFsEntry(raw: unknown, includeRelativePath = true): HostFsEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name : "";
  const path = typeof record.path === "string" ? record.path : "";
  const kind = record.kind === "directory" || record.kind === "file" ? record.kind : null;
  if (!name || !path || !kind) return null;
  return {
    name,
    path,
    kind,
    size:
      typeof record.size === "number" && Number.isFinite(record.size)
        ? Math.max(0, record.size)
        : 0,
    mtimeMs:
      typeof record.mtimeMs === "number" && Number.isFinite(record.mtimeMs)
        ? Math.max(0, record.mtimeMs)
        : 0,
    isImage: record.isImage === true,
    ...(includeRelativePath &&
    typeof record.relativePath === "string" &&
    record.relativePath.length > 0
      ? { relativePath: record.relativePath }
      : {}),
  };
}

export function readServerErrorMessage(
  payload: Record<string, unknown> | null,
  fallback: string | (() => string),
): string {
  if (payload) {
    if (typeof payload.error === "string" && payload.error.trim().length > 0) {
      return payload.error.trim();
    }
    if (typeof payload.message === "string" && payload.message.trim().length > 0) {
      return payload.message.trim();
    }
  }
  return typeof fallback === "function" ? fallback() : fallback;
}

export function isAuthFailureStatus(status: number | undefined): boolean {
  return status === 401 || status === 403;
}

export const FILE_TRANSFER_API_BASE = "/api/custom/file-transfer";
export const HOST_FS_API_BASE = FILE_TRANSFER_API_BASE + "/host-fs";
export const DEFAULT_MAX_FILE_BYTES = 500 * 1024 * 1024;
export const DEFAULT_HOST_FS_MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024;

export function buildFileTransferItemPath(id: string): string {
  return FILE_TRANSFER_API_BASE + "/items/" + encodeURIComponent(id);
}

export function buildFileTransferUploadPath(
  name: string,
  sourceClient: FileTransferSourceClient,
  mimeType?: string,
): string {
  const params = new URLSearchParams();
  params.set("name", name);
  params.set("sourceClient", sourceClient);
  if (mimeType) params.set("mimeType", mimeType);
  return FILE_TRANSFER_API_BASE + "/upload?" + params.toString();
}

export function buildFileTransferDownloadPath(
  id: string,
  options?: { readonly inline?: boolean | undefined; readonly ticket?: string | undefined },
): string {
  const params = new URLSearchParams();
  if (options?.inline) params.set("inline", "1");
  if (options?.ticket) params.set("ticket", options.ticket);
  const query = params.toString();
  return buildFileTransferItemPath(id) + "/download" + (query ? "?" + query : "");
}

export function isAbortLikeError(
  error: unknown,
  signal?: AbortSignal,
  matchNativeMessage = false,
): boolean {
  return (
    signal?.aborted === true ||
    (error instanceof Error &&
      (error.name === "AbortError" || (matchNativeMessage && /cancel|abort/iu.test(error.message))))
  );
}

export async function readFileTransferResponse(request: Promise<Response>) {
  const response = await request;
  const value: unknown = await response.json().catch(() => null);
  return { response, payload: isRecord(value) ? value : null };
}

export async function requestFileTransferList(
  request: (path: string) => Promise<Response>,
  parseItem: (item: unknown) => FileTransferItem | null,
  allowMissingItems = false,
) {
  const { response, payload } = await readFileTransferResponse(
    request(FILE_TRANSFER_API_BASE + "/items"),
  );
  if (
    !response.ok ||
    payload?.ok !== true ||
    (!allowMissingItems && !Array.isArray(payload.items))
  ) {
    return { ok: false, status: response.status, payload } as const;
  }
  const items = Array.isArray(payload.items)
    ? payload.items.map(parseItem).filter((item): item is FileTransferItem => item !== null)
    : [];
  return { ok: true, payload, items } as const;
}
