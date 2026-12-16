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
  bg: "#000000",
  bgCanvas: "#000000",
  drawerBg: "#000000",
  raise: "#1C1C1E",
  sheet: "#1C1C1E",
  surfaceCard: "#1C1C1E",
  surfaceCardSolid: "#1C1C1E",
  pillBg: "#1C1C1E",
  surfacePill: "rgba(28, 28, 30, 0.94)",
  pillEdge: "rgba(255, 255, 255, 0.1)",
  sheet2: "#2C2C2E",
  surfaceSubtle: "rgba(255, 255, 255, 0.06)",
  bubble: "#2C2C2E",
  selectedBg: "#433620",
  scrim: "rgba(0, 0, 0, 0.56)",
  seg: "#2C2C2E",
  segOn: "#1C1C1E",
  line: "#3D3D40",
  hairline: "#3D3D40",
  hairlineStrong: "#48484A",
  t1: "#FAFAFC",
  t2: "#AEADB5",
  t3: "#98989F",
  t4: "#7C7C83",
  numColor: "#FAFAFC",
  numGlowColor: null,
  accent: "#FFB629",
  accentText: "#FFC454",
  accentSoft: "rgba(255, 191, 70, 0.17)",
  accentFg: "#19191C",
  chipActiveBg: "rgba(255, 191, 70, 0.17)",
  chipActiveFg: "#FFC454",
  delText: "#FF453A",
  quotaFill: "#FFB629",
  paceOver: "#FF453A",
  paceOverText: "#FF453A",
  paceLine: "rgba(250, 250, 252, 0.85)",
  quotaPace: "rgba(250, 250, 252, 0.85)",
  trackBg: "rgba(255, 255, 255, 0.12)",
  dispatchTray: "#1C1C1E",
  dispatchSlotIdle: "#2C2C2E",
  dispatchSlotActiveBg: "#433620",
  dispatchSlotActiveBorder: "#FFB629",
  agentMono: "#FFFFFF",
  ok: "#30D158",
  warn: "#FF9F0A",
  lamp: "#FFC454",
  lampRing: "rgba(255, 191, 70, 0.17)",
  lampGlow: "rgba(255, 182, 41, 0.32)",
  lampText: "#FFC454",
  inv: "#FAFAFC",
  invInk: "#000000",
  invInk2: "rgba(0, 0, 0, 0.68)",
  bad: "#FF453A",
  heroGradient: ["#1C1C1E", "#1C1C1E"],
  skyStops: ["#000000", "#000000", "#000000", "#000000"],
  avatarEye: "#1C1C1E",
  avatarPalette: {
    violet: "#958BCE",
    green: "#6FA689",
    coral: "#C98D7F",
    rose: "#C889A3",
    olive: "#9FA86F",
    teal: "#69A8A4",
    sky: "#7FA2C9",
  },
  activeCardBg: "#1C1C1E",
  activeCardTopHighlight: "transparent",
  activeCardSubtleBorder: "transparent",
  heroCardBg: "#1C1C1E",
  heroCardTopHighlight: "transparent",
  groupCardBg: "#1C1C1E",
  groupCardTopHighlight: "transparent",
  groupCardSubtleBorder: "transparent",
  insetDividerColor: "#3D3D40",
  pulseBarBg: "transparent",
  pulseBarBorder: "transparent",
  statusLiveColor: "#AEADB5",
  statusLiveBg: "rgba(255, 255, 255, 0.06)",
  statusWarnColor: "#FF9F0A",
  statusWarnBg: "rgba(255, 159, 10, 0.14)",
  statusErrorColor: "#FF453A",
  statusErrorBg: "rgba(255, 69, 58, 0.14)",
  statusAccentColor: "#FFC454",
  statusAccentBg: "rgba(255, 191, 70, 0.17)",
  iconButtonBg: "#1C1C1E",
  iconButtonTopHighlight: "transparent",
  sectionTitleColor: "#98989F",
  subtleChipBg: "#2C2C2E",
  cardShadow: {
    shadowColor: "#000000",
    shadowOpacity: 0,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 0,
  },
};

const LIGHT_TEAL_GLIMMER: GlimmerDepthTokens = {
  isDark: false,
  bg: "#F2F2F7",
  bgCanvas: "#F2F2F7",
  drawerBg: "#F2F2F7",
  raise: "#FFFFFF",
  sheet: "#FFFFFF",
  surfaceCard: "#FFFFFF",
  surfaceCardSolid: "#FFFFFF",
  pillBg: "#FFFFFF",
  surfacePill: "rgba(255, 255, 255, 0.94)",
  pillEdge: "rgba(0, 0, 0, 0.08)",
  sheet2: "#F1F1F4",
  surfaceSubtle: "rgba(0, 0, 0, 0.04)",
  bubble: "#E9E9EE",
  selectedBg: "#FFF0D4",
  scrim: "rgba(0, 0, 0, 0.28)",
  seg: "#E9E9EE",
  segOn: "#FFFFFF",
  line: "#DCDCE0",
  hairline: "#DCDCE0",
  hairlineStrong: "#C7C7CC",
  t1: "#19191C",
  t2: "#65656C",
  t3: "#6E6E73",
  t4: "#98989F",
  numColor: "#19191C",
  numGlowColor: null,
  accent: "#FFB629",
  accentText: "#925100",
  accentSoft: "#FFF0D4",
  accentFg: "#19191C",
  chipActiveBg: "#FFF0D4",
  chipActiveFg: "#925100",
  delText: "#D70015",
  quotaFill: "#FFB629",
  paceOver: "#D70015",
  paceOverText: "#D70015",
  paceLine: "rgba(25, 25, 28, 0.78)",
  quotaPace: "rgba(25, 25, 28, 0.78)",
  trackBg: "rgba(0, 0, 0, 0.08)",
  dispatchTray: "#E9E9EE",
  dispatchSlotIdle: "#FFFFFF",
  dispatchSlotActiveBg: "#FFFFFF",
  dispatchSlotActiveBorder: "#FFB629",
  agentMono: "#19191C",
  ok: "#248A3D",
  warn: "#C93400",
  lamp: "#925100",
  lampRing: "#FFF0D4",
  lampGlow: "rgba(255, 182, 41, 0.28)",
  lampText: "#925100",
  inv: "#19191C",
  invInk: "#FFFFFF",
  invInk2: "rgba(255, 255, 255, 0.78)",
  bad: "#D70015",
  heroGradient: ["#FFFFFF", "#FFFFFF"],
  skyStops: ["#F2F2F7", "#F2F2F7", "#F2F2F7", "#F2F2F7"],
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
  activeCardSubtleBorder: "transparent",
  heroCardBg: "#FFFFFF",
  heroCardTopHighlight: "transparent",
  groupCardBg: "#FFFFFF",
  groupCardTopHighlight: "transparent",
  groupCardSubtleBorder: "transparent",
  insetDividerColor: "#DCDCE0",
  pulseBarBg: "transparent",
  pulseBarBorder: "transparent",
  statusLiveColor: "#65656C",
  statusLiveBg: "#F1F1F4",
  statusWarnColor: "#C93400",
  statusWarnBg: "rgba(201, 52, 0, 0.08)",
  statusErrorColor: "#D70015",
  statusErrorBg: "rgba(215, 0, 21, 0.08)",
  statusAccentColor: "#925100",
  statusAccentBg: "#FFF0D4",
  iconButtonBg: "#FFFFFF",
  iconButtonTopHighlight: "transparent",
  sectionTitleColor: "#6E6E73",
  subtleChipBg: "#F1F1F4",
  cardShadow: {
    shadowColor: "#0F1724",
    shadowOpacity: 0,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 1 },
    elevation: 0,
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
    quotaFill: accent,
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
