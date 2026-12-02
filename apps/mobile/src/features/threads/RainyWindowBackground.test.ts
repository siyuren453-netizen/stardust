import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  Animated: {
    Value: class {
      constructor(public value: number) {}
    },
    View: ({ children }: { readonly children?: ReactNode }) => createElement("div", null, children),
    timing: () => ({ start: () => {}, stop: () => {} }),
  },
  Easing: {
    cubic: (x: number) => x,
    out: (fn: (x: number) => number) => fn,
  },
  Platform: { OS: "ios" },
  StyleSheet: {
    absoluteFill: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 },
  },
  View: ({ children }: { readonly children?: ReactNode }) => createElement("div", null, children),
}));

vi.mock("react-native-svg", () => {
  const leaf =
    (tag: string) =>
    ({ children, ...rest }: { readonly children?: ReactNode; readonly [key: string]: unknown }) =>
      createElement(tag, rest, children);
  return {
    default: leaf("svg"),
    Defs: leaf("defs"),
    RadialGradient: leaf("radialGradient"),
    Rect: leaf("rect"),
    Stop: leaf("stop"),
  };
});

vi.mock("../../state/glimmerSkyIntensity", () => ({
  useGlimmerSkyIntensity: () => 1,
}));

import {
  getGlimmerDepthCardStyle,
  getGlimmerDepthTokens,
  getGlimmerHeroTimerStyle,
  resolveGlimmerSkyIntensity,
} from "../../lib/glimmerDepthSurface";
import DefaultRainyWindowBackground, { RainyWindowBackground } from "./RainyWindowBackground";

describe("RainyWindowBackground", () => {
  const source = NodeFS.readFileSync(
    NodePath.resolve(import.meta.dirname, "./RainyWindowBackground.tsx"),
    "utf8",
  );

  it("never reads prefers-color-scheme or useColorScheme directly and never loops", () => {
    expect(source).not.toContain("prefers-color-scheme");
    expect(source).not.toContain("useColorScheme");
    expect(source).not.toContain("withRepeat");
    expect(source).not.toContain("Animated.loop");
  });

  it("uses the pure Cobalt B matte-black dark and morning-glimmer porcelain light radial sky stops with zero legacy blue-black or purple", () => {
    const darkTokens = getGlimmerDepthTokens("dark");
    const lightTokens = getGlimmerDepthTokens("light");
    expect(darkTokens.bg).toBe("#0A0B0E");
    expect(darkTokens.skyStops).toEqual(["#151822", "#11131A", "#0D0E13", "#0A0B0E"]);
    expect(darkTokens.accent).toBe("#3B9EFF");
    expect(darkTokens.lamp).toBe("#3B9EFF");
    expect(darkTokens.heroGradient).toEqual(["#16325C", "#10213E"]);
    expect(darkTokens.cardShadow).toEqual({});
    expect(lightTokens.bg).toBe("#F1F3F7");
    expect(lightTokens.sheet).toBe("#FFFFFF");
    expect(lightTokens.sheet2).toBe("#EBEEF4");
    expect(lightTokens.bubble).toBe("#EBF0F7");
    expect(lightTokens.seg).toBe("rgba(15, 23, 36, 0.065)");
    expect(lightTokens.line).toBe("rgba(15, 23, 36, 0.09)");
    expect(lightTokens.skyStops).toEqual(["#DCEBFF", "#E8F1FC", "#EFF3F8", "#F1F3F7"]);
    expect(lightTokens.accent).toBe("#0071E3");
    expect(lightTokens.heroGradient).toEqual(["#0B6EDB", "#1F52C7"]);
    expect(lightTokens.cardShadow).toEqual({
      shadowColor: "#0F1724",
      shadowOpacity: 0.055,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 2 },
      elevation: 1,
    });
    expect(getGlimmerDepthCardStyle("light", "group", 24)).toMatchObject({
      backgroundColor: "#FFFFFF",
      borderColor: "rgba(15, 23, 36, 0.09)",
      shadowColor: "#0F1724",
      elevation: 1,
    });
    expect(getGlimmerDepthCardStyle("dark", "group", 24).elevation).toBeUndefined();

    const darkMarkup = renderToStaticMarkup(
      createElement(RainyWindowBackground, { appearance: "dark", intensity: 1 }),
    );
    expect(darkMarkup).toContain("#151822");
    expect(darkMarkup).toContain("#11131A");
    expect(darkMarkup).toContain("#0D0E13");
    expect(darkMarkup).not.toContain('viewBox="0 0 390 844"');
    expect(darkMarkup).not.toContain("#6366F1");
    expect(darkMarkup).not.toContain("#080E1A");

    const lightMarkup = renderToStaticMarkup(
      createElement(RainyWindowBackground, { appearance: "light", intensity: 0.3 }),
    );
    expect(lightMarkup).toContain("#DCEBFF");
    expect(lightMarkup).toContain("#E8F1FC");
    expect(lightMarkup).toContain("#EFF3F8");
    expect(lightMarkup).toContain('viewBox="0 0 390 844"');
  });

  it("renders crisp tabular-nums hero timer styles with zero glowing text shadow", () => {
    const darkLarge = getGlimmerHeroTimerStyle("dark", "large");
    const darkCompact = getGlimmerHeroTimerStyle("dark", "compact");
    const lightLarge = getGlimmerHeroTimerStyle("light", "large");

    expect(darkLarge.fontVariant).toEqual(["tabular-nums"]);
    expect(darkCompact.fontVariant).toEqual(["tabular-nums"]);
    expect(darkLarge.textShadowRadius).toBeUndefined();
    expect(darkCompact.textShadowRadius).toBeUndefined();
    expect(lightLarge.textShadowRadius).toBeUndefined();
    expect(lightLarge.paddingHorizontal).toBeUndefined();
  });

  it("maps running, online-idle, and offline states to 1.0, 0.3, and 0.0 sky intensities", () => {
    expect(resolveGlimmerSkyIntensity({ hasRunningTask: true, isOnline: true })).toBe(1);
    expect(resolveGlimmerSkyIntensity({ hasRunningTask: true, isOnline: false })).toBe(1);
    expect(resolveGlimmerSkyIntensity({ hasRunningTask: false, isOnline: true })).toBe(0.3);
    expect(resolveGlimmerSkyIntensity({ hasRunningTask: false, isOnline: false })).toBe(0);
  });

  it("exports a React.memo-wrapped minimal radial sky canvas with touch pass-through", () => {
    expect(RainyWindowBackground).toBe(DefaultRainyWindowBackground);
    const memoComponent = RainyWindowBackground as unknown as {
      $$typeof?: symbol;
      compare?: unknown;
      type?: unknown;
    };
    expect(memoComponent.$$typeof).toBe(Symbol.for("react.memo"));
    expect(memoComponent.compare).toBeNull();
    expect(typeof memoComponent.type).toBe("function");
    expect(source).toContain('pointerEvents="none"');
  });
});
