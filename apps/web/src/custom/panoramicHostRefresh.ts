import type { EnvironmentId } from "@t3tools/contracts";

export interface PanoramicHostError {
  readonly ok: false;
  readonly error: string;
  readonly status?: number | undefined;
}

type HostResult<T> = { readonly ok: true; readonly data: T } | PanoramicHostError;

export interface PanoramicHostSnapshot<T> {
  readonly data: T | null;
  readonly error: PanoramicHostError | null;
  readonly lastSuccessAt: number | null;
}

export function updatePanoramicHostResults<T>(
  previous: ReadonlyMap<EnvironmentId, PanoramicHostSnapshot<T>>,
  id: EnvironmentId,
  result: HostResult<T>,
  completedAt: number,
): ReadonlyMap<EnvironmentId, PanoramicHostSnapshot<T>> {
  return new Map(previous).set(id, {
    data: result.ok ? result.data : (previous.get(id)?.data ?? null),
    error: result.ok ? null : result,
    lastSuccessAt: result.ok ? completedAt : (previous.get(id)?.lastSuccessAt ?? null),
  });
}

export function createPanoramicHostRefresh<T>(
  signal: AbortSignal,
  load: (id: EnvironmentId, signal: AbortSignal) => Promise<HostResult<T>>,
  onSettled: (id: EnvironmentId, result: HostResult<T>, completedAt: number) => void,
) {
  const pending = new Map<EnvironmentId, Promise<void>>();
  const lastCompleted = new Map<EnvironmentId, number>();
  return (id: EnvironmentId, maxAgeMs: number) => {
    if (signal.aborted) return;
    const current = pending.get(id);
    if (current !== undefined) return current;
    const previous = lastCompleted.get(id);
    if (previous !== undefined && Date.now() - previous < maxAgeMs) return;

    const request = load(id, signal).then((result) => {
      pending.delete(id);
      if (signal.aborted) return;
      const completedAt = Date.now();
      lastCompleted.set(id, completedAt);
      onSettled(id, result, completedAt);
    });
    pending.set(id, request);
    return request;
  };
}
