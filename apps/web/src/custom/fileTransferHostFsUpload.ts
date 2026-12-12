import {
  DEFAULT_HOST_FS_MAX_UPLOAD_BYTES,
  HOST_FS_API_BASE,
  parseHostFsEntry,
} from "@t3tools/client-runtime/file-transfer/http";
import type { EnvironmentId } from "@t3tools/contracts";
import type { HostFsEntry } from "@t3tools/contracts/file-transfer";
import { buildHostFsUploadUrl } from "./fileTransferUrls";
import type { FileTransferUploadProgress } from "./fileTransferTransport";
import { startFileUpload } from "./fileTransferUpload";

export type HostFsUploadResult =
  | {
      readonly ok: true;
      readonly entry: HostFsEntry;
      readonly renamedFrom?: string | undefined;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly status?: number | undefined;
      readonly aborted?: boolean | undefined;
    };

export interface HostFsUploadHandle {
  readonly promise: Promise<HostFsUploadResult>;
  readonly cancel: () => void;
}

type HostFsUploadOptions = {
  readonly dir: string;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly maxFileBytes?: number | undefined;
  readonly onProgress?: ((progress: FileTransferUploadProgress) => void) | undefined;
};

export function uploadHostFsFile(file: File, options: HostFsUploadOptions): HostFsUploadHandle {
  return startFileUpload(file, {
    environmentId: options.environmentId,
    maxFileBytes: options.maxFileBytes ?? DEFAULT_HOST_FS_MAX_UPLOAD_BYTES,
    onProgress: options.onProgress,
    base: HOST_FS_API_BASE + "/upload",
    directPath: buildHostFsUploadUrl({ dir: options.dir, fileName: file.name || "file" }),
    metadata: { dir: options.dir },
    parseComplete: (payload) => {
      const entry = parseHostFsEntry(payload.entry);
      if (!entry) return null;
      const renamedFrom =
        typeof payload.renamedFrom === "string" && payload.renamedFrom
          ? payload.renamedFrom
          : undefined;
      return { ok: true as const, entry, ...(renamedFrom ? { renamedFrom } : {}) };
    },
  });
}
