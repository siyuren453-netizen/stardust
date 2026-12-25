import { useId, type ReactNode } from "react";
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";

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

/**
 * Liquid Obsidian layered focal surface:
 * - Light mode: deep charcoal obsidian (#171B24 -> #0B0D12) for strong figure-ground contrast.
 * - Dark mode: deep marine obsidian (#182338 -> #0B0F19) + 0.5px specular top highlight.
 * Pure static SVG layers with zero looping animations.
 */
export function GlimmerObsidianSurface(props: GlimmerObsidianSurfaceProps) {
  const appearance = props.appearance ?? (props.tokens?.isDark ? "dark" : "light");
  const fallback = getGlimmerDepthTokens(appearance);
  const startColor = props.tokens?.obsidianSurfaceStart ?? fallback.obsidianSurfaceStart;
  const endColor = props.tokens?.obsidianSurfaceEnd ?? fallback.obsidianSurfaceEnd;
  const sheenColor = props.tokens?.obsidianSheenColor ?? fallback.obsidianSheenColor;
  const topHighlight = props.tokens?.obsidianTopHighlight ?? fallback.obsidianTopHighlight;
  const borderColor = props.tokens?.obsidianBorder ?? fallback.obsidianBorder;
  const radius = props.borderRadius ?? 24;
  const rawId = useId().replaceAll(":", "");
  const gradId = `obsidian-bg-${rawId}`;
  const sheenId = `obsidian-sheen-${rawId}`;

  return (
    <View
      className={props.className}
      style={[
        {
          borderRadius: radius,
          borderCurve: "continuous",
          overflow: "hidden",
          backgroundColor: endColor,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor,
          ...(Platform.OS === "ios"
            ? {
                shadowColor: "#04070D",
                shadowOpacity: appearance === "dark" ? 0.36 : 0.16,
                shadowRadius: 18,
                shadowOffset: { width: 0, height: 10 },
              }
            : {
                elevation: 4,
              }),
        },
        props.style,
      ]}
    >
      <View
        pointerEvents="none"
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        style={StyleSheet.absoluteFill}
      >
        <Svg width="100%" height="100%" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
              <Stop offset="0%" stopColor={startColor} stopOpacity={1} />
              <Stop offset="100%" stopColor={endColor} stopOpacity={1} />
            </LinearGradient>
            {props.showSheen !== false ? (
              <RadialGradient id={sheenId} cx="86%" cy="10%" r="62%" fx="86%" fy="10%">
                <Stop offset="0%" stopColor={sheenColor} stopOpacity={1} />
                <Stop offset="100%" stopColor={sheenColor} stopOpacity={0} />
              </RadialGradient>
            ) : null}
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${gradId})`} />
          {props.showSheen !== false ? (
            <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${sheenId})`} />
          ) : null}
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
  );
}
