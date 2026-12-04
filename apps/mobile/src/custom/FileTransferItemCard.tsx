import { useGT } from "gt-react-native";
import { Menu } from "../components/ui/Menu";
import { isAndroidApkFile } from "./fileTransferScreenPlatform";

import { Image } from "expo-image";
import { useState, useEffect } from "react";
import { View, Pressable } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import type { CustomServerConnection } from "./customHttp";
import {
  buildFileTransferImageSourceAsync,
  type FileTransferItem,
  formatFileTransferTime,
  formatFileTransferSourceLabel,
  formatFileTransferSize,
  formatFileTransferExpiry,
} from "./fileTransfer";
import {
  isSensitiveTransferText,
  maskTransferPreviewSnippet,
  summarizeTransferTextTitle,
} from "./fileTransferSensitiveText";
import { type SurfacePalette } from "./fileTransferScreenPresentation";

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

export function TransferItemCard(props: {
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
  const gt = useGT();
  const { item } = props;
  const text = item.kind === "text";
  const rawText = item.textContent ?? item.textPreview ?? item.name;
  const sensitive = text && isSensitiveTransferText(rawText);
  const titleText = text
    ? sensitive
      ? summarizeTransferTextTitle(rawText, item.name)
      : rawText
    : item.name;
  const maskedSnippet = sensitive ? maskTransferPreviewSnippet(rawText) : null;
  const metaLine = [
    formatFileTransferSourceLabel(item),
    formatFileTransferSize(item.sizeBytes),
    formatFileTransferTime(item.createdAt, props.nowMs),
    formatFileTransferExpiry(item.expiresAt, props.nowMs),
  ]
    .filter(Boolean)
    .join(" · ");
  const action = text
    ? props.copied
      ? gt("Copied")
      : gt("Copy")
    : props.downloading
      ? gt("Downloading…")
      : isAndroidApkFile(item.name)
        ? gt("Install")
        : gt("Download");
  const busy = text ? props.loadingText : props.transferBusy;
  return (
    <View className="flex-row items-center gap-2.5 border-b border-border bg-card px-3.5 py-3">
      {item.isImage ? (
        <TransferImageThumbnail
          connection={props.connection}
          connectionKey={props.connectionKey}
          itemId={item.id}
        />
      ) : (
        <SymbolView
          name={text ? "doc.on.doc" : "doc"}
          size={20}
          tintColorClassName="accent-icon-muted"
        />
      )}
      {text ? (
        <View className="min-w-0 flex-1 gap-0.5">
          {sensitive ? (
            <>
              <AppText numberOfLines={1} className="font-t3-medium text-base text-foreground">
                {titleText}
              </AppText>
              <AppText numberOfLines={2} className="font-mono text-xs text-foreground-muted">
                {maskedSnippet}
              </AppText>
            </>
          ) : (
            <AppText selectable numberOfLines={3} className="text-base text-foreground">
              {rawText}
            </AppText>
          )}
          <AppText numberOfLines={1} className="text-xs text-foreground-muted">
            {metaLine}
          </AppText>
        </View>
      ) : (
        <Pressable
          className="min-w-0 flex-1"
          accessibilityRole="button"
          disabled={props.deleting || busy}
          onPress={() => props.onDownloadFile(item)}
        >
          <AppText numberOfLines={1} className="text-base text-foreground">
            {item.name}
          </AppText>
          <AppText numberOfLines={1} className="text-xs text-foreground-muted">
            {metaLine}
          </AppText>
        </Pressable>
      )}
      <View className="shrink-0 flex-row items-center gap-1.5">
        {text ? (
          <Pressable
            accessibilityRole="button"
            disabled={props.deleting || busy}
            onPress={() => props.onPreviewText(item)}
            hitSlop={6}
            className="min-h-9 items-center justify-center rounded-full bg-subtle-strong px-2.5 py-1.5 active:opacity-75 disabled:opacity-50"
          >
            <AppText className="text-xs font-t3-medium text-foreground-secondary">
              {gt("Full text")}
            </AppText>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          disabled={props.deleting || busy}
          onPress={() => (text ? props.onCopyText(item) : props.onDownloadFile(item))}
          hitSlop={6}
          className="min-h-9 items-center justify-center rounded-full bg-inline-skill-background px-2.5 py-1.5 active:opacity-75 disabled:opacity-50"
        >
          <AppText className="text-sm text-primary-text">{action}</AppText>
        </Pressable>
      </View>
      <Menu
        actions={[{ id: "delete", title: gt("Delete"), attributes: { destructive: true } }]}
        onPressAction={({ nativeEvent }) => {
          if (nativeEvent.event === "delete") props.onDelete(item);
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("More actions")}
          disabled={props.deleting}
          hitSlop={6}
          className="min-h-11 min-w-9 items-center justify-center rounded-full active:opacity-65"
        >
          <SymbolView name="ellipsis" size={16} tintColorClassName="accent-icon-muted" />
        </Pressable>
      </Menu>
    </View>
  );
}
