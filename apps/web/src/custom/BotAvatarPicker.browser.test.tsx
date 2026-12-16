import type { BotAvatar } from "@t3tools/shared/custom/orca-bot-types";
import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { render } from "../../test/render";
import { AssistantAvatar } from "./AssistantAvatar";
import { BotAvatarPicker } from "./BotAvatarPicker";

const PHOTO =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function Preview({ saved }: { saved: BotAvatar }) {
  const [avatar, setAvatar] = useState(saved);
  return (
    <div>
      <AssistantAvatar preset="writing" botAvatar={avatar} avatarUrl={PHOTO} />
      <BotAvatarPicker value={avatar} customUrl={PHOTO} onSelect={setAvatar} onUpload={() => {}} />
    </div>
  );
}

it("shows an uploaded photo in place of the line icon and switches back", async () => {
  await using screen = await render(<Preview saved="mascot:J1" />);
  const avatar = screen.container.querySelector("[data-assistant-avatar]")!;
  // A cartoon picture id saved by an older version shows the preset's line icon.
  expect(avatar.querySelector("img")).toBeNull();
  expect(avatar.querySelector("svg.lucide-pencil")).not.toBeNull();

  await screen.getByRole("button", { name: "Use uploaded photo" }).click();
  await expect.poll(() => avatar.querySelector("img")?.getAttribute("src")).toBe(PHOTO);

  await screen.getByRole("button", { name: "Use the icon instead" }).click();
  await expect.poll(() => avatar.querySelector("img")).toBeNull();
  expect(avatar.querySelector("svg.lucide-pencil")).not.toBeNull();
});

it("falls back to the line icon when the uploaded photo cannot load", async () => {
  await using screen = await render(
    <AssistantAvatar botAvatar="custom" avatarUrl="data:image/png;base64,AAAA" />,
  );
  await expect
    .poll(() => screen.container.querySelector("svg.lucide-message-circle"))
    .not.toBeNull();
  expect(screen.container.querySelector("img")).toBeNull();
});
