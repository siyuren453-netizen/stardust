import { useNavigation, useRoute } from "@react-navigation/native";
import { use, type ComponentProps } from "react";
import { Platform, useWindowDimensions, View } from "react-native";
import { useResolveClassNames } from "uniwind";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText } from "../../../components/ui/AppText";
import type { ListRow } from "../../../components/ui/ListRow";
import { RowPressable } from "../../../components/ui/RowPressable";
import { cn } from "../../../lib/cn";
import { useGlimmerDepthTokens } from "../../../lib/useGlimmerDepthTokens";
import { useAppearancePreferences } from "../appearance/AppearancePreferencesProvider";
import type { SettingsLegalDocumentTarget, SettingsPageTarget } from "./settings-page-targets";
import { SettingsSidebarContext } from "./SettingsSection";
import { resetRootStack } from "../../../lib/root-stack-reset";
import { settingsNavigationState } from "../settings-navigation";
import { pushSettings } from "../push-settings";

export function SettingsRow(props: {
  readonly disabled?: boolean;
  readonly icon: ComponentProps<typeof ListRow>["icon"];
  readonly label: string;
  readonly value?: string;
  readonly valuePosition?: "below" | "trailing";
  readonly showOnlineDot?: boolean;
  readonly target?: SettingsPageTarget;
  readonly fullScreenTarget?: SettingsLegalDocumentTarget;
  readonly onPress?: () => void;
}) {
  const navigation = useNavigation();
  const sidebar = use(SettingsSidebarContext);
  const { themeAppearance } = useAppearancePreferences();
  const tokens = useGlimmerDepthTokens(themeAppearance);
  const { fontScale } = useWindowDimensions();
  const rippleStyle = useResolveClassNames("bg-subtle-strong");
  // The Settings list opens pages in place of the detail column; a page's own rows push below.
  const inList = ["Home", "Settings"].includes(useRoute().name);
  const valueBelow =
    props.valuePosition === "below" ||
    (props.valuePosition === undefined && Platform.OS === "android");
  const stackDetail = !valueBelow && fontScale >= 1.5;
  const description = valueBelow ? props.value : undefined;
  const detail = valueBelow ? undefined : props.value;
  const detailDotColor = props.showOnlineDot ? tokens.ok : undefined;

  const onPress = () => {
    if (props.target) {
      const page = props.target;
      if (inList && sidebar)
        resetRootStack(navigation, (state) => settingsNavigationState(state, page));
      else pushSettings(navigation, page);
    } else if (props.fullScreenTarget) {
      navigation.navigate(props.fullScreenTarget);
    } else {
      props.onPress?.();
    }
  };

  const rowContent = (showChevron: boolean) => (
    <View
      className={cn(
        "flex-row items-center gap-3 px-4 py-2.5",
        description || (detail && stackDetail) ? "min-h-[58px]" : "min-h-[48px]",
        props.disabled && "opacity-45",
      )}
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
      ) : null}
      <View className="min-w-0 flex-1 gap-0.5">
        <AppText
          textRole="body"
          className="font-t3-medium text-[15.5px]"
          style={{ color: tokens.t1, letterSpacing: -0.1 }}
        >
          {props.label}
        </AppText>
        {description ? (
          <AppText textRole="footnote" style={{ color: tokens.t2 }}>
            {description}
          </AppText>
        ) : null}
        {(detail || detailDotColor) && stackDetail ? (
          <View className="flex-row items-center gap-1.5 pt-0.5">
            {detailDotColor ? (
              <View
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: detailDotColor,
                }}
              />
            ) : null}
            {detail ? (
              <AppText textRole="footnote" style={{ color: tokens.t2 }}>
                {detail}
              </AppText>
            ) : null}
          </View>
        ) : null}
      </View>
      {(detail || detailDotColor) && !stackDetail ? (
        <View className="max-w-[44%] shrink flex-row items-center justify-end gap-1.5">
          {detailDotColor ? (
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: detailDotColor,
              }}
            />
          ) : null}
          {detail ? (
            <AppText
              textRole="footnote"
              numberOfLines={1}
              className="shrink text-right"
              style={{ color: tokens.t2 }}
            >
              {detail}
            </AppText>
          ) : null}
        </View>
      ) : null}
      {showChevron ? (
        <SymbolView
          name="chevron.right"
          size={13}
          tintColor={tokens.t3}
          type="monochrome"
          weight="semibold"
        />
      ) : null}
    </View>
  );

  if (sidebar) {
    const selected = props.target !== undefined && props.target === sidebar.selected;
    return (
      <RowPressable
        accessibilityRole="button"
        accessibilityLabel={[props.label, props.value].filter(Boolean).join(", ")}
        accessibilityState={{ disabled: Boolean(props.disabled), selected }}
        disabled={props.disabled}
        onPress={onPress}
        style={{
          borderRadius: 14,
          borderCurve: "continuous",
          backgroundColor: selected ? tokens.selectedBg : "transparent",
        }}
      >
        {rowContent(false)}
      </RowPressable>
    );
  }
  return (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={[props.label, props.value].filter(Boolean).join(", ")}
      accessibilityState={{ disabled: Boolean(props.disabled) }}
      disabled={props.disabled}
      onPress={onPress}
      android_ripple={{ color: rippleStyle.backgroundColor }}
      unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
      style={{ backgroundColor: tokens.groupCardBg }}
    >
      {rowContent(true)}
    </RowPressable>
  );
}
