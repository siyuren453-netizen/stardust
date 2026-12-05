import { useState, useSyncExternalStore } from "react";

/**
 * Pointer hover changes many times a second. Keeping it here lets only the readout and chart
 * that show it re-render, instead of the dashboard that aggregates usage for them.
 */
export interface UsageHoverStore<T> {
  readonly get: () => T;
  readonly set: (next: T | ((current: T) => T)) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

function createUsageHoverStore<T>(initial: T): UsageHoverStore<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      const resolved = typeof next === "function" ? (next as (current: T) => T)(value) : next;
      if (Object.is(resolved, value)) return;
      value = resolved;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** One store per mounted component; reading it does not subscribe the owner. */
export function useUsageHoverStore<T>(initial: T): UsageHoverStore<T> {
  const [store] = useState(() => createUsageHoverStore(initial));
  return store;
}

export function useUsageHoverValue<T>(store: UsageHoverStore<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
