import { it, expect, vi } from "vite-plus/test";
import {
  createGuardView,
  guardIssue,
  guardText,
  guardMetrics,
  guardSummary,
  guardSlotDisplay,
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

it("keeps stale or exceptional exits out of the available state at each verification deadline", () => {
  const now = 1_700_000_000_000;
  const slot: GuardSlot = {
    id: 1,
    guard: "codex",
    node: "test",
    mode: "fixed",
    port: 1,
    ready: true,
    active: 0,
    total: 0,
    blocked: 0,
    verified: now,
  };
  const display = (change: Partial<GuardSlot>, stale = false) =>
    guardSlotDisplay({ ...slot, ...change }, stale, now, guardText("en"));
  expect(display({ verified: now - 44_999 })).toMatchObject({
    tone: "ok",
    action: "Available now",
    risk: "",
  });
  for (const [guard, lifetime] of [
    ["claude1", 30_000],
    ["claude2", 30_000],
    ["codex", 45_000],
  ] as const) {
    expect(display({ guard, verified: now - lifetime })).toMatchObject({
      tone: "warn",
      label: "Verification expired",
      action: "Verify the exit again",
    });
  }
  expect(display({ standby: true, verified: now - 119_999 }).expiry).toBe("");
  expect(display({ standby: true, verified: now - 120_000 })).toMatchObject({
    tone: "muted",
    expiry: "Verification expired",
  });
  for (const verified of [0, NaN, Infinity, now + 6000]) {
    expect(display({ verified })).toMatchObject({
      label: "Check pending",
      action: "Verify the exit again",
    });
  }
  expect(display({ ready: false, reason: "guard: upstream down" })).toMatchObject({
    tone: "bad",
    reason: "upstream down",
    action: "Check the exit and upstream node",
  });
  expect(display({ ready: false })).toMatchObject({ tone: "bad", action: "Verify the exit again" });
  expect(display({ restartRequired: true }).action).toBe("Restart Claude");
  expect(display({ pathMismatch: true }).action).toBe("Check app path");
  expect(display({ rechecking: true }).action).toBe("Wait for the check to finish");
  expect(display({ ready: false, reason: "old" }, true)).toMatchObject({
    tone: "muted",
    reason: "",
    exit: "",
    action: "Wait for reconnection",
  });

  const live = { id: slot.guard, name: "Codex", online: true, slots: [slot], blocked: null };
  const offline = {
    id: "claude1" as const,
    name: "Claude 1",
    online: false,
    slots: [],
    blocked: null,
  };
  const data = { gateway: true, guards: [live, offline] };
  expect(guardSummary(data, false, now).text).toBe("Partially blocked");
  expect(guardSummary(data, true, now).text).toBe("Verification pending");
  expect(guardSummary({ ...data, gateway: false }, false, now).text).toBe("Verification pending");
  expect(guardSummary({ gateway: true, guards: [offline] }, false, now).text).toBe(
    "Verification pending",
  );
  expect(guardSummary({ gateway: true, guards: [live] }, false, now + 45_000).text).toBe(
    "Verification pending",
  );
});
