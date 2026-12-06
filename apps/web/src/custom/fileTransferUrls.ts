import {
  HOST_FS_API_BASE,
  buildFileTransferItemPath,
  buildFileTransferUploadPath,
  buildFileTransferDownloadPath,
} from "@t3tools/client-runtime/file-transfer/http";
import { buildWebCustomApiUrl } from "./customHttpClient";
import type { FileTransferSourceClient } from "@t3tools/shared/custom/file-transfer";
import type { HostFsSort } from "@t3tools/contracts/file-transfer";

export function buildFileTransferUrl(
  pathname: string,
  httpBaseUrl?: string | null,
  fallbackOrigin?: string,
): string {
  return buildWebCustomApiUrl(pathname, httpBaseUrl, fallbackOrigin);
}

export function buildFileTransferUploadUrl(input: {
  readonly fileName: string;
  readonly mimeType?: string | undefined;
  readonly sourceClient: FileTransferSourceClient;
  readonly httpBaseUrl?: string | null | undefined;
  readonly fallbackOrigin?: string | undefined;
}): string {
  const pathname = buildFileTransferUploadPath(
    input.fileName || "file",
    input.sourceClient,
    input.mimeType?.trim() || "application/octet-stream",
  );
  return buildFileTransferUrl(pathname, input.httpBaseUrl, input.fallbackOrigin);
}

export function buildFileTransferDownloadUrl(
  id: string,
  options?: {
    readonly inline?: boolean | undefined;
    readonly ticket?: string | undefined;
    readonly httpBaseUrl?: string | null | undefined;
    readonly fallbackOrigin?: string | undefined;
  },
): string {
  const pathname = buildFileTransferDownloadPath(id, options);
  return buildFileTransferUrl(pathname, options?.httpBaseUrl, options?.fallbackOrigin);
}

export function buildFileTransferTextUrl(
  id: string,
  options?: {
    readonly httpBaseUrl?: string | null | undefined;
    readonly fallbackOrigin?: string | undefined;
  },
): string {
  const pathname = buildFileTransferItemPath(id) + "/text";
  return buildFileTransferUrl(pathname, options?.httpBaseUrl, options?.fallbackOrigin);
}

export function buildHostFsRootsUrl(options?: {
  readonly httpBaseUrl?: string | null | undefined;
  readonly fallbackOrigin?: string | undefined;
}): string {
  return buildFileTransferUrl(
    `${HOST_FS_API_BASE}/roots`,
    options?.httpBaseUrl,
    options?.fallbackOrigin,
  );
}

export function buildHostFsListUrl(input: {
  readonly path: string;
  readonly q?: string | undefined;
  readonly sort?: HostFsSort | undefined;
  readonly cursor?: string | undefined;
  readonly httpBaseUrl?: string | null | undefined;
  readonly fallbackOrigin?: string | undefined;
}): string {
  const params = new URLSearchParams();
  params.set("path", input.path);
  const trimmedQuery = input.q?.trim() ?? "";
  if (trimmedQuery.length > 0) {
    params.set("q", trimmedQuery);
  }
  if (input.sort) {
    params.set("sort", input.sort);
  }
  if (input.cursor) params.set("cursor", input.cursor);
  return buildFileTransferUrl(
    `${HOST_FS_API_BASE}/list?${params.toString()}`,
    input.httpBaseUrl,
    input.fallbackOrigin,
  );
}

export function buildHostFsDownloadUrl(
  filePath: string,
  options?: {
    readonly inline?: boolean | undefined;
    readonly ticket?: string | undefined;
    readonly httpBaseUrl?: string | null | undefined;
    readonly fallbackOrigin?: string | undefined;
  },
): string {
  const params = new URLSearchParams();
  params.set("path", filePath);
  if (options?.inline) {
    params.set("inline", "1");
  }
  if (options?.ticket) {
    params.set("ticket", options.ticket);
  }
  return buildFileTransferUrl(
    `${HOST_FS_API_BASE}/download?${params.toString()}`,
    options?.httpBaseUrl,
    options?.fallbackOrigin,
  );
}

export function buildHostFsUploadUrl(input: {
  readonly dir: string;
  readonly fileName: string;
  readonly httpBaseUrl?: string | null | undefined;
  readonly fallbackOrigin?: string | undefined;
}): string {
  const params = new URLSearchParams();
  params.set("dir", input.dir);
  params.set("name", input.fileName || "file");
  return buildFileTransferUrl(
    `${HOST_FS_API_BASE}/upload?${params.toString()}`,
    input.httpBaseUrl,
    input.fallbackOrigin,
  );
}
