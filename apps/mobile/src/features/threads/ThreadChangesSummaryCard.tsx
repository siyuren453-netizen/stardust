import * as Haptics from "expo-haptics";
import { useGT, useLocale } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { isChineseLocale } from "../../custom/codexQuotaPool";
import { formatNaturalDuration } from "../../custom/quotaPaceModel";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";

export interface ThreadChangeFileEntry {
  readonly path: string;
  readonly insertions: number;
  readonly deletions: number;
}

export interface ThreadCheckedFileGroup {
  readonly provider: string | null | undefined;
  readonly iconUrl?: string | null | undefined;
  readonly subtitle?: string | null | undefined;
  readonly items: readonly { readonly path: string; readonly statusLabel: string }[];
}

export interface ThreadChangesSummaryCardProps {
  readonly appearance: MobileThemeAppearance;
  readonly primaryProvider: string | null | undefined;
  readonly primaryIconUrl?: string | null | undefined;
  readonly files: readonly ThreadChangeFileEntry[];
  readonly totalInsertions: number;
  readonly totalDeletions: number;
  readonly checkedGroup?: ThreadCheckedFileGroup | null | undefined;
  readonly subtaskProvider?: string | null | undefined;
  readonly subtaskCount?: number;
  readonly durationMs?: number | null;
  readonly onOpenDiff?: () => void;
  readonly onCopyReply?: () => void;
  readonly onMoreActions?: () => void;
  readonly onOpenDivisionDetails?: () => void;
}

function splitPathParts(fullPath: string): { readonly dir: string; readonly fileName: string } {
  const normalized = fullPath.replaceAll("\\", "/");
  const idx = normalized.lastIndexOf("/");
  if (idx < 0) return { dir: "", fileName: normalized };
  return {
    dir: normalized.slice(0, idx),
    fileName: normalized.slice(idx + 1),
  };
}

function LineCounts(props: Pick<ThreadChangeFileEntry, "insertions" | "deletions">) {
  if (!props.insertions && !props.deletions) return null;
  return (
    <View className="max-w-[50%] flex-row flex-wrap justify-end gap-x-2">
      {props.insertions > 0 ? (
        <Text className="font-mono text-2xs tabular-nums text-foreground-secondary">{`+${props.insertions}`}</Text>
      ) : null}
      {props.deletions > 0 ? (
        <Text className="font-mono text-2xs tabular-nums text-foreground-secondary">{`−${props.deletions}`}</Text>
      ) : null}
    </View>
  );
}

export function ThreadChangesSummaryCard(props: ThreadChangesSummaryCardProps) {
  const gt = useGT();
  const locale = useLocale();
  const zh = isChineseLocale(locale);
  const tokens = useGlimmerDepthTokens(props.appearance);

  if (props.files.length === 0) return null;

  const visibleFiles = props.files
    .slice(0, 6)
    .map((file) => ({ ...file, ...splitPathParts(file.path) }));
  const firstDir = visibleFiles[0]!.dir;
  const commonDir = firstDir !== "" && visibleFiles.every((file) => file.dir === firstDir);
  const showDivision = Boolean(props.onOpenDivisionDetails || props.subtaskCount);
  const showFooter = showDivision || Boolean(props.onCopyReply);

  return (
    <View
      testID="thread-changes-summary-card"
      className="rounded-[18px] px-4 pb-3 pt-1"
      style={{ backgroundColor: tokens.surfaceCardSolid, borderCurve: "continuous" }}
    >
      <View className="min-h-[44px] flex-row items-center gap-2">
        <Text accessibilityRole="header" className="min-w-0 flex-1 font-t3-semibold text-base">
          {gt("What changed")}
        </Text>
        {props.onOpenDiff ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("View change details")}
            onPress={() => {
              void Haptics.selectionAsync();
              props.onOpenDiff?.();
            }}
            className="min-h-[44px] max-w-[45%] flex-row items-center gap-1 active:opacity-60"
          >
            <Text className="shrink font-t3-medium text-xs" style={{ color: tokens.accentText }}>
              {gt("View details")}
            </Text>
            <SymbolView name="chevron.right" size={11} tintColor={tokens.accentText} />
          </Pressable>
        ) : null}
        {props.onMoreActions ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("More actions")}
            onPress={() => {
              void Haptics.selectionAsync();
              props.onMoreActions?.();
            }}
            className="-mr-2 size-[44px] items-center justify-center active:opacity-60"
          >
            <SymbolView name="ellipsis" size={18} tintColor={tokens.t2} />
          </Pressable>
        ) : null}
      </View>

      <View className="mb-1 flex-row items-center gap-2">
        <ProviderIcon provider={props.primaryProvider} iconUrl={props.primaryIconUrl} size={15} />
        <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
          <Text className="shrink font-t3-medium text-xs text-foreground-secondary">
            {gt("Edited")}
          </Text>
          {commonDir ? (
            <Text
              numberOfLines={1}
              ellipsizeMode="middle"
              className="min-w-0 flex-1 font-mono text-2xs text-foreground-muted"
            >
              {firstDir}
            </Text>
          ) : null}
        </View>
        <LineCounts insertions={props.totalInsertions} deletions={props.totalDeletions} />
      </View>
      {visibleFiles.map((file) => (
        <View key={file.path} className="min-h-[28px] flex-row items-center gap-2">
          <Text
            accessibilityLabel={file.path}
            numberOfLines={1}
            ellipsizeMode="middle"
            className="min-w-0 flex-1 font-mono text-xs text-foreground-secondary"
          >
            {commonDir ? file.fileName : file.path}
          </Text>
          <LineCounts insertions={file.insertions} deletions={file.deletions} />
        </View>
      ))}
      {props.files.length > visibleFiles.length ? (
        <Text className="pt-1 text-2xs text-foreground-muted">
          {gt("and {count} more files", { count: props.files.length - visibleFiles.length })}
        </Text>
      ) : null}

      {props.checkedGroup && props.checkedGroup.items.length > 0 ? (
        <View
          className="mt-2 gap-1.5 pt-2"
          style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tokens.hairline }}
        >
          <View className="flex-row items-center gap-1.5">
            <ProviderIcon
              provider={props.checkedGroup.provider}
              iconUrl={props.checkedGroup.iconUrl}
              size={15}
            />
            <Text className="shrink font-t3-medium text-xs">{gt("Checked")}</Text>
            <Text numberOfLines={1} className="flex-1 text-2xs text-foreground-muted">
              {props.checkedGroup.subtitle ?? gt("Read-only check")}
            </Text>
          </View>
          {props.checkedGroup.items.slice(0, 3).map((item) => (
            <View key={item.path} className="flex-row items-center gap-2">
              <Text
                numberOfLines={1}
                ellipsizeMode="middle"
                className="flex-1 font-mono text-xs text-foreground-secondary"
              >
                {item.path}
              </Text>
              <Text className="max-w-[45%] text-2xs text-foreground-muted">{item.statusLabel}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {showFooter ? (
        <View className="flex-row items-center justify-end gap-2">
          {showDivision ? (
            <Pressable
              accessibilityRole={props.onOpenDivisionDetails ? "button" : "text"}
              disabled={!props.onOpenDivisionDetails}
              onPress={props.onOpenDivisionDetails}
              className="min-h-[44px] min-w-0 flex-1 flex-row flex-wrap items-center gap-1.5"
            >
              <ProviderIcon
                provider={props.primaryProvider}
                iconUrl={props.primaryIconUrl}
                size={14}
              />
              <Text className="text-2xs text-foreground-muted">{gt("Lead")}</Text>
              {props.subtaskCount !== undefined && props.subtaskCount > 0 ? (
                <>
                  {props.subtaskProvider ? (
                    <ProviderIcon provider={props.subtaskProvider} size={14} />
                  ) : null}
                  <Text className="text-2xs tabular-nums text-foreground-secondary">
                    {gt("Assisted {count}", { count: props.subtaskCount })}
                  </Text>
                </>
              ) : null}
              {props.durationMs != null && props.durationMs > 0 ? (
                <Text className="text-2xs tabular-nums text-foreground-muted">
                  {formatNaturalDuration(props.durationMs, zh)}
                </Text>
              ) : null}
            </Pressable>
          ) : null}
          {props.onCopyReply ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Copy reply")}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onCopyReply?.();
              }}
              className="size-[44px] items-center justify-center active:opacity-60"
            >
              <SymbolView name="doc.on.doc" size={16} tintColor={tokens.t2} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
