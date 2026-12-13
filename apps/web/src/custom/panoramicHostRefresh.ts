import type { EnvironmentId } from "@t3tools/contracts";

export function isDocumentVisible(): boolean {
  return (
    typeof document === "undefined" || (!document.hidden && document.visibilityState !== "hidden")
  );
}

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

const DEFAULT_FAILURE_BACKOFF_BASE_MS = 15_000;
const DEFAULT_FAILURE_BACKOFF_MAX_MS = 120_000;

export interface PanoramicHostRefreshOptions {
  readonly force?: boolean | undefined;
}

export interface PanoramicHostRefreshConfig {
  readonly failureBackoffBaseMs?: number | undefined;
  readonly failureBackoffMaxMs?: number | undefined;
}

export function createPanoramicHostRefresh<T>(
  signal: AbortSignal,
  load: (id: EnvironmentId, signal: AbortSignal) => Promise<HostResult<T>>,
  onSettled: (id: EnvironmentId, result: HostResult<T>, completedAt: number) => void,
  config?: PanoramicHostRefreshConfig,
) {
  const baseBackoffMs = config?.failureBackoffBaseMs ?? DEFAULT_FAILURE_BACKOFF_BASE_MS;
  const maxBackoffMs = config?.failureBackoffMaxMs ?? DEFAULT_FAILURE_BACKOFF_MAX_MS;
  const pending = new Map<EnvironmentId, Promise<void>>();
  const lastCompleted = new Map<EnvironmentId, number>();
  const failureCounts = new Map<EnvironmentId, number>();
  const retryAfter = new Map<EnvironmentId, number>();

  return (id: EnvironmentId, maxAgeMs: number, options?: PanoramicHostRefreshOptions) => {
    if (signal.aborted) return;
    const current = pending.get(id);
    if (current !== undefined) return current;
    const now = Date.now();
    if (!options?.force) {
      const blockedUntil = retryAfter.get(id);
      if (blockedUntil !== undefined && now < blockedUntil) return;
      const previous = lastCompleted.get(id);
      if (previous !== undefined && now - previous < maxAgeMs) return;
    }

    const request = load(id, signal).then((result) => {
      pending.delete(id);
      if (signal.aborted) return;
      const completedAt = Date.now();
      lastCompleted.set(id, completedAt);
      if (result.ok) {
        failureCounts.delete(id);
        retryAfter.delete(id);
      } else {
        const failures = (failureCounts.get(id) ?? 0) + 1;
        failureCounts.set(id, failures);
        const cooldownMs = Math.min(maxBackoffMs, baseBackoffMs * 2 ** (failures - 1));
        retryAfter.set(id, completedAt + cooldownMs);
      }
      onSettled(id, result, completedAt);
    });
    pending.set(id, request);
    return request;
  };
}
