/* oxlint-disable t3code/no-untranslated-copy -- custom mobile file transfer screen intentionally renders concise Chinese UI copy */

import { Pressable, View, StyleSheet } from "react-native";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { cn } from "../lib/cn";
import { GLIMMER_TABULAR_NUM_STYLE } from "../lib/glimmerDepthSurface";
import { type HostFsEntry, formatHostFsModifiedTime, formatFileTransferSize } from "./fileTransfer";
import { type SurfacePalette, hostEntryIconName } from "./fileTransferScreenPresentation";

export function HostFsEntryRow(props: {
  readonly entry: HostFsEntry;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly downloading: boolean;
  readonly transferBusy: boolean;
  readonly nowMs: number;
  readonly isRainyWindow: boolean;
  readonly surface: SurfacePalette;
  readonly onOpenFolder: (entry: HostFsEntry) => void;
  readonly onDownloadFile: (entry: HostFsEntry) => void;
}) {
  const { entry } = props;
  const isDir = entry.kind === "directory";
  const disabled = !isDir && props.transferBusy;
  const modifiedLabel = formatHostFsModifiedTime(entry.mtimeMs, props.nowMs);
  const iconName = hostEntryIconName(entry);
  const tokens = props.surface.tokens;

  if (tokens) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isDir ? `打开文件夹 ${entry.name}` : `下载并保存 ${entry.name}`}
        disabled={disabled}
        accessibilityState={{ disabled, busy: props.downloading }}
        onPress={() => {
          if (isDir) {
            props.onOpenFolder(entry);
          } else {
            props.onDownloadFile(entry);
          }
        }}
        className="relative flex-row items-center active:opacity-65"
        style={{
          paddingHorizontal: 20,
          paddingVertical: 13,
          gap: 13,
          opacity: disabled && !props.downloading ? 0.5 : 1,
        }}
      >
        <View
          style={{
            width: 24,
            height: 24,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <SymbolView name={iconName} size={21} tintColor={isDir ? tokens.lampText : tokens.t2} />
        </View>

        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <AppText
            numberOfLines={2}
            style={{ fontSize: 16, lineHeight: 22, fontWeight: "500", color: tokens.t1 }}
          >
            {entry.name}
          </AppText>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <AppText
              style={[
                GLIMMER_TABULAR_NUM_STYLE,
                { fontSize: 13, lineHeight: 18, color: tokens.t2 },
              ]}
            >
              {isDir ? "文件夹" : formatFileTransferSize(entry.size)}
            </AppText>
            {modifiedLabel.length > 0 ? (
              <AppText
                style={[
                  GLIMMER_TABULAR_NUM_STYLE,
                  { fontSize: 12, lineHeight: 18, color: tokens.t3 },
                ]}
              >
                {modifiedLabel}
              </AppText>
            ) : null}
          </View>
        </View>

        {isDir ? (
          <SymbolView name="chevron.right" size={13} tintColor={tokens.t4} weight="semibold" />
        ) : props.downloading ? (
          <AppActivityIndicator size="small" color={tokens.lampText} />
        ) : (
          <SymbolView name="tray.and.arrow.down" size={17} tintColor={tokens.t2} />
        )}

        {!props.isLast ? (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: 57,
              right: 0,
              bottom: 0,
              height: 1,
              backgroundColor: tokens.line,
            }}
          />
        ) : null}
      </Pressable>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={isDir ? `打开文件夹 ${entry.name}` : `下载并保存 ${entry.name}`}
      disabled={disabled}
      accessibilityState={{ disabled, busy: props.downloading }}
      onPress={() => {
        if (isDir) {
          props.onOpenFolder(entry);
        } else {
          props.onDownloadFile(entry);
        }
      }}
      className={cn(
        "relative flex-row items-center gap-3 border-x border-border-subtle bg-card px-3.5 py-3 active:opacity-70",
        props.isFirst && "rounded-t-2xl border-t",
        props.isLast && "rounded-b-2xl border-b",
        !props.isLast && "border-b",
        disabled && !props.downloading && "opacity-55",
      )}
      style={{
        borderLeftWidth: StyleSheet.hairlineWidth,
        borderRightWidth: StyleSheet.hairlineWidth,
        ...(props.isFirst ? { borderTopWidth: StyleSheet.hairlineWidth } : {}),
        borderBottomWidth: StyleSheet.hairlineWidth,
      }}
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
