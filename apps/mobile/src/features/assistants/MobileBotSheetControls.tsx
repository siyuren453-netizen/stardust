import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Sheet } from "../../components/ui/Sheet";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";

export function BotSheet(props: {
  title: string;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <Sheet title={props.title} onClose={props.onClose} dismissDisabled={props.busy}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-4 pb-10 pt-3"
      >
        {props.children}
      </ScreenScrollView>
    </Sheet>
  );
}

export function BotAction(props: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  selected?: boolean;
  children?: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled, selected: props.selected }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={`min-h-11 max-w-full flex-row items-center justify-center gap-2 rounded-lg px-3 py-1.5 active:opacity-65 ${props.selected ? "bg-primary" : "bg-subtle"} ${props.disabled ? "opacity-50" : ""}`}
    >
      {props.children}
      <AppText
        className={
          props.selected
            ? "shrink text-center font-t3-medium text-sm text-primary-foreground"
            : "shrink text-center font-t3-medium text-sm text-foreground"
        }
      >
        {props.label}
      </AppText>
    </Pressable>
  );
}

export function BotField(props: {
  label: string;
  value: string;
  change: (text: string) => void;
  multiline?: boolean;
  disabled?: boolean;
}) {
  return (
    <AppTextInput
      accessibilityLabel={props.label}
      placeholder={props.label}
      value={props.value}
      onChangeText={props.change}
      multiline={props.multiline}
      editable={!props.disabled}
      textAlignVertical={props.multiline ? "top" : "center"}
      className={`rounded-xl border-0 bg-grouped-card px-3 text-foreground ${props.multiline ? "min-h-24 max-h-60 py-3" : "min-h-11"}`}
    />
  );
}

export function BotSection(props: { title: string; children: ReactNode }) {
  return (
    <View className="gap-2">
      <AppText accessibilityRole="header" className="font-t3-medium text-sm text-foreground-muted">
        {props.title}
      </AppText>
      {props.children}
    </View>
  );
}

export function BotError({ error }: { error: string | null }) {
  return error ? (
    <AppText accessibilityRole="alert" className="text-danger-foreground">
      {error}
    </AppText>
  ) : null;
}
