import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createIdleMemoryShrinker, IDLE_MEMORY_SHRINK_DELAY_MS } from "./idleMemoryShrinker";

describe("idleMemoryShrinker", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shrinks after 5 minutes hidden or unfocused, runs callbacks, and smoothly resumes on foreground", () => {
    let idle = false;
    let hooks: { readonly onIdleChange: () => void; readonly onActive: () => void } | null = null;
    const shrinker = createIdleMemoryShrinker({
      isIdle: () => idle,
      subscribeActivity: (callbacks) => {
        hooks = callbacks;
        return () => {
          hooks = null;
        };
      },
    });
    const states: boolean[] = [];
    const onShrink = vi.fn();
    const unsubState = shrinker.subscribe(() => states.push(shrinker.isShrunk()));
    const unsubShrink = shrinker.registerShrinkCallback(onShrink);

    expect(shrinker.isShrunk()).toBe(false);

    // Losing focus starts the 5-minute countdown, but returning early cancels it.
    idle = true;
    hooks!.onIdleChange();
    vi.advanceTimersByTime(IDLE_MEMORY_SHRINK_DELAY_MS - 1_000);
    expect(shrinker.isShrunk()).toBe(false);
    expect(onShrink).not.toHaveBeenCalled();

    idle = false;
    hooks!.onActive();
    vi.advanceTimersByTime(60_000);
    expect(shrinker.isShrunk()).toBe(false);
    expect(onShrink).not.toHaveBeenCalled();

    // Staying hidden/unfocused for the full 5 minutes triggers shrinking and runs callbacks once.
    idle = true;
    hooks!.onIdleChange();
    vi.advanceTimersByTime(IDLE_MEMORY_SHRINK_DELAY_MS);
    expect(shrinker.isShrunk()).toBe(true);
    expect(onShrink).toHaveBeenCalledTimes(1);
    expect(states).toEqual([true]);

    // Returning to foreground clears shrunk state immediately.
    idle = false;
    hooks!.onActive();
    expect(shrinker.isShrunk()).toBe(false);
    expect(states).toEqual([true, false]);

    unsubState();
    unsubShrink();
    expect(hooks).toBeNull();
  });
});
