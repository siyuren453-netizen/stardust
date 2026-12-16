import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../native-glass-header-items", () => ({
  withNativeGlassHeaderItem: <T>(item: T) => item,
}));

import { createWorkspaceListHeaderItems } from "./workspace-list-header-items";

const filter = {
  accessibilityLabel: "Filter threads",
  icon: "line.3.horizontal.decrease.circle",
  title: "Thread list options",
  items: [],
};

describe("createWorkspaceListHeaderItems", () => {
  it("leads the sidebar bar with a one-tap File Transfer button when transfer is not a tab", () => {
    const onOpenFileTransfer = vi.fn();
    const items = createWorkspaceListHeaderItems({ filter, onOpenFileTransfer });
    expect(items[0]).toMatchObject({
      type: "button",
      accessibilityLabel: "File Transfer",
      icon: { type: "sfSymbol", name: "arrow.left.arrow.right" },
      onPress: onOpenFileTransfer,
    });
    expect(items[1]).toMatchObject({ type: "menu", accessibilityLabel: "Filter threads" });
  });

  it("leaves the button out when transfer already has a tab", () => {
    const items = createWorkspaceListHeaderItems({ filter });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: "menu" });
  });
});
