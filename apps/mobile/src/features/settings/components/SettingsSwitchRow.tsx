import { T, useGT } from "gt-react-native";
import { useState, type ComponentProps } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText } from "../../../components/ui/AppText";
import type { ListToggleRow } from "../../../components/ui/ListToggleRow";
import { ThemedSwitch } from "../../../components/ui/ThemedSwitch";
import { cn } from "../../../lib/cn";
import { useGlimmerDepthTokens } from "../../../lib/useGlimmerDepthTokens";

export function SettingsSwitchRow({
  subtitle,
  ...props
}: Omit<ComponentProps<typeof ListToggleRow>, "description"> & {
  readonly subtitle?: string;
}) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens();
  const [picked, setPicked] = useState(false);
  const pick = (value: boolean) => {
    setPicked(value);
    props.onValueChange(value);
  };

  return (
    <View
      className={cn(
        "flex-row items-center gap-3 px-4 py-2.5",
        subtitle ? "min-h-[60px]" : "min-h-[50px]",
        props.disabled && "opacity-45",
      )}
      style={{ backgroundColor: tokens.groupCardBg }}
    >
      {props.icon ? (
        <View className="size-6 shrink-0 items-center justify-center">
          <SymbolView
            name={props.icon}
            size={Platform.OS === "android" ? 21 : 20}
            tintColor={tokens.t2}
            type="monochrome"
            weight="regular"
          />
        </View>
      ) : props.leading ? (
        <View className="size-6 shrink-0 items-center justify-center">{props.leading}</View>
      ) : null}
      <View className="min-w-0 flex-1 gap-0.5">
        <AppText
          textRole="body"
          className="font-t3-medium text-[15.5px]"
          style={{ color: tokens.t1, letterSpacing: -0.1 }}
        >
          {props.label}
        </AppText>
        {subtitle ? (
          <AppText textRole="footnote" className="leading-[18px]" style={{ color: tokens.t2 }}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {props.value === null ? (
        <Pressable
          accessibilityLabel={
            picked
              ? gt("Set {label} off for selected environments", { label: props.label })
              : gt("Set {label} on for selected environments", { label: props.label })
          }
          accessibilityRole="button"
          accessibilityHint={subtitle}
          accessibilityState={{ disabled: Boolean(props.disabled) }}
          disabled={props.disabled}
          className="min-h-9 justify-center rounded-full px-3 py-1.5 active:opacity-70"
          style={{
            backgroundColor: tokens.surfaceSubtle,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: tokens.hairline,
            borderCurve: "continuous",
          }}
          onPress={() => pick(!picked)}
        >
          <AppText className="text-xs font-t3-medium" style={{ color: tokens.t1 }}>
            {picked ? <T>Mixed · Set off</T> : <T>Mixed · Set on</T>}
          </AppText>
        </Pressable>
      ) : (
        <ThemedSwitch
          accessibilityLabel={props.label}
          accessibilityHint={subtitle}
          disabled={props.disabled}
          style={{ alignSelf: "center" }}
          onValueChange={pick}
          value={props.value}
        />
      )}
    </View>
  );
}
