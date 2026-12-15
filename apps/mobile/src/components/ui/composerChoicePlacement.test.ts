import { expect, it } from "vite-plus/test";
import { placeComposerPanel } from "./composerChoicePlacement";

const phone = {
  width: 320,
  height: 700,
  top: 44,
  bottom: 28,
  insetLeft: 0,
  insetRight: 0,
  anchorX: 286,
  anchorY: 600,
  anchorHeight: 44,
};

it("leaves room for the selected control and clamps to the safe width on small screens", () => {
  const result = placeComposerPanel(phone);
  expect(result.left).toBe(12);
  expect(result.width).toBe(296);
  expect(result.bottom).toBe(108);
  expect(result.maxHeight).toBe(540);
});

it("opens below rows near the top without covering the keyboard", () => {
  const result = placeComposerPanel({ ...phone, anchorY: 72, bottom: 270 });
  expect(result.top).toBe(124);
  expect(result.top! + result.maxHeight).toBe(422);
});

it("clears the keyboard when its frame changes before the anchor catches up", () => {
  const result = placeComposerPanel({ ...phone, bottom: 320 });
  expect(result.bottom).toBe(328);
  expect(result.maxHeight).toBe(320);
});

it("respects landscape camera cutouts on either side", () => {
  for (const anchorX of [35, 820]) {
    const result = placeComposerPanel({
      ...phone,
      anchorX,
      width: 844,
      height: 390,
      top: 0,
      insetLeft: 47,
      insetRight: 47,
      anchorY: 316,
    });
    expect(result.left).toBeGreaterThanOrEqual(55);
    expect(result.left + result.width).toBeLessThanOrEqual(789);
    expect(result.width).toBe(372);
  }
});
