import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  resolveRunningStatusRingColor,
  shouldAnimateRunningStatusRing,
} from "./runningStatusRingState";

describe("RunningStatusRing", () => {
  it("uses neutral graphite tokens in both dark and light appearances", () => {
    expect(resolveRunningStatusRingColor("dark")).toBe("#B4C0D2");
    expect(resolveRunningStatusRingColor("light")).toBe("#4B5668");
  });

  it("animates only when active, foregrounded, focused, and reduce motion is off", () => {
    expect(
      shouldAnimateRunningStatusRing({
        active: true,
        reducedMotion: false,
        appActive: true,
        focused: true,
      }),
    ).toBe(true);
    expect(
      shouldAnimateRunningStatusRing({
        active: true,
        reducedMotion: true,
        appActive: true,
        focused: true,
      }),
    ).toBe(false);
    expect(
      shouldAnimateRunningStatusRing({
        active: true,
        reducedMotion: false,
        appActive: false,
        focused: true,
      }),
    ).toBe(false);
    expect(
      shouldAnimateRunningStatusRing({
        active: true,
        reducedMotion: false,
        appActive: true,
        focused: false,
      }),
    ).toBe(false);
    expect(
      shouldAnimateRunningStatusRing({
        active: false,
        reducedMotion: false,
        appActive: true,
        focused: true,
      }),
    ).toBe(false);
  });

  it("drives rotation with native React Native Animated.loop instead of Reanimated withRepeat", () => {
    const source = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dirname, "./RunningStatusRing.tsx"),
      "utf8",
    );
    expect(source).not.toContain("react-native-reanimated");
    expect(source).not.toContain("withRepeat");
    expect(source).toContain("Animated.loop");
    expect(source).toContain("Animated.timing");
    expect(source).toContain("useNativeDriver: true");
    expect(source).toContain('outputRange: ["0deg", "360deg"]');
    expect(source).toContain("loop.stop()");
    expect(source).toContain("rotation.setValue(0)");
  });
});
