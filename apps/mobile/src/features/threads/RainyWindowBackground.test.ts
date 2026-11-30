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
    Defs: leaf("defs"),
    LinearGradient: leaf("linearGradient"),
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

  it("keeps touch pass-through enabled and defines glimmer depth dark and light palettes", () => {
    expect(source).toContain('pointerEvents="none"');
    for (const darkColor of ["#121528", "#0D1020", "#0A0C18", "#6366F1", "#38BDF8"]) {
      expect(source).toContain(darkColor);
    }
    for (const lightColor of ["#F6F3EC", "#F1ECE3", "#EBE5D9", "#FAF7F1"]) {
      expect(source).toContain(lightColor);
    }
  });

  it("omits noisy patterns, star fields, rain streaks, and droplets while keeping a readable top vignette", () => {
    expect(source).toContain("stopOpacity={isDark ? 0.56 : 0.62}");
    expect(source).toContain("stopOpacity={isDark ? 0.24 : 0.08}");
    expect(source).toContain("stopOpacity={isDark ? 0.11 : 0.08}");
    for (const forbidden of [
      "Pattern",
      "STAR_POINTS",
      "DARK_RAIN_STREAKS",
      "AMBIENT_EDGE_GLOWS",
      "LIGHT_RAIN_DROPLETS",
      "dotMatrixId",
      "rainPatternId",
    ]) {
      expect(source).not.toContain(forbidden);
    }
  });

  it("exports a React.memo-wrapped minimal gradient canvas for dark and light modes", () => {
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

    const darkMarkup = renderToStaticMarkup(
      createElement(RainyWindowBackground, { appearance: "dark" }),
    );
    expect(darkMarkup).toContain("#121528");
    expect(darkMarkup).toContain("#0D1020");
    expect(darkMarkup).toContain("#0A0C18");
    expect(darkMarkup).toContain("#6366F1");
    expect(darkMarkup).toContain("#38BDF8");
    expect(darkMarkup).not.toContain("#F6F3EC");
    expect(darkMarkup).not.toContain("<pattern");

    const lightMarkup = renderToStaticMarkup(
      createElement(RainyWindowBackground, { appearance: "light" }),
    );
    expect(lightMarkup).toContain("#F6F3EC");
    expect(lightMarkup).toContain("#F1ECE3");
    expect(lightMarkup).toContain("#EBE5D9");
    expect(lightMarkup).toContain("#6366F1");
    expect(lightMarkup).toContain("#38BDF8");
    expect(lightMarkup).not.toContain("#121528");
    expect(lightMarkup).not.toContain("<pattern");
  });
});
