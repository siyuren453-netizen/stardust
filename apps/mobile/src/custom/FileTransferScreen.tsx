import type { EnvironmentId } from "@t3tools/contracts";
import { useIsFocused } from "@react-navigation/native";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { useEffect, useRef, useState } from "react";
import {
  AppState,
  Keyboard,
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
import { Notice } from "../components/ui/Notice";
import { RefreshControl } from "../components/ui/RefreshControl";
import { ScreenScrollView } from "../components/ui/ScreenScrollView";
import { cn } from "../lib/cn";
import { beginForegroundHandoff } from "../lib/foreground-handoff";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import { RainyWindowBackground } from "../features/threads/RainyWindowBackground";
import type { CustomServerConnection } from "./customHttp";
import {
  MOBILE_FILE_TRANSFER_DEFAULT_WAIT_TIMEOUT_MS,
  MOBILE_FILE_TRANSFER_MAX_BYTES,
  MOBILE_HOST_FS_MAX_UPLOAD_BYTES,
  buildFileTransferImageSourceAsync,
  clearMobileFileTransferItems,
  deleteMobileFileTransferItem,
  downloadMobileFileTransferItem,
  downloadMobileHostFsFile,
  fetchMobileHostFsRoots,
  formatFileTransferExpiry,
  formatFileTransferSize,
  formatFileTransferSourceLabel,
  formatFileTransferTime,
  formatHostFsModifiedTime,
  listMobileFileTransferItems,
  listMobileHostFsDirectory,
  resolveMobileSourceClient,
  sendMobileFileTransferText,
  uploadMobileFileTransferItem,
  uploadMobileHostFsFile,
  waitForMobileFileTransferChange,
  type FileTransferItem,
  type FileTransferSourceClient,
  type HostFsBreadcrumb,
  type HostFsEntry,
  type HostFsRoot,
  type HostFsSort,
  type MobileFileTransferProgress,
} from "./fileTransfer";

/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer screen intentionally renders concise Chinese UI copy */

const HOST_SEARCH_DEBOUNCE_MS = 220;

type ActiveTab = "host-fs" | "dropbox";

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

interface ActiveTransferState {
  readonly mode: "upload" | "download";
  readonly itemId?: string | undefined;
  readonly hostPath?: string | undefined;
  readonly fileName: string;
  readonly batchIndex?: number | undefined;
  readonly batchTotal?: number | undefined;
  readonly progress: MobileFileTransferProgress;
}

interface StatusBanner {
  readonly tone: "default" | "danger";
  readonly message: string;
}

interface SyncPayloadState {
  readonly connectionKey: string;
  readonly version: number;
  readonly retentionDays: number;
  readonly maxFileBytes: number;
  readonly items: ReadonlyArray<FileTransferItem>;
  readonly loaded: boolean;
  readonly error: string | null;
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
  readonly listLoading: boolean;
  readonly listError: string | null;
}

interface SurfacePalette {
  readonly cardStyle: ViewStyle | undefined;
  readonly subtleStyle: ViewStyle | undefined;
  readonly inputStyle: ViewStyle | undefined;
}

function resolveSurfacePalette(
  isRainyWindow: boolean,
  appearance: MobileThemeAppearance,
): SurfacePalette {
  if (!isRainyWindow) {
    return {
      cardStyle: undefined,
      subtleStyle: undefined,
      inputStyle: undefined,
    };
  }
  const isDark = appearance === "dark";
  return {
    cardStyle: {
      backgroundColor: isDark ? "#181B33D4" : "#F6F2EAD4",
      borderColor: isDark ? "rgba(165, 178, 225, 0.2)" : "rgba(120, 108, 92, 0.16)",
    },
    subtleStyle: {
      backgroundColor: isDark ? "#202444C4" : "#EFE8DBC8",
      borderColor: isDark ? "rgba(165, 178, 225, 0.16)" : "rgba(120, 108, 92, 0.14)",
    },
    inputStyle: {
      backgroundColor: isDark ? "#181B33C8" : "#F6F2EAC8",
      borderColor: isDark ? "rgba(165, 178, 225, 0.2)" : "rgba(120, 108, 92, 0.18)",
    },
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

function inferShareMimeType(fileName: string): string {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  switch (ext) {
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "pdf":
      return "application/pdf";
    case "txt":
    case "md":
    case "log":
      return "text/plain";
    case "zip":
      return "application/zip";
    case "mp4":
    case "m4v":
      return "video/mp4";
    case "mov":
      return "video/quicktime";
    case "mp3":
      return "audio/mpeg";
    default:
      return "application/octet-stream";
  }
}

function inferImagePickerFileName(uri: string, fallbackExt: string, index: number): string {
  const segment = uri.split("/").pop()?.split("?")[0]?.trim();
  if (segment && segment.includes(".")) return segment;
  return `media-${Date.now()}-${index + 1}.${fallbackExt}`;
}

interface PickedUploadEntry {
  readonly uri: string;
  readonly name: string;
  readonly mimeType?: string | undefined;
  readonly sizeBytes?: number | null | undefined;
}

async function pickTransferDocumentsAsync(): Promise<{
  readonly assets: ReadonlyArray<PickedUploadEntry>;
  readonly error: string | null;
}> {
  const endHandoff = beginForegroundHandoff();
  let assets: ReadonlyArray<PickedUploadEntry> = [];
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
      }));
    }
  } catch (cause) {
    error = cause instanceof Error ? cause.message : "打开文件选择器失败。";
  }
  endHandoff();
  return { assets, error };
}

async function takeTransferPhotoAsync(): Promise<{
  readonly assets: ReadonlyArray<PickedUploadEntry>;
  readonly error: string | null;
}> {
  const endHandoff = beginForegroundHandoff();
  let assets: ReadonlyArray<PickedUploadEntry> = [];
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
  readonly assets: ReadonlyArray<PickedUploadEntry>;
  readonly error: string | null;
}> {
  const endHandoff = beginForegroundHandoff();
  let assets: ReadonlyArray<PickedUploadEntry> = [];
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
  }
  endHandoff();
  return error;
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
  readonly connection: CustomServerConnection | null;
  readonly connectionKey: string | null;
  readonly copied: boolean;
  readonly downloading: boolean;
  readonly deleting: boolean;
  readonly transferBusy: boolean;
  readonly nowMs: number;
  readonly isRainyWindow: boolean;
  readonly surface: SurfacePalette;
  readonly onCopyText: (item: FileTransferItem) => void;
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

  return (
    <View
      className={cn(
        "gap-3 rounded-2xl border border-border-subtle p-3.5",
        !props.isRainyWindow && "bg-card",
      )}
      style={[{ borderWidth: StyleSheet.hairlineWidth }, props.surface.cardStyle]}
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
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={props.copied ? "已复制文字" : "一键复制文字"}
            onPress={() => props.onCopyText(item)}
            hitSlop={4}
            className={cn(
              "flex-row items-center gap-1.5 rounded-full px-3.5 py-1.5 active:opacity-75",
              props.copied ? "bg-subtle-strong" : "bg-primary",
            )}
          >
            <SymbolView
              name={props.copied ? "checkmark" : "doc.on.doc"}
              size={13}
              tintColorClassName={props.copied ? "accent-primary" : "accent-primary-foreground"}
            />
            <AppText
              textRole="micro"
              className={cn(
                "font-t3-semibold",
                props.copied ? "text-primary-text" : "text-primary-foreground",
              )}
            >
              {props.copied ? "已复制" : "一键复制"}
            </AppText>
          </Pressable>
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
  readonly isLast: boolean;
  readonly downloading: boolean;
  readonly transferBusy: boolean;
  readonly nowMs: number;
  readonly onOpenFolder: (entry: HostFsEntry) => void;
  readonly onDownloadFile: (entry: HostFsEntry) => void;
}) {
  const { entry } = props;
  const isDir = entry.kind === "directory";
  const modifiedLabel = formatHostFsModifiedTime(entry.mtimeMs, props.nowMs);
  const iconName = hostEntryIconName(entry);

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
        "flex-row items-center gap-3 px-3.5 py-3 active:opacity-70",
        !props.isLast && "border-b border-border-subtle",
        !isDir && props.transferBusy && !props.downloading && "opacity-55",
      )}
      style={!props.isLast ? { borderBottomWidth: StyleSheet.hairlineWidth } : undefined}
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

export function FileTransferScreen(props: FileTransferScreenProps) {
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const isRainyWindow = props.isRainyWindow === true;
  const surface = resolveSurfacePalette(isRainyWindow, props.appearance);
  const sourceClient = resolveMobileSourceClient(Platform.OS);

  const connection = props.connection;
  const connectionKey = connection
    ? `${connection.httpBaseUrl}\0${connection.authorizationHeader ?? connection.bearerToken ?? ""}`
    : null;

  const [activeTab, setActiveTab] = useState<ActiveTab>("host-fs");
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active");
  const [syncState, setSyncState] = useState<SyncPayloadState | null>(null);
  const [hostState, setHostState] = useState<HostFsState | null>(null);
  const [hostSort, setHostSort] = useState<HostFsSort>("mtime");
  const [hostSearchDraft, setHostSearchDraft] = useState("");
  const [hostSearchQuery, setHostSearchQuery] = useState("");
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [textDraft, setTextDraft] = useState("");
  const [sendingText, setSendingText] = useState(false);
  const [activeTransfer, setActiveTransfer] = useState<ActiveTransferState | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<StatusBanner | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const activeTransferControllerRef = useRef<AbortController | null>(null);
  const hostListControllerRef = useRef<AbortController | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestVersionRef = useRef(0);
  const manualRefreshRef = useRef<(() => Promise<void>) | null>(null);
  const hostPathRef = useRef("");
  const hostSortRef = useRef<HostFsSort>("mtime");
  const hostQueryRef = useRef("");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks AppState so /wait long-polling pauses in background and immediately syncs on foreground resume
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      setAppActive(nextState === "active");
    });
    return () => {
      subscription.remove();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears active transfer/list controllers and copy-indicator timer on unmount
  useEffect(
    () => () => {
      activeTransferControllerRef.current?.abort();
      activeTransferControllerRef.current = null;
      hostListControllerRef.current?.abort();
      hostListControllerRef.current = null;
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    },
    [],
  );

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
        listLoading: defaultPath.length > 0,
        listError: null,
      });

      if (!defaultPath) return;

      const listRes = await listMobileHostFsDirectory({
        connection,
        path: defaultPath,
        sort: hostSortRef.current,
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

      hostListControllerRef.current?.abort();
      const controller = new AbortController();
      hostListControllerRef.current = controller;

      setHostState((prev) =>
        prev && prev.connectionKey === connectionKey
          ? { ...prev, listLoading: true, listError: null }
          : prev,
      );

      void listMobileHostFsDirectory({
        connection,
        path: hostPathRef.current,
        q: trimmed,
        sort: hostSortRef.current,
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
                  listLoading: false,
                  listError: null,
                }
              : prev,
          );
        } else {
          setHostState((prev) =>
            prev && prev.connectionKey === connectionKey
              ? { ...prev, listLoading: false, listError: listRes.error }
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
    if (!isFocused || !appActive || !connection || !connectionKey || activeTab !== "dropbox") {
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
        latestVersionRef.current = result.version;
        setSyncState({
          connectionKey,
          version: result.version,
          retentionDays: result.retentionDays,
          maxFileBytes: result.maxFileBytes,
          items: result.items,
          loaded: true,
          error: null,
        });
        return true;
      }
      setSyncState((prev) => ({
        connectionKey,
        version: prev?.connectionKey === connectionKey ? prev.version : 0,
        retentionDays: prev?.connectionKey === connectionKey ? prev.retentionDays : 7,
        maxFileBytes:
          prev?.connectionKey === connectionKey
            ? prev.maxFileBytes
            : MOBILE_FILE_TRANSFER_MAX_BYTES,
        items: prev?.connectionKey === connectionKey ? prev.items : [],
        loaded: true,
        error: result.error,
      }));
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
        const waitResult = await waitForMobileFileTransferChange({
          connection,
          sinceVersion: latestVersionRef.current,
          timeoutMs: MOBILE_FILE_TRANSFER_DEFAULT_WAIT_TIMEOUT_MS,
          signal: loopController.signal,
        });
        if (cancelled || loopController.signal.aborted) break;

        if (waitResult.ok) {
          backoffMs = 2_000;
          if (waitResult.changed || waitResult.version !== latestVersionRef.current) {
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
  }, [activeTab, appActive, connection, connectionKey, isFocused]);

  const currentSync =
    syncState !== null && connectionKey !== null && syncState.connectionKey === connectionKey
      ? syncState
      : null;
  const currentHost =
    hostState !== null && connectionKey !== null && hostState.connectionKey === connectionKey
      ? hostState
      : null;

  const items = currentSync?.items ?? [];
  const retentionDays = currentSync?.retentionDays ?? 7;
  const maxFileBytes = currentSync?.maxFileBytes ?? MOBILE_FILE_TRANSFER_MAX_BYTES;
  const initialLoading = connection !== null && currentSync === null;
  const isConnected = connection !== null;
  const transferBusy = activeTransfer !== null;

  const loadHostDirectoryNow = async (
    targetPath: string,
    query: string,
    sort: HostFsSort,
  ): Promise<void> => {
    if (!connection || !connectionKey || !targetPath) return;
    hostListControllerRef.current?.abort();
    const controller = new AbortController();
    hostListControllerRef.current = controller;

    setHostState((prev) =>
      prev && prev.connectionKey === connectionKey
        ? { ...prev, currentPath: targetPath, listLoading: true, listError: null }
        : prev,
    );

    const listRes = await listMobileHostFsDirectory({
      connection,
      path: targetPath,
      q: query,
      sort,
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
              listLoading: false,
              listError: null,
            }
          : prev,
      );
    } else {
      setHostState((prev) =>
        prev && prev.connectionKey === connectionKey
          ? { ...prev, listLoading: false, listError: listRes.error }
          : prev,
      );
    }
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
    const rootsRes = await fetchMobileHostFsRoots({ connection });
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
        listLoading: false,
        listError: null,
      });
      return;
    }
    const targetPath = hostPathRef.current || rootsRes.defaultPath;
    hostPathRef.current = targetPath;
    setHostState((prev) => ({
      connectionKey,
      roots: rootsRes.roots,
      rootsLoaded: true,
      rootsError: null,
      currentPath: targetPath,
      parentPath: prev?.connectionKey === connectionKey ? prev.parentPath : null,
      breadcrumbs: prev?.connectionKey === connectionKey ? prev.breadcrumbs : [],
      entries: prev?.connectionKey === connectionKey ? prev.entries : [],
      totalCount: prev?.connectionKey === connectionKey ? prev.totalCount : 0,
      skippedCount: prev?.connectionKey === connectionKey ? prev.skippedCount : 0,
      listLoading: targetPath.length > 0,
      listError: null,
    }));
    if (targetPath) {
      await loadHostDirectoryNow(targetPath, hostQueryRef.current, hostSortRef.current);
    }
  };

  const refreshNow = async () => {
    if (!connection || !connectionKey) return;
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
    setNowMs(Date.now());
    if (result.ok) {
      latestVersionRef.current = result.version;
      setSyncState({
        connectionKey,
        version: result.version,
        retentionDays: result.retentionDays,
        maxFileBytes: result.maxFileBytes,
        items: result.items,
        loaded: true,
        error: null,
      });
    } else {
      setFeedback({ tone: "danger", message: result.error });
    }
    setManualRefreshing(false);
  };

  const applyAddedItem = (item: FileTransferItem, version: number) => {
    if (!connectionKey) return;
    latestVersionRef.current = Math.max(latestVersionRef.current, version);
    setNowMs(Date.now());
    setSyncState((prev) => {
      const baseItems = prev?.connectionKey === connectionKey ? prev.items : [];
      const deduped = [item, ...baseItems.filter((existing) => existing.id !== item.id)];
      return {
        connectionKey,
        version: Math.max(prev?.version ?? 0, version),
        retentionDays: prev?.retentionDays ?? retentionDays,
        maxFileBytes: prev?.maxFileBytes ?? maxFileBytes,
        items: deduped,
        loaded: true,
        error: null,
      };
    });
  };

  const uploadBatchToHostDir = async (entries: ReadonlyArray<PickedUploadEntry>) => {
    const targetDir = hostPathRef.current;
    if (!connection || !targetDir || entries.length === 0 || transferBusy) return;
    setFeedback(null);

    let successCount = 0;
    let lastSavedName = "";
    let lastRenamedFrom: string | undefined;
    let cancelledByUser = false;
    let lastError: string | null = null;

    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      if (!entry) continue;
      const controller = new AbortController();
      activeTransferControllerRef.current = controller;
      setActiveTransfer({
        mode: "upload",
        fileName: entry.name,
        batchIndex: entries.length > 1 ? index + 1 : undefined,
        batchTotal: entries.length > 1 ? entries.length : undefined,
        progress: {
          bytesTransferred: 0,
          totalBytes: entry.sizeBytes ?? 0,
          fraction: 0,
        },
      });

      const result = await uploadMobileHostFsFile({
        connection,
        dir: targetDir,
        fileUri: entry.uri,
        name: entry.name,
        sizeBytes: entry.sizeBytes,
        maxFileBytes: MOBILE_HOST_FS_MAX_UPLOAD_BYTES,
        signal: controller.signal,
        onProgress: (progress) => {
          setActiveTransfer((current) =>
            current && current.mode === "upload" ? { ...current, progress } : current,
          );
        },
      });

      if (activeTransferControllerRef.current === controller) {
        activeTransferControllerRef.current = null;
      }

      if (result.ok) {
        successCount += 1;
        lastSavedName = result.entry.name;
        lastRenamedFrom = result.renamedFrom;
      } else if (result.aborted) {
        cancelledByUser = true;
        break;
      } else {
        lastError = result.error;
      }
    }

    setActiveTransfer(null);

    if (successCount > 0 && hostPathRef.current === targetDir) {
      void loadHostDirectoryNow(targetDir, hostQueryRef.current, hostSortRef.current);
    }

    if (cancelledByUser) {
      setFeedback({
        tone: "default",
        message:
          successCount > 0 ? `已上传 ${successCount} 个文件，其余已取消。` : "已取消文件上传。",
      });
      return;
    }

    if (lastError !== null) {
      setFeedback({
        tone: "danger",
        message:
          successCount > 0
            ? `已成功上传 ${successCount} 个文件，部分失败：${lastError}`
            : lastError,
      });
      return;
    }

    if (successCount > 0) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setFeedback({
        tone: "default",
        message:
          successCount === 1
            ? lastRenamedFrom
              ? `已保存为「${lastSavedName}」（避免覆盖同名文件）。`
              : `已上传「${lastSavedName}」到当前目录。`
            : `已上传 ${successCount} 个文件到当前目录。`,
      });
    }
  };

  const handleHostUploadDocuments = async () => {
    if (!isConnected || transferBusy || !hostPathRef.current) return;
    Keyboard.dismiss();
    void Haptics.selectionAsync();
    const { assets, error } = await pickTransferDocumentsAsync();
    if (error) {
      setFeedback({ tone: "danger", message: error });
      return;
    }
    if (assets.length > 0) {
      await uploadBatchToHostDir(assets);
    }
  };

  const handleHostUploadMedia = async () => {
    if (!isConnected || transferBusy || !hostPathRef.current) return;
    Keyboard.dismiss();
    void Haptics.selectionAsync();
    const { assets, error } = await pickTransferMediaAsync();
    if (error) {
      setFeedback({ tone: "danger", message: error });
      return;
    }
    if (assets.length > 0) {
      await uploadBatchToHostDir(assets);
    }
  };

  const handleDownloadHostFileAndShare = async (entry: HostFsEntry) => {
    if (!connection || transferBusy || entry.kind !== "file") return;
    void Haptics.selectionAsync();
    setFeedback(null);

    const controller = new AbortController();
    activeTransferControllerRef.current = controller;
    setActiveTransfer({
      mode: "download",
      hostPath: entry.path,
      fileName: entry.name,
      progress: {
        bytesTransferred: 0,
        totalBytes: entry.size,
        fraction: 0,
      },
    });

    const result = await downloadMobileHostFsFile({
      connection,
      filePath: entry.path,
      fileName: entry.name,
      signal: controller.signal,
      onProgress: (progress) => {
        setActiveTransfer((current) =>
          current && current.mode === "download" && current.hostPath === entry.path
            ? { ...current, progress }
            : current,
        );
      },
    });

    if (activeTransferControllerRef.current === controller) {
      activeTransferControllerRef.current = null;
    }
    setActiveTransfer(null);

    if (!result.ok) {
      setFeedback({
        tone: result.aborted ? "default" : "danger",
        message: result.error,
      });
      return;
    }

    const shareError = await shareTransferLocalFileAsync({
      localUri: result.localUri,
      mimeType: inferShareMimeType(entry.name),
      dialogTitle: entry.name,
    });
    if (shareError) {
      setFeedback({ tone: "danger", message: shareError });
    }
  };

  const uploadBatch = async (entries: ReadonlyArray<PickedUploadEntry>) => {
    if (!connection || entries.length === 0 || transferBusy) return;
    setFeedback(null);
    let successCount = 0;
    let cancelledByUser = false;
    let lastError: string | null = null;

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index];
      if (!entry) continue;
      const controller = new AbortController();
      activeTransferControllerRef.current = controller;
      setActiveTransfer({
        mode: "upload",
        fileName: entry.name,
        batchIndex: entries.length > 1 ? index + 1 : undefined,
        batchTotal: entries.length > 1 ? entries.length : undefined,
        progress: {
          bytesTransferred: 0,
          totalBytes: entry.sizeBytes ?? 0,
          fraction: 0,
        },
      });

      const result = await uploadMobileFileTransferItem({
        connection,
        fileUri: entry.uri,
        name: entry.name,
        mimeType: entry.mimeType,
        sizeBytes: entry.sizeBytes,
        maxFileBytes,
        sourceClient,
        signal: controller.signal,
        onProgress: (progress) => {
          setActiveTransfer((current) =>
            current && current.mode === "upload" ? { ...current, progress } : current,
          );
        },
      });

      if (activeTransferControllerRef.current === controller) {
        activeTransferControllerRef.current = null;
      }

      if (result.ok) {
        successCount += 1;
        applyAddedItem(result.item, result.version);
      } else if (result.aborted) {
        cancelledByUser = true;
        break;
      } else {
        lastError = result.error;
      }
    }

    setActiveTransfer(null);

    if (cancelledByUser) {
      setFeedback({
        tone: "default",
        message:
          successCount > 0 ? `已上传 ${successCount} 个文件，其余已取消。` : "已取消文件上传。",
      });
      return;
    }

    if (lastError !== null) {
      setFeedback({
        tone: "danger",
        message:
          successCount > 0
            ? `已成功上传 ${successCount} 个文件，部分失败：${lastError}`
            : lastError,
      });
      return;
    }

    if (successCount > 0) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setFeedback({
        tone: "default",
        message:
          successCount === 1
            ? `已发送「${entries[0]?.name ?? "文件"}」。`
            : `已发送 ${successCount} 个文件。`,
      });
    }
  };

  const handlePickDocuments = async () => {
    if (!isConnected || transferBusy) return;
    Keyboard.dismiss();
    void Haptics.selectionAsync();
    const { assets, error } = await pickTransferDocumentsAsync();
    if (error) {
      setFeedback({ tone: "danger", message: error });
      return;
    }
    if (assets.length > 0) {
      await uploadBatch(assets);
    }
  };

  const handlePickMedia = async () => {
    if (!isConnected || transferBusy) return;
    Keyboard.dismiss();
    void Haptics.selectionAsync();
    const { assets, error } = await pickTransferMediaAsync();
    if (error) {
      setFeedback({ tone: "danger", message: error });
      return;
    }
    if (assets.length > 0) {
      await uploadBatch(assets);
    }
  };

  const handleTakePhoto = async () => {
    if (!isConnected || transferBusy) return;
    Keyboard.dismiss();
    void Haptics.selectionAsync();
    const { assets, error } = await takeTransferPhotoAsync();
    if (error) {
      setFeedback({ tone: "danger", message: error });
      return;
    }
    if (assets.length > 0) {
      await uploadBatch(assets);
    }
  };

  const handlePasteText = async () => {
    if (!isConnected || sendingText) return;
    const clipboard = await readClipboardTextSafely();
    if (!clipboard.ok) {
      setFeedback({ tone: "danger", message: "读取剪贴板失败，请手动粘贴。" });
      return;
    }
    if (clipboard.text.trim().length === 0) {
      setFeedback({ tone: "default", message: "剪贴板里还没有文字内容。" });
      return;
    }
    setTextDraft((prev) => (prev.length > 0 ? `${prev}\n${clipboard.text}` : clipboard.text));
    setFeedback(null);
    void Haptics.selectionAsync();
  };

  const handleSendText = async () => {
    if (!connection || sendingText) return;
    const trimmed = textDraft.trim();
    if (trimmed.length === 0) return;
    Keyboard.dismiss();
    setSendingText(true);
    setFeedback(null);

    const result = await sendMobileFileTransferText({
      connection,
      text: textDraft,
      sourceClient,
    });
    setSendingText(false);

    if (!result.ok) {
      setFeedback({ tone: "danger", message: result.error });
      return;
    }
    setTextDraft("");
    applyAddedItem(result.item, result.version);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setFeedback({ tone: "default", message: "文字已发送，已同步到其他设备。" });
  };

  const handleCopyText = async (item: FileTransferItem) => {
    const content = item.textContent ?? item.textPreview ?? item.name;
    const ok = await writeClipboardTextSafely(content);
    if (!ok) {
      setFeedback({ tone: "danger", message: "写入剪贴板失败，请重试。" });
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setCopiedId(item.id);
    if (copiedTimerRef.current !== null) {
      clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = setTimeout(() => {
      setCopiedId((current) => (current === item.id ? null : current));
      copiedTimerRef.current = null;
    }, 2_000);
  };

  const handleDownloadAndShare = async (item: FileTransferItem) => {
    if (!connection || transferBusy) return;
    void Haptics.selectionAsync();
    setFeedback(null);

    const controller = new AbortController();
    activeTransferControllerRef.current = controller;
    setActiveTransfer({
      mode: "download",
      itemId: item.id,
      fileName: item.name,
      progress: {
        bytesTransferred: 0,
        totalBytes: item.sizeBytes,
        fraction: 0,
      },
    });

    const result = await downloadMobileFileTransferItem({
      connection,
      item,
      signal: controller.signal,
      onProgress: (progress) => {
        setActiveTransfer((current) =>
          current && current.mode === "download" && current.itemId === item.id
            ? { ...current, progress }
            : current,
        );
      },
    });

    if (activeTransferControllerRef.current === controller) {
      activeTransferControllerRef.current = null;
    }
    setActiveTransfer(null);

    if (!result.ok) {
      setFeedback({
        tone: result.aborted ? "default" : "danger",
        message: result.error,
      });
      return;
    }

    const shareError = await shareTransferLocalFileAsync({
      localUri: result.localUri,
      mimeType: item.mimeType,
      dialogTitle: item.name,
    });
    if (shareError) {
      setFeedback({ tone: "danger", message: shareError });
    }
  };

  const handleCancelActiveTransfer = () => {
    void Haptics.selectionAsync();
    activeTransferControllerRef.current?.abort();
  };

  const handleDeleteItem = (item: FileTransferItem) => {
    if (!connection || deletingId !== null) return;
    void Haptics.selectionAsync();
    const executeDelete = async () => {
      setDeletingId(item.id);
      const result = await deleteMobileFileTransferItem({
        connection,
        id: item.id,
      });
      setDeletingId(null);
      if (!result.ok) {
        setFeedback({ tone: "danger", message: result.error });
        return;
      }
      latestVersionRef.current = Math.max(latestVersionRef.current, result.version);
      setSyncState((prev) =>
        prev && prev.connectionKey === connectionKey
          ? {
              ...prev,
              version: Math.max(prev.version, result.version),
              items: prev.items.filter((entry) => entry.id !== item.id),
            }
          : prev,
      );
      setFeedback({ tone: "default", message: `已删除「${item.name}」。` });
    };
    void executeDelete();
  };

  const handleClear = (scope: "expired" | "all") => {
    if (!connection || clearing) return;
    const executeClear = async () => {
      setClearing(true);
      const result = await clearMobileFileTransferItems({
        connection,
        scope,
      });
      setClearing(false);
      if (!result.ok) {
        setFeedback({ tone: "danger", message: result.error });
        return;
      }
      latestVersionRef.current = Math.max(latestVersionRef.current, result.version);
      await manualRefreshRef.current?.();
      setFeedback({
        tone: "default",
        message:
          scope === "all"
            ? `已清空 ${result.deletedCount} 条互传记录。`
            : result.deletedCount > 0
              ? `已清理 ${result.deletedCount} 条过期记录。`
              : "当前没有已过期的记录。",
      });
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

  const progressPercent =
    activeTransfer?.progress.fraction !== null && activeTransfer?.progress.fraction !== undefined
      ? Math.round(activeTransfer.progress.fraction * 100)
      : null;

  const hostRoots = currentHost?.roots ?? [];
  const hostCurrentPath = currentHost?.currentPath ?? "";
  const hostParentPath = currentHost?.parentPath ?? null;
  const hostBreadcrumbs = currentHost?.breadcrumbs ?? [];
  const hostEntries = currentHost?.entries ?? [];
  const hostTotalCount = currentHost?.totalCount ?? 0;
  const hostSkippedCount = currentHost?.skippedCount ?? 0;
  const hostRootsLoading = isConnected && currentHost === null;
  const hostListLoading = currentHost?.listLoading === true;
  const normalizedHostPath = hostCurrentPath ? normalizePathForCompare(hostCurrentPath) : "";

  return (
    <View
      collapsable={false}
      className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}
    >
      {isRainyWindow ? <RainyWindowBackground appearance={props.appearance} /> : null}

      <AppBar
        title="文件互传"
        subtitle={props.environmentLabel ?? undefined}
        onBack={props.onBack}
        hideBottomBorder
        refresh={
          isConnected
            ? {
                accessibilityLabel: activeTab === "host-fs" ? "刷新当前目录" : "刷新互传列表",
                disabled: manualRefreshing,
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

      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}
        refreshControl={
          <RefreshControl
            refreshing={manualRefreshing}
            onRefresh={() => void refreshNow()}
            enabled={isConnected}
          />
        }
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 10,
          paddingBottom: Math.max(insets.bottom + 28, 36),
          gap: 12,
        }}
      >
        {props.environments && props.environments.length > 1 && props.onSelectEnvironment ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="flex-row items-center gap-2 py-0.5"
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

        {!isConnected ? (
          <View
            className={cn(
              "items-center gap-2.5 rounded-2xl border border-border-subtle px-5 py-8",
              !isRainyWindow && "bg-card",
            )}
            style={[{ borderWidth: StyleSheet.hairlineWidth }, surface.cardStyle]}
          >
            <View className="h-12 w-12 items-center justify-center rounded-2xl bg-subtle">
              <SymbolView name="wifi.slash" size={24} tintColorClassName="accent-icon-muted" />
            </View>
            <AppText textRole="body" className="font-t3-semibold text-base text-foreground">
              未连接到微光主机
            </AppText>
            <AppText textRole="caption" className="text-center leading-5 text-foreground-muted">
              请先连接电脑端微光服务，连接后即可直接浏览下载电脑文件或使用中转箱。
            </AppText>
          </View>
        ) : (
          <>
            {/* Segmented two-tab switcher: 电脑文件 (default) | 中转箱 */}
            <View
              className={cn(
                "flex-row rounded-2xl border border-border-subtle p-1",
                !isRainyWindow && "bg-subtle",
              )}
              style={[{ borderWidth: StyleSheet.hairlineWidth }, surface.subtleStyle]}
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
                  "flex-1 flex-row items-center justify-center gap-1.5 rounded-xl py-2 active:opacity-80",
                  activeTab === "host-fs" && "bg-primary",
                )}
              >
                <SymbolView
                  name="internaldrive"
                  size={14}
                  tintColorClassName={
                    activeTab === "host-fs" ? "accent-primary-foreground" : "accent-icon-muted"
                  }
                />
                <AppText
                  textRole="footnote"
                  className={cn(
                    "font-t3-semibold",
                    activeTab === "host-fs" ? "text-primary-foreground" : "text-foreground-muted",
                  )}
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
                  "flex-1 flex-row items-center justify-center gap-1.5 rounded-xl py-2 active:opacity-80",
                  activeTab === "dropbox" && "bg-primary",
                )}
              >
                <SymbolView
                  name="arrow.left.arrow.right"
                  size={14}
                  tintColorClassName={
                    activeTab === "dropbox" ? "accent-primary-foreground" : "accent-icon-muted"
                  }
                />
                <AppText
                  textRole="footnote"
                  className={cn(
                    "font-t3-semibold",
                    activeTab === "dropbox" ? "text-primary-foreground" : "text-foreground-muted",
                  )}
                >
                  中转箱
                </AppText>
              </Pressable>
            </View>

            {/* Shared active transfer progress bar */}
            {activeTransfer ? (
              <View
                className={cn(
                  "gap-2.5 rounded-2xl border border-primary bg-card p-3.5",
                  isRainyWindow && "bg-transparent",
                )}
                style={[{ borderWidth: StyleSheet.hairlineWidth }, surface.cardStyle]}
              >
                <View className="flex-row items-center justify-between gap-2">
                  <View className="min-w-0 flex-1 flex-row items-center gap-2">
                    <SymbolView
                      name={
                        activeTransfer.mode === "upload"
                          ? "tray.and.arrow.up"
                          : "tray.and.arrow.down"
                      }
                      size={15}
                      tintColorClassName="accent-primary"
                    />
                    <AppText
                      textRole="footnote"
                      numberOfLines={1}
                      className="min-w-0 flex-1 font-t3-semibold text-foreground"
                    >
                      {activeTransfer.mode === "upload" ? "正在上传" : "正在下载"}
                      {activeTransfer.batchIndex !== undefined &&
                      activeTransfer.batchTotal !== undefined
                        ? ` (${activeTransfer.batchIndex}/${activeTransfer.batchTotal})`
                        : ""}
                      {" · "}
                      {activeTransfer.fileName}
                    </AppText>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="取消当前传输"
                    onPress={handleCancelActiveTransfer}
                    hitSlop={8}
                    className="rounded-full bg-subtle px-2.5 py-1 active:opacity-70"
                  >
                    <AppText textRole="micro" className="font-t3-medium text-danger-foreground">
                      取消
                    </AppText>
                  </Pressable>
                </View>

                <View className="h-2 overflow-hidden rounded-full bg-subtle">
                  <View
                    className="h-full rounded-full bg-primary"
                    style={{
                      width: `${progressPercent !== null ? Math.max(4, progressPercent) : 35}%`,
                    }}
                  />
                </View>

                <View className="flex-row items-center justify-between">
                  <AppText textRole="micro" className="tabular-nums text-foreground-muted">
                    {formatFileTransferSize(activeTransfer.progress.bytesTransferred)}
                    {activeTransfer.progress.totalBytes > 0
                      ? ` / ${formatFileTransferSize(activeTransfer.progress.totalBytes)}`
                      : ""}
                  </AppText>
                  <AppText
                    textRole="micro"
                    className="font-t3-semibold tabular-nums text-primary-text"
                  >
                    {progressPercent !== null ? `${progressPercent}%` : "传输中…"}
                  </AppText>
                </View>
              </View>
            ) : null}

            {feedback ? (
              <Notice
                message={feedback.message}
                tone={feedback.tone}
                icon={feedback.tone === "danger" ? "exclamationmark.triangle" : "checkmark.circle"}
                onDismiss={() => setFeedback(null)}
              />
            ) : null}

            {activeTab === "host-fs" ? (
              <>
                {/* Shortcut & drive chips */}
                {hostRootsLoading ? (
                  <View className="items-center justify-center py-8">
                    <AppActivityIndicator colorClassName="accent-primary" />
                  </View>
                ) : currentHost?.rootsError ? (
                  <Notice
                    message={currentHost.rootsError}
                    tone="danger"
                    icon="exclamationmark.triangle"
                  />
                ) : (
                  <>
                    {hostRoots.length > 0 ? (
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerClassName="flex-row items-center gap-2 py-0.5"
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
                        "gap-2.5 rounded-2xl border border-border-subtle p-3",
                        !isRainyWindow && "bg-card",
                      )}
                      style={[{ borderWidth: StyleSheet.hairlineWidth }, surface.cardStyle]}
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
                                    tintColorClassName="accent-icon-muted"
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
                                      isLast
                                        ? "font-t3-semibold text-foreground"
                                        : "text-foreground-muted",
                                    )}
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
                            "flex-row items-center gap-1.5 rounded-xl border border-border-subtle px-3 py-1.5 active:opacity-70",
                            !isRainyWindow && "bg-subtle",
                            (hostParentPath === null || hostListLoading) && "opacity-45",
                          )}
                          style={[{ borderWidth: StyleSheet.hairlineWidth }, surface.subtleStyle]}
                        >
                          <SymbolView
                            name="arrow.turn.left.up"
                            size={13}
                            tintColorClassName="accent-icon-muted"
                          />
                          <AppText textRole="micro" className="font-t3-medium text-foreground">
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
                              "flex-row items-center gap-1.5 rounded-xl bg-primary px-3 py-1.5 active:opacity-75",
                              (transferBusy || !hostCurrentPath) && "opacity-50",
                            )}
                          >
                            <SymbolView
                              name="tray.and.arrow.up"
                              size={13}
                              tintColorClassName="accent-primary-foreground"
                            />
                            <AppText
                              textRole="micro"
                              className="font-t3-semibold text-primary-foreground"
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
                              "flex-row items-center gap-1.5 rounded-xl border border-border-subtle px-2.5 py-1.5 active:opacity-70",
                              !isRainyWindow && "bg-subtle",
                              (transferBusy || !hostCurrentPath) && "opacity-50",
                            )}
                            style={[{ borderWidth: StyleSheet.hairlineWidth }, surface.subtleStyle]}
                          >
                            <SymbolView
                              name="photo"
                              size={13}
                              tintColorClassName="accent-primary"
                            />
                            <AppText textRole="micro" className="font-t3-medium text-primary-text">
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
                              tintColorClassName="accent-icon-muted"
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
                                  void loadHostDirectoryNow(
                                    hostPathRef.current,
                                    "",
                                    hostSortRef.current,
                                  );
                                }
                              }}
                              hitSlop={8}
                              className="absolute right-2 z-10 p-1"
                            >
                              <SymbolView
                                name="xmark.circle.fill"
                                size={15}
                                tintColorClassName="accent-icon-muted"
                              />
                            </Pressable>
                          ) : null}
                        </View>

                        <View
                          className={cn(
                            "flex-row rounded-xl border border-border-subtle p-0.5",
                            !isRainyWindow && "bg-subtle",
                          )}
                          style={[{ borderWidth: StyleSheet.hairlineWidth }, surface.subtleStyle]}
                        >
                          <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ selected: hostSort === "mtime" }}
                            onPress={() => handleHostSortChange("mtime")}
                            className={cn(
                              "rounded-lg px-2.5 py-1.5",
                              hostSort === "mtime" && "bg-primary",
                            )}
                          >
                            <AppText
                              textRole="micro"
                              className={cn(
                                "font-t3-medium",
                                hostSort === "mtime"
                                  ? "text-primary-foreground"
                                  : "text-foreground-muted",
                              )}
                            >
                              最新优先
                            </AppText>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ selected: hostSort === "name" }}
                            onPress={() => handleHostSortChange("name")}
                            className={cn(
                              "rounded-lg px-2.5 py-1.5",
                              hostSort === "name" && "bg-primary",
                            )}
                          >
                            <AppText
                              textRole="micro"
                              className={cn(
                                "font-t3-medium",
                                hostSort === "name"
                                  ? "text-primary-foreground"
                                  : "text-foreground-muted",
                              )}
                            >
                              按名称
                            </AppText>
                          </Pressable>
                        </View>
                      </View>
                    </View>

                    {currentHost?.listError ? (
                      <Notice
                        message={currentHost.listError}
                        tone="danger"
                        icon="exclamationmark.triangle"
                      />
                    ) : null}

                    {/* Entries list */}
                    <View className="gap-2">
                      {hostCurrentPath && !currentHost?.listError ? (
                        <View className="flex-row items-center justify-between px-1">
                          <AppText
                            textRole="caption"
                            className="tabular-nums font-t3-medium text-foreground-muted"
                          >
                            共 {hostTotalCount} 项
                            {hostSkippedCount > 0 ? `（跳过 ${hostSkippedCount} 个无权限项）` : ""}
                          </AppText>
                          {hostListLoading ? (
                            <AppActivityIndicator size="small" colorClassName="accent-primary" />
                          ) : null}
                        </View>
                      ) : null}

                      {hostListLoading && hostEntries.length === 0 ? (
                        <View className="items-center justify-center py-10">
                          <AppActivityIndicator colorClassName="accent-primary" />
                        </View>
                      ) : !currentHost?.listError &&
                        hostEntries.length === 0 &&
                        hostCurrentPath.length > 0 ? (
                        <View
                          className={cn(
                            "items-center gap-2 rounded-2xl border border-border-subtle px-5 py-9",
                            !isRainyWindow && "bg-card",
                          )}
                          style={[{ borderWidth: StyleSheet.hairlineWidth }, surface.cardStyle]}
                        >
                          <SymbolView
                            name="folder"
                            size={24}
                            tintColorClassName="accent-icon-muted"
                          />
                          <AppText textRole="footnote" className="font-t3-semibold text-foreground">
                            {hostSearchQuery ? "没有匹配的文件或文件夹" : "这个目录是空的"}
                          </AppText>
                        </View>
                      ) : hostEntries.length > 0 ? (
                        <View
                          className={cn(
                            "overflow-hidden rounded-2xl border border-border-subtle",
                            !isRainyWindow && "bg-card",
                          )}
                          style={[{ borderWidth: StyleSheet.hairlineWidth }, surface.cardStyle]}
                        >
                          {hostEntries.map((entry, index) => (
                            <HostFsEntryRow
                              key={entry.path}
                              entry={entry}
                              isLast={index === hostEntries.length - 1}
                              downloading={
                                activeTransfer?.mode === "download" &&
                                activeTransfer.hostPath === entry.path
                              }
                              transferBusy={transferBusy}
                              nowMs={nowMs}
                              onOpenFolder={(target) => navigateHostDirectory(target.path)}
                              onDownloadFile={(target) =>
                                void handleDownloadHostFileAndShare(target)
                              }
                            />
                          ))}
                        </View>
                      ) : null}
                    </View>
                  </>
                )}
              </>
            ) : (
              <>
                {/* Existing v1 Dropbox ("中转箱") */}
                <View
                  className={cn(
                    "gap-3.5 rounded-2xl border border-border-subtle p-4",
                    !isRainyWindow && "bg-card",
                  )}
                  style={[{ borderWidth: StyleSheet.hairlineWidth }, surface.cardStyle]}
                >
                  <View className="flex-row items-center justify-between gap-2">
                    <View className="flex-row items-center gap-1.5">
                      <SymbolView
                        name="tray.and.arrow.up"
                        size={14}
                        tintColorClassName="accent-primary"
                      />
                      <AppText textRole="caption" className="font-t3-semibold text-foreground">
                        发送到电脑 / 其他设备
                      </AppText>
                    </View>
                    <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
                      上限 {formatFileTransferSize(maxFileBytes)} · 保留 {retentionDays} 天
                    </AppText>
                  </View>

                  <View className="flex-row gap-2">
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="直接拍照上传"
                      disabled={transferBusy}
                      onPress={() => void handleTakePhoto()}
                      className={cn(
                        "flex-1 items-center gap-1.5 rounded-xl border border-border-subtle px-2 py-2.5 active:opacity-75",
                        !isRainyWindow && "bg-subtle",
                        transferBusy && "opacity-55",
                      )}
                      style={[{ borderWidth: StyleSheet.hairlineWidth }, surface.subtleStyle]}
                    >
                      <View className="h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary">
                        <SymbolView
                          name="camera"
                          size={16}
                          tintColorClassName="accent-primary-foreground"
                        />
                      </View>
                      <AppText
                        textRole="footnote"
                        numberOfLines={1}
                        className="font-t3-semibold text-foreground"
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
                        "flex-1 items-center gap-1.5 rounded-xl border border-border-subtle px-2 py-2.5 active:opacity-75",
                        !isRainyWindow && "bg-subtle",
                        transferBusy && "opacity-55",
                      )}
                      style={[{ borderWidth: StyleSheet.hairlineWidth }, surface.subtleStyle]}
                    >
                      <View className="h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary">
                        <SymbolView
                          name="photo"
                          size={16}
                          tintColorClassName="accent-primary-foreground"
                        />
                      </View>
                      <AppText
                        textRole="footnote"
                        numberOfLines={1}
                        className="font-t3-semibold text-foreground"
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
                        "flex-1 items-center gap-1.5 rounded-xl border border-border-subtle px-2 py-2.5 active:opacity-75",
                        !isRainyWindow && "bg-subtle",
                        transferBusy && "opacity-55",
                      )}
                      style={[{ borderWidth: StyleSheet.hairlineWidth }, surface.subtleStyle]}
                    >
                      <View className="h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary">
                        <SymbolView
                          name="folder"
                          size={16}
                          tintColorClassName="accent-primary-foreground"
                        />
                      </View>
                      <AppText
                        textRole="footnote"
                        numberOfLines={1}
                        className="font-t3-semibold text-foreground"
                      >
                        选文件
                      </AppText>
                    </Pressable>
                  </View>

                  <View className="gap-2.5 border-t border-border-subtle pt-3">
                    <View className="flex-row items-center justify-between gap-2">
                      <AppText textRole="caption" className="font-t3-medium text-foreground-muted">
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
                              className="font-t3-medium text-foreground-muted"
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
                          className="flex-row items-center gap-1 rounded-lg bg-subtle px-2.5 py-1 active:opacity-70"
                        >
                          <SymbolView
                            name="doc.on.doc"
                            size={12}
                            tintColorClassName="accent-primary"
                          />
                          <AppText textRole="micro" className="font-t3-medium text-primary-text">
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
                      style={[
                        { minHeight: 74, maxHeight: 160, paddingTop: 10 },
                        surface.inputStyle,
                      ]}
                    />

                    <View className="flex-row items-center justify-end">
                      <Button
                        label="发送文字"
                        icon="arrow.up.circle"
                        tone="primary"
                        size="compact"
                        loading={sendingText}
                        disabled={sendingText || textDraft.trim().length === 0}
                        onPress={() => void handleSendText()}
                      />
                    </View>
                  </View>
                </View>

                {currentSync?.error ? (
                  <Notice
                    message={currentSync.error}
                    tone="danger"
                    icon="exclamationmark.triangle"
                  />
                ) : null}

                <View className="gap-2.5">
                  <View className="flex-row items-center justify-between px-1">
                    <AppText textRole="caption" className="font-t3-semibold text-foreground-muted">
                      最近互传（{items.length}）
                    </AppText>
                    <View className="flex-row items-center gap-1.5">
                      <View className="h-1.5 w-1.5 rounded-full bg-primary" />
                      <AppText textRole="micro" className="text-foreground-tertiary">
                        实时同步中
                      </AppText>
                    </View>
                  </View>

                  {initialLoading ? (
                    <View className="items-center justify-center py-10">
                      <AppActivityIndicator colorClassName="accent-primary" />
                    </View>
                  ) : items.length === 0 ? (
                    <View
                      className={cn(
                        "items-center gap-2 rounded-2xl border border-border-subtle px-5 py-9",
                        !isRainyWindow && "bg-card",
                      )}
                      style={[{ borderWidth: StyleSheet.hairlineWidth }, surface.cardStyle]}
                    >
                      <View className="h-11 w-11 items-center justify-center rounded-2xl bg-subtle">
                        <SymbolView
                          name="arrow.left.arrow.right"
                          size={20}
                          tintColorClassName="accent-icon-muted"
                        />
                      </View>
                      <AppText textRole="footnote" className="font-t3-semibold text-foreground">
                        还没有互传记录
                      </AppText>
                      <AppText
                        textRole="caption"
                        className="text-center leading-5 text-foreground-muted"
                      >
                        在上方选择文件、照片或发送文字，电脑和手机两端会实时同步显示。
                      </AppText>
                    </View>
                  ) : (
                    <View className="gap-2.5">
                      {items.map((item) => (
                        <TransferItemCard
                          key={item.id}
                          item={item}
                          connection={connection}
                          connectionKey={connectionKey}
                          copied={copiedId === item.id}
                          downloading={
                            activeTransfer?.mode === "download" && activeTransfer.itemId === item.id
                          }
                          deleting={deletingId === item.id}
                          transferBusy={transferBusy}
                          nowMs={nowMs}
                          isRainyWindow={isRainyWindow}
                          surface={surface}
                          onCopyText={(entry) => void handleCopyText(entry)}
                          onDownloadFile={(entry) => void handleDownloadAndShare(entry)}
                          onDelete={handleDeleteItem}
                        />
                      ))}
                    </View>
                  )}
                </View>
              </>
            )}
          </>
        )}
      </ScreenScrollView>
    </View>
  );
}
/* oxlint-enable t3code/no-untranslated-copy */
