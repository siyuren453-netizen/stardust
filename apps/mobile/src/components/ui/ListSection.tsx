import type { ReactNode } from "react";
import { Platform, View } from "react-native";

import { MOBILE_SHAPE } from "../../lib/designTokens";
import { getGlimmerDepthCardStyle, getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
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
  const glimmerTokens = isRainyWindow ? getGlimmerDepthTokens(colorScheme) : null;

  return (
    <View className={isRainyWindow && props.title ? "gap-2 pt-2" : "gap-2"}>
      {props.title ? (
        <View className="flex-row items-center justify-between gap-3">
          <View
            className={
              isRainyWindow
                ? "min-w-0 flex-1 flex-row items-center gap-2 px-4"
                : Platform.OS === "android"
                  ? "min-w-0 flex-1 flex-row items-center gap-2 px-4"
                  : "min-w-0 flex-1 flex-row items-center gap-2 px-2"
            }
          >
            {props.titleIcon}
            {isRainyWindow ? (
              <Text
                textRole="footnote"
                className="shrink font-t3-normal"
                style={{ color: glimmerTokens?.t2 }}
              >
                {props.title}
              </Text>
            ) : (
              <Text textRole="footnote" className="shrink font-t3-medium text-foreground-muted">
                {props.title}
              </Text>
            )}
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
            ? getGlimmerDepthCardStyle(colorScheme, "group", 24)
            : {
                borderRadius:
                  Platform.OS === "android" ? MOBILE_SHAPE.group.android : MOBILE_SHAPE.group.ios,
              }
        }
      >
        {props.children}
      </View>
      {props.footer ? (
        isRainyWindow ? (
          <Text textRole="caption" className="px-4" style={{ color: glimmerTokens?.t3 }}>
            {props.footer}
          </Text>
        ) : (
          <Text textRole="footnote" className="px-4 text-foreground-muted">
            {props.footer}
          </Text>
        )
      ) : null}
    </View>
  );
}
