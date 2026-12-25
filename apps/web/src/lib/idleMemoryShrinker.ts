import { useSyncExternalStore } from "react";

export const IDLE_MEMORY_SHRINK_DELAY_MS = 5 * 60_000;

interface IdleMemoryShrinkerOptions {
  readonly delayMs?: number;
  readonly isIdle: () => boolean;
  readonly subscribeActivity: (callbacks: {
    readonly onIdleChange: () => void;
    readonly onActive: () => void;
  }) => () => void;
  readonly setTimer?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  readonly clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
}

export interface IdleMemoryShrinkerController {
  readonly isShrunk: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
  readonly registerShrinkCallback: (callback: () => void) => () => void;
  readonly syncNow: () => void;
  readonly dispose: () => void;
}

export function createIdleMemoryShrinker(
  options: IdleMemoryShrinkerOptions,
): IdleMemoryShrinkerController {
  const delayMs = options.delayMs ?? IDLE_MEMORY_SHRINK_DELAY_MS;
  const setTimer = options.setTimer ?? ((cb, ms) => globalThis.setTimeout(cb, ms));
  const clearTimer = options.clearTimer ?? ((id) => globalThis.clearTimeout(id));
  const stateListeners = new Set<() => void>();
  const shrinkCallbacks = new Set<() => void>();
  let shrunk = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopListening: (() => void) | null = null;
  let disposed = false;

  const notifyState = () => {
    for (const listener of stateListeners) listener();
  };

  const cancelPending = () => {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  };

  const enterShrunk = () => {
    timer = null;
    if (disposed || shrunk || !options.isIdle()) return;
    shrunk = true;
    for (const callback of shrinkCallbacks) {
      try {
        callback();
      } catch (error) {
        console.warn("Idle memory shrink callback failed", error);
      }
    }
    notifyState();
  };

  const exitShrunk = () => {
    cancelPending();
    if (!shrunk) return;
    shrunk = false;
    notifyState();
  };

  const syncNow = () => {
    if (disposed) return;
    if (options.isIdle()) {
      if (!shrunk && timer === null) {
        timer = setTimer(enterShrunk, delayMs);
      }
    } else {
      exitShrunk();
    }
  };

  const ensureListening = () => {
    if (disposed || stopListening !== null) return;
    stopListening = options.subscribeActivity({
      onIdleChange: syncNow,
      onActive: exitShrunk,
    });
    syncNow();
  };

  const stopIfUnused = () => {
    if (stateListeners.size === 0 && shrinkCallbacks.size === 0) {
      cancelPending();
      stopListening?.();
      stopListening = null;
    }
  };

  return {
    isShrunk: () => shrunk,
    subscribe: (listener) => {
      stateListeners.add(listener);
      ensureListening();
      return () => {
        stateListeners.delete(listener);
        stopIfUnused();
      };
    },
    registerShrinkCallback: (callback) => {
      shrinkCallbacks.add(callback);
      ensureListening();
      return () => {
        shrinkCallbacks.delete(callback);
        stopIfUnused();
      };
    },
    syncNow,
    dispose: () => {
      disposed = true;
      cancelPending();
      stopListening?.();
      stopListening = null;
      stateListeners.clear();
      shrinkCallbacks.clear();
      shrunk = false;
    },
  };
}

function isWindowIdle(): boolean {
  if (typeof document === "undefined") return false;
  if (document.visibilityState === "hidden") return true;
  if (typeof document.hasFocus === "function") return !document.hasFocus();
  return false;
}

function subscribeBrowserActivity(callbacks: {
  readonly onIdleChange: () => void;
  readonly onActive: () => void;
}): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return () => {};
  }
  const onVisibilityChange = () => callbacks.onIdleChange();
  const onBlur = () => callbacks.onIdleChange();
  const onFocus = () => callbacks.onActive();
  const onUserInput = () => {
    if (document.visibilityState !== "hidden") {
      callbacks.onActive();
    }
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("blur", onBlur);
  window.addEventListener("focus", onFocus);
  window.addEventListener("pagehide", onBlur);
  window.addEventListener("pointerdown", onUserInput, { passive: true, capture: true });
  window.addEventListener("keydown", onUserInput, { passive: true, capture: true });
  return () => {
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("focus", onFocus);
    window.removeEventListener("pagehide", onBlur);
    window.removeEventListener("pointerdown", onUserInput, true);
    window.removeEventListener("keydown", onUserInput, true);
  };
}

const sharedShrinker = createIdleMemoryShrinker({
  delayMs: IDLE_MEMORY_SHRINK_DELAY_MS,
  isIdle: isWindowIdle,
  subscribeActivity: subscribeBrowserActivity,
});

export function registerIdleMemoryShrinkCallback(callback: () => void): () => void {
  return sharedShrinker.registerShrinkCallback(callback);
}

export function useIdleMemoryShrunk(): boolean {
  return useSyncExternalStore(sharedShrinker.subscribe, sharedShrinker.isShrunk, () => false);
}
