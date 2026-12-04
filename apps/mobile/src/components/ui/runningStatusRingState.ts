import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";

export function resolveRunningStatusRingColor(appearance: MobileThemeAppearance): string {
  return getGlimmerDepthTokens(appearance).ok;
}

export function shouldAnimateRunningStatusRing(input: {
  readonly active: boolean;
  readonly reducedMotion: boolean;
  readonly appActive: boolean;
  readonly focused: boolean;
}): boolean {
  return input.active && !input.reducedMotion && input.appActive && input.focused;
}
