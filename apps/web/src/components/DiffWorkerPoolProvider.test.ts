import { describe, expect, it } from "vite-plus/test";

import {
  DIFF_WORKER_AST_LRU_CACHE_SIZE,
  DIFF_WORKER_IDLE_TTL_MS,
  resolveDiffWorkerPoolSize,
} from "./diffWorkerPoolSizing";

describe("resolveDiffWorkerPoolSize", () => {
  it("caps diff highlight workers at 2 on multi-core machines and keeps at least 1", () => {
    expect(resolveDiffWorkerPoolSize(1)).toBe(1);
    expect(resolveDiffWorkerPoolSize(2)).toBe(1);
    expect(resolveDiffWorkerPoolSize(4)).toBe(2);
    expect(resolveDiffWorkerPoolSize(12)).toBe(2);
    expect(resolveDiffWorkerPoolSize(24)).toBe(2);
    expect(DIFF_WORKER_AST_LRU_CACHE_SIZE).toBe(96);
    expect(DIFF_WORKER_IDLE_TTL_MS).toBe(15_000);
  });
});
