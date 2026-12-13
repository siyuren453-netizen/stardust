import { assert, describe, it } from "@effect/vitest";

import {
  createThreadResumeCacheEvictor,
  MAX_INACTIVE_THREAD_RESUME_SNAPSHOTS,
  THREAD_SNAPSHOT_IDLE_TTL_MS,
} from "./threadRetention.ts";

describe("createThreadResumeCacheEvictor", () => {
  it("exports bounded retention defaults", () => {
    assert.equal(THREAD_SNAPSHOT_IDLE_TTL_MS, 2 * 60_000);
    assert.equal(MAX_INACTIVE_THREAD_RESUME_SNAPSHOTS, 4);
  });

  it("evicts the least recently inactive thread snapshot when capacity is exceeded", () => {
    const evicted: string[] = [];
    const evictor = createThreadResumeCacheEvictor(2);

    evictor.markInactive("t1", () => evicted.push("t1"));
    evictor.markInactive("t2", () => evicted.push("t2"));
    assert.deepEqual(evicted, []);
    assert.deepEqual(evictor.inactiveKeys(), ["t1", "t2"]);

    // Reactivating t1 removes it from the inactive queue; marking it inactive again puts it at the tail.
    evictor.markActive("t1");
    assert.deepEqual(evictor.inactiveKeys(), ["t2"]);
    evictor.markInactive("t1", () => evicted.push("t1"));
    assert.deepEqual(evictor.inactiveKeys(), ["t2", "t1"]);

    evictor.markInactive("t3", () => evicted.push("t3"));
    assert.deepEqual(evicted, ["t2"]);
    assert.deepEqual(evictor.inactiveKeys(), ["t1", "t3"]);
  });

  it("releases an expired owner without dropping its replacement", () => {
    const evictor = createThreadResumeCacheEvictor();
    const first = {};
    const second = {};
    evictor.markInactive("key", () => {}, first);
    evictor.markInactive("key", () => {}, second);
    evictor.forget("key", first);
    assert.deepEqual(evictor.inactiveKeys(), ["key"]);
    evictor.forget("key", second);
    assert.deepEqual(evictor.inactiveKeys(), []);
  });

  it("evicts immediately when maxInactive is 0 and ignores forgotten keys", () => {
    const evicted: string[] = [];
    const evictor = createThreadResumeCacheEvictor(0);
    evictor.markInactive("t1", () => evicted.push("t1"));
    assert.deepEqual(evicted, ["t1"]);
    assert.deepEqual(evictor.inactiveKeys(), []);

    const bounded = createThreadResumeCacheEvictor(1);
    bounded.markInactive("t1", () => evicted.push("t1-again"));
    bounded.forget("t1");
    bounded.markInactive("t2", () => evicted.push("t2"));
    assert.deepEqual(evicted, ["t1"]);
    assert.deepEqual(bounded.inactiveKeys(), ["t2"]);
  });
});
