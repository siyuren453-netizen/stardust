import type { ViewStyle } from "react-native";

import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type {
  MobileThemeAppearance,
  MobileThemeId,
  MobileThemeVariables,
} from "../../lib/mobileTheme";

export const THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME = "min-h-[52px] justify-center px-3.5 py-2.5";
import {
  THREAD_LIST_V2_SIDEBAR_ROW_STYLE,
  THREAD_LIST_V2_SIDEBAR_ROW_CONTAINER_STYLE,
} from "./thread-list-v2-platform";
export {
  THREAD_LIST_V2_SIDEBAR_ROW_STYLE,
  THREAD_LIST_V2_SIDEBAR_ROW_CONTAINER_STYLE,
  THREAD_LIST_V2_MONO_FONT,
  getThreadListV2NewBranchMenuTitle,
} from "./thread-list-v2-platform";

export const selectedThreadRowColors = {
  foregroundClassName: "text-thread-selected-foreground",
  mutedForegroundClassName: "text-thread-selected-foreground-muted",
  iconTintClassName: "accent-thread-selected-foreground",
  mutedIconTintClassName: "accent-thread-selected-foreground-muted",
};

export type ThreadListV2RowGroupPosition = "solo" | "first" | "middle" | "last";

export interface ThreadListV2RowAppearanceOptions {
  readonly themeId?: MobileThemeId;
  readonly themeAppearance?: MobileThemeAppearance;
  readonly isWorking?: boolean;
  readonly variant?: "card" | "slim";
  readonly hasHeading?: boolean;
  readonly groupPosition?: ThreadListV2RowGroupPosition | undefined;
}

function groupedRowRadii(groupPosition: ThreadListV2RowGroupPosition, radius: number): ViewStyle {
  if (groupPosition === "solo") return { borderRadius: radius };
  if (groupPosition === "first") {
    return {
      borderTopLeftRadius: radius,
      borderTopRightRadius: radius,
      borderBottomLeftRadius: 0,
      borderBottomRightRadius: 0,
    };
  }
  if (groupPosition === "last") {
    return {
      borderTopLeftRadius: 0,
      borderTopRightRadius: 0,
      borderBottomLeftRadius: radius,
      borderBottomRightRadius: radius,
    };
  }
  return { borderRadius: 0 };
}

export function getThreadListV2RowAppearance(
  theme: MobileThemeVariables,
  sidebarPane: boolean,
  selected: boolean,
  options?: ThreadListV2RowAppearanceOptions,
) {
  const appearance: MobileThemeAppearance = options?.themeAppearance ?? "light";
  const isWorking = options?.isWorking === true;
  const selectedBackgroundColor = theme["--color-thread-selected"];
  const glimmerTokens = getGlimmerDepthTokens(appearance, theme);

  if (sidebarPane) {
    const sidebarBg = theme["--color-drawer"];
    const style: ViewStyle = {
      backgroundColor: selected
        ? selectedBackgroundColor
        : isWorking
          ? glimmerTokens.activeCardBg
          : sidebarBg,
      borderRadius: THREAD_LIST_V2_SIDEBAR_ROW_STYLE.borderRadius,
      ...(isWorking && !selected
        ? {
            borderWidth: 1,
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
      swipeBackgroundColor: sidebarBg,
      providerIconSurfaceColor: selected ? selectedBackgroundColor : theme["--color-drawer"],
    };
  }

  const position = options?.groupPosition ?? "solo";
  const radii = groupedRowRadii(
    options?.hasHeading ? (position === "solo" ? "last" : "middle") : position,
    16,
  );
  const surfaceStyle: ViewStyle = {
    ...radii,
    backgroundColor: selected ? selectedBackgroundColor : theme["--color-card"],
  };
  const swipeContainerStyle: ViewStyle = {
    ...radii,
    overflow: "hidden",
    marginHorizontal: 16,
    marginBottom: position === "solo" || position === "last" ? 12 : 0,
  };

  return {
    className: undefined,
    interactionClassName: "bg-row-hover",
    interactionOpacity: selected ? 0 : 1,
    foregroundClassName: "text-foreground",
    mutedForegroundClassName: "text-foreground-secondary",
    tertiaryForegroundClassName: "text-foreground-secondary",
    mutedIconTintClassName: "accent-foreground-muted",
    tertiaryIconTintClassName: "accent-foreground-tertiary",
    style: surfaceStyle,
    cardStyle: surfaceStyle,
    swipeContainerStyle,
    swipeBackgroundColor: "transparent",
    providerIconSurfaceColor: selected ? selectedBackgroundColor : theme["--color-card"],
  };
}
