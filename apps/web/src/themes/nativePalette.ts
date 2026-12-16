import {
  DESKTOP_THEMES as sharedThemes,
  STARDUST_THEME_ID,
  type ThemeColors,
} from "@t3tools/shared/themePalettes";

function nativeColors(base: ThemeColors, dark: boolean): ThemeColors {
  const chrome = dark ? "#000000" : "#F2F2F7";
  const canvas = dark ? "#1C1C1E" : "#FFFFFF";
  const fill = dark ? "#2C2C2E" : "#F1F1F4";
  const line = dark ? "#3D3D40" : "#DCDCE0";
  const text = dark ? "#FAFAFC" : "#19191C";
  const muted = dark ? "#AEADB5" : "#65656C";
  const gold = "#FFB629";
  const link = dark ? "#FFC454" : "#925100";
  const selection = dark ? "rgba(255,191,70,0.17)" : "rgba(255,182,41,0.20)";
  const warning = dark ? "#FF9F0A" : "#C93400";
  const error = dark ? "#FF453A" : "#D70015";
  return {
    ...base,
    canvas,
    chrome,
    toolbar: canvas,
    surface: canvas,
    surfaceRaised: fill,
    surfaceOverlay: canvas,
    text,
    textMuted: muted,
    mutedForeground: muted,
    placeholder: dark ? "#7C7C83" : "#98989F",
    secondaryLabel: muted,
    iconMuted: muted,
    codeBackground: fill,
    codeForeground: text,
    messageSurface: fill,
    messageForeground: text,
    secondary: fill,
    muted: fill,
    secondaryForeground: text,
    border: line,
    input: line,
    accent: gold,
    accentForeground: "#19191C",
    focus: link,
    accentSurface: selection,
    accentSurfaceForeground: link,
    messageAction: gold,
    messageActionForeground: "#19191C",
    messageActionHover: gold,
    update: gold,
    updateForeground: link,
    updateSurface: selection,
    warning,
    warningForeground: warning,
    error,
    errorForeground: error,
    sidebar: chrome,
    sidebarBorder: line,
    sidebarForeground: text,
    sidebarMutedForeground: muted,
    sidebarControlSurface: fill,
    sidebarRowActive: selection,
    sidebarRowHover: dark ? "rgba(255,255,255,.08)" : "rgba(0,0,0,.05)",
    sidebarRowSelected: selection,
    toolbarBorder: line,
    toolbarControl: fill,
    toolbarControlForeground: text,
    toolbarControlHover: selection,
    toolbarForeground: text,
    terminalBackground: canvas,
    terminalForeground: text,
    terminalCursor: link,
    terminalSelection: selection,
  };
}

export const DESKTOP_THEMES = sharedThemes.map((theme) =>
  theme.id === STARDUST_THEME_ID && theme.variants?.dark
    ? {
        ...theme,
        colors: nativeColors(theme.colors, false),
        variants: { dark: nativeColors(theme.variants.dark, true) },
      }
    : theme,
);
