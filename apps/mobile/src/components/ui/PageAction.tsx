import { View, Pressable } from "react-native";
import { SymbolView, type AppSymbolName } from "./AppSymbol";
export function PageAction(props: {
  label: string;
  icon: AppSymbolName;
  onPress: () => void;
  badge?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      className="size-11 items-center justify-center"
    >
      <View className="size-9 items-center justify-center rounded-full bg-subtle-strong">
        <SymbolView name={props.icon} size={18} tintColorClassName="accent-icon" />
        {props.badge ? (
          <View className="absolute right-0 top-0 size-2.5 rounded-full bg-danger-foreground" />
        ) : null}
      </View>
    </Pressable>
  );
}
