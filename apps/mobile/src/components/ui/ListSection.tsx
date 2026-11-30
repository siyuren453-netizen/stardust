import { MOBILE_SHAPE } from "../../lib/designTokens";
import type { ReactNode } from "react";
import { Platform, View } from "react-native";

import { AppText as Text } from "./AppText";
import { useControlTheme } from "./useControlTheme";

export function ListSection(props: {
  readonly title?: string;
  readonly titleIcon?: ReactNode;
  readonly trailing?: ReactNode;
  readonly children: ReactNode;
  readonly footer?: string;
}) {
  const { themeId, colorScheme } = useControlTheme();
  const isRainyWindow = themeId === "rainy-window";
  const isDark = colorScheme === "dark";

  return (
    <View className="gap-2">
      {props.title ? (
        <View className="flex-row items-center justify-between gap-3">
          <View
            className={
              Platform.OS === "android"
                ? "min-w-0 flex-1 flex-row items-center gap-2 px-4"
                : "min-w-0 flex-1 flex-row items-center gap-2 px-2"
            }
          >
            {props.titleIcon}
            <Text textRole="footnote" className="shrink font-t3-medium text-foreground-muted">
              {props.title}
            </Text>
          </View>
          {props.trailing}
        </View>
      ) : null}
      <View
        className={
          isRainyWindow
            ? "overflow-hidden border-continuous"
            : "overflow-hidden border-continuous bg-grouped-card"
        }
        style={
          isRainyWindow
            ? {
                borderRadius: 20,
                borderWidth: 1,
                backgroundColor: isDark ? "rgba(22, 26, 52, 0.72)" : "rgba(250, 247, 241, 0.84)",
                borderColor: isDark ? "rgba(170, 184, 232, 0.16)" : "rgba(120, 108, 92, 0.14)",
              }
            : {
                borderRadius:
                  Platform.OS === "android" ? MOBILE_SHAPE.group.android : MOBILE_SHAPE.group.ios,
              }
        }
      >
        {props.children}
      </View>
      {props.footer ? (
        <Text textRole="footnote" className="px-4 text-foreground-muted">
          {props.footer}
        </Text>
      ) : null}
    </View>
  );
}
