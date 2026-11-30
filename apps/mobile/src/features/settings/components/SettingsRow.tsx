import { useNavigation, useRoute } from "@react-navigation/native";
import { use, type ComponentProps } from "react";
import { Platform, useWindowDimensions, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText } from "../../../components/ui/AppText";
import { GlimmerLampDot } from "../../../components/ui/GlimmerLampDot";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { RowPressable } from "../../../components/ui/RowPressable";
import { cn } from "../../../lib/cn";
import { GLIMMER_TABULAR_NUM_STYLE, getGlimmerDepthTokens } from "../../../lib/glimmerDepthSurface";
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
  readonly showOnlineDot?: boolean;
  readonly target?: SettingsPageTarget;
  readonly fullScreenTarget?: SettingsLegalDocumentTarget;
  readonly onPress?: () => void;
}) {
  const navigation = useNavigation();
  const sidebar = use(SettingsSidebarContext);
  const { themeId, themeAppearance } = useAppearancePreferences();
  const { fontScale } = useWindowDimensions();
  const isRainyWindow = !sidebar && themeId === "rainy-window";
  // The Settings list opens pages in place of the detail column; a page's own rows push below.
  const inList = ["Home", "Settings"].includes(useRoute().name);
  const valueBelow =
    props.valuePosition === "below" ||
    (!isRainyWindow && props.valuePosition === undefined && Platform.OS === "android");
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
  if (isRainyWindow) {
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
        android_ripple={{ color: tokens.seg }}
        unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
        className="bg-transparent active:opacity-65"
      >
        <View
          style={{
            minHeight: content.description ? 64 : 52,
            paddingLeft: 16,
            paddingRight: 14,
            paddingVertical: 12,
            flexDirection: "row",
            alignItems: "center",
            gap: 13,
            opacity: content.disabled ? 0.45 : 1,
          }}
        >
          {content.icon ? (
            <View
              style={{
                width: 24,
                height: 24,
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <SymbolView
                name={content.icon}
                size={21}
                tintColor={tokens.t2}
                type="monochrome"
                weight="regular"
              />
            </View>
          ) : null}
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <AppText
              style={{
                fontSize: 17,
                lineHeight: 22,
                fontWeight: "400",
                color: tokens.t1,
              }}
            >
              {content.label}
            </AppText>
            {content.description ? (
              <AppText style={{ fontSize: 13, lineHeight: 18, color: tokens.t2 }}>
                {content.description}
              </AppText>
            ) : null}
            {content.detail && stackDetail ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                {props.showOnlineDot ? (
                  <GlimmerLampDot appearance={themeAppearance} size="sm" />
                ) : null}
                <AppText
                  style={[
                    GLIMMER_TABULAR_NUM_STYLE,
                    { fontSize: 13, lineHeight: 18, color: tokens.t2 },
                  ]}
                >
                  {content.detail}
                </AppText>
              </View>
            ) : null}
          </View>
          {!stackDetail && (content.detail || props.showOnlineDot) ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                maxWidth: "46%",
                flexShrink: 1,
              }}
            >
              {props.showOnlineDot ? (
                <GlimmerLampDot appearance={themeAppearance} size="sm" />
              ) : null}
              {content.detail ? (
                <AppText
                  style={[
                    GLIMMER_TABULAR_NUM_STYLE,
                    {
                      flexShrink: 1,
                      fontSize: 15,
                      lineHeight: 20,
                      fontWeight: "400",
                      color: tokens.t2,
                      textAlign: "right",
                    },
                  ]}
                  numberOfLines={1}
                  ellipsizeMode="middle"
                >
                  {content.detail}
                </AppText>
              ) : null}
            </View>
          ) : null}
          <SymbolView
            name="chevron.right"
            size={13}
            tintColor={tokens.t4}
            type="monochrome"
            weight="semibold"
          />
        </View>
      </RowPressable>
    );
  }
  return <ListRow {...content} onPress={onPress} />;
}
