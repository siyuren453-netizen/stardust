/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer screen intentionally renders concise Chinese UI copy */

import * as Clipboard from "expo-clipboard";
import { Platform } from "react-native";
import { beginForegroundHandoff } from "../lib/foreground-handoff";
import {
  performAndroidDownloadAction,
  getAndroidDownloadedFilesModule,
  inferDownloadedFileMimeType,
} from "./downloadedFiles";
import { type FileTransferUploadEntry } from "./fileTransferManager";

export function isAndroidApkFile(fileName: string): boolean {
  return Platform.OS === "android" && fileName.toLowerCase().endsWith(".apk");
}

function inferImagePickerFileName(uri: string, fallbackExt: string, index: number): string {
  const segment = uri.split("/").pop()?.split("?")[0]?.trim();
  if (segment && segment.includes(".")) return segment;
  return `media-${Date.now()}-${index + 1}.${fallbackExt}`;
}

export async function pickTransferDocumentsAsync(): Promise<{
  readonly assets: ReadonlyArray<FileTransferUploadEntry>;
  readonly error: string | null;
}> {
  const endHandoff = beginForegroundHandoff();
  let assets: ReadonlyArray<FileTransferUploadEntry> = [];
  let error: string | null = null;
  try {
    const { getDocumentAsync } = await import("expo-document-picker");
    const picked = await getDocumentAsync({
      multiple: true,
      copyToCacheDirectory: true,
    });
    if (!picked.canceled) {
      assets = picked.assets.map((asset, index) => ({
        uri: asset.uri,
        name: asset.name.trim().length > 0 ? asset.name.trim() : `file-${index + 1}`,
        mimeType: asset.mimeType ?? undefined,
        sizeBytes: asset.size ?? null,
        cleanupAfterUpload: true,
      }));
    }
  } catch (cause) {
    error = cause instanceof Error ? cause.message : "打开文件选择器失败。";
  }
  endHandoff();
  return { assets, error };
}

export async function takeTransferPhotoAsync(): Promise<{
  readonly assets: ReadonlyArray<FileTransferUploadEntry>;
  readonly error: string | null;
}> {
  const endHandoff = beginForegroundHandoff();
  let assets: ReadonlyArray<FileTransferUploadEntry> = [];
  let error: string | null = null;
  try {
    const imagePicker = await import("expo-image-picker");
    const existing =
      typeof imagePicker.getCameraPermissionsAsync === "function"
        ? await imagePicker.getCameraPermissionsAsync()
        : null;
    if (!existing?.granted) {
      const requested =
        typeof imagePicker.requestCameraPermissionsAsync === "function"
          ? await imagePicker.requestCameraPermissionsAsync()
          : { granted: true };
      if (!requested.granted) {
        return { assets: [], error: "相机权限已被拒绝，请在系统设置中允许访问相机。" };
      }
    }
    const picked = await imagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      quality: 1,
    });
    if (!picked.canceled) {
      assets = picked.assets.map((asset, index) => {
        const name =
          asset.fileName && asset.fileName.trim().length > 0
            ? asset.fileName.trim()
            : inferImagePickerFileName(asset.uri, "jpg", index);
        const mimeType =
          asset.mimeType && asset.mimeType.trim().length > 0 ? asset.mimeType : "image/jpeg";
        return {
          uri: asset.uri,
          name,
          mimeType,
          sizeBytes: asset.fileSize ?? null,
        };
      });
    }
  } catch (cause) {
    error = cause instanceof Error ? cause.message : "打开相机失败，请检查相机访问权限。";
  } finally {
    endHandoff();
  }
  return { assets, error };
}

export async function pickTransferMediaAsync(): Promise<{
  readonly assets: ReadonlyArray<FileTransferUploadEntry>;
  readonly error: string | null;
}> {
  const endHandoff = beginForegroundHandoff();
  let assets: ReadonlyArray<FileTransferUploadEntry> = [];
  let error: string | null = null;
  try {
    const { launchImageLibraryAsync } = await import("expo-image-picker");
    const picked = await launchImageLibraryAsync({
      mediaTypes: ["images", "videos"],
      allowsMultipleSelection: true,
    });
    if (!picked.canceled) {
      assets = picked.assets.map((asset, index) => {
        const isVideo = asset.type === "video";
        const fallbackExt = isVideo ? "mp4" : "jpg";
        const name =
          asset.fileName && asset.fileName.trim().length > 0
            ? asset.fileName.trim()
            : inferImagePickerFileName(asset.uri, fallbackExt, index);
        const mimeType =
          asset.mimeType && asset.mimeType.trim().length > 0
            ? asset.mimeType
            : isVideo
              ? "video/mp4"
              : "image/jpeg";
        return {
          uri: asset.uri,
          name,
          mimeType,
          sizeBytes: asset.fileSize ?? null,
        };
      });
    }
  } catch (cause) {
    error = cause instanceof Error ? cause.message : "打开相册失败，请检查相册访问权限。";
  }
  endHandoff();
  return { assets, error };
}

export async function shareTransferLocalFileAsync(input: {
  readonly localUri: string;
  readonly mimeType: string;
  readonly dialogTitle: string;
}): Promise<string | null> {
  const endHandoff = beginForegroundHandoff();
  let error: string | null = null;
  try {
    if (Platform.OS === "android") {
      const result = await performAndroidDownloadAction(
        await getAndroidDownloadedFilesModule(),
        "share",
        { localUri: input.localUri, mimeType: input.mimeType, dialogTitle: input.dialogTitle },
      );
      return result?.message ?? null;
    }
    const Sharing = await import("expo-sharing");
    const available = await Sharing.isAvailableAsync();
    if (!available) {
      error = "当前设备暂不支持系统分享面板。";
    } else {
      await Sharing.shareAsync(input.localUri, {
        mimeType: input.mimeType || undefined,
        dialogTitle: input.dialogTitle,
      });
    }
  } catch (cause) {
    error = cause instanceof Error ? cause.message : "打开系统分享面板失败。";
  } finally {
    endHandoff();
  }
  return error;
}

export async function openOrShareTransferLocalFileAsync(input: {
  readonly localUri: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly dialogTitle: string;
}): Promise<string | null> {
  const resolvedMimeType =
    input.mimeType.trim().length > 0
      ? input.mimeType.trim()
      : inferDownloadedFileMimeType(input.fileName);

  if (Platform.OS === "android") {
    const apk = isAndroidApkFile(input.fileName);
    const endHandoff = beginForegroundHandoff();
    try {
      const result = await performAndroidDownloadAction(
        await getAndroidDownloadedFilesModule(),
        "open",
        {
          localUri: input.localUri,
          mimeType: apk ? "application/vnd.android.package-archive" : resolvedMimeType,
          dialogTitle: input.dialogTitle,
        },
      );
      return result?.message ?? null;
    } catch {
      return apk ? "无法打开安装包，请重试。" : "无法打开文件，请重试。";
    } finally {
      endHandoff();
    }
  }

  return shareTransferLocalFileAsync({
    localUri: input.localUri,
    mimeType: resolvedMimeType,
    dialogTitle: input.dialogTitle,
  });
}

export async function readClipboardTextSafely(): Promise<
  { readonly ok: true; readonly text: string } | { readonly ok: false }
> {
  try {
    const text = await Clipboard.getStringAsync();
    return { ok: true, text };
  } catch {
    return { ok: false };
  }
}

export async function writeClipboardTextSafely(text: string): Promise<boolean> {
  try {
    await Clipboard.setStringAsync(text);
    return true;
  } catch {
    return false;
  }
}

export function delayWithSignal(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", handleAbort);
      resolve(true);
    }, ms);
    const handleAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener("abort", handleAbort, { once: true });
  });
}
