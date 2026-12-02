import { EnvironmentId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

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
