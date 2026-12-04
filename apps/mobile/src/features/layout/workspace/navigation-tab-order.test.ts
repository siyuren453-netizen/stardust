import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  DEFAULT_HIDDEN_NAVIGATION_TABS,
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
      "threads",
      "assistants",
      "board",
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

  it("shows the four primary tabs by default, keeps fileTransfer and systemMetrics hidden until enabled, and keeps Settings selected during editing", () => {
    const defaultHidden = [...resolveStoredHiddenNavigationTabs(undefined), "issues"];
    expect(DEFAULT_HIDDEN_NAVIGATION_TABS).toEqual(["fileTransfer", "systemMetrics"]);
    expect(visibleNavigationTabs(undefined, defaultHidden)).toEqual([
      "threads",
      "assistants",
      "board",
      "usage",
    ]);
    expect(overflowNavigationTabs(undefined, defaultHidden)).toEqual(["pullRequests"]);
    expect(selectedNavigationTab(undefined, "threads", true)).toBe("settings");
    expect(selectedNavigationTab(undefined, "assistants", false, defaultHidden)).toBe("assistants");
    expect(selectedNavigationTab(undefined, "board", false, defaultHidden)).toBe("board");
    expect(selectedNavigationTab(undefined, "usage", false, defaultHidden)).toBe("usage");
    expect(selectedNavigationTab(undefined, "pullRequests", false, defaultHidden)).toBe("settings");
    expect(selectedNavigationTab(undefined, "usage", false, defaultHidden, 2)).toBe("settings");
  });

  it("lets users enable fileTransfer and systemMetrics from default hidden state and pin them to the primary bar", () => {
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
    expect(primary).toEqual(["threads", "assistants", "fileTransfer", "systemMetrics"]);
    expect(usesJsOnlyNativeDockTab(["threads", "assistants", "board", "usage"])).toBe(false);
    expect(usesJsOnlyNativeDockTab(primary)).toBe(true);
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
      "threads",
      "assistants",
      "board",
      "pullRequests",
      "issues",
      "fileTransfer",
      "systemMetrics",
    ]);
    expect(toggleNavigationTabVisibility(hidden, "usage")).toEqual([]);
    expect(visibleNavigationTabs(order, [], 8)).toEqual(order);
    expect(enabledNavigationTabs(undefined, ["home", "inbox", "settings"])).toEqual(
      NAVIGATION_TAB_ORDER,
    );
  });

  it("falls back when the selected section is hidden, including when all are hidden", () => {
    expect(resolveSelectedNavigationTab(undefined, ["threads"], "threads")).toBe("assistants");
    expect(resolveSelectedNavigationTab(undefined, ["threads", "assistants"], "threads")).toBe(
      "board",
    );
    expect(resolveSelectedNavigationTab(undefined, ["threads"], "usage")).toBe("usage");
    expect(
      resolveSelectedNavigationTab(undefined, NAVIGATION_TAB_ORDER, "threads"),
    ).toBeUndefined();
  });

  it("uses Chinese '拉取请求' for pullRequests workspace and navigation labels matching desktop", () => {
    const mobileZhPath = NodePath.resolve(
      import.meta.dirname,
      "../../../i18n/translations/zh.json",
    );
    const webZhPath = NodePath.resolve(
      import.meta.dirname,
      "../../../../../web/src/i18n/translations/zh.json",
    );
    const mobileZh = JSON.parse(NodeFS.readFileSync(mobileZhPath, "utf8")) as Record<
      string,
      string
    >;
    const webZh = JSON.parse(NodeFS.readFileSync(webZhPath, "utf8")) as Record<string, string>;
    const desktopLabel = webZh["13087312bc6a0b45"];
    expect(desktopLabel).toBe("拉取请求");
    expect(mobileZh["13087312bc6a0b45"]).toBe(desktopLabel);
    expect(mobileZh["46dd10a5f50eb53f"]).toBe(desktopLabel);
    expect(mobileZh["f1bb8f9323639c63"]).toBe(desktopLabel);
    expect(mobileZh["71ebd11ab0001609"]).toBe(desktopLabel);
  });
});
