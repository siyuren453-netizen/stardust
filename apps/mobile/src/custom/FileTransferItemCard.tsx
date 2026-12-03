/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer screen intentionally renders concise Chinese UI copy */

import { Image } from "expo-image";
import { useState, useEffect } from "react";
import { View, Pressable, StyleSheet } from "react-native";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { cn } from "../lib/cn";
import { GLIMMER_TABULAR_NUM_STYLE } from "../lib/glimmerDepthSurface";
import type { CustomServerConnection } from "./customHttp";
import {
  buildFileTransferImageSourceAsync,
  type FileTransferItem,
  formatFileTransferExpiry,
  formatFileTransferTime,
  formatFileTransferSourceLabel,
  formatFileTransferSize,
  needsFileTransferFullText,
} from "./fileTransfer";
import { type SurfacePalette, sourceIconName } from "./fileTransferScreenPresentation";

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
