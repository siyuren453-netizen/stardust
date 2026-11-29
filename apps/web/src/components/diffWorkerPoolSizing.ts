export const DIFF_WORKER_IDLE_TTL_MS = 15_000;
export const DIFF_WORKER_AST_LRU_CACHE_SIZE = 96;

export function resolveDiffWorkerPoolSize(coresInput?: number): number {
  const cores =
    coresInput ??
    (typeof navigator === "undefined" ? 4 : Math.max(1, navigator.hardwareConcurrency || 4));
  // Each worker loads a dedicated WASM syntax lexer; cap at 2 to avoid 100+ MB renderer spikes on high-core CPUs.
  return Math.max(1, Math.min(2, Math.floor(cores / 2)));
}
