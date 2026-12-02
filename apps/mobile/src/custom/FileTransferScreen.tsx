import { LegendList } from "@legendapp/list/react-native";
import type { EnvironmentId } from "@t3tools/contracts";
import { useIsFocused } from "@react-navigation/native";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { use, useEffect, useRef, useState } from "react";
import {
  AppState,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { AppBar } from "../components/ui/AppBar";
import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { Chip } from "../components/ui/Chip";
import * as Dialog from "../components/ui/Dialog";
import { GlimmerHeaderTitle } from "../components/ui/GlimmerHeaderTitle";
import { GlimmerLampDot } from "../components/ui/GlimmerLampDot";
import { Notice } from "../components/ui/Notice";
import { RefreshControl } from "../components/ui/RefreshControl";
import { ScreenScrollView, ScreenScrollViewBottomInset } from "../components/ui/ScreenScrollView";
import { cn } from "../lib/cn";
import { beginForegroundHandoff } from "../lib/foreground-handoff";
import {
  GLIMMER_TABULAR_NUM_STYLE,
  getGlimmerDepthCardStyle,
  getGlimmerDepthTokens,
  type GlimmerDepthTokens,
} from "../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { useWorkspaceTabs } from "../features/layout/workspace/WorkspaceTabsContext";
import { RainyWindowBackground } from "../features/threads/RainyWindowBackground";
import type { CustomServerConnection } from "./customHttp";
import {
  DOWNLOADED_FILE_CATEGORY_OPTIONS,
  clearAllDownloadedMobileFiles,
  computeDownloadedFilesTotalBytes,
  countDownloadedFilesByCategory,
  deleteDownloadedMobileFile,
  filterDownloadedMobileFiles,
  formatDownloadedFileSourceLabel,
  getAndroidDownloadedFilesModule,
  inferDownloadedFileMimeType,
  listDownloadedMobileFiles,
  performAndroidDownloadAction,
  type DownloadedFileCategory,
  type DownloadedMobileFile,
} from "./downloadedFiles";
import {
  MOBILE_FILE_TRANSFER_DEFAULT_WAIT_TIMEOUT_MS,
  MOBILE_FILE_TRANSFER_MAX_BYTES,
  MOBILE_HOST_FS_DEFAULT_PAGE_SIZE,
  MOBILE_HOST_FS_MAX_UPLOAD_BYTES,
  buildFileTransferImageSourceAsync,
  clearMobileFileTransferItems,
  deleteMobileFileTransferItem,
  fetchMobileFileTransferItemText,
  fetchMobileHostFsRoots,
  formatFileTransferExpiry,
  formatFileTransferSize,
  formatFileTransferSourceLabel,
  formatFileTransferTime,
  formatHostFsModifiedTime,
  listMobileFileTransferItems,
  listMobileHostFsDirectory,
  needsFileTransferFullText,
  resolveMobileSourceClient,
  sendMobileFileTransferText,
  waitForMobileFileTransferChange,
  type FileTransferItem,
  type FileTransferSourceClient,
  type HostFsBreadcrumb,
  type HostFsEntry,
  type HostFsRoot,
  type HostFsSort,
} from "./fileTransfer";
import {
  applyFileTransferCompletionToDropboxStates,
  cancelActiveFileTransfer,
  clearFileTransferNotice,
  dismissFailedFileTransfer,
  doesFileTransferCompletionMatchHost,
  mergeDropboxItemsForHost,
  resolveFileTransferEnvironmentId,
  resolveFileTransferHostKey,
  retryFailedFileTransfer,
  startDropboxDownload,
  startDropboxUploadBatch,
  startHostFsDownload,
  startHostFsUploadBatch,
  subscribeFileTransferCompletion,
  useFileTransferLifecycleSnapshotForHost,
  useFileTransferManagerSnapshotForHost,
  type FileTransferUploadEntry,
  type ScopedDropboxStateMap,
} from "./fileTransferManager";

/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer screen intentionally renders concise Chinese UI copy */

const HOST_SEARCH_DEBOUNCE_MS = 220;
export const FILE_TRANSFER_LIST_PAGE_SIZE = MOBILE_HOST_FS_DEFAULT_PAGE_SIZE;

type ActiveTab = "host-fs" | "dropbox" | "downloads";

export interface FileTransferEnvironmentOption {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connected: boolean;
}

export interface FileTransferScreenProps {
  readonly connection: CustomServerConnection | null;
  readonly environmentLabel?: string | null | undefined;
  readonly environments?: ReadonlyArray<FileTransferEnvironmentOption> | undefined;
  readonly selectedEnvironmentId?: EnvironmentId | null | undefined;
  readonly onSelectEnvironment?: ((environmentId: EnvironmentId) => void) | undefined;
  readonly appearance: MobileThemeAppearance;
  readonly isRainyWindow?: boolean | undefined;
  readonly onBack?: (() => void) | undefined;
}

interface StatusBanner {
  readonly tone: "default" | "danger";
  readonly message: string;
  readonly hostKey?: string | null | undefined;
}

interface TextPreviewPayload {
  readonly id: string;
  readonly name: string;
  readonly content: string;
  readonly sizeBytes: number;
  readonly sourceLabel: string;
}

interface HostFsState {
  readonly connectionKey: string;
  readonly roots: ReadonlyArray<HostFsRoot>;
  readonly rootsLoaded: boolean;
  readonly rootsError: string | null;
  readonly currentPath: string;
  readonly parentPath: string | null;
  readonly breadcrumbs: ReadonlyArray<HostFsBreadcrumb>;
  readonly entries: ReadonlyArray<HostFsEntry>;
  readonly totalCount: number;
  readonly skippedCount: number;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly listLoading: boolean;
  readonly listError: string | null;
}

function mergeHostFsEntries(
  existing: ReadonlyArray<HostFsEntry>,
  incoming: ReadonlyArray<HostFsEntry>,
): ReadonlyArray<HostFsEntry> {
  if (incoming.length === 0) return existing;
  if (existing.length === 0) return incoming;
  const seen = new Set(existing.map((entry) => entry.path));
  const merged = [...existing];
  for (const entry of incoming) {
    if (seen.has(entry.path)) continue;
    seen.add(entry.path);
    merged.push(entry);
  }
  return merged;
}

interface SurfacePalette {
  readonly tokens: GlimmerDepthTokens | null;
  readonly panelStyle: ViewStyle | undefined;
  readonly pillStyle: ViewStyle | undefined;
  readonly inputStyle: ViewStyle | undefined;
  readonly invertedButtonStyle: ViewStyle | undefined;
  readonly trackBg: string | undefined;
}

function resolveSurfacePalette(
  isRainyWindow: boolean,
  appearance: MobileThemeAppearance,
): SurfacePalette {
  if (!isRainyWindow) {
    return {
      tokens: null,
      panelStyle: undefined,
      pillStyle: undefined,
      inputStyle: undefined,
      invertedButtonStyle: undefined,
      trackBg: undefined,
    };
  }
  const tokens = getGlimmerDepthTokens(appearance);
  return {
    tokens,
    panelStyle: getGlimmerDepthCardStyle(appearance, "group", 20),
    pillStyle: {
      backgroundColor: tokens.seg,
    },
    inputStyle: {
      backgroundColor: tokens.raise,
      borderRadius: 14,
      borderWidth: 0.5,
      borderColor: tokens.isDark ? tokens.activeCardSubtleBorder : "rgba(14, 20, 32, 0.08)",
    },
    invertedButtonStyle: {
      backgroundColor: tokens.accent,
    },
    trackBg: tokens.line,
  };
}

function normalizePathForCompare(rawPath: string): string {
  const unified = rawPath.replaceAll("/", "\\").trim();
  if (/^[A-Za-z]:\\?$/u.test(unified)) {
    return `${unified.slice(0, 2).toLowerCase()}\\`;
  }
  return unified.replace(/\\+$/u, "").toLowerCase();
}

function sourceIconName(sourceClient: FileTransferSourceClient): AppSymbolName {
  switch (sourceClient) {
    case "windows-desktop":
    case "desktop":
      return "desktopcomputer";
    case "ios":
    case "android":
      return "iphone";
    case "web":
      return "globe";
    default:
      return "arrow.left.arrow.right";
  }
}

function hostRootIconName(root: HostFsRoot): AppSymbolName {
  if (root.kind === "drive") return "internaldrive";
  switch (root.id) {
    case "downloads":
      return "tray.and.arrow.down";
    case "desktop":
      return "desktopcomputer";
    case "documents":
      return "doc.text";
    case "home":
      return "house";
    default:
      return "folder";
  }
}

function hostEntryIconName(entry: HostFsEntry): AppSymbolName {
  if (entry.kind === "directory") return "folder.fill";
  if (entry.isImage) return "photo";
  const lower = entry.name.toLowerCase();
  if (/\.(ipa|apk|aab|exe|msi|dmg|pkg)$/i.test(lower)) return "cube";
  if (/\.(zip|tar|gz|tgz|rar|7z|bz2|xz)$/i.test(lower)) return "archivebox";
  if (/\.(txt|md|json|pdf|doc|docx|csv|log|ts|tsx|js|py)$/i.test(lower)) return "doc.text";
  return "doc";
}

function downloadedFileIconName(file: DownloadedMobileFile): AppSymbolName {
  if (file.isImage) return "photo";
  if (file.category === "installer") return "cube";
  const lower = file.fileName.toLowerCase();
  if (/\.(zip|tar|gz|tgz|rar|7z|bz2|xz)$/i.test(lower)) return "archivebox";
  if (file.category === "document") return "doc.text";
  return "doc";
}

function isAndroidApkFile(fileName: string): boolean {
  return Platform.OS === "android" && fileName.toLowerCase().endsWith(".apk");
}

function inferImagePickerFileName(uri: string, fallbackExt: string, index: number): string {
  const segment = uri.split("/").pop()?.split("?")[0]?.trim();
  if (segment && segment.includes(".")) return segment;
  return `media-${Date.now()}-${index + 1}.${fallbackExt}`;
}

async function pickTransferDocumentsAsync(): Promise<{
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

async function takeTransferPhotoAsync(): Promise<{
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

async function pickTransferMediaAsync(): Promise<{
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

async function shareTransferLocalFileAsync(input: {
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

async function openOrShareTransferLocalFileAsync(input: {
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

async function readClipboardTextSafely(): Promise<
  { readonly ok: true; readonly text: string } | { readonly ok: false }
> {
  try {
    const text = await Clipboard.getStringAsync();
    return { ok: true, text };
  } catch {
    return { ok: false };
  }
}

async function writeClipboardTextSafely(text: string): Promise<boolean> {
  try {
    await Clipboard.setStringAsync(text);
    return true;
  } catch {
    return false;
  }
}

function delayWithSignal(ms: number, signal: AbortSignal): Promise<boolean> {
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

function TransferImageThumbnail(props: {
  readonly connection: CustomServerConnection | null;
  readonly connectionKey: string | null;
  readonly itemId: string;
}) {
  const [resolved, setResolved] = useState<{
    readonly key: string;
    readonly source: {
      readonly uri: string;
      readonly headers: Record<string, string>;
      readonly cacheKey: string;
    } | null;
  } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);

  const requestKey = props.connectionKey ? `${props.connectionKey}\0${props.itemId}` : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- signs per-request Authorization and DPoP headers asynchronously for expo-image thumbnails
  useEffect(() => {
    if (!props.connection || !requestKey) {
      return;
    }
    let cancelled = false;
    void buildFileTransferImageSourceAsync(props.connection, props.itemId)
      .then((source) => {
        if (!cancelled) {
          setResolved({ key: requestKey, source });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolved({ key: requestKey, source: null });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [props.connection, props.itemId, requestKey]);

  const activeSource = resolved && resolved.key === requestKey ? resolved.source : null;
  const failed = failedKey !== null && failedKey === requestKey;

  if (!activeSource || failed) {
    return (
      <View className="h-[52px] w-[52px] shrink-0 items-center justify-center rounded-xl bg-subtle">
        <SymbolView name="photo" size={22} tintColorClassName="accent-primary" />
      </View>
    );
  }

  return (
    <View className="h-[52px] w-[52px] shrink-0 overflow-hidden rounded-xl bg-subtle">
      <Image
        source={activeSource}
        contentFit="cover"
        transition={150}
        style={{ width: 52, height: 52 }}
        onError={() => {
          if (requestKey) setFailedKey(requestKey);
        }}
      />
    </View>
  );
}

function TransferItemCard(props: {
  readonly item: FileTransferItem;
  readonly isLast?: boolean;
  readonly connection: CustomServerConnection | null;
  readonly connectionKey: string | null;
  readonly copied: boolean;
  readonly loadingText: boolean;
  readonly downloading: boolean;
  readonly deleting: boolean;
  readonly transferBusy: boolean;
  readonly nowMs: number;
  readonly isRainyWindow: boolean;
  readonly surface: SurfacePalette;
  readonly onCopyText: (item: FileTransferItem) => void;
  readonly onPreviewText: (item: FileTransferItem) => void;
  readonly onDownloadFile: (item: FileTransferItem) => void;
  readonly onDelete: (item: FileTransferItem) => void;
}) {
  const { item } = props;
  const isText = item.kind === "text";
  const expiryText = formatFileTransferExpiry(item.expiresAt, props.nowMs);
  const expired = expiryText === "已过期";
  const timeText = formatFileTransferTime(item.createdAt, props.nowMs);
  const sourceLabel = formatFileTransferSourceLabel(item);
  const sizeText = formatFileTransferSize(item.sizeBytes);
  const previewBody = isText ? (item.textContent ?? item.textPreview ?? item.name) : "";
  const canPreviewText =
    isText &&
    (needsFileTransferFullText(item) || previewBody.length > 120 || previewBody.includes("\n"));

  const tokens = props.surface.tokens;

  if (tokens) {
    return (
      <View
        style={{
          paddingHorizontal: 20,
          paddingVertical: 14,
          gap: 10,
          ...(!props.isLast ? { borderBottomWidth: 1, borderBottomColor: tokens.line } : null),
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
          {item.isImage ? (
            <TransferImageThumbnail
              connection={props.connection}
              connectionKey={props.connectionKey}
              itemId={item.id}
            />
          ) : (
            <View
              style={{
                width: 24,
                height: 24,
                marginTop: 1,
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <SymbolView name={isText ? "doc.text" : "doc"} size={21} tintColor={tokens.t2} />
            </View>
          )}

          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
              <AppText
                numberOfLines={1}
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: 16,
                  lineHeight: 22,
                  fontWeight: "500",
                  color: tokens.t1,
                }}
              >
                {item.name}
              </AppText>
              <AppText
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  fontWeight: "500",
                  color: tokens.t3,
                }}
              >
                {isText ? "文字" : item.isImage ? "图片" : "文件"}
              </AppText>
            </View>

            {isText && previewBody.length > 0 ? (
              <AppText
                selectable
                numberOfLines={4}
                style={{ fontSize: 14, lineHeight: 20, color: tokens.t2 }}
              >
                {previewBody}
              </AppText>
            ) : null}

            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <SymbolView
                  name={sourceIconName(item.sourceClient)}
                  size={11}
                  tintColor={tokens.t3}
                />
                <AppText style={{ fontSize: 12, lineHeight: 16, color: tokens.t3 }}>
                  {sourceLabel}
                </AppText>
              </View>
              <AppText
                style={[
                  GLIMMER_TABULAR_NUM_STYLE,
                  { fontSize: 12, lineHeight: 16, color: tokens.t3 },
                ]}
              >
                {sizeText}
              </AppText>
              {timeText.length > 0 ? (
                <AppText
                  style={[
                    GLIMMER_TABULAR_NUM_STYLE,
                    { fontSize: 12, lineHeight: 16, color: tokens.t3 },
                  ]}
                >
                  {timeText}
                </AppText>
              ) : null}
              {expiryText.length > 0 ? (
                <AppText
                  style={[
                    GLIMMER_TABULAR_NUM_STYLE,
                    {
                      fontSize: 12,
                      lineHeight: 16,
                      fontWeight: expired ? "500" : "400",
                      color: expired ? tokens.bad : tokens.t3,
                    },
                  ]}
                >
                  {expiryText}
                </AppText>
              ) : null}
            </View>
          </View>
        </View>

        <View
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 8 }}
        >
          {isText ? (
            <>
              {canPreviewText ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`预览全文 ${item.name}`}
                  disabled={props.loadingText}
                  onPress={() => props.onPreviewText(item)}
                  hitSlop={4}
                  className={cn(
                    "flex-row items-center gap-1 rounded-full px-3 py-1.5 active:opacity-65",
                    props.loadingText && "opacity-60",
                  )}
                  style={props.surface.pillStyle}
                >
                  {props.loadingText ? (
                    <AppActivityIndicator size="small" color={tokens.t1} />
                  ) : (
                    <SymbolView name="doc.text" size={13} tintColor={tokens.t2} />
                  )}
                  <AppText
                    style={{ fontSize: 12, lineHeight: 16, fontWeight: "500", color: tokens.t1 }}
                  >
                    全文
                  </AppText>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={props.copied ? "已复制文字" : "一键复制文字"}
                disabled={props.loadingText}
                onPress={() => props.onCopyText(item)}
                hitSlop={4}
                className={cn(
                  "flex-row items-center gap-1.5 rounded-full px-3.5 py-1.5 active:opacity-70",
                  props.loadingText && "opacity-75",
                )}
                style={props.copied ? props.surface.pillStyle : props.surface.invertedButtonStyle}
              >
                {props.loadingText ? (
                  <AppActivityIndicator
                    size="small"
                    color={props.copied ? tokens.t1 : tokens.invInk}
                  />
                ) : (
                  <SymbolView
                    name={props.copied ? "checkmark" : "doc.on.doc"}
                    size={13}
                    tintColor={props.copied ? tokens.lampText : tokens.invInk}
                  />
                )}
                <AppText
                  style={{
                    fontSize: 12,
                    lineHeight: 16,
                    fontWeight: "600",
                    color: props.copied ? tokens.lampText : tokens.invInk,
                  }}
                >
                  {props.loadingText ? "读取中…" : props.copied ? "已复制" : "一键复制"}
                </AppText>
              </Pressable>
            </>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`下载并保存 ${item.name}`}
              disabled={props.transferBusy || props.deleting}
              onPress={() => props.onDownloadFile(item)}
              hitSlop={4}
              className={cn(
                "flex-row items-center gap-1.5 rounded-full px-3.5 py-1.5 active:opacity-70",
                props.transferBusy && !props.downloading && "opacity-55",
              )}
              style={
                props.transferBusy && !props.downloading
                  ? props.surface.pillStyle
                  : props.surface.invertedButtonStyle
              }
            >
              {props.downloading ? (
                <AppActivityIndicator size="small" color={tokens.invInk} />
              ) : (
                <SymbolView
                  name="square.and.arrow.up"
                  size={13}
                  tintColor={props.transferBusy && !props.downloading ? tokens.t2 : tokens.invInk}
                />
              )}
              <AppText
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  fontWeight: "600",
                  color: props.transferBusy && !props.downloading ? tokens.t2 : tokens.invInk,
                }}
              >
                {props.downloading ? "下载中…" : "下载 / 保存"}
              </AppText>
            </Pressable>
          )}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`删除 ${item.name}`}
            disabled={props.deleting}
            onPress={() => props.onDelete(item)}
            hitSlop={6}
            className="flex-row items-center gap-1 rounded-full px-2.5 py-1.5 active:opacity-65"
          >
            {props.deleting ? (
              <AppActivityIndicator size="small" color={tokens.bad} />
            ) : (
              <SymbolView name="trash" size={13} tintColor={tokens.bad} />
            )}
            <AppText style={{ fontSize: 12, lineHeight: 16, fontWeight: "500", color: tokens.bad }}>
              删除
            </AppText>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View
      className="gap-3 rounded-2xl border border-border-subtle bg-card p-3.5"
      style={{ borderWidth: StyleSheet.hairlineWidth }}
    >
      <View className="flex-row items-start gap-3">
        {item.isImage ? (
          <TransferImageThumbnail
            connection={props.connection}
            connectionKey={props.connectionKey}
            itemId={item.id}
          />
        ) : (
          <View className="h-[46px] w-[46px] shrink-0 items-center justify-center rounded-xl bg-subtle">
            <SymbolView
              name={isText ? "doc.text" : "doc"}
              size={20}
              tintColorClassName={isText ? "accent-primary" : "accent-icon-muted"}
            />
          </View>
        )}

        <View className="min-w-0 flex-1 gap-1.5">
          <View className="flex-row items-center gap-1.5">
            <View className="rounded-md bg-subtle px-1.5 py-0.5">
              <AppText textRole="micro" className="font-t3-semibold text-primary-text">
                {isText ? "文字" : item.isImage ? "图片" : "文件"}
              </AppText>
            </View>
            <AppText
              textRole="body"
              numberOfLines={1}
              className="min-w-0 flex-1 font-t3-semibold text-sm text-foreground"
            >
              {item.name}
            </AppText>
          </View>

          {isText && previewBody.length > 0 ? (
            <AppText
              selectable
              textRole="caption"
              numberOfLines={4}
              className="leading-5 text-foreground-secondary"
            >
              {previewBody}
            </AppText>
          ) : null}

          <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
            <View className="flex-row items-center gap-1">
              <SymbolView
                name={sourceIconName(item.sourceClient)}
                size={11}
                tintColorClassName="accent-icon-muted"
              />
              <AppText textRole="micro" className="text-foreground-muted">
                {sourceLabel}
              </AppText>
            </View>
            <AppText textRole="micro" className="tabular-nums text-foreground-muted">
              {sizeText}
            </AppText>
            {timeText.length > 0 ? (
              <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
                {timeText}
              </AppText>
            ) : null}
            {expiryText.length > 0 ? (
              <View className="flex-row items-center gap-0.5">
                <SymbolView
                  name="clock"
                  size={10}
                  tintColorClassName={expired ? "accent-danger-foreground" : "accent-icon-muted"}
                />
                <AppText
                  textRole="micro"
                  className={cn(
                    "tabular-nums",
                    expired ? "font-t3-medium text-danger-foreground" : "text-foreground-tertiary",
                  )}
                >
                  {expiryText}
                </AppText>
              </View>
            ) : null}
          </View>
        </View>
      </View>

      <View className="flex-row items-center justify-end gap-2 border-t border-border-subtle pt-2.5">
        {isText ? (
          <>
            {canPreviewText ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`预览全文 ${item.name}`}
                disabled={props.loadingText}
                onPress={() => props.onPreviewText(item)}
                hitSlop={4}
                className={cn(
                  "flex-row items-center gap-1 rounded-full border border-border-subtle bg-subtle px-3 py-1.5 active:opacity-70",
                  props.loadingText && "opacity-60",
                )}
                style={{ borderWidth: StyleSheet.hairlineWidth }}
              >
                {props.loadingText ? (
                  <AppActivityIndicator size="small" colorClassName="accent-primary" />
                ) : (
                  <SymbolView name="doc.text" size={13} tintColorClassName="accent-primary" />
                )}
                <AppText textRole="micro" className="font-t3-medium text-primary-text">
                  全文
                </AppText>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={props.copied ? "已复制文字" : "一键复制文字"}
              disabled={props.loadingText}
              onPress={() => props.onCopyText(item)}
              hitSlop={4}
              className={cn(
                "flex-row items-center gap-1.5 rounded-full px-3.5 py-1.5 active:opacity-75",
                props.copied ? "bg-subtle-strong" : "bg-primary",
                props.loadingText && "opacity-75",
              )}
            >
              {props.loadingText ? (
                <AppActivityIndicator size="small" colorClassName="accent-primary-foreground" />
              ) : (
                <SymbolView
                  name={props.copied ? "checkmark" : "doc.on.doc"}
                  size={13}
                  tintColorClassName={props.copied ? "accent-primary" : "accent-primary-foreground"}
                />
              )}
              <AppText
                textRole="micro"
                className={cn(
                  "font-t3-semibold",
                  props.copied ? "text-primary-text" : "text-primary-foreground",
                )}
              >
                {props.loadingText ? "读取中…" : props.copied ? "已复制" : "一键复制"}
              </AppText>
            </Pressable>
          </>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`下载并保存 ${item.name}`}
            disabled={props.transferBusy || props.deleting}
            onPress={() => props.onDownloadFile(item)}
            hitSlop={4}
            className={cn(
              "flex-row items-center gap-1.5 rounded-full px-3.5 py-1.5 active:opacity-75",
              props.transferBusy && !props.downloading
                ? "bg-subtle-strong opacity-60"
                : "bg-primary",
            )}
          >
            {props.downloading ? (
              <AppActivityIndicator size="small" colorClassName="accent-primary-foreground" />
            ) : (
              <SymbolView
                name="square.and.arrow.up"
                size={13}
                tintColorClassName="accent-primary-foreground"
              />
            )}
            <AppText textRole="micro" className="font-t3-semibold text-primary-foreground">
              {props.downloading ? "下载中…" : "下载 / 保存"}
            </AppText>
          </Pressable>
        )}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`删除 ${item.name}`}
          disabled={props.deleting}
          onPress={() => props.onDelete(item)}
          hitSlop={6}
          className="flex-row items-center gap-1 rounded-full border border-border-subtle bg-subtle px-3 py-1.5 active:opacity-70"
          style={{ borderWidth: StyleSheet.hairlineWidth }}
        >
          {props.deleting ? (
            <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
          ) : (
            <SymbolView name="trash" size={13} tintColorClassName="accent-danger-foreground" />
          )}
          <AppText textRole="micro" className="font-t3-medium text-danger-foreground">
            删除
          </AppText>
        </Pressable>
      </View>
    </View>
  );
}

function HostFsEntryRow(props: {
  readonly entry: HostFsEntry;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly downloading: boolean;
  readonly transferBusy: boolean;
  readonly nowMs: number;
  readonly isRainyWindow: boolean;
  readonly surface: SurfacePalette;
  readonly onOpenFolder: (entry: HostFsEntry) => void;
  readonly onDownloadFile: (entry: HostFsEntry) => void;
}) {
  const { entry } = props;
  const isDir = entry.kind === "directory";
  const modifiedLabel = formatHostFsModifiedTime(entry.mtimeMs, props.nowMs);
  const iconName = hostEntryIconName(entry);
  const tokens = props.surface.tokens;

  if (tokens) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isDir ? `打开文件夹 ${entry.name}` : `下载并保存 ${entry.name}`}
        disabled={!isDir && props.transferBusy && !props.downloading}
        onPress={() => {
          if (isDir) {
            props.onOpenFolder(entry);
          } else {
            props.onDownloadFile(entry);
          }
        }}
        className="relative flex-row items-center active:opacity-65"
        style={{
          paddingHorizontal: 20,
          paddingVertical: 13,
          gap: 13,
          opacity: !isDir && props.transferBusy && !props.downloading ? 0.5 : 1,
        }}
      >
        <View
          style={{
            width: 24,
            height: 24,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <SymbolView name={iconName} size={21} tintColor={isDir ? tokens.lampText : tokens.t2} />
        </View>

        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <AppText
            numberOfLines={2}
            style={{ fontSize: 16, lineHeight: 22, fontWeight: "500", color: tokens.t1 }}
          >
            {entry.name}
          </AppText>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <AppText
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                { fontSize: 13, lineHeight: 18, color: tokens.t2 },
              ]}
            >
              {isDir ? "文件夹" : formatFileTransferSize(entry.size)}
            </AppText>
            {modifiedLabel.length > 0 ? (
              <AppText
                style={[
                  GLIMMER_TABULAR_NUM_STYLE,
                  { fontSize: 12, lineHeight: 18, color: tokens.t3 },
                ]}
              >
                {modifiedLabel}
              </AppText>
            ) : null}
          </View>
        </View>

        {isDir ? (
          <SymbolView name="chevron.right" size={13} tintColor={tokens.t4} weight="semibold" />
        ) : props.downloading ? (
          <AppActivityIndicator size="small" color={tokens.lampText} />
        ) : (
          <SymbolView name="tray.and.arrow.down" size={17} tintColor={tokens.t2} />
        )}

        {!props.isLast ? (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: 57,
              right: 0,
              bottom: 0,
              height: 1,
              backgroundColor: tokens.line,
            }}
          />
        ) : null}
      </Pressable>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={isDir ? `打开文件夹 ${entry.name}` : `下载并保存 ${entry.name}`}
      disabled={!isDir && props.transferBusy && !props.downloading}
      onPress={() => {
        if (isDir) {
          props.onOpenFolder(entry);
        } else {
          props.onDownloadFile(entry);
        }
      }}
      className={cn(
        "relative flex-row items-center gap-3 border-x border-border-subtle bg-card px-3.5 py-3 active:opacity-70",
        props.isFirst && "rounded-t-2xl border-t",
        props.isLast && "rounded-b-2xl border-b",
        !props.isLast && "border-b",
        !isDir && props.transferBusy && !props.downloading && "opacity-55",
      )}
      style={{
        borderLeftWidth: StyleSheet.hairlineWidth,
        borderRightWidth: StyleSheet.hairlineWidth,
        ...(props.isFirst ? { borderTopWidth: StyleSheet.hairlineWidth } : {}),
        borderBottomWidth: StyleSheet.hairlineWidth,
      }}
    >
      <View className="h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-subtle">
        <SymbolView
          name={iconName}
          size={19}
          tintColorClassName={isDir || entry.isImage ? "accent-primary" : "accent-icon-muted"}
        />
      </View>

      <View className="min-w-0 flex-1 gap-0.5">
        <AppText
          textRole="body"
          numberOfLines={2}
          className="font-t3-medium text-sm text-foreground"
        >
          {entry.name}
        </AppText>
        <View className="flex-row flex-wrap items-center gap-x-2">
          <AppText textRole="micro" className="tabular-nums text-foreground-muted">
            {isDir ? "文件夹" : formatFileTransferSize(entry.size)}
          </AppText>
          {modifiedLabel.length > 0 ? (
            <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
              {modifiedLabel}
            </AppText>
          ) : null}
        </View>
      </View>

      {isDir ? (
        <SymbolView name="chevron.right" size={14} tintColorClassName="accent-icon-muted" />
      ) : props.downloading ? (
        <AppActivityIndicator size="small" colorClassName="accent-primary" />
      ) : (
        <View className="h-8 w-8 shrink-0 items-center justify-center rounded-full bg-subtle">
          <SymbolView name="tray.and.arrow.down" size={14} tintColorClassName="accent-primary" />
        </View>
      )}
    </Pressable>
  );
}

function LocalImageThumbnail(props: {
  readonly file: DownloadedMobileFile;
  readonly onPreviewImage: (file: DownloadedMobileFile) => void;
}) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const failed = failedUri === props.file.localUri;

  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={`预览图片 ${props.file.name}`}
      onPress={() => props.onPreviewImage(props.file)}
      className="h-[52px] w-[52px] shrink-0 items-center justify-center overflow-hidden rounded-xl bg-subtle active:opacity-80"
    >
      {failed ? (
        <SymbolView name="photo" size={22} tintColorClassName="accent-primary" />
      ) : (
        <Image
          source={{ uri: props.file.localUri }}
          contentFit="cover"
          transition={150}
          style={{ width: 52, height: 52 }}
          onError={() => setFailedUri(props.file.localUri)}
        />
      )}
    </Pressable>
  );
}

function downloadedFileLocationLabel(file: DownloadedMobileFile): string | null {
  if (file.storageLocation === "public-downloads") return "系统下载/Glimmer";
  if (file.storageLocation === "legacy-cache") return "旧缓存";
  if (Platform.OS === "android") return "应用内历史";
  return null;
}

function DownloadedFileCard(props: {
  readonly file: DownloadedMobileFile;
  readonly isLast?: boolean;
  readonly opening: boolean;
  readonly deleting: boolean;
  readonly busy: boolean;
  readonly nowMs: number;
  readonly isRainyWindow: boolean;
  readonly surface: SurfacePalette;
  readonly onPreviewImage: (file: DownloadedMobileFile) => void;
  readonly onOpenOrShare: (file: DownloadedMobileFile) => void;
  readonly onShare: (file: DownloadedMobileFile) => void;
  readonly onDelete: (file: DownloadedMobileFile) => void;
}) {
  const { file } = props;
  const timeText =
    file.downloadedAtMs > 0 ? formatHostFsModifiedTime(file.downloadedAtMs, props.nowMs) : "";
  const sourceLabel = formatDownloadedFileSourceLabel(file.source);
  const sizeText = formatFileTransferSize(file.sizeBytes);
  const apkInstallable = isAndroidApkFile(file.fileName);
  const isAndroid = Platform.OS === "android";
  const locationLabel = downloadedFileLocationLabel(file);
  const iconName = downloadedFileIconName(file);
  const primaryActionLabel = props.opening
    ? "打开中…"
    : isAndroid
      ? apkInstallable
        ? "安装"
        : "打开"
      : "打开 / 分享";
  const primaryActionA11yLabel = isAndroid
    ? apkInstallable
      ? `安装 ${file.name}`
      : `打开 ${file.name}`
    : `打开或分享 ${file.name}`;
  const tokens = props.surface.tokens;

  if (tokens) {
    return (
      <View
        style={{
          paddingHorizontal: 20,
          paddingVertical: 14,
          gap: 10,
          ...(!props.isLast ? { borderBottomWidth: 1, borderBottomColor: tokens.line } : null),
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
          {file.isImage ? (
            <LocalImageThumbnail file={file} onPreviewImage={props.onPreviewImage} />
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={primaryActionA11yLabel}
            disabled={props.busy || props.deleting}
            onPress={() => props.onOpenOrShare(file)}
            className="min-w-0 flex-1 flex-row items-start gap-3 active:opacity-70"
          >
            {!file.isImage ? (
              <View
                style={{
                  width: 24,
                  height: 24,
                  marginTop: 1,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <SymbolView
                  name={iconName}
                  size={21}
                  tintColor={file.category === "installer" ? tokens.lampText : tokens.t2}
                />
              </View>
            ) : null}

            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <AppText
                numberOfLines={2}
                style={{ fontSize: 16, lineHeight: 22, fontWeight: "500", color: tokens.t1 }}
              >
                {file.name}
              </AppText>

              <View
                style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}
              >
                <AppText style={{ fontSize: 12, lineHeight: 16, color: tokens.t2 }}>
                  {sourceLabel}
                </AppText>
                <AppText
                  style={[
                    GLIMMER_TABULAR_NUM_STYLE,
                    { fontSize: 12, lineHeight: 16, color: tokens.t3 },
                  ]}
                >
                  {sizeText}
                </AppText>
                {timeText.length > 0 ? (
                  <AppText
                    style={[
                      GLIMMER_TABULAR_NUM_STYLE,
                      { fontSize: 12, lineHeight: 16, color: tokens.t3 },
                    ]}
                  >
                    {timeText}
                  </AppText>
                ) : null}
                {locationLabel ? (
                  <AppText style={{ fontSize: 12, lineHeight: 16, color: tokens.t3 }}>
                    {locationLabel}
                  </AppText>
                ) : null}
              </View>

              {file.originPath ? (
                <AppText
                  numberOfLines={1}
                  ellipsizeMode="middle"
                  style={{ fontSize: 12, lineHeight: 16, color: tokens.t3 }}
                >
                  {file.originPath}
                </AppText>
              ) : null}
            </View>
          </Pressable>
        </View>

        <View
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 8 }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={primaryActionA11yLabel}
            disabled={props.busy || props.deleting}
            onPress={() => props.onOpenOrShare(file)}
            hitSlop={4}
            className={cn(
              "flex-row items-center gap-1.5 rounded-full px-3.5 py-1.5 active:opacity-70",
              props.busy && !props.opening && "opacity-55",
            )}
            style={
              props.busy && !props.opening
                ? props.surface.pillStyle
                : props.surface.invertedButtonStyle
            }
          >
            {props.opening ? (
              <AppActivityIndicator size="small" color={tokens.invInk} />
            ) : (
              <SymbolView
                name={
                  apkInstallable ? "cube" : isAndroid ? "arrow.up.right" : "square.and.arrow.up"
                }
                size={13}
                tintColor={props.busy && !props.opening ? tokens.t2 : tokens.invInk}
              />
            )}
            <AppText
              style={{
                fontSize: 12,
                lineHeight: 16,
                fontWeight: "600",
                color: props.busy && !props.opening ? tokens.t2 : tokens.invInk,
              }}
            >
              {primaryActionLabel}
            </AppText>
          </Pressable>

          {isAndroid ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`分享 ${file.name}`}
              disabled={props.busy || props.deleting}
              onPress={() => props.onShare(file)}
              hitSlop={4}
              className={cn(
                "flex-row items-center gap-1 rounded-full px-3 py-1.5 active:opacity-65",
                props.busy && "opacity-55",
              )}
              style={props.surface.pillStyle}
            >
              <SymbolView name="square.and.arrow.up" size={13} tintColor={tokens.t2} />
              <AppText
                style={{ fontSize: 12, lineHeight: 16, fontWeight: "500", color: tokens.t1 }}
              >
                分享
              </AppText>
            </Pressable>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`删除本地文件 ${file.name}`}
            disabled={props.busy || props.deleting}
            onPress={() => props.onDelete(file)}
            hitSlop={6}
            className="flex-row items-center gap-1 rounded-full px-2.5 py-1.5 active:opacity-65"
          >
            {props.deleting ? (
              <AppActivityIndicator size="small" color={tokens.bad} />
            ) : (
              <SymbolView name="trash" size={13} tintColor={tokens.bad} />
            )}
            <AppText style={{ fontSize: 12, lineHeight: 16, fontWeight: "500", color: tokens.bad }}>
              删除
            </AppText>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View
      className="gap-3 rounded-2xl border border-border-subtle bg-card p-3.5"
      style={{ borderWidth: StyleSheet.hairlineWidth }}
    >
      <View className="flex-row items-start gap-3">
        {file.isImage ? (
          <LocalImageThumbnail file={file} onPreviewImage={props.onPreviewImage} />
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={primaryActionA11yLabel}
          disabled={props.busy || props.deleting}
          onPress={() => props.onOpenOrShare(file)}
          className="min-w-0 flex-1 flex-row items-start gap-3 active:opacity-70"
        >
          {!file.isImage ? (
            <View className="h-[46px] w-[46px] shrink-0 items-center justify-center rounded-xl bg-subtle">
              <SymbolView
                name={iconName}
                size={20}
                tintColorClassName={
                  file.category === "installer" ? "accent-primary" : "accent-icon-muted"
                }
              />
            </View>
          ) : null}

          <View className="min-w-0 flex-1 gap-1.5">
            <AppText
              textRole="body"
              numberOfLines={2}
              className="font-t3-semibold text-sm text-foreground"
            >
              {file.name}
            </AppText>

            <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
              <View className="flex-row items-center gap-1 rounded-md bg-subtle px-1.5 py-0.5">
                <SymbolView
                  name={file.source === "host-fs" ? "desktopcomputer" : "arrow.left.arrow.right"}
                  size={10}
                  tintColorClassName="accent-primary"
                />
                <AppText textRole="micro" className="font-t3-medium text-primary-text">
                  {sourceLabel}
                </AppText>
              </View>

              <AppText textRole="micro" className="tabular-nums text-foreground-muted">
                {sizeText}
              </AppText>

              {timeText.length > 0 ? (
                <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
                  {timeText}
                </AppText>
              ) : null}

              {locationLabel ? (
                <View className="rounded-md bg-subtle px-1.5 py-0.5">
                  <AppText textRole="micro" className="text-foreground-tertiary">
                    {locationLabel}
                  </AppText>
                </View>
              ) : null}
            </View>

            {file.originPath ? (
              <AppText
                textRole="micro"
                numberOfLines={1}
                ellipsizeMode="middle"
                className="text-foreground-tertiary"
              >
                {file.originPath}
              </AppText>
            ) : null}
          </View>
        </Pressable>
      </View>

      <View className="flex-row items-center justify-end gap-2 border-t border-border-subtle pt-2.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={primaryActionA11yLabel}
          disabled={props.busy || props.deleting}
          onPress={() => props.onOpenOrShare(file)}
          hitSlop={4}
          className={cn(
            "flex-row items-center gap-1.5 rounded-full px-3.5 py-1.5 active:opacity-75",
            props.busy && !props.opening ? "bg-subtle-strong opacity-60" : "bg-primary",
          )}
        >
          {props.opening ? (
            <AppActivityIndicator size="small" colorClassName="accent-primary-foreground" />
          ) : (
            <SymbolView
              name={apkInstallable ? "cube" : isAndroid ? "arrow.up.right" : "square.and.arrow.up"}
              size={13}
              tintColorClassName="accent-primary-foreground"
            />
          )}
          <AppText textRole="micro" className="font-t3-semibold text-primary-foreground">
            {primaryActionLabel}
          </AppText>
        </Pressable>

        {isAndroid ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`分享 ${file.name}`}
            disabled={props.busy || props.deleting}
            onPress={() => props.onShare(file)}
            hitSlop={4}
            className={cn(
              "flex-row items-center gap-1 rounded-full border border-border-subtle bg-subtle px-3 py-1.5 active:opacity-70",
              props.busy && "opacity-60",
            )}
            style={{ borderWidth: StyleSheet.hairlineWidth }}
          >
            <SymbolView name="square.and.arrow.up" size={13} tintColorClassName="accent-icon" />
            <AppText textRole="micro" className="font-t3-medium text-foreground">
              分享
            </AppText>
          </Pressable>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`删除本地文件 ${file.name}`}
          disabled={props.busy || props.deleting}
          onPress={() => props.onDelete(file)}
          hitSlop={6}
          className="flex-row items-center gap-1 rounded-full border border-border-subtle bg-subtle px-3 py-1.5 active:opacity-70"
          style={{ borderWidth: StyleSheet.hairlineWidth }}
        >
          {props.deleting ? (
            <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
          ) : (
            <SymbolView name="trash" size={13} tintColorClassName="accent-danger-foreground" />
          )}
          <AppText textRole="micro" className="font-t3-medium text-danger-foreground">
            删除
          </AppText>
        </Pressable>
      </View>
    </View>
  );
}

function DownloadedImagePreviewModal(props: {
  readonly file: DownloadedMobileFile | null;
  readonly opening: boolean;
  readonly onClose: () => void;
  readonly onOpenOrShare: (file: DownloadedMobileFile) => void;
}) {
  const insets = useSafeAreaInsets();
  const file = props.file;
  if (file === null) return null;

  return (
    <Modal visible animationType="fade" statusBarTranslucent onRequestClose={props.onClose}>
      <View
        className="flex-1 bg-black"
        style={{
          paddingTop: Math.max(insets.top, 16),
          paddingBottom: Math.max(insets.bottom, 16),
        }}
      >
        <View className="flex-row items-center justify-between gap-3 px-4 py-2.5">
          <View className="min-w-0 flex-1 gap-0.5">
            <AppText textRole="footnote" numberOfLines={1} className="font-t3-semibold text-white">
              {file?.name ?? ""}
            </AppText>
            {file ? (
              <AppText textRole="micro" className="tabular-nums text-white/70">
                {formatFileTransferSize(file.sizeBytes)} ·{" "}
                {formatDownloadedFileSourceLabel(file.source)}
              </AppText>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="关闭图片预览"
            onPress={props.onClose}
            hitSlop={10}
            className="h-9 w-9 items-center justify-center rounded-full bg-white/15 active:opacity-70"
          >
            <SymbolView name="xmark" size={16} tintColor="#ffffff" />
          </Pressable>
        </View>

        <View className="flex-1 items-center justify-center px-2">
          {file ? (
            <Image
              source={{ uri: file.localUri }}
              contentFit="contain"
              transition={150}
              style={{ width: "100%", height: "100%" }}
            />
          ) : null}
        </View>

        {file ? (
          <View className="flex-row items-center justify-center gap-3 px-4 pt-3">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`打开或分享 ${file.name}`}
              disabled={props.opening}
              onPress={() => props.onOpenOrShare(file)}
              className="flex-row items-center gap-2 rounded-full bg-white px-5 py-2.5 active:opacity-80"
            >
              {props.opening ? (
                <AppActivityIndicator size="small" color="#111111" />
              ) : (
                <SymbolView name="square.and.arrow.up" size={15} tintColor="#111111" />
              )}
              <AppText textRole="footnote" className="font-t3-semibold text-black">
                {props.opening ? "打开中…" : "打开 / 分享"}
              </AppText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="关闭预览"
              onPress={props.onClose}
              className="rounded-full bg-white/15 px-5 py-2.5 active:opacity-75"
            >
              <AppText textRole="footnote" className="font-t3-medium text-white">
                关闭
              </AppText>
            </Pressable>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

function TextContentPreviewModal(props: {
  readonly item: TextPreviewPayload | null;
  readonly copied: boolean;
  readonly surface: SurfacePalette;
  readonly onClose: () => void;
  readonly onCopy: (item: TextPreviewPayload) => void;
}) {
  const insets = useSafeAreaInsets();
  const item = props.item;
  const tokens = props.surface.tokens;
  if (item === null) return null;

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={props.onClose}
    >
      <View
        className={cn("flex-1", !tokens && "bg-screen")}
        style={{
          ...(tokens ? { backgroundColor: tokens.sheet } : null),
          paddingTop: Math.max(insets.top, 16),
          paddingBottom: Math.max(insets.bottom, 16),
        }}
      >
        <View
          className={cn(
            "flex-row items-center justify-between gap-3 px-4 py-3",
            !tokens && "border-b border-border-subtle",
          )}
          style={
            tokens
              ? { borderBottomWidth: 1, borderBottomColor: tokens.line }
              : { borderBottomWidth: StyleSheet.hairlineWidth }
          }
        >
          <View className="min-w-0 flex-1 gap-0.5">
            <AppText
              textRole="body"
              numberOfLines={1}
              className={cn("font-t3-semibold", !tokens && "text-foreground")}
              style={tokens ? { color: tokens.t1 } : undefined}
            >
              {item?.name ?? ""}
            </AppText>
            {item ? (
              <AppText
                textRole="micro"
                className={cn("tabular-nums", !tokens && "text-foreground-muted")}
                style={tokens ? [GLIMMER_TABULAR_NUM_STYLE, { color: tokens.t3 }] : undefined}
              >
                {formatFileTransferSize(item.sizeBytes)} · {item.sourceLabel}
              </AppText>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="关闭文字预览"
            onPress={props.onClose}
            hitSlop={10}
            className={cn(
              "h-9 w-9 items-center justify-center rounded-full active:opacity-70",
              !tokens && "bg-subtle",
            )}
            style={tokens ? { backgroundColor: tokens.sheet2 } : undefined}
          >
            <SymbolView
              name="xmark"
              size={16}
              tintColor={tokens?.t2}
              tintColorClassName={tokens ? undefined : "accent-icon-muted"}
            />
          </Pressable>
        </View>

        <ScrollView
          className="flex-1"
          contentContainerStyle={{ padding: 16, paddingBottom: 24 }}
          showsVerticalScrollIndicator
        >
          {item ? (
            <AppText
              selectable
              textRole="body"
              className={cn("leading-6", !tokens && "text-foreground")}
              style={tokens ? { color: tokens.t1 } : undefined}
            >
              {item.content}
            </AppText>
          ) : null}
        </ScrollView>

        {item ? (
          <View
            className={cn(
              "flex-row items-center justify-end gap-2.5 px-4 pt-3",
              !tokens && "border-t border-border-subtle",
            )}
            style={
              tokens
                ? { borderTopWidth: 1, borderTopColor: tokens.line }
                : { borderTopWidth: StyleSheet.hairlineWidth }
            }
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="关闭预览"
              onPress={props.onClose}
              className={cn("rounded-full px-4 py-2 active:opacity-75", !tokens && "bg-subtle")}
              style={tokens ? props.surface.pillStyle : undefined}
            >
              <AppText
                textRole="footnote"
                className={cn("font-t3-medium", !tokens && "text-foreground")}
                style={tokens ? { color: tokens.t1 } : undefined}
              >
                关闭
              </AppText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={props.copied ? "已复制全文" : "复制全文"}
              onPress={() => props.onCopy(item)}
              className={cn(
                "flex-row items-center gap-1.5 rounded-full px-4 py-2 active:opacity-80",
                !tokens && (props.copied ? "bg-subtle-strong" : "bg-primary"),
              )}
              style={
                tokens
                  ? props.copied
                    ? props.surface.pillStyle
                    : props.surface.invertedButtonStyle
                  : undefined
              }
            >
              <SymbolView
                name={props.copied ? "checkmark" : "doc.on.doc"}
                size={14}
                tintColor={tokens ? (props.copied ? tokens.lampText : tokens.invInk) : undefined}
                tintColorClassName={
                  tokens ? undefined : props.copied ? "accent-primary" : "accent-primary-foreground"
                }
              />
              <AppText
                textRole="footnote"
                className={cn(
                  "font-t3-semibold",
                  !tokens && (props.copied ? "text-primary-text" : "text-primary-foreground"),
                )}
                style={
                  tokens ? { color: props.copied ? tokens.lampText : tokens.invInk } : undefined
                }
              >
                {props.copied ? "已复制" : "复制全文"}
              </AppText>
            </Pressable>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

function ActiveTransferProgressCard(props: {
  readonly hostKey: string | null;
  readonly isRainyWindow: boolean;
  readonly appearance: MobileThemeAppearance;
  readonly surface: SurfacePalette;
  readonly onCancel: () => void;
}) {
  const transferManager = useFileTransferManagerSnapshotForHost(props.hostKey);
  const activeTransfer = transferManager.activeTask;
  if (!activeTransfer) {
    return null;
  }
  const progressPercent = activeTransfer.percent;
  const tokens = props.surface.tokens;

  return (
    <View
      className={cn(
        "gap-2.5 p-3.5",
        !props.isRainyWindow && "rounded-2xl border border-primary bg-card",
      )}
      style={
        tokens
          ? [props.surface.panelStyle, { marginHorizontal: 16 }]
          : { borderWidth: StyleSheet.hairlineWidth }
      }
    >
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          {tokens ? (
            <GlimmerLampDot appearance={props.appearance} size="sm" />
          ) : (
            <SymbolView
              name={
                activeTransfer.direction === "upload" ? "tray.and.arrow.up" : "tray.and.arrow.down"
              }
              size={15}
              tintColorClassName="accent-primary"
            />
          )}
          <AppText
            textRole="footnote"
            numberOfLines={1}
            className={cn("min-w-0 flex-1 font-t3-semibold", !tokens && "text-foreground")}
            style={tokens ? { color: tokens.t1 } : undefined}
          >
            {activeTransfer.direction === "upload" ? "正在上传" : "正在下载"}
            {activeTransfer.batchIndex !== undefined && activeTransfer.batchTotal !== undefined
              ? ` (${activeTransfer.batchIndex}/${activeTransfer.batchTotal})`
              : ""}
            {" · "}
            {activeTransfer.fileName}
          </AppText>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="取消当前传输"
          onPress={props.onCancel}
          hitSlop={8}
          className={cn("rounded-full px-2.5 py-1 active:opacity-70", !tokens && "bg-subtle")}
          style={tokens ? { backgroundColor: tokens.statusErrorBg } : undefined}
        >
          <AppText
            textRole="micro"
            className={cn("font-t3-medium", !tokens && "text-danger-foreground")}
            style={tokens ? { color: tokens.bad } : undefined}
          >
            取消
          </AppText>
        </Pressable>
      </View>

      <View
        className={cn("overflow-hidden rounded-full", !props.surface.trackBg && "h-2 bg-subtle")}
        style={
          props.surface.trackBg
            ? { height: 6, borderRadius: 3, backgroundColor: props.surface.trackBg }
            : undefined
        }
      >
        <View
          className={cn("h-full rounded-full", !tokens && "bg-primary")}
          style={{
            width: `${progressPercent !== null ? Math.max(4, progressPercent) : 35}%`,
            ...(tokens ? { backgroundColor: tokens.t1, opacity: 0.86 } : null),
          }}
        />
      </View>

      <View className="flex-row items-center justify-between">
        <AppText
          textRole="micro"
          className={cn("tabular-nums", !tokens && "text-foreground-muted")}
          style={tokens ? [GLIMMER_TABULAR_NUM_STYLE, { color: tokens.t3 }] : undefined}
        >
          {formatFileTransferSize(activeTransfer.bytesTransferred)}
          {activeTransfer.totalBytes > 0
            ? ` / ${formatFileTransferSize(activeTransfer.totalBytes)}`
            : ""}
        </AppText>
        <AppText
          textRole="micro"
          className={cn("font-t3-semibold tabular-nums", !tokens && "text-primary-text")}
          style={tokens ? [GLIMMER_TABULAR_NUM_STYLE, { color: tokens.lampText }] : undefined}
        >
          {progressPercent !== null ? `${progressPercent}%` : "传输中…"}
        </AppText>
      </View>
    </View>
  );
}

function TransferListPaginationFooter(props: {
  readonly visibleCount: number;
  readonly totalCount: number;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly isRainyWindow: boolean;
  readonly surface: SurfacePalette;
  readonly onLoadMore: () => void;
}) {
  if (!props.hasMore && !props.loadingMore) {
    return null;
  }
  const tokens = props.surface.tokens;
  return (
    <View className="items-center pt-4">
      {props.loadingMore ? (
        <View className="flex-row items-center gap-2 py-2">
          <AppActivityIndicator
            size="small"
            color={tokens?.lampText}
            colorClassName={tokens ? undefined : "accent-primary"}
          />
          <AppText
            textRole="caption"
            className={cn("tabular-nums", !tokens && "text-foreground-muted")}
            style={tokens ? [GLIMMER_TABULAR_NUM_STYLE, { color: tokens.t3 }] : undefined}
          >
            正在加载更多…
          </AppText>
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="加载更多文件"
          onPress={props.onLoadMore}
          className={cn(
            "flex-row items-center gap-1.5 rounded-full px-4 py-2 active:opacity-75",
            !props.isRainyWindow && "border border-border-subtle bg-card",
          )}
          style={
            props.isRainyWindow
              ? props.surface.pillStyle
              : { borderWidth: StyleSheet.hairlineWidth }
          }
        >
          <SymbolView
            name="chevron.down"
            size={12}
            tintColor={tokens?.t2}
            tintColorClassName={tokens ? undefined : "accent-primary"}
          />
          <AppText
            textRole="caption"
            className={cn("font-t3-medium tabular-nums", !tokens && "text-primary-text")}
            style={tokens ? [GLIMMER_TABULAR_NUM_STYLE, { color: tokens.t1 }] : undefined}
          >
            加载更多（已显示 {props.visibleCount}
            {props.totalCount > props.visibleCount ? ` / ${props.totalCount}` : ""}）
          </AppText>
        </Pressable>
      )}
    </View>
  );
}

let lastSelectedFileTransferTab: ActiveTab = "dropbox";

export function FileTransferScreen(props: FileTransferScreenProps) {
  const gt = useGT();
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const workspace = useWorkspaceTabs();
  const screenBottomInset = use(ScreenScrollViewBottomInset);
  const isRainyWindow = props.isRainyWindow === true;
  const surface = resolveSurfacePalette(isRainyWindow, props.appearance);
  const sourceClient = resolveMobileSourceClient(Platform.OS);
  const connection = props.connection;
  const activeEnvironmentId = resolveFileTransferEnvironmentId(
    props.selectedEnvironmentId,
    connection,
  );
  const hostKey = resolveFileTransferHostKey(props.selectedEnvironmentId, connection);
  const transferLifecycle = useFileTransferLifecycleSnapshotForHost(hostKey);
  const connectionKey = connection
    ? `${connection.httpBaseUrl}\0${connection.authorizationHeader ?? connection.bearerToken ?? ""}`
    : null;

  const [activeTab, setActiveTabState] = useState<ActiveTab>(() => lastSelectedFileTransferTab);
  const setActiveTab = (nextTab: ActiveTab) => {
    lastSelectedFileTransferTab = nextTab;
    setActiveTabState(nextTab);
  };
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active");
  const [syncStateByHost, setSyncStateByHost] = useState<ScopedDropboxStateMap>({});
  const [hostState, setHostState] = useState<HostFsState | null>(null);
  const [hostSort, setHostSort] = useState<HostFsSort>("mtime");
  const [hostSearchDraft, setHostSearchDraft] = useState("");
  const [hostSearchQuery, setHostSearchQuery] = useState("");
  const [hostVisibleLimit, setHostVisibleLimit] = useState(FILE_TRANSFER_LIST_PAGE_SIZE);
  const [dropboxVisibleLimit, setDropboxVisibleLimit] = useState(FILE_TRANSFER_LIST_PAGE_SIZE);
  const [downloadsVisibleLimit, setDownloadsVisibleLimit] = useState(FILE_TRANSFER_LIST_PAGE_SIZE);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [textDraft, setTextDraft] = useState("");
  const [sendingText, setSendingText] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [loadingTextId, setLoadingTextId] = useState<string | null>(null);
  const [previewTextItem, setPreviewTextItem] = useState<TextPreviewPayload | null>(null);
  const [feedback, setFeedback] = useState<StatusBanner | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [downloadedFiles, setDownloadedFiles] = useState<ReadonlyArray<DownloadedMobileFile>>([]);
  const [downloadedTotalBytes, setDownloadedTotalBytes] = useState(0);
  const [downloadsLoaded, setDownloadsLoaded] = useState(false);
  const [downloadsLoading, setDownloadsLoading] = useState(false);
  const [downloadSearchDraft, setDownloadSearchDraft] = useState("");
  const [downloadCategory, setDownloadCategory] = useState<DownloadedFileCategory>("all");
  const [openingDownloadId, setOpeningDownloadId] = useState<string | null>(null);
  const [deletingDownloadId, setDeletingDownloadId] = useState<string | null>(null);
  const [clearingDownloads, setClearingDownloads] = useState(false);
  const [previewImage, setPreviewImage] = useState<DownloadedMobileFile | null>(null);

  const hostListControllerRef = useRef<AbortController | null>(null);
  const hostLoadMoreControllerRef = useRef<AbortController | null>(null);
  const textFetchControllerRef = useRef<AbortController | null>(null);
  const sendingTextRef = useRef(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestVersionByHostRef = useRef<Map<string, number>>(new Map());
  const manualRefreshRef = useRef<(() => Promise<void>) | null>(null);
  const hostPathRef = useRef("");
  const hostSortRef = useRef<HostFsSort>("mtime");
  const hostQueryRef = useRef("");
  const downloadsSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const isFocusedRef = useRef(false);
  const connectionRef = useRef<CustomServerConnection | null>(null);
  const connectionKeyRef = useRef<string | null>(null);
  const hostKeyRef = useRef<string | null>(null);
  const environmentIdRef = useRef<EnvironmentId | null>(null);
  const retentionDaysRef = useRef(7);
  const maxFileBytesRef = useRef(MOBILE_FILE_TRANSFER_MAX_BYTES);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks AppState so /wait long-polling pauses in background and immediately syncs on foreground resume
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      setAppActive(nextState === "active");
    });
    return () => {
      subscription.remove();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears screen-local directory/text controllers and copy-indicator timer on unmount while keeping managed transfers alive
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      hostListControllerRef.current?.abort();
      hostListControllerRef.current = null;
      hostLoadMoreControllerRef.current?.abort();
      hostLoadMoreControllerRef.current = null;
      textFetchControllerRef.current?.abort();
      textFetchControllerRef.current = null;
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads host PC roots and initial directory when connected
  useEffect(() => {
    if (!connection || !connectionKey) {
      hostPathRef.current = "";
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    const loadInitialHostFs = async () => {
      const rootsRes = await fetchMobileHostFsRoots({
        connection,
        signal: controller.signal,
      });
      if (cancelled || controller.signal.aborted) return;

      if (!rootsRes.ok) {
        setHostState({
          connectionKey,
          roots: [],
          rootsLoaded: true,
          rootsError: rootsRes.error,
          currentPath: "",
          parentPath: null,
          breadcrumbs: [],
          entries: [],
          totalCount: 0,
          skippedCount: 0,
          hasMore: false,
          loadingMore: false,
          listLoading: false,
          listError: null,
        });
        return;
      }

      const defaultPath = rootsRes.defaultPath;
      hostPathRef.current = defaultPath;
      hostQueryRef.current = "";
      setHostSearchDraft("");
      setHostSearchQuery("");
      setHostVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);
      setDropboxVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);
      setHostState({
        connectionKey,
        roots: rootsRes.roots,
        rootsLoaded: true,
        rootsError: null,
        currentPath: defaultPath,
        parentPath: null,
        breadcrumbs: [],
        entries: [],
        totalCount: 0,
        skippedCount: 0,
        hasMore: false,
        loadingMore: false,
        listLoading: defaultPath.length > 0,
        listError: null,
      });

      if (!defaultPath) return;

      const listRes = await listMobileHostFsDirectory({
        connection,
        path: defaultPath,
        sort: hostSortRef.current,
        limit: FILE_TRANSFER_LIST_PAGE_SIZE,
        offset: 0,
        signal: controller.signal,
      });
      if (cancelled || controller.signal.aborted) return;
      setNowMs(Date.now());
      if (listRes.ok) {
        hostPathRef.current = listRes.path;
        setHostState((prev) =>
          prev && prev.connectionKey === connectionKey
            ? {
                ...prev,
                currentPath: listRes.path,
                parentPath: listRes.parentPath,
                breadcrumbs: listRes.breadcrumbs,
                entries: listRes.entries,
                totalCount: listRes.totalCount,
                skippedCount: listRes.skippedCount,
                hasMore: listRes.hasMore ?? listRes.entries.length < listRes.totalCount,
                loadingMore: false,
                listLoading: false,
                listError: null,
              }
            : prev,
        );
      } else {
        setHostState((prev) =>
          prev && prev.connectionKey === connectionKey
            ? {
                ...prev,
                loadingMore: false,
                listLoading: false,
                listError: listRes.error,
              }
            : prev,
        );
      }
    };

    void loadInitialHostFs();

    return () => {
      cancelled = true;
      controller.abort();
      hostListControllerRef.current?.abort();
      hostListControllerRef.current = null;
      hostLoadMoreControllerRef.current?.abort();
      hostLoadMoreControllerRef.current = null;
    };
  }, [connection, connectionKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounces host directory search queries before querying server
  useEffect(() => {
    const trimmed = hostSearchDraft.trim();
    if (trimmed === hostQueryRef.current) return;
    if (!connection || !connectionKey || !hostPathRef.current) return;

    const timer = setTimeout(() => {
      hostQueryRef.current = trimmed;
      setHostSearchQuery(trimmed);
      setHostVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);

      hostListControllerRef.current?.abort();
      hostLoadMoreControllerRef.current?.abort();
      const controller = new AbortController();
      hostListControllerRef.current = controller;

      setHostState((prev) =>
        prev && prev.connectionKey === connectionKey
          ? { ...prev, listLoading: true, loadingMore: false, listError: null }
          : prev,
      );

      void listMobileHostFsDirectory({
        connection,
        path: hostPathRef.current,
        q: trimmed,
        sort: hostSortRef.current,
        limit: FILE_TRANSFER_LIST_PAGE_SIZE,
        offset: 0,
        signal: controller.signal,
      }).then((listRes) => {
        if (controller.signal.aborted) return;
        setNowMs(Date.now());
        if (listRes.ok) {
          hostPathRef.current = listRes.path;
          setHostState((prev) =>
            prev && prev.connectionKey === connectionKey
              ? {
                  ...prev,
                  currentPath: listRes.path,
                  parentPath: listRes.parentPath,
                  breadcrumbs: listRes.breadcrumbs,
                  entries: listRes.entries,
                  totalCount: listRes.totalCount,
                  skippedCount: listRes.skippedCount,
                  hasMore: listRes.hasMore ?? listRes.entries.length < listRes.totalCount,
                  loadingMore: false,
                  listLoading: false,
                  listError: null,
                }
              : prev,
          );
        } else {
          setHostState((prev) =>
            prev && prev.connectionKey === connectionKey
              ? { ...prev, loadingMore: false, listLoading: false, listError: listRes.error }
              : prev,
          );
        }
      });
    }, HOST_SEARCH_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [connection, connectionKey, hostSearchDraft]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads dropbox items and runs /wait long-polling while screen is focused, app is active, and dropbox tab is open
  useEffect(() => {
    if (
      !isFocused ||
      !appActive ||
      !connection ||
      !connectionKey ||
      !hostKey ||
      activeTab !== "dropbox"
    ) {
      return;
    }

    let cancelled = false;
    const loopController = new AbortController();

    const fetchLatestList = async (): Promise<boolean> => {
      const result = await listMobileFileTransferItems({
        connection,
        signal: loopController.signal,
      });
      if (cancelled || loopController.signal.aborted) return false;
      setNowMs(Date.now());
      if (result.ok) {
        latestVersionByHostRef.current.set(hostKey, result.version);
        setSyncStateByHost((prevByHost) => ({
          ...prevByHost,
          [hostKey]: {
            hostKey,
            environmentId: activeEnvironmentId,
            version: result.version,
            retentionDays: result.retentionDays,
            maxFileBytes: result.maxFileBytes,
            items: result.items,
            loaded: true,
            error: null,
          },
        }));
        return true;
      }
      setSyncStateByHost((prevByHost) => {
        const prev = prevByHost[hostKey];
        return {
          ...prevByHost,
          [hostKey]: {
            hostKey,
            environmentId: activeEnvironmentId,
            version: prev?.version ?? 0,
            retentionDays: prev?.retentionDays ?? 7,
            maxFileBytes: prev?.maxFileBytes ?? MOBILE_FILE_TRANSFER_MAX_BYTES,
            items: prev?.items ?? [],
            loaded: true,
            error: result.error,
          },
        };
      });
      return false;
    };

    manualRefreshRef.current = async () => {
      await fetchLatestList();
    };

    const runSyncLoop = async () => {
      let backoffMs = 2_000;
      const initialOk = await fetchLatestList();
      if (!initialOk && !cancelled && !loopController.signal.aborted) {
        await delayWithSignal(backoffMs, loopController.signal);
      }

      while (!loopController.signal.aborted) {
        const currentVersion = latestVersionByHostRef.current.get(hostKey) ?? 0;
        const waitResult = await waitForMobileFileTransferChange({
          connection,
          sinceVersion: currentVersion,
          timeoutMs: MOBILE_FILE_TRANSFER_DEFAULT_WAIT_TIMEOUT_MS,
          signal: loopController.signal,
        });
        if (cancelled || loopController.signal.aborted) break;

        if (waitResult.ok) {
          backoffMs = 2_000;
          const latestKnownVersion = latestVersionByHostRef.current.get(hostKey) ?? 0;
          if (waitResult.changed || waitResult.version !== latestKnownVersion) {
            await fetchLatestList();
          } else {
            setNowMs(Date.now());
          }
          continue;
        }

        if (waitResult.aborted) break;
        const waited = await delayWithSignal(backoffMs, loopController.signal);
        if (!waited || cancelled || loopController.signal.aborted) break;
        backoffMs = Math.min(10_000, backoffMs * 2);
        await fetchLatestList();
      }
    };

    void runSyncLoop();

    return () => {
      cancelled = true;
      manualRefreshRef.current = null;
      loopController.abort();
    };
  }, [activeEnvironmentId, activeTab, appActive, connection, connectionKey, hostKey, isFocused]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads locally persisted downloaded files on focus and foreground resume so offline management and badge count stay accurate
  useEffect(() => {
    if (!isFocused || !appActive) {
      return;
    }
    let cancelled = false;
    const seq = downloadsSeqRef.current + 1;
    downloadsSeqRef.current = seq;

    void listDownloadedMobileFiles()
      .then((snapshot) => {
        if (cancelled || downloadsSeqRef.current !== seq) return;
        setNowMs(Date.now());
        setDownloadedFiles(snapshot.files);
        setDownloadedTotalBytes(snapshot.totalBytes);
        setDownloadsLoaded(true);
        setDownloadsLoading(false);
      })
      .catch(() => {
        if (cancelled || downloadsSeqRef.current !== seq) return;
        setDownloadsLoaded(true);
        setDownloadsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [appActive, isFocused]);

  const currentSync = hostKey !== null ? (syncStateByHost[hostKey] ?? null) : null;
  const currentHost =
    hostState !== null && connectionKey !== null && hostState.connectionKey === connectionKey
      ? hostState
      : null;

  const items = currentSync?.items ?? [];
  const retentionDays = currentSync?.retentionDays ?? 7;
  const maxFileBytes = currentSync?.maxFileBytes ?? MOBILE_FILE_TRANSFER_MAX_BYTES;
  const initialLoading = connection !== null && currentSync === null;
  const isConnected = connection !== null;
  const transferBusy = transferLifecycle.busy;
  const scopedFeedback =
    feedback !== null && (feedback.hostKey === undefined || feedback.hostKey === hostKey)
      ? feedback
      : null;
  const displayFeedback: StatusBanner | null =
    scopedFeedback ??
    (transferLifecycle.lastNotice?.status !== "failed" && transferLifecycle.lastNotice
      ? {
          tone: transferLifecycle.lastNotice.tone,
          message: transferLifecycle.lastNotice.message,
        }
      : null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors latest focus and connection metadata into refs for module-level transfer completion subscribers
  useEffect(() => {
    isFocusedRef.current = isFocused;
    connectionRef.current = connection;
    connectionKeyRef.current = connectionKey;
    hostKeyRef.current = hostKey;
    environmentIdRef.current = activeEnvironmentId;
    retentionDaysRef.current = retentionDays;
    maxFileBytesRef.current = maxFileBytes;
  }, [
    activeEnvironmentId,
    connection,
    connectionKey,
    hostKey,
    isFocused,
    maxFileBytes,
    retentionDays,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to module-level transfer completions so lists refresh and focused downloads open cleanly
  useEffect(() => {
    return subscribeFileTransferCompletion((event) => {
      if (!mountedRef.current) return;
      const isCurrentHost = doesFileTransferCompletionMatchHost(
        event,
        hostKeyRef.current,
        environmentIdRef.current,
      );
      if (isCurrentHost) {
        setFeedback(null);
      }

      const activeConnectionKey = connectionKeyRef.current;
      if (event.addedDropboxItems.length > 0) {
        let maxVersion = latestVersionByHostRef.current.get(event.hostKey) ?? 0;
        for (const record of event.addedDropboxItems) {
          maxVersion = Math.max(maxVersion, record.version);
        }
        latestVersionByHostRef.current.set(event.hostKey, maxVersion);
        if (isCurrentHost) {
          setNowMs(Date.now());
        }
        setSyncStateByHost(
          (prevByHost) =>
            applyFileTransferCompletionToDropboxStates(prevByHost, event, {
              fallbackRetentionDays: retentionDaysRef.current,
              fallbackMaxFileBytes: maxFileBytesRef.current,
            }).nextByHost,
        );
      } else if (event.refreshDropbox && isCurrentHost) {
        void manualRefreshRef.current?.();
      }

      if (
        isCurrentHost &&
        event.refreshHostDir &&
        hostPathRef.current === event.refreshHostDir &&
        connectionRef.current &&
        activeConnectionKey
      ) {
        const activeConnection = connectionRef.current;
        const targetDir = event.refreshHostDir;
        hostListControllerRef.current?.abort();
        hostLoadMoreControllerRef.current?.abort();
        const controller = new AbortController();
        hostListControllerRef.current = controller;
        setHostVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);
        setHostState((prev) =>
          prev && prev.connectionKey === activeConnectionKey
            ? {
                ...prev,
                currentPath: targetDir,
                loadingMore: false,
                listLoading: true,
                listError: null,
              }
            : prev,
        );
        void listMobileHostFsDirectory({
          connection: activeConnection,
          path: targetDir,
          q: hostQueryRef.current,
          sort: hostSortRef.current,
          limit: FILE_TRANSFER_LIST_PAGE_SIZE,
          offset: 0,
          signal: controller.signal,
        }).then((listRes) => {
          if (!mountedRef.current || controller.signal.aborted) return;
          setNowMs(Date.now());
          if (listRes.ok) {
            hostPathRef.current = listRes.path;
            setHostState((prev) =>
              prev && prev.connectionKey === activeConnectionKey
                ? {
                    ...prev,
                    currentPath: listRes.path,
                    parentPath: listRes.parentPath,
                    breadcrumbs: listRes.breadcrumbs,
                    entries: listRes.entries,
                    totalCount: listRes.totalCount,
                    skippedCount: listRes.skippedCount,
                    hasMore: listRes.hasMore ?? listRes.entries.length < listRes.totalCount,
                    loadingMore: false,
                    listLoading: false,
                    listError: null,
                  }
                : prev,
            );
          } else {
            setHostState((prev) =>
              prev && prev.connectionKey === activeConnectionKey
                ? { ...prev, loadingMore: false, listLoading: false, listError: listRes.error }
                : prev,
            );
          }
        });
      }

      if (event.refreshDownloads) {
        const seq = downloadsSeqRef.current + 1;
        downloadsSeqRef.current = seq;
        setDownloadsLoading(true);
        void listDownloadedMobileFiles()
          .then((snapshot) => {
            if (!mountedRef.current || downloadsSeqRef.current !== seq) return;
            setNowMs(Date.now());
            setDownloadedFiles(snapshot.files);
            setDownloadedTotalBytes(snapshot.totalBytes);
            setDownloadsLoaded(true);
            setDownloadsLoading(false);
          })
          .catch(() => {
            if (!mountedRef.current || downloadsSeqRef.current !== seq) return;
            setDownloadsLoaded(true);
            setDownloadsLoading(false);
          });
      }

      if (event.downloadedFile) {
        if (isFocusedRef.current) {
          void openOrShareTransferLocalFileAsync(event.downloadedFile).then((shareError) => {
            if (!mountedRef.current) return;
            if (shareError) {
              clearFileTransferNotice(event.hostKey);
              const savedWhere = Platform.OS === "android" ? "系统下载/Glimmer" : "「已下载」列表";
              setFeedback({
                tone: "danger",
                message: `文件已保存到${savedWhere}，但调起系统打开失败：${shareError}`,
                hostKey: hostKeyRef.current,
              });
              return;
            }
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          });
        }
        return;
      }

      if (event.status === "completed" && isCurrentHost && isFocusedRef.current) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    });
  }, []);

  const showFeedback = (next: StatusBanner | null) => {
    if (next !== null) {
      clearFileTransferNotice(next.hostKey !== undefined ? next.hostKey : hostKey);
      setFeedback({
        ...next,
        hostKey: next.hostKey !== undefined ? next.hostKey : hostKey,
      });
      return;
    }
    setFeedback(null);
  };

  const loadHostDirectoryNow = async (
    targetPath: string,
    query: string,
    sort: HostFsSort,
  ): Promise<void> => {
    if (!connection || !connectionKey || !targetPath) return;
    hostListControllerRef.current?.abort();
    hostLoadMoreControllerRef.current?.abort();
    const controller = new AbortController();
    hostListControllerRef.current = controller;
    setHostVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);

    setHostState((prev) =>
      prev && prev.connectionKey === connectionKey
        ? {
            ...prev,
            currentPath: targetPath,
            loadingMore: false,
            listLoading: true,
            listError: null,
          }
        : prev,
    );

    const listRes = await listMobileHostFsDirectory({
      connection,
      path: targetPath,
      q: query,
      sort,
      limit: FILE_TRANSFER_LIST_PAGE_SIZE,
      offset: 0,
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;

    setNowMs(Date.now());
    if (listRes.ok) {
      hostPathRef.current = listRes.path;
      setHostState((prev) =>
        prev && prev.connectionKey === connectionKey
          ? {
              ...prev,
              currentPath: listRes.path,
              parentPath: listRes.parentPath,
              breadcrumbs: listRes.breadcrumbs,
              entries: listRes.entries,
              totalCount: listRes.totalCount,
              skippedCount: listRes.skippedCount,
              hasMore: listRes.hasMore ?? listRes.entries.length < listRes.totalCount,
              loadingMore: false,
              listLoading: false,
              listError: null,
            }
          : prev,
      );
    } else {
      setHostState((prev) =>
        prev && prev.connectionKey === connectionKey
          ? { ...prev, loadingMore: false, listLoading: false, listError: listRes.error }
          : prev,
      );
    }
  };

  const loadMoreHostFsEntries = () => {
    if (!currentHost || currentHost.listLoading || currentHost.loadingMore) return;
    if (hostVisibleLimit < currentHost.entries.length) {
      setHostVisibleLimit((prev) => prev + FILE_TRANSFER_LIST_PAGE_SIZE);
      return;
    }
    if (!connection || !connectionKey || !currentHost.hasMore || !currentHost.currentPath) {
      return;
    }
    const targetPath = currentHost.currentPath;
    const nextOffset = currentHost.entries.length;
    hostLoadMoreControllerRef.current?.abort();
    const controller = new AbortController();
    hostLoadMoreControllerRef.current = controller;

    setHostState((prev) =>
      prev && prev.connectionKey === connectionKey && prev.currentPath === targetPath
        ? { ...prev, loadingMore: true }
        : prev,
    );

    void listMobileHostFsDirectory({
      connection,
      path: targetPath,
      q: hostQueryRef.current,
      sort: hostSortRef.current,
      limit: FILE_TRANSFER_LIST_PAGE_SIZE,
      offset: nextOffset,
      signal: controller.signal,
    }).then((listRes) => {
      if (!mountedRef.current || controller.signal.aborted) return;
      setNowMs(Date.now());
      if (listRes.ok) {
        setHostVisibleLimit((prev) => prev + FILE_TRANSFER_LIST_PAGE_SIZE);
        setHostState((prev) => {
          if (!prev || prev.connectionKey !== connectionKey || prev.currentPath !== targetPath) {
            return prev;
          }
          const mergedEntries = mergeHostFsEntries(prev.entries, listRes.entries);
          const nextHasMore =
            listRes.entries.length > 0 &&
            (listRes.hasMore ?? mergedEntries.length < listRes.totalCount);
          return {
            ...prev,
            entries: mergedEntries,
            totalCount: listRes.totalCount,
            skippedCount: listRes.skippedCount,
            hasMore: nextHasMore,
            loadingMore: false,
          };
        });
      } else {
        setHostState((prev) =>
          prev && prev.connectionKey === connectionKey && prev.currentPath === targetPath
            ? { ...prev, loadingMore: false }
            : prev,
        );
      }
    });
  };

  const navigateHostDirectory = (nextPath: string) => {
    if (!nextPath) return;
    void Haptics.selectionAsync();
    hostPathRef.current = nextPath;
    hostQueryRef.current = "";
    setHostSearchDraft("");
    setHostSearchQuery("");
    setFeedback(null);
    void loadHostDirectoryNow(nextPath, "", hostSortRef.current);
  };

  const handleHostSortChange = (nextSort: HostFsSort) => {
    if (nextSort === hostSort) return;
    void Haptics.selectionAsync();
    hostSortRef.current = nextSort;
    setHostSort(nextSort);
    if (hostPathRef.current) {
      void loadHostDirectoryNow(hostPathRef.current, hostQueryRef.current, nextSort);
    }
  };

  const reloadHostRootsAndDirectory = async () => {
    if (!connection || !connectionKey) return;
    const targetConnectionKey = connectionKey;
    const rootsRes = await fetchMobileHostFsRoots({ connection });
    if (!mountedRef.current || connectionKeyRef.current !== targetConnectionKey) return;
    if (!rootsRes.ok) {
      setHostState({
        connectionKey: targetConnectionKey,
        roots: [],
        rootsLoaded: true,
        rootsError: rootsRes.error,
        currentPath: "",
        parentPath: null,
        breadcrumbs: [],
        entries: [],
        totalCount: 0,
        skippedCount: 0,
        hasMore: false,
        loadingMore: false,
        listLoading: false,
        listError: null,
      });
      return;
    }
    const targetPath = hostPathRef.current || rootsRes.defaultPath;
    hostPathRef.current = targetPath;
    setHostState((prev) => ({
      connectionKey: targetConnectionKey,
      roots: rootsRes.roots,
      rootsLoaded: true,
      rootsError: null,
      currentPath: targetPath,
      parentPath: prev?.connectionKey === targetConnectionKey ? prev.parentPath : null,
      breadcrumbs: prev?.connectionKey === targetConnectionKey ? prev.breadcrumbs : [],
      entries: prev?.connectionKey === targetConnectionKey ? prev.entries : [],
      totalCount: prev?.connectionKey === targetConnectionKey ? prev.totalCount : 0,
      skippedCount: prev?.connectionKey === targetConnectionKey ? prev.skippedCount : 0,
      hasMore: prev?.connectionKey === targetConnectionKey ? prev.hasMore : false,
      loadingMore: false,
      listLoading: targetPath.length > 0,
      listError: null,
    }));
    if (targetPath) {
      await loadHostDirectoryNow(targetPath, hostQueryRef.current, hostSortRef.current);
    }
  };

  const refreshDownloadedFilesNow = async () => {
    const seq = downloadsSeqRef.current + 1;
    downloadsSeqRef.current = seq;
    setDownloadsLoading(true);
    const snapshot = await listDownloadedMobileFiles();
    if (downloadsSeqRef.current !== seq) return;
    setNowMs(Date.now());
    setDownloadedFiles(snapshot.files);
    setDownloadedTotalBytes(snapshot.totalBytes);
    setDownloadsLoaded(true);
    setDownloadsLoading(false);
  };

  const refreshNow = async () => {
    if (activeTab === "downloads") {
      setManualRefreshing(true);
      await refreshDownloadedFilesNow();
      setManualRefreshing(false);
      return;
    }
    if (!connection || !connectionKey || !hostKey) return;
    const targetHostKey = hostKey;
    const targetEnvironmentId = activeEnvironmentId;
    setManualRefreshing(true);
    if (activeTab === "host-fs") {
      if (hostPathRef.current) {
        await loadHostDirectoryNow(hostPathRef.current, hostQueryRef.current, hostSortRef.current);
      } else {
        await reloadHostRootsAndDirectory();
      }
      setManualRefreshing(false);
      return;
    }

    const result = await listMobileFileTransferItems({ connection });
    if (!mountedRef.current) return;
    if (result.ok) {
      latestVersionByHostRef.current.set(targetHostKey, result.version);
      setSyncStateByHost((prevByHost) => ({
        ...prevByHost,
        [targetHostKey]: {
          hostKey: targetHostKey,
          environmentId: targetEnvironmentId,
          version: result.version,
          retentionDays: result.retentionDays,
          maxFileBytes: result.maxFileBytes,
          items: result.items,
          loaded: true,
          error: null,
        },
      }));
      if (hostKeyRef.current === targetHostKey) {
        setNowMs(Date.now());
      }
    } else if (hostKeyRef.current === targetHostKey) {
      showFeedback({ tone: "danger", message: result.error, hostKey: targetHostKey });
    }
    setManualRefreshing(false);
  };

  const applyAddedItemForHost = (
    targetHostKey: string,
    targetEnvironmentId: EnvironmentId | null,
    item: FileTransferItem,
    version: number,
  ) => {
    const prevVersion = latestVersionByHostRef.current.get(targetHostKey) ?? 0;
    latestVersionByHostRef.current.set(targetHostKey, Math.max(prevVersion, version));
    if (hostKeyRef.current === targetHostKey) {
      setNowMs(Date.now());
    }
    setSyncStateByHost(
      (prevByHost) =>
        mergeDropboxItemsForHost(prevByHost, {
          hostKey: targetHostKey,
          environmentId: targetEnvironmentId,
          addedRecords: [{ item, version }],
          fallbackRetentionDays: retentionDaysRef.current,
          fallbackMaxFileBytes: maxFileBytesRef.current,
        }).nextByHost,
    );
  };

  const uploadBatchToHostDir = (entries: ReadonlyArray<FileTransferUploadEntry>) => {
    const targetDir = hostPathRef.current;
    if (!connection || !targetDir || entries.length === 0 || transferBusy) return;
    setFeedback(null);
    startHostFsUploadBatch({
      connection,
      environmentId: activeEnvironmentId,
      targetDir,
      entries,
      maxFileBytes: MOBILE_HOST_FS_MAX_UPLOAD_BYTES,
    });
  };

  const handleHostUploadDocuments = async () => {
    if (!isConnected || transferBusy || !hostPathRef.current) return;
    Keyboard.dismiss();
    void Haptics.selectionAsync();
    const { assets, error } = await pickTransferDocumentsAsync();
    if (error) {
      showFeedback({ tone: "danger", message: error });
      return;
    }
    if (assets.length > 0) {
      uploadBatchToHostDir(assets);
    }
  };

  const handleHostUploadMedia = async () => {
    if (!isConnected || transferBusy || !hostPathRef.current) return;
    Keyboard.dismiss();
    void Haptics.selectionAsync();
    const { assets, error } = await pickTransferMediaAsync();
    if (error) {
      showFeedback({ tone: "danger", message: error });
      return;
    }
    if (assets.length > 0) {
      uploadBatchToHostDir(assets);
    }
  };

  const handleDownloadHostFileAndShare = (entry: HostFsEntry) => {
    if (!connection || transferBusy || entry.kind !== "file") return;
    void Haptics.selectionAsync();
    setFeedback(null);
    startHostFsDownload({
      connection,
      environmentId: activeEnvironmentId,
      entry,
      mimeType: inferDownloadedFileMimeType(entry.name),
    });
  };

  const uploadBatch = (entries: ReadonlyArray<FileTransferUploadEntry>) => {
    if (!connection || entries.length === 0 || transferBusy) return;
    setFeedback(null);
    startDropboxUploadBatch({
      connection,
      environmentId: activeEnvironmentId,
      entries,
      maxFileBytes,
      sourceClient,
    });
  };

  const handlePickDocuments = async () => {
    if (!isConnected || transferBusy) return;
    Keyboard.dismiss();
    void Haptics.selectionAsync();
    const { assets, error } = await pickTransferDocumentsAsync();
    if (error) {
      showFeedback({ tone: "danger", message: error });
      return;
    }
    if (assets.length > 0) {
      uploadBatch(assets);
    }
  };

  const handlePickMedia = async () => {
    if (!isConnected || transferBusy) return;
    Keyboard.dismiss();
    void Haptics.selectionAsync();
    const { assets, error } = await pickTransferMediaAsync();
    if (error) {
      showFeedback({ tone: "danger", message: error });
      return;
    }
    if (assets.length > 0) {
      uploadBatch(assets);
    }
  };

  const handleTakePhoto = async () => {
    if (!isConnected || transferBusy) return;
    Keyboard.dismiss();
    void Haptics.selectionAsync();
    const { assets, error } = await takeTransferPhotoAsync();
    if (error) {
      showFeedback({ tone: "danger", message: error });
      return;
    }
    if (assets.length > 0) {
      uploadBatch(assets);
    }
  };

  const handlePasteText = async () => {
    if (!isConnected || sendingText) return;
    const clipboard = await readClipboardTextSafely();
    if (!clipboard.ok) {
      showFeedback({ tone: "danger", message: "读取剪贴板失败，请手动粘贴。" });
      return;
    }
    if (clipboard.text.trim().length === 0) {
      showFeedback({ tone: "default", message: "剪贴板里还没有文字内容。" });
      return;
    }
    setTextDraft((prev) => (prev.length > 0 ? `${prev}\n${clipboard.text}` : clipboard.text));
    setFeedback(null);
    void Haptics.selectionAsync();
  };

  const handleSendText = async () => {
    if (!connection || !hostKey || sendingTextRef.current) return;
    const draftSnapshot = textDraft;
    if (draftSnapshot.trim().length === 0) return;
    const targetHostKey = hostKey;
    const targetEnvironmentId = activeEnvironmentId;
    Keyboard.dismiss();
    sendingTextRef.current = true;
    setSendingText(true);
    setTextDraft("");
    setFeedback(null);

    const result = await sendMobileFileTransferText({
      connection,
      text: draftSnapshot,
      sourceClient,
    });
    sendingTextRef.current = false;
    setSendingText(false);

    if (!result.ok) {
      setTextDraft((current) => (current.length === 0 ? draftSnapshot : current));
      if (hostKeyRef.current === targetHostKey) {
        showFeedback({ tone: "danger", message: result.error, hostKey: targetHostKey });
      }
      return;
    }
    applyAddedItemForHost(targetHostKey, targetEnvironmentId, result.item, result.version);
    if (hostKeyRef.current === targetHostKey) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showFeedback({
        tone: "default",
        message: "文字已发送，已同步到其他设备。",
        hostKey: targetHostKey,
      });
    }
  };

  const resolveTextContentForItem = async (item: FileTransferItem): Promise<string | null> => {
    if (item.textContent !== undefined) {
      return item.textContent;
    }
    if (!needsFileTransferFullText(item)) {
      return item.textPreview ?? item.name;
    }
    if (!connection || !hostKey) {
      showFeedback({ tone: "danger", message: "当前未连接到微光服务端。" });
      return null;
    }
    const targetHostKey = hostKey;
    textFetchControllerRef.current?.abort();
    const controller = new AbortController();
    textFetchControllerRef.current = controller;
    setLoadingTextId(item.id);
    const result = await fetchMobileFileTransferItemText({
      connection,
      id: item.id,
      signal: controller.signal,
    });
    if (textFetchControllerRef.current === controller) {
      textFetchControllerRef.current = null;
    }
    if (!mountedRef.current || controller.signal.aborted) {
      return null;
    }
    setLoadingTextId((current) => (current === item.id ? null : current));
    if (!result.ok) {
      if (hostKeyRef.current === targetHostKey) {
        showFeedback({ tone: "danger", message: result.error, hostKey: targetHostKey });
      }
      return null;
    }
    setSyncStateByHost((prevByHost) => {
      const prev = prevByHost[targetHostKey];
      if (!prev) return prevByHost;
      return {
        ...prevByHost,
        [targetHostKey]: {
          ...prev,
          items: prev.items.map((entry) =>
            entry.id === item.id ? { ...entry, textContent: result.textContent } : entry,
          ),
        },
      };
    });
    return result.textContent;
  };

  const markCopiedTextItem = (itemId: string) => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setCopiedId(itemId);
    if (copiedTimerRef.current !== null) {
      clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = setTimeout(() => {
      setCopiedId((current) => (current === itemId ? null : current));
      copiedTimerRef.current = null;
    }, 2_000);
  };

  const handleCopyText = async (item: FileTransferItem) => {
    if (loadingTextId !== null) return;
    const content = await resolveTextContentForItem(item);
    if (content === null) return;
    const ok = await writeClipboardTextSafely(content);
    if (!ok) {
      showFeedback({ tone: "danger", message: "写入剪贴板失败，请重试。" });
      return;
    }
    markCopiedTextItem(item.id);
  };

  const handlePreviewText = async (item: FileTransferItem) => {
    if (loadingTextId !== null) return;
    void Haptics.selectionAsync();
    const content = await resolveTextContentForItem(item);
    if (content === null) return;
    setPreviewTextItem({
      id: item.id,
      name: item.name,
      content,
      sizeBytes: item.sizeBytes,
      sourceLabel: formatFileTransferSourceLabel(item),
    });
  };

  const handleCopyPreviewText = async (payload: TextPreviewPayload) => {
    const ok = await writeClipboardTextSafely(payload.content);
    if (!ok) {
      showFeedback({ tone: "danger", message: "写入剪贴板失败，请重试。" });
      return;
    }
    markCopiedTextItem(payload.id);
  };

  const handleDownloadAndShare = (item: FileTransferItem) => {
    if (!connection || transferBusy) return;
    void Haptics.selectionAsync();
    setFeedback(null);
    startDropboxDownload({
      connection,
      environmentId: activeEnvironmentId,
      item,
    });
  };

  const handleCancelActiveTransfer = () => {
    void Haptics.selectionAsync();
    cancelActiveFileTransfer(hostKey);
  };

  const handleDeleteItem = (item: FileTransferItem) => {
    if (!connection || !hostKey || deletingId !== null) return;
    const targetHostKey = hostKey;
    void Haptics.selectionAsync();
    const executeDelete = async () => {
      setDeletingId(item.id);
      const result = await deleteMobileFileTransferItem({
        connection,
        id: item.id,
      });
      setDeletingId(null);
      if (!result.ok) {
        if (hostKeyRef.current === targetHostKey) {
          showFeedback({ tone: "danger", message: result.error, hostKey: targetHostKey });
        }
        return;
      }
      const prevVersion = latestVersionByHostRef.current.get(targetHostKey) ?? 0;
      latestVersionByHostRef.current.set(targetHostKey, Math.max(prevVersion, result.version));
      setSyncStateByHost((prevByHost) => {
        const prev = prevByHost[targetHostKey];
        if (!prev) return prevByHost;
        return {
          ...prevByHost,
          [targetHostKey]: {
            ...prev,
            version: Math.max(prev.version, result.version),
            items: prev.items.filter((entry) => entry.id !== item.id),
          },
        };
      });
      if (hostKeyRef.current === targetHostKey) {
        showFeedback({
          tone: "default",
          message: `已删除「${item.name}」。`,
          hostKey: targetHostKey,
        });
      }
    };
    void executeDelete();
  };

  const handleClear = (scope: "expired" | "all") => {
    if (!connection || !hostKey || clearing) return;
    const targetHostKey = hostKey;
    const executeClear = async () => {
      setClearing(true);
      const result = await clearMobileFileTransferItems({
        connection,
        scope,
      });
      setClearing(false);
      if (!result.ok) {
        if (hostKeyRef.current === targetHostKey) {
          showFeedback({ tone: "danger", message: result.error, hostKey: targetHostKey });
        }
        return;
      }
      const prevVersion = latestVersionByHostRef.current.get(targetHostKey) ?? 0;
      latestVersionByHostRef.current.set(targetHostKey, Math.max(prevVersion, result.version));
      if (scope === "all") {
        setSyncStateByHost((prevByHost) => {
          const prev = prevByHost[targetHostKey];
          if (!prev) return prevByHost;
          return {
            ...prevByHost,
            [targetHostKey]: {
              ...prev,
              version: Math.max(prev.version, result.version),
              items: [],
            },
          };
        });
      }
      if (hostKeyRef.current === targetHostKey) {
        await manualRefreshRef.current?.();
        showFeedback({
          tone: "default",
          message:
            scope === "all"
              ? `已清空 ${result.deletedCount} 条互传记录。`
              : result.deletedCount > 0
                ? `已清理 ${result.deletedCount} 条过期记录。`
                : "当前没有已过期的记录。",
          hostKey: targetHostKey,
        });
      }
    };

    if (scope === "all") {
      Dialog.confirm({
        title: "清空全部互传记录",
        message: "确定要删除服务端保存的所有互传文件和文字吗？此操作不可撤销。",
        confirmText: "清空全部",
        cancelText: "取消",
        destructive: true,
        onConfirm: () => {
          void executeClear();
        },
      });
      return;
    }

    void executeClear();
  };

  const handleOpenDownloadedFile = async (file: DownloadedMobileFile) => {
    if (openingDownloadId !== null || clearingDownloads) return;
    void Haptics.selectionAsync();
    setFeedback(null);
    setOpeningDownloadId(file.id);
    const openError = await openOrShareTransferLocalFileAsync({
      localUri: file.localUri,
      fileName: file.fileName,
      mimeType: file.mimeType,
      dialogTitle: file.name,
    });
    setOpeningDownloadId(null);
    if (openError) {
      showFeedback({ tone: "danger", message: openError });
      if (openError.includes("不存在")) {
        void refreshDownloadedFilesNow();
      }
    }
  };

  const handleShareDownloadedFile = async (file: DownloadedMobileFile) => {
    if (openingDownloadId !== null || clearingDownloads) return;
    void Haptics.selectionAsync();
    setFeedback(null);
    setOpeningDownloadId(file.id);
    const shareError = await shareTransferLocalFileAsync({
      localUri: file.localUri,
      mimeType: file.mimeType || inferDownloadedFileMimeType(file.fileName),
      dialogTitle: file.name,
    });
    setOpeningDownloadId(null);
    if (shareError) {
      showFeedback({ tone: "danger", message: shareError });
      if (shareError.includes("不存在")) {
        void refreshDownloadedFilesNow();
      }
    }
  };

  const handleDeleteDownloadedFile = (file: DownloadedMobileFile) => {
    if (deletingDownloadId !== null || clearingDownloads) return;
    void Haptics.selectionAsync();
    const executeDelete = async () => {
      setDeletingDownloadId(file.id);
      const result = await deleteDownloadedMobileFile(file);
      setDeletingDownloadId(null);
      setPreviewImage((current) => (current?.id === file.id ? null : current));
      if (result.failed) {
        showFeedback({ tone: "danger", message: `删除「${file.name}」失败，请稍后重试。` });
        return;
      }
      if (!result.deleted) {
        await refreshDownloadedFilesNow();
        showFeedback({ tone: "default", message: `「${file.name}」已不在本地，已刷新列表。` });
        return;
      }
      setDownloadedFiles((prev) => {
        const next = prev.filter((item) => item.id !== file.id);
        setDownloadedTotalBytes(computeDownloadedFilesTotalBytes(next));
        return next;
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showFeedback({
        tone: "default",
        message: `已删除「${file.name}」，释放 ${formatFileTransferSize(result.freedBytes)}。`,
      });
    };
    void executeDelete();
  };

  const handleClearAllDownloads = () => {
    if (clearingDownloads || deletingDownloadId !== null || downloadedFiles.length === 0) return;
    void Haptics.selectionAsync();
    const fileCount = downloadedFiles.length;
    const totalSizeLabel = formatFileTransferSize(downloadedTotalBytes);

    const executeClearAll = async () => {
      setClearingDownloads(true);
      const result = await clearAllDownloadedMobileFiles();
      setClearingDownloads(false);
      setPreviewImage(null);
      setDownloadSearchDraft("");
      setDownloadCategory("all");
      await refreshDownloadedFilesNow();
      if ((result.failedCount ?? 0) > 0) {
        showFeedback({
          tone: "danger",
          message:
            result.deletedCount > 0
              ? `已清空 ${result.deletedCount} 个文件，另有 ${result.failedCount} 个删除失败。`
              : `清空失败，${result.failedCount} 个文件未能删除，请重试。`,
        });
        return;
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showFeedback({
        tone: "default",
        message:
          result.deletedCount > 0
            ? `已清空 ${result.deletedCount} 个文件，释放 ${formatFileTransferSize(result.freedBytes)}。`
            : "本地已下载目录已清理干净。",
      });
    };

    Dialog.alert(
      "清空全部已下载文件",
      `确定要删除本机保存的全部 ${fileCount} 个文件吗？将释放 ${totalSizeLabel} 空间，此操作不可撤销。`,
      [
        { text: "取消", style: "cancel" },
        {
          text: "清空全部",
          style: "destructive",
          onPress: () => {
            void executeClearAll();
          },
        },
      ],
      { cancelable: true },
    );
  };

  const hostRoots = currentHost?.roots ?? [];
  const hostCurrentPath = currentHost?.currentPath ?? "";
  const hostParentPath = currentHost?.parentPath ?? null;
  const hostBreadcrumbs = currentHost?.breadcrumbs ?? [];
  const hostEntries = currentHost?.entries ?? [];
  const hostTotalCount = currentHost?.totalCount ?? 0;
  const hostSkippedCount = currentHost?.skippedCount ?? 0;
  const hostRootsLoading = isConnected && currentHost === null;
  const hostListLoading = currentHost?.listLoading === true;
  const hostLoadingMore = currentHost?.loadingMore === true;
  const normalizedHostPath = hostCurrentPath ? normalizePathForCompare(hostCurrentPath) : "";
  const visibleHostEntries =
    hostEntries.length > hostVisibleLimit ? hostEntries.slice(0, hostVisibleLimit) : hostEntries;
  const hostHasMore =
    hostVisibleLimit < hostEntries.length ||
    (currentHost?.hasMore === true && hostEntries.length < hostTotalCount);

  const visibleDropboxItems =
    items.length > dropboxVisibleLimit ? items.slice(0, dropboxVisibleLimit) : items;
  const dropboxHasMore = visibleDropboxItems.length < items.length;

  const downloadCategoryCounts = countDownloadedFilesByCategory(downloadedFiles);
  const filteredDownloadedFiles = filterDownloadedMobileFiles(downloadedFiles, {
    query: downloadSearchDraft,
    category: downloadCategory,
  });
  const visibleDownloadedFiles =
    filteredDownloadedFiles.length > downloadsVisibleLimit
      ? filteredDownloadedFiles.slice(0, downloadsVisibleLimit)
      : filteredDownloadedFiles;
  const downloadsHasMore = visibleDownloadedFiles.length < filteredDownloadedFiles.length;
  const downloadsFilterActive = downloadSearchDraft.trim().length > 0 || downloadCategory !== "all";
  const downloadsActionBusy =
    openingDownloadId !== null || deletingDownloadId !== null || clearingDownloads;
  const canRefreshCurrentTab = isConnected || activeTab === "downloads";

  const activeDownloadHostPath =
    transferLifecycle.activeDirection === "download" ? transferLifecycle.activeHostPath : null;
  const activeDownloadItemId =
    transferLifecycle.activeDirection === "download" ? transferLifecycle.activeItemId : null;

  const loadMoreDropboxItems = () => {
    if (!dropboxHasMore) return;
    setDropboxVisibleLimit((prev) => prev + FILE_TRANSFER_LIST_PAGE_SIZE);
  };

  const loadMoreDownloadedFiles = () => {
    if (!downloadsHasMore) return;
    setDownloadsVisibleLimit((prev) => prev + FILE_TRANSFER_LIST_PAGE_SIZE);
  };

  const effectiveBottomClearance = Math.max(screenBottomInset, workspace?.bottomClearance ?? 0);
  const effectiveBottomPadding = Math.max(insets.bottom + 28, effectiveBottomClearance + 24, 36);

  const listContentContainerStyle: ViewStyle = {
    paddingHorizontal: isRainyWindow ? 0 : 16,
    paddingTop: isRainyWindow ? 2 : 10,
    paddingBottom: effectiveBottomPadding,
    ...(Platform.OS === "android"
      ? {
          width: "100%",
          maxWidth: 720,
          alignSelf: "center",
        }
      : {}),
  };

  const iosBottomContentInset = undefined;

  const listRefreshControl = (
    <RefreshControl
      refreshing={manualRefreshing}
      onRefresh={() => void refreshNow()}
      enabled={canRefreshCurrentTab}
    />
  );

  const tokens = surface.tokens;

  const sharedTopHeader = (
    <View style={{ gap: tokens ? 12 : 12 }}>
      {tokens ? (
        <View style={{ paddingHorizontal: 20 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
            }}
          >
            {isConnected ? (
              <GlimmerLampDot appearance={props.appearance} size="sm" />
            ) : (
              <View
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 3.5,
                  backgroundColor: tokens.t3,
                }}
              />
            )}
            <AppText numberOfLines={1} style={{ fontSize: 14, lineHeight: 20, color: tokens.t2 }}>
              {isConnected
                ? props.environmentLabel
                  ? `${props.environmentLabel} · 已连接`
                  : "电脑在线"
                : "未连接主机 · 可离线管理已下载"}
            </AppText>
          </View>
        </View>
      ) : null}

      {props.environments && props.environments.length > 1 && props.onSelectEnvironment ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={
            tokens
              ? { paddingHorizontal: 20, flexDirection: "row", alignItems: "center", gap: 8 }
              : undefined
          }
          contentContainerClassName={tokens ? undefined : "flex-row items-center gap-2 py-0.5"}
        >
          {props.environments.map((env) => (
            <Chip
              key={env.environmentId}
              label={env.label}
              selected={env.environmentId === props.selectedEnvironmentId}
              onPress={() => props.onSelectEnvironment?.(env.environmentId)}
            />
          ))}
        </ScrollView>
      ) : null}

      {/* Segmented three-tab switcher: 电脑文件 | 中转箱 | 已下载 (always available offline) */}
      <View
        className={cn(
          "flex-row",
          !tokens && "rounded-2xl border border-border-subtle bg-subtle p-1",
        )}
        style={
          tokens
            ? {
                marginHorizontal: 16,
                height: 36,
                padding: 3,
                borderRadius: 18,
                backgroundColor: tokens.seg,
              }
            : { borderWidth: StyleSheet.hairlineWidth }
        }
      >
        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === "host-fs" }}
          onPress={() => {
            if (activeTab !== "host-fs") {
              void Haptics.selectionAsync();
              setActiveTab("host-fs");
              setFeedback(null);
            }
          }}
          className={cn(
            "flex-1 flex-row items-center justify-center gap-1 active:opacity-80",
            !tokens && "rounded-xl px-1.5 py-2",
            !tokens && activeTab === "host-fs" && "bg-primary",
          )}
          style={
            tokens
              ? {
                  borderRadius: 15,
                  paddingHorizontal: 6,
                  backgroundColor: activeTab === "host-fs" ? tokens.segOn : "transparent",
                }
              : undefined
          }
        >
          {!tokens ? (
            <SymbolView
              name="internaldrive"
              size={13}
              tintColorClassName={
                activeTab === "host-fs" ? "accent-primary-foreground" : "accent-icon-muted"
              }
            />
          ) : null}
          <AppText
            textRole="footnote"
            numberOfLines={1}
            className={cn(
              !tokens && "font-t3-semibold",
              !tokens &&
                (activeTab === "host-fs" ? "text-primary-foreground" : "text-foreground-muted"),
            )}
            style={
              tokens
                ? {
                    fontSize: 14,
                    lineHeight: 18,
                    fontWeight: activeTab === "host-fs" ? "600" : "500",
                    color: activeTab === "host-fs" ? tokens.t1 : tokens.t2,
                  }
                : undefined
            }
          >
            电脑文件
          </AppText>
        </Pressable>

        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === "dropbox" }}
          onPress={() => {
            if (activeTab !== "dropbox") {
              void Haptics.selectionAsync();
              setActiveTab("dropbox");
              setFeedback(null);
            }
          }}
          className={cn(
            "flex-1 flex-row items-center justify-center gap-1 active:opacity-80",
            !tokens && "rounded-xl px-1.5 py-2",
            !tokens && activeTab === "dropbox" && "bg-primary",
          )}
          style={
            tokens
              ? {
                  borderRadius: 15,
                  paddingHorizontal: 6,
                  backgroundColor: activeTab === "dropbox" ? tokens.segOn : "transparent",
                }
              : undefined
          }
        >
          {!tokens ? (
            <SymbolView
              name="arrow.left.arrow.right"
              size={13}
              tintColorClassName={
                activeTab === "dropbox" ? "accent-primary-foreground" : "accent-icon-muted"
              }
            />
          ) : null}
          <AppText
            textRole="footnote"
            numberOfLines={1}
            className={cn(
              !tokens && "font-t3-semibold",
              !tokens &&
                (activeTab === "dropbox" ? "text-primary-foreground" : "text-foreground-muted"),
            )}
            style={
              tokens
                ? {
                    fontSize: 14,
                    lineHeight: 18,
                    fontWeight: activeTab === "dropbox" ? "600" : "500",
                    color: activeTab === "dropbox" ? tokens.t1 : tokens.t2,
                  }
                : undefined
            }
          >
            中转箱
          </AppText>
        </Pressable>

        <Pressable
          accessibilityRole="tab"
          accessibilityLabel={
            downloadedFiles.length > 0 ? `已下载 ${downloadedFiles.length}` : "已下载"
          }
          accessibilityState={{ selected: activeTab === "downloads" }}
          onPress={() => {
            if (activeTab !== "downloads") {
              void Haptics.selectionAsync();
              setActiveTab("downloads");
              setFeedback(null);
              void refreshDownloadedFilesNow();
            }
          }}
          className={cn(
            "flex-1 flex-row items-center justify-center gap-1 active:opacity-80",
            !tokens && "rounded-xl px-1.5 py-2",
            !tokens && activeTab === "downloads" && "bg-primary",
          )}
          style={
            tokens
              ? {
                  borderRadius: 15,
                  paddingHorizontal: 6,
                  backgroundColor: activeTab === "downloads" ? tokens.segOn : "transparent",
                }
              : undefined
          }
        >
          {!tokens ? (
            <SymbolView
              name="tray.and.arrow.down"
              size={13}
              tintColorClassName={
                activeTab === "downloads" ? "accent-primary-foreground" : "accent-icon-muted"
              }
            />
          ) : null}
          <AppText
            textRole="footnote"
            numberOfLines={1}
            className={cn(
              !tokens && "font-t3-semibold tabular-nums",
              !tokens &&
                (activeTab === "downloads" ? "text-primary-foreground" : "text-foreground-muted"),
            )}
            style={
              tokens
                ? [
                    GLIMMER_TABULAR_NUM_STYLE,
                    {
                      fontSize: 14,
                      lineHeight: 18,
                      fontWeight: activeTab === "downloads" ? "600" : "500",
                      color: activeTab === "downloads" ? tokens.t1 : tokens.t2,
                    },
                  ]
                : undefined
            }
          >
            {downloadedFiles.length > 0 ? `已下载 ${downloadedFiles.length}` : "已下载"}
          </AppText>
        </Pressable>
      </View>

      {/* Isolated active transfer progress card: subscribes to throttled progress without re-rendering FileTransferScreen */}
      <ActiveTransferProgressCard
        hostKey={hostKey}
        isRainyWindow={isRainyWindow}
        appearance={props.appearance}
        surface={surface}
        onCancel={handleCancelActiveTransfer}
      />
      {transferLifecycle.failedTransfers.length > 0 ? (
        <View className="mx-4 gap-2 pb-3">
          {transferLifecycle.failedTransfers.map((failure) => (
            <View
              key={failure.id}
              className="gap-1 rounded-xl border border-border-subtle bg-card px-3 py-2"
            >
              <AppText textRole="body" numberOfLines={1}>
                {failure.direction === "upload"
                  ? gt("Upload failed: {name}", { name: failure.fileName })
                  : gt("Download failed: {name}", { name: failure.fileName })}
              </AppText>
              <AppText textRole="caption" className="text-danger-foreground" numberOfLines={2}>
                {failure.reason}
              </AppText>
              <View className="flex-row gap-2">
                <Button
                  label={gt("Retry")}
                  size="compact"
                  disabled={!isConnected || transferBusy}
                  onPress={() => retryFailedFileTransfer(hostKey, failure.id, connection)}
                />
                <Button
                  label={gt("Dismiss")}
                  tone="text"
                  size="compact"
                  disabled={transferBusy}
                  onPress={() => dismissFailedFileTransfer(hostKey, failure.id)}
                />
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );

  const downloadsHeaderElement = (
    <View className={cn("gap-3", !tokens && "pb-3")}>
      {sharedTopHeader}

      {/* Overview section: total count, storage usage, refresh & clear all */}
      <View
        className={cn("gap-3", !tokens && "rounded-2xl border border-border-subtle bg-card p-4")}
        style={
          tokens
            ? {
                paddingHorizontal: 20,
                paddingTop: 14,
                paddingBottom: 14,
                borderBottomWidth: 1,
                borderBottomColor: tokens.line,
              }
            : { borderWidth: StyleSheet.hairlineWidth }
        }
      >
        <View className="flex-row items-start justify-between gap-3">
          <View className="min-w-0 flex-1 gap-1">
            <View className="flex-row items-center gap-2">
              {!tokens ? (
                <SymbolView
                  name="tray.and.arrow.down"
                  size={15}
                  tintColorClassName="accent-primary"
                />
              ) : null}
              <AppText
                textRole="body"
                className={cn("font-t3-semibold tabular-nums", !tokens && "text-foreground")}
                style={
                  tokens
                    ? [
                        GLIMMER_TABULAR_NUM_STYLE,
                        { fontSize: 17, lineHeight: 22, fontWeight: "600", color: tokens.t1 },
                      ]
                    : undefined
                }
              >
                {downloadedFiles.length > 0
                  ? `${downloadedFiles.length} 个文件 · 共 ${formatFileTransferSize(downloadedTotalBytes)}`
                  : "暂无已下载文件 · 共 0 B"}
              </AppText>
            </View>
            <AppText
              textRole="micro"
              className={cn(!tokens && "text-foreground-muted")}
              style={tokens ? { fontSize: 12, lineHeight: 17, color: tokens.t3 } : undefined}
            >
              {Platform.OS === "android"
                ? "保存在系统下载/Glimmer，文件管理器可直接查看，离线也能安装、打开或清理。"
                : "持久化保存在本机，未连接电脑时也能预览、分享或清理。"}
            </AppText>
          </View>
          {downloadsLoading ? (
            <AppActivityIndicator
              size="small"
              color={tokens?.lampText}
              colorClassName={tokens ? undefined : "accent-primary"}
            />
          ) : null}
        </View>

        <View className="flex-row items-center justify-end gap-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="刷新已下载列表"
            disabled={downloadsLoading || clearingDownloads}
            onPress={() => {
              void Haptics.selectionAsync();
              void refreshDownloadedFilesNow();
            }}
            className={cn(
              "flex-row items-center gap-1.5 rounded-full px-3 py-1.5 active:opacity-70",
              !tokens && "rounded-xl border border-border-subtle bg-subtle",
              (downloadsLoading || clearingDownloads) && "opacity-50",
            )}
            style={tokens ? surface.pillStyle : { borderWidth: StyleSheet.hairlineWidth }}
          >
            <SymbolView
              name="arrow.clockwise"
              size={13}
              tintColor={tokens?.t2}
              tintColorClassName={tokens ? undefined : "accent-icon-muted"}
            />
            <AppText
              textRole="micro"
              className={cn("font-t3-medium", !tokens && "text-foreground")}
              style={tokens ? { color: tokens.t1 } : undefined}
            >
              刷新
            </AppText>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="清空全部已下载文件"
            disabled={
              downloadedFiles.length === 0 || clearingDownloads || deletingDownloadId !== null
            }
            onPress={handleClearAllDownloads}
            className={cn(
              "flex-row items-center gap-1.5 rounded-full px-3 py-1.5 active:opacity-70",
              !tokens && "rounded-xl border border-border-subtle bg-subtle",
              (downloadedFiles.length === 0 || clearingDownloads || deletingDownloadId !== null) &&
                "opacity-45",
            )}
            style={
              tokens
                ? { backgroundColor: tokens.statusErrorBg }
                : { borderWidth: StyleSheet.hairlineWidth }
            }
          >
            {clearingDownloads ? (
              <AppActivityIndicator
                size="small"
                color={tokens?.bad}
                colorClassName={tokens ? undefined : "accent-danger-foreground"}
              />
            ) : (
              <SymbolView
                name="trash"
                size={13}
                tintColor={tokens?.bad}
                tintColorClassName={tokens ? undefined : "accent-danger-foreground"}
              />
            )}
            <AppText
              textRole="micro"
              className={cn("font-t3-medium", !tokens && "text-danger-foreground")}
              style={tokens ? { color: tokens.bad } : undefined}
            >
              {clearingDownloads ? "清空中…" : "清空全部"}
            </AppText>
          </Pressable>
        </View>
      </View>

      {/* Search bar & category filter chips when local files exist */}
      {downloadedFiles.length > 0 ? (
        <View
          className="gap-2.5"
          style={
            tokens
              ? {
                  paddingHorizontal: 20,
                  paddingBottom: 12,
                  borderBottomWidth: 1,
                  borderBottomColor: tokens.line,
                }
              : undefined
          }
        >
          <View className="relative justify-center">
            <View
              pointerEvents="none"
              className="absolute left-2.5 z-10 items-center justify-center"
            >
              <SymbolView
                name="magnifyingglass"
                size={14}
                tintColor={tokens?.t3}
                tintColorClassName={tokens ? undefined : "accent-icon-muted"}
              />
            </View>
            <AppTextInput
              accessibilityLabel="搜索已下载文件"
              value={downloadSearchDraft}
              onChangeText={(value) => {
                setDownloadSearchDraft(value);
                setDownloadsVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);
              }}
              placeholder="搜索已下载文件名…"
              returnKeyType="search"
              style={[
                {
                  height: 38,
                  paddingLeft: 32,
                  paddingRight: downloadSearchDraft.length > 0 ? 30 : 12,
                  paddingVertical: 0,
                },
                surface.inputStyle,
              ]}
            />
            {downloadSearchDraft.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清空已下载搜索"
                onPress={() => {
                  setDownloadSearchDraft("");
                  setDownloadsVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);
                }}
                hitSlop={8}
                className="absolute right-2 z-10 p-1"
              >
                <SymbolView
                  name="xmark.circle.fill"
                  size={15}
                  tintColor={tokens?.t3}
                  tintColorClassName={tokens ? undefined : "accent-icon-muted"}
                />
              </Pressable>
            ) : null}
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="flex-row items-center gap-2 py-0.5"
          >
            {DOWNLOADED_FILE_CATEGORY_OPTIONS.map((option) => {
              const count = downloadCategoryCounts[option.id];
              const label =
                option.id === "all" || count === 0 ? option.label : `${option.label} ${count}`;
              return (
                <Chip
                  key={option.id}
                  label={label}
                  selected={downloadCategory === option.id}
                  onPress={() => {
                    if (downloadCategory !== option.id) {
                      void Haptics.selectionAsync();
                      setDownloadCategory(option.id);
                      setDownloadsVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);
                    }
                  }}
                />
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      {downloadsFilterActive && filteredDownloadedFiles.length > 0 ? (
        <AppText
          textRole="caption"
          className={cn("font-t3-medium tabular-nums", !tokens && "px-1 text-foreground-muted")}
          style={
            tokens
              ? [GLIMMER_TABULAR_NUM_STYLE, { paddingHorizontal: 20, color: tokens.t3 }]
              : undefined
          }
        >
          筛选出 {filteredDownloadedFiles.length} / {downloadedFiles.length} 个文件（共{" "}
          {formatFileTransferSize(computeDownloadedFilesTotalBytes(filteredDownloadedFiles))}）
        </AppText>
      ) : null}
    </View>
  );

  const downloadsEmptyElement = !downloadsLoaded ? (
    <View className="items-center justify-center py-10">
      <AppActivityIndicator
        color={tokens?.lampText}
        colorClassName={tokens ? undefined : "accent-primary"}
      />
    </View>
  ) : downloadedFiles.length === 0 ? (
    <View
      className={cn(
        "items-center gap-2 px-5 py-10",
        !tokens && "rounded-2xl border border-border-subtle bg-card",
      )}
      style={!tokens ? { borderWidth: StyleSheet.hairlineWidth } : undefined}
    >
      <SymbolView
        name="tray.and.arrow.down"
        size={24}
        tintColor={tokens?.t3}
        tintColorClassName={tokens ? undefined : "accent-icon-muted"}
      />
      <AppText
        textRole="footnote"
        className={cn("font-t3-semibold", !tokens && "text-foreground")}
        style={tokens ? { fontSize: 15, color: tokens.t1 } : undefined}
      >
        还没有已下载的文件
      </AppText>
      <AppText
        textRole="caption"
        className={cn("text-center leading-5", !tokens && "text-foreground-muted")}
        style={tokens ? { color: tokens.t3 } : undefined}
      >
        {Platform.OS === "android"
          ? "从「电脑文件」或「中转箱」下载的文件会保存到系统下载/Glimmer，离线也能随时打开、安装或清理。"
          : "从「电脑文件」或「中转箱」下载的文件会持久保存在这里，离线也能随时打开、分享或清理。"}
      </AppText>
    </View>
  ) : (
    <View
      className={cn(
        "items-center gap-2.5 px-5 py-10",
        !tokens && "rounded-2xl border border-border-subtle bg-card",
      )}
      style={!tokens ? { borderWidth: StyleSheet.hairlineWidth } : undefined}
    >
      <SymbolView
        name="magnifyingglass"
        size={24}
        tintColor={tokens?.t3}
        tintColorClassName={tokens ? undefined : "accent-icon-muted"}
      />
      <AppText
        textRole="footnote"
        className={cn("font-t3-semibold", !tokens && "text-foreground")}
        style={tokens ? { fontSize: 15, color: tokens.t1 } : undefined}
      >
        没有匹配的已下载文件
      </AppText>
      {downloadsFilterActive ? (
        tokens ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setDownloadSearchDraft("");
              setDownloadCategory("all");
              setDownloadsVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);
            }}
            className="rounded-full px-4 py-2 active:opacity-70"
            style={surface.pillStyle}
          >
            <AppText style={{ fontSize: 13, fontWeight: "500", color: tokens.t1 }}>
              重置筛选
            </AppText>
          </Pressable>
        ) : (
          <Button
            label="重置筛选"
            tone="secondary"
            size="compact"
            onPress={() => {
              setDownloadSearchDraft("");
              setDownloadCategory("all");
              setDownloadsVisibleLimit(FILE_TRANSFER_LIST_PAGE_SIZE);
            }}
          />
        )
      ) : null}
    </View>
  );

  const hostFsHeaderElement = (
    <View className={cn("gap-3", !tokens && "pb-3")}>
      {sharedTopHeader}

      {hostRootsLoading ? (
        <View className="items-center justify-center py-8">
          <AppActivityIndicator
            color={tokens?.lampText}
            colorClassName={tokens ? undefined : "accent-primary"}
          />
        </View>
      ) : currentHost?.rootsError ? (
        <View style={tokens ? { paddingHorizontal: 16 } : undefined}>
          <Notice message={currentHost.rootsError} tone="danger" icon="exclamationmark.triangle" />
        </View>
      ) : (
        <>
          {hostRoots.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={
                tokens
                  ? { paddingHorizontal: 20, flexDirection: "row", alignItems: "center", gap: 8 }
                  : undefined
              }
              contentContainerClassName={tokens ? undefined : "flex-row items-center gap-2 py-0.5"}
            >
              {hostRoots.map((root) => (
                <Chip
                  key={root.id}
                  label={root.label}
                  icon={hostRootIconName(root)}
                  selected={
                    normalizedHostPath.length > 0 &&
                    normalizedHostPath === normalizePathForCompare(root.path)
                  }
                  onPress={() => navigateHostDirectory(root.path)}
                />
              ))}
            </ScrollView>
          ) : null}

          {/* Breadcrumb, parent folder & upload to current dir */}
          <View
            className={cn(
              "gap-2.5",
              !tokens && "rounded-2xl border border-border-subtle bg-card p-3",
            )}
            style={
              tokens
                ? {
                    paddingHorizontal: 20,
                    paddingTop: 4,
                    paddingBottom: 14,
                    borderBottomWidth: 1,
                    borderBottomColor: tokens.line,
                  }
                : { borderWidth: StyleSheet.hairlineWidth }
            }
          >
            {hostBreadcrumbs.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerClassName="flex-row items-center gap-1"
              >
                {hostBreadcrumbs.map((crumb, index) => {
                  const isLast = index === hostBreadcrumbs.length - 1;
                  return (
                    <View key={crumb.path} className="flex-row items-center gap-1">
                      {index > 0 ? (
                        <SymbolView
                          name="chevron.right"
                          size={11}
                          tintColor={tokens?.t4}
                          tintColorClassName={tokens ? undefined : "accent-icon-muted"}
                        />
                      ) : null}
                      <Pressable
                        accessibilityRole="button"
                        disabled={isLast}
                        onPress={() => navigateHostDirectory(crumb.path)}
                        hitSlop={4}
                        className="rounded-lg px-1.5 py-0.5 active:opacity-65"
                      >
                        <AppText
                          textRole="caption"
                          className={cn(
                            !tokens &&
                              (isLast
                                ? "font-t3-semibold text-foreground"
                                : "text-foreground-muted"),
                          )}
                          style={
                            tokens
                              ? {
                                  fontSize: 13,
                                  fontWeight: isLast ? "600" : "400",
                                  color: isLast ? tokens.t1 : tokens.t3,
                                }
                              : undefined
                          }
                        >
                          {crumb.name}
                        </AppText>
                      </Pressable>
                    </View>
                  );
                })}
              </ScrollView>
            ) : null}

            <View className="flex-row flex-wrap items-center justify-between gap-2">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="返回上级目录"
                disabled={hostParentPath === null || hostListLoading}
                onPress={() => {
                  if (hostParentPath !== null) {
                    navigateHostDirectory(hostParentPath);
                  }
                }}
                className={cn(
                  "flex-row items-center gap-1.5 rounded-full px-3 py-1.5 active:opacity-70",
                  !tokens && "rounded-xl border border-border-subtle bg-subtle",
                  (hostParentPath === null || hostListLoading) && "opacity-45",
                )}
                style={tokens ? surface.pillStyle : { borderWidth: StyleSheet.hairlineWidth }}
              >
                <SymbolView
                  name="arrow.turn.left.up"
                  size={13}
                  tintColor={tokens?.t2}
                  tintColorClassName={tokens ? undefined : "accent-icon-muted"}
                />
                <AppText
                  textRole="micro"
                  className={cn("font-t3-medium", !tokens && "text-foreground")}
                  style={tokens ? { color: tokens.t1 } : undefined}
                >
                  返回上级
                </AppText>
              </Pressable>

              <View className="flex-row items-center gap-1.5">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="上传文件到此目录"
                  disabled={transferBusy || !hostCurrentPath}
                  onPress={() => void handleHostUploadDocuments()}
                  className={cn(
                    "flex-row items-center gap-1.5 rounded-full px-3.5 py-1.5 active:opacity-75",
                    !tokens && "rounded-xl bg-primary",
                    (transferBusy || !hostCurrentPath) && "opacity-50",
                  )}
                  style={tokens ? surface.invertedButtonStyle : undefined}
                >
                  <SymbolView
                    name="tray.and.arrow.up"
                    size={13}
                    tintColor={tokens?.invInk}
                    tintColorClassName={tokens ? undefined : "accent-primary-foreground"}
                  />
                  <AppText
                    textRole="micro"
                    className={cn("font-t3-semibold", !tokens && "text-primary-foreground")}
                    style={tokens ? { color: tokens.invInk } : undefined}
                  >
                    上传文件
                  </AppText>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="上传照片或视频到此目录"
                  disabled={transferBusy || !hostCurrentPath}
                  onPress={() => void handleHostUploadMedia()}
                  className={cn(
                    "flex-row items-center gap-1.5 rounded-full px-3 py-1.5 active:opacity-70",
                    !tokens && "rounded-xl border border-border-subtle bg-subtle px-2.5",
                    (transferBusy || !hostCurrentPath) && "opacity-50",
                  )}
                  style={tokens ? surface.pillStyle : { borderWidth: StyleSheet.hairlineWidth }}
                >
                  <SymbolView
                    name="photo"
                    size={13}
                    tintColor={tokens?.t2}
                    tintColorClassName={tokens ? undefined : "accent-primary"}
                  />
                  <AppText
                    textRole="micro"
                    className={cn("font-t3-medium", !tokens && "text-primary-text")}
                    style={tokens ? { color: tokens.t1 } : undefined}
                  >
                    传相册
                  </AppText>
                </Pressable>
              </View>
            </View>

            {/* Search & sort */}
            <View className="flex-row items-center gap-2">
              <View className="relative min-w-0 flex-1 justify-center">
                <View
                  pointerEvents="none"
                  className="absolute left-2.5 z-10 items-center justify-center"
                >
                  <SymbolView
                    name="magnifyingglass"
                    size={14}
                    tintColor={tokens?.t3}
                    tintColorClassName={tokens ? undefined : "accent-icon-muted"}
                  />
                </View>
                <AppTextInput
                  accessibilityLabel="搜索当前目录"
                  value={hostSearchDraft}
                  onChangeText={setHostSearchDraft}
                  placeholder="搜索当前目录…"
                  returnKeyType="search"
                  style={[
                    {
                      height: 36,
                      paddingLeft: 32,
                      paddingRight: hostSearchDraft.length > 0 ? 30 : 10,
                      paddingVertical: 0,
                    },
                    surface.inputStyle,
                  ]}
                />
                {hostSearchDraft.length > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="清空搜索"
                    onPress={() => {
                      setHostSearchDraft("");
                      hostQueryRef.current = "";
                      setHostSearchQuery("");
                      if (hostPathRef.current) {
                        void loadHostDirectoryNow(hostPathRef.current, "", hostSortRef.current);
                      }
                    }}
                    hitSlop={8}
                    className="absolute right-2 z-10 p-1"
                  >
                    <SymbolView
                      name="xmark.circle.fill"
                      size={15}
                      tintColor={tokens?.t3}
                      tintColorClassName={tokens ? undefined : "accent-icon-muted"}
                    />
                  </Pressable>
                ) : null}
              </View>

              <View
                className={cn(
                  "flex-row",
                  !tokens && "rounded-xl border border-border-subtle bg-subtle p-0.5",
                )}
                style={
                  tokens
                    ? {
                        padding: 2,
                        borderRadius: 14,
                        backgroundColor: tokens.seg,
                      }
                    : { borderWidth: StyleSheet.hairlineWidth }
                }
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: hostSort === "mtime" }}
                  onPress={() => handleHostSortChange("mtime")}
                  className={cn(
                    !tokens && "rounded-lg px-2.5 py-1.5",
                    !tokens && hostSort === "mtime" && "bg-primary",
                  )}
                  style={
                    tokens
                      ? {
                          borderRadius: 12,
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          backgroundColor: hostSort === "mtime" ? tokens.segOn : "transparent",
                        }
                      : undefined
                  }
                >
                  <AppText
                    textRole="micro"
                    className={cn(
                      "font-t3-medium",
                      !tokens &&
                        (hostSort === "mtime"
                          ? "text-primary-foreground"
                          : "text-foreground-muted"),
                    )}
                    style={
                      tokens
                        ? {
                            fontWeight: hostSort === "mtime" ? "600" : "500",
                            color: hostSort === "mtime" ? tokens.t1 : tokens.t2,
                          }
                        : undefined
                    }
                  >
                    最新优先
                  </AppText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: hostSort === "name" }}
                  onPress={() => handleHostSortChange("name")}
                  className={cn(
                    !tokens && "rounded-lg px-2.5 py-1.5",
                    !tokens && hostSort === "name" && "bg-primary",
                  )}
                  style={
                    tokens
                      ? {
                          borderRadius: 12,
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          backgroundColor: hostSort === "name" ? tokens.segOn : "transparent",
                        }
                      : undefined
                  }
                >
                  <AppText
                    textRole="micro"
                    className={cn(
                      "font-t3-medium",
                      !tokens &&
                        (hostSort === "name" ? "text-primary-foreground" : "text-foreground-muted"),
                    )}
                    style={
                      tokens
                        ? {
                            fontWeight: hostSort === "name" ? "600" : "500",
                            color: hostSort === "name" ? tokens.t1 : tokens.t2,
                          }
                        : undefined
                    }
                  >
                    按名称
                  </AppText>
                </Pressable>
              </View>
            </View>
          </View>

          {currentHost?.listError ? (
            <View style={tokens ? { paddingHorizontal: 16 } : undefined}>
              <Notice
                message={currentHost.listError}
                tone="danger"
                icon="exclamationmark.triangle"
              />
            </View>
          ) : null}

          {hostCurrentPath && !currentHost?.listError ? (
            <View
              className="flex-row items-center justify-between"
              style={
                tokens
                  ? { paddingHorizontal: 20, paddingTop: 2, paddingBottom: 4 }
                  : { paddingHorizontal: 4 }
              }
            >
              <AppText
                textRole="caption"
                className={cn("tabular-nums font-t3-medium", !tokens && "text-foreground-muted")}
                style={
                  tokens
                    ? [GLIMMER_TABULAR_NUM_STYLE, { fontSize: 13, color: tokens.t3 }]
                    : undefined
                }
              >
                共 {hostTotalCount} 项
                {hostTotalCount > visibleHostEntries.length
                  ? `（已加载 ${visibleHostEntries.length}）`
                  : ""}
                {hostSkippedCount > 0 ? `（跳过 ${hostSkippedCount} 个无权限项）` : ""}
              </AppText>
              {hostListLoading ? (
                <AppActivityIndicator
                  size="small"
                  color={tokens?.lampText}
                  colorClassName={tokens ? undefined : "accent-primary"}
                />
              ) : null}
            </View>
          ) : null}
        </>
      )}
    </View>
  );

  const hostFsEmptyElement =
    hostRootsLoading ||
    currentHost?.rootsError ||
    currentHost?.listError ? null : hostListLoading ? (
      <View className="items-center justify-center py-10">
        <AppActivityIndicator
          color={tokens?.lampText}
          colorClassName={tokens ? undefined : "accent-primary"}
        />
      </View>
    ) : hostCurrentPath.length > 0 ? (
      <View
        className={cn(
          "items-center gap-2 px-5 py-10",
          !tokens && "rounded-2xl border border-border-subtle bg-card",
        )}
        style={!tokens ? { borderWidth: StyleSheet.hairlineWidth } : undefined}
      >
        <SymbolView
          name="folder"
          size={24}
          tintColor={tokens?.t3}
          tintColorClassName={tokens ? undefined : "accent-icon-muted"}
        />
        <AppText
          textRole="footnote"
          className={cn("font-t3-semibold", !tokens && "text-foreground")}
          style={tokens ? { fontSize: 15, color: tokens.t1 } : undefined}
        >
          {hostSearchQuery ? "没有匹配的文件或文件夹" : "这个目录是空的"}
        </AppText>
      </View>
    ) : null;

  const dropboxHeaderElement = (
    <View className={cn("gap-3", !tokens && "pb-3")}>
      {sharedTopHeader}

      {/* Existing v1 Dropbox ("中转箱") */}
      <View
        className={cn("gap-3.5", !tokens && "rounded-2xl border border-border-subtle bg-card p-4")}
        style={
          tokens
            ? {
                paddingHorizontal: 20,
                paddingTop: 12,
                paddingBottom: 16,
                borderBottomWidth: 1,
                borderBottomColor: tokens.line,
              }
            : { borderWidth: StyleSheet.hairlineWidth }
        }
      >
        <View className="flex-row items-center justify-between gap-2">
          <AppText
            textRole="caption"
            className={cn("font-t3-semibold", !tokens && "text-foreground")}
            style={
              tokens
                ? { fontSize: 13, lineHeight: 18, fontWeight: "600", color: tokens.t2 }
                : undefined
            }
          >
            发送到电脑 / 其他设备
          </AppText>
          <AppText
            textRole="micro"
            className={cn("tabular-nums", !tokens && "text-foreground-tertiary")}
            style={
              tokens ? [GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, color: tokens.t3 }] : undefined
            }
          >
            上限 {formatFileTransferSize(maxFileBytes)} · 保留 {retentionDays} 天
          </AppText>
        </View>

        <View className="flex-row gap-2.5">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="直接拍照上传"
            disabled={transferBusy}
            onPress={() => void handleTakePhoto()}
            className={cn(
              "flex-1 items-center gap-1.5 px-2 py-2.5 active:opacity-70",
              !tokens && "rounded-xl border border-border-subtle bg-subtle",
              transferBusy && "opacity-55",
            )}
            style={tokens ? surface.panelStyle : { borderWidth: StyleSheet.hairlineWidth }}
          >
            <View
              className={cn(
                "h-8 w-8 shrink-0 items-center justify-center rounded-full",
                !tokens && "rounded-xl bg-primary",
              )}
              style={tokens ? surface.invertedButtonStyle : undefined}
            >
              <SymbolView
                name="camera"
                size={15}
                tintColor={tokens?.invInk}
                tintColorClassName={tokens ? undefined : "accent-primary-foreground"}
              />
            </View>
            <AppText
              textRole="footnote"
              numberOfLines={1}
              className={cn("font-t3-semibold", !tokens && "text-foreground")}
              style={tokens ? { fontSize: 13, fontWeight: "500", color: tokens.t1 } : undefined}
            >
              直接拍照
            </AppText>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="从相册选择照片或视频上传"
            disabled={transferBusy}
            onPress={() => void handlePickMedia()}
            className={cn(
              "flex-1 items-center gap-1.5 px-2 py-2.5 active:opacity-70",
              !tokens && "rounded-xl border border-border-subtle bg-subtle",
              transferBusy && "opacity-55",
            )}
            style={tokens ? surface.panelStyle : { borderWidth: StyleSheet.hairlineWidth }}
          >
            <View
              className={cn(
                "h-8 w-8 shrink-0 items-center justify-center rounded-full",
                !tokens && "rounded-xl bg-primary",
              )}
              style={tokens ? surface.invertedButtonStyle : undefined}
            >
              <SymbolView
                name="photo"
                size={15}
                tintColor={tokens?.invInk}
                tintColorClassName={tokens ? undefined : "accent-primary-foreground"}
              />
            </View>
            <AppText
              textRole="footnote"
              numberOfLines={1}
              className={cn("font-t3-semibold", !tokens && "text-foreground")}
              style={tokens ? { fontSize: 13, fontWeight: "500", color: tokens.t1 } : undefined}
            >
              选相册
            </AppText>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="选择任意文件上传"
            disabled={transferBusy}
            onPress={() => void handlePickDocuments()}
            className={cn(
              "flex-1 items-center gap-1.5 px-2 py-2.5 active:opacity-70",
              !tokens && "rounded-xl border border-border-subtle bg-subtle",
              transferBusy && "opacity-55",
            )}
            style={tokens ? surface.panelStyle : { borderWidth: StyleSheet.hairlineWidth }}
          >
            <View
              className={cn(
                "h-8 w-8 shrink-0 items-center justify-center rounded-full",
                !tokens && "rounded-xl bg-primary",
              )}
              style={tokens ? surface.invertedButtonStyle : undefined}
            >
              <SymbolView
                name="folder"
                size={15}
                tintColor={tokens?.invInk}
                tintColorClassName={tokens ? undefined : "accent-primary-foreground"}
              />
            </View>
            <AppText
              textRole="footnote"
              numberOfLines={1}
              className={cn("font-t3-semibold", !tokens && "text-foreground")}
              style={tokens ? { fontSize: 13, fontWeight: "500", color: tokens.t1 } : undefined}
            >
              选文件
            </AppText>
          </Pressable>
        </View>

        <View
          className={cn("gap-2.5 pt-3", !tokens && "border-t border-border-subtle")}
          style={
            tokens
              ? {
                  borderTopWidth: 1,
                  borderTopColor: tokens.line,
                }
              : undefined
          }
        >
          <View className="flex-row items-center justify-between gap-2">
            <AppText
              textRole="caption"
              className={cn("font-t3-medium", !tokens && "text-foreground-muted")}
              style={tokens ? { fontSize: 13, color: tokens.t2 } : undefined}
            >
              发文字 / 链接
            </AppText>
            <View className="flex-row items-center gap-2">
              {textDraft.length > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="清空文字输入"
                  disabled={sendingText}
                  onPress={() => setTextDraft("")}
                  hitSlop={8}
                  className="rounded-lg px-2 py-1 active:opacity-65"
                >
                  <AppText
                    textRole="micro"
                    className={cn("font-t3-medium", !tokens && "text-foreground-muted")}
                    style={tokens ? { color: tokens.t3 } : undefined}
                  >
                    清空
                  </AppText>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="从剪贴板粘贴文字"
                disabled={sendingText}
                onPress={() => void handlePasteText()}
                hitSlop={8}
                className={cn(
                  "flex-row items-center gap-1 rounded-full px-2.5 py-1 active:opacity-70",
                  !tokens && "rounded-lg bg-subtle",
                )}
                style={tokens ? surface.pillStyle : undefined}
              >
                <SymbolView
                  name="doc.on.doc"
                  size={12}
                  tintColor={tokens?.t2}
                  tintColorClassName={tokens ? undefined : "accent-primary"}
                />
                <AppText
                  textRole="micro"
                  className={cn("font-t3-medium", !tokens && "text-primary-text")}
                  style={tokens ? { color: tokens.t1 } : undefined}
                >
                  粘贴
                </AppText>
              </Pressable>
            </View>
          </View>

          <AppTextInput
            accessibilityLabel="文件互传文字输入框"
            value={textDraft}
            onChangeText={setTextDraft}
            placeholder="输入或粘贴文字、网址、验证码，跨端立即可见…"
            multiline
            textAlignVertical="top"
            editable={!sendingText}
            style={[{ minHeight: 74, maxHeight: 160, paddingTop: 10 }, surface.inputStyle]}
          />

          <View className="flex-row items-center justify-end">
            {tokens ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="发送文字"
                disabled={sendingText || textDraft.trim().length === 0}
                onPress={() => void handleSendText()}
                className={cn(
                  "flex-row items-center gap-1.5 rounded-full px-4 py-2 active:opacity-75",
                  (sendingText || textDraft.trim().length === 0) && "opacity-45",
                )}
                style={surface.invertedButtonStyle}
              >
                {sendingText ? (
                  <AppActivityIndicator size="small" color={tokens.invInk} />
                ) : (
                  <SymbolView name="arrow.up.circle" size={14} tintColor={tokens.invInk} />
                )}
                <AppText
                  style={{
                    fontSize: 13,
                    lineHeight: 18,
                    fontWeight: "600",
                    color: tokens.invInk,
                  }}
                >
                  发送文字
                </AppText>
              </Pressable>
            ) : (
              <Button
                label="发送文字"
                icon="arrow.up.circle"
                tone="primary"
                size="compact"
                loading={sendingText}
                disabled={sendingText || textDraft.trim().length === 0}
                onPress={() => void handleSendText()}
              />
            )}
          </View>
        </View>
      </View>

      {currentSync?.error ? (
        <View style={tokens ? { paddingHorizontal: 16 } : undefined}>
          <Notice message={currentSync.error} tone="danger" icon="exclamationmark.triangle" />
        </View>
      ) : null}

      <View
        className="flex-row items-center justify-between"
        style={
          tokens
            ? { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 4 }
            : { paddingHorizontal: 4 }
        }
      >
        <AppText
          textRole="caption"
          className={cn("font-t3-semibold", !tokens && "text-foreground-muted")}
          style={
            tokens
              ? [GLIMMER_TABULAR_NUM_STYLE, { fontSize: 13, fontWeight: "600", color: tokens.t2 }]
              : undefined
          }
        >
          最近互传（{items.length}）
        </AppText>
        <View className="flex-row items-center gap-2">
          {tokens ? (
            <GlimmerLampDot appearance={props.appearance} size="sm" />
          ) : (
            <View className="h-1.5 w-1.5 rounded-full bg-primary" />
          )}
          <AppText
            textRole="micro"
            className={cn(!tokens && "text-foreground-tertiary")}
            style={tokens ? { fontSize: 12, color: tokens.lampText } : undefined}
          >
            实时同步中
          </AppText>
        </View>
      </View>
    </View>
  );

  const dropboxEmptyElement = initialLoading ? (
    <View className="items-center justify-center py-10">
      <AppActivityIndicator
        color={tokens?.lampText}
        colorClassName={tokens ? undefined : "accent-primary"}
      />
    </View>
  ) : (
    <View
      className={cn(
        "items-center gap-2 px-5 py-10",
        !tokens && "rounded-2xl border border-border-subtle bg-card",
      )}
      style={!tokens ? { borderWidth: StyleSheet.hairlineWidth } : undefined}
    >
      <SymbolView
        name="arrow.left.arrow.right"
        size={24}
        tintColor={tokens?.t3}
        tintColorClassName={tokens ? undefined : "accent-icon-muted"}
      />
      <AppText
        textRole="footnote"
        className={cn("font-t3-semibold", !tokens && "text-foreground")}
        style={tokens ? { fontSize: 15, color: tokens.t1 } : undefined}
      >
        还没有互传记录
      </AppText>
      <AppText
        textRole="caption"
        className={cn("text-center leading-5", !tokens && "text-foreground-muted")}
        style={tokens ? { color: tokens.t3 } : undefined}
      >
        在上方选择文件、照片或发送文字，电脑和手机两端会实时同步显示。
      </AppText>
    </View>
  );

  const hostListExtraData = {
    activeDownloadHostPath,
    transferBusy,
    nowMs,
    isRainyWindow,
    appearance: props.appearance,
    count: visibleHostEntries.length,
  };

  const dropboxListExtraData = {
    connectionKey,
    copiedId,
    loadingTextId,
    activeDownloadItemId,
    deletingId,
    transferBusy,
    nowMs,
    isRainyWindow,
    appearance: props.appearance,
    count: visibleDropboxItems.length,
  };

  const downloadsListExtraData = {
    openingDownloadId,
    deletingDownloadId,
    downloadsActionBusy,
    nowMs,
    isRainyWindow,
    appearance: props.appearance,
    count: visibleDownloadedFiles.length,
  };

  const rainyHeaderTitleNode =
    isRainyWindow && props.onBack === undefined ? (
      <GlimmerHeaderTitle title="文件互传" appearance={props.appearance} fit />
    ) : undefined;

  return (
    <View
      collapsable={false}
      className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}
    >
      {isRainyWindow ? <RainyWindowBackground appearance={props.appearance} /> : null}

      <AppBar
        title="文件互传"
        titleContent={rainyHeaderTitleNode}
        iosTitleContent={rainyHeaderTitleNode}
        subtitle={isRainyWindow ? undefined : (props.environmentLabel ?? undefined)}
        onBack={props.onBack}
        hideBottomBorder
        refresh={
          canRefreshCurrentTab
            ? {
                accessibilityLabel:
                  activeTab === "downloads"
                    ? "刷新已下载列表"
                    : activeTab === "host-fs"
                      ? "刷新当前目录"
                      : "刷新互传列表",
                disabled: manualRefreshing || (activeTab === "downloads" && downloadsLoading),
                onPress: () => void refreshNow(),
              }
            : undefined
        }
        menus={
          isConnected && activeTab === "dropbox"
            ? [
                {
                  title: "清理记录",
                  icon: "ellipsis.circle",
                  items: [
                    {
                      id: "clear-expired",
                      title: "清理过期记录",
                      icon: "clock",
                      disabled: clearing,
                      onPress: () => handleClear("expired"),
                    },
                    {
                      id: "clear-all",
                      title: "清空全部互传",
                      icon: "trash",
                      destructive: true,
                      disabled: clearing || items.length === 0,
                      onPress: () => handleClear("all"),
                    },
                  ],
                },
              ]
            : undefined
        }
      />

      {displayFeedback ? (
        <View style={{ paddingHorizontal: 16, paddingTop: 6, paddingBottom: 6 }}>
          <Notice
            message={displayFeedback.message}
            tone={displayFeedback.tone}
            icon={
              displayFeedback.tone === "danger" ? "exclamationmark.triangle" : "checkmark.circle"
            }
            onDismiss={() => {
              setFeedback(null);
              clearFileTransferNotice(hostKey);
            }}
          />
        </View>
      ) : null}

      {activeTab === "downloads" ? (
        <LegendList
          key="downloads-list"
          renderScrollComponent={NativeScrollView}
          className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}
          contentInsetAdjustmentBehavior="automatic"
          contentInset={iosBottomContentInset}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          drawDistance={450}
          estimatedItemSize={152}
          data={downloadsLoaded ? visibleDownloadedFiles : []}
          extraData={downloadsListExtraData}
          keyExtractor={(file) => file.id}
          refreshControl={listRefreshControl}
          contentContainerStyle={listContentContainerStyle}
          ListHeaderComponent={downloadsHeaderElement}
          ListEmptyComponent={downloadsEmptyElement}
          ListFooterComponent={
            <TransferListPaginationFooter
              visibleCount={visibleDownloadedFiles.length}
              totalCount={filteredDownloadedFiles.length}
              hasMore={downloadsHasMore}
              loadingMore={false}
              isRainyWindow={isRainyWindow}
              surface={surface}
              onLoadMore={loadMoreDownloadedFiles}
            />
          }
          onEndReached={loadMoreDownloadedFiles}
          onEndReachedThreshold={0.4}
          renderItem={({ item: file, index }) => (
            <View className={cn(!isRainyWindow && "mb-2.5")}>
              <DownloadedFileCard
                file={file}
                isLast={index === visibleDownloadedFiles.length - 1}
                opening={openingDownloadId === file.id}
                deleting={deletingDownloadId === file.id}
                busy={downloadsActionBusy}
                nowMs={nowMs}
                isRainyWindow={isRainyWindow}
                surface={surface}
                onPreviewImage={(target) => {
                  void Haptics.selectionAsync();
                  setPreviewImage(target);
                }}
                onOpenOrShare={(target) => void handleOpenDownloadedFile(target)}
                onShare={(target) => void handleShareDownloadedFile(target)}
                onDelete={handleDeleteDownloadedFile}
              />
            </View>
          )}
        />
      ) : !isConnected ? (
        <ScreenScrollView
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}
          refreshControl={listRefreshControl}
          contentContainerStyle={{
            paddingHorizontal: isRainyWindow ? 0 : 16,
            paddingTop: isRainyWindow ? 2 : 10,
            paddingBottom: Math.max(insets.bottom + 28, (workspace?.bottomClearance ?? 0) + 24, 36),
            gap: 12,
          }}
        >
          {sharedTopHeader}
          <View
            className={cn(
              "items-center gap-3 px-5 py-10",
              !tokens && "rounded-2xl border border-border-subtle bg-card",
            )}
            style={!tokens ? { borderWidth: StyleSheet.hairlineWidth } : undefined}
          >
            <SymbolView
              name="wifi.slash"
              size={26}
              tintColor={tokens?.t3}
              tintColorClassName={tokens ? undefined : "accent-icon-muted"}
            />
            <AppText
              textRole="body"
              className={cn("font-t3-semibold text-base", !tokens && "text-foreground")}
              style={tokens ? { color: tokens.t1 } : undefined}
            >
              未连接到微光主机
            </AppText>
            <AppText
              textRole="caption"
              className={cn("text-center leading-5", !tokens && "text-foreground-muted")}
              style={tokens ? { color: tokens.t3 } : undefined}
            >
              请先连接电脑端微光服务，连接后即可浏览下载电脑文件或使用中转箱；本地已下载的文件仍可在「已下载」中离线查看。
            </AppText>
            {tokens ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync();
                  setActiveTab("downloads");
                  setFeedback(null);
                  void refreshDownloadedFilesNow();
                }}
                className="flex-row items-center gap-1.5 rounded-full px-4 py-2 active:opacity-75"
                style={surface.invertedButtonStyle}
              >
                <SymbolView name="tray.and.arrow.down" size={14} tintColor={tokens.invInk} />
                <AppText style={{ fontSize: 13, fontWeight: "600", color: tokens.invInk }}>
                  {downloadedFiles.length > 0
                    ? `查看已下载文件（${downloadedFiles.length}）`
                    : "前往「已下载」"}
                </AppText>
              </Pressable>
            ) : (
              <Button
                label={
                  downloadedFiles.length > 0
                    ? `查看已下载文件（${downloadedFiles.length}）`
                    : "前往「已下载」"
                }
                icon="tray.and.arrow.down"
                tone="secondary"
                size="compact"
                onPress={() => {
                  void Haptics.selectionAsync();
                  setActiveTab("downloads");
                  setFeedback(null);
                  void refreshDownloadedFilesNow();
                }}
              />
            )}
          </View>
        </ScreenScrollView>
      ) : activeTab === "host-fs" ? (
        <LegendList
          key="host-fs-list"
          renderScrollComponent={NativeScrollView}
          className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}
          contentInsetAdjustmentBehavior="automatic"
          contentInset={iosBottomContentInset}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          drawDistance={450}
          estimatedItemSize={68}
          data={
            hostRootsLoading || currentHost?.rootsError || currentHost?.listError
              ? []
              : visibleHostEntries
          }
          extraData={hostListExtraData}
          keyExtractor={(entry) => entry.path}
          refreshControl={listRefreshControl}
          contentContainerStyle={listContentContainerStyle}
          ListHeaderComponent={hostFsHeaderElement}
          ListEmptyComponent={hostFsEmptyElement}
          ListFooterComponent={
            <TransferListPaginationFooter
              visibleCount={visibleHostEntries.length}
              totalCount={hostTotalCount}
              hasMore={hostHasMore}
              loadingMore={hostLoadingMore}
              isRainyWindow={isRainyWindow}
              surface={surface}
              onLoadMore={loadMoreHostFsEntries}
            />
          }
          onEndReached={loadMoreHostFsEntries}
          onEndReachedThreshold={0.4}
          renderItem={({ item: entry, index }) => (
            <HostFsEntryRow
              entry={entry}
              isFirst={index === 0}
              isLast={index === visibleHostEntries.length - 1}
              downloading={activeDownloadHostPath === entry.path}
              transferBusy={transferBusy}
              nowMs={nowMs}
              isRainyWindow={isRainyWindow}
              surface={surface}
              onOpenFolder={(target) => navigateHostDirectory(target.path)}
              onDownloadFile={(target) => handleDownloadHostFileAndShare(target)}
            />
          )}
        />
      ) : (
        <LegendList
          key="dropbox-list"
          renderScrollComponent={NativeScrollView}
          className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}
          contentInsetAdjustmentBehavior="automatic"
          contentInset={iosBottomContentInset}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          drawDistance={450}
          estimatedItemSize={146}
          data={initialLoading ? [] : visibleDropboxItems}
          extraData={dropboxListExtraData}
          keyExtractor={(item) => item.id}
          refreshControl={listRefreshControl}
          contentContainerStyle={listContentContainerStyle}
          ListHeaderComponent={dropboxHeaderElement}
          ListEmptyComponent={dropboxEmptyElement}
          ListFooterComponent={
            <TransferListPaginationFooter
              visibleCount={visibleDropboxItems.length}
              totalCount={items.length}
              hasMore={dropboxHasMore}
              loadingMore={false}
              isRainyWindow={isRainyWindow}
              surface={surface}
              onLoadMore={loadMoreDropboxItems}
            />
          }
          onEndReached={loadMoreDropboxItems}
          onEndReachedThreshold={0.4}
          renderItem={({ item, index }) => (
            <View className={cn(!isRainyWindow && "mb-2.5")}>
              <TransferItemCard
                item={item}
                isLast={index === visibleDropboxItems.length - 1}
                connection={connection}
                connectionKey={connectionKey}
                copied={copiedId === item.id}
                loadingText={loadingTextId === item.id}
                downloading={activeDownloadItemId === item.id}
                deleting={deletingId === item.id}
                transferBusy={transferBusy}
                nowMs={nowMs}
                isRainyWindow={isRainyWindow}
                surface={surface}
                onCopyText={(entry) => void handleCopyText(entry)}
                onPreviewText={(entry) => void handlePreviewText(entry)}
                onDownloadFile={(entry) => handleDownloadAndShare(entry)}
                onDelete={handleDeleteItem}
              />
            </View>
          )}
        />
      )}

      <DownloadedImagePreviewModal
        file={previewImage}
        opening={previewImage !== null && openingDownloadId === previewImage.id}
        onClose={() => setPreviewImage(null)}
        onOpenOrShare={(target) => void handleOpenDownloadedFile(target)}
      />

      <TextContentPreviewModal
        item={previewTextItem}
        copied={previewTextItem !== null && copiedId === previewTextItem.id}
        surface={surface}
        onClose={() => setPreviewTextItem(null)}
        onCopy={(payload) => void handleCopyPreviewText(payload)}
      />
    </View>
  );
}
/* oxlint-enable t3code/no-untranslated-copy */
