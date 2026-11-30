import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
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
    Circle: leaf("circle"),
    Defs: leaf("defs"),
    G: leaf("g"),
    Line: leaf("line"),
    LinearGradient: leaf("linearGradient"),
    Path: leaf("path"),
    Pattern: leaf("pattern"),
    RadialGradient: leaf("radialGradient"),
    Rect: leaf("rect"),
    Stop: leaf("stop"),
  };
});

import DefaultRainyWindowBackground, { RainyWindowBackground } from "./RainyWindowBackground";

describe("RainyWindowBackground", () => {
  const source = NodeFS.readFileSync(
    NodePath.resolve(import.meta.dirname, "./RainyWindowBackground.tsx"),
    "utf8",
  );

  it("never reads prefers-color-scheme or useColorScheme directly", () => {
    expect(source).not.toContain("prefers-color-scheme");
    expect(source).not.toContain("useColorScheme");
  });

  it("keeps touch pass-through enabled and defines refined dark and light rainy-window palettes", () => {
    expect(source).toContain('pointerEvents="none"');
    for (const darkColor of [
      "#13152E",
      "#181A35",
      "#221A35",
      "#0D1024",
      "#FFD38A",
      "#F7A1B5",
      "#BFD3FF",
    ]) {
      expect(source).toContain(darkColor);
    }
    for (const lightColor of ["#F2ECE2", "#EFE7DB", "#EEDFCA", "#BCC8EE", "#5E6BAE"]) {
      expect(source).toContain(lightColor);
    }
  });

  it("keeps top header legible without crossing string lights or muddy brown bottom glow", () => {
    expect(source).toContain("stopOpacity={isDark ? 0.68 : 0.78}");
    expect(source).toContain("fillOpacity={isDark ? 0.34 : 0.3}");
    expect(source).not.toContain("STRING_LIGHT_BULBS");
    expect(source).not.toContain("M0 68");
    expect(source).not.toContain("#C9704A");
    expect(source).not.toContain("#F2A25C");
  });

  it("exports a React.memo-wrapped component with hoisted static SVG layers for dark and light modes", () => {
    expect(RainyWindowBackground).toBe(DefaultRainyWindowBackground);
    const memoComponent = RainyWindowBackground as unknown as {
      $$typeof?: symbol;
      compare?: unknown;
      type?: unknown;
    };
    expect(memoComponent.$$typeof).toBe(Symbol.for("react.memo"));
    expect(memoComponent.compare).toBeNull();
    expect(typeof memoComponent.type).toBe("function");
    expect(source).toContain("const CONTAINER_STYLE = StyleSheet.absoluteFill");
    expect(source).toContain("const DARK_AMBIENT_LAYER");
    expect(source).toContain("const LIGHT_AMBIENT_LAYER");

    const darkMarkup = renderToStaticMarkup(
      createElement(RainyWindowBackground, { appearance: "dark" }),
    );
    expect(darkMarkup).toContain("#13152E");
    expect(darkMarkup).toContain("#FFD38A");
    expect(darkMarkup).not.toContain("#F2ECE2");

    const lightMarkup = renderToStaticMarkup(
      createElement(RainyWindowBackground, { appearance: "light" }),
    );
    expect(lightMarkup).toContain("#F2ECE2");
    expect(lightMarkup).toContain("#5E6BAE");
    expect(lightMarkup).not.toContain("#FFD38A");
  });
});
