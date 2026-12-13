export const THREAD_SNAPSHOT_IDLE_TTL_MS = 2 * 60_000;
export const MAX_INACTIVE_THREAD_RESUME_SNAPSHOTS = 4;

export interface ThreadResumeCacheEvictor {
  readonly markActive: (key: string) => void;
  readonly markInactive: (key: string, evict: () => void, owner?: object) => void;
  readonly forget: (key: string, owner?: object) => void;
  readonly inactiveKeys: () => ReadonlyArray<string>;
}

/** Keeps at most `maxInactive` unmounted thread detail snapshots in memory using LRU eviction. */
export function createThreadResumeCacheEvictor(
  maxInactive = MAX_INACTIVE_THREAD_RESUME_SNAPSHOTS,
): ThreadResumeCacheEvictor {
  const limit = Math.max(0, Math.floor(maxInactive));
  const inactive = new Map<string, { evict: () => void; owner: object | undefined }>();

  return {
    markActive(key) {
      inactive.delete(key);
    },
    markInactive(key, evict, owner) {
      inactive.delete(key);
      if (limit === 0) {
        evict();
        return;
      }
      inactive.set(key, { evict, owner });
      while (inactive.size > limit) {
        const oldestKey = inactive.keys().next().value;
        if (oldestKey === undefined) break;
        const oldestEvict = inactive.get(oldestKey);
        inactive.delete(oldestKey);
        oldestEvict?.evict();
      }
    },
    forget(key, owner) {
      if (owner === undefined || inactive.get(key)?.owner === owner) inactive.delete(key);
    },
    inactiveKeys() {
      return [...inactive.keys()];
    },
  };
}
