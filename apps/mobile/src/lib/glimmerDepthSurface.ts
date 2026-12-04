import type { TextStyle, ViewStyle } from "react-native";

import type { MobileThemeAppearance } from "./mobileTheme";

export interface GlimmerDepthTokens {
  readonly isDark: boolean;
  // Core Glimmer B-edition Apple Cobalt palette
  readonly bg: string;
  readonly raise: string;
  readonly sheet: string;
  readonly sheet2: string;
  readonly bubble: string;
  readonly seg: string;
  readonly segOn: string;
  readonly line: string;
  readonly t1: string;
  readonly t2: string;
  readonly t3: string;
  readonly t4: string;
  readonly numColor: string;
  readonly numGlowColor: string | null;
  readonly accent: string;
  readonly ok: string;
  readonly warn: string;
  readonly lamp: string;
  readonly lampRing: string;
  readonly lampGlow: string;
  readonly lampText: string;
  readonly inv: string;
  readonly invInk: string;
  readonly invInk2: string;
  readonly bad: string;
  readonly heroGradient: readonly [string, string];
  readonly skyStops: readonly [string, string, string, string];
  readonly avatarPalette: {
    readonly violet: string;
    readonly green: string;
    readonly coral: string;
    readonly rose: string;
    readonly olive: string;
    readonly teal: string;
    readonly sky: string;
  };
  // Legacy-compatible aliases mapped strictly onto the Cobalt B system
  readonly activeCardBg: string;
  readonly activeCardTopHighlight: string;
  readonly activeCardSubtleBorder: string;
  readonly heroCardBg: string;
  readonly heroCardTopHighlight: string;
  readonly groupCardBg: string;
  readonly groupCardTopHighlight: string;
  readonly groupCardSubtleBorder: string;
  readonly insetDividerColor: string;
  readonly pulseBarBg: string;
  readonly pulseBarBorder: string;
  readonly statusLiveColor: string;
  readonly statusLiveBg: string;
  readonly statusWarnColor: string;
  readonly statusWarnBg: string;
  readonly statusErrorColor: string;
  readonly statusErrorBg: string;
  readonly statusAccentColor: string;
  readonly statusAccentBg: string;
  readonly iconButtonBg: string;
  readonly iconButtonTopHighlight: string;
  readonly sectionTitleColor: string;
  readonly subtleChipBg: string;
  readonly cardShadow: ViewStyle;
}

const DARK_TEAL_GLIMMER: GlimmerDepthTokens = {
  isDark: true,
  bg: "#18191C",
  raise: "#1E1F23",
  sheet: "#1E1F23",
  sheet2: "#25272C",
  bubble: "#25272C",
  seg: "rgba(255, 255, 255, 0.05)",
  segOn: "#2B2D32",
  line: "#2B2D32",
  t1: "#ECEDF0",
  t2: "#A4A7AE",
  t3: "#8E9199",
  // Non-text guide lines and borders only (>=3.01:1 on #1E1F23); never use for readable text.
  t4: "#696C74",
  numColor: "#ECEDF0",
  numGlowColor: null,
  accent: "#6EA2FF",
  ok: "#4CC38A",
  warn: "#F0B44C",
  lamp: "#6EA2FF",
  lampRing: "rgba(110, 162, 255, 0.16)",
  lampGlow: "rgba(110, 162, 255, 0.28)",
  lampText: "#6EA2FF",
  inv: "#ECEDF0",
  invInk: "#18191C",
  invInk2: "rgba(24, 25, 28, 0.68)",
  bad: "#F26B60",
  heroGradient: ["#1E1F23", "#1E1F23"],
  skyStops: ["#18191C", "#18191C", "#18191C", "#18191C"],
  avatarPalette: {
    violet: "#A99CF5",
    green: "#73C99A",
    coral: "#F0917B",
    rose: "#EC8FB4",
    olive: "#B7C36D",
    teal: "#62C6C0",
    sky: "#7FB6F1",
  },
  activeCardBg: "#1E1F23",
  activeCardTopHighlight: "rgba(255, 255, 255, 0.05)",
  activeCardSubtleBorder: "#2B2D32",
  heroCardBg: "#1E1F23",
  heroCardTopHighlight: "rgba(255, 255, 255, 0.05)",
  groupCardBg: "#1E1F23",
  groupCardTopHighlight: "rgba(255, 255, 255, 0.05)",
  groupCardSubtleBorder: "#2B2D32",
  insetDividerColor: "#2B2D32",
  pulseBarBg: "transparent",
  pulseBarBorder: "transparent",
  statusLiveColor: "#4CC38A",
  statusLiveBg: "rgba(76, 195, 138, 0.14)",
  statusWarnColor: "#F0B44C",
  statusWarnBg: "rgba(240, 180, 76, 0.13)",
  statusErrorColor: "#F26B60",
  statusErrorBg: "rgba(242, 107, 96, 0.12)",
  statusAccentColor: "#6EA2FF",
  statusAccentBg: "rgba(110, 162, 255, 0.16)",
  iconButtonBg: "rgba(255, 255, 255, 0.06)",
  iconButtonTopHighlight: "rgba(255, 255, 255, 0.08)",
  sectionTitleColor: "#A4A7AE",
  subtleChipBg: "rgba(255, 255, 255, 0.05)",
  cardShadow: {},
};

const LIGHT_TEAL_GLIMMER: GlimmerDepthTokens = {
  isDark: false,
  bg: "#F7F7F8",
  raise: "#FFFFFF",
  sheet: "#FFFFFF",
  sheet2: "#EFEFF2",
  bubble: "#F1F2F4",
  seg: "rgba(0, 0, 0, 0.045)",
  segOn: "#FFFFFF",
  line: "#E7E7EA",
  t1: "#18181B",
  t2: "#5F6169",
  t3: "#65676E",
  // Non-text guide lines and borders only (>=3.04:1 on #FFFFFF); never use for readable text.
  t4: "#90939B",
  numColor: "#18181B",
  numGlowColor: null,
  accent: "#2563EB",
  ok: "#157A42",
  warn: "#92400E",
  lamp: "#2563EB",
  lampRing: "rgba(37, 99, 235, 0.16)",
  lampGlow: "rgba(37, 99, 235, 0.25)",
  lampText: "#2563EB",
  inv: "#18181B",
  invInk: "#FFFFFF",
  invInk2: "rgba(255, 255, 255, 0.78)",
  bad: "#C81E1E",
  heroGradient: ["#FFFFFF", "#FFFFFF"],
  skyStops: ["#F7F7F8", "#F7F7F8", "#F7F7F8", "#F7F7F8"],
  avatarPalette: {
    violet: "#8676E2",
    green: "#3EAA75",
    coral: "#E26C52",
    rose: "#DB6491",
    olive: "#96A43C",
    teal: "#2EA49C",
    sky: "#4B90E2",
  },
  activeCardBg: "#FFFFFF",
  activeCardTopHighlight: "transparent",
  activeCardSubtleBorder: "#E7E7EA",
  heroCardBg: "#FFFFFF",
  heroCardTopHighlight: "transparent",
  groupCardBg: "#FFFFFF",
  groupCardTopHighlight: "transparent",
  groupCardSubtleBorder: "#E7E7EA",
  insetDividerColor: "#E7E7EA",
  pulseBarBg: "transparent",
  pulseBarBorder: "transparent",
  statusLiveColor: "#157A42",
  statusLiveBg: "rgba(21, 122, 66, 0.1)",
  statusWarnColor: "#92400E",
  statusWarnBg: "rgba(217, 119, 6, 0.12)",
  statusErrorColor: "#C81E1E",
  statusErrorBg: "rgba(200, 30, 30, 0.09)",
  statusAccentColor: "#2563EB",
  statusAccentBg: "rgba(37, 99, 235, 0.09)",
  iconButtonBg: "rgba(0, 0, 0, 0.045)",
  iconButtonTopHighlight: "rgba(255, 255, 255, 0.92)",
  sectionTitleColor: "#5F6169",
  subtleChipBg: "rgba(0, 0, 0, 0.045)",
  cardShadow: {
    shadowColor: "#0F1724",
    shadowOpacity: 0.045,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
};

export function getGlimmerDepthTokens(appearance: MobileThemeAppearance): GlimmerDepthTokens {
  return appearance === "dark" ? DARK_TEAL_GLIMMER : LIGHT_TEAL_GLIMMER;
}

/**
 * Apple Cobalt B surface style used for grouped panels (Settings groups, sheets) and Scheme A
 * card-based command consoles such as the Task Board (2x2 KPI tiles and 16px rounded task cards).
 */
export function getGlimmerDepthCardStyle(
  appearance: MobileThemeAppearance,
  variant: "active" | "group" | "hero" = "group",
  borderRadius = 24,
): ViewStyle {
  const t = getGlimmerDepthTokens(appearance);
  if (variant === "hero") {
    return {
      borderRadius,
      backgroundColor: t.inv,
    };
  }
  return {
    borderRadius,
    backgroundColor: t.sheet,
    borderWidth: 0.5,
    borderColor: t.line,
    ...t.cardShadow,
  };
}

export const GLIMMER_TABULAR_NUM_STYLE: TextStyle = {
  fontVariant: ["tabular-nums"],
  includeFontPadding: false,
};

export function getGlimmerLargeTitleStyle(appearance: MobileThemeAppearance): TextStyle {
  const t = getGlimmerDepthTokens(appearance);
  return {
    fontSize: 34,
    lineHeight: 41,
    fontWeight: "700",
    letterSpacing: 0.3,
    color: t.t1,
    includeFontPadding: false,
  };
}

export function getGlimmerHeaderTitleStyle(appearance: MobileThemeAppearance): TextStyle {
  const t = getGlimmerDepthTokens(appearance);
  return {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: "700",
    letterSpacing: 0.2,
    color: t.t1,
    includeFontPadding: false,
  };
}

export function getGlimmerHeroTimerStyle(
  appearance: MobileThemeAppearance,
  size: "large" | "compact" = "large",
): TextStyle {
  const t = getGlimmerDepthTokens(appearance);
  const base: TextStyle =
    size === "large"
      ? {
          fontSize: 60,
          lineHeight: 62,
          fontWeight: "600",
          letterSpacing: -1.2,
          color: t.numColor,
          fontVariant: ["tabular-nums"],
          includeFontPadding: false,
        }
      : {
          fontSize: 24,
          lineHeight: 28,
          fontWeight: "600",
          letterSpacing: -0.3,
          color: t.numColor,
          fontVariant: ["tabular-nums"],
          includeFontPadding: false,
        };
  if (t.numGlowColor) {
    // Expand the text layout rect so the glow fades before hitting RNText's iOS bounds clip.
    const bleedHorizontal = size === "large" ? 14 : 10;
    const bleedVertical = size === "large" ? 10 : 6;
    return {
      ...base,
      paddingHorizontal: bleedHorizontal,
      paddingVertical: bleedVertical,
      marginHorizontal: -bleedHorizontal,
      marginVertical: -bleedVertical,
      textShadowColor: t.numGlowColor,
      textShadowOffset: { width: 0, height: 0 },
      textShadowRadius: size === "large" ? 6 : 4,
    };
  }
  return base;
}

export function formatGlimmerClockDuration(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function resolveGlimmerSkyIntensity(input: {
  readonly hasRunningTask: boolean;
  readonly isOnline: boolean;
}): number {
  if (input.hasRunningTask) return 1;
  if (input.isOnline) return 0.3;
  return 0;
}
