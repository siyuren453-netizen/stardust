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

function groupedContainerStyle(
  groupPosition: ThreadListV2RowGroupPosition,
  radius: number,
): ViewStyle {
  return {
    ...groupedRowRadii(groupPosition, radius),
    overflow: "hidden",
    marginHorizontal: 16,
    marginTop: groupPosition === "solo" || groupPosition === "first" ? 2 : 0,
    marginBottom: groupPosition === "solo" || groupPosition === "last" ? 8 : 0,
  };
}

function groupedBorderWidths(groupPosition: ThreadListV2RowGroupPosition): ViewStyle {
  if (groupPosition === "solo") return { borderWidth: 0.5 };
  if (groupPosition === "first") {
    return {
      borderTopWidth: 0.5,
      borderLeftWidth: 0.5,
      borderRightWidth: 0.5,
      borderBottomWidth: 0,
    };
  }
  if (groupPosition === "last") {
    return {
      borderTopWidth: 0,
      borderLeftWidth: 0.5,
      borderRightWidth: 0.5,
      borderBottomWidth: 0.5,
    };
  }
  return { borderTopWidth: 0, borderLeftWidth: 0.5, borderRightWidth: 0.5, borderBottomWidth: 0 };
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
  const appearance: MobileThemeAppearance = options?.themeAppearance ?? "light";
  const isWorking = options?.isWorking === true;
  const isSlim = options?.variant === "slim";
  const selectedBackgroundColor = theme["--color-thread-selected"];
  const glimmerTokens = getGlimmerDepthTokens(appearance, theme);

  if (sidebarPane) {
    const backgroundColor = theme["--color-drawer"];
    const style: ViewStyle = {
      backgroundColor: selected
        ? selectedBackgroundColor
        : isWorking
          ? glimmerTokens.activeCardBg
          : backgroundColor,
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
      swipeBackgroundColor: backgroundColor,
      providerIconSurfaceColor: selected ? selectedBackgroundColor : backgroundColor,
    };
  }

  const groupPosition = options?.groupPosition;
  const borderRadius = groupPosition ? (isSlim ? 18 : 20) : isSlim ? 15 : 18;
  const groupedRadii = groupPosition
    ? groupedRowRadii(groupPosition, borderRadius)
    : { borderRadius };
  const groupedBorders = groupPosition ? groupedBorderWidths(groupPosition) : { borderWidth: 1 };
  const groupedHairlineColor =
    appearance === "dark" ? "rgba(255, 255, 255, 0.08)" : "rgba(17, 19, 24, 0.06)";
  const surfaceStyle: ViewStyle = selected
    ? {
        backgroundColor: selectedBackgroundColor,
        borderColor: "transparent",
        ...groupedBorders,
        ...groupedRadii,
      }
    : {
        backgroundColor: isSlim ? theme["--color-card-translucent"] : theme["--color-card"],
        borderColor: groupPosition
          ? groupedHairlineColor
          : isWorking
            ? glimmerTokens.activeCardSubtleBorder
            : glimmerTokens.groupCardSubtleBorder,
        ...(groupPosition === undefined
          ? {
              borderTopColor: isWorking
                ? glimmerTokens.activeCardTopHighlight
                : glimmerTokens.groupCardTopHighlight,
            }
          : {}),
        ...groupedBorders,
        ...groupedRadii,
        ...(isWorking && !groupPosition ? glimmerTokens.cardShadow : {}),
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
    swipeContainerStyle: groupPosition
      ? groupedContainerStyle(groupPosition, borderRadius)
      : isSlim
        ? SLIM_ROW_CONTAINER_STYLE
        : CARD_ROW_CONTAINER_STYLE,
    swipeBackgroundColor: "transparent",
    providerIconSurfaceColor: selected ? selectedBackgroundColor : theme["--color-card"],
  };
}
