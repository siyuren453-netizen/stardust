import { Pressable } from "react-native";
import { AppText } from "../../components/ui/AppText";

export function DeclineRequestButton(props: {
  readonly label: string;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      className="min-h-[44px] items-center justify-center px-3 active:opacity-60 disabled:opacity-50 android:min-h-[48px]"
    >
      <AppText className="font-t3-medium text-base text-danger-foreground">{props.label}</AppText>
    </Pressable>
  );
}
