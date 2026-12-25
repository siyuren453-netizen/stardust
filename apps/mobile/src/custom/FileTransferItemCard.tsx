import { useGT } from "gt-react-native";
import { Menu } from "../components/ui/Menu";
import { isAndroidApkFile } from "./fileTransferScreenPlatform";

import { Image } from "expo-image";
import { useState, useEffect } from "react";
import { View, Pressable, StyleSheet } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { GLIMMER_TABULAR_NUM_STYLE, type GlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import type { CustomServerConnection } from "./customHttp";
import {
  buildFileTransferImageSourceAsync,
  type FileTransferItem,
  formatFileTransferTime,
  formatFileTransferSourceLabel,
  formatFileTransferSize,
  formatFileTransferExpiry,
} from "./fileTransfer";
import { isDropboxItemPreviewableMedia } from "./fileTransferScreenPresentation";
import { isSensitiveTransferText, summarizeTransferTextTitle } from "./fileTransferSensitiveText";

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

function FileKindIcon(props: { readonly item: FileTransferItem; readonly color: string }) {
  const name = props.item.name.toLowerCase();
  if (props.item.kind === "text") {
    return (
      <Svg width={18} height={18} viewBox="0 0 20 20" fill="none">
        <Path
          d="M4.5 6h11M4.5 10h11M4.5 14h7"
          stroke={props.color}
          strokeWidth={1.45}
          strokeLinecap="round"
        />
      </Svg>
    );
  }
  if (name.endsWith(".apk")) {
    return (
      <Svg width={18} height={18} viewBox="0 0 20 20" fill="none">
        <Rect
          x={5.2}
          y={2.4}
          width={9.6}
          height={15.2}
          rx={2}
          stroke={props.color}
          strokeWidth={1.45}
        />
        <Path
          d="M8.5 14.8h3M10 6.2v4.6m0 0-1.8-1.8M10 10.8l1.8-1.8"
          stroke={props.color}
          strokeWidth={1.45}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    );
  }
  if (
    name.endsWith(".ipa") ||
    name.endsWith(".dmg") ||
    name.endsWith(".exe") ||
    name.endsWith(".zip")
  ) {
    return (
      <Svg width={18} height={18} viewBox="0 0 20 20" fill="none">
        <Path
          d="M10 2.6 16.4 6.2v7.6L10 17.4 3.6 13.8V6.2L10 2.6Z"
          stroke={props.color}
          strokeWidth={1.45}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Path
          d="M3.6 6.2 10 9.8l6.4-3.6M10 9.8v7.6"
          stroke={props.color}
          strokeWidth={1.45}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    );
  }
  if (name.endsWith(".xlsx") || name.endsWith(".xls") || name.endsWith(".csv")) {
    return (
      <Svg width={18} height={18} viewBox="0 0 20 20" fill="none">
        <Rect x={3} y={3.5} width={14} height={13} rx={2} stroke={props.color} strokeWidth={1.45} />
        <Path
          d="M3 8h14M3 12.2h14M8.5 8v8.5"
          stroke={props.color}
          strokeWidth={1.45}
          strokeLinecap="round"
        />
      </Svg>
    );
  }
  if (
    name.endsWith(".conf") ||
    name.endsWith(".json") ||
    name.endsWith(".yaml") ||
    name.endsWith(".yml") ||
    name.endsWith(".ts") ||
    name.endsWith(".tsx") ||
    name.endsWith(".js")
  ) {
    return (
      <Svg width={18} height={18} viewBox="0 0 20 20" fill="none">
        <Path
          d="m7.2 6.4-3.4 3.6 3.4 3.6M12.8 6.4l3.4 3.6-3.4 3.6M11 4.8l-2 10.4"
          stroke={props.color}
          strokeWidth={1.45}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    );
  }
  return (
    <Svg width={18} height={18} viewBox="0 0 20 20" fill="none">
      <Path
        d="M5 2.8h6.5L15 6.3v10.9a1.2 1.2 0 0 1-1.2 1.2H5a1.2 1.2 0 0 1-1.2-1.2V4A1.2 1.2 0 0 1 5 2.8Z"
        stroke={props.color}
        strokeWidth={1.45}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M7 10.5h6M7 13.5h4.2"
        stroke={props.color}
        strokeWidth={1.45}
        strokeLinecap="round"
      />
    </Svg>
  );
}

function classifyFileKindLabel(
  item: FileTransferItem,
  gt: ReturnType<typeof useGT>,
): string | null {
  if (item.kind === "text") return null;
  const name = item.name.toLowerCase();
  if (name.endsWith(".apk")) return gt("Android package");
  if (name.endsWith(".ipa")) return gt("iOS package");
  if (name.endsWith(".xlsx") || name.endsWith(".xls") || name.endsWith(".csv")) {
    return gt("Spreadsheet");
  }
  if (name.endsWith(".docx") || name.endsWith(".doc") || name.endsWith(".pdf")) {
    return gt("Document");
  }
  if (
    name.endsWith(".conf") ||
    name.endsWith(".json") ||
    name.endsWith(".yaml") ||
    name.endsWith(".yml")
  ) {
    return gt("Config");
  }
  if (item.isImage) return gt("Image");
  return gt("File");
}

export function TransferItemCard(props: {
  readonly item: FileTransferItem;
  readonly isFirst?: boolean;
  readonly isLast?: boolean;
  readonly connection: CustomServerConnection | null;
  readonly connectionKey: string | null;
  readonly copied: boolean;
  readonly loadingText: boolean;
  readonly previewing?: boolean;
  readonly downloading: boolean;
  readonly deleting: boolean;
  readonly transferBusy: boolean;
  readonly selectionMode?: boolean;
  readonly selected?: boolean;
  readonly nowMs: number;
  readonly tokens: GlimmerDepthTokens;
  readonly onCopyText: (item: FileTransferItem) => void;
  readonly onPreviewText: (item: FileTransferItem) => void;
  readonly onPreviewMedia?: (item: FileTransferItem) => void;
  readonly onDownloadFile: (item: FileTransferItem) => void;
  readonly onDelete: (item: FileTransferItem) => void;
  readonly onToggleSelect?: (item: FileTransferItem) => void;
  readonly onEnterSelectionMode?: (item: FileTransferItem) => void;
}) {
  const gt = useGT();
  const { tokens } = props;
  const { item } = props;
  const text = item.kind === "text";
  const previewableMedia = isDropboxItemPreviewableMedia(item) !== null;
  const rawText = item.textContent ?? item.textPreview ?? item.name;
  const sensitive = text && isSensitiveTransferText(rawText);
  const titleText = text
    ? sensitive
      ? summarizeTransferTextTitle(rawText, item.name)
      : rawText.replace(/\s+/g, " ").trim()
    : item.name;
  const kindLabel = classifyFileKindLabel(item, gt);
  const expiresMs = item.expiresAt
    ? Date.parse(item.expiresAt) - props.nowMs
    : Number.POSITIVE_INFINITY;
  const expiringSoon = Number.isFinite(expiresMs) && expiresMs > 0 && expiresMs <= 24 * 3_600_000;
  const expiryText = expiringSoon ? formatFileTransferExpiry(item.expiresAt, props.nowMs) : null;
  const textLengthLabel = text
    ? gt("{count} chars", { count: (item.textContent ?? item.textPreview ?? "").length })
    : null;
  const baseMetaParts = text
    ? [
        textLengthLabel,
        ...(expiringSoon ? [] : [formatFileTransferTime(item.createdAt, props.nowMs)]),
      ]
    : [
        kindLabel,
        formatFileTransferSize(item.sizeBytes),
        formatFileTransferTime(item.createdAt, props.nowMs) || formatFileTransferSourceLabel(item),
      ];
  const baseMeta = baseMetaParts.filter(Boolean).join(" · ");

  const action = text
    ? props.loadingText
      ? gt("Loading…")
      : props.copied
        ? gt("Copied")
        : gt("Copy")
    : props.downloading
      ? gt("Saving…")
      : isAndroidApkFile(item.name)
        ? gt("Install")
        : gt("Save");
  const rowBusy = text ? props.loadingText : props.previewing === true;
  const actionBusy = text ? props.loadingText : props.downloading;

  const handleRowPress = () => {
    if (props.selectionMode) {
      props.onToggleSelect?.(item);
      return;
    }
    if (text) {
      props.onPreviewText(item);
      return;
    }
    if (previewableMedia && props.onPreviewMedia) {
      props.onPreviewMedia(item);
      return;
    }
    props.onDownloadFile(item);
  };

  return (
    <View
      style={{
        backgroundColor: props.selected ? tokens.selectedBg : tokens.surfaceCard,
        paddingHorizontal: 14,
        borderTopLeftRadius: props.isFirst ? 16 : 0,
        borderTopRightRadius: props.isFirst ? 16 : 0,
        borderBottomLeftRadius: props.isLast ? 16 : 0,
        borderBottomRightRadius: props.isLast ? 16 : 0,
        borderCurve: "continuous",
        borderLeftWidth: StyleSheet.hairlineWidth,
        borderRightWidth: StyleSheet.hairlineWidth,
        borderTopWidth: props.isFirst ? StyleSheet.hairlineWidth : 0,
        borderBottomWidth: props.isLast ? StyleSheet.hairlineWidth : 0,
        borderColor: tokens.hairline,
      }}
    >
      <View
        style={{
          minHeight: 58,
          paddingVertical: 10,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          borderTopWidth: props.isFirst ? 0 : StyleSheet.hairlineWidth,
          borderTopColor: tokens.insetDividerColor,
        }}
      >
        <Menu
          shouldOpenOnLongPress={!props.selectionMode}
          style={{ flex: 1, minWidth: 0 }}
          actions={[
            ...(text ? [{ id: "preview", title: gt("Full text") }] : []),
            ...(previewableMedia && props.onPreviewMedia
              ? [{ id: "preview-media", title: gt("Preview") }]
              : []),
            ...(props.onEnterSelectionMode ? [{ id: "select", title: gt("Select") }] : []),
            { id: "delete", title: gt("Delete"), attributes: { destructive: true } },
          ]}
          onPressAction={({ nativeEvent }) => {
            if (nativeEvent.event === "preview") props.onPreviewText(item);
            if (nativeEvent.event === "preview-media") props.onPreviewMedia?.(item);
            if (nativeEvent.event === "select") props.onEnterSelectionMode?.(item);
            if (nativeEvent.event === "delete") props.onDelete(item);
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityState={props.selectionMode ? { selected: props.selected } : undefined}
            disabled={props.deleting || rowBusy}
            onPress={handleRowPress}
            style={{
              minHeight: 44,
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              minWidth: 0,
            }}
          >
            {props.selectionMode ? (
              <SymbolView
                name={props.selected ? "checkmark.circle.fill" : "circle"}
                size={20}
                tintColor={props.selected ? tokens.inv : tokens.t3}
              />
            ) : null}
            {props.previewing ? (
              <View
                style={{
                  width: item.isImage ? 48 : 36,
                  height: item.isImage ? 48 : 36,
                  borderRadius: item.isImage ? 11 : 10,
                  borderCurve: "continuous",
                  backgroundColor: tokens.surfaceSubtle,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: tokens.hairline,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <AppActivityIndicator size="small" color={tokens.t2} />
              </View>
            ) : item.isImage ? (
              <TransferImageThumbnail
                connection={props.connection}
                connectionKey={props.connectionKey}
                itemId={item.id}
              />
            ) : (
              <View
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 10,
                  borderCurve: "continuous",
                  backgroundColor: tokens.surfaceSubtle,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: tokens.hairline,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <FileKindIcon item={item} color={tokens.t2} />
              </View>
            )}
            <View style={{ flex: 1, minWidth: 0, gap: 2.5 }}>
              <AppText
                numberOfLines={text ? 2 : 1}
                ellipsizeMode={text ? "tail" : "middle"}
                style={{
                  fontSize: 15,
                  fontWeight: "500",
                  color: tokens.t1,
                  lineHeight: 20,
                  letterSpacing: -0.15,
                }}
              >
                {titleText}
              </AppText>
              <View
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  alignItems: "center",
                  columnGap: 6,
                }}
              >
                <AppText
                  style={[
                    GLIMMER_TABULAR_NUM_STYLE,
                    { fontSize: 12, color: tokens.t3, flexShrink: 1 },
                  ]}
                >
                  {baseMeta}
                </AppText>
                {expiryText ? (
                  <AppText
                    style={[
                      GLIMMER_TABULAR_NUM_STYLE,
                      { fontSize: 12, fontWeight: "500", color: tokens.paceOverText },
                    ]}
                  >
                    {expiryText}
                  </AppText>
                ) : null}
              </View>
            </View>
          </Pressable>
        </Menu>

        {!props.selectionMode ? (
          <Pressable
            accessibilityRole="button"
            disabled={props.deleting || actionBusy}
            accessibilityState={{
              disabled: props.deleting || actionBusy,
              busy: props.loadingText || props.downloading,
            }}
            onPress={() => (text ? props.onCopyText(item) : props.onDownloadFile(item))}
            hitSlop={6}
            style={({ pressed }) => ({
              minHeight: 34,
              paddingHorizontal: 12,
              borderRadius: 9999,
              borderCurve: "continuous",
              backgroundColor: props.copied ? tokens.selectedBg : tokens.surfaceSubtle,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: tokens.hairline,
              alignItems: "center",
              justifyContent: "center",
              maxWidth: "40%",
              opacity:
                (props.deleting || actionBusy) && !props.downloading && !props.loadingText
                  ? 0.5
                  : pressed
                    ? 0.72
                    : 1,
            })}
          >
            <AppText
              style={{
                fontSize: 13,
                fontWeight: "600",
                color: tokens.t1,
                textAlign: "center",
              }}
            >
              {action}
            </AppText>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
