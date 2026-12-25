import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useGT, useMessages } from "gt-react-native";
import { StyleSheet, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { GlimmerPressable } from "../../components/ui/GlimmerPressable";
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import { formatHomeProjectMachineLabel } from "./glimmerHomeHero";

export function HomeSubagentFailureCard(props: {
  readonly thread: EnvironmentThreadShell;
  readonly failed: number;
  readonly project?: string;
  readonly machineLabel?: string;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const tokens = useGlimmerDepthTokens();
  const fallback = getGlimmerDepthTokens(tokens.isDark ? "dark" : "light");
  const cardBg = tokens.silkCardBg ?? fallback.silkCardBg;
  const cardBorder = tokens.silkCardBorder ?? fallback.silkCardBorder;
  const errorColor = tokens.bad ?? fallback.bad;
  const t1 = tokens.t1 ?? fallback.t1;
  const t2 = tokens.t2 ?? fallback.t2;

  return (
    <GlimmerPressable
      haptic="selection"
      accessibilityRole="button"
      accessibilityHint={gt("View failed subagents")}
      onPress={props.onOpen}
      className="overflow-hidden rounded-[18px]"
      style={{
        backgroundColor: cardBg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: cardBorder,
        borderCurve: "continuous",
      }}
    >
      <View className="flex-row">
        <View style={{ width: 3, backgroundColor: errorColor }} />
        <View className="min-w-0 flex-1 flex-row items-center gap-3 p-4">
          <View className="min-w-0 flex-1 gap-1">
            <View className="flex-row items-center gap-1.5">
              <View
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 3.5,
                  backgroundColor: errorColor,
                }}
              />
              <AppText className="text-xs font-t3-semibold" style={{ color: errorColor }}>
                {gt(
                  "{count, plural, one {{count} subagent failed} other {{count} subagents failed}}",
                  {
                    count: props.failed,
                  },
                )}
              </AppText>
            </View>
            <AppText
              numberOfLines={2}
              style={{
                fontSize: 16,
                lineHeight: 22,
                fontWeight: "600",
                letterSpacing: -0.15,
                color: t1,
              }}
            >
              {displayThreadTitle(props.thread.title, m)}
            </AppText>
            {props.project ? (
              <AppText className="text-xs font-t3-medium" style={{ color: t2 }} numberOfLines={1}>
                {formatHomeProjectMachineLabel(props.project, props.machineLabel)}
              </AppText>
            ) : null}
          </View>
          <SymbolView name="chevron.right" size={12} tintColor={tokens.t3 ?? fallback.t3} />
        </View>
      </View>
    </GlimmerPressable>
  );
}
