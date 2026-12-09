import * as Haptics from "expo-haptics";
import { msg, useGT, useLocale, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { themeDisplayLabel } from "@t3tools/shared/themePalettes";

import { SymbolView } from "../../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../../components/ui/AppText";
import { GlimmerPixelFox } from "../../../../components/ui/GlimmerPixelFox";
import { ThemedSwitch } from "../../../../components/ui/ThemedSwitch";
import {
  getGlimmerDepthTokens,
  GLIMMER_TABULAR_NUM_STYLE,
} from "../../../../lib/glimmerDepthSurface";
import {
  getMobileThemeSwatchColors,
  MOBILE_THEME_OPTIONS,
  type MobileThemeMode,
} from "../../../../lib/mobileTheme";
import type { MessageResolver } from "../../../../i18n/messages";
import { useAppearancePreferences } from "../AppearancePreferencesProvider";

const THEME_NAMES: Readonly<Record<string, string>> = {
  "rainy-window": msg("Glimmer", { $context: "color theme name" }),
  ink: msg("Ink", { $context: "color theme name" }),
  "glimmer-celadon": msg("Celadon", { $context: "color theme name" }),
  "glimmer-paper": msg("Paper", { $context: "color theme name" }),
  stardust: msg("Night Voyage", { $context: "color theme name" }),
  apple: msg("Mica", { $context: "color theme name" }),
  graphite: msg("Graphite", { $context: "color theme name" }),
  mist: msg("Mist", { $context: "color theme name" }),
  harbor: msg("Harbor", { $context: "color theme name" }),
  ember: msg("Ember", { $context: "color theme name" }),
  ocean: msg("Ocean", { $context: "color theme name" }),
  grove: msg("Grove", { $context: "color theme name" }),
  "t3-chat": msg("Classic Chat", { $context: "color theme name" }),
};

function themeName(
  theme: { readonly id: string; readonly label: string; readonly labelZh?: string },
  resolve: MessageResolver,
  locale: string,
) {
  if (theme.labelZh && locale.toLowerCase().startsWith("zh")) {
    return themeDisplayLabel(theme, locale);
  }
  const name = THEME_NAMES[theme.id];
  return name === undefined ? theme.label : resolve(name);
}

const APPEARANCE_MODES: ReadonlyArray<{
  readonly id: MobileThemeMode;
  readonly label: string;
  readonly icon?: "sun.max" | "moon";
}> = [
  { id: "light", label: msg("Light", { $context: "light appearance" }), icon: "sun.max" },
  { id: "dark", label: msg("Dark", { $context: "dark appearance" }), icon: "moon" },
  { id: "system", label: msg("System", { $context: "appearance follows the system" }) },
];

export function ThemeAppearanceSection() {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const {
    isReady,
    setThemeIdForBothAppearances,
    setThemeMode,
    themeAppearance,
    themeId,
    themeMode,
    keepScreenAwake,
    setKeepScreenAwake,
    statusFoxEnabled,
    setStatusFoxEnabled,
    reduceMotionMode,
    setReduceMotionMode,
  } = useAppearancePreferences();

  const tokens = getGlimmerDepthTokens(themeAppearance);
  const themes = MOBILE_THEME_OPTIONS;
  const swatchBorderColor =
    themeAppearance === "dark" ? "rgba(255, 255, 255, 0.18)" : "rgba(15, 23, 36, 0.14)";
  const swatchDividerColor =
    themeAppearance === "dark" ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 36, 0.08)";

  const cycleReduceMotion = () => {
    void Haptics.selectionAsync();
    const next =
      reduceMotionMode === "system" ? "on" : reduceMotionMode === "on" ? "off" : "system";
    setReduceMotionMode(next);
  };

  const reduceMotionLabel =
    reduceMotionMode === "on"
      ? gt("On")
      : reduceMotionMode === "off"
        ? gt("Off")
        : gt("Follow system");

  return (
    <View style={{ gap: 14 }}>
      {/* 手机-06: 明暗模式分段条（浅色 / 深色 / 跟随系统） */}
      <View
        accessibilityRole="radiogroup"
        testID="appearance-mode-segment"
        style={{
          flexDirection: "row",
          gap: 4,
          padding: 4,
          borderRadius: 16,
          backgroundColor: tokens.surfaceSubtle,
        }}
      >
        {APPEARANCE_MODES.map((mode) => {
          const selected = mode.id === themeMode;
          return (
            <Pressable
              key={mode.id}
              accessibilityRole="radio"
              accessibilityLabel={m(mode.label)}
              accessibilityState={{ checked: selected, disabled: !isReady }}
              disabled={!isReady}
              onPress={() => {
                void Haptics.selectionAsync();
                setThemeMode(mode.id);
              }}
              style={({ pressed }) => ({
                flex: 1,
                minHeight: 44,
                borderRadius: 12,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
                backgroundColor: selected
                  ? themeAppearance === "dark"
                    ? "#232C3B"
                    : tokens.sheet
                  : "transparent",
                opacity: pressed ? 0.78 : 1,
                ...(selected && themeAppearance === "light" ? tokens.cardShadow : {}),
              })}
            >
              {mode.icon ? (
                <SymbolView
                  name={mode.icon}
                  size={14}
                  tintColor={selected ? tokens.t1 : tokens.t2}
                />
              ) : null}
              <Text
                numberOfLines={1}
                style={{
                  fontSize: 14,
                  lineHeight: 18,
                  fontWeight: "500",
                  color: selected ? tokens.t1 : tokens.t2,
                }}
              >
                {m(mode.label)}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* 手机-06: 13 套主题两列三段色卡网格 */}
      <View style={{ gap: 6 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 2,
          }}
        >
          <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: "500", color: tokens.t3 }}>
            {gt("Themes")}
          </Text>
          <Text
            style={[
              GLIMMER_TABULAR_NUM_STYLE,
              { fontSize: 13, lineHeight: 18, fontWeight: "500", color: tokens.t3 },
            ]}
          >
            {gt("{count} themes", { count: themes.length })}
          </Text>
        </View>

        <View
          testID="appearance-theme-grid"
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 7,
          }}
        >
          {themes.map((theme) => {
            const selected = theme.id === themeId;
            const swatch = getMobileThemeSwatchColors(theme.id, themeAppearance);
            const label = themeName(theme, m, locale);
            return (
              <Pressable
                key={theme.id}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ selected, disabled: !isReady }}
                disabled={!isReady}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setThemeIdForBothAppearances(theme.id);
                }}
                style={({ pressed }) => ({
                  flexGrow: 1,
                  flexBasis: "47%",
                  minHeight: 46,
                  paddingVertical: 5,
                  paddingLeft: 6,
                  paddingRight: 8,
                  borderRadius: 14,
                  backgroundColor: selected ? tokens.accentSoft : tokens.sheet,
                  borderWidth: 1.5,
                  borderColor: selected ? tokens.accent : "transparent",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 9,
                  opacity: pressed ? 0.76 : 1,
                })}
              >
                <View
                  style={{
                    width: 52,
                    height: 30,
                    borderRadius: 8,
                    overflow: "hidden",
                    flexDirection: "row",
                    borderWidth: 1,
                    borderColor: swatchBorderColor,
                    flexShrink: 0,
                  }}
                >
                  <View style={{ flex: 1.5, height: "100%", backgroundColor: swatch[0] }} />
                  <View
                    style={{
                      flex: 1.25,
                      height: "100%",
                      backgroundColor: swatch[1],
                      borderLeftWidth: 1,
                      borderLeftColor: swatchDividerColor,
                    }}
                  />
                  <View style={{ flex: 0.85, height: "100%", backgroundColor: swatch[2] }} />
                </View>

                <Text
                  numberOfLines={1}
                  style={{
                    flex: 1,
                    fontSize: 14,
                    lineHeight: 18,
                    fontWeight: "500",
                    color: selected ? tokens.accentText : tokens.t1,
                  }}
                >
                  {label}
                </Text>

                {selected ? (
                  <SymbolView name="checkmark" size={14} tintColor={tokens.accentText} />
                ) : null}
              </Pressable>
            );
          })}
          {themes.length % 2 === 1 ? <View style={{ flexGrow: 1, flexBasis: "47%" }} /> : null}
        </View>
      </View>

      {/* 手机-06: 显示与陪伴单层分组卡（无解释性小字，微光蓝开关） */}
      <View style={{ gap: 6 }}>
        <Text
          style={{
            paddingHorizontal: 2,
            fontSize: 13,
            lineHeight: 18,
            fontWeight: "500",
            color: tokens.t3,
          }}
        >
          {gt("Display & companion")}
        </Text>
        <View
          testID="appearance-display-card"
          style={{
            backgroundColor: tokens.sheet,
            borderRadius: 20,
            paddingHorizontal: 14,
            paddingVertical: 2,
          }}
        >
          <View
            style={{
              minHeight: 46,
              paddingVertical: 6,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: "500", color: tokens.t1 }}>
              {gt("Keep screen awake")}
            </Text>
            <ThemedSwitch
              accessibilityLabel={gt("Keep screen awake")}
              value={keepScreenAwake}
              onValueChange={(next) => {
                void Haptics.selectionAsync();
                setKeepScreenAwake(next);
              }}
            />
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Status fox")}
            onPress={() => {
              void Haptics.selectionAsync();
              setStatusFoxEnabled(!statusFoxEnabled);
            }}
            style={({ pressed }) => ({
              minHeight: 46,
              paddingVertical: 6,
              borderTopWidth: 1,
              borderTopColor: tokens.line,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              opacity: pressed ? 0.72 : 1,
            })}
          >
            <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: "500", color: tokens.t1 }}>
              {gt("Status fox")}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <GlimmerPixelFox pose="idle" scale={2} />
              <Text style={{ fontSize: 13.5, lineHeight: 18, color: tokens.t2 }}>
                {statusFoxEnabled ? gt("Enabled") : gt("Off")}
              </Text>
              <SymbolView name="chevron.right" size={14} tintColor={tokens.t3} />
            </View>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Reduce motion")}
            onPress={cycleReduceMotion}
            style={({ pressed }) => ({
              minHeight: 46,
              paddingVertical: 6,
              borderTopWidth: 1,
              borderTopColor: tokens.line,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              opacity: pressed ? 0.72 : 1,
            })}
          >
            <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: "500", color: tokens.t1 }}>
              {gt("Reduce motion")}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Text style={{ fontSize: 13.5, lineHeight: 18, color: tokens.t2 }}>
                {reduceMotionLabel}
              </Text>
              <SymbolView name="chevron.right" size={14} tintColor={tokens.t3} />
            </View>
          </Pressable>
        </View>
      </View>
    </View>
  );
}
