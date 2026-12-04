import { describe, expect, it } from "vite-plus/test";
import {
  NAVIGATION_TAB_ORDER,
  navigationCustomizationAvailable,
  moveNavigationTab,
  overflowNavigationTabs,
  enabledNavigationTabs,
  resolveStoredHiddenNavigationTabs,
  sharedSlotAbsentee,
  toggleNavigationTabVisibility,
  resolveSelectedNavigationTab,
  resolveNavigationTabOrder,
  selectedNavigationTab,
  usesJsOnlyNativeDockTab,
  visibleNavigationTabs,
} from "./navigation-tab-order";

describe("navigation tab order", () => {
  it("enables customization above four registered sections, excluding Settings", () => {
    expect(navigationCustomizationAvailable()).toBe(true);
    expect(navigationCustomizationAvailable(3)).toBe(false);
    expect(navigationCustomizationAvailable(4)).toBe(false);
    expect(navigationCustomizationAvailable(5)).toBe(true);
    expect(navigationCustomizationAvailable(6)).toBe(true);
  });

  it("fills missing sections and drops removed placeholders, duplicates, and Settings", () => {
    expect(
      resolveNavigationTabOrder(["usage", "home", "inbox", "settings", "usage", null]),
    ).toEqual([
      "usage",
      "board",
      "threads",
      "assistants",
      "pullRequests",
      "issues",
      "fileTransfer",
      "systemMetrics",
    ]);
    expect(resolveNavigationTabOrder()).toEqual(NAVIGATION_TAB_ORDER);
  });

  it("gives the shared slot to the open list, or else the one opened last", () => {
    expect(sharedSlotAbsentee("issues", "pullRequests")).toBe("pullRequests");
    expect(sharedSlotAbsentee("pullRequests", "issues")).toBe("issues");
    expect(sharedSlotAbsentee("threads", "issues")).toBe("pullRequests");
    expect(sharedSlotAbsentee("assistants", "issues")).toBe("pullRequests");
    expect(sharedSlotAbsentee("board", undefined)).toBe("issues");
    expect(sharedSlotAbsentee("usage", undefined)).toBe("issues");
    expect(sharedSlotAbsentee("fileTransfer", undefined)).toBe("issues");
    expect(sharedSlotAbsentee("systemMetrics", "issues")).toBe("pullRequests");
  });

  it("moves a section without changing the relative order of the others", () => {
    for (const tab of NAVIGATION_TAB_ORDER) {
      for (let position = 0; position < NAVIGATION_TAB_ORDER.length; position++) {
        const order = moveNavigationTab(NAVIGATION_TAB_ORDER, tab, position);
        expect(order[position]).toBe(tab);
        expect(order.filter((other) => other !== tab)).toEqual(
          NAVIGATION_TAB_ORDER.filter((other) => other !== tab),
        );
      }
    }
  });

  it("keeps three primary tabs and the native More slot across previous preferences", () => {
    const primary = ["board", "threads", "assistants"];
    expect(visibleNavigationTabs()).toEqual(primary);
    expect(
      visibleNavigationTabs(["fileTransfer", "systemMetrics"], ["board", "assistants"]),
    ).toEqual(primary);
    expect(usesJsOnlyNativeDockTab(visibleNavigationTabs())).toBe(false);
    expect(overflowNavigationTabs()).toEqual([
      "usage",
      "pullRequests",
      "issues",
      "fileTransfer",
      "systemMetrics",
    ]);
    expect(selectedNavigationTab(undefined, "usage", false)).toBe("settings");
  });

  it("preserves utility preferences in More while keeping the native tabs stable", () => {
    const afterShowTransfer = toggleNavigationTabVisibility(undefined, "fileTransfer");
    expect(afterShowTransfer).toEqual(["systemMetrics"]);
    const afterShowMetrics = toggleNavigationTabVisibility(afterShowTransfer, "systemMetrics");
    expect(afterShowMetrics).toEqual([]);
    expect(resolveStoredHiddenNavigationTabs(afterShowMetrics)).toEqual([]);

    const pinnedOrder = moveNavigationTab(
      moveNavigationTab(undefined, "fileTransfer", 2),
      "systemMetrics",
      3,
    );
    const primary = visibleNavigationTabs(pinnedOrder, [...afterShowMetrics, "issues"]);
    expect(primary).toEqual(["board", "threads", "assistants"]);
    expect(usesJsOnlyNativeDockTab(["threads", "assistants", "board", "usage"])).toBe(false);
    expect(usesJsOnlyNativeDockTab(primary)).toBe(false);
    expect(usesJsOnlyNativeDockTab(["threads", "assistants", "board", "systemMetrics"])).toBe(true);

    // Hiding a regular tab on first customization keeps optional tabs hidden by default.
    expect(toggleNavigationTabVisibility(undefined, "usage")).toEqual([
      "fileTransfer",
      "systemMetrics",
      "usage",
    ]);
  });

  it("removes hidden sections from navigation and restores their saved positions", () => {
    const order = moveNavigationTab(undefined, "usage", 0);
    const hidden = toggleNavigationTabVisibility([], "usage");
    expect(enabledNavigationTabs(order, hidden)).toEqual([
      "board",
      "threads",
      "assistants",
      "pullRequests",
      "issues",
      "fileTransfer",
      "systemMetrics",
    ]);
    expect(toggleNavigationTabVisibility(hidden, "usage")).toEqual([]);
    expect(visibleNavigationTabs(order, [], 8)).toEqual(["board", "threads", "assistants"]);
    expect(enabledNavigationTabs(undefined, ["home", "inbox", "settings"])).toEqual(
      NAVIGATION_TAB_ORDER,
    );
  });

  it("falls back when the selected section is hidden, including when all are hidden", () => {
    expect(resolveSelectedNavigationTab(undefined, ["threads"], "threads")).toBe("board");
    expect(resolveSelectedNavigationTab(undefined, ["threads", "assistants"], "threads")).toBe(
      "board",
    );
    expect(resolveSelectedNavigationTab(undefined, ["threads"], "usage")).toBe("usage");
    expect(
      resolveSelectedNavigationTab(undefined, NAVIGATION_TAB_ORDER, "threads"),
    ).toBeUndefined();
  });
});
