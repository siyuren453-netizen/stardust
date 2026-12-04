import { page } from "vite-plus/test/browser";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import "../../index.css";
import { SidebarThreadHeader } from "./SidebarThreadHeader";

it("keeps the search, count and new thread shortcut accessible in a narrow sidebar", async () => {
  const container = document.createElement("div");
  container.style.width = "270px";
  await using screen = await render(
    <SharedTooltipProvider>
      <SidebarThreadHeader
        threadCount={11}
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
      />
    </SharedTooltipProvider>,
    { container },
  );
  const button = screen.getByRole("button", { name: "New thread" });
  await expect.element(button).toBeVisible();
  await expect.element(screen.getByText("11")).toBeVisible();
  await button.hover();
  await expect.element(page.getByText("New thread (Ctrl+Shift+O)", { exact: true })).toBeVisible();
  await screen.getByRole("button", { name: "Search threads" }).click();
  await expect.element(screen.getByRole("combobox")).toHaveFocus();
});
