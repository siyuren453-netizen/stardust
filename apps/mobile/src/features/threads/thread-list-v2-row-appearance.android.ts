import { msg } from "gt-react-native";
import type { ViewStyle } from "react-native";

import { m, type MessageResolver } from "../../i18n/messages";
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
  borderRadius: 16,
  overflow: "hidden",
  marginHorizontal: 14,
  marginVertical: 4.5,
} satisfies ViewStyle;

const SLIM_ROW_CONTAINER_STYLE = {
  borderRadius: 14,
  overflow: "hidden",
  marginHorizontal: 14,
  marginVertical: 3.5,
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
  const isDark = options?.themeAppearance === "dark";
  const isWorking = options?.isWorking === true;
  const isSlim = options?.variant === "slim";
  const selectedBackgroundColor = theme["--color-thread-selected"];
  const workingBorderColor = isDark ? "rgba(52, 211, 153, 0.46)" : "rgba(16, 185, 129, 0.42)";

  if (sidebarPane) {
    const backgroundColor = theme["--color-drawer"];
    const style: ViewStyle = {
      backgroundColor: selected ? selectedBackgroundColor : backgroundColor,
      borderRadius: THREAD_LIST_V2_SIDEBAR_ROW_STYLE.borderRadius,
      ...(isWorking && !selected ? { borderWidth: 1, borderColor: workingBorderColor } : {}),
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
      providerIconSurfaceColor: selected ? selectedBackgroundColor : backgroundColor,
    };
  }

  const cardBackgroundColor = selected
    ? selectedBackgroundColor
    : isRainyWindow
      ? isDark
        ? isWorking
          ? "#152336D8"
          : isSlim
            ? "#181B3399"
            : "#181B33CC"
        : isWorking
          ? "#F5FAF6E2"
          : isSlim
            ? "#F6F2EAA8"
            : "#F6F2EAD4"
      : isSlim
        ? theme["--color-card-translucent"]
        : theme["--color-card"];

  const cardBorderColor = selected
    ? "transparent"
    : isWorking
      ? workingBorderColor
      : isRainyWindow
        ? isDark
          ? isSlim
            ? "rgba(165, 178, 225, 0.12)"
            : "rgba(165, 178, 225, 0.16)"
          : isSlim
            ? "rgba(120, 108, 92, 0.11)"
            : "rgba(120, 108, 92, 0.14)"
        : isSlim
          ? theme["--color-separator"]
          : theme["--color-border-subtle"];

  const borderRadius = isSlim ? 14 : 16;
  const surfaceStyle: ViewStyle = {
    backgroundColor: cardBackgroundColor,
    borderColor: cardBorderColor,
    borderWidth: 1,
    borderRadius,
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
    providerIconSurfaceColor: selected
      ? selectedBackgroundColor
      : isRainyWindow
        ? isDark
          ? "#181B33"
          : "#F6F2EA"
        : theme["--color-card"],
  };
}
