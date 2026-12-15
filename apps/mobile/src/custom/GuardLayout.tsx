import {
  type GuardController,
  type GuardOverview,
  type GuardView,
} from "@t3tools/shared/custom/guard";
import { type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { AppText as Text } from "../components/ui/AppText";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";

export type Controls = { c: GuardController; data: GuardOverview; state: GuardView };
export const row = { flexDirection: "row", alignItems: "center", gap: 10 } as const;
export const space = { ...row, justifyContent: "space-between" } as const;
export function Card({ children }: { children: ReactNode }) {
  const t = useGlimmerDepthTokens();
  return (
    <View
      style={{
        backgroundColor: t.surfaceCardSolid,
        borderRadius: 16,
        borderCurve: "continuous",
        paddingHorizontal: 12,
        borderColor: t.hairline,
        borderWidth: StyleSheet.hairlineWidth,
      }}
    >
      {children}
    </View>
  );
}
export function Link({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const t = useGlimmerDepthTokens();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        opacity: disabled ? 0.4 : pressed ? 0.65 : 1,
        minHeight: 44,
        minWidth: 44,
        maxWidth: "100%",
        justifyContent: "center",
      })}
    >
      <Text style={{ fontSize: 14, fontWeight: "500", color: t.accentText }}>{label}</Text>
    </Pressable>
  );
}
export function DetailRows({ rows }: { rows: string[][] }) {
  const t = useGlimmerDepthTokens();
  if (!rows.length) return null;
  return (
    <View
      style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 20, rowGap: 5, paddingBottom: 8 }}
    >
      {rows.map(([name, value]) => (
        <View
          key={name}
          style={{
            ...space,
            alignItems: "flex-start",
            flexBasis: 220,
            flexGrow: 1,
            maxWidth: "100%",
          }}
        >
          <Text style={{ maxWidth: "45%", color: t.t2, fontSize: 13 }}>{name}</Text>
          <Text selectable style={{ flex: 1, textAlign: "right", fontSize: 13, color: t.t1 }}>
            {value || "–"}
          </Text>
        </View>
      ))}
    </View>
  );
}
