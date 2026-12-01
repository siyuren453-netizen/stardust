import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  Pressable: () => null,
  useColorScheme: () => "light",
  View: () => null,
}));
vi.mock("react-native-svg", () => ({
  default: () => null,
  G: () => null,
  Path: () => null,
  Rect: () => null,
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: () => null,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: () => null,
}));
vi.mock("../../lib/appState", () => ({
  useAppActive: () => true,
  useReduceMotionEnabled: () => false,
}));
vi.mock("../../lib/cn", () => ({
  cn: (...values: ReadonlyArray<string | false | null | undefined>) =>
    values.filter(Boolean).join(" "),
}));

import {
  IDLE_SLEEP_MS,
  MOBILE_FRAME_INTERVAL_MS,
  PixelPetEngine,
  THINKING_BURST_DURATION_MS,
  type PetStageRenderSnapshot,
} from "./petEngine";
import { ALL_PET_IDS } from "./petSprites";
import { createPixelPetLoopController, shouldRunPixelPetLoop } from "./PixelPetStage";

function createSyncedEngine(
  initialNow: number,
  status: "idle" | "thinking" | "running",
): PixelPetEngine {
  const engine = new PixelPetEngine(initialNow);
  engine.sync(
    {
      enabledPets: ALL_PET_IDS,
      factionPetId: "cat",
      status,
      threadKey: "env:thread-1",
      mode: "vivid",
      reducedMotion: false,
      stageWidth: 360,
    },
    initialNow,
  );
  return engine;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("PixelPetStage gating and loop controller", () => {
  it("gates loop execution on active prop, foreground AppState, obscured flag, and mode", () => {
    expect(shouldRunPixelPetLoop({ appActive: true, mode: "vivid" })).toBe(true);
    expect(shouldRunPixelPetLoop({ active: true, appActive: true, mode: "quiet" })).toBe(true);
    expect(shouldRunPixelPetLoop({ active: false, appActive: true, mode: "vivid" })).toBe(false);
    expect(shouldRunPixelPetLoop({ active: true, appActive: false, mode: "vivid" })).toBe(false);
    expect(
      shouldRunPixelPetLoop({ active: true, appActive: true, obscured: true, mode: "vivid" }),
    ).toBe(false);
    expect(shouldRunPixelPetLoop({ active: true, appActive: true, mode: "off" })).toBe(false);
  });

  it("stops the 120ms frame loop immediately on pause and resumes without leaking timers", () => {
    vi.useFakeTimers();
    let clock = 10_000;
    const engine = createSyncedEngine(clock, "thinking");
    const snapshots: PetStageRenderSnapshot[] = [];

    const controller = createPixelPetLoopController({
      getEngine: () => engine,
      onSnapshot: (snap) => snapshots.push(snap),
      now: () => clock,
    });

    controller.setActive(true);
    controller.schedule();
    expect(snapshots).toHaveLength(1);
    expect(controller.hasActiveTimers()).toBe(true);

    clock += MOBILE_FRAME_INTERVAL_MS;
    vi.advanceTimersByTime(MOBILE_FRAME_INTERVAL_MS);
    clock += MOBILE_FRAME_INTERVAL_MS;
    vi.advanceTimersByTime(MOBILE_FRAME_INTERVAL_MS);
    expect(snapshots).toHaveLength(3);

    controller.stop();
    expect(controller.hasActiveTimers()).toBe(false);
    const countBeforePause = snapshots.length;

    clock += MOBILE_FRAME_INTERVAL_MS * 10;
    vi.advanceTimersByTime(MOBILE_FRAME_INTERVAL_MS * 10);
    expect(snapshots).toHaveLength(countBeforePause);

    controller.setActive(true);
    controller.schedule();
    // Repeated schedule calls must replace timers rather than stack duplicate intervals.
    controller.schedule();
    const countAfterResume = snapshots.length;

    clock += MOBILE_FRAME_INTERVAL_MS;
    vi.advanceTimersByTime(MOBILE_FRAME_INTERVAL_MS);
    expect(snapshots).toHaveLength(countAfterResume + 1);

    // Advance past the thinking burst so the frame loop hands off cleanly without stray intervals.
    clock += THINKING_BURST_DURATION_MS;
    vi.advanceTimersByTime(MOBILE_FRAME_INTERVAL_MS);
    expect(engine.needsAnimation(clock)).toBe(false);
    expect(controller.hasActiveTimers()).toBe(false);

    controller.dispose();
  });

  it("clears idle wake countdown timers when paused and sleeps immediately after long backgrounding", () => {
    vi.useFakeTimers();
    let clock = 50_000;
    const engine = createSyncedEngine(clock, "idle");
    const snapshots: PetStageRenderSnapshot[] = [];

    const controller = createPixelPetLoopController({
      getEngine: () => engine,
      onSnapshot: (snap) => snapshots.push(snap),
      now: () => clock,
    });

    controller.setActive(true);
    controller.schedule();
    expect(snapshots).toHaveLength(1);
    expect(engine.needsAnimation(clock)).toBe(false);
    expect(controller.hasActiveTimers()).toBe(true);

    controller.setActive(false);
    expect(controller.hasActiveTimers()).toBe(false);

    // Advancing past both the idle-action window and full sleep timeout must fire zero callbacks.
    clock += IDLE_SLEEP_MS + 10_000;
    vi.advanceTimersByTime(IDLE_SLEEP_MS + 10_000);
    expect(snapshots).toHaveLength(1);

    controller.setActive(true);
    controller.schedule();
    expect(snapshots).toHaveLength(2);
    expect(snapshots[1]?.asleep).toBe(true);
    expect(controller.hasActiveTimers()).toBe(false);

    controller.dispose();
    controller.setActive(true);
    controller.schedule();
    expect(snapshots).toHaveLength(2);
    expect(controller.hasActiveTimers()).toBe(false);
  });

  it("pauses an idle loop after 30 seconds and resumes it after interaction", () => {
    vi.useFakeTimers();
    const start = 80_000;
    vi.setSystemTime(start);
    const engine = createSyncedEngine(start, "idle");
    const snapshots: PetStageRenderSnapshot[] = [];
    const controller = createPixelPetLoopController({
      getEngine: () => engine,
      onSnapshot: (snapshot) => snapshots.push(snapshot),
    });

    controller.setActive(true);
    controller.schedule();
    vi.advanceTimersByTime(30_000);
    expect(controller.hasActiveTimers()).toBe(false);
    const beforePause = snapshots.length;
    vi.advanceTimersByTime(15_000);
    expect(snapshots).toHaveLength(beforePause);

    engine.pokePet("cat", start + 45_000);
    controller.schedule();
    expect(controller.hasActiveTimers()).toBe(true);
    expect(snapshots.length).toBeGreaterThan(beforePause);

    controller.dispose();
  });
});
