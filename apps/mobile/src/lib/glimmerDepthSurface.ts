import type { TextStyle, ViewStyle } from "react-native";

import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
  type MobileThemeAppearance,
  type MobileThemeVariables,
} from "./mobileTheme";

export interface GlimmerDepthTokens {
  readonly isDark: boolean;
  // Core Glimmer v3 palette (aligned with shared.css)
  readonly bg: string;
  readonly bgCanvas: string;
  readonly drawerBg: string;
  readonly raise: string;
  readonly sheet: string;
  readonly surfaceCard: string;
  readonly surfaceCardSolid: string;
  readonly pillBg: string;
  readonly surfacePill: string;
  readonly pillEdge: string;
  readonly sheet2: string;
  readonly surfaceSubtle: string;
  readonly bubble: string;
  readonly selectedBg: string;
  readonly scrim: string;
  readonly seg: string;
  readonly segOn: string;
  readonly line: string;
  readonly hairline: string;
  readonly hairlineStrong: string;
  readonly t1: string;
  readonly t2: string;
  readonly t3: string;
  readonly t4: string;
  readonly numColor: string;
  readonly numGlowColor: string | null;
  readonly accent: string;
  readonly accentText: string;
  readonly accentSoft: string;
  readonly accentFg: string;
  readonly chipActiveBg: string;
  readonly chipActiveFg: string;
  readonly delText: string;
  readonly quotaFill: string;
  readonly paceOver: string;
  readonly paceOverText: string;
  readonly paceLine: string;
  readonly quotaPace: string;
  readonly trackBg: string;
  readonly dispatchTray: string;
  readonly dispatchSlotIdle: string;
  readonly dispatchSlotActiveBg: string;
  readonly dispatchSlotActiveBorder: string;
  readonly agentMono: string;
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
  readonly avatarEye: string;
  readonly avatarPalette: {
    readonly violet: string;
    readonly green: string;
    readonly coral: string;
    readonly rose: string;
    readonly olive: string;
    readonly teal: string;
    readonly sky: string;
  };
  // Legacy-compatible aliases mapped strictly onto Glimmer v3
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
  bg: "#0F131A",
  bgCanvas: "#0F131A",
  drawerBg: "#141A24",
  raise: "#171D27",
  sheet: "#171D27",
  surfaceCard: "#171D27",
  surfaceCardSolid: "#171D27",
  pillBg: "#1A212E",
  surfacePill: "rgba(26, 33, 46, 0.94)",
  pillEdge: "rgba(255, 255, 255, 0.095)",
  sheet2: "#1F2735",
  surfaceSubtle: "rgba(255, 255, 255, 0.062)",
  bubble: "#1E283A",
  selectedBg: "#202A3C",
  scrim: "rgba(4, 7, 12, 0.56)",
  seg: "#1F2735",
  segOn: "#171D27",
  line: "rgba(255, 255, 255, 0.07)",
  hairline: "rgba(255, 255, 255, 0.07)",
  hairlineStrong: "rgba(255, 255, 255, 0.12)",
  t1: "#F1F5FA",
  t2: "#B4C0D2",
  t3: "#9BA8BE",
  t4: "#6B788E",
  numColor: "#F1F5FA",
  numGlowColor: null,
  accent: "#0A6FD6",
  accentText: "#66B4FF",
  accentSoft: "rgba(92, 174, 255, 0.16)",
  accentFg: "#FFFFFF",
  chipActiveBg: "rgba(92, 174, 255, 0.18)",
  chipActiveFg: "#7CC0FF",
  delText: "#F87171",
  quotaFill: "#7E8FA6",
  paceOver: "#F87171",
  paceOverText: "#FCA5A5",
  paceLine: "rgba(241, 245, 250, 0.85)",
  quotaPace: "rgba(241, 245, 250, 0.85)",
  trackBg: "rgba(255, 255, 255, 0.11)",
  dispatchTray: "#131821",
  dispatchSlotIdle: "#181F2C",
  dispatchSlotActiveBg: "#232E42",
  dispatchSlotActiveBorder: "#3B9EFF",
  agentMono: "#FFFFFF",
  ok: "#4CC38A",
  warn: "#F0B44C",
  lamp: "#66B4FF",
  lampRing: "rgba(92, 174, 255, 0.16)",
  lampGlow: "rgba(92, 174, 255, 0.28)",
  lampText: "#66B4FF",
  inv: "#F1F5FA",
  invInk: "#0F131A",
  invInk2: "rgba(15, 19, 26, 0.68)",
  bad: "#F87171",
  heroGradient: ["#171D27", "#171D27"],
  skyStops: ["#0F131A", "#0F131A", "#0F131A", "#0F131A"],
  avatarEye: "#171D27",
  avatarPalette: {
    violet: "#958BCE",
    green: "#6FA689",
    coral: "#C98D7F",
    rose: "#C889A3",
    olive: "#9FA86F",
    teal: "#69A8A4",
    sky: "#7FA2C9",
  },
  activeCardBg: "#171D27",
  activeCardTopHighlight: "rgba(255, 255, 255, 0.05)",
  activeCardSubtleBorder: "rgba(255, 255, 255, 0.07)",
  heroCardBg: "#171D27",
  heroCardTopHighlight: "rgba(255, 255, 255, 0.05)",
  groupCardBg: "#171D27",
  groupCardTopHighlight: "rgba(255, 255, 255, 0.05)",
  groupCardSubtleBorder: "rgba(255, 255, 255, 0.07)",
  insetDividerColor: "rgba(255, 255, 255, 0.07)",
  pulseBarBg: "transparent",
  pulseBarBorder: "transparent",
  statusLiveColor: "#B4C0D2",
  statusLiveBg: "rgba(255, 255, 255, 0.06)",
  statusWarnColor: "#B4C0D2",
  statusWarnBg: "rgba(255, 255, 255, 0.06)",
  statusErrorColor: "#F87171",
  statusErrorBg: "rgba(248, 113, 113, 0.12)",
  statusAccentColor: "#66B4FF",
  statusAccentBg: "rgba(92, 174, 255, 0.16)",
  iconButtonBg: "#1A212E",
  iconButtonTopHighlight: "rgba(255, 255, 255, 0.08)",
  sectionTitleColor: "#9BA8BE",
  subtleChipBg: "#1F2735",
  cardShadow: {
    shadowColor: "#000000",
    shadowOpacity: 0.34,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
};

const LIGHT_TEAL_GLIMMER: GlimmerDepthTokens = {
  isDark: false,
  bg: "#F4F6F9",
  bgCanvas: "#F4F6F9",
  drawerBg: "#F7F8FA",
  raise: "#FFFFFF",
  sheet: "#FFFFFF",
  surfaceCard: "#FFFFFF",
  surfaceCardSolid: "#FFFFFF",
  pillBg: "#FFFFFF",
  surfacePill: "rgba(255, 255, 255, 0.94)",
  pillEdge: "rgba(15, 23, 36, 0.085)",
  sheet2: "#EAECEF",
  surfaceSubtle: "rgba(18, 24, 34, 0.048)",
  bubble: "#E6EDF6",
  selectedBg: "#E8EEF7",
  scrim: "rgba(15, 23, 36, 0.28)",
  seg: "#EAECEF",
  segOn: "#FFFFFF",
  line: "rgba(15, 23, 36, 0.075)",
  hairline: "rgba(15, 23, 36, 0.075)",
  hairlineStrong: "rgba(15, 23, 36, 0.12)",
  t1: "#121822",
  t2: "#4B5668",
  t3: "#586477",
  t4: "#8A95A8",
  numColor: "#121822",
  numGlowColor: null,
  accent: "#0071E3",
  accentText: "#005BB8",
  accentSoft: "#E3EFFC",
  accentFg: "#FFFFFF",
  chipActiveBg: "#E1EEFC",
  chipActiveFg: "#0058B3",
  delText: "#C22727",
  quotaFill: "#647286",
  paceOver: "#DC2626",
  paceOverText: "#B91C1C",
  paceLine: "rgba(18, 24, 34, 0.78)",
  quotaPace: "rgba(18, 24, 34, 0.78)",
  trackBg: "rgba(15, 23, 36, 0.10)",
  dispatchTray: "#E6E9EE",
  dispatchSlotIdle: "#FFFFFF",
  dispatchSlotActiveBg: "#FFFFFF",
  dispatchSlotActiveBorder: "#0071E3",
  agentMono: "#121822",
  ok: "#157A42",
  warn: "#92400E",
  lamp: "#0071E3",
  lampRing: "#E3EFFC",
  lampGlow: "rgba(0, 113, 227, 0.22)",
  lampText: "#005BB8",
  inv: "#121822",
  invInk: "#FFFFFF",
  invInk2: "rgba(255, 255, 255, 0.78)",
  bad: "#C22727",
  heroGradient: ["#FFFFFF", "#FFFFFF"],
  skyStops: ["#F4F6F9", "#F4F6F9", "#F4F6F9", "#F4F6F9"],
  avatarEye: "#FFFFFF",
  avatarPalette: {
    violet: "#8378C4",
    green: "#559676",
    coral: "#BF7B6B",
    rose: "#BE7591",
    olive: "#8E9855",
    teal: "#4E9B96",
    sky: "#658DBB",
  },
  activeCardBg: "#FFFFFF",
  activeCardTopHighlight: "transparent",
  activeCardSubtleBorder: "rgba(15, 23, 36, 0.075)",
  heroCardBg: "#FFFFFF",
  heroCardTopHighlight: "transparent",
  groupCardBg: "#FFFFFF",
  groupCardTopHighlight: "transparent",
  groupCardSubtleBorder: "rgba(15, 23, 36, 0.075)",
  insetDividerColor: "rgba(15, 23, 36, 0.075)",
  pulseBarBg: "transparent",
  pulseBarBorder: "transparent",
  statusLiveColor: "#4B5668",
  statusLiveBg: "#EAECEF",
  statusWarnColor: "#4B5668",
  statusWarnBg: "#EAECEF",
  statusErrorColor: "#C22727",
  statusErrorBg: "rgba(194, 39, 39, 0.09)",
  statusAccentColor: "#005BB8",
  statusAccentBg: "#E3EFFC",
  iconButtonBg: "#FFFFFF",
  iconButtonTopHighlight: "rgba(255, 255, 255, 0.92)",
  sectionTitleColor: "#586477",
  subtleChipBg: "#EAECEF",
  cardShadow: {
    shadowColor: "#0F1724",
    shadowOpacity: 0.04,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
};

export function getGlimmerDepthTokens(
  appearance: MobileThemeAppearance,
  variables?: MobileThemeVariables,
): GlimmerDepthTokens {
  const base = appearance === "dark" ? DARK_TEAL_GLIMMER : LIGHT_TEAL_GLIMMER;
  if (!variables) return base;
  const color = (name: keyof MobileThemeVariables, fallback: string) => variables[name] ?? fallback;
  const bg = color("--color-screen", base.bg);
  const sheet = flattenThemeColor(color("--color-card", base.sheet), bg);
  const group = flattenThemeColor(color("--color-grouped-card", base.groupCardBg), bg);
  const subtle = color("--color-subtle", base.sheet2);
  const line = color("--color-border", base.line);
  const selected = color("--color-thread-selected", base.selectedBg);
  const surfaces = [bg, sheet, group];
  const t1 = themeColorWithContrast(color("--color-foreground", base.t1), surfaces);
  const t2 = themeColorWithContrast(color("--color-foreground-secondary", base.t2), surfaces);
  const t3 = themeColorWithContrast(color("--color-foreground-muted", base.t3), surfaces);
  const accent = color("--color-primary", base.accent);
  const accentText = themeColorWithContrast(
    color("--color-primary-text", base.accentText),
    surfaces,
  );
  const soft = flattenThemeColor(color("--color-inline-skill-background", base.accentSoft), sheet);
  const chipText = themeColorWithContrast(
    color("--color-inline-skill-foreground", base.chipActiveFg),
    soft,
  );
  const bad = themeColorWithContrast(color("--color-danger-foreground", base.bad), surfaces);
  return {
    ...base,
    bg,
    bgCanvas: bg,
    drawerBg: color("--color-drawer", base.drawerBg),
    raise: sheet,
    sheet,
    surfaceCard: sheet,
    surfaceCardSolid: sheet,
    pillBg: sheet,
    surfacePill: color("--color-glass-fallback", base.surfacePill),
    pillEdge: line,
    sheet2: subtle,
    surfaceSubtle: subtle,
    bubble: color("--color-user-bubble", base.bubble),
    selectedBg: selected,
    scrim: color("--color-backdrop", base.scrim),
    seg: subtle,
    segOn: sheet,
    line,
    hairline: color("--color-separator", base.hairline),
    hairlineStrong: color("--color-input-border", base.hairlineStrong),
    t1,
    t2,
    t3,
    t4: themeColorWithContrast(color("--color-foreground-tertiary", base.t4), surfaces),
    numColor: t1,
    accent,
    accentText,
    accentSoft: soft,
    accentFg: themeColorWithContrast(color("--color-primary-foreground", base.accentFg), accent),
    chipActiveBg: soft,
    chipActiveFg: chipText,
    delText: bad,
    quotaFill: t2,
    paceOver: bad,
    paceOverText: bad,
    paceLine: t1,
    quotaPace: t1,
    trackBg: color("--color-switch-inactive-track", base.trackBg),
    dispatchTray: subtle,
    dispatchSlotIdle: sheet,
    dispatchSlotActiveBg: soft,
    dispatchSlotActiveBorder: accentText,
    agentMono: t1,
    ok: themeColorWithContrast(color("--color-update-foreground", base.ok), surfaces),
    warn: themeColorWithContrast(color("--color-warning-foreground", base.warn), surfaces),
    lamp: accentText,
    lampRing: soft,
    lampGlow: themeColorWithAlpha(accent, 0.24),
    lampText: accentText,
    inv: t1,
    invInk: bg,
    invInk2: themeColorWithAlpha(bg, 0.8),
    bad,
    heroGradient: [sheet, sheet],
    skyStops: [bg, bg, bg, bg],
    avatarEye: sheet,
    activeCardBg: sheet,
    activeCardTopHighlight: line,
    activeCardSubtleBorder: line,
    heroCardBg: sheet,
    heroCardTopHighlight: line,
    groupCardBg: group,
    groupCardTopHighlight: line,
    groupCardSubtleBorder: line,
    insetDividerColor: color("--color-separator", base.insetDividerColor),
    statusLiveColor: t2,
    statusLiveBg: subtle,
    statusWarnColor: color("--color-warning-foreground", base.statusWarnColor),
    statusWarnBg: color("--color-warning", base.statusWarnBg),
    statusErrorColor: color("--color-danger-foreground", base.statusErrorColor),
    statusErrorBg: color("--color-danger", base.statusErrorBg),
    statusAccentColor: chipText,
    statusAccentBg: soft,
    iconButtonBg: sheet,
    iconButtonTopHighlight: line,
    sectionTitleColor: t3,
    subtleChipBg: subtle,
    cardShadow: {
      ...base.cardShadow,
      shadowColor: color("--color-primary-shadow", base.cardShadow.shadowColor as string),
    },
  };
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
