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

  return (
    <GlimmerPressable
      haptic="selection"
      accessibilityRole="button"
      accessibilityHint={gt("View failed subagents")}
      onPress={props.onOpen}
      className="overflow-hidden rounded-[20px]"
      style={{
        backgroundColor: cardBg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: cardBorder,
        borderCurve: "continuous",
      }}
    >
      <View className="flex-row">
        <View style={{ width: 3.5, backgroundColor: errorColor }} />
        <View className="min-w-0 flex-1 flex-row items-center gap-3 p-4">
          <View className="min-w-0 flex-1 gap-1">
            <AppText className="text-base font-t3-medium">
              {displayThreadTitle(props.thread.title, m)}
            </AppText>
            {props.project ? (
              <AppText className="text-sm text-foreground-secondary" numberOfLines={1}>
                {formatHomeProjectMachineLabel(props.project, props.machineLabel)}
              </AppText>
            ) : null}
            <AppText className="text-sm font-t3-medium text-danger-foreground">
              {gt(
                "{count, plural, one {{count} subagent failed} other {{count} subagents failed}}",
                {
                  count: props.failed,
                },
              )}
            </AppText>
          </View>
          <SymbolView name="chevron.right" size={13} tintColor={tokens.t3 ?? fallback.t3} />
        </View>
      </View>
    </GlimmerPressable>
  );
}
