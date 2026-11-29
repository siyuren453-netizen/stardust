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

  it("keeps touch pass-through enabled and defines dark and light rainy-window palettes", () => {
    expect(source).toContain('pointerEvents="none"');
    for (const darkColor of ["#13152E", "#181A35", "#221A35", "#FFD38A", "#F7A1B5", "#BFD3FF"]) {
      expect(source).toContain(darkColor);
    }
    for (const lightColor of ["#F2ECE2", "#EFE7DB", "#EEDFCA", "#BCC8EE", "#5E6BAE"]) {
      expect(source).toContain(lightColor);
    }
  });
});
