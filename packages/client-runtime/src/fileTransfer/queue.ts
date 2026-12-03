export const TRANSFER_PROGRESS_THROTTLE_MS = 120;
export const TRANSFER_PROGRESS_MIN_PERCENT_DELTA = 1;

export function hasTransferProgressChanged(previous: number | null, next: number | null): boolean {
  return (
    next !== null &&
    (previous === null || Math.abs(next - previous) >= TRANSFER_PROGRESS_MIN_PERCENT_DELTA)
  );
}

export function takeNextTransfer<Entry>(
  queue: Entry[],
  active: number,
  concurrency: number,
): Entry | undefined {
  return active < concurrency ? queue.shift() : undefined;
}

export function transferFraction(loaded: number, total: number): number | null {
  return total > 0 ? Math.max(0, Math.min(1, loaded / total)) : null;
}

export async function retryUnauthorizedTransfer<Credentials, Result>(
  status: number | null | undefined,
  signal: AbortSignal | undefined,
  renew: () => Promise<Credentials | null>,
  attempt: (credentials: Credentials) => Promise<Result>,
): Promise<Result | undefined> {
  if (status !== 401 || signal?.aborted) return undefined;
  const credentials = await renew();
  if (credentials === null || signal?.aborted) return undefined;
  return attempt(credentials);
}
