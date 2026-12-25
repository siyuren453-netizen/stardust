import { createContext, use } from "react";
import { getGlimmerDepthTokens, type GlimmerDepthTokens } from "./glimmerDepthSurface";
import type { MobileThemeAppearance } from "./mobileTheme";

export const GlimmerDepthContext = createContext<GlimmerDepthTokens | null>(null);

export function useGlimmerDepthTokens(standaloneAppearance: MobileThemeAppearance = "light") {
  const base = getGlimmerDepthTokens(standaloneAppearance);
  const ctx = use(GlimmerDepthContext);
  return ctx ? { ...base, ...ctx } : base;
}
