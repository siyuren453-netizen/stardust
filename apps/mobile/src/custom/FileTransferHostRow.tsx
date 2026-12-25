import { useGT } from "gt-react-native";
import { Pressable, View, StyleSheet } from "react-native";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { cn } from "../lib/cn";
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
      className={cn(
        "relative flex-row items-center gap-3 border-border-subtle bg-grouped-card px-3.5 py-3 active:opacity-70",
        props.isFirst && "rounded-t-2xl",
        props.isLast && "rounded-b-2xl",
        disabled && !props.downloading && "opacity-55",
      )}
      style={{
        borderBottomWidth: props.isLast ? 0 : StyleSheet.hairlineWidth,
      }}
    >
      <View className="h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-subtle">
        <SymbolView name={iconName} size={19} tintColorClassName="accent-icon-muted" />
      </View>

      <View className="min-w-0 flex-1 gap-0.5">
        <AppText
          textRole="body"
          numberOfLines={1}
          ellipsizeMode="middle"
          className="font-t3-medium text-base text-foreground"
        >
          {entry.name}
        </AppText>
        <View className="flex-row flex-wrap items-center gap-x-2">
          <AppText textRole="caption" className="tabular-nums text-foreground-muted">
            {isDir ? gt("Folder") : formatFileTransferSize(entry.size)}
          </AppText>
          {modifiedLabel.length > 0 ? (
            <AppText textRole="caption" className="tabular-nums text-foreground-tertiary">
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
