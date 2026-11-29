export const THREAD_SNAPSHOT_IDLE_TTL_MS = 2 * 60_000;
export const MAX_INACTIVE_THREAD_RESUME_SNAPSHOTS = 4;

export interface ThreadResumeCacheEvictor {
  readonly markActive: (key: string) => void;
  readonly markInactive: (key: string, evict: () => void) => void;
  readonly forget: (key: string) => void;
  readonly inactiveKeys: () => ReadonlyArray<string>;
}

/** Keeps at most `maxInactive` unmounted thread detail snapshots in memory using LRU eviction. */
export function createThreadResumeCacheEvictor(
  maxInactive = MAX_INACTIVE_THREAD_RESUME_SNAPSHOTS,
): ThreadResumeCacheEvictor {
  const limit = Math.max(0, Math.floor(maxInactive));
  const inactive = new Map<string, () => void>();

  return {
    markActive(key) {
      inactive.delete(key);
    },
    markInactive(key, evict) {
      inactive.delete(key);
      if (limit === 0) {
        evict();
        return;
      }
      inactive.set(key, evict);
      while (inactive.size > limit) {
        const oldestKey = inactive.keys().next().value;
        if (oldestKey === undefined) break;
        const oldestEvict = inactive.get(oldestKey);
        inactive.delete(oldestKey);
        oldestEvict?.();
      }
    },
    forget(key) {
      inactive.delete(key);
    },
    inactiveKeys() {
      return [...inactive.keys()];
    },
  };
}
