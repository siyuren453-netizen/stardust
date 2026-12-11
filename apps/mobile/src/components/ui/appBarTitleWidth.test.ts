import { describe, expect, it } from "vite-plus/test";

import { iosAlignedHeaderTitleWidth } from "./appBarTitleWidth";

describe("iOS header title width", () => {
  it.each([
    [0, 273],
    [1, 225],
    [2, 177],
  ])("reserves room for back and %i trailing controls on a 393pt phone", (trailingCount, width) => {
    expect(iosAlignedHeaderTitleWidth(393, null, 1, trailingCount)).toBe(width);
  });

  it("allows for native margins while honoring a wider native toolbar", () => {
    expect(iosAlignedHeaderTitleWidth(393, 164, 1, 2)).toBe(177);
    expect(iosAlignedHeaderTitleWidth(393, 240, 1, 2)).toBe(153);
    expect(iosAlignedHeaderTitleWidth(150, null, 1, 2)).toBe(0);
  });
});
