import { useGT } from "gt-react-native";
import { Pressable, View, StyleSheet } from "react-native";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { GLIMMER_TABULAR_NUM_STYLE } from "../lib/glimmerDepthSurface";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import { type HostFsEntry, formatHostFsModifiedTime, formatFileTransferSize } from "./fileTransfer";
import { hostEntryIconName } from "./fileTransferScreenPresentation";

export function HostFsEntryRow(props: {
  readonly entry: HostFsEntry;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly downloading: boolean;
  readonly transferBusy: boolean;
  readonly nowMs: number;
  readonly onOpenFolder: (entry: HostFsEntry) => void;
  readonly onDownloadFile: (entry: HostFsEntry) => void;
}) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens();
  const { entry } = props;
  const isDir = entry.kind === "directory";
  const disabled = !isDir && props.downloading;
  const modifiedLabel = formatHostFsModifiedTime(entry.mtimeMs, props.nowMs);
  const iconName = hostEntryIconName(entry);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        isDir
          ? gt("Open folder {name}", { name: entry.name })
          : gt("Download and save {name}", { name: entry.name })
      }
      disabled={disabled}
      accessibilityState={{ disabled, busy: props.downloading }}
      onPress={() => {
        if (isDir) {
          props.onOpenFolder(entry);
        } else {
          props.onDownloadFile(entry);
        }
      }}
      style={({ pressed }) => ({
        position: "relative",
        minHeight: 58,
        flexDirection: "row",
        alignItems: "center",
        gap: 11,
        backgroundColor: tokens.surfaceCard,
        paddingHorizontal: 14,
        paddingVertical: 11,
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
        opacity: disabled && !props.downloading ? 0.55 : pressed ? 0.72 : 1,
      })}
    >
      {!props.isFirst ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            left: 61,
            right: 0,
            height: StyleSheet.hairlineWidth,
            backgroundColor: tokens.insetDividerColor,
          }}
        />
      ) : null}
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
        <SymbolView name={iconName} size={17} tintColor={tokens.t2} />
      </View>

      <View className="min-w-0 flex-1 gap-0.5">
        <AppText
          textRole="body"
          numberOfLines={1}
          ellipsizeMode="middle"
          className="font-t3-medium text-[15px]"
          style={{ color: tokens.t1, letterSpacing: -0.15 }}
        >
          {entry.name}
        </AppText>
        <View className="flex-row flex-wrap items-center gap-x-2">
          <AppText textRole="caption" style={[GLIMMER_TABULAR_NUM_STYLE, { color: tokens.t3 }]}>
            {isDir ? gt("Folder") : formatFileTransferSize(entry.size)}
          </AppText>
          {modifiedLabel.length > 0 ? (
            <AppText textRole="caption" style={[GLIMMER_TABULAR_NUM_STYLE, { color: tokens.t3 }]}>
              {modifiedLabel}
            </AppText>
          ) : null}
        </View>
      </View>

      {isDir ? (
        <SymbolView name="chevron.right" size={13} tintColor={tokens.t3} />
      ) : props.downloading ? (
        <AppActivityIndicator size="small" color={tokens.t2} />
      ) : (
        <View
          style={{
            width: 32,
            height: 32,
            borderRadius: 16,
            backgroundColor: tokens.surfaceSubtle,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: tokens.hairline,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <SymbolView name="tray.and.arrow.down" size={14} tintColor={tokens.t1} />
        </View>
      )}
    </Pressable>
  );
}
