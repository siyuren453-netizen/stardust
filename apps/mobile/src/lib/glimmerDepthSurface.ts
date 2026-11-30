import type { TextStyle, ViewStyle } from "react-native";

import type { MobileThemeAppearance } from "./mobileTheme";

export interface GlimmerDepthTokens {
  readonly isDark: boolean;
  // Core Fable 5.2 Teal Glimmer palette
  readonly bg: string;
  readonly raise: string;
  readonly sheet: string;
  readonly sheet2: string;
  readonly seg: string;
  readonly segOn: string;
  readonly line: string;
  readonly t1: string;
  readonly t2: string;
  readonly t3: string;
  readonly t4: string;
  readonly numColor: string;
  readonly numGlowColor: string | null;
  readonly lamp: string;
  readonly lampRing: string;
  readonly lampGlow: string;
  readonly lampText: string;
  readonly inv: string;
  readonly invInk: string;
  readonly invInk2: string;
  readonly bad: string;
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
  // Legacy-compatible aliases mapped strictly onto the new Teal Glimmer system (no purple/indigo)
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
  bg: "#0C0E11",
  raise: "rgba(255, 255, 255, 0.06)",
  sheet: "#17191D",
  sheet2: "#26292F",
  seg: "rgba(255, 255, 255, 0.07)",
  segOn: "rgba(255, 255, 255, 0.17)",
  line: "rgba(240, 244, 248, 0.095)",
  t1: "#F4F6F8",
  t2: "rgba(240, 244, 248, 0.72)",
  t3: "rgba(240, 244, 248, 0.54)",
  t4: "rgba(240, 244, 248, 0.24)",
  numColor: "#FFFFFF",
  numGlowColor: "rgba(255, 255, 255, 0.42)",
  lamp: "#FFFFFF",
  lampRing: "rgba(255, 255, 255, 0.18)",
  lampGlow: "rgba(255, 255, 255, 0.62)",
  lampText: "#E4E8EE",
  inv: "#F4F6F8",
  invInk: "#0C0E11",
  invInk2: "rgba(12, 14, 17, 0.62)",
  bad: "#FF6F61",
  skyStops: ["#555D6A", "#31363F", "#191C21", "#0C0E11"],
  avatarPalette: {
    violet: "#A99CF5",
    green: "#73C99A",
    coral: "#F0917B",
    rose: "#EC8FB4",
    olive: "#B7C36D",
    teal: "#62C6C0",
    sky: "#7FB6F1",
  },
  activeCardBg: "rgba(255, 255, 255, 0.06)",
  activeCardTopHighlight: "rgba(240, 244, 248, 0.1)",
  activeCardSubtleBorder: "transparent",
  heroCardBg: "rgba(255, 255, 255, 0.06)",
  heroCardTopHighlight: "rgba(240, 244, 248, 0.1)",
  groupCardBg: "rgba(255, 255, 255, 0.06)",
  groupCardTopHighlight: "transparent",
  groupCardSubtleBorder: "transparent",
  insetDividerColor: "rgba(240, 244, 248, 0.095)",
  pulseBarBg: "transparent",
  pulseBarBorder: "transparent",
  statusLiveColor: "#E4E8EE",
  statusLiveBg: "rgba(255, 255, 255, 0.12)",
  statusWarnColor: "#F4F6F8",
  statusWarnBg: "rgba(244, 246, 248, 0.14)",
  statusErrorColor: "#FF6F61",
  statusErrorBg: "rgba(255, 111, 97, 0.14)",
  statusAccentColor: "#E4E8EE",
  statusAccentBg: "rgba(255, 255, 255, 0.12)",
  iconButtonBg: "rgba(255, 255, 255, 0.07)",
  iconButtonTopHighlight: "rgba(255, 255, 255, 0.1)",
  sectionTitleColor: "rgba(240, 244, 248, 0.72)",
  subtleChipBg: "rgba(255, 255, 255, 0.07)",
  cardShadow: {},
};

const LIGHT_TEAL_GLIMMER: GlimmerDepthTokens = {
  isDark: false,
  bg: "#F6F7F9",
  raise: "rgba(255, 255, 255, 0.82)",
  sheet: "#FFFFFF",
  sheet2: "#EDEFF3",
  seg: "rgba(14, 26, 32, 0.07)",
  segOn: "#FFFFFF",
  line: "rgba(14, 26, 32, 0.1)",
  t1: "#0E1A20",
  t2: "rgba(14, 26, 32, 0.74)",
  t3: "rgba(14, 26, 32, 0.58)",
  t4: "rgba(14, 26, 32, 0.22)",
  numColor: "#0B2530",
  numGlowColor: null,
  lamp: "#0E90A8",
  lampRing: "rgba(14, 144, 168, 0.2)",
  lampGlow: "rgba(14, 144, 168, 0.42)",
  lampText: "#0A6C80",
  inv: "#0E1A20",
  invInk: "#FFFFFF",
  invInk2: "rgba(255, 255, 255, 0.68)",
  bad: "#C4321F",
  skyStops: ["#9BD2E4", "#C3E4EE", "#E6F1F5", "#F6F7F9"],
  avatarPalette: {
    violet: "#8676E2",
    green: "#3EAA75",
    coral: "#E26C52",
    rose: "#DB6491",
    olive: "#96A43C",
    teal: "#2EA49C",
    sky: "#4B90E2",
  },
  activeCardBg: "rgba(255, 255, 255, 0.82)",
  activeCardTopHighlight: "transparent",
  activeCardSubtleBorder: "rgba(14, 20, 32, 0.06)",
  heroCardBg: "rgba(255, 255, 255, 0.82)",
  heroCardTopHighlight: "transparent",
  groupCardBg: "rgba(255, 255, 255, 0.82)",
  groupCardTopHighlight: "transparent",
  groupCardSubtleBorder: "rgba(14, 20, 32, 0.06)",
  insetDividerColor: "rgba(14, 26, 32, 0.1)",
  pulseBarBg: "transparent",
  pulseBarBorder: "transparent",
  statusLiveColor: "#0A6C80",
  statusLiveBg: "rgba(14, 144, 168, 0.12)",
  statusWarnColor: "#0E1A20",
  statusWarnBg: "rgba(14, 26, 32, 0.08)",
  statusErrorColor: "#C4321F",
  statusErrorBg: "rgba(196, 50, 31, 0.1)",
  statusAccentColor: "#0A6C80",
  statusAccentBg: "rgba(14, 144, 168, 0.12)",
  iconButtonBg: "rgba(14, 26, 32, 0.06)",
  iconButtonTopHighlight: "rgba(255, 255, 255, 0.9)",
  sectionTitleColor: "rgba(14, 26, 32, 0.74)",
  subtleChipBg: "rgba(14, 26, 32, 0.07)",
  cardShadow: {},
};

export function getGlimmerDepthTokens(appearance: MobileThemeAppearance): GlimmerDepthTokens {
  return appearance === "dark" ? DARK_TEAL_GLIMMER : LIGHT_TEAL_GLIMMER;
}

/**
 * Grouped surface style used solely where Fable 5.2 specifies grouped panels (e.g. Settings groups, sheets).
 * Lists on Home, Assistants, Board, and Quota sit directly on the background with hairline dividers.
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
    backgroundColor: t.raise,
    ...(t.isDark
      ? null
      : {
          borderWidth: 0.5,
          borderColor: "rgba(14, 20, 32, 0.06)",
        }),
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
    return {
      ...base,
      textShadowColor: t.numGlowColor,
      textShadowOffset: { width: 0, height: 0 },
      textShadowRadius: size === "large" ? 24 : 16,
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
