import type { ViewStyle } from "react-native";

import type { MobileThemeAppearance } from "./mobileTheme";

export interface GlimmerDepthTokens {
  readonly isDark: boolean;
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

const DARK_GLIMMER_DEPTH: GlimmerDepthTokens = {
  isDark: true,
  activeCardBg: "rgba(255, 255, 255, 0.088)",
  activeCardTopHighlight: "rgba(255, 255, 255, 0.14)",
  activeCardSubtleBorder: "rgba(170, 188, 245, 0.09)",
  heroCardBg: "rgba(99, 102, 241, 0.18)",
  heroCardTopHighlight: "rgba(199, 210, 254, 0.22)",
  groupCardBg: "rgba(255, 255, 255, 0.048)",
  groupCardTopHighlight: "rgba(255, 255, 255, 0.085)",
  groupCardSubtleBorder: "rgba(170, 188, 245, 0.06)",
  insetDividerColor: "rgba(255, 255, 255, 0.065)",
  pulseBarBg: "rgba(52, 211, 153, 0.11)",
  pulseBarBorder: "rgba(167, 243, 208, 0.14)",
  statusLiveColor: "#6EE7B7",
  statusLiveBg: "rgba(52, 211, 153, 0.13)",
  statusWarnColor: "#FDE68A",
  statusWarnBg: "rgba(251, 191, 36, 0.13)",
  statusErrorColor: "#FCA5A5",
  statusErrorBg: "rgba(248, 113, 113, 0.14)",
  statusAccentColor: "#A5B4FC",
  statusAccentBg: "rgba(99, 102, 241, 0.18)",
  iconButtonBg: "rgba(255, 255, 255, 0.075)",
  iconButtonTopHighlight: "rgba(255, 255, 255, 0.11)",
  sectionTitleColor: "rgba(203, 213, 225, 0.56)",
  subtleChipBg: "rgba(255, 255, 255, 0.07)",
  cardShadow: {
    shadowColor: "#040610",
    shadowOpacity: 0.24,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
};

const LIGHT_GLIMMER_DEPTH: GlimmerDepthTokens = {
  isDark: false,
  activeCardBg: "rgba(255, 255, 255, 0.92)",
  activeCardTopHighlight: "rgba(255, 255, 255, 0.98)",
  activeCardSubtleBorder: "rgba(79, 70, 229, 0.1)",
  heroCardBg: "rgba(99, 102, 241, 0.1)",
  heroCardTopHighlight: "rgba(255, 255, 255, 0.85)",
  groupCardBg: "rgba(255, 255, 255, 0.78)",
  groupCardTopHighlight: "rgba(255, 255, 255, 0.95)",
  groupCardSubtleBorder: "rgba(15, 23, 42, 0.06)",
  insetDividerColor: "rgba(15, 23, 42, 0.065)",
  pulseBarBg: "rgba(16, 185, 129, 0.1)",
  pulseBarBorder: "rgba(16, 185, 129, 0.16)",
  statusLiveColor: "#059669",
  statusLiveBg: "rgba(16, 185, 129, 0.12)",
  statusWarnColor: "#B45309",
  statusWarnBg: "rgba(245, 158, 11, 0.14)",
  statusErrorColor: "#DC2626",
  statusErrorBg: "rgba(239, 68, 68, 0.12)",
  statusAccentColor: "#4F46E5",
  statusAccentBg: "rgba(79, 70, 229, 0.11)",
  iconButtonBg: "rgba(15, 23, 42, 0.055)",
  iconButtonTopHighlight: "rgba(255, 255, 255, 0.8)",
  sectionTitleColor: "rgba(51, 65, 85, 0.62)",
  subtleChipBg: "rgba(15, 23, 42, 0.05)",
  cardShadow: {
    shadowColor: "#1E293B",
    shadowOpacity: 0.06,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 1,
  },
};

export function getGlimmerDepthTokens(appearance: MobileThemeAppearance): GlimmerDepthTokens {
  return appearance === "dark" ? DARK_GLIMMER_DEPTH : LIGHT_GLIMMER_DEPTH;
}

export function getGlimmerDepthCardStyle(
  appearance: MobileThemeAppearance,
  variant: "active" | "group" | "hero" = "group",
  borderRadius = 18,
): ViewStyle {
  const t = getGlimmerDepthTokens(appearance);
  if (variant === "active") {
    return {
      borderRadius,
      backgroundColor: t.activeCardBg,
      borderWidth: 1,
      borderColor: t.activeCardSubtleBorder,
      borderTopColor: t.activeCardTopHighlight,
      ...t.cardShadow,
    };
  }
  if (variant === "hero") {
    return {
      borderRadius,
      backgroundColor: t.heroCardBg,
      borderWidth: 1,
      borderColor: t.activeCardSubtleBorder,
      borderTopColor: t.heroCardTopHighlight,
      ...t.cardShadow,
    };
  }
  return {
    borderRadius,
    backgroundColor: t.groupCardBg,
    borderWidth: 1,
    borderColor: t.groupCardSubtleBorder,
    borderTopColor: t.groupCardTopHighlight,
  };
}
