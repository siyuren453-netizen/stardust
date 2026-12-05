import {
  ChatAttachmentId,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  type UploadChatImageAttachment,
} from "@t3tools/contracts";
import { readFileAsDataUrl } from "../lib/imageCompression";
import { randomUUID } from "../lib/utils";
import { type GroupRoomMessageAttachment } from "./orchestratorRooms";

const MAX_INLINE_PREVIEW_DATA_URL_CHARS = 36_000;
export interface RoomDraftImageFile {
  readonly id: string;
  readonly file: File;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly signature: string;
  readonly previewUrl?: string | undefined;
}

export interface RoomComposerDraft {
  readonly text: string;
  readonly files: readonly RoomDraftImageFile[];
}

export const EMPTY_COMPOSER_DRAFT: RoomComposerDraft = Object.freeze({
  text: "",
  files: Object.freeze([]),
});

// Keeps high-res in-session previews for large images whose raw dataUrl exceeds localStorage cap.
const sessionAttachmentPreviewById = new Map<string, string>();

function hashBytesFnv1a(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < bytes.length; index += 1) {
    hash ^= bytes[index]!;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

async function computeFileContentSignature(file: File): Promise<string> {
  try {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    return `${file.type}:${file.size}:${hashBytesFnv1a(bytes)}`;
  } catch {
    return `${file.type}:${file.size}:${file.lastModified}:${file.name}`;
  }
}

async function buildCompactImageThumbnail(dataUrl: string): Promise<string | undefined> {
  if (!dataUrl.startsWith("data:image/")) return undefined;
  if (dataUrl.length <= MAX_INLINE_PREVIEW_DATA_URL_CHARS) return dataUrl;
  if (typeof document === "undefined" || typeof Image === "undefined") return undefined;
  return new Promise<string | undefined>((resolve) => {
    const image = new Image();
    image.onload = () => {
      try {
        const maxEdge = 220;
        const scale = Math.min(1, maxEdge / Math.max(image.width || 1, image.height || 1));
        const width = Math.max(1, Math.round(image.width * scale));
        const height = Math.max(1, Math.round(image.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) {
          resolve(undefined);
          return;
        }
        context.drawImage(image, 0, 0, width, height);
        const compressed = canvas.toDataURL("image/jpeg", 0.72);
        resolve(compressed.length <= MAX_INLINE_PREVIEW_DATA_URL_CHARS ? compressed : undefined);
      } catch {
        resolve(undefined);
      }
    };
    image.onerror = () => resolve(undefined);
    image.src = dataUrl;
  });
}

export async function prepareDraftImageFiles(rawFiles: readonly File[]): Promise<{
  readonly accepted: readonly RoomDraftImageFile[];
  readonly rejectedCount: number;
}> {
  const validFiles: File[] = [];
  let rejectedCount = 0;
  for (const file of rawFiles) {
    if (file.type.startsWith("image/") && file.size <= PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) {
      validFiles.push(file);
    } else {
      rejectedCount += 1;
    }
  }
  const accepted = await Promise.all(
    validFiles.map(async (file): Promise<RoomDraftImageFile> => {
      const signature = await computeFileContentSignature(file);
      const previewUrl = await readFileAsDataUrl(file).catch(() => undefined);
      return {
        id: randomUUID(),
        file,
        name: file.name || "image.png",
        mimeType: file.type,
        sizeBytes: file.size,
        signature,
        ...(previewUrl ? { previewUrl } : {}),
      };
    }),
  );
  return { accepted, rejectedCount };
}

export async function prepareUploadAndTimelineAttachments(
  draftFiles: readonly RoomDraftImageFile[],
): Promise<{
  readonly uploadAttachments: readonly UploadChatImageAttachment[];
  readonly messageAttachments: readonly GroupRoomMessageAttachment[];
} | null> {
  try {
    const uploadAttachments: UploadChatImageAttachment[] = [];
    const messageAttachments: GroupRoomMessageAttachment[] = [];
    for (const item of draftFiles) {
      const dataUrl = item.previewUrl ?? (await readFileAsDataUrl(item.file));
      const id = ChatAttachmentId.make(randomUUID());
      uploadAttachments.push({
        type: "image",
        id,
        name: item.name,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        dataUrl,
      });
      sessionAttachmentPreviewById.set(id, dataUrl);
      const compactPreview = await buildCompactImageThumbnail(dataUrl);
      messageAttachments.push({
        id,
        name: item.name,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        ...(compactPreview ? { previewDataUrl: compactPreview } : {}),
      });
    }
    return { uploadAttachments, messageAttachments };
  } catch {
    return null;
  }
}

export function getRoomAttachmentPreview(id: string) {
  return sessionAttachmentPreviewById.get(id);
}
