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

  it("uses the Night-Sky Deep Blue dark and Teal light radial sky stops with zero legacy purple", () => {
    const darkTokens = getGlimmerDepthTokens("dark");
    const lightTokens = getGlimmerDepthTokens("light");
    expect(darkTokens.bg).toBe("#080E1A");
    expect(darkTokens.skyStops).toEqual(["#1B3B6B", "#112648", "#0B1830", "#080E1A"]);
    expect(darkTokens.lamp).toBe("#C9F3FA");
    expect(lightTokens.bg).toBe("#F6F7F9");
    expect(lightTokens.skyStops).toEqual(["#9BD2E4", "#C3E4EE", "#E6F1F5", "#F6F7F9"]);

    const darkMarkup = renderToStaticMarkup(
      createElement(RainyWindowBackground, { appearance: "dark", intensity: 1 }),
    );
    expect(darkMarkup).toContain("#1B3B6B");
    expect(darkMarkup).toContain("#112648");
    expect(darkMarkup).toContain("#0B1830");
    expect(darkMarkup).not.toContain('viewBox="0 0 390 844"');
    expect(darkMarkup).not.toContain("#6366F1");

    const lightMarkup = renderToStaticMarkup(
      createElement(RainyWindowBackground, { appearance: "light", intensity: 0.3 }),
    );
    expect(lightMarkup).toContain("#9BD2E4");
    expect(lightMarkup).toContain("#C3E4EE");
    expect(lightMarkup).toContain("#E6F1F5");
    expect(lightMarkup).toContain('viewBox="0 0 390 844"');
  });

  it("expands dark hero timer canvas bounds with balanced negative margins to prevent shadow clipping boxes", () => {
    const darkLarge = getGlimmerHeroTimerStyle("dark", "large");
    const darkCompact = getGlimmerHeroTimerStyle("dark", "compact");
    const lightLarge = getGlimmerHeroTimerStyle("light", "large");

    expect(darkLarge.textShadowRadius).toBeLessThanOrEqual(8);
    expect(darkLarge.paddingHorizontal).toBeGreaterThan(darkLarge.textShadowRadius ?? 0);
    expect(darkLarge.marginHorizontal).toBe(-(darkLarge.paddingHorizontal as number));
    expect(darkCompact.paddingHorizontal).toBeGreaterThan(darkCompact.textShadowRadius ?? 0);
    expect(darkCompact.marginHorizontal).toBe(-(darkCompact.paddingHorizontal as number));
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
