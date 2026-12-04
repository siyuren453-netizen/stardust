import { describe, expect, it } from "vite-plus/test";

import {
  resolveRunningStatusRingColor,
  shouldAnimateRunningStatusRing,
} from "./runningStatusRingState";

describe("RunningStatusRing", () => {
  it("uses graphite green tokens in both dark and light appearances", () => {
    expect(resolveRunningStatusRingColor("dark")).toBe("#4CC38A");
    expect(resolveRunningStatusRingColor("light")).toBe("#157A42");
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
});
