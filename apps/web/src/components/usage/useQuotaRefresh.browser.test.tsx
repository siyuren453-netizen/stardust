import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { act, fakeTimers, render } from "../../../test/render";
import { useQuotaRefresh } from "./useQuotaRefresh";

const harness = vi.hoisted(() => ({
  request: vi.fn(),
  get: vi.fn(),
}));
vi.mock("../../rpc/atomRegistry", () => ({ appAtomRegistry: { get: harness.get } }));
vi.mock("../../state/presentation", () => ({ environmentPresentations: {} }));
vi.mock("../../state/server", () => ({ serverEnvironment: {} }));
vi.mock("../../state/session", () => ({ readEnvironmentScope: () => true }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => harness.request }));

it("refreshes the new computer immediately and ignores a late failure from the previous one", async () => {
  const first = EnvironmentId.make("computer-a");
  const second = EnvironmentId.make("computer-b");
  harness.get.mockReturnValue(
    new Map([first, second].map((id) => [id, { connection: { phase: "connected" } }])),
  );
  const slow = Promise.withResolvers<{ _tag: "Failure" }>();
  harness.request.mockImplementation(({ environmentId }) =>
    environmentId === first ? slow.promise : Promise.resolve({ _tag: "Success" }),
  );
  const settled = vi.fn();
  let refresh: () => Promise<void>;
  function Panel({ host }: { host: EnvironmentId }) {
    const limits = useQuotaRefresh(() => settled(host), new Set([host]));
    refresh = limits.refresh;
    return <output>{limits.refreshing ? "loading" : limits.failed ? "failed" : "ready"}</output>;
  }
  await using screen = await render(<Panel host={first} />);
  let previous: Promise<void>;
  await act(() => {
    previous = refresh();
  });
  try {
    expect(screen.container.textContent).toBe("loading");
    await screen.rerender(<Panel host={second} />);
    await act(() => refresh());
    expect(harness.request.mock.calls.map(([input]) => input.environmentId)).toEqual([
      first,
      second,
    ]);
  } finally {
    slow.resolve({ _tag: "Failure" });
    await act(() => previous);
  }
  expect(screen.container.textContent).toBe("ready");
  expect(settled).toHaveBeenCalledExactlyOnceWith(second);
});

it("clears the busy state when a quota refresh hangs", async () => {
  using _timers = fakeTimers();
  const host = EnvironmentId.make("computer-timeout");
  harness.get.mockReturnValue(new Map([[host, { connection: { phase: "connected" } }]]));
  harness.request.mockReturnValue(new Promise(() => {}));
  let refresh!: () => Promise<void>;
  function Panel() {
    const limits = useQuotaRefresh(undefined, new Set([host]));
    refresh = limits.refresh;
    return <output>{limits.refreshing ? "loading" : limits.failed ? "failed" : "ready"}</output>;
  }
  await using screen = await render(<Panel />);
  let pending!: Promise<void>;
  await act(() => {
    pending = refresh();
  });
  expect(screen.container.textContent).toBe("loading");
  await act(() => vi.advanceTimersByTimeAsync(25_000));
  await pending;
  expect(screen.container.textContent).toBe("failed");
});
