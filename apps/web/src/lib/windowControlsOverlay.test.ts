import { expect, it } from "vite-plus/test";
import { measureCaptionInsets } from "./windowControlsOverlay";

it("measures Windows caption reservations in page coordinates at 125% zoom", () => {
  expect(measureCaptionInsets(null, 906, 1.25)).toEqual({ left: 0, right: 111, bottom: 32 });
  const fullWidth = { left: 0, right: 906, bottom: 32 } as DOMRectReadOnly;
  expect(measureCaptionInsets(fullWidth, 906, 1.25).right).toBe(111);
  const narrower = { ...fullWidth, right: 778.5 };
  expect(measureCaptionInsets(narrower, 906, 1.25).right).toBe(128);
});
