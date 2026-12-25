import { useGT } from "gt-react-native";
import { StyleSheet, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlimmerPressable } from "../../components/ui/GlimmerPressable";
import { getGlimmerDepthTokens, GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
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

  const codeBg = tokens.codeCardBg ?? fallback.codeCardBg;
  const codeBorder = tokens.codeCardBorder ?? fallback.codeCardBorder;
  const topHighlight = tokens.obsidianTopHighlight ?? fallback.obsidianTopHighlight;
  const codeText = tokens.codeCardText ?? fallback.codeCardText;
  const codeMuted = tokens.codeCardMuted ?? fallback.codeCardMuted;
  const addBg = tokens.diffAddBg ?? fallback.diffAddBg;
  const addText = tokens.diffAddText ?? fallback.diffAddText;
  const delBg = tokens.diffDelBg ?? fallback.diffDelBg;
  const delText = tokens.diffDelText ?? fallback.diffDelText;

  return (
    <GlimmerPressable
      testID="thread-changes-summary-card"
      haptic={props.onOpenDiff ? "selection" : "none"}
      pressScale={0.98}
      accessibilityRole={props.onOpenDiff ? "button" : "text"}
      accessibilityHint={props.onOpenDiff ? gt("View change details") : undefined}
      onPress={props.onOpenDiff}
      onLongPress={props.onMoreActions}
      className="min-h-[58px] flex-row items-center gap-3 overflow-hidden rounded-[18px] px-4 py-2.5"
      style={{
        backgroundColor: codeBg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: codeBorder,
        borderCurve: "continuous",
      }}
    >
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: 0,
          left: 16,
          right: 16,
          height: 0.5,
          backgroundColor: topHighlight,
        }}
      />
      <SymbolView
        name="doc.on.doc"
        size={18}
        tintColor={tokens.obsidianAccent ?? fallback.obsidianAccent}
      />
      <Text
        numberOfLines={1}
        className="min-w-0 flex-1 font-t3-semibold text-sm"
        style={{ color: codeText }}
      >
        {title}
      </Text>
      <View className="max-w-[52%] flex-row flex-wrap items-center justify-end gap-1.5">
        {props.totalInsertions > 0 ? (
          <View className="rounded-md px-1.5 py-0.5" style={{ backgroundColor: addBg }}>
            <Text
              className="font-mono text-xs font-t3-semibold"
              style={[GLIMMER_TABULAR_NUM_STYLE, { color: addText }]}
            >
              {`+${props.totalInsertions}`}
            </Text>
          </View>
        ) : null}
        {props.totalDeletions > 0 ? (
          <View className="rounded-md px-1.5 py-0.5" style={{ backgroundColor: delBg }}>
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
        <SymbolView name="chevron.right" size={13} tintColor={codeMuted} />
      ) : null}
    </GlimmerPressable>
  );
}
