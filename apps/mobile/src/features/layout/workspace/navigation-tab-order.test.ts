import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { m } from "../../../i18n/messages";
import {
  DEFAULT_HIDDEN_NAVIGATION_TABS,
  NAVIGATION_TAB_LABELS,
  primaryNavigation,
  workspaceNavigationTabs,
  PRIMARY_TAB_COUNT,
  NAVIGATION_TAB_ORDER,
  navigationCustomizationAvailable,
  moveNavigationTab,
  resolveStoredHiddenNavigationTabs,
  sharedSlotAbsentee,
  toggleNavigationTabVisibility,
  resolveNavigationTabOrder,
  usesJsOnlyNativeDockTab,
} from "./navigation-tab-order";

import { connectedFeatures } from "./optional-features";
const guard =
  "Core entries must not move into More or Me. Optional entries must follow their switches.";
const off = connectedFeatures([]);
describe("navigation tab order", () => {
  it.each(["issues", "pullRequests"] as const)(
    "filters saved %s before filling the bar, rail and customization list",
    (tab) => {
      const other = sharedSlotAbsentee(tab, undefined);
      const saved = {
        workspaceTabOrder: [other, tab, "threads", "assistants", "usage", "aiGuard"],
        sharedSlotTab: other,
      };
      const on = { ...off, [tab + "Enabled"]: true };
      const unavailable = workspaceNavigationTabs(saved, tab, off);
      expect(unavailable.available, guard).not.toContain(tab);
      expect(unavailable.available, guard).not.toContain(other);
      for (const count of [4, 5]) {
        const primary = primaryNavigation(unavailable.enabled, tab, false, count);
        expect(primary.tabs, guard).toEqual(
          ["threads", "assistants", "usage", "aiGuard", "fileTransfer"].slice(0, count),
        );
        expect(primary.selected).toBe("settings");
        const shown = workspaceNavigationTabs(saved, "threads", on);
        expect(shown.available, guard).toContain(tab);
        expect(shown.shared).toEqual([tab]);
        expect(primaryNavigation(shown.enabled, tab, false, count).selected, guard).toBe(tab);
      }
      const both = { ...on, pullRequestsEnabled: true, issuesEnabled: true };
      const shared = workspaceNavigationTabs(saved, tab, both);
      expect(shared.shared).toEqual([other, tab]);
      expect(shared.enabled[0]).toBe(tab);
      expect(shared.enabled).not.toContain(other);
      expect(
        workspaceNavigationTabs({ ...saved, hiddenWorkspaceTabs: [other] }, "threads", both)
          .enabled[0],
      ).toBe(tab);
    },
  );
  it("enables customization above four registered sections, excluding Settings", () => {
    expect(navigationCustomizationAvailable()).toBe(true);
    expect(navigationCustomizationAvailable(3)).toBe(false);
    expect(navigationCustomizationAvailable(4)).toBe(false);
    expect(navigationCustomizationAvailable(5)).toBe(true);
    expect(navigationCustomizationAvailable(6)).toBe(true);
  });

  it("fills missing sections and drops removed placeholders, duplicates, and Settings", () => {
    expect(
      resolveNavigationTabOrder(["usage", "board", "home", "inbox", "settings", "usage", null]),
    ).toEqual([
      "usage",
      "threads",
      "assistants",
      "aiGuard",
      "fileTransfer",
      "mail",
      "pullRequests",
      "issues",
      "systemMetrics",
    ]);
    expect(resolveNavigationTabOrder()).toEqual(NAVIGATION_TAB_ORDER);
  });

  it("gives the shared slot to the open list, or else the one opened last", () => {
    expect(sharedSlotAbsentee("issues", "pullRequests")).toBe("pullRequests");
    expect(sharedSlotAbsentee("pullRequests", "issues")).toBe("issues");
    expect(sharedSlotAbsentee("threads", "issues")).toBe("pullRequests");
    expect(sharedSlotAbsentee("assistants", "issues")).toBe("pullRequests");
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

  it("selects Me for settings and overflow destinations", () => {
    const { enabled } = workspaceNavigationTabs(undefined, "threads", off);
    expect(DEFAULT_HIDDEN_NAVIGATION_TABS).toEqual(["systemMetrics"]);
    expect(enabled.slice(PRIMARY_TAB_COUNT), guard).toEqual(["fileTransfer", "mail"]);
    expect(primaryNavigation(enabled, "threads", true).selected).toBe("settings");
    expect(primaryNavigation(enabled, "fileTransfer", false).selected).toBe("settings");
    expect(primaryNavigation(enabled, "aiGuard", false).selected).toBe("aiGuard");
    expect(primaryNavigation(enabled, "usage", false, 2).selected).toBe("settings");
  });

  it("lets users pin Mail and uses the native tab host for its icon", () => {
    const workspaceTabOrder = moveNavigationTab(undefined, "mail", 2);
    const { enabled } = workspaceNavigationTabs({ workspaceTabOrder }, "mail", off);
    const primary = primaryNavigation(enabled, "mail", false);
    expect(primary.tabs).toEqual(["threads", "assistants", "mail", "usage"]);
    expect(primary.selected).toBe("mail");
    expect(usesJsOnlyNativeDockTab(["threads", "assistants", "mail", "usage"])).toBe(true);
  });

  it("lets users enable systemMetrics from default hidden state and pin it to the primary bar", () => {
    const afterShowMetrics = toggleNavigationTabVisibility(undefined, "systemMetrics");
    expect(afterShowMetrics).toEqual([]);
    expect(resolveStoredHiddenNavigationTabs(afterShowMetrics)).toEqual([]);

    const pinnedOrder = moveNavigationTab(undefined, "systemMetrics", 2);
    const primary = primaryNavigation(
      workspaceNavigationTabs(
        { workspaceTabOrder: pinnedOrder, hiddenWorkspaceTabs: afterShowMetrics },
        "threads",
        off,
      ).enabled,
      "threads",
      false,
    ).tabs;
    expect(primary).toEqual(["threads", "assistants", "systemMetrics", "usage"]);
    expect(usesJsOnlyNativeDockTab(["threads", "assistants", "pullRequests", "usage"])).toBe(false);
    expect(usesJsOnlyNativeDockTab(primary)).toBe(true);
    expect(
      usesJsOnlyNativeDockTab(["threads", "assistants", "pullRequests", "systemMetrics"]),
    ).toBe(true);

    // Hiding a regular tab on first customization keeps optional tabs hidden by default.
    expect(toggleNavigationTabVisibility(undefined, "usage")).toEqual(["systemMetrics", "usage"]);
  });

  it("keeps a hidden guard customizable and restores its saved position", () => {
    const workspaceTabOrder = moveNavigationTab(undefined, "aiGuard", 0);
    const hiddenWorkspaceTabs = toggleNavigationTabVisibility([], "aiGuard");
    const hidden = workspaceNavigationTabs(
      { workspaceTabOrder, hiddenWorkspaceTabs },
      "threads",
      off,
    );
    expect(hidden.available[0]).toBe("aiGuard");
    expect(hidden.enabled).not.toContain("aiGuard");
    const restored = workspaceNavigationTabs(
      {
        workspaceTabOrder,
        hiddenWorkspaceTabs: toggleNavigationTabVisibility(hiddenWorkspaceTabs, "aiGuard"),
      },
      "threads",
      off,
    );
    expect(restored.enabled[0]).toBe("aiGuard");
    expect(
      workspaceNavigationTabs({ hiddenWorkspaceTabs: NAVIGATION_TAB_ORDER }, "threads", off)
        .enabled,
    ).toEqual([]);
  });

  it("guards default mobile primary tabs, absence of board, and approval badges on threads", () => {
    const { enabled } = workspaceNavigationTabs(undefined, "threads", off);
    expect([...primaryNavigation(enabled, "threads", false).tabs, "settings"], guard).toEqual([
      "threads",
      "assistants",
      "usage",
      "aiGuard",
      "settings",
    ]);
    expect(
      NAVIGATION_TAB_ORDER as readonly string[],
      'Do not re-add the removed "board" tab to NAVIGATION_TAB_ORDER in navigation-tab-order.ts.',
    ).not.toContain("board");
    expect(
      m(NAVIGATION_TAB_LABELS.fileTransfer),
      'Keep NAVIGATION_TAB_LABELS.fileTransfer as the short label "Transfer" (zh: "互传") instead of "File Transfer" so the bottom tab matches the compact two-character labels.',
    ).toBe("Transfer");
    const mobileZh = JSON.parse(
      NodeFS.readFileSync(
        NodePath.resolve(import.meta.dirname, "../../../i18n/translations/zh.json"),
        "utf8",
      ),
    ) as Record<string, string>;
    expect(
      mobileZh["7dcf3591dbbb5967"],
      'Keep the zh translation for NAVIGATION_TAB_LABELS.fileTransfer ("7dcf3591dbbb5967") as "互传" rather than "文件互传".',
    ).toBe("互传");
    expect(
      resolveNavigationTabOrder(["threads", "assistants", "board", "usage"]) as readonly string[],
      'resolveNavigationTabOrder must drop legacy saved "board" entries instead of retaining them.',
    ).not.toContain("board");

    const iosTabsSource = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dirname, "./WorkspaceNativeTabs.ios.tsx"),
      "utf8",
    );
    expect(
      iosTabsSource,
      'Attach the iOS pending approval badgeValue to tab === "threads" in WorkspaceNativeTabs.ios.tsx (never "board").',
    ).toMatch(/badgeValue=\{\s*!settings && tab === "threads" && pendingCount > 0/);
    expect(
      iosTabsSource,
      'Remove all "board" tab branches from WorkspaceNativeTabs.ios.tsx.',
    ).not.toContain('"board"');

    const androidNavSource = NodeFS.readFileSync(
      NodePath.resolve(
        import.meta.dirname,
        "../../../../modules/t3-native-controls/android/src/main/java/expo/modules/t3nativecontrols/T3WorkspaceNavigationModule.kt",
      ),
      "utf8",
    );
    expect(
      androidNavSource,
      'Attach the Android BadgedBox attentionCount badge to tab == "threads" in T3WorkspaceNavigationModule.kt (never "board").',
    ).toContain('if (tab == "threads" && attentionCount > 0)');
    expect(
      androidNavSource,
      'Map "fileTransfer" to R.drawable.t3_file_transfer in T3WorkspaceNavigationModule.kt so the default dock tab does not fall back to the settings gear icon.',
    ).toContain('"fileTransfer" -> R.drawable.t3_file_transfer');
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
