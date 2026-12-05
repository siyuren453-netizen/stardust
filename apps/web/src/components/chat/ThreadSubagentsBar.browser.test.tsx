import "~/index.css";

import {
  EnvironmentId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  type OrchestrationV2Run,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadShell,
  type ServerProvider,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";
import { ThreadSubagentsBar } from "./ThreadSubagentsBar";
import type { ThreadSubagentRowModel } from "@t3tools/client-runtime/state/thread-subagent-rows";

const ENV_ID = EnvironmentId.make("env-local");
const THREAD_ID = ThreadId.make("thread-parent");

const PROVIDERS: ReadonlyArray<ServerProvider> = [
  {
    instanceId: ProviderInstanceId.make("antigravity"),
    driver: ProviderDriverKind.make("antigravity"),
    displayName: "Antigravity",
    models: [
      {
        slug: "gemini-4-neon",
        name: "Gemini 4 Neon",
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Thinking",
              type: "select",
              role: "reasoning",
              options: [
                { id: "high", label: "High" },
                { id: "xhigh", label: "Extra High" },
              ],
            },
          ],
        },
      },
    ],
  } as unknown as ServerProvider,
  {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    displayName: "Codex",
    models: [
      {
        slug: "gpt-6.2-sol",
        name: "GPT 6.2 Sol",
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select",
              role: "reasoning",
              options: [{ id: "high", label: "High" }],
            },
          ],
        },
      },
    ],
  } as unknown as ServerProvider,
];

function makeSubagent(
  overrides: Omit<Partial<OrchestrationV2Subagent>, "id"> & { readonly id: string },
): OrchestrationV2Subagent {
  const { id, ...rest } = overrides;
  return {
    id: NodeId.make(id),
    threadId: THREAD_ID,
    runId: RunId.make("run-1"),
    parentNodeId: NodeId.make("node-parent"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make("antigravity"),
    providerInstanceId: ProviderInstanceId.make("antigravity"),
    providerThreadId: null,
    childThreadId: ThreadId.make(`child-${id}`),
    nativeTaskRef: null,
    prompt: "Check layout",
    title: `子任务 ${id}`,
    model: "gemini-4-neon",
    modelSelection: {
      instanceId: ProviderInstanceId.make("antigravity"),
      model: "gemini-4-neon",
      options: [{ id: "reasoningEffort", value: "xhigh" }],
    },
    status: "running",
    result: null,
    startedAt: DateTime.makeUnsafe("2026-12-05T08:00:00.000Z"),
    completedAt: null,
    updatedAt: DateTime.makeUnsafe("2026-12-05T08:01:00.000Z"),
    ...rest,
  };
}

function makeShell(
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  return {
    id: ThreadId.make(id),
    projectId: ProjectId.make("proj-1"),
    title: "Child thread",
    providerInstanceId: ProviderInstanceId.make("antigravity"),
    modelSelection: {
      instanceId: ProviderInstanceId.make("antigravity"),
      model: "gemini-4-neon",
      options: [{ id: "reasoningEffort", value: "xhigh" }],
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    lineage: {
      parentThreadId: THREAD_ID,
      rootThreadId: THREAD_ID,
      relationshipToParent: "subagent",
    },
    forkedFrom: null,
    activeProviderThreadId: null,
    latestRunId: null,
    activeRunId: null,
    status: "running",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: DateTime.makeUnsafe("2026-12-05T08:00:00.000Z"),
    updatedAt: DateTime.makeUnsafe("2026-12-05T08:01:00.000Z"),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    ...overrides,
  } as unknown as OrchestrationV2ThreadShell;
}

function makeRun(id: string, ordinal: number, status: OrchestrationV2Run["status"]) {
  return {
    id: RunId.make(id),
    ordinal,
    status,
    startedAt: DateTime.makeUnsafe("2026-12-05T08:00:00.000Z"),
  };
}

describe("ThreadSubagentsBar", () => {
  it("renders two running subagents directly with model, thinking level, status, activity, click-to-open and stop", async () => {
    using _locale = testUiLocale("zh-CN");
    const onOpenThread = vi.fn();
    const onStopSubagent = vi.fn(async (_row: ThreadSubagentRowModel) => undefined);
    const childA = ThreadId.make("child-a");
    const childB = ThreadId.make("child-b");

    const subagents: ReadonlyArray<OrchestrationV2Subagent> = [
      makeSubagent({
        id: "a",
        title: "排查消息提示遮挡",
        childThreadId: childA,
        status: "running",
        progress: "正在读 ChatView.tsx",
      }),
      makeSubagent({
        id: "b",
        title: "执行回归测试",
        childThreadId: childB,
        driver: ProviderDriverKind.make("codex"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        model: "gpt-6.2-sol",
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-6.2-sol",
          options: [{ id: "reasoningEffort", value: "high" }],
        },
        status: "running",
      }),
    ];

    const childShells: ReadonlyArray<OrchestrationV2ThreadShell> = [
      makeShell(childA, { title: "排查消息提示遮挡" }),
      makeShell(childB, {
        title: "执行回归测试",
        providerInstanceId: ProviderInstanceId.make("codex"),
        pendingRuntimeRequest: {
          id: RuntimeRequestId.make("req-approval"),
          kind: "command",
          createdAt: DateTime.makeUnsafe("2026-12-05T08:01:00.000Z"),
        },
      }),
    ];

    await using screen = await render(
      <div className="w-[660px]">
        <ThreadSubagentsBar
          environmentId={ENV_ID}
          threadId={THREAD_ID}
          subagents={subagents}
          runs={[makeRun("run-1", 1, "running")]}
          providers={PROVIDERS}
          childShells={childShells}
          canOperateThread
          onOpenThread={onOpenThread}
          onStopSubagent={onStopSubagent}
        />
      </div>,
    );

    // Collapsed to a single compact summary bar by default so it does not block the chat.
    expect(screen.container.querySelectorAll("[data-thread-subagent-row]")).toHaveLength(0);
    const toggle = screen.container.querySelector<HTMLButtonElement>(
      "[data-thread-subagents-toggle]",
    )!;
    expect(toggle).not.toBeNull();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain("2 个子智能体");

    await toggle.click();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    const rows = screen.container.querySelectorAll("[data-thread-subagent-row]");
    expect(rows).toHaveLength(2);

    await expect.element(screen.getByText("排查消息提示遮挡")).toBeVisible();
    await expect.element(screen.getByText("Gemini 4 Neon · 超高")).toBeVisible();
    await expect.element(screen.getByText("正在读 ChatView.tsx")).toBeVisible();
    await expect.element(screen.getByText("运行中")).toBeVisible();

    await expect.element(screen.getByText("执行回归测试")).toBeVisible();
    await expect.element(screen.getByText("GPT 6.2 Sol · 高")).toBeVisible();
    await expect.element(screen.getByText("等你处理")).toBeVisible();

    // Stop button stops that row without triggering row navigation.
    await screen.getByRole("button", { name: "停止 排查消息提示遮挡" }).click();
    expect(onStopSubagent).toHaveBeenCalledTimes(1);
    expect(onStopSubagent.mock.calls[0]?.[0]?.id).toBe(NodeId.make("a"));
    expect(onOpenThread).not.toHaveBeenCalled();

    // Clicking the row opens its child thread.
    await screen.getByRole("button", { name: "进入 排查消息提示遮挡" }).click();
    expect(onOpenThread).toHaveBeenCalledWith(childA, undefined, "primary");

    // Narrow desktop width does not overflow horizontally.
    const bar = screen.container.querySelector<HTMLElement>("[data-thread-subagents-bar]")!;
    expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth + 1);
  });

  it("stays collapsed to one summary line by default and toggles all subagents on click", async () => {
    using _locale = testUiLocale("zh-CN");
    const subagents = Array.from({ length: 6 }, (_, index) =>
      makeSubagent({
        id: `worker-${index + 1}`,
        title: `并行检查 ${index + 1}`,
        startedAt: DateTime.makeUnsafe(`2026-12-05T08:0${index}:00.000Z`),
      }),
    );

    await using screen = await render(
      <ThreadSubagentsBar
        environmentId={ENV_ID}
        threadId={THREAD_ID}
        subagents={subagents}
        runs={[makeRun("run-1", 1, "running")]}
        providers={PROVIDERS}
        childShells={[]}
        onOpenThread={vi.fn()}
      />,
    );

    expect(screen.container.querySelectorAll("[data-thread-subagent-row]")).toHaveLength(0);
    const toggle = screen.container.querySelector<HTMLButtonElement>(
      "[data-thread-subagents-toggle]",
    )!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain("6 个子智能体");

    await toggle.click();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.container.querySelectorAll("[data-thread-subagent-row]")).toHaveLength(6);
    await expect.element(screen.getByText("并行检查 6")).toBeVisible();

    await toggle.click();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.container.querySelectorAll("[data-thread-subagent-row]")).toHaveLength(0);
  });

  it("shows finished subagents with their result until the next turn starts, and hides when empty", async () => {
    using _locale = testUiLocale("zh-CN");
    const childDone = ThreadId.make("child-done");
    const subagents: ReadonlyArray<OrchestrationV2Subagent> = [
      makeSubagent({
        id: "done",
        title: "核对翻译词条",
        childThreadId: childDone,
        status: "completed",
        result: null,
        completedAt: DateTime.makeUnsafe("2026-12-05T08:02:00.000Z"),
      }),
      makeSubagent({
        id: "failed",
        title: "运行类型检查",
        status: "failed",
        result: "发现 1 处类型不匹配",
        completedAt: DateTime.makeUnsafe("2026-12-05T08:02:10.000Z"),
      }),
    ];

    const shells: ReadonlyArray<OrchestrationV2ThreadShell> = [
      makeShell(childDone, {
        status: "completed",
        latestVisibleMessage: {
          id: MessageId.make("m-done"),
          role: "assistant",
          text: "已核对 12 条中文文案，全部通过",
          updatedAt: DateTime.makeUnsafe("2026-12-05T08:02:00.000Z"),
        },
      }),
    ];

    await using screen = await render(
      <ThreadSubagentsBar
        environmentId={ENV_ID}
        threadId={THREAD_ID}
        subagents={subagents}
        runs={[makeRun("run-1", 1, "completed")]}
        providers={PROVIDERS}
        childShells={shells}
        onOpenThread={vi.fn()}
      />,
    );

    const toggle = screen.container.querySelector<HTMLButtonElement>(
      "[data-thread-subagents-toggle]",
    )!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await toggle.click();

    await expect.element(screen.getByText("已完成")).toBeVisible();
    await expect.element(screen.getByText("已核对 12 条中文文案，全部通过")).toBeVisible();
    await expect.element(screen.getByText("失败")).toBeVisible();
    await expect.element(screen.getByText("发现 1 处类型不匹配")).toBeVisible();

    // Once turn 2 starts, finished subagents from turn 1 disappear.
    await screen.rerender(
      <ThreadSubagentsBar
        environmentId={ENV_ID}
        threadId={THREAD_ID}
        subagents={subagents}
        runs={[makeRun("run-1", 1, "completed"), makeRun("run-2", 2, "running")]}
        providers={PROVIDERS}
        childShells={shells}
        onOpenThread={vi.fn()}
      />,
    );
    expect(screen.container.querySelector("[data-thread-subagents-bar]")).toBeNull();

    // Renders nothing at all when there are no subagents.
    await screen.rerender(
      <ThreadSubagentsBar
        environmentId={ENV_ID}
        threadId={THREAD_ID}
        subagents={[]}
        runs={[]}
        providers={PROVIDERS}
        childShells={[]}
        onOpenThread={vi.fn()}
      />,
    );
    expect(screen.container.querySelector("[data-thread-subagents-bar]")).toBeNull();
  });
});
