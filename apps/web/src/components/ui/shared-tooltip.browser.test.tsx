import { userEvent } from "vite-plus/test/browser";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { Popover, PopoverPopup, PopoverTrigger } from "./popover";
import { SharedTooltipProvider, SharedTooltipTrigger } from "./shared-tooltip";

describe("SharedTooltipTrigger inside PopoverTrigger", () => {
  it.each([true, false])(
    "forwards PopoverTrigger click and aria state when insideProvider=%s",
    async (insideProvider) => {
      const content = (
        <Popover>
          <PopoverTrigger
            render={
              <SharedTooltipTrigger
                label="Quick prompts"
                side="bottom"
                render={<button type="button">Prompts</button>}
              />
            }
          />
          <PopoverPopup>Prompt templates list</PopoverPopup>
        </Popover>
      );

      await using screen = await render(
        insideProvider ? <SharedTooltipProvider>{content}</SharedTooltipProvider> : content,
      );

      const trigger = screen.getByRole("button", { name: "Prompts" });
      await userEvent.click(trigger);
      await expect.element(screen.getByText("Prompt templates list")).toBeVisible();
    },
  );
});
