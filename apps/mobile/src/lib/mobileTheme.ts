import {
  glimmerPalettes,
  isGlimmerPalette,
  type GlimmerPaletteColors,
  type GlimmerPaletteId,
} from "./glimmerPalettes.ts";
import {
  BUILT_IN_THEMES,
  DESKTOP_THEMES,
  IRIS_THEME,
  LEGACY_DESKTOP_THEMES,
  RAINY_WINDOW_THEME,
  T3_CHAT_THEME,
  T3_CODE_LIGHT_THEME_COLORS,
  T3_CODE_DARK_THEME_COLORS,
  getThemeColorsForAppearance,
  MOBILE_DEFAULT_THEME_ID,
  MOBILE_THEME_IDS as SHARED_MOBILE_THEME_IDS,
  type MobileThemeId as SharedMobileThemeId,
  type ThemeAppearance,
  type ThemeColors,
  type ThemeDefinition,
} from "@t3tools/shared/themePalettes";
import {
  mixThemePreviewBase,
  STANDARD_THEME_PREVIEW_COLORS,
  type ThemePreviewColors,
} from "@t3tools/shared/themePreview";

export const DESKTOP_SKIN_MOBILE_THEME_IDS = [
  "ink",
  "apple",
  "graphite",
  "mist",
  "harbor",
] as const;
export type DesktopSkinMobileThemeId = (typeof DESKTOP_SKIN_MOBILE_THEME_IDS)[number];

export function isDesktopSkinMobileThemeId(id: string): id is DesktopSkinMobileThemeId {
  return (DESKTOP_SKIN_MOBILE_THEME_IDS as readonly string[]).includes(id);
}

const ALL_SHARED_THEME_DEFINITIONS: ReadonlyArray<ThemeDefinition> = [
  RAINY_WINDOW_THEME,
  ...DESKTOP_THEMES,
  ...LEGACY_DESKTOP_THEMES,
  T3_CHAT_THEME,
  ...BUILT_IN_THEMES,
  IRIS_THEME,
];

function findSharedTheme(id: string): ThemeDefinition | undefined {
  return ALL_SHARED_THEME_DEFINITIONS.find((candidate) => candidate.id === id);
}

export const DEFAULT_MOBILE_THEME_ID = MOBILE_DEFAULT_THEME_ID;
export const MOBILE_THEME_IDS = [
  ...SHARED_MOBILE_THEME_IDS,
  "stardust",
  "glimmer-paper",
  "glimmer-celadon",
  ...DESKTOP_SKIN_MOBILE_THEME_IDS,
  "material-you",
] as const;
export type MobileThemeId =
  | SharedMobileThemeId
  | GlimmerPaletteId
  | DesktopSkinMobileThemeId
  | "material-you";
export type MobileThemeAppearance = ThemeAppearance;
export type MobileThemeMode = MobileThemeAppearance | "system";
export type MobileThemeIds = Readonly<Record<MobileThemeAppearance, MobileThemeId>>;

function sharedThemeOption(id: MobileThemeId, fallbackLabel: string, fallbackZh?: string) {
  const theme = findSharedTheme(id);
  const labelZh = theme?.labelZh ?? fallbackZh;
  return {
    id,
    label: theme?.label ?? fallbackLabel,
    ...(labelZh ? { labelZh } : {}),
  };
}

/** The 13 curated Glimmer themes shown in Appearance Settings, matching the v3 design spec. */
export const MOBILE_THEME_OPTIONS: ReadonlyArray<{
  readonly id: MobileThemeId;
  readonly label: string;
  readonly labelZh?: string;
}> = [
  sharedThemeOption("rainy-window", "Glimmer", "微光"),
  sharedThemeOption("ink", "Ink", "墨白"),
  sharedThemeOption("glimmer-celadon", "Celadon", "青瓷"),
  sharedThemeOption("glimmer-paper", "Paper", "书页"),
  sharedThemeOption("stardust", "Night Voyage", "夜航"),
  sharedThemeOption("apple", "Mica", "云母"),
  sharedThemeOption("graphite", "Graphite", "石墨纸"),
  sharedThemeOption("mist", "Mist", "晨雾"),
  sharedThemeOption("harbor", "Harbor", "星港"),
  sharedThemeOption("ember", "Ember", "余烬"),
  sharedThemeOption("ocean", "Azure", "蔚海"),
  sharedThemeOption("grove", "Pine", "松影"),
  sharedThemeOption("t3-chat", "Classic Chat", "经典对话"),
];

export type MobileThemeVariable = keyof ReturnType<typeof createMobileThemeVariables>;
export type MobileThemeVariables = Readonly<Record<MobileThemeVariable, string>>;

function normalizeMobileThemeId(value: unknown): MobileThemeId {
  return typeof value === "string" && (MOBILE_THEME_IDS as readonly string[]).includes(value)
    ? (value as MobileThemeId)
    : DEFAULT_MOBILE_THEME_ID;
}

export function normalizeMobileThemeMode(value: unknown): MobileThemeMode {
  return value === "light" || value === "dark" || value === "system" ? value : "system";
}

export function resolveMobileThemeIds(preferences: {
  readonly themeId?: unknown;
  readonly lightThemeId?: unknown;
  readonly darkThemeId?: unknown;
}): MobileThemeIds {
  const legacyThemeId =
    preferences.themeId === undefined
      ? DEFAULT_MOBILE_THEME_ID
      : normalizeMobileThemeId(preferences.themeId);
  return {
    light:
      preferences.lightThemeId === undefined
        ? legacyThemeId
        : normalizeMobileThemeId(preferences.lightThemeId),
    dark:
      preferences.darkThemeId === undefined
        ? legacyThemeId
        : normalizeMobileThemeId(preferences.darkThemeId),
  };
}

export function createMobileThemeSelectionPatch(
  themeIds: MobileThemeIds,
  activeAppearance: MobileThemeAppearance,
  selectedAppearance: MobileThemeAppearance,
  value: MobileThemeId,
) {
  const nextThemeIds: MobileThemeIds = {
    light: selectedAppearance === "light" ? value : themeIds.light,
    dark: selectedAppearance === "dark" ? value : themeIds.dark,
  };
  return {
    lightThemeId: nextThemeIds.light,
    darkThemeId: nextThemeIds.dark,
    themeId: nextThemeIds[activeAppearance],
  };
}

export function createMobileThemePairPatch(value: MobileThemeId) {
  return {
    lightThemeId: value,
    darkThemeId: value,
    themeId: value,
  };
}

const OKLCH_PATTERN = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+(-?[\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)$/;

function linearToSrgb(value: number): number {
  const converted = value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, converted)) * 255);
}

function oklabToLinearSrgb(lightness: number, a: number, b: number) {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ] as const;
}

function oklabToSrgb(lightness: number, a: number, b: number) {
  const [red, green, blue] = oklabToLinearSrgb(lightness, a, b);
  return [linearToSrgb(red), linearToSrgb(green), linearToSrgb(blue)] as const;
}

/** React Native does not accept OKLCH ColorValues, so palettes cross the app boundary as sRGB. */
export function themeColorToNativeColor(value: string): string {
  const match = OKLCH_PATTERN.exec(value);
  if (!match) return value.startsWith("#") ? value.toLowerCase() : value;

  const lightness = Number(match[1]);
  const chroma = Number(match[2]);
  const hue = (Number(match[3]) * Math.PI) / 180;
  const alpha = match[4] === undefined ? 1 : Number(match[4]);
  const [red, green, blue] = oklabToSrgb(lightness, chroma * Math.cos(hue), chroma * Math.sin(hue));

  return alpha < 1
    ? `rgba(${red}, ${green}, ${blue}, ${Number(alpha.toFixed(4))})`
    : `#${[red, green, blue].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

export function nativeColors(colors: ThemeColors): ThemeColors {
  return Object.fromEntries(
    Object.entries(colors).map(([role, color]) => [role, themeColorToNativeColor(color)]),
  ) as ThemeColors;
}

function withAlpha(color: string, alpha: number): string {
  const hex = color.startsWith("#") ? color.slice(1) : "";
  if (hex.length !== 6) return color;
  const [red, green, blue] = [0, 2, 4].map((offset) =>
    Number.parseInt(hex.slice(offset, offset + 2), 16),
  );
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function rgbChannels(color: string): readonly [number, number, number] | null {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})(?:[\da-f]{2})?$/i.exec(color);
  if (!match) return null;
  const [, red = "0", green = "0", blue = "0"] = match;
  return [Number.parseInt(red, 16), Number.parseInt(green, 16), Number.parseInt(blue, 16)];
}

/** Native chips require opaque hex; flatten translucent roles. */
export function flattenThemeColor(color: string, surface: string): string {
  const alphaHex = /^#([\da-f]{6})([\da-f]{2})$/i.exec(color);
  if (alphaHex) {
    const channels = rgbChannels(color)!;
    return flattenThemeColor(
      `rgba(${channels[0]}, ${channels[1]}, ${channels[2]}, ${Number.parseInt(alphaHex[2]!, 16) / 255})`,
      surface,
    );
  }
  const match = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?\s*\)$/i.exec(
    color.trim(),
  );
  if (!match) return color.startsWith("#") ? color.toLowerCase() : color;
  const alpha = match[4] === undefined ? 1 : Number(match[4]);
  const behind = rgbChannels(surface) ?? [0, 0, 0];
  const channels = [match[1], match[2], match[3]].map((channel, index) =>
    Math.max(0, Math.min(255, Math.round(Number(channel) * alpha + behind[index]! * (1 - alpha)))),
  );
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function srgbToLinear(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function srgbToOklab(channels: readonly [number, number, number]) {
  const [red = 0, green = 0, blue = 0] = channels.map(srgbToLinear);
  const l = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
  const m = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
  const s = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ] as const;
}

function relativeLuminance(channels: readonly [number, number, number]): number {
  const [red, green, blue] = channels.map(srgbToLinear);
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

export function isDarkThemeColor(color: string): boolean {
  const channels = rgbChannels(color);
  return channels !== null && relativeLuminance(channels) < 0.18;
}

function contrastRatio(
  first: readonly [number, number, number],
  second: readonly [number, number, number],
): number {
  const firstLuminance = relativeLuminance(first);
  const secondLuminance = relativeLuminance(second);
  return (
    (Math.max(firstLuminance, secondLuminance) + 0.05) /
    (Math.min(firstLuminance, secondLuminance) + 0.05)
  );
}

export function themeColorContrastRatio(first: string, second: string): number {
  const firstChannels = rgbChannels(first);
  const secondChannels = rgbChannels(second);
  return firstChannels && secondChannels ? contrastRatio(firstChannels, secondChannels) : 1;
}

export function themeColorWithContrast(
  accent: string,
  surface: string | ReadonlyArray<string>,
  minimum = 4.5,
): string {
  const accentChannels = rgbChannels(accent);
  const surfaceChannels = (typeof surface === "string" ? [surface] : surface)
    .map(rgbChannels)
    .filter((channels) => channels !== null);
  const minimumContrast = (channels: readonly [number, number, number]) =>
    Math.min(...surfaceChannels.map((surface) => contrastRatio(channels, surface)));
  if (
    !accentChannels ||
    surfaceChannels.length === 0 ||
    minimumContrast(accentChannels) >= minimum
  ) {
    return accent;
  }

  const black = [0, 0, 0] as const;
  const white = [255, 255, 255] as const;
  const target = minimumContrast(black) >= minimumContrast(white) ? black : white;
  let readable: readonly [number, number, number] = target;
  let lowerAmount = 0;
  let upperAmount = 1;
  for (let index = 0; index < 12; index += 1) {
    const amount = (lowerAmount + upperAmount) / 2;
    const candidate: readonly [number, number, number] = [
      Math.round(accentChannels[0] + (target[0] - accentChannels[0]) * amount),
      Math.round(accentChannels[1] + (target[1] - accentChannels[1]) * amount),
      Math.round(accentChannels[2] + (target[2] - accentChannels[2]) * amount),
    ];
    if (minimumContrast(candidate) >= minimum) {
      readable = candidate;
      upperAmount = amount;
    } else {
      lowerAmount = amount;
    }
  }
  return `#${readable.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Unlike `themeColorWithContrast`, which blends toward black or white and greys the color out,
 * this moves only OKLCH lightness and takes the most chroma sRGB allows at each step, so a vivid
 * accent stays vivid at the contrast it needs.
 */
export function themeAccentWithContrast(
  accent: string,
  surfaces: ReadonlyArray<string>,
  minimum = 4.5,
): string {
  const accentChannels = rgbChannels(accent);
  const surfaceChannels = surfaces.map(rgbChannels).filter((channels) => channels !== null);
  const minimumContrast = (channels: readonly [number, number, number]) =>
    Math.min(...surfaceChannels.map((surface) => contrastRatio(channels, surface)));
  if (
    !accentChannels ||
    surfaceChannels.length === 0 ||
    minimumContrast(accentChannels) >= minimum
  ) {
    return accent;
  }

  const [lightness, a, b] = srgbToOklab(accentChannels);
  const hue = Math.atan2(b, a);
  const inGamut = (channels: ReadonlyArray<number>) =>
    channels.every((channel) => channel >= -1e-4 && channel <= 1 + 1e-4);
  const mostVivid = (stepLightness: number) => {
    let chroma = 0;
    let lower = 0;
    let upper = Math.max(Math.hypot(a, b), 0.2);
    for (let index = 0; index < 20; index += 1) {
      const candidate = (lower + upper) / 2;
      if (
        inGamut(
          oklabToLinearSrgb(stepLightness, candidate * Math.cos(hue), candidate * Math.sin(hue)),
        )
      ) {
        chroma = candidate;
        lower = candidate;
      } else {
        upper = candidate;
      }
    }
    return oklabToSrgb(stepLightness, chroma * Math.cos(hue), chroma * Math.sin(hue));
  };

  const lighten = minimumContrast([255, 255, 255]) >= minimumContrast([0, 0, 0]);
  const step = lighten ? 0.002 : -0.002;
  for (let next = lightness; lighten ? next <= 1 : next >= 0; next += step) {
    const candidate = mostVivid(next);
    if (minimumContrast(candidate) >= minimum) {
      return `#${candidate.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
    }
  }
  return lighten ? "#ffffff" : "#000000";
}

export function themeColorWithAlpha(color: string, alpha: number): string {
  const channels = rgbChannels(color);
  if (channels) {
    return `rgba(${channels[0]}, ${channels[1]}, ${channels[2]}, ${alpha})`;
  }
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/.exec(color);
  return rgb ? `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${alpha})` : color;
}

export function createMobileThemeVariables(
  colors: ThemeColors,
  appearance: MobileThemeAppearance,
  groupedCardColor = colors.surface,
  prominentAction: readonly [string, string] = [colors.text, colors.canvas],
) {
  const c = nativeColors(colors);
  const groupedCard = themeColorToNativeColor(groupedCardColor);
  const textSurfaces = [
    c.canvas,
    c.surface,
    c.surfaceRaised,
    c.chrome,
    c.sidebar,
    c.secondary,
    groupedCard,
  ];
  return {
    "--color-screen": c.canvas,
    "--color-sheet": withAlpha(c.chrome, 0.98),
    "--color-sheet-solid": c.chrome,
    "--color-card": c.surface,
    "--color-grouped-card": groupedCard,
    "--color-card-alt": c.surfaceRaised,
    "--color-card-translucent": withAlpha(c.surface, 0.8),
    "--color-thread-canvas": c.canvas,
    "--color-thread-selected": c.sidebarRowActive,
    "--color-thread-selected-foreground": c.sidebarForeground,
    "--color-thread-selected-foreground-muted": themeColorWithContrast(
      c.sidebarMutedForeground,
      c.sidebarRowActive,
    ),
    "--color-thread-hover": c.sidebarRowHover,
    "--color-row-hover": c.toolbarControlHover,
    "--color-composer-panel": themeColorWithAlpha(c.canvas, appearance === "dark" ? 0.92 : 0.88),
    "--color-composer-surface": themeColorWithAlpha(
      groupedCard,
      appearance === "dark" ? 0.9 : 0.94,
    ),
    "--color-composer-border": themeColorWithAlpha(
      c.border,
      groupedCard === c.surface ? (appearance === "dark" ? 0.46 : 0.54) : 0.8,
    ),
    "--color-foreground": c.text,
    "--color-foreground-secondary": themeColorWithContrast(c.textMuted, textSurfaces),
    "--color-foreground-muted": themeColorWithContrast(c.mutedForeground, textSurfaces),
    "--color-foreground-tertiary": c.secondaryLabel,
    "--color-border": c.border,
    "--color-focus": c.focus,
    "--color-border-subtle": withAlpha(c.border, 0.7),
    "--color-separator": withAlpha(c.border, 0.55),
    "--color-subtle": c.muted,
    "--color-subtle-strong": c.secondary,
    "--color-inline-skill-background": c.accentSurface,
    "--color-inline-skill-border": withAlpha(c.accent, 0.42),
    "--color-inline-skill-foreground": c.accentSurfaceForeground,
    "--color-primary": c.messageAction,
    "--color-prominent-action": themeColorToNativeColor(prominentAction[0]),
    "--color-prominent-action-foreground": themeColorToNativeColor(prominentAction[1]),
    "--color-primary-foreground": c.messageActionForeground,
    "--color-primary-text": themeColorWithContrast(c.messageAction, textSurfaces),
    "--color-primary-shadow": "#000000",
    "--color-secondary": c.secondary,
    "--color-secondary-foreground": c.secondaryForeground,
    "--color-secondary-border": c.border,
    "--color-switch-active-track": c.messageAction,
    "--color-switch-active-thumb": c.messageActionForeground,
    "--color-switch-inactive-track": c.secondary,
    "--color-switch-inactive-thumb": c.mutedForeground,
    "--color-warning": c.warningSurface,
    "--color-warning-border": withAlpha(c.warning, 0.32),
    "--color-warning-foreground": themeColorWithContrast(c.warningForeground, c.warningSurface),
    "--color-danger": c.errorSurface,
    "--color-danger-border": withAlpha(c.error, 0.32),
    "--color-danger-foreground": themeColorWithContrast(c.errorForeground, c.errorSurface),
    "--color-update": c.updateSurface,
    "--color-update-foreground": c.updateForeground,
    "--color-input": c.surface,
    "--color-input-border": c.input,
    "--color-sidebar-search": c.sidebarControlSurface,
    "--color-placeholder": themeColorWithContrast(c.placeholder, textSurfaces),
    "--color-icon": c.text,
    "--color-icon-muted": c.iconMuted,
    "--color-icon-subtle": c.secondaryLabel,
    "--color-header": withAlpha(c.toolbar, 0.97),
    "--color-header-foreground": c.toolbarForeground,
    "--color-header-border": c.toolbarBorder,
    "--color-glass-surface": withAlpha(c.surfaceOverlay, 0.74),
    "--color-glass-fallback": themeColorWithAlpha(groupedCard, appearance === "dark" ? 0.9 : 0.94),
    "--color-glass-tint": withAlpha(c.surfaceOverlay, 0.22),
    "--color-status-bar": c.canvas,
    "--color-md-body": c.text,
    "--color-md-strong": c.text,
    "--color-md-link": themeColorWithContrast(c.messageAction, c.canvas),
    "--color-md-blockquote-border": c.border,
    "--color-md-blockquote-bg": c.muted,
    "--color-md-code-bg": c.codeBackground,
    "--color-md-code-text": c.codeForeground,
    "--color-md-user-code-bg": withAlpha(c.messageForeground, 0.18),
    "--color-md-user-code-text": c.messageForeground,
    "--color-md-user-fence-bg": withAlpha("#000000", appearance === "dark" ? 0.28 : 0.16),
    "--color-md-user-fence-text": c.messageForeground,
    "--color-md-hr": c.border,
    "--color-user-bubble": c.messageSurface,
    "--color-user-bubble-foreground": c.messageForeground,
    "--color-user-bubble-foreground-muted": withAlpha(c.messageForeground, 0.78),
    "--color-user-bubble-skill-foreground": themeColorWithContrast(
      c.messageAction,
      c.messageSurface,
    ),
    "--color-backdrop": withAlpha("#000000", appearance === "dark" ? 0.48 : 0.22),
    "--color-drawer": c.sidebar,
    "--color-drawer-foreground": c.sidebarForeground,
    "--color-drawer-foreground-muted": themeColorWithContrast(c.sidebarMutedForeground, [
      c.sidebar,
      c.sidebarRowHover,
    ]),
    "--color-drawer-border": c.sidebarBorder,
    "--color-drawer-shadow": withAlpha("#000000", appearance === "dark" ? 0.32 : 0.12),
    "--color-dot-separator": withAlpha(c.textMuted, 0.35),
    "--color-wordmark": c.text,
    "--color-chevron": withAlpha(c.textMuted, 0.42),
  };
}

function resolveGlimmerPaletteId(themeId: string): GlimmerPaletteId | null {
  if (isGlimmerPalette(themeId)) return themeId;
  return null;
}

export function getMobileThemeColors(
  themeId: Exclude<MobileThemeId, "material-you">,
  appearance: MobileThemeAppearance,
): ThemeColors {
  const glimmerId = resolveGlimmerPaletteId(themeId);
  if (glimmerId) {
    const p: GlimmerPaletteColors = glimmerPalettes[glimmerId][appearance];
    const fillHex = flattenThemeColor(p["fill"], p["bg"]);
    const fill2Hex = flattenThemeColor(p["fill-2"], p["bg"]);
    const drawerHex = p.drawer ?? p["bg"];
    const selectedHex = p.selected ?? p["surface"];
    const accentFgText = p["accent-fg-text"] ?? p["accent"];
    return {
      ...(appearance === "dark" ? T3_CODE_DARK_THEME_COLORS : T3_CODE_LIGHT_THEME_COLORS),
      canvas: p["bg"],
      chrome: p["bg"],
      toolbar: p["bg"],
      sidebar: drawerHex,
      terminalBackground: p["bg"],
      surface: p["surface"],
      surfaceRaised: p["surface"],
      surfaceOverlay: p["surface"],
      sidebarRowActive: selectedHex,
      sidebarRowSelected: selectedHex,
      text: p["text"],
      toolbarForeground: p["text"],
      secondaryForeground: p["text"],
      messageForeground: p["text"],
      codeForeground: p["text"],
      sidebarForeground: p["text"],
      terminalForeground: p["text"],
      textMuted: p["text-muted"],
      iconMuted: p["text-muted"],
      toolbarControlForeground: p["text-muted"],
      sidebarMutedForeground: p["text-muted"],
      mutedForeground: p["text-3"],
      secondaryLabel: p["text-3"],
      placeholder: p["text-3"],
      muted: fillHex,
      codeBackground: fillHex,
      sidebarRowHover: fillHex,
      toolbarControl: fillHex,
      sidebarControlSurface: fillHex,
      messageSurface: fill2Hex,
      toolbarControlHover: fill2Hex,
      secondary: fill2Hex,
      border: p["border"],
      toolbarBorder: p["border"],
      sidebarBorder: p["border"],
      input: p["border-2"],
      accent: p["accent"],
      focus: p["accent"],
      messageAction: p["accent"],
      messageActionHover: p["accent"],
      update: p["accent"],
      updateForeground: accentFgText,
      accentSurfaceForeground: accentFgText,
      terminalCursor: p["accent"],
      accentForeground: p["accent-text"],
      messageActionForeground: p["accent-text"],
      accentSurface: p["accent-bg"],
      updateSurface: p["accent-bg"],
      terminalSelection: p["accent-bg"],
      warning: p["warning"],
      warningForeground: p["warning-text"],
      error: p["danger"],
      errorForeground: p["danger"],
      warningSurface: flattenThemeColor(withAlpha(p.warning, 0.07), p.surface),
      errorSurface: flattenThemeColor(withAlpha(p.danger, 0.07), p.surface),
    };
  }
  if (themeId === "t3-code") {
    return appearance === "dark" ? T3_CODE_DARK_THEME_COLORS : T3_CODE_LIGHT_THEME_COLORS;
  }
  const theme = findSharedTheme(themeId) ?? RAINY_WINDOW_THEME;
  const resolved = getThemeColorsForAppearance(theme, appearance) ?? theme.colors;
  // Flatten translucent chrome/sidebar/control tokens from desktop skins so RN surfaces stay crisp.
  const canvasHex = themeColorToNativeColor(resolved.canvas);
  return {
    ...resolved,
    sidebar: flattenThemeColor(themeColorToNativeColor(resolved.sidebar), canvasHex),
    sidebarRowHover: flattenThemeColor(
      themeColorToNativeColor(resolved.sidebarRowHover),
      canvasHex,
    ),
    sidebarRowActive: flattenThemeColor(
      themeColorToNativeColor(resolved.sidebarRowActive),
      canvasHex,
    ),
    sidebarRowSelected: flattenThemeColor(
      themeColorToNativeColor(resolved.sidebarRowSelected),
      canvasHex,
    ),
    sidebarControlSurface: flattenThemeColor(
      themeColorToNativeColor(resolved.sidebarControlSurface),
      canvasHex,
    ),
    secondary: flattenThemeColor(themeColorToNativeColor(resolved.secondary), canvasHex),
    muted: flattenThemeColor(themeColorToNativeColor(resolved.muted), canvasHex),
    toolbarControl: flattenThemeColor(themeColorToNativeColor(resolved.toolbarControl), canvasHex),
    toolbarControlHover: flattenThemeColor(
      themeColorToNativeColor(resolved.toolbarControlHover),
      canvasHex,
    ),
    accentSurface: flattenThemeColor(themeColorToNativeColor(resolved.accentSurface), canvasHex),
    errorSurface: flattenThemeColor(themeColorToNativeColor(resolved.errorSurface), canvasHex),
    warningSurface: flattenThemeColor(themeColorToNativeColor(resolved.warningSurface), canvasHex),
    updateSurface: flattenThemeColor(themeColorToNativeColor(resolved.updateSurface), canvasHex),
  };
}

export function getMobileThemeVariables(
  themeId: Exclude<MobileThemeId, "material-you">,
  appearance: MobileThemeAppearance,
  overrides: Partial<MobileThemeVariables> | null = null,
): MobileThemeVariables {
  const colors = getMobileThemeColors(themeId, appearance);
  const isGlimmerTheme = resolveGlimmerPaletteId(themeId) !== null;
  const isDesktopSkin = isDesktopSkinMobileThemeId(themeId);
  const groupedCard = isGlimmerTheme
    ? colors.surface
    : isDesktopSkin
      ? colors.surfaceRaised
      : themeId === "t3-code"
        ? appearance === "light"
          ? colors.toolbarControlHover
          : colors.sidebarRowActive
        : themeId === "t3-chat"
          ? appearance === "light"
            ? colors.toolbarControl
            : colors.surface
          : colors.muted;
  const mobileColors =
    themeId === "t3-code"
      ? {
          ...colors,
          messageSurface: flattenThemeColor(
            themeColorWithAlpha(
              appearance === "dark" ? colors.sidebarRowActive : colors.border,
              0.3,
            ),
            colors.messageSurface,
          ),
        }
      : colors;
  const baseVariables = createMobileThemeVariables(
    mobileColors,
    appearance,
    groupedCard,
    themeId === "rainy-window"
      ? appearance === "dark"
        ? ["#F4F4F6", "#0C0C0E"]
        : ["#18181B", "#FFFFFF"]
      : themeId === "t3-chat" && appearance === "dark"
        ? [colors.messageActionForeground, colors.messageAction]
        : themeId !== "t3-code" && !isGlimmerTheme && !isDesktopSkin && themeId !== "t3-chat"
          ? [colors.messageAction, colors.messageActionForeground]
          : undefined,
  );

  return overrides ? ({ ...baseVariables, ...overrides } as MobileThemeVariables) : baseVariables;
}

const CURATED_THEME_SWATCHES: Readonly<
  Partial<
    Record<
      MobileThemeId,
      Readonly<Record<MobileThemeAppearance, readonly [string, string, string]>>
    >
  >
> = {
  "rainy-window": {
    light: ["#F7F7F5", "#FFFFFF", "#2563EB"],
    dark: ["#0C0C0E", "#141417", "#60A5FA"],
  },
  ink: {
    light: ["#FFFFFF", "#ECECEA", "#111111"],
    dark: ["#0E0E0F", "#232327", "#7F9CFF"],
  },
  "glimmer-celadon": {
    light: ["#FAFCFB", "#E4ECE8", "#1C7466"],
    dark: ["#0B100E", "#1B2521", "#55C4B0"],
  },
  "glimmer-paper": {
    light: ["#FBF9F4", "#ECE5D8", "#2F4D8A"],
    dark: ["#15130F", "#25211B", "#93ADE4"],
  },
  stardust: {
    light: ["#F7F7F8", "#E7E9EE", "#2563EB"],
    dark: ["#18191C", "#27292E", "#6EA2FF"],
  },
  apple: {
    light: ["#F7F7F9", "#E6E6F0", "#C93D16"],
    dark: ["#1C1C1E", "#2E2E33", "#FF6734"],
  },
  graphite: {
    light: ["#F6F5F2", "#E4E2DC", "#3457C9"],
    dark: ["#101012", "#222226", "#7F9CFF"],
  },
  mist: {
    light: ["#FBFCFD", "#E3ECF5", "#2F5B95"],
    dark: ["#141A22", "#232D3B", "#8FB4E8"],
  },
  harbor: {
    light: ["#F6F7FB", "#DFE5F2", "#A3640F"],
    dark: ["#0F1829", "#1F2E4A", "#FFBE5A"],
  },
  ember: {
    light: ["#FBF7F4", "#ECDFD4", "#AE5323"],
    dark: ["#261E19", "#3A2C24", "#DF9962"],
  },
  ocean: {
    light: ["#F5F8FB", "#DDEAF7", "#2872BA"],
    dark: ["#162130", "#263950", "#6CB6F0"],
  },
  grove: {
    light: ["#F4F9F6", "#DCECE4", "#1C7C58"],
    dark: ["#172721", "#284137", "#6DD1A4"],
  },
  "t3-chat": {
    light: ["#FDF5FB", "#EED6E7", "#C0296E"],
    dark: ["#221925", "#35263B", "#C84B84"],
  },
};

/** Returns the 3-band [canvas, surface, accent] swatch colors for Appearance Settings. */
export function getMobileThemeSwatchColors(
  themeId: MobileThemeId,
  appearance: MobileThemeAppearance,
): readonly [string, string, string] {
  const curated = CURATED_THEME_SWATCHES[themeId]?.[appearance];
  if (curated) return curated;
  const preview = getMobileThemePreviewColors(themeId, appearance);
  const surface =
    themeId === "material-you"
      ? mixThemePreviewBase(preview, appearance)
      : themeColorToNativeColor(getMobileThemeColors(themeId, appearance).surface);
  return [preview.canvas, surface, preview.accent];
}

export function getMobileThemePreviewColors(
  themeId: MobileThemeId,
  appearance: MobileThemeAppearance,
): ThemePreviewColors {
  const glimmerId = resolveGlimmerPaletteId(themeId);
  if (glimmerId) {
    const { bg: canvas, accent } = glimmerPalettes[glimmerId][appearance];
    return { canvas, accent, messageAction: accent };
  }
  if (themeId === "t3-code" || themeId === "material-you")
    return STANDARD_THEME_PREVIEW_COLORS[appearance];
  const theme = findSharedTheme(themeId) ?? RAINY_WINDOW_THEME;
  const colors = getThemeColorsForAppearance(theme, appearance) ?? theme.colors;
  return {
    canvas: themeColorToNativeColor(colors.canvas),
    accent: themeColorToNativeColor(colors.accent),
    messageAction: themeColorToNativeColor(colors.messageAction),
  };
}
