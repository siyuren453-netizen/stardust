import { useId, type ReactNode } from "react";
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { getGlimmerDepthTokens, type GlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";

export interface GlimmerObsidianSurfaceProps {
  readonly children: ReactNode;
  readonly appearance?: MobileThemeAppearance;
  readonly tokens?: Partial<GlimmerDepthTokens> | undefined;
  readonly borderRadius?: number;
  readonly showSheen?: boolean;
  readonly style?: StyleProp<ViewStyle>;
  readonly className?: string;
}

/** Static SVG focal card surface (Warm Alabaster in light, Obsidian-Graphite in dark; no looping animations). */
export function GlimmerObsidianSurface(props: GlimmerObsidianSurfaceProps) {
  const appearance = props.appearance ?? (props.tokens?.isDark ? "dark" : "light");
  const isDark = appearance === "dark";
  const fallback = getGlimmerDepthTokens(appearance);
  const startColor = props.tokens?.obsidianSurfaceStart ?? fallback.obsidianSurfaceStart;
  const endColor = props.tokens?.obsidianSurfaceEnd ?? fallback.obsidianSurfaceEnd;
  const topHighlight = props.tokens?.obsidianTopHighlight ?? fallback.obsidianTopHighlight;
  const borderColor = props.tokens?.obsidianBorder ?? fallback.obsidianBorder;
  const radius = props.borderRadius ?? 20;
  const rawId = useId().replaceAll(":", "");
  const gradId = `obsidian-bg-${rawId}`;

  return (
    <View
      className={props.className}
      style={[
        {
          borderRadius: radius,
          borderCurve: "continuous",
          backgroundColor: endColor,
          ...(Platform.OS === "ios"
            ? isDark
              ? {
                  shadowColor: "#000000",
                  shadowOpacity: 0.28,
                  shadowRadius: 14,
                  shadowOffset: { width: 0, height: 6 },
                }
              : {
                  shadowColor: "#141413",
                  shadowOpacity: 0.05,
                  shadowRadius: 12,
                  shadowOffset: { width: 0, height: 4 },
                }
            : {
                elevation: isDark ? 2 : 1,
              }),
        },
        props.style,
      ]}
    >
      <View
        style={{
          borderRadius: radius,
          borderCurve: "continuous",
          overflow: "hidden",
          backgroundColor: endColor,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor,
        }}
      >
        <View
          pointerEvents="none"
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          style={StyleSheet.absoluteFill}
        >
          <Svg width="100%" height="100%" preserveAspectRatio="none">
            <Defs>
              <LinearGradient id={gradId} x1="0%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0%" stopColor={startColor} stopOpacity={1} />
                <Stop offset="100%" stopColor={endColor} stopOpacity={1} />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${gradId})`} />
          </Svg>
          <View
            style={{
              position: "absolute",
              top: 0,
              left: radius * 0.45,
              right: radius * 0.45,
              height: 0.5,
              backgroundColor: topHighlight,
            }}
          />
        </View>
        {props.children}
      </View>
    </View>
  );
}
