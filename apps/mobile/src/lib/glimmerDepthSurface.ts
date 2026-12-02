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
  bg: "#0A0B0E",
  raise: "#15171D",
  sheet: "#15171D",
  sheet2: "#191C22",
  bubble: "#1E222A",
  seg: "rgba(255, 255, 255, 0.06)",
  segOn: "#1D2028",
  line: "rgba(255, 255, 255, 0.075)",
  t1: "#F3F5F8",
  t2: "#A0A7B4",
  t3: "#858E9E",
  // Non-text guide lines and borders only (3.01:1); never use for readable text.
  t4: "#555E6E",
  numColor: "#F3F5F8",
  numGlowColor: null,
  accent: "#3B9EFF",
  ok: "#32D583",
  warn: "#FBBF24",
  lamp: "#3B9EFF",
  lampRing: "rgba(59, 158, 255, 0.16)",
  lampGlow: "rgba(59, 158, 255, 0.28)",
  lampText: "#3B9EFF",
  inv: "#F3F5F8",
  invInk: "#0A0B0E",
  invInk2: "rgba(10, 11, 14, 0.64)",
  bad: "#F97066",
  heroGradient: ["#16325C", "#10213E"],
  skyStops: ["#151822", "#11131A", "#0D0E13", "#0A0B0E"],
  avatarPalette: {
    violet: "#A99CF5",
    green: "#73C99A",
    coral: "#F0917B",
    rose: "#EC8FB4",
    olive: "#B7C36D",
    teal: "#62C6C0",
    sky: "#7FB6F1",
  },
  activeCardBg: "#15171D",
  activeCardTopHighlight: "rgba(255, 255, 255, 0.06)",
  activeCardSubtleBorder: "rgba(255, 255, 255, 0.075)",
  heroCardBg: "#15171D",
  heroCardTopHighlight: "rgba(255, 255, 255, 0.06)",
  groupCardBg: "#15171D",
  groupCardTopHighlight: "rgba(255, 255, 255, 0.06)",
  groupCardSubtleBorder: "rgba(255, 255, 255, 0.075)",
  insetDividerColor: "rgba(255, 255, 255, 0.075)",
  pulseBarBg: "transparent",
  pulseBarBorder: "transparent",
  statusLiveColor: "#32D583",
  statusLiveBg: "rgba(50, 213, 131, 0.14)",
  statusWarnColor: "#FBBF24",
  statusWarnBg: "rgba(251, 191, 36, 0.13)",
  statusErrorColor: "#F97066",
  statusErrorBg: "rgba(249, 112, 102, 0.12)",
  statusAccentColor: "#3B9EFF",
  statusAccentBg: "rgba(59, 158, 255, 0.14)",
  iconButtonBg: "rgba(255, 255, 255, 0.06)",
  iconButtonTopHighlight: "rgba(255, 255, 255, 0.08)",
  sectionTitleColor: "#A0A7B4",
  subtleChipBg: "rgba(255, 255, 255, 0.06)",
  cardShadow: {},
};

const LIGHT_TEAL_GLIMMER: GlimmerDepthTokens = {
  isDark: false,
  bg: "#F1F3F7",
  raise: "rgba(255, 255, 255, 0.96)",
  sheet: "#FFFFFF",
  sheet2: "#EBEEF4",
  bubble: "#EBF0F7",
  seg: "rgba(15, 23, 36, 0.065)",
  segOn: "#FFFFFF",
  line: "rgba(15, 23, 36, 0.09)",
  t1: "#111317",
  t2: "#4E5562",
  t3: "#5E6674",
  // Non-text guide lines and borders only (3.04:1); never use for readable text.
  t4: "#8891A0",
  numColor: "#111317",
  numGlowColor: null,
  accent: "#0071E3",
  ok: "#12945B",
  warn: "#9A4306",
  lamp: "#0071E3",
  lampRing: "rgba(0, 113, 227, 0.18)",
  lampGlow: "rgba(0, 113, 227, 0.28)",
  lampText: "#0066CC",
  inv: "#181D26",
  invInk: "#FFFFFF",
  invInk2: "rgba(255, 255, 255, 0.78)",
  bad: "#B91C1C",
  heroGradient: ["#0B6EDB", "#1F52C7"],
  skyStops: ["#DCEBFF", "#E8F1FC", "#EFF3F8", "#F1F3F7"],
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
  activeCardSubtleBorder: "rgba(15, 23, 36, 0.09)",
  heroCardBg: "#FFFFFF",
  heroCardTopHighlight: "transparent",
  groupCardBg: "#FFFFFF",
  groupCardTopHighlight: "transparent",
  groupCardSubtleBorder: "rgba(15, 23, 36, 0.09)",
  insetDividerColor: "rgba(15, 23, 36, 0.085)",
  pulseBarBg: "transparent",
  pulseBarBorder: "transparent",
  statusLiveColor: "#12945B",
  statusLiveBg: "rgba(18, 148, 91, 0.1)",
  statusWarnColor: "#9A4306",
  statusWarnBg: "rgba(154, 67, 6, 0.1)",
  statusErrorColor: "#B91C1C",
  statusErrorBg: "rgba(185, 28, 28, 0.09)",
  statusAccentColor: "#0066CC",
  statusAccentBg: "rgba(0, 102, 204, 0.095)",
  iconButtonBg: "rgba(15, 23, 36, 0.065)",
  iconButtonTopHighlight: "rgba(255, 255, 255, 0.92)",
  sectionTitleColor: "#4E5562",
  subtleChipBg: "rgba(15, 23, 36, 0.065)",
  cardShadow: {
    shadowColor: "#0F1724",
    shadowOpacity: 0.055,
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
