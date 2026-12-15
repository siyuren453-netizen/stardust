import {
  localizeReasoningDescriptorLabel,
  localizeReasoningEffortLabel,
} from "@t3tools/client-runtime/state/thread-execution";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import type { modelEffortMenu } from "../lib/providerOptions";
import { SymbolView } from "./ui/AppSymbol";
import { AppText } from "./ui/AppText";
import * as Dialog from "./ui/Dialog";
import { Menu } from "./ui/Menu";

type EffortMenu = NonNullable<ReturnType<typeof modelEffortMenu>>;
export type ModelEffortChange = NonNullable<ReturnType<EffortMenu["change"]>>;

export function ModelEffortMenu(props: {
  readonly menu: EffortMenu;
  readonly modelLabel: string;
  readonly compact?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly onChange: (change: ModelEffortChange) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { menu } = props;
  const title = localizeReasoningDescriptorLabel(menu.descriptor?.label ?? "Reasoning", messages);
  const disabled = props.disabled || menu.choices.length === 0;
  const current = menu.currentLabel ?? gt("Default");
  const label = localizeReasoningEffortLabel(current, messages) ?? current;
  const accessibilityLabel = [props.modelLabel, title, label].join(", ");
  const chip = (
    <View
      className="flex-row items-center gap-1 rounded-full bg-subtle py-1"
      style={{ paddingHorizontal: props.compact ? 6 : 9 }}
    >
      <AppText
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.85}
        className="shrink text-xs font-t3-medium text-foreground"
      >
        {label}
      </AppText>
      {!disabled ? (
        <SymbolView
          name={menu.locked ? "info.circle" : "chevron.down"}
          size={10}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      ) : null}
    </View>
  );
  const triggerStyle = {
    flexShrink: 0,
    minHeight: 44,
    minWidth: 44,
    maxWidth: props.compact ? 72 : 104,
    justifyContent: "center",
    alignItems: "center",
  } as const;
  if (disabled) {
    return (
      <View
        accessible
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled: true }}
        style={triggerStyle}
      >
        {chip}
      </View>
    );
  }
  if (menu.locked) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        style={triggerStyle}
        onPress={() =>
          Dialog.alert(
            gt("Reasoning controlled by prompt"),
            gt('Your prompt contains "ultrathink" in the text. Remove it to change this option.'),
          )
        }
      >
        {chip}
      </Pressable>
    );
  }
  return (
    <Menu
      title={props.modelLabel}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      actions={menu.choices.map((choice) => ({
        id: choice.id,
        title: localizeReasoningEffortLabel(choice.label, messages) ?? choice.label,
        state: choice.id === menu.currentValue ? "on" : "off",
      }))}
      onPressAction={({ nativeEvent }) => {
        const change = menu.change(nativeEvent.event);
        if (!change) return;
        props.onChange(change);
      }}
    >
      <View style={triggerStyle}>{chip}</View>
    </Menu>
  );
}
