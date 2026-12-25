import { StyleSheet, View } from "react-native";

import { AppText as Text } from "./ui/AppText";
import { cn } from "../lib/cn";
import type { GlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";

export interface StatusTone {
  readonly label: string;
  readonly pillClassName: string;
  readonly textClassName: string;
}

function resolveStatusDotColor(tone: StatusTone, tokens: GlimmerDepthTokens): string {
  const hint = `${tone.pillClassName} ${tone.textClassName}`;
  if (hint.includes("emerald")) return tokens.ok;
  if (hint.includes("danger")) return tokens.bad;
  if (hint.includes("warning")) return tokens.warn;
  if (hint.includes("update") || hint.includes("primary")) return tokens.accent;
  return tokens.t3;
}

export function StatusPill(
  props: StatusTone & {
    readonly size?: "default" | "compact";
  },
) {
  const size = props.size ?? "default";
  const tokens = useGlimmerDepthTokens();
  const dotColor = resolveStatusDotColor(props, tokens);
  return (
    <View
      className={cn(
        "flex-row items-center gap-1.5 rounded-full",
        size === "compact" ? "px-2.5 py-1" : "px-3 py-1",
      )}
      style={{
        backgroundColor: tokens.surfaceSubtle,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: tokens.hairline,
        borderCurve: "continuous",
      }}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{
          width: 6,
          height: 6,
          borderRadius: 3,
          backgroundColor: dotColor,
        }}
      />
      <Text
        className={cn("font-t3-medium", size === "compact" ? "text-[11px]" : "text-xs")}
        style={{ color: tokens.t1 }}
      >
        {props.label}
      </Text>
    </View>
  );
}
