import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../test/render";
import type { HeavyLoadQueueSnapshot } from "./heavyLoadQueueClient";

const harness = vi.hoisted(() => {
  let activeListener: ((snapshot: HeavyLoadQueueSnapshot) => void) | null = null;
  const unsubscribeSpy = vi.fn(() => {
    activeListener = null;
  });
  const subscribeSpy = vi.fn(
    (
      _environmentId: EnvironmentId | null,
      listener: (snapshot: HeavyLoadQueueSnapshot) => void,
    ) => {
      activeListener = listener;
      return unsubscribeSpy;
    },
  );
  return {
    canRead: true,
    canOperate: true,
    subscribeSpy,
    unsubscribeSpy,
    emitSnapshot(snapshot: HeavyLoadQueueSnapshot) {
      activeListener?.(snapshot);
    },
    reset() {
      activeListener = null;
      this.canRead = true;
      this.canOperate = true;
      subscribeSpy.mockClear();
      unsubscribeSpy.mockClear();
    },
  };
});

vi.mock("../state/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../state/session")>();
  return {
    ...actual,
    useEnvironmentScope: (_envId: unknown, scope: string) =>
      scope.includes("operate") ? harness.canOperate : harness.canRead,
  };
});

vi.mock("../state/entities", () => ({
  useQuietThreadShell: () => null,
}));

vi.mock("./heavyLoadQueueClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./heavyLoadQueueClient")>();
  return {
    ...actual,
    subscribeSharedHeavyLoadQueue: harness.subscribeSpy,
  };
});

import { HeavyLoadQueueBanner, shouldSubscribeHeavyLoadQueueBanner } from "./HeavyLoadQueueBanner";

const ENV_ID = EnvironmentId.make("env-banner-test");
const THREAD_ID = ThreadId.make("thread-banner-1");

function setupBannerHarness(): Disposable {
  harness.reset();
  return {
    [Symbol.dispose]: () => {
      harness.reset();
    },
  };
}

describe("HeavyLoadQueueBanner on-demand SSE gating", () => {
  it("gates SSE subscription by active/queued task state", () => {
    using _harness = setupBannerHarness();
    expect(
      shouldSubscribeHeavyLoadQueueBanner({
        canRead: true,
        environmentId: ENV_ID,
        threadId: THREAD_ID,
        threadStatus: "completed",
        hasActiveTask: false,
      }),
    ).toBe(false);

    expect(
      shouldSubscribeHeavyLoadQueueBanner({
        canRead: true,
        environmentId: ENV_ID,
        threadId: THREAD_ID,
        threadStatus: "idle",
        hasActiveTask: false,
        hasQueuedEntry: true,
      }),
    ).toBe(false);

    expect(
      shouldSubscribeHeavyLoadQueueBanner({
        canRead: true,
        environmentId: ENV_ID,
        threadId: THREAD_ID,
        threadStatus: "starting",
        hasActiveTask: false,
      }),
    ).toBe(true);

    expect(
      shouldSubscribeHeavyLoadQueueBanner({
        canRead: true,
        environmentId: ENV_ID,
        threadId: THREAD_ID,
        threadStatus: null,
        hasActiveTask: true,
      }),
    ).toBe(true);

    expect(
      shouldSubscribeHeavyLoadQueueBanner({
        canRead: false,
        environmentId: ENV_ID,
        threadId: THREAD_ID,
        threadStatus: "starting",
        hasActiveTask: true,
      }),
    ).toBe(false);
  });

  it("does not subscribe to SSE on idle threads, subscribes while starting/running, and disconnects when finished", async () => {
    using _harness = setupBannerHarness();
    await using screen = await render(
      <HeavyLoadQueueBanner
        environmentId={ENV_ID}
        threadId={THREAD_ID}
        threadStatus="completed"
        hasActiveTask={false}
      />,
      { router: false },
    );

    // Idle/completed session never opens an SSE subscription.
    expect(harness.subscribeSpy).toHaveBeenCalledTimes(0);
    expect(screen.container.querySelector('[data-heavy-load-queue-banner="true"]')).toBeNull();
    using _timers = fakeTimers();
    using hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);

    // Starting a run subscribes to SSE and renders the queued banner when snapshot arrives.
    await screen.rerender(
      <HeavyLoadQueueBanner
        environmentId={ENV_ID}
        threadId={THREAD_ID}
        threadStatus="starting"
        hasActiveTask={true}
      />,
    );
    expect(harness.subscribeSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      harness.emitSnapshot({
        version: 1,
        enabled: true,
        maxConcurrent: 3,
        active: [],
        queued: [
          {
            queueId: "hlq_1",
            threadId: THREAD_ID,
            runId: "run_1",
            title: "Queued work",
            model: "claude-opus-4-6",
            effort: "high",
            reason: "high_effort",
            position: 1,
            enqueuedAt: "2026-11-30T00:00:00.000Z",
            enqueuedAtMs: Date.parse("2026-11-30T00:00:00.000Z"),
            activeCountAhead: 3,
          },
        ],
        updatedAt: "2026-11-30T00:00:00.000Z",
      });
    });
    expect(screen.container.querySelector('[data-heavy-load-queue-banner="true"]')).not.toBeNull();
    const elapsedText = () => screen.container.textContent;
    const beforeHiding = elapsedText();
    hidden.mockReturnValue(true);
    await act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(5_000);
    });
    expect(elapsedText()).toBe(beforeHiding);

    hidden.mockReturnValue(false);
    await act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(elapsedText()).not.toBe(beforeHiding);

    // Once the thread finishes and becomes idle, the banner hides and SSE disconnects automatically.
    await screen.rerender(
      <HeavyLoadQueueBanner
        environmentId={ENV_ID}
        threadId={THREAD_ID}
        threadStatus="completed"
        hasActiveTask={false}
      />,
    );
    expect(harness.unsubscribeSpy).toHaveBeenCalledTimes(1);
    expect(screen.container.querySelector('[data-heavy-load-queue-banner="true"]')).toBeNull();
  });
});
