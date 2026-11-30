import { useNavigation, useRoute } from "@react-navigation/native";
import { use, type ComponentProps } from "react";
import { Platform, useWindowDimensions, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText } from "../../../components/ui/AppText";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { RowPressable } from "../../../components/ui/RowPressable";
import { cn } from "../../../lib/cn";
import { getGlimmerDepthTokens } from "../../../lib/glimmerDepthSurface";
import { useAppearancePreferences } from "../appearance/AppearancePreferencesProvider";
import type { SettingsLegalDocumentTarget, SettingsPageTarget } from "./settings-page-targets";
import { SettingsSidebarContext } from "./SettingsSection";
import { openSettings } from "../settings-navigation";

export function SettingsRow(props: {
  readonly disabled?: boolean;
  readonly icon: ComponentProps<typeof ListRow>["icon"];
  readonly label: string;
  readonly value?: string;
  readonly valuePosition?: "below" | "trailing";
  readonly target?: SettingsPageTarget;
  readonly fullScreenTarget?: SettingsLegalDocumentTarget;
  readonly onPress?: () => void;
}) {
  const navigation = useNavigation();
  const sidebar = use(SettingsSidebarContext);
  const { themeId, themeAppearance } = useAppearancePreferences();
  const { fontScale } = useWindowDimensions();
  // The Settings list opens pages in place of the detail column; a page's own rows push below.
  const inList = ["Home", "Settings"].includes(useRoute().name);
  const valueBelow =
    props.valuePosition === "below" ||
    (props.valuePosition === undefined && Platform.OS === "android");
  const content = {
    icon: props.icon,
    label: props.label,
    description: valueBelow ? props.value : undefined,
    detail: valueBelow ? undefined : props.value,
    disabled: props.disabled,
  };
  const onPress = () => {
    if (props.target) {
      if (inList) openSettings(navigation, props.target);
      else navigation.navigate(props.target);
    } else if (props.fullScreenTarget) {
      navigation.navigate(props.fullScreenTarget);
    } else {
      props.onPress?.();
    }
  };
  if (sidebar) {
    const selected = props.target !== undefined && props.target === sidebar.selected;
    return (
      <RowPressable
        accessibilityRole="button"
        accessibilityLabel={[props.label, props.value].filter(Boolean).join(", ")}
        accessibilityState={{ disabled: Boolean(props.disabled), selected }}
        disabled={props.disabled}
        onPress={onPress}
        className={cn("rounded-2xl", selected && "bg-thread-selected")}
      >
        <ListRowLayout {...content} />
      </RowPressable>
    );
  }
  if (themeId === "rainy-window") {
    const tokens = getGlimmerDepthTokens(themeAppearance);
    const stackDetail = fontScale >= 1.5;
    return (
      <RowPressable
        accessibilityRole="button"
        accessibilityLabel={[content.label, content.description, content.detail]
          .filter(Boolean)
          .join(", ")}
        accessibilityState={{ disabled: Boolean(content.disabled) }}
        disabled={content.disabled}
        onPress={onPress}
        android_ripple={{ color: tokens.subtleChipBg }}
        unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
        className="bg-transparent active:opacity-75"
      >
        <View
          className={cn(
            "min-h-14 flex-row items-center gap-3.5 px-4 py-3.5",
            content.description && "min-h-18",
            content.disabled && "opacity-45",
          )}
        >
          {content.icon ? (
            <View
              className="h-8 w-8 shrink-0 items-center justify-center rounded-[10px]"
              style={{ backgroundColor: tokens.subtleChipBg }}
            >
              <SymbolView
                name={content.icon}
                size={17}
                tintColorClassName="accent-icon"
                type="monochrome"
                weight="regular"
              />
            </View>
          ) : null}
          <View className="min-w-0 flex-1 gap-0.5">
            <AppText textRole="body" className="text-foreground">
              {content.label}
            </AppText>
            {content.description ? (
              <AppText textRole="footnote" className="text-foreground-muted">
                {content.description}
              </AppText>
            ) : null}
            {content.detail && stackDetail ? (
              <AppText textRole="footnote" className="text-foreground-muted">
                {content.detail}
              </AppText>
            ) : null}
          </View>
          {content.detail && !stackDetail ? (
            <AppText
              textRole="footnote"
              className="max-w-[40%] shrink text-right text-foreground-muted"
              numberOfLines={1}
              ellipsizeMode="middle"
            >
              {content.detail}
            </AppText>
          ) : null}
          <SymbolView
            name="chevron.right"
            size={13}
            tintColorClassName="accent-chevron"
            type="monochrome"
            weight="semibold"
          />
        </View>
      </RowPressable>
    );
  }
  return <ListRow {...content} onPress={onPress} />;
}
