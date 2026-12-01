import { msg } from "gt-react-native";
import type { ViewStyle } from "react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type {
  MobileThemeAppearance,
  MobileThemeId,
  MobileThemeVariables,
} from "../../lib/mobileTheme";

export const THREAD_LIST_V2_MONO_FONT = "monospace";
export const THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME = "px-3.5 py-3";
export const THREAD_LIST_V2_ROW_DIVIDERS = false;
export const THREAD_LIST_V2_SIDEBAR_ROW_STYLE = {
  borderRadius: 16,
  paddingHorizontal: 12,
  paddingVertical: 10,
} satisfies ViewStyle;
export const THREAD_LIST_V2_SIDEBAR_ROW_CONTAINER_STYLE = {
  borderRadius: 16,
  overflow: "hidden",
  marginHorizontal: 8,
  marginVertical: 2,
} satisfies ViewStyle;

const CARD_ROW_CONTAINER_STYLE = {
  borderRadius: 18,
  overflow: "hidden",
  marginHorizontal: 16,
  marginVertical: 5,
} satisfies ViewStyle;

const SLIM_ROW_CONTAINER_STYLE = {
  borderRadius: 15,
  overflow: "hidden",
  marginHorizontal: 16,
  marginVertical: 3.5,
} satisfies ViewStyle;

const GLIMMER_FLAT_ROW_CONTAINER_STYLE = {
  borderRadius: 0,
  overflow: "hidden",
  marginHorizontal: 0,
  marginVertical: 0,
} satisfies ViewStyle;

const GLIMMER_FLAT_ROW_SURFACE_STYLE = {
  backgroundColor: "transparent",
  borderWidth: 0,
  borderRadius: 0,
} satisfies ViewStyle;

export const selectedThreadRowColors = {
  foregroundClassName: "text-thread-selected-foreground",
  mutedForegroundClassName: "text-thread-selected-foreground-muted",
  iconTintClassName: "accent-thread-selected-foreground",
  mutedIconTintClassName: "accent-thread-selected-foreground-muted",
};

export interface ThreadListV2RowAppearanceOptions {
  readonly themeId?: MobileThemeId;
  readonly themeAppearance?: MobileThemeAppearance;
  readonly isWorking?: boolean;
  readonly variant?: "card" | "slim";
}

export function getThreadListV2NewBranchMenuTitle(branch: string, resolve: MessageResolver = m) {
  return resolve(msg("New thread on {branch}", { branch }));
}

export function getThreadListV2RowAppearance(
  theme: MobileThemeVariables,
  sidebarPane: boolean,
  selected: boolean,
  options?: ThreadListV2RowAppearanceOptions,
) {
  const isRainyWindow = !sidebarPane && options?.themeId === "rainy-window";
  const appearance: MobileThemeAppearance = options?.themeAppearance ?? "light";
  const isWorking = options?.isWorking === true;
  const isSlim = options?.variant === "slim";
  const selectedBackgroundColor = theme["--color-thread-selected"];
  const glimmerTokens = getGlimmerDepthTokens(appearance);

  if (sidebarPane) {
    const darkRainySidebar = options?.themeId === "rainy-window" && appearance === "dark";
    const backgroundColor = darkRainySidebar ? "transparent" : theme["--color-drawer"];
    const selectedSidebarBg = darkRainySidebar ? "#1D2028" : selectedBackgroundColor;
    const style: ViewStyle = {
      backgroundColor: selected
        ? selectedSidebarBg
        : isWorking
          ? glimmerTokens.activeCardBg
          : backgroundColor,
      borderRadius: THREAD_LIST_V2_SIDEBAR_ROW_STYLE.borderRadius,
      ...(darkRainySidebar && selected
        ? {
            borderWidth: 0.5,
            borderColor: "rgba(255, 255, 255, 0.075)",
          }
        : isWorking && !selected
          ? {
              borderWidth: darkRainySidebar ? 0.5 : 1,
              borderColor: glimmerTokens.activeCardSubtleBorder,
              borderTopColor: glimmerTokens.activeCardTopHighlight,
            }
          : {}),
    };
    return {
      className: undefined,
      interactionClassName: "bg-thread-hover",
      interactionOpacity: selected ? 0 : 1,
      foregroundClassName: "text-drawer-foreground",
      mutedForegroundClassName: "text-drawer-foreground-muted",
      tertiaryForegroundClassName: "text-drawer-foreground-muted",
      mutedIconTintClassName: "accent-drawer-foreground-muted",
      tertiaryIconTintClassName: "accent-drawer-foreground-muted",
      style,
      cardStyle: { ...style, ...THREAD_LIST_V2_SIDEBAR_ROW_STYLE },
      swipeContainerStyle: THREAD_LIST_V2_SIDEBAR_ROW_CONTAINER_STYLE,
      swipeBackgroundColor: backgroundColor,
      providerIconSurfaceColor: selected
        ? selectedSidebarBg
        : darkRainySidebar
          ? "#0C0D10"
          : backgroundColor,
    };
  }

  if (isRainyWindow) {
    const flatSurface: ViewStyle = selected
      ? {
          backgroundColor: selectedBackgroundColor,
          borderWidth: 0,
          borderRadius: 0,
        }
      : GLIMMER_FLAT_ROW_SURFACE_STYLE;
    return {
      className: undefined,
      interactionClassName: "bg-row-hover",
      interactionOpacity: selected ? 0 : 1,
      foregroundClassName: "text-foreground",
      mutedForegroundClassName: "text-foreground-muted",
      tertiaryForegroundClassName: "text-foreground-tertiary",
      mutedIconTintClassName: "accent-foreground-muted",
      tertiaryIconTintClassName: "accent-foreground-tertiary",
      style: flatSurface,
      cardStyle: flatSurface,
      swipeContainerStyle: GLIMMER_FLAT_ROW_CONTAINER_STYLE,
      swipeBackgroundColor: "transparent",
      providerIconSurfaceColor: selected ? selectedBackgroundColor : glimmerTokens.bg,
    };
  }

  const borderRadius = isSlim ? 15 : 18;
  const surfaceStyle: ViewStyle = selected
    ? {
        backgroundColor: selectedBackgroundColor,
        borderColor: "transparent",
        borderWidth: 1,
        borderRadius,
      }
    : {
        backgroundColor: isSlim ? theme["--color-card-translucent"] : theme["--color-card"],
        borderColor: isWorking
          ? glimmerTokens.activeCardSubtleBorder
          : glimmerTokens.groupCardSubtleBorder,
        borderTopColor: isWorking
          ? glimmerTokens.activeCardTopHighlight
          : glimmerTokens.groupCardTopHighlight,
        borderWidth: 1,
        borderRadius,
        ...(isWorking ? glimmerTokens.cardShadow : {}),
      };

  return {
    className: undefined,
    interactionClassName: "bg-row-hover",
    interactionOpacity: selected ? 0 : 1,
    foregroundClassName: "text-foreground",
    mutedForegroundClassName: "text-foreground-muted",
    tertiaryForegroundClassName: "text-foreground-tertiary",
    mutedIconTintClassName: "accent-foreground-muted",
    tertiaryIconTintClassName: "accent-foreground-tertiary",
    style: surfaceStyle,
    cardStyle: surfaceStyle,
    swipeContainerStyle: isSlim ? SLIM_ROW_CONTAINER_STYLE : CARD_ROW_CONTAINER_STYLE,
    swipeBackgroundColor: "transparent",
    providerIconSurfaceColor: selected ? selectedBackgroundColor : theme["--color-card"],
  };
}
