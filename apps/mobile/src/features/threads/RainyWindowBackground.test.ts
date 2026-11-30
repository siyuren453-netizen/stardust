import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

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
});
