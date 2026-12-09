export interface GlimmerPaletteColors {
  readonly bg: string;
  readonly drawer?: string;
  readonly surface: string;
  readonly fill: string;
  readonly "fill-2": string;
  readonly selected?: string;
  readonly border: string;
  readonly "border-2": string;
  readonly text: string;
  readonly "text-muted": string;
  readonly "text-3": string;
  readonly accent: string;
  readonly "accent-text": string;
  readonly "accent-bg": string;
  readonly "accent-fg-text"?: string;
  readonly warning: string;
  readonly "warning-text": string;
  readonly danger: string;
  readonly done: string;
}

export const glimmerPalettes = {
  "rainy-window": {
    light: {
      bg: "#F4F6F9",
      drawer: "#F7F8FA",
      surface: "#FFFFFF",
      fill: "#EAECEF",
      "fill-2": "#E6EDF6",
      selected: "#E8EEF7",
      border: "#E1E5EC",
      "border-2": "#CBD3DF",
      text: "#121822",
      "text-muted": "#4B5668",
      "text-3": "#586477",
      accent: "#0071E3",
      "accent-text": "#FFFFFF",
      "accent-bg": "#E3EFFC",
      "accent-fg-text": "#005BB8",
      warning: "#92400E",
      "warning-text": "#92400E",
      danger: "#C22727",
      done: "#157A42",
    },
    dark: {
      bg: "#0F131A",
      drawer: "#141A24",
      surface: "#171D27",
      fill: "#1F2735",
      "fill-2": "#1E283A",
      selected: "#202A3C",
      border: "#252E3C",
      "border-2": "#344156",
      text: "#F1F5FA",
      "text-muted": "#B4C0D2",
      "text-3": "#9BA8BE",
      accent: "#0A6FD6",
      "accent-text": "#FFFFFF",
      "accent-bg": "#1A2E47",
      "accent-fg-text": "#66B4FF",
      warning: "#F0B44C",
      "warning-text": "#F4C670",
      danger: "#F87171",
      done: "#4CC38A",
    },
  },
  stardust: {
    dark: {
      bg: "#18191C",
      surface: "#1E1F23",
      fill: "rgba(255,255,255,0.05)",
      "fill-2": "rgba(255,255,255,0.09)",
      border: "#2B2D32",
      "border-2": "#393B41",
      text: "#ECEDF0",
      "text-muted": "#A4A7AE",
      "text-3": "#8E9199",
      accent: "#6EA2FF",
      "accent-text": "#0A1630",
      "accent-bg": "rgba(110, 162, 255, 0.16)",
      warning: "#F0B44C",
      "warning-text": "#F4C670",
      danger: "#F26B60",
      done: "#4CC38A",
    },
    light: {
      bg: "#F7F7F8",
      surface: "#FFFFFF",
      fill: "rgba(0,0,0,0.035)",
      "fill-2": "rgba(0,0,0,0.065)",
      border: "#E7E7EA",
      "border-2": "#D9DADE",
      text: "#18181B",
      "text-muted": "#5F6169",
      "text-3": "#65676E",
      accent: "#2563EB",
      "accent-text": "#FFFFFF",
      "accent-bg": "rgba(37, 99, 235, 0.09)",
      warning: "#D97706",
      "warning-text": "#92400E",
      danger: "#C81E1E",
      done: "#157A42",
    },
  },
  "glimmer-paper": {
    light: {
      bg: "#F2EEE6",
      surface: "#FBF9F4",
      fill: "rgba(70,50,25,0.045)",
      "fill-2": "rgba(70,50,25,0.085)",
      border: "#E5DFD3",
      "border-2": "#D9D1C2",
      text: "#1F1A14",
      "text-muted": "#5C5449",
      "text-3": "#6F665A",
      accent: "#2F4D8A",
      "accent-text": "#FFFFFF",
      "accent-bg": "rgba(47,77,138,0.10)",
      warning: "#C27A0E",
      "warning-text": "#7F4F08",
      danger: "#B53A2E",
      done: "#2F6E3F",
    },
    dark: {
      bg: "#15130F",
      surface: "#1C1915",
      fill: "rgba(255,240,220,0.05)",
      "fill-2": "rgba(255,240,220,0.09)",
      border: "#29251F",
      "border-2": "#353028",
      text: "#EFE8DB",
      "text-muted": "#B3A997",
      "text-3": "#958C7C",
      accent: "#93ADE4",
      "accent-text": "#0E1526",
      "accent-bg": "rgba(147,173,228,0.15)",
      warning: "#E8B150",
      "warning-text": "#EEC274",
      danger: "#E46B5D",
      done: "#80BB8C",
    },
  },
  "glimmer-celadon": {
    light: {
      bg: "#EDF1EF",
      surface: "#FAFCFB",
      fill: "rgba(20,50,40,0.04)",
      "fill-2": "rgba(20,50,40,0.08)",
      border: "#DEE5E1",
      "border-2": "#D0D9D4",
      text: "#0F1A16",
      "text-muted": "#4C5B55",
      "text-3": "#617069",
      accent: "#1C7466",
      "accent-text": "#FFFFFF",
      "accent-bg": "rgba(28,116,102,0.10)",
      warning: "#C47A0C",
      "warning-text": "#7E4E06",
      danger: "#C2372D",
      done: "#246D42",
    },
    dark: {
      bg: "#0B100E",
      surface: "#111816",
      fill: "rgba(220,255,240,0.05)",
      "fill-2": "rgba(220,255,240,0.09)",
      border: "#1A2420",
      "border-2": "#25312C",
      text: "#E8F0EC",
      "text-muted": "#A0B2AA",
      "text-3": "#7C8E86",
      accent: "#55C4B0",
      "accent-text": "#03201B",
      "accent-bg": "rgba(85,196,176,0.15)",
      warning: "#EEB24C",
      "warning-text": "#F2C470",
      danger: "#EE6A5E",
      done: "#6CCB8F",
    },
  },
} as const;

export type GlimmerPaletteId = keyof typeof glimmerPalettes;

export function isGlimmerPalette(id: string): id is GlimmerPaletteId {
  return Object.hasOwn(glimmerPalettes, id);
}
