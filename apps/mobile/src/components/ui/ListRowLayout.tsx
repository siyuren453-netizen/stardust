import type { ReactNode } from "react";
import { Platform, useWindowDimensions, View } from "react-native";

import { cn } from "../../lib/cn";
import { AppText } from "./AppText";
import { SymbolView, type AppSymbolName } from "./AppSymbol";

export interface ListRowContentProps {
  readonly icon?: AppSymbolName;
  /** Drawn in the icon column for marks a single symbol can't express. */
  readonly leading?: ReactNode;
  readonly label: string;
  readonly description?: string;
  readonly detail?: string;
  /** Static online/connection dot drawn beside detail. */
  readonly detailDotColor?: string;
  /** Rich secondary content under the description, such as scores with emphasized values. */
  readonly meta?: ReactNode;
  readonly disabled?: boolean;
}

export function ListRowLayout({
  icon,
  leading,
  label,
  description,
  detail,
  detailDotColor,
  meta,
  disabled,
  accessory,
  tone = "default",
}: ListRowContentProps & { readonly accessory?: ReactNode; readonly tone?: "default" | "danger" }) {
  const { fontScale } = useWindowDimensions();
  const stackDetail = fontScale >= 1.5;
  return (
    <View
      className={cn(
        "flex-row items-center gap-3 px-4 py-2",
        description || meta || (detail && stackDetail)
          ? "min-h-[60px]"
          : "min-h-11 android:min-h-12",
        disabled && "opacity-45",
      )}
    >
      {icon ? (
        <View className="size-6 items-center justify-center">
          <SymbolView
            name={icon}
            size={Platform.OS === "android" ? 24 : 22}
            tintColorClassName={tone === "danger" ? "accent-danger-foreground" : "accent-icon"}
            type="monochrome"
            weight="regular"
          />
        </View>
      ) : leading ? (
        <View className="size-6 items-center justify-center">{leading}</View>
      ) : null}
      <View className="min-w-0 flex-1 gap-1">
        <AppText
          textRole="body"
          className={cn(
            "font-t3-medium",
            tone === "danger" ? "text-danger-foreground" : "text-foreground",
          )}
        >
          {label}
        </AppText>
        {description ? (
          <AppText textRole="footnote" className="text-foreground-muted">
            {description}
          </AppText>
        ) : null}
        {meta}
        {(detail || detailDotColor) && stackDetail ? (
          <View className="flex-row items-center gap-1">
            {detailDotColor ? (
              <View
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: detailDotColor,
                }}
              />
            ) : null}
            {detail ? (
              <AppText textRole="footnote" className="text-foreground-muted">
                {detail}
              </AppText>
            ) : null}
          </View>
        ) : null}
      </View>
      {(detail || detailDotColor) && !stackDetail ? (
        <View className="max-w-[44%] shrink flex-row items-center justify-end gap-1">
          {detailDotColor ? (
            <View
              style={{
                width: 8,
                height: 8,
                borderRadius: 4,
                backgroundColor: detailDotColor,
              }}
            />
          ) : null}
          {detail ? (
            <AppText textRole="footnote" className="shrink text-right text-foreground-muted">
              {detail}
            </AppText>
          ) : null}
        </View>
      ) : null}
      {accessory}
    </View>
  );
}
