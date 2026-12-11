import { expect, it, vi } from "vite-plus/test";
import { createThoughtTranslationRequests } from "./thoughtTranslateQueue.ts";

it("keeps a queued request until its last waiter cancels and never starts the removed request", async () => {
  const requests = createThoughtTranslationRequests<string>();
  const gates = Array.from({ length: 3 }, () => Promise.withResolvers<string>());
  const active = gates.map((gate, index) =>
    requests.run({
      key: String(index),
      signal: undefined,
      request: () => gate.promise,
    }),
  );

  const request = vi.fn(async () => "queued");
  const first = new AbortController();
  const second = new AbortController();
  const one = requests.run({ key: "same", signal: first.signal, request });
  const two = requests.run({ key: "same", signal: second.signal, request });
  const next = requests.run({ key: "next", signal: undefined, request: async () => "next" });

  first.abort();
  await expect(one).rejects.toMatchObject({ name: "AbortError" });
  second.abort();
  await expect(two).rejects.toMatchObject({ name: "AbortError" });
  gates[0]?.resolve("done");
  await expect(next).resolves.toBe("next");
  expect(request).not.toHaveBeenCalled();
  for (const gate of gates) gate.resolve("done");
  await Promise.all(active);
});

it("only commits the latest request result after a forced retry", async () => {
  const requests = createThoughtTranslationRequests<string>();
  const old = Promise.withResolvers<string>();
  const oldResult = vi.fn();
  const latestResult = vi.fn();
  const before = requests.run({
    key: "same",
    signal: undefined,
    request: () => old.promise,
    onResult: oldResult,
  });
  const after = requests.run({
    key: "same",
    signal: undefined,
    replace: true,
    request: async () => "latest",
    onResult: latestResult,
  });
  await expect(after).resolves.toBe("latest");
  old.resolve("previous");
  await expect(before).resolves.toBe("previous");
  expect(latestResult).toHaveBeenCalledExactlyOnceWith("latest");
  expect(oldResult).not.toHaveBeenCalled();
});
