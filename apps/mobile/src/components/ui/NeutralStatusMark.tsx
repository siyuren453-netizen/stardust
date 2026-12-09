import { memo } from "react";
import { View } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";

import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";

export type NeutralStatusKind = "running" | "approval" | "done" | "idle" | "unread" | "device";

export interface NeutralStatusMarkProps {
  readonly kind: NeutralStatusKind;
  readonly appearance: MobileThemeAppearance;
  readonly size?: number;
  readonly color?: string;
  readonly accessibilityLabel?: string;
}

/**
 * Static neutral status marks matching Glimmer v3 (shared.css / 手机-04/05/07/08).
 * Intentionally non-looping so running indicators never cause continuous repaints.
 */
function NeutralStatusMarkImpl(props: NeutralStatusMarkProps) {
  const tokens = getGlimmerDepthTokens(props.appearance);
  const size = props.size ?? (props.kind === "approval" || props.kind === "device" ? 14 : 13);
  const primaryColor =
    props.color ??
    (props.kind === "approval" || props.kind === "unread"
      ? tokens.t1
      : props.kind === "idle"
        ? tokens.t3
        : tokens.t2);

  return (
    <View
      accessible={Boolean(props.accessibilityLabel)}
      accessibilityLabel={props.accessibilityLabel}
      style={{
        width: size,
        height: size,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      {props.kind === "running" ? (
        <Svg width={size} height={size} viewBox="0 0 14 14" fill="none">
          <Circle cx={7} cy={7} r={4.8} stroke={tokens.trackBg} strokeWidth={1.8} />
          <Path
            d="M7 2.2a4.8 4.8 0 1 1-4.16 7.2"
            stroke={primaryColor}
            strokeWidth={1.8}
            strokeLinecap="round"
          />
        </Svg>
      ) : props.kind === "approval" ? (
        <Svg width={size} height={size} viewBox="0 0 14 14" fill="none">
          <Circle cx={7} cy={7} r={6} fill={primaryColor} />
          <Path d="M7 3.9v3.6" stroke={tokens.sheet} strokeWidth={1.6} strokeLinecap="round" />
          <Circle cx={7} cy={10.1} r={0.95} fill={tokens.sheet} />
        </Svg>
      ) : props.kind === "done" ? (
        <Svg width={size} height={size} viewBox="0 0 14 14" fill="none">
          <Path
            d="M2.8 7.3 5.6 10.1 11.2 4.3"
            stroke={primaryColor}
            strokeWidth={1.7}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      ) : props.kind === "unread" ? (
        <Svg width={size} height={size} viewBox="0 0 14 14" fill="none">
          <Circle cx={7} cy={7} r={3.2} fill={primaryColor} />
        </Svg>
      ) : props.kind === "device" ? (
        <Svg width={size} height={size} viewBox="0 0 16 16" fill="none">
          <Rect
            x={2}
            y={2.8}
            width={12}
            height={8.2}
            rx={1.6}
            stroke={primaryColor}
            strokeWidth={1.45}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M5.6 13.4h4.8M8 11v2.4"
            stroke={primaryColor}
            strokeWidth={1.45}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      ) : (
        <Svg width={size} height={size} viewBox="0 0 14 14" fill="none">
          <Circle cx={7} cy={7} r={3} stroke={primaryColor} strokeWidth={1.45} />
        </Svg>
      )}
    </View>
  );
}

export const NeutralStatusMark = memo(NeutralStatusMarkImpl);

export const GlimmerBrandStar = memo(function GlimmerBrandStar(props: {
  readonly size?: number;
  readonly color: string;
}) {
  const size = props.size ?? 20;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 2.5C12.9 7.8 16.2 11.1 21.5 12C16.2 12.9 12.9 16.2 12 21.5C11.1 16.2 7.8 12.9 2.5 12C7.8 11.1 11.1 7.8 12 2.5Z"
        fill={props.color}
      />
    </Svg>
  );
});
