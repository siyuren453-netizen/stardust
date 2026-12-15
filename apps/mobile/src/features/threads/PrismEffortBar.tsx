import * as Haptics from "expo-haptics";
import { useRef } from "react";
import { I18nManager, Pressable, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";

export interface PrismEffortBarChoice {
  readonly id: string;
  readonly label: string;
  readonly isDefault?: boolean | undefined;
}

export function PrismEffortBar(props: {
  readonly title: string;
  readonly choices: ReadonlyArray<PrismEffortBarChoice>;
  readonly currentValue: string | undefined;
  readonly onSelect: (choiceId: string) => void;
}) {
  const tokens = useGlimmerDepthTokens();
  const trackWidth = useRef(0);
  const lastPicked = useRef<string | undefined>(undefined);
  const count = props.choices.length;
  const found = props.choices.findIndex((choice) => choice.id === props.currentValue);
  const active =
    found >= 0
      ? found
      : Math.max(
          0,
          props.choices.findIndex((choice) => choice.isDefault),
        );
  const current = props.choices[active];
  if (!current) return null;

  const select = (index: number, previous: string | undefined) => {
    const choice = props.choices[index];
    if (!choice || choice.id === previous) return;
    lastPicked.current = choice.id;
    void Haptics.selectionAsync();
    props.onSelect(choice.id);
  };
  const drag = (x: number) => {
    if (!trackWidth.current) return;
    const fraction = x / trackWidth.current;
    const index = Math.floor((I18nManager.isRTL ? 1 - fraction : fraction) * count);
    select(Math.max(0, Math.min(count - 1, index)), lastPicked.current);
  };

  return (
    <View>
      <View className="flex-row flex-wrap items-center justify-between gap-x-2">
        <AppText className="shrink font-t3-medium text-sm">{props.title}</AppText>
        <AppText className="shrink font-t3-semibold text-sm" style={{ color: tokens.accentText }}>
          {current.label}
        </AppText>
      </View>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={props.title}
        accessibilityValue={{ min: 0, max: count - 1, now: active, text: current.label }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "increment") select(active + 1, props.currentValue);
          if (nativeEvent.actionName === "decrement") select(active - 1, props.currentValue);
        }}
        className="h-[44px] justify-center"
        onLayout={({ nativeEvent }) => {
          trackWidth.current = nativeEvent.layout.width;
        }}
        onStartShouldSetResponder={() => true}
        onResponderGrant={({ nativeEvent }) => {
          lastPicked.current = props.currentValue;
          drag(nativeEvent.locationX);
        }}
        onResponderMove={({ nativeEvent }) => drag(nativeEvent.locationX)}
      >
        <View pointerEvents="none" className="flex-row items-center">
          <View
            className="absolute h-1 rounded-full"
            style={{
              start: `${50 / count}%`,
              end: `${50 / count}%`,
              backgroundColor: tokens.trackBg,
            }}
          >
            <View
              className="h-full rounded-full"
              style={{
                width: `${(100 * active) / Math.max(1, count - 1)}%`,
                backgroundColor: tokens.accent,
              }}
            />
          </View>
          {props.choices.map((choice, index) => (
            <View key={choice.id} className="flex-1 items-center justify-center">
              <View
                className={index === active ? "size-6 rounded-full" : "size-2 rounded-full"}
                style={
                  index === active
                    ? {
                        ...tokens.cardShadow,
                        backgroundColor: tokens.surfaceCardSolid,
                        borderColor: tokens.accent,
                        borderWidth: 3,
                      }
                    : { backgroundColor: index < active ? tokens.accent : tokens.t4 }
                }
              />
            </View>
          ))}
        </View>
      </View>
      <View className="flex-row">
        {props.choices.map((choice, index) => (
          <Pressable
            key={choice.id}
            accessibilityRole="radio"
            accessibilityState={{ checked: index === active }}
            onPress={() => select(index, props.currentValue)}
            className="min-h-[44px] min-w-0 flex-1 items-center rounded-xl px-0.5 pt-1 active:bg-subtle"
          >
            <AppText
              numberOfLines={2}
              ellipsizeMode="tail"
              className="text-center font-t3-medium text-xs"
              style={{ color: index === active ? tokens.accentText : tokens.t2 }}
            >
              {choice.label}
            </AppText>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
