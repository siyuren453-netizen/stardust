import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { m } from "../../../i18n/messages";
import {
  DEFAULT_HIDDEN_NAVIGATION_TABS,
  NAVIGATION_TAB_LABELS,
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
  it("hides optional pull request and issue tabs until a connected machine enables them", () => {
    expect(enabledNavigationTabs(undefined, DEFAULT_HIDDEN_NAVIGATION_TABS, {})).toEqual([
      "threads",
      "assistants",
      "usage",
      "aiGuard",
      "fileTransfer",
    ]);
    expect(
      enabledNavigationTabs(undefined, DEFAULT_HIDDEN_NAVIGATION_TABS, {
        pullRequestsEnabled: true,
      }),
    ).toContain("pullRequests");
    expect(
      enabledNavigationTabs(undefined, DEFAULT_HIDDEN_NAVIGATION_TABS, { issuesEnabled: true }),
    ).toContain("issues");
  });
  it("enables customization above three registered sections, excluding Settings", () => {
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

  it("shows threads, assistants, and quota by default, keeps systemMetrics hidden until enabled, and keeps Settings selected during editing", () => {
    const defaultHidden = [...resolveStoredHiddenNavigationTabs(undefined), "issues"];
    expect(DEFAULT_HIDDEN_NAVIGATION_TABS).toEqual(["systemMetrics"]);
    expect(visibleNavigationTabs(undefined, defaultHidden)).toEqual([
      "threads",
      "assistants",
      "usage",
      "aiGuard",
    ]);
    expect(overflowNavigationTabs(undefined, defaultHidden)).toEqual([
      "fileTransfer",
      "pullRequests",
    ]);
    expect(selectedNavigationTab(undefined, "threads", true)).toBe("settings");
    expect(selectedNavigationTab(undefined, "assistants", false, defaultHidden)).toBe("assistants");
    expect(selectedNavigationTab(undefined, "aiGuard", false, defaultHidden)).toBe("settings");
    expect(selectedNavigationTab(undefined, "usage", false, defaultHidden)).toBe("usage");
    expect(selectedNavigationTab(undefined, "pullRequests", false, defaultHidden)).toBe("settings");
    expect(selectedNavigationTab(undefined, "usage", false, defaultHidden, 2)).toBe("settings");
  });

  it("lets users enable systemMetrics from default hidden state and pin it to the primary bar", () => {
    const afterShowMetrics = toggleNavigationTabVisibility(undefined, "systemMetrics");
    expect(afterShowMetrics).toEqual([]);
    expect(resolveStoredHiddenNavigationTabs(afterShowMetrics)).toEqual([]);

    const pinnedOrder = moveNavigationTab(undefined, "systemMetrics", 2);
    const primary = visibleNavigationTabs(pinnedOrder, [...afterShowMetrics, "issues"]);
    expect(primary).toEqual(["threads", "assistants", "systemMetrics", "usage"]);
    expect(usesJsOnlyNativeDockTab(["threads", "assistants", "pullRequests", "usage"])).toBe(false);
    expect(usesJsOnlyNativeDockTab(primary)).toBe(true);
    expect(
      usesJsOnlyNativeDockTab(["threads", "assistants", "pullRequests", "systemMetrics"]),
    ).toBe(true);

    // Hiding a regular tab on first customization keeps optional tabs hidden by default.
    expect(toggleNavigationTabVisibility(undefined, "usage")).toEqual(["systemMetrics", "usage"]);
  });

  it("removes hidden sections from navigation and restores their saved positions", () => {
    const order = moveNavigationTab(undefined, "usage", 0);
    const hidden = toggleNavigationTabVisibility([], "usage");
    expect(enabledNavigationTabs(order, hidden)).toEqual([
      "threads",
      "assistants",
      "aiGuard",
      "fileTransfer",
      "pullRequests",
      "issues",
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
      "usage",
    );
    expect(resolveSelectedNavigationTab(undefined, ["threads"], "usage")).toBe("usage");
    expect(
      resolveSelectedNavigationTab(undefined, NAVIGATION_TAB_ORDER, "threads"),
    ).toBeUndefined();
  });

  it("guards default mobile primary tabs, absence of board, and approval badges on threads", () => {
    const defaultHidden = [
      ...resolveStoredHiddenNavigationTabs(undefined),
      sharedSlotAbsentee("threads", undefined),
    ];
    expect(
      visibleNavigationTabs(undefined, defaultHidden),
      'Keep the default four primary tabs as ["threads", "assistants", "usage"] in NAVIGATION_TAB_ORDER and keep "aiGuard" out of DEFAULT_HIDDEN_NAVIGATION_TABS.',
    ).toEqual(["threads", "assistants", "usage", "aiGuard"]);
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
