import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { applyThemePalette } from "../../themePalette";
import { UsageDetailsSheet } from "./UsageDetailsSheet";
import "~/index.css";
import "./usagePresentation.css";

it("places usage details above their parent route modal, with a 480 ms transition", async () => {
  const root = document.documentElement;
  const theme = root.getAttribute("data-theme-id");
  const style = root.getAttribute("style");
  try {
    applyThemePalette("apple", "light");
    await using screen = await render(
      <Dialog open>
        <DialogPopup>
          <DialogTitle>Usage</DialogTitle>
          <UsageDetailsSheet open onOpenChange={() => {}} title="Model details">
            <p>Real detail content</p>
          </UsageDetailsSheet>
        </DialogPopup>
      </Dialog>,
    );
    const sheet = document.querySelector<HTMLElement>("[data-usage-sheet]")!;
    for (const a of document.getAnimations()) a.finish();
    const r = sheet.getBoundingClientRect();
    expect(r.width).toBeGreaterThan(300);
    expect(sheet.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))).toBe(
      true,
    );
    expect(getComputedStyle(sheet).transitionDuration).toBe("0.48s");
    expect(getComputedStyle(sheet.querySelector(".usage-sheet-content")!).overscrollBehavior).toBe(
      "contain",
    );
    expect(getComputedStyle(sheet.closest('[data-slot="sheet-viewport"]')!).zIndex).toBe("500");
    expect(screen.container).toBeDefined();
  } finally {
    if (theme === null) root.removeAttribute("data-theme-id");
    else root.setAttribute("data-theme-id", theme);
    if (style === null) root.removeAttribute("style");
    else root.setAttribute("style", style);
  }
});

it("keeps the sheet and close button below the Windows caption strip in wco mode", async () => {
  const root = document.documentElement;
  const hadWco = root.classList.contains("wco");
  const previousCaptionRight = root.style.getPropertyValue("--wco-caption-right");
  root.classList.add("wco");
  root.style.setProperty("--wco-caption-right", "138px");
  using _restore = {
    [Symbol.dispose]: () => {
      root.classList.toggle("wco", hadWco);
      if (previousCaptionRight) {
        root.style.setProperty("--wco-caption-right", previousCaptionRight);
      } else {
        root.style.removeProperty("--wco-caption-right");
      }
    },
  };

  await page.viewport(640, 840);
  await using _screen = await render(
    <UsageDetailsSheet open onOpenChange={() => {}} title="Model details">
      <p>Real detail content</p>
    </UsageDetailsSheet>,
  );

  const sheet = document.querySelector<HTMLElement>("[data-usage-sheet]")!;
  for (const a of document.getAnimations()) a.finish();
  const closeButton = sheet.querySelector<HTMLButtonElement>("button")!;
  expect(sheet.getBoundingClientRect().top).toBeGreaterThanOrEqual(40);
  expect(closeButton.getBoundingClientRect().top).toBeGreaterThanOrEqual(40);
});
