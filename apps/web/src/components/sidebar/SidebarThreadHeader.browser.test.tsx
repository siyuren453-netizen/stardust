import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import "../../index.css";
import { SidebarThreadHeader } from "./SidebarThreadHeader";

it("keeps the new thread label at narrow widths and restores the inline shortcut when it fits", async () => {
  const container = document.createElement("div");
  container.style.width = "270px";
  await using screen = await render(
    <SidebarThreadHeader
      hasProjects={false}
      projectScope={null}
      onNewThread={() => {}}
      newThreadDisabled={false}
      newThreadShortcutLabel="Ctrl+Shift+O"
      newThreadInProjectShortcutLabel={null}
      showNewThreadInProjectHint={false}
      searchInputRef={{ current: null }}
      searchQuery=""
      onSearchQueryChange={() => {}}
      onSearchKeyDown={() => {}}
      isSearching={false}
      searchResultCount={0}
      activeSearchResultIndex={0}
      onClearSearch={() => {}}
    />,
    { container },
  );
  const button = screen.getByRole("button", { name: "New thread" });
  await expect.element(button.getByText("New thread")).toBeVisible();
  await expect.element(button.getByText("Ctrl+Shift+O")).not.toBeVisible();
  expect(button.element().scrollWidth).toBeLessThanOrEqual(button.element().clientWidth);
  container.style.width = "300px";
  await expect.element(button.getByText("Ctrl+Shift+O")).toBeVisible();
});
