import { expect, it } from "vite-plus/test";
import { render } from "../../test/render";
import { GroupChatRoomsPage } from "./GroupChatRoomsPage";

it("shows one creation prompt in an empty group chat", async () => {
  await using screen = await render(<GroupChatRoomsPage />);
  await expect.element(screen.getByRole("heading", { name: "No rooms yet" })).toBeVisible();
  expect(screen.getByText("No rooms yet", { exact: true }).all()).toHaveLength(1);
  expect(screen.getByRole("button", { name: "New group", exact: true }).all()).toHaveLength(1);
});
