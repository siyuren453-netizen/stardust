import { expect, it } from "vite-plus/test";
import { BOT_MASCOT_IDS, mascotAvatar } from "@t3tools/shared/custom/orca-bot-mascots";
import { useState } from "react";
import { render } from "../../test/render";
import { AssistantAvatar } from "./AssistantAvatar";
import { BotMascotPicker } from "./BotMascotPicker";
import { getBotMascotUrl } from "./botMascotAssets";

function Preview() {
  const [avatar, setAvatar] = useState<Parameters<typeof BotMascotPicker>[0]["value"]>();
  return (
    <div>
      <AssistantAvatar botAvatar={avatar} />
      <BotMascotPicker value={avatar} onSelect={setAvatar} />
    </div>
  );
}

it("maps all mascot assets and replaces the legacy portrait when a mascot is chosen", async () => {
  expect(new Set(BOT_MASCOT_IDS.map((id) => getBotMascotUrl(mascotAvatar(id)))).size).toBe(20);
  await using screen = await render(<Preview />);
  const avatar = screen.container.querySelector("[data-assistant-avatar]");
  expect(avatar?.querySelector("svg")).not.toBeNull();
  await screen.getByRole("button", { name: "Mascot J1" }).click();
  await expect
    .element(screen.getByRole("button", { name: "Mascot J1" }))
    .toHaveAttribute("aria-pressed", "true");
  expect(avatar?.querySelector("img")?.getAttribute("src")).toBe(getBotMascotUrl("mascot:J1"));
});
