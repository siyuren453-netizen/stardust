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
  bg: "#0B0E14",
  bgCanvas: "#0B0E14",
  drawerBg: "#0B0E14",
  raise: "#161B24",
  sheet: "#161B24",
  surfaceCard: "#161B24",
  surfaceCardSolid: "#161B24",
  pillBg: "#161B24",
  surfacePill: "rgba(22, 27, 36, 0.94)",
  pillEdge: "rgba(255, 255, 255, 0.1)",
  sheet2: "#202736",
  surfaceSubtle: "rgba(255, 255, 255, 0.06)",
  bubble: "#202736",
  selectedBg: "#162A4A",
  scrim: "rgba(0, 0, 0, 0.56)",
  seg: "#202736",
  segOn: "#161B24",
  line: "#273042",
  hairline: "#273042",
  hairlineStrong: "#37435B",
  t1: "#F3F4F6",
  t2: "#9CA3AF",
  t3: "#7B8698",
  t4: "#7C7C83",
  numColor: "#F3F4F6",
  numGlowColor: null,
  accent: "#3B82F6",
  accentText: "#60A5FA",
  accentSoft: "rgba(59, 130, 246, 0.16)",
  accentFg: "#FFFFFF",
  chipActiveBg: "#162A4A",
  chipActiveFg: "#60A5FA",
  delText: "#FB7185",
  quotaFill: "#3B82F6",
  paceOver: "#FB7185",
  paceOverText: "#FB7185",
  paceLine: "rgba(250, 250, 252, 0.85)",
  quotaPace: "rgba(250, 250, 252, 0.85)",
  trackBg: "rgba(255, 255, 255, 0.12)",
  dispatchTray: "#161B24",
  dispatchSlotIdle: "#202736",
  dispatchSlotActiveBg: "#162A4A",
  dispatchSlotActiveBorder: "#3B82F6",
  agentMono: "#FFFFFF",
  ok: "#34D399",
  warn: "#F59E0B",
  lamp: "#60A5FA",
  lampRing: "rgba(59, 130, 246, 0.16)",
  lampGlow: "rgba(59, 130, 246, 0.28)",
  lampText: "#60A5FA",
  inv: "#F3F4F6",
  invInk: "#0B0E14",
  invInk2: "rgba(0, 0, 0, 0.68)",
  bad: "#FB7185",
  heroGradient: ["#182338", "#0B0F19"],
  skyStops: ["#0B0E14", "#0B0E14", "#0B0E14", "#0B0E14"],
  obsidianSurfaceStart: "#182338",
  obsidianSurfaceEnd: "#0B0F19",
  obsidianSheenColor: "rgba(96, 165, 250, 0.22)",
  obsidianTopHighlight: "rgba(147, 197, 253, 0.30)",
  obsidianBorder: "rgba(147, 197, 253, 0.16)",
  obsidianText: "#F8FAFC",
  obsidianTextSecondary: "rgba(226, 232, 240, 0.82)",
  obsidianTextMuted: "rgba(148, 163, 184, 0.84)",
  obsidianAccent: "#7DD3FC",
  obsidianAccentSoft: "rgba(56, 189, 248, 0.18)",
  obsidianBeamStart: "#38BDF8",
  obsidianBeamEnd: "#93C5FD",
  obsidianTrack: "rgba(255, 255, 255, 0.12)",
  obsidianActionPrimaryBg: "#F8FAFC",
  obsidianActionPrimaryFg: "#0B0F19",
  obsidianActionSecondaryBg: "rgba(255, 255, 255, 0.09)",
  obsidianActionSecondaryBorder: "rgba(255, 255, 255, 0.16)",
  obsidianInputBg: "rgba(255, 255, 255, 0.09)",
  silkCardBg: "#161B24",
  silkCardBorder: "rgba(148, 163, 184, 0.18)",
  silkCardTopHighlight: "rgba(191, 219, 254, 0.12)",
  silkPillBg: "rgba(22, 29, 43, 0.94)",
  silkPillBorder: "rgba(148, 163, 184, 0.22)",
  composerTopHighlight: "rgba(191, 219, 254, 0.22)",
  codeCardBg: "#0C111C",
  codeCardHeaderBg: "#131B2C",
  codeCardBorder: "rgba(148, 163, 184, 0.18)",
  codeCardText: "#E5ECF6",
  codeCardMuted: "#94A3B8",
  diffAddBg: "rgba(16, 185, 129, 0.18)",
  diffAddBar: "#34D399",
  diffAddText: "#6EE7B7",
  diffDelBg: "rgba(244, 63, 94, 0.18)",
  diffDelBar: "#FB7185",
  diffDelText: "#FDA4AF",
  avatarEye: "#161B24",
  avatarPalette: {
    violet: "#958BCE",
    green: "#6FA689",
    coral: "#C98D7F",
    rose: "#C889A3",
    olive: "#9FA86F",
    teal: "#69A8A4",
    sky: "#7FA2C9",
  },
  activeCardBg: "#161B24",
  activeCardTopHighlight: "transparent",
  activeCardSubtleBorder: "transparent",
  heroCardBg: "#161B24",
  heroCardTopHighlight: "transparent",
  groupCardBg: "#161B24",
  groupCardTopHighlight: "transparent",
  groupCardSubtleBorder: "transparent",
  insetDividerColor: "#273042",
  pulseBarBg: "transparent",
  pulseBarBorder: "transparent",
  statusLiveColor: "#9CA3AF",
  statusLiveBg: "rgba(255, 255, 255, 0.06)",
  statusWarnColor: "#F59E0B",
  statusWarnBg: "rgba(245, 158, 11, 0.14)",
  statusErrorColor: "#FB7185",
  statusErrorBg: "rgba(251, 113, 133, 0.14)",
  statusAccentColor: "#60A5FA",
  statusAccentBg: "rgba(59, 130, 246, 0.16)",
  iconButtonBg: "#161B24",
  iconButtonTopHighlight: "transparent",
  sectionTitleColor: "#7B8698",
  subtleChipBg: "#202736",
  cardShadow: {
    shadowColor: "#0B0E14",
    shadowOpacity: 0,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 0,
  },
};

const LIGHT_TEAL_GLIMMER: GlimmerDepthTokens = {
  isDark: false,
  bg: "#F2F4F7",
  bgCanvas: "#F2F4F7",
  drawerBg: "#F2F4F7",
  raise: "#FFFFFF",
  sheet: "#FFFFFF",
  surfaceCard: "#FFFFFF",
  surfaceCardSolid: "#FFFFFF",
  pillBg: "#FFFFFF",
  surfacePill: "rgba(255, 255, 255, 0.94)",
  pillEdge: "rgba(0, 0, 0, 0.08)",
  sheet2: "#E9EDF2",
  surfaceSubtle: "rgba(0, 0, 0, 0.04)",
  bubble: "#DFE5EC",
  selectedBg: "#E6F2FF",
  scrim: "rgba(0, 0, 0, 0.28)",
  seg: "#DFE5EC",
  segOn: "#FFFFFF",
  line: "#E2E8F0",
  hairline: "#E2E8F0",
  hairlineStrong: "#CBD5E1",
  t1: "#111827",
  t2: "#6B7280",
  t3: "#8E97A6",
  t4: "#7B8698",
  numColor: "#111827",
  numGlowColor: null,
  accent: "#007AFF",
  accentText: "#0066D6",
  accentSoft: "#E6F2FF",
  accentFg: "#FFFFFF",
  chipActiveBg: "#E6F2FF",
  chipActiveFg: "#0066D6",
  delText: "#E11D48",
  quotaFill: "#007AFF",
  paceOver: "#E11D48",
  paceOverText: "#D70015",
  paceLine: "rgba(25, 25, 28, 0.78)",
  quotaPace: "rgba(25, 25, 28, 0.78)",
  trackBg: "rgba(0, 0, 0, 0.08)",
  dispatchTray: "#DFE5EC",
  dispatchSlotIdle: "#FFFFFF",
  dispatchSlotActiveBg: "#FFFFFF",
  dispatchSlotActiveBorder: "#007AFF",
  agentMono: "#111827",
  ok: "#10B981",
  warn: "#D97706",
  lamp: "#0066D6",
  lampRing: "#E6F2FF",
  lampGlow: "rgba(0, 122, 255, 0.22)",
  lampText: "#0066D6",
  inv: "#111827",
  invInk: "#FFFFFF",
  invInk2: "rgba(255, 255, 255, 0.78)",
  bad: "#D70015",
  heroGradient: ["#171B24", "#0B0D12"],
  skyStops: ["#F2F4F7", "#F2F4F7", "#F2F4F7", "#F2F4F7"],
  obsidianSurfaceStart: "#171B24",
  obsidianSurfaceEnd: "#0B0D12",
  obsidianSheenColor: "rgba(96, 165, 250, 0.18)",
  obsidianTopHighlight: "rgba(255, 255, 255, 0.24)",
  obsidianBorder: "rgba(255, 255, 255, 0.10)",
  obsidianText: "#F8FAFC",
  obsidianTextSecondary: "rgba(226, 232, 240, 0.80)",
  obsidianTextMuted: "rgba(148, 163, 184, 0.82)",
  obsidianAccent: "#60A5FA",
  obsidianAccentSoft: "rgba(96, 165, 250, 0.18)",
  obsidianBeamStart: "#38BDF8",
  obsidianBeamEnd: "#60A5FA",
  obsidianTrack: "rgba(255, 255, 255, 0.13)",
  obsidianActionPrimaryBg: "#F8FAFC",
  obsidianActionPrimaryFg: "#0B0D12",
  obsidianActionSecondaryBg: "rgba(255, 255, 255, 0.10)",
  obsidianActionSecondaryBorder: "rgba(255, 255, 255, 0.18)",
  obsidianInputBg: "rgba(255, 255, 255, 0.09)",
  silkCardBg: "#FFFFFF",
  silkCardBorder: "rgba(15, 23, 42, 0.08)",
  silkCardTopHighlight: "rgba(255, 255, 255, 0.92)",
  silkPillBg: "rgba(255, 255, 255, 0.94)",
  silkPillBorder: "rgba(15, 23, 42, 0.09)",
  composerTopHighlight: "rgba(255, 255, 255, 0.84)",
  codeCardBg: "#111622",
  codeCardHeaderBg: "#182032",
  codeCardBorder: "rgba(255, 255, 255, 0.11)",
  codeCardText: "#E5ECF6",
  codeCardMuted: "#94A3B8",
  diffAddBg: "rgba(16, 185, 129, 0.18)",
  diffAddBar: "#34D399",
  diffAddText: "#6EE7B7",
  diffDelBg: "rgba(244, 63, 94, 0.18)",
  diffDelBar: "#FB7185",
  diffDelText: "#FDA4AF",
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
  insetDividerColor: "#E2E8F0",
  pulseBarBg: "transparent",
  pulseBarBorder: "transparent",
  statusLiveColor: "#6B7280",
  statusLiveBg: "#E9EDF2",
  statusWarnColor: "#D97706",
  statusWarnBg: "rgba(217, 119, 6, 0.08)",
  statusErrorColor: "#E11D48",
  statusErrorBg: "rgba(225, 29, 72, 0.08)",
  statusAccentColor: "#0066D6",
  statusAccentBg: "#E6F2FF",
  iconButtonBg: "#FFFFFF",
  iconButtonTopHighlight: "transparent",
  sectionTitleColor: "#8E97A6",
  subtleChipBg: "#E9EDF2",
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
    accentFg: themeColorWithContrast(color("--color-primary-foreground", base.accentFg), accent, 3),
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
    ok: themeColorWithContrast(base.ok, surfaces),
    warn: themeColorWithContrast(color("--color-warning-foreground", base.warn), surfaces),
    lamp: accentText,
    lampRing: soft,
    lampGlow: themeColorWithAlpha(accent, 0.24),
    lampText: accentText,
    inv: t1,
    invInk: bg,
    invInk2: themeColorWithAlpha(bg, 0.8),
    bad,
    heroGradient: base.heroGradient,
    skyStops: [bg, bg, bg, bg],
    silkCardBg: sheet,
    silkCardBorder: line,
    silkPillBg: color("--color-glass-fallback", base.silkPillBg),
    silkPillBorder: line,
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
