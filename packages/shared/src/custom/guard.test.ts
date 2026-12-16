import { it, expect, vi } from "vite-plus/test";
import {
  createGuardView,
  guardIssue,
  guardText,
  guardMetrics,
  slotDetails,
  type GuardAccount,
  type GuardSlot,
} from "./guard.ts";

it("uses only the last hour to determine whether a service is busy", () => {
  const stats = { count: 100, errors: 42, success: 58, limited: 0 };
  const account: GuardAccount = {
    id: "codex/test",
    ref: "test",
    name: "test",
    provider: "codex",
    ready: true,
    state: "运行中",
    stats,
  };

  expect(guardIssue(account)).toBeNull();
  for (const recent of [
    { count: 0, errors: 0 },
    { count: 20, errors: 0 },
    { count: 21, errors: 1 },
  ]) {
    expect(guardIssue({ ...account, stats: { ...stats, recent } })).toBeNull();
  }
  expect(guardIssue({ ...account, stats: { ...stats, recent: { count: 20, errors: 1 } } })).toEqual(
    {
      kind: "busy",
      percent: 5,
    },
  );
});

it("rejects late log results, including a previous visit to the same channel", async () => {
  const pending = Promise.withResolvers<unknown>();
  const second = Promise.withResolvers<unknown>();
  const third = Promise.withResolvers<unknown>();
  const requests = [pending, second, third];
  const view = createGuardView(async () => requests.shift()?.promise, guardText("zh"));
  view.tab("guards");
  view.guard("codex");
  view.guard("claude1");
  third.resolve([{ target: "latest" }]);
  await vi.waitFor(() => expect(view.snapshot().logs).toEqual([{ target: "latest" }]));
  second.reject(Error("old"));
  pending.resolve([{ target: "old" }]);
  await Promise.allSettled([pending.promise, second.promise]);
  expect(view.snapshot().logs).toEqual([{ target: "latest" }]);
  expect(view.snapshot().logError).toBe(false);
});

it("invalidates old state on wake even if the polling clock stopped", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
  const pending = Promise.withResolvers<unknown>();
  let calls = 0;
  const view = createGuardView(async () => (++calls === 1 ? {} : pending.promise), guardText("zh"));
  const stop = view.subscribe(() => {});
  try {
    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
    expect(view.snapshot().statusStale).toBe(false);
    vi.setSystemTime(1_700_000_600_000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(view.snapshot().statusStale).toBe(true);
    expect(calls).toBe(2);
    pending.reject(Error("offline"));
    await vi.advanceTimersByTimeAsync(0);
    expect(view.snapshot().statusStale).toBe(true);
  } finally {
    stop();
    vi.useRealTimers();
  }
});

it("distinguishes unavailable browser settings and counters from zero", () => {
  const slot: GuardSlot = {
    id: 1,
    guard: "claude1",
    node: "example",
    mode: "fixed",
    port: 12451,
    ready: true,
    active: 0,
    total: 0,
    blocked: NaN,
  };
  expect(guardMetrics(slot).map(([, value]) => value)).toEqual(["0", "0", "–"]);
  expect(slotDetails(slot)).toContainEqual(["专用浏览器权限", "未核验"]);
  expect(slotDetails({ ...slot, browserGrants: [] })).toContainEqual([
    "专用浏览器权限",
    "未发现位置、相机或麦克风的允许记录",
  ]);
});

it("lets a slow log read complete without a later timer replacing it", async () => {
  vi.useFakeTimers();
  const first = Promise.withResolvers<unknown>();
  let logCalls = 0;
  const view = createGuardView(async (op) => {
    if (op === "status") return {};
    logCalls++;
    return first.promise;
  }, guardText("zh"));
  const stop = view.subscribe(() => {});
  try {
    view.tab("guards");
    await vi.advanceTimersByTimeAsync(6000);
    expect(logCalls).toBe(1);
    first.resolve([{ result: "tunnel" }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(view.snapshot().logs).toEqual([{ result: "tunnel" }]);
    await vi.advanceTimersByTimeAsync(4000);
    expect(logCalls).toBe(2);
  } finally {
    stop();
    vi.useRealTimers();
  }
});
