/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer screen intentionally renders concise Chinese UI copy */

import { Image } from "expo-image";
import { useState } from "react";
import { Pressable, Platform, View, StyleSheet } from "react-native";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { cn } from "../lib/cn";
import { GLIMMER_TABULAR_NUM_STYLE } from "../lib/glimmerDepthSurface";
import { type DownloadedMobileFile, formatDownloadedFileSourceLabel } from "./downloadedFiles";
import { formatHostFsModifiedTime, formatFileTransferSize } from "./fileTransfer";
import { type SurfacePalette, downloadedFileIconName } from "./fileTransferScreenPresentation";
import { isAndroidApkFile } from "./fileTransferScreenPlatform";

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

export function DownloadedFileCard(props: {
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
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: 8,
          }}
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

      <View className="flex-row flex-wrap items-center justify-end gap-2 border-t border-border-subtle pt-2.5">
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
