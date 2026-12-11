import {
  EMPTY_ENVIRONMENT_THREAD_STATE,
  type EnvironmentThreadState,
} from "@t3tools/client-runtime/state/threads";
import {
  EnvironmentId,
  MessageId,
  RunId,
  ThreadId,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import { makeThreadProjectionFixture } from "../test-fixtures";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import { createRunningThreadKeepAliveAtom, MAX_BACKGROUND_RUNNING_KEEP_ALIVE } from "./threads";

const LOCAL = EnvironmentId.make("local");
const REMOTE = EnvironmentId.make("remote");

type Status = "running" | "starting" | "preparing" | "queued" | "waiting" | "idle";
type ShellFixture = Pick<OrchestrationV2ThreadShell, "id" | "status"> &
  Partial<
    Pick<
      OrchestrationV2ThreadShell,
      | "lineage"
      | "delegatedFrom"
      | "activityRunStartedAt"
      | "latestRunStartedAt"
      | "latestRunRequestedAt"
      | "createdAt"
    >
  >;

function shell(
  id: string,
  status: Status | null,
  overrides: Omit<ShellFixture, "id" | "status"> = {},
): ShellFixture {
  return { id: ThreadId.make(id), status: status ?? "idle", ...overrides };
}
function detail(id: string, status: Status, overrides: Partial<EnvironmentThreadState> = {}) {
  const projection = makeThreadProjectionFixture();
  const threadId = ThreadId.make(id);
  const thread = {
    ...projection,
    thread: { ...projection.thread, id: threadId },
    runs:
      status === "idle"
        ? []
        : [
            {
              id: RunId.make(`run-${id}`),
              threadId,
              ordinal: 1,
              providerInstanceId: projection.thread.providerInstanceId,
              modelSelection: projection.thread.modelSelection,
              providerThreadId: null,
              userMessageId: MessageId.make(`message-${id}`),
              rootNodeId: null,
              activeAttemptId: null,
              status,
              requestedAt: projection.updatedAt,
              startedAt: null,
              completedAt: null,
              checkpointId: null,
              contextHandoffId: null,
            },
          ],
  };
  return AsyncResult.success<EnvironmentThreadState>({
    ...EMPTY_ENVIRONMENT_THREAD_STATE,
    status: "live",
    data: Option.some(thread),
    ...overrides,
  });
}

function makeHarness() {
  const tasks: Array<() => void> = [];
  const registry = AtomRegistry.make({
    scheduleTask: (task) => {
      tasks.push(task);
      return () => {};
    },
  });
  const flush = () => {
    for (let task = tasks.shift(); task !== undefined; task = tasks.shift()) task();
  };
  const environmentIds = Atom.make<ReadonlyArray<EnvironmentId>>([LOCAL, REMOTE]).pipe(
    Atom.keepAlive,
  );
  const threads = Atom.family((_environmentId: EnvironmentId) =>
    Atom.make<ReadonlyArray<ReturnType<typeof shell>>>([]).pipe(Atom.keepAlive),
  );
  const keys = new Set<string>();
  const states = Atom.family((_key: string) =>
    Atom.make<AsyncResult.AsyncResult<EnvironmentThreadState>>(
      AsyncResult.success(EMPTY_ENVIRONMENT_THREAD_STATE),
    ),
  );
  const stateAtom = (environmentId: EnvironmentId, threadId: string) => {
    const key = `${environmentId}:${threadId}`;
    keys.add(key);
    return states(key);
  };
  const keepAlive = createRunningThreadKeepAliveAtom({
    environmentIdsAtom: environmentIds,
    threadsAtom: threads,
    stateAtom,
  });
  registry.mount(keepAlive);
  return {
    registry,
    environmentIds,
    threads,
    stateAtom,
    keepAlive,
    openStreams: () => {
      flush();
      return [...keys].filter((key) => registry.getNodes().has(states(key))).toSorted();
    },
  };
}

describe("createRunningThreadKeepAliveAtom", () => {
  it("keeps running threads open across shell updates and thread view visits", () => {
    const h = makeHarness();
    h.registry.set(h.threads(LOCAL), [shell("a", "running"), shell("b", "idle"), shell("c", null)]);
    h.registry.set(h.threads(REMOTE), [shell("d", "starting")]);
    expect(h.openStreams()).toEqual(["local:a", "remote:d"]);

    const live = detail("a", "running");
    h.registry.set(h.stateAtom(LOCAL, "a"), live);
    h.registry.mount(h.stateAtom(LOCAL, "a"))();

    const kept = h.registry.get(h.keepAlive);
    h.registry.set(h.threads(LOCAL), [shell("a", "running"), shell("b", "idle")]);
    expect(h.registry.get(h.keepAlive)).toBe(kept);
    expect(h.openStreams()).toEqual(["local:a", "remote:d"]);
    expect(h.registry.get(h.stateAtom(LOCAL, "a"))).toBe(live);
  });

  it("holds a stopped thread until its own stream is live and shows the stop", () => {
    const h = makeHarness();
    h.registry.set(h.threads(LOCAL), [
      shell("a", "running"),
      shell("b", "running"),
      shell("c", "running"),
    ]);
    h.registry.set(h.stateAtom(LOCAL, "a"), detail("a", "running"));
    h.registry.set(
      h.stateAtom(LOCAL, "c"),
      detail("c", "running", { status: "cached", error: Option.some("Could not sync.") }),
    );

    h.registry.set(h.threads(LOCAL), [shell("a", "idle"), shell("b", "idle"), shell("c", "idle")]);
    expect(h.openStreams()).toEqual(["local:a", "local:b"]);

    h.registry.set(h.stateAtom(LOCAL, "a"), detail("a", "idle"));
    h.registry.set(h.stateAtom(LOCAL, "b"), detail("b", "idle", { status: "synchronizing" }));
    expect(h.openStreams()).toEqual(["local:b"]);
    h.registry.set(h.stateAtom(LOCAL, "b"), detail("b", "idle"));
    expect(h.openStreams()).toEqual([]);
  });

  it("follows environments that connect and go away", () => {
    const h = makeHarness();
    h.registry.set(h.environmentIds, [LOCAL]);
    h.registry.set(h.threads(REMOTE), [shell("d", "running")]);
    expect(h.openStreams()).toEqual([]);

    h.registry.set(h.environmentIds, [LOCAL, REMOTE]);
    expect(h.openStreams()).toEqual(["remote:d"]);

    h.registry.set(h.stateAtom(REMOTE, "d"), detail("d", "running"));
    h.registry.set(h.threads(REMOTE), [shell("d", "idle")]);
    expect(h.openStreams()).toEqual(["remote:d"]);
    h.registry.set(h.environmentIds, [LOCAL]);
    expect(h.openStreams()).toEqual([]);
  });

  it("skips delegated and subagent child threads while keeping user forks", () => {
    const h = makeHarness();
    const rootId = ThreadId.make("root");
    h.registry.set(h.threads(LOCAL), [
      shell("root", "running", {
        lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: rootId },
      }),
      shell("forked", "running", {
        lineage: { parentThreadId: rootId, relationshipToParent: "fork", rootThreadId: rootId },
      }),
      shell("subagent", "running", {
        lineage: { parentThreadId: rootId, relationshipToParent: "subagent", rootThreadId: rootId },
      }),
      shell("side-chat", "running", {
        lineage: {
          parentThreadId: rootId,
          relationshipToParent: null,
          rootThreadId: rootId,
          sideChat: true,
        },
      }),
      shell("workflow-step", "running", {
        lineage: {
          parentThreadId: null,
          relationshipToParent: null,
          rootThreadId: ThreadId.make("workflow-step"),
          workflowStep: true,
        },
      }),
      shell("delegated-remote", "running", {
        lineage: {
          parentThreadId: null,
          relationshipToParent: null,
          rootThreadId: ThreadId.make("delegated-remote"),
        },
        delegatedFrom: {
          environmentId: REMOTE,
          threadId: ThreadId.make("parent-on-remote"),
          title: "Parent",
        },
      }),
    ]);

    expect(h.openStreams()).toEqual(["local:forked", "local:root"]);
  });

  it("caps mounted top-level running threads to MAX_BACKGROUND_RUNNING_KEEP_ALIVE most recent across hosts", () => {
    const h = makeHarness();
    expect(MAX_BACKGROUND_RUNNING_KEEP_ALIVE).toBe(6);

    h.registry.set(h.threads(LOCAL), [
      shell("l1", "running", { activityRunStartedAt: DateTime.makeUnsafe(1_000) }),
      shell("l2", "running", { activityRunStartedAt: DateTime.makeUnsafe(3_000) }),
      shell("l3", "running", { activityRunStartedAt: DateTime.makeUnsafe(5_000) }),
      shell("l4", "running", { activityRunStartedAt: DateTime.makeUnsafe(7_000) }),
      shell("l-child", "running", {
        activityRunStartedAt: DateTime.makeUnsafe(99_000),
        lineage: {
          parentThreadId: ThreadId.make("l4"),
          relationshipToParent: "subagent",
          rootThreadId: ThreadId.make("l4"),
        },
      }),
    ]);
    h.registry.set(h.threads(REMOTE), [
      shell("r1", "running", { activityRunStartedAt: DateTime.makeUnsafe(2_000) }),
      shell("r2", "running", { activityRunStartedAt: DateTime.makeUnsafe(4_000) }),
      shell("r3", "running", { activityRunStartedAt: DateTime.makeUnsafe(6_000) }),
      shell("r4", "running", { activityRunStartedAt: DateTime.makeUnsafe(8_000) }),
    ]);

    expect(h.openStreams()).toEqual([
      "local:l2",
      "local:l3",
      "local:l4",
      "remote:r2",
      "remote:r3",
      "remote:r4",
    ]);

    // When a new running thread arrives, draining stopped threads cannot push total mounts over the cap.
    h.registry.set(h.stateAtom(LOCAL, "l2"), detail("l2", "running"));
    h.registry.set(h.threads(LOCAL), [
      shell("l2", "idle", { activityRunStartedAt: DateTime.makeUnsafe(3_000) }),
      shell("l3", "running", { activityRunStartedAt: DateTime.makeUnsafe(5_000) }),
      shell("l4", "running", { activityRunStartedAt: DateTime.makeUnsafe(7_000) }),
      shell("l5", "running", { activityRunStartedAt: DateTime.makeUnsafe(9_000) }),
    ]);
    expect(h.openStreams()).toEqual([
      "local:l3",
      "local:l4",
      "local:l5",
      "remote:r2",
      "remote:r3",
      "remote:r4",
    ]);
  });
});
