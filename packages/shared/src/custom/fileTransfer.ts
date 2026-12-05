import * as DateTime from "effect/DateTime";
import type { FileTransferSourceClient } from "@t3tools/contracts/file-transfer";
export type {
  FileTransferItem,
  FileTransferItemKind,
  FileTransferListPayload,
  FileTransferSourceClient,
} from "@t3tools/contracts/file-transfer";

export interface FileTransferUploadRequest {
  readonly name: string;
  readonly sizeBytes: number;
  readonly mimeType?: string;
  readonly sourceClient?: FileTransferSourceClient;
  readonly sourceLabel?: string;
  readonly chunkSize?: number;
}

export interface FileTransferUploadState {
  readonly uploadId: string;
  readonly uploadedBytes: number;
  readonly chunkSize: number;
  readonly expiresAt: string;
}

export interface FileTransferChunkResult {
  readonly ok: true;
  readonly uploadId: string;
  readonly uploadedBytes: number;
  readonly complete: boolean;
}

export interface FileTransferChunkRequest {
  readonly uploadId: string;
  readonly offset: number;
  readonly body: Uint8Array;
}

export function parseFileTransferClearCount(raw: unknown): number | null {
  if (!raw || typeof raw !== "object") return null;
  for (const value of [
    "removedCount" in raw && raw.removedCount,
    "deletedCount" in raw && raw.deletedCount,
  ]) {
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
  }
  return null;
}

export function formatFileTransferSize(bytes: number): string {
  const safe = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (safe < 1024) return `${Math.round(safe)} B`;
  const kb = safe / 1024;
  if (kb < 1024) return `${kb >= 100 ? kb.toFixed(0) : kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function formatFileTransferExpiry(
  expiresAt: string,
  nowMs: number = DateTime.toEpochMillis(DateTime.nowUnsafe()),
): string {
  const targetMs = Date.parse(expiresAt);
  if (!Number.isFinite(targetMs)) return "";
  const remainingMs = targetMs - nowMs;
  if (remainingMs <= 0) return "已过期";
  const remainingMinutes = Math.floor(remainingMs / 60_000);
  if (remainingMinutes < 1) return "剩余不足 1 分钟";
  if (remainingMinutes < 60) return `剩余 ${remainingMinutes} 分钟`;
  const remainingHours = Math.floor(remainingMinutes / 60);
  if (remainingHours < 24) return `剩余 ${remainingHours} 小时`;
  const remainingDays = Math.ceil(remainingHours / 24);
  return `剩余 ${remainingDays} 天`;
}
