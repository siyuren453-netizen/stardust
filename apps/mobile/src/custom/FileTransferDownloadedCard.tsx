import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, Platform, View, StyleSheet } from "react-native";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Menu } from "../components/ui/Menu";
import { cn } from "../lib/cn";
import { type DownloadedMobileFile, formatDownloadedFileSourceLabel } from "./downloadedFiles";
import { formatHostFsModifiedTime, formatFileTransferSize } from "./fileTransfer";
import { downloadedFileIconName } from "./fileTransferScreenPresentation";
import { isAndroidApkFile } from "./fileTransferScreenPlatform";

function LocalImageThumbnail(props: {
  readonly file: DownloadedMobileFile;
  readonly onPreviewImage: (file: DownloadedMobileFile) => void;
}) {
  const gt = useGT();
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const failed = failedUri === props.file.localUri;

  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={gt("Preview image {name}", { name: props.file.name })}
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

export function DownloadedFileCard(props: {
  readonly file: DownloadedMobileFile;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly opening: boolean;
  readonly deleting: boolean;
  readonly busy: boolean;
  readonly nowMs: number;
  readonly onPreviewImage: (file: DownloadedMobileFile) => void;
  readonly onOpenOrShare: (file: DownloadedMobileFile) => void;
  readonly onShare: (file: DownloadedMobileFile) => void;
  readonly onDelete: (file: DownloadedMobileFile) => void;
}) {
  const gt = useGT();
  const { file } = props;
  const timeText =
    file.downloadedAtMs > 0 ? formatHostFsModifiedTime(file.downloadedAtMs, props.nowMs) : "";
  const sourceLabel = formatDownloadedFileSourceLabel(file.source);
  const sizeText = formatFileTransferSize(file.sizeBytes);
  const apkInstallable = isAndroidApkFile(file.fileName);
  const isAndroid = Platform.OS === "android";
  const locationLabel =
    file.storageLocation === "public-downloads"
      ? gt("Downloads/Glimmer")
      : file.storageLocation === "legacy-cache"
        ? gt("Legacy cache")
        : Platform.OS === "android"
          ? gt("App history")
          : null;
  const iconName = downloadedFileIconName(file);
  const primaryAction = apkInstallable
    ? gt("Install")
    : isAndroid
      ? gt("Open", { $context: "verb, opens a file" })
      : gt("Open or share");
  const disabled = props.busy || props.deleting;
  const details = [sourceLabel, sizeText, timeText, locationLabel].filter(Boolean).join(" · ");

  return (
    <View
      className={cn(
        "flex-row items-center gap-2 bg-grouped-card px-3",
        props.isFirst && "rounded-t-2xl",
        props.isLast && "rounded-b-2xl",
      )}
    >
      {file.isImage ? (
        <LocalImageThumbnail file={file} onPreviewImage={props.onPreviewImage} />
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${primaryAction} ${file.name}, ${details}`}
        accessibilityState={{ disabled, busy: props.opening }}
        disabled={disabled}
        onPress={() => props.onOpenOrShare(file)}
        className="min-h-[56px] min-w-0 flex-1 flex-row items-center gap-3 py-2.5 active:opacity-65"
      >
        {!file.isImage ? (
          <View className="h-9 w-9 items-center justify-center rounded-lg bg-subtle">
            <SymbolView name={iconName} size={19} tintColorClassName="accent-icon-muted" />
          </View>
        ) : null}
        <View className="min-w-0 flex-1 gap-0.5">
          <AppText
            numberOfLines={1}
            ellipsizeMode="middle"
            className="font-t3-medium text-base text-foreground"
          >
            {file.name}
          </AppText>
          <AppText className="text-xs tabular-nums text-foreground-muted">{details}</AppText>
          {file.originPath ? (
            <AppText
              numberOfLines={1}
              ellipsizeMode="middle"
              className="text-xs text-foreground-muted"
            >
              {file.originPath}
            </AppText>
          ) : null}
        </View>
      </Pressable>
      {props.opening || props.deleting ? (
        <AppActivityIndicator size="small" />
      ) : (
        <Menu
          actions={[
            ...(isAndroid ? [{ id: "share", title: gt("Share"), attributes: { disabled } }] : []),
            { id: "delete", title: gt("Delete"), attributes: { destructive: true, disabled } },
          ]}
          onPressAction={({ nativeEvent }) => {
            if (disabled) return;
            if (nativeEvent.event === "share") props.onShare(file);
            if (nativeEvent.event === "delete") props.onDelete(file);
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("More actions for {name}", { name: file.name })}
            className="h-11 w-11 items-center justify-center"
          >
            <SymbolView name="ellipsis" size={19} tintColorClassName="accent-icon-muted" />
          </Pressable>
        </Menu>
      )}
      {!props.isLast ? (
        <View
          pointerEvents="none"
          className="absolute bottom-0 left-3 right-3 bg-border-subtle"
          style={{ height: StyleSheet.hairlineWidth }}
        />
      ) : null}
    </View>
  );
}
