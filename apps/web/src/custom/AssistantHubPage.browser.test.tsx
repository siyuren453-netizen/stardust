import { use } from "react";
import { AssistantWorkspaceContext } from "./assistantWorkspaceContext";
import { RegistryContext } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2ThreadFamily,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { act, render } from "../../test/render";

type FamilyResult = AsyncResult.AsyncResult<OrchestrationV2ThreadFamily, Error>;

const EMPTY_FAMILY: OrchestrationV2ThreadFamily = { snapshotSequence: 1, threads: [] };

const mockFamilyAtoms = vi.hoisted(
  () => new Map<string, Atom.Writable<FamilyResult, FamilyResult>>(),
);
const mountSpy = vi.hoisted(() => vi.fn());

vi.mock("../components/ThreadRouteView", () => ({
  ThreadRouteView: ({
    assistantConversation,
  }: {
    assistantConversation: {
      header: React.ReactNode;
      commands?: React.ReactNode;
      responseFooter?: React.ReactNode;
    };
  }) => (
    <>
      {assistantConversation.header}
      {assistantConversation.commands}
      {assistantConversation.responseFooter}
      {use(AssistantWorkspaceContext)?.liveToggle}
    </>
  ),
  useOpenThreadFamily: (ref: unknown) => {
    mountSpy(ref);
  },
}));

vi.mock("../state/entities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/entities")>()),
  useProjects: () => [
    {
      id: ProjectId.make("release"),
      environmentId: EnvironmentId.make("remote"),
      title: "Release",
    },
    { id: ProjectId.make("build"), environmentId: EnvironmentId.make("env-local"), title: "Build" },
  ],
}));

vi.mock("./ThreadSwarmBoardDrawer", () => ({ ThreadSwarmBoardDrawer: () => null }));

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
import { AssistantSecondaryNav } from "../components/shell/secondary/AssistantSecondaryNav";
import { AssistantConversation } from "./AssistantConversation";
import { useComposerDraftStore } from "../composerDraftStore";
import { createAssistantPreset } from "./assistantHub.logic";

function getFamilyAtom(environmentId: EnvironmentId, threadId: ThreadId) {
  const key = `${environmentId}:${threadId}`;
  let atom = mockFamilyAtoms.get(key);
  if (!atom) {
    atom = Atom.make<FamilyResult>(AsyncResult.initial(true)).pipe(Atom.keepAlive);
    mockFamilyAtoms.set(key, atom);
  }
  return atom;
}

it("loads older assistant conversations when opening history and keeps a selected conversation available", async () => {
  mockFamilyAtoms.clear();
  mountSpy.mockClear();
  const environmentId = EnvironmentId.make("env-local");
  const id = ThreadId.make("writer");
  const assistant = {
    environmentId,
    id,
    title: "Writer",
    createdAt: "2026-11-28T10:00:00.000Z",
    modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "demo" },
    assistantProfile: createAssistantPreset("writing", "en").profile,
  } as unknown as EnvironmentThreadShell;
  const older = {
    ...assistant,
    id: ThreadId.make("older"),
    title: "Older conversation",
    createdAt: "2026-11-27T10:00:00.000Z",
  };
  const registry = AtomRegistry.make();
  const onSelect = vi.fn();
  const show = (history: ReadonlyArray<EnvironmentThreadShell>, selectedId?: string) => (
    <RegistryContext.Provider value={registry}>
      <AssistantConversation
        assistant={assistant}
        history={history}
        selectedId={selectedId}
        isDefault={false}
        supported
        canOperate
        onSelect={onSelect}
      />
    </RegistryContext.Provider>
  );

  await using screen = await render(show([assistant]));
  const full = screen.getByRole("link", { name: "Full conversation" });
  await expect.element(full).toHaveAttribute("href", "/env-local/writer");
  await expect
    .element(screen.getByRole("link", { name: "Bot Home" }))
    .toHaveAttribute("href", "/env-local/writer#bot-home");
  expect(mountSpy).not.toHaveBeenCalledWith(scopeThreadRef(environmentId, id));
  expect(mockFamilyAtoms.size).toBe(0);

  await screen.getByRole("button", { name: "Assistant options" }).click();
  await expect.element(page.getByText("Loading conversations…")).toBeVisible();
  expect(mountSpy).toHaveBeenCalledWith(scopeThreadRef(environmentId, id));

  await act(async () =>
    registry.set(getFamilyAtom(environmentId, id), AsyncResult.success(EMPTY_FAMILY)),
  );
  const middle = Array.from({ length: 24 }, (_, index) => ({
    ...assistant,
    id: ThreadId.make(`middle-${index}`),
    title: `Conversation ${index}`,
  }));
  await screen.rerender(show([assistant, ...middle, older]));
  await expect
    .element(page.getByRole("button", { name: /Older conversation/ }))
    .not.toBeInTheDocument();
  const list = page
    .getByText("First conversation", { exact: true })
    .element()
    .closest(".overflow-y-auto")!;
  list.scrollTop = list.scrollHeight;
  await page.getByRole("button", { name: /Older conversation/ }).click();
  expect(onSelect).toHaveBeenCalledWith(older.id);
  await expect.element(page.getByText("Conversation history")).not.toBeInTheDocument();

  mountSpy.mockClear();
  await screen.rerender(show([assistant, older], older.id));
  await expect.element(full).toHaveAttribute("href", "/env-local/older");
  expect(mountSpy).toHaveBeenCalledWith(scopeThreadRef(environmentId, id));
});

it("shows cross-project blockers in the butler conversation and fills a draft from a quick instruction", async () => {
  const environmentId = EnvironmentId.make("env-local");
  const id = ThreadId.make("butler");
  const assistant = {
    environmentId,
    id,
    title: "Butler",
    createdAt: "2026-11-28T10:00:00.000Z",
    updatedAt: "2026-11-28T10:00:00.000Z",
    modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "demo" },
    assistantProfile: createAssistantPreset("butler", "en").profile,
  } as unknown as EnvironmentThreadShell;
  const approval = {
    ...assistant,
    title: "Release review",
    id: ThreadId.make("release-review"),
    environmentId: EnvironmentId.make("remote"),
    projectId: ProjectId.make("release"),
    hasPendingApprovals: true,
  };
  const failure = {
    ...assistant,
    title: "Build failed",
    id: ThreadId.make("build-failed"),
    projectId: ProjectId.make("build"),
    runtime: { status: "failed" },
  } as EnvironmentThreadShell;
  const registry = AtomRegistry.make();
  const show = (situationThreads: readonly EnvironmentThreadShell[]) => (
    <RegistryContext.Provider value={registry}>
      <AssistantConversation
        assistant={assistant}
        history={[assistant]}
        isDefault
        supported
        canOperate
        situationThreads={situationThreads}
        onSelect={vi.fn()}
      />
    </RegistryContext.Provider>
  );

  const ref = scopeThreadRef(environmentId, id);
  const store = useComposerDraftStore.getState();
  store.setPrompt(ref, "My existing draft");
  try {
    await using screen = await render(show([approval, failure]));
    const topBar = screen.container.querySelector("[data-page-top-bar]")!;
    expect(topBar).not.toBeNull();
    const situation = screen.getByRole("group", { name: "Cross-project status" });
    expect(topBar.contains(situation.element())).toBe(true);
    expect(topBar.textContent).not.toContain("Coordinator");
    await expect.element(situation.getByText(/1 approvals/)).toBeVisible();
    await expect.element(situation.getByText(/1 errors/)).toBeVisible();
    await expect
      .element(situation.getByRole("link", { name: "Overview" }))
      .toHaveAttribute("href", "/overview");

    await screen.rerender(show([approval]));
    await expect.element(situation.getByText(/1 errors/)).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Include live situation" }).click();
    await screen.getByRole("button", { name: "Templates" }).click();
    await page.getByRole("button", { name: "Summarize cross-project progress" }).click();
    expect(store.getComposerDraft(ref)?.prompt).toMatch(/^My existing draft[\s\S]*Release review/);
  } finally {
    store.setPrompt(ref, "");
  }
});

it("only shows active delegated tasks in the butler footer and hides the card once all tasks finish", async () => {
  const environmentId = EnvironmentId.make("env-local");
  const butlerId = ThreadId.make("butler");
  const butler = {
    environmentId,
    id: butlerId,
    title: "Butler",
    createdAt: "2026-11-28T10:00:00.000Z",
    updatedAt: "2026-11-28T10:00:00.000Z",
    modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "demo" },
    assistantProfile: createAssistantPreset("butler", "en").profile,
  } as unknown as EnvironmentThreadShell;
  const makeTask = (
    id: string,
    title: string,
    overrides: Record<string, unknown>,
  ): { thread: EnvironmentThreadShell; assistant: EnvironmentThreadShell } => ({
    assistant: butler,
    thread: {
      ...butler,
      id: ThreadId.make(id),
      title,
      assistantProfile: undefined,
      lineage: {
        parentThreadId: butlerId,
        rootThreadId: butlerId,
        relationshipToParent: "subagent",
      },
      ...overrides,
    } as unknown as EnvironmentThreadShell,
  });

  const completedTask = makeTask("done-1", "Completed audit", {
    latestRun: { status: "completed" },
  });
  const runningTask = makeTask("run-1", "Running investigation", {
    runtime: { status: "running" },
  });
  const waitingTask = makeTask("wait-1", "Waiting approval", {
    lineage: { parentThreadId: null, rootThreadId: null, relationshipToParent: null },
    delegatedFrom: scopeThreadRef(environmentId, butlerId),
    hasPendingApprovals: true,
  });
  const failedTask = makeTask("err-1", "Failed check", {
    runtime: { status: "failed" },
  });
  const otherConversationTask = makeTask("other-1", "Other conversation task", {
    lineage: {
      parentThreadId: ThreadId.make("other-conv"),
      rootThreadId: ThreadId.make("other-conv"),
      relationshipToParent: "subagent",
    },
    runtime: { status: "running" },
  });

  const registry = AtomRegistry.make();
  const show = (
    delegatedTasks: readonly {
      thread: EnvironmentThreadShell;
      assistant: EnvironmentThreadShell;
    }[],
  ) => (
    <RegistryContext.Provider value={registry}>
      <AssistantConversation
        assistant={butler}
        history={[butler]}
        isDefault
        supported
        canOperate
        delegatedTasks={delegatedTasks}
        onSelect={vi.fn()}
      />
    </RegistryContext.Provider>
  );

  await using screen = await render(show([completedTask]));
  expect(screen.container.textContent).not.toContain("tasks delegated");
  expect(screen.container.textContent).not.toContain("Completed audit");

  await screen.rerender(
    show([completedTask, runningTask, waitingTask, failedTask, otherConversationTask]),
  );
  await expect.element(screen.getByText("3 tasks delegated")).toBeVisible();
  await expect.element(screen.getByText("1 running · 1 waiting · 1 failed")).toBeVisible();
  await expect.element(screen.getByText("Running investigation")).toBeVisible();
  await expect.element(screen.getByText("Waiting approval")).toBeVisible();
  await expect.element(screen.getByText("Failed check")).toBeVisible();
  expect(screen.container.textContent).not.toContain("Completed audit");
  expect(screen.container.textContent).not.toContain("Other conversation task");

  await screen.rerender(
    show([
      completedTask,
      makeTask("run-1", "Running investigation", { latestRun: { status: "completed" } }),
      makeTask("wait-1", "Waiting approval", {
        lineage: { parentThreadId: null, rootThreadId: null, relationshipToParent: null },
        delegatedFrom: scopeThreadRef(environmentId, butlerId),
        latestRun: { status: "completed" },
      }),
      makeTask("err-1", "Failed check", { latestRun: { status: "completed" } }),
    ]),
  );
  expect(screen.container.textContent).not.toContain("tasks delegated");
  expect(screen.container.textContent).not.toContain("Running investigation");
});

it("exposes group chat rooms and delegated tasks once in the top filter bar without bottom duplicates", async () => {
  await using screen = await render(<AssistantSecondaryNav />, { router: "/bots" });
  const roomLinks = screen.container.querySelectorAll('a[href="/rooms"]');
  expect(roomLinks).toHaveLength(1);
  await expect
    .element(screen.getByRole("link", { name: "Group chat rooms" }))
    .toHaveAttribute("href", "/rooms");
  expect(screen.container.textContent).not.toContain("Delegated tasks");
  await screen.getByRole("button", { name: "Tasks filter" }).click();
  await expect
    .element(screen.getByRole("button", { name: "Tasks filter", pressed: true }))
    .toBeVisible();
});

it("keeps search available across assistant filters and clears it without losing keyboard focus", async () => {
  await using screen = await render(<AssistantSecondaryNav />, { router: "/bots" });
  const search = screen.getByRole("searchbox", { name: "Search assistants and tasks" });
  await search.fill("review");
  await screen.getByRole("button", { name: "Tasks filter" }).click();
  await expect.element(search).toHaveValue("review");
  await screen.getByRole("button", { name: "Clear search" }).click();
  await expect.element(search).toHaveFocus();
  await expect.element(search).toHaveValue("");
  await search.fill("草稿");
  const composing = new KeyboardEvent("keydown", {
    key: "Escape",
    isComposing: true,
    bubbles: true,
  });
  await act(() => search.element().dispatchEvent(composing));
  await expect.element(search).toHaveValue("草稿");
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveValue("");
  await expect.element(search).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).not.toHaveFocus();
});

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
