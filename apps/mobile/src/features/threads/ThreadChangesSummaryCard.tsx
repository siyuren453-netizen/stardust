import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";

export interface ThreadChangesSummaryCardProps {
  readonly appearance: MobileThemeAppearance;
  readonly fileCount: number;
  readonly totalInsertions: number;
  readonly totalDeletions: number;
  readonly onOpenDiff?: () => void;
  readonly onMoreActions: () => void;
}

export function ThreadChangesSummaryCard(props: ThreadChangesSummaryCardProps) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens(props.appearance);
  const title = gt("{count, plural, one {Changed {count} file} other {Changed {count} files}}", {
    count: props.fileCount,
  });

  return (
    <Pressable
      testID="thread-changes-summary-card"
      accessibilityRole={props.onOpenDiff ? "button" : "text"}
      accessibilityHint={props.onOpenDiff ? gt("View change details") : undefined}
      onPress={
        props.onOpenDiff &&
        (() => {
          void Haptics.selectionAsync();
          props.onOpenDiff?.();
        })
      }
      onLongPress={props.onMoreActions}
      className="min-h-[60px] flex-row items-center gap-2 rounded-[22px] px-4 py-2 active:opacity-60"
      style={{ backgroundColor: tokens.sheet2, borderCurve: "continuous" }}
    >
      <SymbolView name="doc.on.doc" size={20} tintColor={tokens.t1} />
      <Text className="min-w-0 flex-1 font-t3-medium text-sm">{title}</Text>
      <View className="max-w-[50%] flex-row flex-wrap justify-end gap-x-2">
        {props.totalInsertions > 0 ? (
          <Text
            className="text-sm tabular-nums"
            style={{ color: tokens.ok }}
          >{`+${props.totalInsertions}`}</Text>
        ) : null}
        {props.totalDeletions > 0 ? (
          <Text
            className="text-sm tabular-nums"
            style={{ color: tokens.bad }}
          >{`−${props.totalDeletions}`}</Text>
        ) : null}
      </View>
      {props.onOpenDiff ? (
        <SymbolView name="chevron.right" size={15} tintColor={tokens.t2} />
      ) : null}
    </Pressable>
  );
}
