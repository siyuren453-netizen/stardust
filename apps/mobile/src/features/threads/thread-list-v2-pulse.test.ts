import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

const threadsDir = import.meta.dirname;
const homeDir = NodePath.resolve(threadsDir, "../home");
const workspaceLayoutDir = NodePath.resolve(threadsDir, "../layout/workspace");

describe("thread-list-v2 Teal Glimmer & zero-looping-animation guards", () => {
  const itemsSource = NodeFS.readFileSync(
    NodePath.resolve(threadsDir, "./thread-list-v2-items.tsx"),
    "utf8",
  );
  const heroSectionSource = NodeFS.readFileSync(
    NodePath.resolve(homeDir, "./HomeGlimmerHeroSection.tsx"),
    "utf8",
  );
  const homeThreadListSource = NodeFS.readFileSync(
    NodePath.resolve(homeDir, "./homeThreadList.ts"),
    "utf8",
  );
  const homeScreenSource = NodeFS.readFileSync(
    NodePath.resolve(homeDir, "./HomeScreen.tsx"),
    "utf8",
  );
  const androidHeaderSource = NodeFS.readFileSync(
    NodePath.resolve(workspaceLayoutDir, "./WorkspaceListHeader.android.tsx"),
    "utf8",
  );
  const drawerSource = NodeFS.readFileSync(
    NodePath.resolve(workspaceLayoutDir, "./WorkspaceSidebarDrawer.tsx"),
    "utf8",
  );
  const threadDetailSource = NodeFS.readFileSync(
    NodePath.resolve(threadsDir, "./ThreadDetailScreen.tsx"),
    "utf8",
  );
  const threadComposerSource = NodeFS.readFileSync(
    NodePath.resolve(threadsDir, "./ThreadComposer.tsx"),
    "utf8",
  );

  it("bans both Reanimated withRepeat and Animated.loop directly inside home and thread list items, using clock-driven live activity labels", () => {
    for (const source of [itemsSource, heroSectionSource]) {
      expect(source).not.toContain("react-native-reanimated");
      expect(source).not.toContain("withRepeat");
      expect(source).not.toContain("Animated.loop");
    }
    expect(itemsSource).toContain("RunningStatusRing");
    expect(heroSectionSource).toContain("LiveActivityLabel");
    expect(heroSectionSource).toContain("toServerClock");
    expect(heroSectionSource).toContain("tokens.lampGlow");
  });

  it("removes full-width section rules, letter avatars, and stacked provider pills in thread rows", () => {
    expect(itemsSource).not.toContain("h-px flex-1");
    expect(itemsSource).not.toContain("ThreadRowAvatar");
    expect(itemsSource).not.toContain("ProjectFavicon");
    expect(itemsSource).not.toContain("cardProviderBadge");
    expect(itemsSource).not.toContain("slimProviderBadge");
  });

  it("keeps transfer reachable from the Android home header and drawer", () => {
    expect(drawerSource).toContain('"fileTransfer"');
    expect(androidHeaderSource).toContain("WorkspaceBrandTitle");
    expect(androidHeaderSource).toContain("onOpenFileTransfer");
  });

  it("keeps the iPhone thread list in retained native tabs and confines the fullscreen drawer to Android", () => {
    const read = (name: string) =>
      NodeFS.readFileSync(NodePath.resolve(workspaceLayoutDir, name), "utf8");
    const tabs = read("WorkspaceNativeTabs.ios.tsx");
    expect(tabs).toContain("tabBarHidden={props.hidden || !systemTabBar}");
    expect(tabs).toContain("NATIVE_WORKSPACE_TAB_SLOTS.map");
    expect(tabs).toContain("<RetainedWorkspaceTab");
    expect(read("../../../Stack.tsx")).toMatch(
      /Platform\.OS === "android" \? \(\s*<WorkspaceDrawerProvider>/,
    );
    const home = read("../../home/HomeRouteScreen.tsx");
    expect(home).toContain("<HomeScreen");
    expect(home).not.toContain("<OverviewScreen");
    const extraTab = read("WorkspaceExtraTab.tsx");
    expect(extraTab).not.toContain("<OverviewScreen");
    expect(extraTab).not.toContain('"board"');
    expect(read("WorkspaceRootScreen.android.tsx")).not.toContain("<OverviewScreen");
  });

  it("shows all active conversations and keeps recent conversations below active sessions", () => {
    expect(heroSectionSource).toContain("attentionThreads.map");
    expect(heroSectionSource).toContain("runningThreads.map");
    expect(heroSectionSource).not.toContain("experimental_backgroundImage");
    expect(homeScreenSource).toMatch(
      /<HomeGlimmerHeroSection\b[\s\S]*?<HomeGlimmerThreadsSectionHeader\b/,
    );
    expect(homeScreenSource).not.toContain("HomeGlimmerActiveAssistantsCard");
    expect(homeScreenSource).not.toContain("HomeScopeSegmentedSwitch");
    expect(homeThreadListSource).toContain("if (isAssistantOwnedThread(thread)) continue;");
  });

  it("keeps model selection in reach and the context accessory in the permanent toolbar", () => {
    expect(threadComposerSource).not.toContain("hideCompactModelControl");
    expect(threadDetailSource).toContain("<ContextUsagePill");
    expect(threadComposerSource).not.toContain("compactEditor.isExpanded");
    expect(threadComposerSource).not.toContain("modelControlIconOnly");
    expect(threadComposerSource).not.toContain("showMicAction");
    expect(threadDetailSource).toContain('props.onSendCommand("/compact")');
    expect(threadDetailSource).toContain("conversationTools={conversationTools}");
    const threadHeaderSource = NodeFS.readFileSync(
      NodePath.resolve(threadsDir, "./ThreadHeader.tsx"),
      "utf8",
    );
    expect(threadHeaderSource).toContain('gt("Conversation tools")');
    expect(threadDetailSource).not.toContain("<PixelPetStage");
    expect(threadComposerSource).toContain("{props.inlineTrailingAccessory}");
  });
});
