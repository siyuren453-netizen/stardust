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
  buildFileTransferImageSourceAsync,
  clearMobileFileTransferItems,
  deleteMobileFileTransferItem,
  downloadMobileFileTransferItem,
  formatFileTransferExpiry,
  formatFileTransferSize,
  formatFileTransferSourceLabel,
  formatFileTransferTime,
  listMobileFileTransferItems,
  resolveMobileSourceClient,
  sendMobileFileTransferText,
  uploadMobileFileTransferItem,
  waitForMobileFileTransferChange,
  type FileTransferItem,
  type FileTransferSourceClient,
  type MobileFileTransferProgress,
} from "./fileTransfer";

/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer screen intentionally renders concise Chinese UI copy */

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

  const [appActive, setAppActive] = useState(() => AppState.currentState === "active");
  const [syncState, setSyncState] = useState<SyncPayloadState | null>(null);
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
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestVersionRef = useRef(0);
  const manualRefreshRef = useRef<(() => Promise<void>) | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks AppState so /wait long-polling pauses in background and immediately syncs on foreground resume
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      setAppActive(nextState === "active");
    });
    return () => {
      subscription.remove();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears active transfer controller and copy-indicator timer on unmount
  useEffect(
    () => () => {
      activeTransferControllerRef.current?.abort();
      activeTransferControllerRef.current = null;
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    },
    [],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads transfer items and runs /wait long-polling while screen is focused and app is active, aborting on blur/background/unmount
  useEffect(() => {
    if (!isFocused || !appActive || !connection || !connectionKey) {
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
  }, [appActive, connection, connectionKey, isFocused]);

  const currentSync =
    syncState !== null && connectionKey !== null && syncState.connectionKey === connectionKey
      ? syncState
      : null;
  const items = currentSync?.items ?? [];
  const retentionDays = currentSync?.retentionDays ?? 7;
  const maxFileBytes = currentSync?.maxFileBytes ?? MOBILE_FILE_TRANSFER_MAX_BYTES;
  const initialLoading = connection !== null && currentSync === null;
  const isConnected = connection !== null;
  const transferBusy = activeTransfer !== null;

  const refreshNow = async () => {
    if (!connection || !connectionKey) return;
    setManualRefreshing(true);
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

  const uploadBatch = async (
    entries: ReadonlyArray<{
      readonly uri: string;
      readonly name: string;
      readonly mimeType?: string | undefined;
      readonly sizeBytes?: number | null | undefined;
    }>,
  ) => {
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
                accessibilityLabel: "刷新互传列表",
                disabled: manualRefreshing,
                onPress: () => void refreshNow(),
              }
            : undefined
        }
        menus={
          isConnected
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
          paddingTop: 12,
          paddingBottom: Math.max(insets.bottom + 28, 36),
          gap: 14,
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
              请先连接电脑端微光服务（支持局域网、Tailscale
              或中继连接），连接后即可秒传文件、照片和文字。
            </AppText>
          </View>
        ) : (
          <>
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
                  单文件上限 {formatFileTransferSize(maxFileBytes)} · 保留 {retentionDays} 天
                </AppText>
              </View>

              <View className="flex-row gap-2.5">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="选择任意文件上传"
                  disabled={transferBusy}
                  onPress={() => void handlePickDocuments()}
                  className={cn(
                    "flex-1 flex-row items-center gap-2.5 rounded-xl border border-border-subtle px-3 py-3 active:opacity-75",
                    !isRainyWindow && "bg-subtle",
                    transferBusy && "opacity-55",
                  )}
                  style={[{ borderWidth: StyleSheet.hairlineWidth }, surface.subtleStyle]}
                >
                  <View className="h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary">
                    <SymbolView
                      name="folder"
                      size={18}
                      tintColorClassName="accent-primary-foreground"
                    />
                  </View>
                  <View className="min-w-0 flex-1">
                    <AppText
                      textRole="footnote"
                      numberOfLines={1}
                      className="font-t3-semibold text-foreground"
                    >
                      选文件
                    </AppText>
                    <AppText textRole="micro" numberOfLines={1} className="text-foreground-muted">
                      文档 / 压缩包等
                    </AppText>
                  </View>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="从相册选择照片或视频上传"
                  disabled={transferBusy}
                  onPress={() => void handlePickMedia()}
                  className={cn(
                    "flex-1 flex-row items-center gap-2.5 rounded-xl border border-border-subtle px-3 py-3 active:opacity-75",
                    !isRainyWindow && "bg-subtle",
                    transferBusy && "opacity-55",
                  )}
                  style={[{ borderWidth: StyleSheet.hairlineWidth }, surface.subtleStyle]}
                >
                  <View className="h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary">
                    <SymbolView
                      name="photo"
                      size={18}
                      tintColorClassName="accent-primary-foreground"
                    />
                  </View>
                  <View className="min-w-0 flex-1">
                    <AppText
                      textRole="footnote"
                      numberOfLines={1}
                      className="font-t3-semibold text-foreground"
                    >
                      选相册
                    </AppText>
                    <AppText textRole="micro" numberOfLines={1} className="text-foreground-muted">
                      照片与原画视频
                    </AppText>
                  </View>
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
                        <AppText textRole="micro" className="font-t3-medium text-foreground-muted">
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
                      <SymbolView name="doc.on.doc" size={12} tintColorClassName="accent-primary" />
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
                  style={[{ minHeight: 74, maxHeight: 160, paddingTop: 10 }, surface.inputStyle]}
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

            {currentSync?.error ? (
              <Notice message={currentSync.error} tone="danger" icon="exclamationmark.triangle" />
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
      </ScreenScrollView>
    </View>
  );
}
/* oxlint-enable t3code/no-untranslated-copy */
