import * as Haptics from "expo-haptics";
import { msg, useGT, useLocale, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { themeDisplayLabel } from "@t3tools/shared/themePalettes";

import { SymbolView } from "../../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../../components/ui/AppText";
import { GlimmerPixelFox } from "../../../../components/ui/GlimmerPixelFox";
import { ThemedSwitch } from "../../../../components/ui/ThemedSwitch";
import { getGlimmerDepthTokens } from "../../../../lib/glimmerDepthSurface";
import { SettingsSection } from "../../components/SettingsSection";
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
    themeVariables,
    keepScreenAwake,
    setKeepScreenAwake,
    statusFoxEnabled,
    setStatusFoxEnabled,
    reduceMotionMode,
    setReduceMotionMode,
  } = useAppearancePreferences();

  const tokens = getGlimmerDepthTokens(themeAppearance, themeVariables);
  const themes = MOBILE_THEME_OPTIONS;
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
      <View
        accessibilityRole="radiogroup"
        testID="appearance-mode-segment"
        style={{
          flexDirection: "row",
          gap: 4,
          padding: 4,
          borderRadius: 12,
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
                borderRadius: 8,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
                backgroundColor: selected ? tokens.segOn : "transparent",
                paddingHorizontal: 4,
                paddingVertical: 4,
                opacity: pressed ? 0.78 : 1,
              })}
            >
              {mode.icon ? (
                <SymbolView
                  name={mode.icon}
                  size={14}
                  tintColor={selected ? tokens.accentText : tokens.t2}
                />
              ) : null}
              <Text
                style={{
                  flexShrink: 1,
                  textAlign: "center",
                  fontSize: 14,
                  lineHeight: 18,
                  fontWeight: "500",
                  color: selected ? tokens.accentText : tokens.t2,
                }}
              >
                {m(mode.label)}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <SettingsSection title={gt("Display & companion")} showDividers dividerInsetLeft={16}>
        <View
          testID="appearance-display-card"
          className="min-h-12 flex-row items-center gap-3 px-4 py-2"
        >
          <Text className="min-w-0 flex-1 text-base">{gt("Keep screen awake")}</Text>
          <ThemedSwitch
            accessibilityLabel={gt("Keep screen awake")}
            value={keepScreenAwake}
            onValueChange={(next) => {
              void Haptics.selectionAsync();
              setKeepScreenAwake(next);
            }}
          />
        </View>
        <View className="min-h-12 flex-row items-center gap-3 px-4 py-2">
          <Text className="min-w-0 flex-1 text-base">{gt("Status fox")}</Text>
          <GlimmerPixelFox pose="idle" scale={2} />
          <ThemedSwitch
            accessibilityLabel={gt("Status fox")}
            value={statusFoxEnabled}
            onValueChange={(next) => {
              void Haptics.selectionAsync();
              setStatusFoxEnabled(next);
            }}
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Reduce motion")}
          accessibilityValue={{ text: reduceMotionLabel }}
          onPress={cycleReduceMotion}
          className="min-h-12 flex-row items-center gap-2 px-4 py-2 active:opacity-70"
        >
          <Text className="min-w-0 flex-1 text-base">{gt("Reduce motion")}</Text>
          <Text className="max-w-[44%] text-right text-sm text-foreground-secondary">
            {reduceMotionLabel}
          </Text>
          <SymbolView name="chevron.right" size={14} tintColor={tokens.t3} />
        </Pressable>
      </SettingsSection>

      <SettingsSection title={gt("Themes")}>
        <View
          testID="appearance-theme-grid"
          accessibilityLabel={gt("{count} themes", { count: themes.length })}
          className="flex-row flex-wrap gap-1 p-2"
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
                className="min-h-11 min-w-[124px] grow basis-[47%] flex-row items-center gap-2 rounded-lg px-2 py-1.5 active:opacity-75"
                style={{ backgroundColor: selected ? tokens.accentSoft : "transparent" }}
              >
                <View className="h-5 w-8 flex-row overflow-hidden rounded-md border border-border-subtle">
                  <View style={{ flex: 1, backgroundColor: swatch[0] }} />
                  <View style={{ flex: 1, backgroundColor: swatch[1] }} />
                  <View style={{ flex: 1, backgroundColor: swatch[2] }} />
                </View>
                <Text
                  className="min-w-0 flex-1 text-sm"
                  style={{ color: selected ? tokens.accentText : tokens.t1 }}
                >
                  {label}
                </Text>
                {selected ? (
                  <SymbolView name="checkmark" size={14} tintColor={tokens.accentText} />
                ) : null}
              </Pressable>
            );
          })}
          {themes.length % 2 === 1 ? <View className="grow basis-[47%]" /> : null}
        </View>
      </SettingsSection>
    </View>
  );
}
