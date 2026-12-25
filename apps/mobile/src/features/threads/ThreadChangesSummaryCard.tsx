import { useGT } from "gt-react-native";
import { StyleSheet, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlimmerPressable } from "../../components/ui/GlimmerPressable";
import { getGlimmerDepthTokens, GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import {
  themeColorWithAlpha,
  themeColorWithContrast,
  type MobileThemeAppearance,
} from "../../lib/mobileTheme";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";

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
  const fallback = getGlimmerDepthTokens(props.appearance);
  const title = gt("{count, plural, one {Changed {count} file} other {Changed {count} files}}", {
    count: props.fileCount,
  });

  const surface = tokens.surfaceCard ?? fallback.surfaceCard;
  const border = tokens.hairline ?? fallback.hairline;
  const addBar = tokens.diffAddBar ?? fallback.diffAddBar;
  const delBar = tokens.diffDelBar ?? fallback.diffDelBar;
  const addBg = themeColorWithAlpha(addBar, tokens.isDark ? 0.16 : 0.11);
  const delBg = themeColorWithAlpha(delBar, tokens.isDark ? 0.16 : 0.11);
  const addText = themeColorWithContrast(tokens.ok ?? addBar, surface);
  const delText = themeColorWithContrast(tokens.bad ?? delBar, surface);

  return (
    <GlimmerPressable
      testID="thread-changes-summary-card"
      haptic={props.onOpenDiff ? "selection" : "none"}
      pressScale={0.98}
      accessibilityRole={props.onOpenDiff ? "button" : "text"}
      accessibilityHint={props.onOpenDiff ? gt("View change details") : undefined}
      onPress={props.onOpenDiff}
      onLongPress={props.onMoreActions}
      className="min-h-[54px] flex-row items-center gap-3 overflow-hidden px-3.5 py-2.5"
      style={{
        backgroundColor: surface,
        borderRadius: 16,
        borderCurve: "continuous",
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: border,
      }}
    >
      <View
        className="size-7 shrink-0 items-center justify-center"
        style={{
          borderRadius: 8,
          borderCurve: "continuous",
          backgroundColor: tokens.surfaceSubtle,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: border,
        }}
      >
        <SymbolView name="doc.on.doc" size={15} tintColor={tokens.t2} />
      </View>
      <Text
        numberOfLines={1}
        className="min-w-0 flex-1 font-t3-semibold text-sm"
        style={{ color: tokens.t1 }}
      >
        {title}
      </Text>
      <View className="max-w-[52%] flex-row flex-wrap items-center justify-end gap-1.5">
        {props.totalInsertions > 0 ? (
          <View
            className="px-1.5 py-0.5"
            style={{
              backgroundColor: addBg,
              borderRadius: 6,
              borderCurve: "continuous",
            }}
          >
            <Text
              className="font-mono text-xs font-t3-semibold"
              style={[GLIMMER_TABULAR_NUM_STYLE, { color: addText }]}
            >
              {`+${props.totalInsertions}`}
            </Text>
          </View>
        ) : null}
        {props.totalDeletions > 0 ? (
          <View
            className="px-1.5 py-0.5"
            style={{
              backgroundColor: delBg,
              borderRadius: 6,
              borderCurve: "continuous",
            }}
          >
            <Text
              className="font-mono text-xs font-t3-semibold"
              style={[GLIMMER_TABULAR_NUM_STYLE, { color: delText }]}
            >
              {`−${props.totalDeletions}`}
            </Text>
          </View>
        ) : null}
      </View>
      {props.onOpenDiff ? (
        <SymbolView name="chevron.right" size={12} tintColor={tokens.t3} />
      ) : null}
    </GlimmerPressable>
  );
}
