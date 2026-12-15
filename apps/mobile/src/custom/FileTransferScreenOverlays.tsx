/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer screen intentionally renders concise Chinese UI copy */

import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Modal, View, Pressable, StyleSheet, ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Notice } from "../components/ui/Notice";
import { GlimmerLampDot } from "../components/ui/GlimmerLampDot";
import { cn } from "../lib/cn";
import { GLIMMER_TABULAR_NUM_STYLE } from "../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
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
          <View className="flex-row flex-wrap items-center justify-center gap-3 px-4 pt-3">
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

export function TextContentPreviewModal(props: {
  readonly item: TextPreviewPayload | null;
  readonly copied: boolean;
  readonly surface: SurfacePalette;
  readonly onClose: () => void;
  readonly onCopy: (item: TextPreviewPayload) => void;
}) {
  const insets = useSafeAreaInsets();
  const [revealedItemId, setRevealedItemId] = useState<string | null>(null);
  const item = props.item;
  const tokens = props.surface.tokens;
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
              {displayTitle}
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
              selectable={!sensitive || revealed}
              textRole="body"
              className={cn("leading-6", !tokens && "text-foreground")}
              style={tokens ? { color: tokens.t1 } : undefined}
            >
              {displayContent}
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
            {sensitive ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={revealed ? "隐藏原文" : "显示原文"}
                onPress={() => setRevealedItemId(revealed ? null : item.id)}
                className={cn(
                  "mr-auto flex-row items-center gap-1.5 rounded-full px-3.5 py-2 active:opacity-75",
                  !tokens && "bg-subtle",
                )}
                style={tokens ? props.surface.pillStyle : undefined}
              >
                <SymbolView
                  name={revealed ? "eye.slash" : "eye"}
                  size={14}
                  tintColor={tokens?.t2}
                  tintColorClassName={tokens ? undefined : "accent-icon-muted"}
                />
                <AppText
                  textRole="footnote"
                  className={cn("font-t3-medium", !tokens && "text-foreground")}
                  style={tokens ? { color: tokens.t1 } : undefined}
                >
                  {revealed ? "隐藏原文" : "显示原文"}
                </AppText>
              </Pressable>
            ) : null}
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

export function ActiveTransferProgressCard(props: {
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
  const progressPercent =
    activeTransfer.totalBytes === 0 && activeTransfer.bytesTransferred === 0
      ? null
      : activeTransfer.percent;
  const tokens = props.surface.tokens;

  return (
    <View
      className={cn(
        "gap-2.5 p-3.5",
        !props.isRainyWindow && "rounded-2xl border border-primary bg-card",
      )}
      style={tokens ? props.surface.panelStyle : { borderWidth: StyleSheet.hairlineWidth }}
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
            className={cn("min-w-0 flex-1 font-t3-semibold", !tokens && "text-foreground")}
            style={tokens ? { color: tokens.t1 } : undefined}
          >
            {activeTransfer.direction === "upload" ? "正在上传" : "正在下载"}
            {activeTransfer.batchIndex !== undefined && activeTransfer.batchTotal !== undefined
              ? ` (${activeTransfer.batchIndex}/${activeTransfer.batchTotal})`
              : ""}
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

      <AppText
        textRole="footnote"
        numberOfLines={1}
        ellipsizeMode="middle"
        className={cn(!tokens && "text-foreground")}
        style={tokens ? { color: tokens.t1 } : undefined}
      >
        {activeTransfer.fileName}
      </AppText>

      {progressPercent !== null ? (
        <View
          accessibilityRole="progressbar"
          accessibilityValue={{ min: 0, max: 100, now: progressPercent }}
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
              width: `${(activeTransfer.fraction ?? 0) * 100}%`,
              ...(tokens ? { backgroundColor: tokens.t1, opacity: 0.86 } : null),
            }}
          />
        </View>
      ) : null}

      <View className="flex-row flex-wrap items-center justify-between gap-x-2">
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
  if (!props.hasMore && !props.loadingMore && !props.error) {
    return null;
  }
  const tokens = props.surface.tokens;
  return (
    <View className="items-center gap-2 pt-4">
      {props.error ? (
        <View className="self-stretch">
          <Notice message={props.error} tone="danger" icon="exclamationmark.triangle" />
        </View>
      ) : null}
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
          accessibilityLabel={props.error ? gt("Retry") : "加载更多文件"}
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
            name={props.error ? "arrow.clockwise" : "chevron.down"}
            size={12}
            tintColor={tokens?.t2}
            tintColorClassName={tokens ? undefined : "accent-primary"}
          />
          <AppText
            textRole="caption"
            className={cn("font-t3-medium tabular-nums", !tokens && "text-primary-text")}
            style={tokens ? [GLIMMER_TABULAR_NUM_STYLE, { color: tokens.t1 }] : undefined}
          >
            {props.error ? (
              gt("Retry")
            ) : (
              <>
                加载更多（已显示 {props.visibleCount}
                {props.totalCount > props.visibleCount ? ` / ${props.totalCount}` : ""}）
              </>
            )}
          </AppText>
        </Pressable>
      )}
    </View>
  );
}
