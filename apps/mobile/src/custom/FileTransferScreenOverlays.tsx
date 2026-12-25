import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Modal, View, Pressable, StyleSheet, ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Notice } from "../components/ui/Notice";
import { GLIMMER_TABULAR_NUM_STYLE } from "../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import { type DownloadedMobileFile, formatDownloadedFileSourceLabel } from "./downloadedFiles";
import { formatFileTransferSize } from "./fileTransfer";
import { useFileTransferManagerSnapshotForHost } from "./fileTransferManager";
import {
  isSensitiveTransferText,
  maskSensitiveTransferText,
  summarizeTransferTextTitle,
} from "./fileTransferSensitiveText";
import { type TextPreviewPayload, type SurfacePalette } from "./fileTransferScreenPresentation";

export function DownloadedImagePreviewModal(props: {
  readonly file: DownloadedMobileFile | null;
  readonly opening: boolean;
  readonly onClose: () => void;
  readonly onOpenOrShare: (file: DownloadedMobileFile) => void;
}) {
  const gt = useGT();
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
            <AppText
              textRole="footnote"
              numberOfLines={1}
              ellipsizeMode="middle"
              className="font-t3-semibold text-white"
            >
              {file?.name ?? ""}
            </AppText>
            {file ? (
              <AppText textRole="micro" className="text-white/70" style={GLIMMER_TABULAR_NUM_STYLE}>
                {formatFileTransferSize(file.sizeBytes)} ·{" "}
                {formatDownloadedFileSourceLabel(file.source)}
              </AppText>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Close image preview")}
            onPress={props.onClose}
            hitSlop={10}
            className="items-center justify-center active:opacity-70"
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              backgroundColor: "rgba(255, 255, 255, 0.2)",
            }}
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
          <View className="flex-row flex-wrap items-center justify-center gap-3 px-4 pt-3">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Open or share {name}", { name: file.name })}
              disabled={props.opening}
              onPress={() => props.onOpenOrShare(file)}
              className="min-h-11 flex-row items-center gap-2 rounded-full bg-white px-5 py-2.5 active:opacity-80"
            >
              {props.opening ? (
                <AppActivityIndicator size="small" color="#111111" />
              ) : (
                <SymbolView name="square.and.arrow.up" size={15} tintColor="#111111" />
              )}
              <AppText textRole="footnote" className="font-t3-semibold text-black">
                {props.opening ? gt("Opening…") : gt("Open / Share")}
              </AppText>
            </Pressable>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

export function TextContentPreviewModal(props: {
  readonly item: TextPreviewPayload | null;
  readonly copied: boolean;
  readonly surface: SurfacePalette;
  readonly onClose: () => void;
  readonly onCopy: (item: TextPreviewPayload) => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const depthTokens = useGlimmerDepthTokens();
  const tokens = props.surface.tokens ?? depthTokens;
  const [revealedItemId, setRevealedItemId] = useState<string | null>(null);
  const item = props.item;
  if (item === null) return null;

  const sensitive = isSensitiveTransferText(item.content);
  const revealed = revealedItemId === item.id;
  const displayTitle = sensitive ? summarizeTransferTextTitle(item.content, item.name) : item.name;
  const displayContent =
    sensitive && !revealed ? maskSensitiveTransferText(item.content) : item.content;

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={props.onClose}
    >
      <View
        className="flex-1"
        style={{
          backgroundColor: tokens.bgCanvas,
          paddingTop: Math.max(insets.top, 16),
          paddingBottom: Math.max(insets.bottom, 16),
        }}
      >
        <View
          className="flex-row items-center justify-between gap-3 px-4 py-3"
          style={{
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: tokens.insetDividerColor,
          }}
        >
          <View className="min-w-0 flex-1 gap-0.5">
            <AppText
              textRole="body"
              numberOfLines={1}
              className="font-t3-semibold"
              style={{ color: tokens.t1 }}
            >
              {displayTitle}
            </AppText>
            <AppText textRole="micro" style={[GLIMMER_TABULAR_NUM_STYLE, { color: tokens.t3 }]}>
              {formatFileTransferSize(item.sizeBytes)} · {item.sourceLabel}
            </AppText>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Close text preview")}
            onPress={props.onClose}
            hitSlop={10}
            className="h-11 w-11 items-center justify-center rounded-full active:opacity-70"
            style={{
              backgroundColor: tokens.surfaceSubtle,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: tokens.hairline,
            }}
          >
            <SymbolView name="xmark" size={15} tintColor={tokens.t2} />
          </Pressable>
        </View>

        <ScrollView
          className="flex-1"
          contentContainerStyle={{ padding: 16, paddingBottom: 24 }}
          showsVerticalScrollIndicator
        >
          <AppText
            selectable={!sensitive || revealed}
            textRole="body"
            className="leading-6"
            style={{ color: tokens.t1 }}
          >
            {displayContent}
          </AppText>
        </ScrollView>

        <View
          className="flex-row flex-wrap items-center justify-end gap-2.5 px-4 pt-3"
          style={{
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: tokens.insetDividerColor,
          }}
        >
          {sensitive ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={revealed ? gt("Hide original text") : gt("Show original text")}
              onPress={() => setRevealedItemId(revealed ? null : item.id)}
              className="mr-auto min-h-11 flex-row items-center gap-1.5 rounded-full px-3.5 py-2 active:opacity-75"
              style={{
                backgroundColor: tokens.surfaceCard,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: tokens.hairline,
                borderCurve: "continuous",
              }}
            >
              <SymbolView name={revealed ? "eye.slash" : "eye"} size={14} tintColor={tokens.t2} />
              <AppText textRole="footnote" className="font-t3-medium" style={{ color: tokens.t1 }}>
                {revealed ? gt("Hide original text") : gt("Show original text")}
              </AppText>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={props.copied ? gt("Copied full text") : gt("Copy full text")}
            onPress={() => props.onCopy(item)}
            className="min-h-11 flex-row items-center gap-1.5 rounded-full px-4 py-2 active:opacity-80"
            style={{
              backgroundColor: props.copied ? tokens.surfaceSubtle : tokens.inv,
              borderWidth: props.copied ? StyleSheet.hairlineWidth : 0,
              borderColor: tokens.hairline,
              borderCurve: "continuous",
            }}
          >
            <SymbolView
              name={props.copied ? "checkmark" : "doc.on.doc"}
              size={14}
              tintColor={props.copied ? tokens.ok : tokens.invInk}
            />
            <AppText
              textRole="footnote"
              className="font-t3-semibold"
              style={{ color: props.copied ? tokens.t1 : tokens.invInk }}
            >
              {props.copied ? gt("Copied") : gt("Copy full text")}
            </AppText>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

export function ActiveTransferProgressCard(props: {
  readonly hostKey: string | null;
  readonly isRainyWindow: boolean;
  readonly appearance: MobileThemeAppearance;
  readonly surface: SurfacePalette;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const depthTokens = useGlimmerDepthTokens(props.appearance);
  const tokens = props.surface.tokens ?? depthTokens;
  const transferManager = useFileTransferManagerSnapshotForHost(props.hostKey);
  const activeTransfer = transferManager.activeTask;
  if (!activeTransfer) {
    return null;
  }
  const hasKnownTotal = Number.isFinite(activeTransfer.totalBytes) && activeTransfer.totalBytes > 0;
  const progressPercent =
    hasKnownTotal && activeTransfer.percent !== null && Number.isFinite(activeTransfer.percent)
      ? Math.max(0, Math.min(100, Math.round(activeTransfer.percent)))
      : null;
  const fillPercent =
    hasKnownTotal && activeTransfer.fraction !== null && Number.isFinite(activeTransfer.fraction)
      ? Math.max(0, Math.min(100, activeTransfer.fraction * 100))
      : progressPercent;

  return (
    <View
      style={{
        borderRadius: 16,
        borderCurve: "continuous",
        backgroundColor: tokens.surfaceCard,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: tokens.hairline,
        paddingHorizontal: 14,
        paddingVertical: 12,
        gap: 9,
      }}
    >
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: tokens.ok,
            }}
          />
          <AppText
            textRole="footnote"
            className="min-w-0 flex-1 font-t3-semibold"
            style={{ color: tokens.t1 }}
          >
            {activeTransfer.direction === "upload" ? gt("Uploading") : gt("Downloading")}
            {activeTransfer.batchIndex !== undefined && activeTransfer.batchTotal !== undefined
              ? ` (${activeTransfer.batchIndex}/${activeTransfer.batchTotal})`
              : ""}
            {transferManager.queuedCount > 0
              ? ` · ${gt("{count} queued", { count: transferManager.queuedCount })}`
              : ""}
          </AppText>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Cancel current transfer")}
          onPress={props.onCancel}
          hitSlop={8}
          className="min-h-8 justify-center rounded-full px-2.5 py-1 active:opacity-70"
          style={{
            backgroundColor: tokens.statusErrorBg,
            borderCurve: "continuous",
          }}
        >
          <AppText textRole="micro" className="font-t3-medium" style={{ color: tokens.bad }}>
            {gt("Cancel")}
          </AppText>
        </Pressable>
      </View>

      <AppText
        textRole="footnote"
        numberOfLines={1}
        ellipsizeMode="middle"
        style={{ color: tokens.t1 }}
      >
        {activeTransfer.fileName}
      </AppText>

      <View
        accessibilityRole="progressbar"
        accessibilityValue={
          progressPercent !== null ? { min: 0, max: 100, now: progressPercent } : undefined
        }
        style={{
          height: 3.5,
          borderRadius: 999,
          overflow: "hidden",
          backgroundColor: tokens.trackBg,
        }}
      >
        {fillPercent !== null ? (
          <View
            style={{
              height: "100%",
              borderRadius: 999,
              width: `${fillPercent}%`,
              backgroundColor: tokens.inv,
            }}
          />
        ) : null}
      </View>

      <View className="flex-row flex-wrap items-center justify-between gap-x-2">
        <AppText textRole="micro" style={[GLIMMER_TABULAR_NUM_STYLE, { color: tokens.t3 }]}>
          {formatFileTransferSize(activeTransfer.bytesTransferred)}
          {hasKnownTotal ? ` / ${formatFileTransferSize(activeTransfer.totalBytes)}` : ""}
        </AppText>
        <AppText
          textRole="micro"
          className="font-t3-semibold"
          style={[
            GLIMMER_TABULAR_NUM_STYLE,
            { color: progressPercent !== null ? tokens.t1 : tokens.t2 },
          ]}
        >
          {progressPercent !== null ? `${progressPercent}%` : gt("Transferring…")}
        </AppText>
      </View>
    </View>
  );
}

export function TransferListPaginationFooter(props: {
  readonly visibleCount: number;
  readonly totalCount: number;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly error?: string | null | undefined;
  readonly isRainyWindow: boolean;
  readonly surface: SurfacePalette;
  readonly onLoadMore: () => void;
}) {
  const gt = useGT();
  const depthTokens = useGlimmerDepthTokens();
  const tokens = props.surface.tokens ?? depthTokens;
  if (!props.hasMore && !props.loadingMore && !props.error) {
    return null;
  }
  return (
    <View className="items-center gap-2 pt-4">
      {props.error ? (
        <View className="self-stretch">
          <Notice message={props.error} tone="danger" icon="exclamationmark.triangle" />
        </View>
      ) : null}
      {props.loadingMore ? (
        <View className="flex-row items-center gap-2 py-2">
          <AppActivityIndicator size="small" color={tokens.t2} />
          <AppText textRole="caption" style={[GLIMMER_TABULAR_NUM_STYLE, { color: tokens.t3 }]}>
            {gt("Loading more…")}
          </AppText>
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.error ? gt("Retry") : gt("Load more files")}
          onPress={props.onLoadMore}
          className="min-h-10 flex-row items-center gap-1.5 rounded-full px-4 py-2 active:opacity-75"
          style={{
            backgroundColor: tokens.surfaceCard,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: tokens.hairline,
            borderCurve: "continuous",
          }}
        >
          <SymbolView
            name={props.error ? "arrow.clockwise" : "chevron.down"}
            size={12}
            tintColor={tokens.t2}
          />
          <AppText
            textRole="caption"
            className="font-t3-medium"
            style={[GLIMMER_TABULAR_NUM_STYLE, { color: tokens.t1 }]}
          >
            {props.error
              ? gt("Retry")
              : props.totalCount > props.visibleCount
                ? gt("Load more ({visible} / {total})", {
                    visible: props.visibleCount,
                    total: props.totalCount,
                  })
                : gt("Load more ({visible})", { visible: props.visibleCount })}
          </AppText>
        </Pressable>
      )}
    </View>
  );
}
