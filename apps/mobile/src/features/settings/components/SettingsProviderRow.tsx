import type { ReactNode } from "react";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { ThemedSwitch } from "../../../components/ui/ThemedSwitch";
import { cn } from "../../../lib/cn";
import { ConnectionStatusDot } from "../../connection/ConnectionStatusDot";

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
  const summary = (
    <View className="min-h-11 min-w-0 flex-1 flex-row items-center gap-3">
      <View className="size-6 items-center justify-center">
        {props.icon}
        <View className="absolute -right-0.5 -bottom-0.5">
          <ConnectionStatusDot
            state={props.ready ? "connected" : "available"}
            pulse={false}
            size={7}
          />
        </View>
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row flex-wrap items-baseline gap-x-2">
          <Text className="shrink font-t3-medium text-base text-foreground">{props.label}</Text>
          {props.detail ? (
            <Text className="shrink font-mono text-2xs text-foreground-muted" numberOfLines={1}>
              {props.detail}
            </Text>
          ) : null}
        </View>
        <Text className="text-sm text-foreground-secondary" numberOfLines={2}>
          {props.description}
        </Text>
      </View>
    </View>
  );
  return (
    <View
      className={cn(
        "min-h-16 flex-row items-center gap-3 bg-grouped-card px-4 py-2.5",
        props.separated && "border-t border-border-subtle",
      )}
    >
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
            size={12}
            tintColorClassName="accent-icon-subtle"
            type="monochrome"
          />
        </Pressable>
      ) : null}
    </View>
  );
}
