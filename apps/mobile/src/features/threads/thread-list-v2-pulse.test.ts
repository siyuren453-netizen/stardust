import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

const threadsDir = import.meta.dirname;
const homeDir = NodePath.resolve(threadsDir, "../home");
const workspaceLayoutDir = NodePath.resolve(threadsDir, "../layout/workspace");

describe("thread-list-v2 WorkingPulseIndicator & Glimmer Depth guards", () => {
  const itemsSource = NodeFS.readFileSync(
    NodePath.resolve(threadsDir, "./thread-list-v2-items.tsx"),
    "utf8",
  );
  const statusBarSource = NodeFS.readFileSync(
    NodePath.resolve(homeDir, "./HomeGlimmerStatusBar.tsx"),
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
  const iosToolbarSource = NodeFS.readFileSync(
    NodePath.resolve(workspaceLayoutDir, "./WorkspaceToolbar.tsx"),
    "utf8",
  );

  it("removes Reanimated withRepeat and uses native-driver Animated.loop gated on focus, tab activity, and foreground state", () => {
    expect(itemsSource).not.toContain("react-native-reanimated");
    expect(itemsSource).not.toContain("withRepeat");
    expect(itemsSource).toContain("Animated.loop");
    expect(itemsSource).toContain("useNativeDriver: true");
    expect(itemsSource).toContain("useAppActive");
    expect(itemsSource).toContain("useIsFocused");
    expect(itemsSource).toContain("NativeWorkspaceTabActivityContext");
    expect(itemsSource).toContain("shouldRunWorkingPulseAnimation");
  });

  it("removes full-width section rules, avatar hard borders, and stacked provider pills in thread rows", () => {
    expect(itemsSource).not.toContain("h-px flex-1");
    expect(itemsSource).toContain("borderWidth: 0");
    expect(itemsSource).not.toContain("cardProviderBadge");
    expect(itemsSource).not.toContain("slimProviderBadge");
  });

  it("uses native Animated.loop and 10s visibility/foreground-gated metrics polling in HomeGlimmerStatusBar", () => {
    expect(statusBarSource).not.toContain("react-native-reanimated");
    expect(statusBarSource).not.toContain("withRepeat");
    expect(statusBarSource).toContain("Animated.loop");
    expect(statusBarSource).toContain("useNativeDriver: true");
    expect(statusBarSource).toContain("10_000");
    expect(statusBarSource).toContain("resolveMobileSystemMetricsConnection");
    expect(statusBarSource).toContain("parseMobileSystemMetricsPayload");
    expect(statusBarSource).toContain("useAppActive");
    expect(statusBarSource).toContain("shouldPollHomeGlimmerStatusBar");
  });

  it("removes the second-row floating HomeGlassFilterBar and moves system metrics entry to HomeGlimmerStatusBar", () => {
    expect(homeScreenSource).not.toContain("HomeGlassFilterBar");
    expect(homeScreenSource).toContain("HomeGlimmerStatusBar");
    expect(androidHeaderSource).not.toContain("onOpenSystemMetrics");
    expect(iosToolbarSource).not.toContain("workspace-system-metrics");
  });
});
