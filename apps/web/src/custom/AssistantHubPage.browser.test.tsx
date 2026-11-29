import { RegistryContext } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId, type OrchestrationV2ThreadFamily } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { act, render } from "../../test/render";

type FamilyResult = AsyncResult.AsyncResult<OrchestrationV2ThreadFamily, Error>;

const EMPTY_FAMILY: OrchestrationV2ThreadFamily = { snapshotSequence: 1, threads: [] };

const mockFamilyAtoms = vi.hoisted(
  () => new Map<string, Atom.Writable<FamilyResult, FamilyResult>>(),
);
const mountSpy = vi.hoisted(() => vi.fn());

vi.mock("../components/ThreadRouteView", () => ({
  useOpenThreadFamily: (ref: unknown) => {
    mountSpy(ref);
  },
}));

vi.mock("../state/threads", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../state/threads")>();
  return {
    ...actual,
    threadFamilies: {
      ...actual.threadFamilies,
      familyAtom: (environmentId: EnvironmentId, threadId: ThreadId) => {
        const key = `${environmentId}:${threadId}`;
        let atom = mockFamilyAtoms.get(key);
        if (!atom) {
          atom = Atom.make<FamilyResult>(AsyncResult.initial(true)).pipe(Atom.keepAlive);
          mockFamilyAtoms.set(key, atom);
        }
        return atom;
      },
    },
  };
});

import { TaskFamilyState } from "./AssistantHubPage";

function getFamilyAtom(environmentId: EnvironmentId, threadId: ThreadId) {
  const key = `${environmentId}:${threadId}`;
  let atom = mockFamilyAtoms.get(key);
  if (!atom) {
    atom = Atom.make<FamilyResult>(AsyncResult.initial(true)).pipe(Atom.keepAlive);
    mockFamilyAtoms.set(key, atom);
  }
  return atom;
}

describe("AssistantHubPage TaskFamilyState", () => {
  it("reactively aggregates per-root family status across transitions without leaking root-set atoms", async () => {
    mockFamilyAtoms.clear();
    mountSpy.mockClear();

    const envLocal = EnvironmentId.make("env-local");
    const rootA = scopeThreadRef(envLocal, ThreadId.make("root-a"));
    const rootB = scopeThreadRef(envLocal, ThreadId.make("root-b"));
    const rootC = scopeThreadRef(envLocal, ThreadId.make("root-c"));
    const registry = AtomRegistry.make();
    let activeSubscriptions = 0;
    const originalSubscribe = registry.subscribe.bind(registry);
    vi.spyOn(registry, "subscribe").mockImplementation(((
      atom: unknown,
      listener: unknown,
      options?: unknown,
    ) => {
      activeSubscriptions += 1;
      const dispose = originalSubscribe(atom as never, listener as never, options as never);
      let released = false;
      return () => {
        if (!released) {
          released = true;
          activeSubscriptions -= 1;
        }
        dispose();
      };
    }) as typeof registry.subscribe);

    const atomA = getFamilyAtom(rootA.environmentId, rootA.threadId);
    const atomB = getFamilyAtom(rootB.environmentId, rootB.threadId);
    const atomC = getFamilyAtom(rootC.environmentId, rootC.threadId);

    registry.set(atomA, AsyncResult.initial(true));
    registry.set(atomB, AsyncResult.success(EMPTY_FAMILY));
    registry.set(atomC, AsyncResult.success(EMPTY_FAMILY));

    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <TaskFamilyState roots={[rootA, rootB]} empty showStatus />
      </RegistryContext.Provider>,
      { router: false },
    );

    // One pending root -> renders loading status.
    const statusNode = () => screen.container.querySelector('[role="status"]');
    expect(statusNode()).not.toBeNull();
    const loadingText = statusNode()!.textContent;
    expect(loadingText).toBeTruthy();

    // Pending -> failed transitions reactively.
    await act(async () => {
      registry.set(atomA, AsyncResult.failure(Cause.fail(new Error("boom"))));
    });
    const failedText = statusNode()?.textContent;
    expect(failedText).toBeTruthy();
    expect(failedText).not.toBe(loadingText);

    // Failed -> settled shows the empty settled status.
    await act(async () => {
      registry.set(atomA, AsyncResult.success(EMPTY_FAMILY));
    });
    const settledText = statusNode()?.textContent;
    expect(settledText).toBeTruthy();
    expect(settledText).not.toBe(failedText);
    expect(settledText).not.toBe(loadingText);

    // Churn across many distinct root sets; updates to newly added roots propagate and removed roots do not linger.
    for (let index = 0; index < 25; index += 1) {
      const transient = scopeThreadRef(envLocal, ThreadId.make(`root-churn-${index}`));
      registry.set(
        getFamilyAtom(transient.environmentId, transient.threadId),
        AsyncResult.success(EMPTY_FAMILY),
      );
      await screen.rerender(
        <RegistryContext.Provider value={registry}>
          <TaskFamilyState roots={[rootB, transient]} empty showStatus />
        </RegistryContext.Provider>,
      );
    }

    // Switch to [rootB, rootC] and fail rootC -> immediately reflects failure, while failing removed rootA does not affect status.
    await screen.rerender(
      <RegistryContext.Provider value={registry}>
        <TaskFamilyState roots={[rootB, rootC]} empty showStatus />
      </RegistryContext.Provider>,
    );
    expect(activeSubscriptions).toBe(2);
    expect(statusNode()?.textContent).toBe(settledText);

    await act(async () => {
      registry.set(atomA, AsyncResult.failure(Cause.fail(new Error("stale-root-failure"))));
    });
    expect(statusNode()?.textContent).toBe(settledText);

    await act(async () => {
      registry.set(atomC, AsyncResult.failure(Cause.fail(new Error("active-root-failure"))));
    });
    expect(statusNode()?.textContent).toBe(failedText);

    // Hiding status removes the status label and releases active subscriptions cleanly.
    await screen.rerender(
      <RegistryContext.Provider value={registry}>
        <TaskFamilyState roots={[rootB, rootC]} empty showStatus={false} />
      </RegistryContext.Provider>,
    );
    expect(activeSubscriptions).toBe(0);
    expect(statusNode()).toBeNull();
  });
});
