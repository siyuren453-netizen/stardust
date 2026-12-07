import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import {
  createPanoramicHostRefresh,
  updatePanoramicHostResults,
  type PanoramicHostSnapshot,
} from "./panoramicHostRefresh";

it("publishes each host independently, keeps failed host data, and ignores a cancelled scope", async () => {
  const local = EnvironmentId.make("local");
  const remote = EnvironmentId.make("remote");
  const first = new AbortController();
  const slow = Promise.withResolvers<{ ok: true; data: string }>();
  let results: ReadonlyMap<EnvironmentId, PanoramicHostSnapshot<string>> = new Map();
  const publish: Parameters<typeof createPanoramicHostRefresh<string>>[2] = (id, result) => {
    results = updatePanoramicHostResults(results, id, result, 123);
  };
  const fetchFirst = createPanoramicHostRefresh(
    first.signal,
    (id) => (id === local ? Promise.resolve({ ok: true, data: "local data" }) : slow.promise),
    publish,
  );
  const oldRemote = fetchFirst(remote, 0);
  expect(fetchFirst(remote, 0)).toBe(oldRemote);
  await fetchFirst(local, 0);
  expect(results.get(local)?.data).toBe("local data");
  expect(results.has(remote)).toBe(false);

  first.abort();
  const next = new AbortController();
  const fetchNext = createPanoramicHostRefresh(
    next.signal,
    async (id) =>
      id === local
        ? { ok: false, error: "Forbidden", status: 403 }
        : { ok: true, data: "new remote data" },
    publish,
  );
  await fetchNext(remote, 0);
  await fetchNext(local, 0);
  slow.resolve({ ok: true, data: "stale remote data" });
  await oldRemote;

  expect(results.get(remote)).toEqual({ data: "new remote data", error: null, lastSuccessAt: 123 });
  expect(results.get(local)).toEqual({
    data: "local data",
    error: { ok: false, error: "Forbidden", status: 403 },
    lastSuccessAt: 123,
  });

  const fetchRecovered = createPanoramicHostRefresh(
    next.signal,
    async () => ({ ok: true, data: "" }),
    publish,
  );
  await fetchRecovered(local, 0);
  expect(results.get(local)).toEqual({ data: "", error: null, lastSuccessAt: 123 });
});

it("applies exponential failure backoff for offline hosts and resets on recovery or forced refresh", async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2026-12-07T00:00:00.000Z"));
    const offline = EnvironmentId.make("offline-host");
    const controller = new AbortController();
    let shouldFail = true;
    const load = vi.fn(async () =>
      shouldFail
        ? ({ ok: false, error: "Host unreachable" } as const)
        : ({ ok: true, data: "online" } as const),
    );
    const refresh = createPanoramicHostRefresh(controller.signal, load, () => undefined, {
      failureBackoffBaseMs: 15_000,
      failureBackoffMaxMs: 60_000,
    });

    // First failure arms a 15s cooldown.
    await refresh(offline, 0);
    expect(load).toHaveBeenCalledTimes(1);

    // Polling during cooldown is skipped even with maxAgeMs = 0.
    vi.advanceTimersByTime(14_000);
    await refresh(offline, 0);
    expect(load).toHaveBeenCalledTimes(1);

    // Once cooldown elapses, next poll runs and doubles backoff to 30s on second failure.
    vi.advanceTimersByTime(1_000);
    await refresh(offline, 0);
    expect(load).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(29_000);
    await refresh(offline, 0);
    expect(load).toHaveBeenCalledTimes(2);

    // Manual forced refresh bypasses cooldown immediately and clears backoff once online.
    shouldFail = false;
    await refresh(offline, 0, { force: true });
    expect(load).toHaveBeenCalledTimes(3);

    // Immediately after recovery, normal polling works without cooldown.
    await refresh(offline, 0);
    expect(load).toHaveBeenCalledTimes(4);
  } finally {
    vi.useRealTimers();
  }
});
