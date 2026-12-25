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
  // Liquid Obsidian & Silk layered surface tokens
  readonly obsidianSurfaceStart: string;
  readonly obsidianSurfaceEnd: string;
  readonly obsidianSheenColor: string;
  readonly obsidianTopHighlight: string;
  readonly obsidianBorder: string;
  readonly obsidianText: string;
  readonly obsidianTextSecondary: string;
  readonly obsidianTextMuted: string;
  readonly obsidianAccent: string;
  readonly obsidianAccentSoft: string;
  readonly obsidianBeamStart: string;
  readonly obsidianBeamEnd: string;
  readonly obsidianTrack: string;
  readonly obsidianActionPrimaryBg: string;
  readonly obsidianActionPrimaryFg: string;
  readonly obsidianActionSecondaryBg: string;
  readonly obsidianActionSecondaryBorder: string;
  readonly obsidianInputBg: string;
  readonly silkCardBg: string;
  readonly silkCardBorder: string;
  readonly silkCardTopHighlight: string;
  readonly silkPillBg: string;
  readonly silkPillBorder: string;
  readonly composerTopHighlight: string;
  readonly codeCardBg: string;
  readonly codeCardHeaderBg: string;
  readonly codeCardBorder: string;
  readonly codeCardText: string;
  readonly codeCardMuted: string;
  readonly diffAddBg: string;
  readonly diffAddBar: string;
  readonly diffAddText: string;
  readonly diffDelBg: string;
  readonly diffDelBar: string;
  readonly diffDelText: string;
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
  bg: "#0C0C0E",
  bgCanvas: "#0C0C0E",
  drawerBg: "#101013",
  raise: "#141417",
  sheet: "#141417",
  surfaceCard: "#141417",
  surfaceCardSolid: "#141417",
  pillBg: "#141417",
  surfacePill: "rgba(20, 20, 23, 0.94)",
  pillEdge: "rgba(255, 255, 255, 0.08)",
  sheet2: "#1C1C22",
  surfaceSubtle: "rgba(255, 255, 255, 0.05)",
  bubble: "#1C1C22",
  selectedBg: "#172540",
  scrim: "rgba(0, 0, 0, 0.60)",
  seg: "#1C1C22",
  segOn: "#141417",
  line: "#25252B",
  hairline: "rgba(255, 255, 255, 0.08)",
  hairlineStrong: "#33333C",
  t1: "#F4F4F6",
  t2: "#A1A1AA",
  t3: "#71717A",
  t4: "#52525B",
  numColor: "#F4F4F6",
  numGlowColor: null,
  accent: "#60A5FA",
  accentText: "#93C5FD",
  accentSoft: "rgba(96, 165, 250, 0.16)",
  accentFg: "#090B10",
  chipActiveBg: "#172540",
  chipActiveFg: "#93C5FD",
  delText: "#FB7185",
  quotaFill: "#60A5FA",
  paceOver: "#FB7185",
  paceOverText: "#FB7185",
  paceLine: "rgba(244, 244, 246, 0.85)",
  quotaPace: "rgba(244, 244, 246, 0.85)",
  trackBg: "rgba(255, 255, 255, 0.10)",
  dispatchTray: "#141417",
  dispatchSlotIdle: "#1C1C22",
  dispatchSlotActiveBg: "#172540",
  dispatchSlotActiveBorder: "#60A5FA",
  agentMono: "#F4F4F6",
  ok: "#34D399",
  warn: "#F59E0B",
  lamp: "#60A5FA",
  lampRing: "rgba(96, 165, 250, 0.16)",
  lampGlow: "rgba(96, 165, 250, 0.24)",
  lampText: "#93C5FD",
  inv: "#F4F4F6",
  invInk: "#0C0C0E",
  invInk2: "rgba(12, 12, 14, 0.68)",
  bad: "#FB7185",
  heroGradient: ["#1A1B20", "#121317"],
  skyStops: ["#0C0C0E", "#0C0C0E", "#0C0C0E", "#0C0C0E"],
  obsidianSurfaceStart: "#1A1B20",
  obsidianSurfaceEnd: "#121317",
  obsidianSheenColor: "rgba(96, 165, 250, 0.12)",
  obsidianTopHighlight: "rgba(255, 255, 255, 0.12)",
  obsidianBorder: "rgba(255, 255, 255, 0.10)",
  obsidianText: "#F4F4F6",
  obsidianTextSecondary: "#A1A1AA",
  obsidianTextMuted: "#71717A",
  obsidianAccent: "#60A5FA",
  obsidianAccentSoft: "rgba(96, 165, 250, 0.16)",
  obsidianBeamStart: "#60A5FA",
  obsidianBeamEnd: "#93C5FD",
  obsidianTrack: "rgba(255, 255, 255, 0.10)",
  obsidianActionPrimaryBg: "#F4F4F6",
  obsidianActionPrimaryFg: "#0C0C0E",
  obsidianActionSecondaryBg: "rgba(255, 255, 255, 0.08)",
  obsidianActionSecondaryBorder: "rgba(255, 255, 255, 0.12)",
  obsidianInputBg: "#1C1C22",
  silkCardBg: "#141417",
  silkCardBorder: "rgba(255, 255, 255, 0.08)",
  silkCardTopHighlight: "rgba(255, 255, 255, 0.08)",
  silkPillBg: "rgba(20, 20, 23, 0.94)",
  silkPillBorder: "rgba(255, 255, 255, 0.10)",
  composerTopHighlight: "rgba(255, 255, 255, 0.10)",
  codeCardBg: "#111114",
  codeCardHeaderBg: "#18181D",
  codeCardBorder: "rgba(255, 255, 255, 0.08)",
  codeCardText: "#F4F4F6",
  codeCardMuted: "#A1A1AA",
  diffAddBg: "rgba(16, 185, 129, 0.18)",
  diffAddBar: "#34D399",
  diffAddText: "#6EE7B7",
  diffDelBg: "rgba(244, 63, 94, 0.18)",
  diffDelBar: "#FB7185",
  diffDelText: "#FDA4AF",
  avatarEye: "#141417",
  avatarPalette: {
    violet: "#958BCE",
    green: "#6FA689",
    coral: "#C98D7F",
    rose: "#C889A3",
    olive: "#9FA86F",
    teal: "#69A8A4",
    sky: "#7FA2C9",
  },
  activeCardBg: "#141417",
  activeCardTopHighlight: "transparent",
  activeCardSubtleBorder: "transparent",
  heroCardBg: "#141417",
  heroCardTopHighlight: "transparent",
  groupCardBg: "#141417",
  groupCardTopHighlight: "transparent",
  groupCardSubtleBorder: "transparent",
  insetDividerColor: "#25252B",
  pulseBarBg: "transparent",
  pulseBarBorder: "transparent",
  statusLiveColor: "#A1A1AA",
  statusLiveBg: "rgba(255, 255, 255, 0.06)",
  statusWarnColor: "#F59E0B",
  statusWarnBg: "rgba(245, 158, 11, 0.14)",
  statusErrorColor: "#FB7185",
  statusErrorBg: "rgba(251, 113, 133, 0.14)",
  statusAccentColor: "#93C5FD",
  statusAccentBg: "rgba(96, 165, 250, 0.16)",
  iconButtonBg: "#141417",
  iconButtonTopHighlight: "transparent",
  sectionTitleColor: "#71717A",
  subtleChipBg: "#1C1C22",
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
  bg: "#F7F7F5",
  bgCanvas: "#F7F7F5",
  drawerBg: "#F1F1EE",
  raise: "#FFFFFF",
  sheet: "#FFFFFF",
  surfaceCard: "#FFFFFF",
  surfaceCardSolid: "#FFFFFF",
  pillBg: "#FFFFFF",
  surfacePill: "rgba(255, 255, 255, 0.96)",
  pillEdge: "rgba(20, 20, 19, 0.08)",
  sheet2: "#EFEFEC",
  surfaceSubtle: "rgba(20, 20, 19, 0.04)",
  bubble: "#E5E5E0",
  selectedBg: "#EDF3FF",
  scrim: "rgba(20, 20, 19, 0.28)",
  seg: "#EFEFEC",
  segOn: "#FFFFFF",
  line: "#E5E5E0",
  hairline: "rgba(20, 20, 19, 0.08)",
  hairlineStrong: "#D6D6CF",
  t1: "#141413",
  t2: "#5E5E59",
  t3: "#85857F",
  t4: "#9E9E98",
  numColor: "#141413",
  numGlowColor: null,
  accent: "#2563EB",
  accentText: "#1D4ED8",
  accentSoft: "rgba(37, 99, 235, 0.10)",
  accentFg: "#FFFFFF",
  chipActiveBg: "#EDF3FF",
  chipActiveFg: "#1D4ED8",
  delText: "#DC2626",
  quotaFill: "#2563EB",
  paceOver: "#DC2626",
  paceOverText: "#B91C1C",
  paceLine: "rgba(20, 20, 19, 0.78)",
  quotaPace: "rgba(20, 20, 19, 0.78)",
  trackBg: "rgba(20, 20, 19, 0.08)",
  dispatchTray: "#EFEFEC",
  dispatchSlotIdle: "#FFFFFF",
  dispatchSlotActiveBg: "#FFFFFF",
  dispatchSlotActiveBorder: "#2563EB",
  agentMono: "#141413",
  ok: "#10B981",
  warn: "#D97706",
  lamp: "#2563EB",
  lampRing: "rgba(37, 99, 235, 0.10)",
  lampGlow: "rgba(37, 99, 235, 0.14)",
  lampText: "#1D4ED8",
  inv: "#18181B",
  invInk: "#FFFFFF",
  invInk2: "rgba(255, 255, 255, 0.78)",
  bad: "#DC2626",
  heroGradient: ["#FFFFFF", "#FBFBF9"],
  skyStops: ["#F7F7F5", "#F7F7F5", "#F7F7F5", "#F7F7F5"],
  obsidianSurfaceStart: "#FFFFFF",
  obsidianSurfaceEnd: "#FBFBF9",
  obsidianSheenColor: "rgba(37, 99, 235, 0.05)",
  obsidianTopHighlight: "rgba(255, 255, 255, 0.96)",
  obsidianBorder: "rgba(20, 20, 19, 0.10)",
  obsidianText: "#141413",
  obsidianTextSecondary: "#5E5E59",
  obsidianTextMuted: "#85857F",
  obsidianAccent: "#2563EB",
  obsidianAccentSoft: "rgba(37, 99, 235, 0.10)",
  obsidianBeamStart: "#2563EB",
  obsidianBeamEnd: "#60A5FA",
  obsidianTrack: "rgba(20, 20, 19, 0.08)",
  obsidianActionPrimaryBg: "#18181B",
  obsidianActionPrimaryFg: "#FFFFFF",
  obsidianActionSecondaryBg: "#EFEFEC",
  obsidianActionSecondaryBorder: "rgba(20, 20, 19, 0.10)",
  obsidianInputBg: "#F4F4F0",
  silkCardBg: "#FFFFFF",
  silkCardBorder: "rgba(20, 20, 19, 0.08)",
  silkCardTopHighlight: "rgba(255, 255, 255, 0.96)",
  silkPillBg: "#FFFFFF",
  silkPillBorder: "rgba(20, 20, 19, 0.08)",
  composerTopHighlight: "rgba(255, 255, 255, 0.92)",
  codeCardBg: "#F3F3EF",
  codeCardHeaderBg: "#EAEAE4",
  codeCardBorder: "rgba(20, 20, 19, 0.08)",
  codeCardText: "#141413",
  codeCardMuted: "#5E5E59",
  diffAddBg: "rgba(16, 185, 129, 0.12)",
  diffAddBar: "#10B981",
  diffAddText: "#047857",
  diffDelBg: "rgba(220, 38, 38, 0.10)",
  diffDelBar: "#DC2626",
  diffDelText: "#B91C1C",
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
  insetDividerColor: "#E5E5E0",
  pulseBarBg: "transparent",
  pulseBarBorder: "transparent",
  statusLiveColor: "#5E5E59",
  statusLiveBg: "#EFEFEC",
  statusWarnColor: "#D97706",
  statusWarnBg: "rgba(217, 119, 6, 0.09)",
  statusErrorColor: "#DC2626",
  statusErrorBg: "rgba(220, 38, 38, 0.08)",
  statusAccentColor: "#1D4ED8",
  statusAccentBg: "#EDF3FF",
  iconButtonBg: "#FFFFFF",
  iconButtonTopHighlight: "transparent",
  sectionTitleColor: "#85857F",
  subtleChipBg: "#EFEFEC",
  cardShadow: {
    shadowColor: "#141413",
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
  const isDefaultGlimmer = bg.toLowerCase() === base.bg.toLowerCase();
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
    pillEdge: isDefaultGlimmer ? base.pillEdge : line,
    sheet2: subtle,
    surfaceSubtle: isDefaultGlimmer ? base.surfaceSubtle : subtle,
    bubble: color("--color-user-bubble", base.bubble),
    selectedBg: selected,
    scrim: color("--color-backdrop", base.scrim),
    seg: subtle,
    segOn: sheet,
    line,
    hairline: isDefaultGlimmer ? base.hairline : color("--color-separator", base.hairline),
    hairlineStrong: color("--color-input-border", base.hairlineStrong),
    t1,
    t2,
    t3,
    t4: themeColorWithContrast(color("--color-foreground-tertiary", base.t4), surfaces),
    numColor: t1,
    accent,
    accentText,
    accentSoft: isDefaultGlimmer ? base.accentSoft : soft,
    accentFg: themeColorWithContrast(color("--color-primary-foreground", base.accentFg), accent, 3),
    chipActiveBg: soft,
    chipActiveFg: chipText,
    delText: bad,
    quotaFill: accent,
    paceOver: bad,
    paceOverText: bad,
    paceLine: t1,
    quotaPace: t1,
    trackBg: isDefaultGlimmer ? base.trackBg : color("--color-switch-inactive-track", base.trackBg),
    dispatchTray: subtle,
    dispatchSlotIdle: sheet,
    dispatchSlotActiveBg: soft,
    dispatchSlotActiveBorder: accentText,
    agentMono: t1,
    ok: themeColorWithContrast(base.ok, surfaces),
    warn: themeColorWithContrast(color("--color-warning-foreground", base.warn), surfaces),
    lamp: accentText,
    lampRing: soft,
    lampGlow: isDefaultGlimmer ? base.lampGlow : themeColorWithAlpha(accent, 0.2),
    lampText: accentText,
    inv: isDefaultGlimmer ? base.inv : t1,
    invInk: isDefaultGlimmer ? base.invInk : bg,
    invInk2: themeColorWithAlpha(isDefaultGlimmer ? base.invInk : bg, 0.8),
    bad,
    heroGradient: isDefaultGlimmer ? base.heroGradient : [sheet, sheet],
    skyStops: [bg, bg, bg, bg],
    ...(isDefaultGlimmer
      ? {}
      : {
          obsidianSurfaceStart: sheet,
          obsidianSurfaceEnd: sheet,
          obsidianSheenColor: themeColorWithAlpha(accent, appearance === "dark" ? 0.1 : 0.05),
          obsidianBorder: line,
          obsidianText: t1,
          obsidianTextSecondary: t2,
          obsidianTextMuted: t3,
          obsidianAccent: accent,
          obsidianAccentSoft: soft,
          obsidianActionPrimaryBg: appearance === "dark" ? t1 : "#18181B",
          obsidianActionPrimaryFg: appearance === "dark" ? bg : "#FFFFFF",
          obsidianActionSecondaryBg: subtle,
          obsidianActionSecondaryBorder: line,
          obsidianInputBg: subtle,
        }),
    silkCardBg: sheet,
    silkCardBorder: isDefaultGlimmer ? base.silkCardBorder : line,
    silkPillBg: isDefaultGlimmer
      ? base.silkPillBg
      : color("--color-glass-fallback", base.silkPillBg),
    silkPillBorder: isDefaultGlimmer ? base.silkPillBorder : line,
    avatarEye: sheet,
    activeCardBg: sheet,
    activeCardTopHighlight: line,
    activeCardSubtleBorder: line,
    heroCardBg: sheet,
    heroCardTopHighlight: line,
    groupCardBg: group,
    groupCardTopHighlight: line,
    groupCardSubtleBorder: line,
    insetDividerColor: isDefaultGlimmer
      ? base.insetDividerColor
      : color("--color-separator", base.insetDividerColor),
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
      shadowColor: isDefaultGlimmer
        ? (base.cardShadow.shadowColor as string)
        : color("--color-primary-shadow", base.cardShadow.shadowColor as string),
    },
  };
}

/**
 * Surface style used for grouped panels (Settings groups, sheets) and card-based consoles.
 */
export function getGlimmerDepthCardStyle(
  appearance: MobileThemeAppearance,
  variant: "active" | "group" | "hero" = "group",
  borderRadius = 20,
): ViewStyle {
  const t = getGlimmerDepthTokens(appearance);
  if (variant === "hero") {
    return {
      borderRadius,
      backgroundColor: t.obsidianSurfaceStart,
      borderWidth: 0.5,
      borderColor: t.obsidianBorder,
      ...t.cardShadow,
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
    fontSize: 34,
    lineHeight: 41,
    fontWeight: "700",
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
          fontSize: 34,
          lineHeight: 40,
          fontWeight: "600",
          letterSpacing: -1.2,
          color: t.numColor,
          fontVariant: ["tabular-nums"],
          includeFontPadding: false,
        }
      : {
          fontSize: 22,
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
