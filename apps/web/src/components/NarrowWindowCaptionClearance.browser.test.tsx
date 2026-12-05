import { EnvironmentId } from "@t3tools/contracts";
import { page } from "vite-plus/test/browser";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../test/render";

import "~/index.css";

import { Dialog, DialogPopup, DialogTitle } from "./ui/dialog";
import WorkflowPane from "./workflows/WorkflowPane";

function withWcoCaption(captionRight = "138px") {
  const root = document.documentElement;
  const hadWco = root.classList.contains("wco");
  const previousCaptionRight = root.style.getPropertyValue("--wco-caption-right");
  root.classList.add("wco");
  root.style.setProperty("--wco-caption-right", captionRight);
  return {
    [Symbol.dispose]() {
      root.classList.toggle("wco", hadWco);
      if (previousCaptionRight) {
        root.style.setProperty("--wco-caption-right", previousCaptionRight);
      } else {
        root.style.removeProperty("--wco-caption-right");
      }
    },
  };
}

describe("narrow window caption clearance for peer surfaces", () => {
  it("keeps WorkflowPane top-bar controls clear of Windows caption buttons", async () => {
    await page.viewport(640, 840);
    using _wco = withWcoCaption("138px");
    await using screen = await render(
      <div className="h-dvh w-full">
        <WorkflowPane
          environmentId={EnvironmentId.make("env-test")}
          runId={null}
          state={{ pane: [{ kind: "issue", key: "ISS-1" }] }}
          onChange={() => {}}
        />
      </div>,
    );

    const closeButton = screen.getByRole("button", { name: "Close the pane" }).element();
    expect(closeButton.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth - 138);
  });

  it("keeps tall dialogs and their close button below the Windows caption strip", async () => {
    await page.viewport(640, 840);
    using _wco = withWcoCaption("138px");
    await using _screen = await render(
      <Dialog open>
        <DialogPopup className="h-[min(95dvh,48rem)] sm:max-w-3xl">
          <DialogTitle>Tall dialog</DialogTitle>
        </DialogPopup>
      </Dialog>,
    );

    const popup = document.querySelector<HTMLElement>('[data-slot="dialog-popup"]')!;
    for (const animation of document.getAnimations()) animation.finish();
    const closeButton = popup.querySelector<HTMLButtonElement>("button")!;
    expect(popup.getBoundingClientRect().top).toBeGreaterThanOrEqual(40);
    expect(closeButton.getBoundingClientRect().top).toBeGreaterThanOrEqual(40);
  });
});
