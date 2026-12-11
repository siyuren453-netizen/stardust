import { PROVIDER_SEND_TURN_MAX_IMAGE_BYTES } from "@t3tools/contracts";
import {
  downscalableImageMimeType,
  fitImageAttachmentSize,
} from "@t3tools/client-runtime/image-attachment-size";
import { IMAGE_SIGNATURE_BYTES, resolveSniffedImageMimeType } from "@t3tools/shared/image";
import {
  IMAGE_DIMENSIONS_HEADER_BYTES,
  readImageDimensions,
} from "@t3tools/shared/imageDimensions";
import { estimateBase64ByteSize } from "./base64";

const PHOTO_JPEG_QUALITY = 0.85;
const MAX_BYTE_LIMIT_SHRINKS = 3;

function shrinkToByteLimit(
  size: { readonly width: number; readonly height: number },
  bytes: number,
): { width: number; height: number } | null {
  if (bytes <= PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) return null;
  // Encoded size tracks pixel count, so scale each edge by the square root with some headroom.
  const scale = Math.sqrt(PROVIDER_SEND_TURN_MAX_IMAGE_BYTES / bytes) * 0.9;
  const next = {
    width: Math.max(1, Math.floor(size.width * scale)),
    height: Math.max(1, Math.floor(size.height * scale)),
  };
  return next.width < size.width || next.height < size.height ? next : null;
}

export interface RenderedPhotoResult {
  readonly uri: string;
  readonly sizeBytes: number;
}

async function readSavedPhotoSizeBytes(
  uri: string,
  fallbackBase64?: string,
): Promise<number | null> {
  try {
    const { File } = await import("expo-file-system");
    const size = new File(uri).size;
    if (typeof size === "number" && Number.isFinite(size) && size > 0) {
      return size;
    }
  } catch {
    // Fall back when expo-file-system is unavailable in isolated unit tests.
  }
  if (fallbackBase64) {
    const estimated = estimateBase64ByteSize(fallbackBase64);
    return estimated > 0 ? estimated : null;
  }
  return null;
}

async function readImageHeaderBytes(
  uri: string,
  length: number,
  base64?: string,
): Promise<Uint8Array | null> {
  if (base64 !== undefined) {
    const header = atob(base64.slice(0, Math.ceil(length / 3) * 4));
    const bytes = new Uint8Array(header.length);
    for (let index = 0; index < header.length; index += 1) bytes[index] = header.charCodeAt(index);
    return bytes;
  }
  const { File, FileMode } = await import("expo-file-system");
  const handle = new File(uri).open(FileMode.ReadOnly);
  if (!handle || typeof handle.readBytes !== "function") {
    return null;
  }
  try {
    const bytes = await handle.readBytes(length);
    return bytes.byteLength > 0 ? bytes : null;
  } finally {
    handle.close();
  }
}

export async function resolveComposerImageMimeType(uri: string, mimeType: string): Promise<string> {
  const bytes = await readImageHeaderBytes(uri, IMAGE_SIGNATURE_BYTES).catch(() => null);
  return resolveSniffedImageMimeType(bytes, mimeType);
}

export async function renderPhoto(
  uri: string,
  format: "jpeg" | "png" = "jpeg",
): Promise<RenderedPhotoResult> {
  const { ImageManipulator, SaveFormat } = await import("expo-image-manipulator");
  let image = await ImageManipulator.manipulate(uri).renderAsync();
  try {
    let size = fitImageAttachmentSize(image);
    for (let shrinks = 0; ; shrinks += 1) {
      if (size !== null) {
        const resized = await ImageManipulator.manipulate(image).resize(size).renderAsync();
        image.release();
        image = resized;
      }
      const saved = await image.saveAsync({
        format: format === "png" ? SaveFormat.PNG : SaveFormat.JPEG,
        compress: PHOTO_JPEG_QUALITY,
      });
      const sizeBytes = await readSavedPhotoSizeBytes(saved.uri, saved.base64);
      if (sizeBytes === null || sizeBytes <= 0) {
        throw new Error("The rendered photo has no bytes.");
      }
      // PNG ignores compress, so a resampled PNG can encode larger than its original.
      size = shrinks < MAX_BYTE_LIMIT_SHRINKS ? shrinkToByteLimit(image, sizeBytes) : null;
      if (size === null) return { uri: saved.uri, sizeBytes };
      try {
        const { File } = await import("expo-file-system");
        const discarded = new File(saved.uri);
        if (discarded.exists) discarded.delete();
      } catch (error) {
        console.warn("[composer-images] could not remove discarded render", error);
      }
    }
  } finally {
    image.release();
  }
}

/** Returns null to keep original bytes if they fit, use another format, or native rendering fails. */
export async function fitComposerImage(image: {
  readonly uri: string;
  readonly mimeType: string;
  readonly base64?: string;
}): Promise<RenderedPhotoResult | null> {
  try {
    const bytes = await readImageHeaderBytes(
      image.uri,
      IMAGE_DIMENSIONS_HEADER_BYTES,
      image.base64,
    );
    if (bytes === null) return null;
    const mimeType = downscalableImageMimeType(resolveSniffedImageMimeType(bytes, image.mimeType));
    if (mimeType === null) return null;
    const dimensions = readImageDimensions(bytes);
    if (dimensions === null || fitImageAttachmentSize(dimensions) === null) return null;
    return await renderPhoto(image.uri, mimeType === "image/png" ? "png" : "jpeg");
  } catch (error) {
    console.warn("[composer-images] could not scale an oversized image", error);
    return null;
  }
}
