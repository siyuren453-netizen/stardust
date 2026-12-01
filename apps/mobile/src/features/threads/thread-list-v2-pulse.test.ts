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

  it("bans both Reanimated withRepeat and Animated.loop across home and thread list items, using static GlimmerLampDot", () => {
    for (const source of [itemsSource, statusBarSource, heroSectionSource]) {
      expect(source).not.toContain("react-native-reanimated");
      expect(source).not.toContain("withRepeat");
      expect(source).not.toContain("Animated.loop");
      expect(source).toContain("GlimmerLampDot");
    }
  });

  it("removes full-width section rules, avatar hard borders, and stacked provider pills in thread rows", () => {
    expect(itemsSource).not.toContain("h-px flex-1");
    expect(itemsSource).toContain("borderWidth: 0");
    expect(itemsSource).not.toContain("cardProviderBadge");
    expect(itemsSource).not.toContain("slimProviderBadge");
  });

  it("renders single-row GlimmerHeaderTitle in top bar without blank spacer and keeps 10s gated metrics readout in HomeGlimmerStatusBar", () => {
    expect(iosRootSource).toContain("GlimmerHeaderTitle");
    expect(iosRootSource).not.toContain("width: 1, height: 1");
    expect(androidHeaderSource).toContain("GlimmerHeaderTitle");
    expect(androidHeaderSource).not.toContain("width: 1, height: 1");
    expect(statusBarSource).not.toContain("getGlimmerLargeTitleStyle");
    expect(statusBarSource).toContain("GLIMMER_TABULAR_NUM_STYLE");
    expect(statusBarSource).toContain("10_000");
    expect(statusBarSource).toContain("resolveMobileSystemMetricsConnection");
    expect(statusBarSource).toContain("parseMobileSystemMetricsPayload");
    expect(statusBarSource).toContain("useAppActive");
    expect(statusBarSource).toContain("shouldPollHomeGlimmerStatusBar");
  });

  it("renders inverted confirmation card and live-clocked running hero gated on visibility and foreground state", () => {
    expect(heroSectionSource).toContain("getGlimmerHeroTimerStyle");
    expect(heroSectionSource).toContain("formatGlimmerClockDuration");
    expect(heroSectionSource).toContain("useVisibleSecondClock");
    expect(heroSectionSource).toContain("useAppActive");
    expect(heroSectionSource).toContain("extractHomeGlimmerHeroThreads");
  });

  it("uses native View backgroundColor + linear-gradient (never react-native-svg) and renders all active tasks without truncating", () => {
    // react-native-svg <Svg width="100%" height="100%"> freezes initial height on iOS Fabric when
    // multi-session hero cards grow, leaving white text unreadable over the pale light page background.
    const heroCode = heroSectionSource.replace(/\/\/.*$/gm, "");
    expect(heroCode).not.toMatch(/from\s+["']react-native-svg["']/);
    expect(heroCode).not.toContain("<Svg");
    expect(heroCode).toContain("backgroundColor: tokens.heroGradient[0]");
    expect(heroCode).toContain("experimental_backgroundImage:");
    expect(heroCode).toContain("props.runningThreads.slice(1)");
    expect(heroCode).not.toContain("props.runningThreads.slice(1, 3)");
    expect(heroCode).toContain("props.attentionThreads.slice(1)");
  });

  it("wires HomeGlimmerStatusBar, HomeGlimmerHeroSection, HomeGlimmerActiveAssistantsCard, and segmented sessions/assistants header in HomeScreen", () => {
    expect(homeScreenSource).not.toContain("HomeGlassFilterBar");
    expect(homeScreenSource).not.toContain("含助手");
    expect(homeScreenSource).not.toContain("assistants:toggle");
    expect(homeScreenSource).toContain("HomeGlimmerStatusBar");
    expect(homeScreenSource).toContain("HomeGlimmerHeroSection");
    expect(homeScreenSource).toContain("HomeGlimmerActiveAssistantsCard");
    expect(homeScreenSource).toContain("extractHomeGlimmerHeroSessions");
    expect(homeScreenSource).toContain("extractHomeActiveAssistantThreads");
    expect(homeScreenSource).toContain("collectHomeActiveAssistantThreadKeys");
    expect(homeScreenSource).toContain("filterHomeThreadsByScope");
    expect(homeScreenSource).toContain("HomeScopeSegmentedSwitch");
    expect(homeScreenSource).toContain("HomeGlimmerThreadsSectionHeader");
    expect(homeThreadListSource).toContain("if (isAssistantOwnedThread(thread)) continue;");
    expect(heroSectionSource).toContain("export const HomeGlimmerActiveAssistantsCard");
    expect(androidHeaderSource).not.toContain("onOpenSystemMetrics");
    expect(iosToolbarSource).not.toContain("workspace-system-metrics");
  });

  it("hides duplicate compact inline model control in existing threads and keeps roomy 30px quick pills", () => {
    expect(threadDetailSource).toContain("hideCompactModelControl={!props.draftMode}");
    expect(threadDetailSource).toContain("gap: 8");
    expect(threadDetailSource).toContain("h-[30px]");
    expect(threadComposerSource).toContain(
      "props.hideCompactModelControl && !compactEditor.isExpanded ? null : modelControl",
    );
  });
});
