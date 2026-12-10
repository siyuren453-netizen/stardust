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
import { act, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

const { mocks } = vi.hoisted(() => ({
  mocks: {
    nowMs: Date.parse("2026-12-05T08:01:30.000Z"),
    openLinkedThread: vi.fn(),
    openLinkedRead: vi.fn(),
    interruptTurn: vi.fn(async () => ({ _tag: "Success" as const, value: undefined })),
    stopWorkflow: vi.fn(async () => ({ _tag: "Success" as const, value: undefined })),
    alert: vi.fn(),
  },
}));

vi.mock("react-native", () => ({
  Keyboard: { dismiss: vi.fn() },
  StyleSheet: { hairlineWidth: 1 },
  View: ({
    children,
    testID,
    accessibilityLabel,
    style,
  }: {
    children?: ReactNode;
    testID?: string;
    accessibilityLabel?: string;
    style?: { readonly borderColor?: string };
  }) => (
    <div
      data-testid={testID}
      aria-label={accessibilityLabel}
      data-border-color={style?.borderColor}
    >
      {children}
    </div>
  ),
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
    disabled,
    testID,
    accessibilityLabel,
    style,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    disabled?: boolean;
    testID?: string;
    accessibilityLabel?: string;
    style?: (state: { pressed: boolean }) => React.CSSProperties;
  }) => (
    <button
      type="button"
      data-testid={testID}
      aria-label={accessibilityLabel}
      style={style?.({ pressed: false })}
      disabled={disabled}
      onClick={onPress}
    >
      {children}
    </button>
  ),
}));

vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn(async () => undefined),
}));

vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => true,
}));

vi.mock("../../components/ProviderIcon", () => ({
  ProviderIcon: ({ provider }: { provider?: string | null }) => (
    <span data-provider-icon={provider ?? ""} />
  ),
  ProviderInstanceIcon: ({ provider }: { provider?: string | null }) => (
    <span data-provider-icon={provider ?? ""} />
  ),
  resolveAgentProductName: ({
    provider,
    displayName,
  }: {
    provider?: string | null;
    displayName?: string | null;
  }) =>
    provider === "claudeAgent"
      ? "Claude"
      : provider === "codex"
        ? "Codex"
        : (displayName ?? "Codex"),
}));

vi.mock("../../components/ui/NeutralStatusMark", () => ({
  NeutralStatusMark: ({ kind }: { kind: string }) => <span data-status-mark={kind} />,
}));

vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <span data-symbol={name} />,
}));

vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

vi.mock("../../components/ui/Dialog", () => ({
  alert: (...args: unknown[]) => mocks.alert(...args),
}));

vi.mock("../../state/entities", () => ({
  useServerConfigs: () => new Map(),
  useThreadRelationshipShells: () => [],
}));

vi.mock("../../state/linkedThread", () => ({
  useLinkedThreadReach: () => ({
    ownConnection: () => undefined,
    isLinked: () => false,
  }),
}));

vi.mock("../../state/orchestration", () => ({
  orchestrationEnvironment: {
    stopWorkflow: {
      permissionAtom: () => ({ value: true }),
    },
  },
}));

vi.mock("../../state/threads", () => ({
  threadEnvironment: {
    interruptTurn: "interruptTurn",
  },
}));

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: unknown) =>
    command === "interruptTurn" ? mocks.interruptTurn : mocks.stopWorkflow,
}));

vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    themeId: "default",
    themeAppearance: "dark",
    themeVariables: {
      "--color-card": "#232731",
      "--color-warning-foreground": "#F2B84B",
      "--color-danger-foreground": "#F06464",
      "--color-foreground-muted": "#9AA0AB",
    },
  }),
}));

vi.mock("./use-visible-second-clock", () => ({
  useVisibleSecondClock: () => mocks.nowMs,
}));

vi.mock("./useOpenLinkedThread", () => ({
  useOpenLinkedThread: () => mocks.openLinkedThread,
  useOpenLinkedThreadRead: () => mocks.openLinkedRead,
}));

import {
  ThreadSubagentsBar,
  ThreadSubagentRowCard,
  useThreadSubagentsController,
} from "./ThreadSubagentsBar";

const ENV_ID = EnvironmentId.make("env-local");
const THREAD_ID = ThreadId.make("thread-parent");

const PROVIDERS: ReadonlyArray<ServerProvider> = [
  {
    instanceId: ProviderInstanceId.make("antigravity"),
    driver: ProviderDriverKind.make("antigravity"),
    displayName: "Antigravity",
    enabled: true,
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
    enabled: true,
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
    prompt: "Check mobile thread layout",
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

function Harness(props: {
  readonly subagents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly runs: ReadonlyArray<ReturnType<typeof makeRun>>;
  readonly childShells?: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly canOperateThread?: boolean;
  readonly depthBySubagentId?: ReadonlyMap<string, number>;
  readonly boostSubagentIds?: ReadonlySet<string>;
}) {
  const controller = useThreadSubagentsController({
    environmentId: ENV_ID,
    threadId: THREAD_ID,
    subagents: props.subagents,
    runs: props.runs,
    childShells: props.childShells ?? [],
    providers: PROVIDERS,
    canOperateThread: props.canOperateThread ?? true,
  });
  const [sheetOpen, setSheetOpen] = useState(false);
  return (
    <>
      <ThreadSubagentsBar
        appearance="dark"
        rows={controller.inlineRows}
        onOpenAgents={() => setSheetOpen(true)}
      />
      {sheetOpen && controller.inlineRows.length > 0 ? (
        <div role="dialog">
          {controller.allRows.map((row) => (
            <ThreadSubagentRowCard
              key={row.id}
              row={row}
              appearance="dark"
              depth={props.depthBySubagentId?.get(String(row.subagentId)) ?? 1}
              isBoost={props.boostSubagentIds?.has(String(row.subagentId)) ?? false}
              canOpen={controller.resolveRowTarget(row) !== null}
              onOpen={() => controller.openRow(row)}
              onStop={(target) => void controller.stopRow(target)}
              isStopping={controller.isRowStopping(row)}
            />
          ))}
        </div>
      ) : null}
    </>
  );
}

describe("ThreadSubagentsBar (mobile)", () => {
  it("renders two running subagents with model, effort, status, elapsed time, activity, open and stop", async () => {
    mocks.openLinkedThread.mockReset();
    mocks.interruptTurn.mockClear();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

    const childA = ThreadId.make("child-a");
    const childB = ThreadId.make("child-b");
    const subagents: ReadonlyArray<OrchestrationV2Subagent> = [
      makeSubagent({
        id: "a",
        title: "排查底部遮挡",
        childThreadId: childA,
        status: "running",
        progress: "正在读 ThreadDetailScreen.tsx",
      }),
      makeSubagent({
        id: "b",
        title: "运行单元测试",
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
    const shells: ReadonlyArray<OrchestrationV2ThreadShell> = [
      makeShell(childA, { title: "排查底部遮挡" }),
      makeShell(childB, {
        title: "运行单元测试",
        providerInstanceId: ProviderInstanceId.make("codex"),
        pendingRuntimeRequest: {
          id: RuntimeRequestId.make("req-approval"),
          kind: "command",
          createdAt: DateTime.makeUnsafe("2026-12-05T08:01:00.000Z"),
        },
      }),
    ];

    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(() => {
        root.render(
          <Harness
            subagents={subagents}
            runs={[makeRun("run-1", 1, "running")]}
            childShells={shells}
          />,
        );
      });

      expect(container.querySelectorAll('[data-testid^="thread-subagent-row-"]')).toHaveLength(0);
      const toggle = container.querySelector<HTMLButtonElement>(
        '[data-testid="thread-subagents-bar"]',
      );
      expect(toggle).not.toBeNull();
      expect(toggle?.textContent).toContain("Subagents 2 · 1 running");

      await act(() => {
        toggle!.click();
      });
      expect(container.querySelector('[role="dialog"]')).not.toBeNull();

      const rows = container.querySelectorAll('[data-testid^="thread-subagent-row-"]');
      expect(rows).toHaveLength(2);
      expect(container.querySelectorAll('[data-border-color="#232731"]').length).toBeGreaterThan(0);
      expect(container.textContent).toContain("排查底部遮挡");
      expect(container.textContent).toContain("Gemini 4 Neon · Extra High");
      expect(container.textContent).toContain("正在读 ThreadDetailScreen.tsx");
      expect(container.textContent).toContain("Running");
      expect(container.textContent).toContain("1m 30s");

      expect(container.textContent).toContain("运行单元测试");
      expect(container.textContent).toContain("GPT 6.2 Sol · High");
      expect(container.textContent).toContain("Needs you");
      expect(container.textContent).toContain("Waiting for your approval");

      const stopButton = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Stop 排查底部遮挡"]',
      );
      expect(stopButton).not.toBeNull();
      await act(async () => {
        stopButton!.click();
      });
      expect(mocks.interruptTurn).toHaveBeenCalledTimes(1);
      expect(mocks.interruptTurn).toHaveBeenCalledWith({
        environmentId: ENV_ID,
        input: { threadId: THREAD_ID, subagentId: NodeId.make("a") },
      });
      expect(mocks.openLinkedThread).not.toHaveBeenCalled();

      const openButton = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Open 排查底部遮挡"]',
      );
      expect(openButton).not.toBeNull();
      await act(() => {
        openButton!.click();
      });
      expect(mocks.openLinkedThread).toHaveBeenCalledWith({
        environmentId: String(ENV_ID),
        threadId: String(childA),
      });
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it("fills the row with the active title and running count, and opens all subagents on tap", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const subagents = Array.from({ length: 6 }, (_, index) =>
      makeSubagent({
        id: `worker-${index + 1}`,
        title: `并行检查会话顶部、输入工具栏和排队消息操作 ${index + 1}`,
        startedAt: DateTime.makeUnsafe(`2026-12-05T08:0${index}:00.000Z`),
      }),
    );

    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(() => {
        root.render(<Harness subagents={subagents} runs={[makeRun("run-1", 1, "running")]} />);
      });

      expect(container.querySelectorAll('[data-testid^="thread-subagent-row-"]')).toHaveLength(0);
      const toggle = container.querySelector<HTMLButtonElement>(
        '[data-testid="thread-subagents-bar"]',
      );
      expect(toggle).not.toBeNull();
      expect(toggle?.textContent).toContain("Subagents 6 · 6 running");
      expect(toggle?.textContent).toContain("并行检查会话顶部、输入工具栏和排队消息操作");
      expect(toggle?.textContent).not.toContain("Main session");
      expect(toggle?.style.alignSelf).toBe("stretch");
      expect(container.querySelectorAll("button")).toHaveLength(1);

      await act(() => {
        toggle!.click();
      });
      expect(container.querySelectorAll('[data-testid^="thread-subagent-row-"]')).toHaveLength(6);
      expect(container.textContent).toContain("并行检查会话顶部、输入工具栏和排队消息操作 6");
      expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it("renders nothing when empty and clears settled subagents once the next turn starts", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const childDone = ThreadId.make("child-done");
    const subagents: ReadonlyArray<OrchestrationV2Subagent> = [
      makeSubagent({
        id: "done",
        title: "核对翻译词条",
        childThreadId: childDone,
        status: "completed",
        result: null,
        completedAt: DateTime.makeUnsafe("2026-12-05T08:01:00.000Z"),
      }),
    ];
    const shells: ReadonlyArray<OrchestrationV2ThreadShell> = [
      makeShell(childDone, {
        status: "completed",
        latestVisibleMessage: {
          id: MessageId.make("m-done"),
          role: "assistant",
          text: "已核对 12 条中文文案",
          updatedAt: DateTime.makeUnsafe("2026-12-05T08:01:00.000Z"),
        },
      }),
    ];

    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(() => {
        root.render(<Harness subagents={[]} runs={[]} />);
      });
      expect(container.querySelector('[data-testid="thread-subagents-bar"]')).toBeNull();

      await act(() => {
        root.render(
          <Harness
            subagents={subagents}
            runs={[makeRun("run-1", 1, "completed")]}
            childShells={shells}
          />,
        );
      });
      expect(container.querySelector('[data-testid="thread-subagents-bar"]')).not.toBeNull();
      expect(container.textContent).toContain("Completed");
      const toggle = container.querySelector<HTMLButtonElement>(
        '[data-testid="thread-subagents-bar"]',
      );
      await act(() => {
        toggle!.click();
      });
      expect(container.textContent).toContain("已核对 12 条中文文案");

      await act(() => {
        root.render(
          <Harness
            subagents={subagents}
            runs={[makeRun("run-1", 1, "completed"), makeRun("run-2", 2, "running")]}
            childShells={shells}
          />,
        );
      });
      expect(container.querySelector('[data-testid="thread-subagents-bar"]')).toBeNull();
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it("renders L2 nesting badge and /boost marker for nested Boost subagents", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const subL1 = makeSubagent({
      id: "boost-l1",
      title: "/boost Planner",
      status: "running",
    });
    const subL2 = makeSubagent({
      id: "boost-l2",
      title: "Nested Verifier",
      status: "running",
    });
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(() => {
        root.render(
          <Harness
            subagents={[subL1, subL2]}
            runs={[makeRun("run-1", 1, "running")]}
            depthBySubagentId={
              new Map([
                ["boost-l1", 1],
                ["boost-l2", 2],
              ])
            }
            boostSubagentIds={new Set(["boost-l1", "boost-l2"])}
          />,
        );
      });
      expect(container.textContent).toContain("/boost");
      const toggle = container.querySelector<HTMLButtonElement>(
        '[data-testid="thread-subagents-bar"]',
      );
      await act(() => {
        toggle!.click();
      });
      expect(container.textContent).toContain("L2");
      expect(container.textContent).toContain("Nested Verifier");
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });
});
