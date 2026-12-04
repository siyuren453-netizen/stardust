import { AppText } from "./AppText";
import { View, Pressable } from "react-native";
import { SymbolView, type AppSymbolName } from "./AppSymbol";
export function PageAction(props: {
  label: string;
  icon: AppSymbolName;
  onPress: () => void;
  badge?: number;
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
          <View className="absolute -right-0.5 -top-0.5 min-w-[17px] items-center rounded-full bg-danger-foreground px-1">
            <AppText className="font-t3-bold text-[11px] leading-[17px] text-white">
              {props.badge}
            </AppText>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}
