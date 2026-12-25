import type { ReactNode } from "react";
import { useGT } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { ThemedSwitch } from "../../../components/ui/ThemedSwitch";
import { useGlimmerDepthTokens } from "../../../lib/useGlimmerDepthTokens";

/**
 * One integration in a settings list: its mark with a status dot, what state it is in, an
 * optional switch, and its own page behind the row. The layout of the Environments list's rows.
 */
export function SettingsProviderRow(props: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly detail?: string | null;
  readonly description: string;
  readonly ready: boolean;
  readonly separated: boolean;
  /** Opens the integration's page; a row without one only reports. */
  readonly onPress?: () => void;
  readonly toggle?: {
    readonly accessibilityLabel: string;
    readonly value: boolean;
    readonly disabled: boolean;
    readonly onValueChange: (value: boolean) => void;
  };
}) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens();
  const summary = (
    <View className="min-h-11 min-w-0 flex-1 flex-row items-center gap-3">
      <View
        className="size-8 shrink-0 items-center justify-center"
        style={{
          borderRadius: 9,
          borderCurve: "continuous",
          backgroundColor: tokens.surfaceSubtle,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: tokens.hairline,
        }}
      >
        {props.icon}
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{
            position: "absolute",
            right: -2,
            bottom: -2,
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: props.ready ? tokens.ok : tokens.t3,
            borderWidth: 1.5,
            borderColor: tokens.groupCardBg,
          }}
        />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row flex-wrap items-baseline gap-x-2">
          <Text
            className="shrink font-t3-medium text-[15.5px]"
            style={{ color: tokens.t1, letterSpacing: -0.1 }}
          >
            {props.label}
          </Text>
          {props.detail ? (
            <Text
              className="shrink font-mono text-[11px]"
              style={{ color: tokens.t3 }}
              numberOfLines={1}
            >
              {props.detail}
            </Text>
          ) : null}
        </View>
        <Text className="text-[13px] leading-[18px]" style={{ color: tokens.t2 }} numberOfLines={2}>
          {props.description}
        </Text>
      </View>
    </View>
  );
  return (
    <View
      className="min-h-16 flex-row items-center gap-3 px-4 py-2.5"
      style={{ backgroundColor: tokens.groupCardBg }}
    >
      {props.separated ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            left: 58,
            right: 0,
            height: StyleSheet.hairlineWidth,
            backgroundColor: tokens.insetDividerColor,
          }}
        />
      ) : null}
      {props.onPress ? (
        <Pressable
          className="min-w-0 flex-1 active:opacity-70"
          accessibilityRole="button"
          accessibilityLabel={gt("Manage {provider}", { provider: props.label })}
          accessibilityHint={props.description}
          onPress={props.onPress}
        >
          {summary}
        </Pressable>
      ) : (
        summary
      )}
      {props.toggle ? (
        <ThemedSwitch
          accessibilityLabel={props.toggle.accessibilityLabel}
          style={{ alignSelf: "center" }}
          disabled={props.toggle.disabled}
          onValueChange={props.toggle.onValueChange}
          value={props.toggle.value}
        />
      ) : null}
      {props.onPress ? (
        <Pressable
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          onPress={props.onPress}
          style={{ minWidth: 24, minHeight: 44, alignItems: "center", justifyContent: "center" }}
        >
          <SymbolView
            name="chevron.right"
            size={13}
            tintColor={tokens.t3}
            type="monochrome"
            weight="semibold"
          />
        </Pressable>
      ) : null}
    </View>
  );
}
