// Mounted timelines own their projections. A cache hit can share that work, but the
// cache must not keep a closed thread's messages, attachments and run data alive.
export function createTimelineProjectionCache<Input, Projection extends { readonly input: Input }>(
  sameInput: (left: Input, right: Input) => boolean,
) {
  const cache = new Map<string, WeakRef<Projection>>();
  const limit = 16;

  return {
    read(key: string, input: Input): Projection | null {
      const ref = cache.get(key);
      const projection = ref?.deref();
      if (!ref || !projection || !sameInput(projection.input, input)) return null;
      cache.delete(key);
      cache.set(key, ref);
      return projection;
    },
    write(key: string, projection: Projection): void {
      cache.delete(key);
      cache.set(key, new WeakRef(projection));
      if (cache.size > limit) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
    },
  };
}
