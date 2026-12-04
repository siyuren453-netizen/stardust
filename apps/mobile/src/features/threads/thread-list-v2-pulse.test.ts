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
  const statusBarSource = NodeFS.readFileSync(
    NodePath.resolve(homeDir, "./HomeGlimmerStatusBar.tsx"),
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
  const iosRootSource = NodeFS.readFileSync(
    NodePath.resolve(workspaceLayoutDir, "./WorkspaceRootScreen.tsx"),
    "utf8",
  );
  const androidHeaderSource = NodeFS.readFileSync(
    NodePath.resolve(workspaceLayoutDir, "./WorkspaceListHeader.android.tsx"),
    "utf8",
  );
  const iosToolbarSource = NodeFS.readFileSync(
    NodePath.resolve(workspaceLayoutDir, "./WorkspaceToolbar.tsx"),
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

  it("bans both Reanimated withRepeat and Animated.loop directly inside home and thread list items, delegating running spinners to RunningStatusRing", () => {
    for (const source of [itemsSource, statusBarSource, heroSectionSource]) {
      expect(source).not.toContain("react-native-reanimated");
      expect(source).not.toContain("withRepeat");
      expect(source).not.toContain("Animated.loop");
    }
    expect(itemsSource).toContain("RunningStatusRing");
    expect(heroSectionSource).toContain("RunningStatusRing");
    expect(statusBarSource).toContain("GlimmerLampDot");
  });

  it("removes full-width section rules, avatar hard borders, and stacked provider pills in thread rows", () => {
    expect(itemsSource).not.toContain("h-px flex-1");
    expect(itemsSource).toContain("borderWidth: 0");
    expect(itemsSource).not.toContain("cardProviderBadge");
    expect(itemsSource).not.toContain("slimProviderBadge");
  });

  it("keeps the transfer shortcut in both home headers", () => {
    expect(iosRootSource).toContain("GlimmerHeaderTitle");
    expect(androidHeaderSource).toContain("GlimmerHeaderTitle");
    expect(iosToolbarSource).toContain('identifier="workspace-file-transfer"');
    expect(androidHeaderSource).toContain("props.onOpenFileTransfer");
  });

  it("shows at most two active shortcuts by default and leaves recent conversations reachable", () => {
    expect(heroSectionSource).toContain("activities.slice(0, VISIBLE_ACTIVITY_COUNT)");
    expect(heroSectionSource).toContain("const VISIBLE_ACTIVITY_COUNT = 2");
    expect(heroSectionSource).not.toContain("experimental_backgroundImage");
    expect(homeScreenSource).toContain("HomeGlimmerStatusBar");
    expect(homeScreenSource).toContain("HomeGlimmerQuotaSummary");
    expect(homeScreenSource).toContain("HomeGlimmerThreadsSectionHeader");
    expect(homeScreenSource).not.toContain("HomeGlimmerActiveAssistantsCard");
    expect(homeScreenSource).not.toContain("HomeScopeSegmentedSwitch");
    expect(homeThreadListSource).toContain("if (isAssistantOwnedThread(thread)) continue;");
  });

  it("hides duplicate compact inline model control in existing threads and keeps roomy 30px quick pills", () => {
    expect(threadDetailSource).toContain("hideCompactModelControl={!props.draftMode}");
    expect(threadDetailSource).toContain("<ContextUsagePill");
    expect(threadDetailSource).toContain('gt("Conversation tools")');
    expect(threadDetailSource).not.toContain("<PixelPetStage");
    expect(threadDetailSource).toContain("h-[30px]");
    expect(threadComposerSource).toContain(
      "props.hideCompactModelControl && !compactEditor.isExpanded ? null : modelControl",
    );
  });
});
