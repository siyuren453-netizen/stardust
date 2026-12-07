import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../test/render";
import { testUiLocale } from "../../test/uiLocale";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { makeThreadFixture } from "../test-fixtures";
import type { Project } from "../types";
import { ActiveWaitsBar } from "./ActiveWaitsBar";
import { fetchWebCustomApi } from "./customHttpClient";
import type { ActivePeerWait } from "./peerDispatchClient";

vi.mock("../state/entities", { spy: true });

const mockHostState = vi.hoisted(() => ({
  hosts: [
    {
      environmentId: "wait-host" as EnvironmentId,
      label: "Wait Host",
    },
  ] as ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly label: string }>,
}));

vi.mock("./customHttpClient", () => ({ fetchWebCustomApi: vi.fn() }));
vi.mock("./multiHostEnvironments", () => ({
  useMultiHostEnvironments: () => {
    const targets = mockHostState.hosts.map((host, index) => ({
      environmentId: host.environmentId,
      label: host.label,
      isPrimary: index === 0,
      connected: true,
      presentation: null,
    }));
    return {
      targets,
      allTargets: targets,
      primaryEnvironmentId: targets[0]?.environmentId ?? null,
      isMultiHost: targets.length > 1,
      labelById: new Map(targets.map((target) => [target.environmentId, target.label])),
    };
  },
  useScopedMultiHostTargets: (targets: readonly { readonly environmentId: EnvironmentId }[]) => ({
    allowedTargets: targets,
    allowedIds: new Set(targets.map((target) => target.environmentId)),
  }),
}));

const API_BASE = "/api/custom/peer-dispatch";
const SERVER_NOW_MS = 400_000;

function waitItem(overrides: Partial<ActivePeerWait> = {}): ActivePeerWait {
  return {
    taskId: "task-1",
    roundId: "round-1",
    sourceThreadId: "thread-main",
    sourceTitle: "主会话",
    targetThreadId: "thread-backend",
    targetTitle: "后端会话",
    status: "waiting",
    depth: 1,
    maxDepth: 5,
    summary: "等待接口返回结果",
    createdAtMs: SERVER_NOW_MS - 15_000,
    updatedAtMs: SERVER_NOW_MS - 2_000,
    ...overrides,
  };
}

function setup(initialWaits: readonly ActivePeerWait[] = []) {
  let waits = initialWaits;
  let serverNowMs = SERVER_NOW_MS;
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
  const snapshot = () => ({
    waits,
    serverNowMs,
    updatedAt: new Date(serverNowMs).toISOString(),
  });
  const fetchApi = vi.mocked(fetchWebCustomApi);
  fetchApi.mockReset();
  fetchApi.mockImplementation(async (path, options) => {
    if (path === `${API_BASE}/waits`) return Response.json({ ok: true, ...snapshot() });
    if (path === `${API_BASE}/events`) {
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            stream = controller;
            controller.enqueue(
              new TextEncoder().encode(`event: snapshot\ndata: ${JSON.stringify(snapshot())}\n\n`),
            );
            options?.signal?.addEventListener("abort", () => controller.close(), { once: true });
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    }
    if (
      path.startsWith(`${API_BASE}/tasks/`) &&
      path.endsWith("/unwatch") &&
      options?.method === "POST"
    ) {
      const encodedTaskId = path.slice(`${API_BASE}/tasks/`.length, -"/unwatch".length);
      const taskId = decodeURIComponent(encodedTaskId);
      const before = waits.length;
      waits = waits.filter((entry) => entry.taskId !== taskId);
      serverNowMs += 1;
      return Response.json({ ok: true, removed: waits.length < before, ...snapshot() });
    }
    return new Response(null, { status: 404 });
  });
  return {
    fetchApi,
    sendWaits(nextWaits: readonly ActivePeerWait[]) {
      if (!stream) throw new Error("Peer waits stream is unavailable");
      waits = nextWaits;
      serverNowMs += 1;
      stream.enqueue(
        new TextEncoder().encode(`event: snapshot\ndata: ${JSON.stringify(snapshot())}\n\n`),
      );
    },
  };
}

describe("ActiveWaitsBar", () => {
  it("renders nothing when there are no active waits", async () => {
    const { sendWaits } = setup();
    await using screen = await render(<ActiveWaitsBar />);
    await act(() => sendWaits([]));
    expect(screen.container).toBeEmptyDOMElement();
  });

  it("displays multiple waits with source to target flow, hop badges, summaries, and SSE updates", async () => {
    using _locale = testUiLocale("zh-CN");
    using _now = vi.spyOn(Date, "now").mockReturnValue(10_000);
    const first = waitItem();
    const { sendWaits } = setup([first]);
    await using screen = await render(<ActiveWaitsBar />);
    await expect.element(screen.getByText("主会话 → 后端会话", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("1/5", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("等待接口返回结果", { exact: true })).toBeVisible();

    const second = waitItem({
      taskId: "task-2",
      roundId: "round-2",
      sourceThreadId: "thread-backend",
      sourceTitle: "后端会话",
      targetThreadId: "thread-db",
      targetTitle: "数据库排查",
      status: "waking",
      depth: 5,
      maxDepth: 5,
      summary: "汇总慢查询分析",
      createdAtMs: SERVER_NOW_MS - 75_000,
    });
    await act(() => sendWaits([{ ...first, status: "dispatched" }, second]));

    await expect.element(screen.getByRole("heading", { name: "等待中 · 2 项" })).toBeVisible();
    await expect.element(screen.getByText("后端会话 → 数据库排查", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("5/5", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("汇总慢查询分析", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("已派发 · 已等 15 秒", { exact: true })).toBeVisible();
    await expect
      .element(screen.getByText("唤醒中 · 已等 1 分 15 秒", { exact: true }))
      .toBeVisible();
  });

  it("pauses the 1s elapsed timer while hidden and catches up immediately when visible", async () => {
    using _locale = testUiLocale("zh-CN");
    const { sendWaits } = setup();
    await using screen = await render(<ActiveWaitsBar />);
    using _timers = fakeTimers();
    using hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    await act(() => sendWaits([waitItem()]));
    expect(screen.container.textContent).toContain("已等 15 秒");

    await act(() => vi.advanceTimersByTime(1_000));
    expect(screen.container.textContent).toContain("已等 16 秒");

    hidden.mockReturnValue(true);
    await act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(4_000);
    });
    expect(screen.container.textContent).toContain("已等 16 秒");

    hidden.mockReturnValue(false);
    await act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(screen.container.textContent).toContain("已等 20 秒");
  });

  it("cancels waits in one click via POST unwatch and hides the card once empty", async () => {
    using _locale = testUiLocale("zh-CN");
    const first = waitItem({ taskId: "task-1", summary: "检查数据库迁移" });
    const second = waitItem({
      taskId: "task-2",
      sourceTitle: "总控会话",
      targetTitle: "移动端联调",
      depth: 2,
      maxDepth: 5,
      summary: "同步测试包结果",
    });
    const { fetchApi } = setup([first, second]);
    await using screen = await render(<ActiveWaitsBar />);

    const firstSummary = screen.getByText("检查数据库迁移", { exact: true });
    const secondSummary = screen.getByText("同步测试包结果", { exact: true });
    await expect.element(firstSummary).toBeVisible();
    await expect.element(secondSummary).toBeVisible();

    const cancelButtons = screen.getByRole("button", { name: "取消等待" });
    await cancelButtons.first().click();
    await expect.element(firstSummary).not.toBeInTheDocument();
    await expect.element(secondSummary).toBeVisible();

    await screen.getByRole("button", { name: "取消等待" }).click();
    await expect
      .element(screen.getByRole("region", { name: "等待中的协作" }))
      .not.toBeInTheDocument();
    expect(screen.container).toBeEmptyDOMElement();

    for (const taskId of ["task-1", "task-2"]) {
      expect(fetchApi).toHaveBeenCalledWith(
        `${API_BASE}/tasks/${taskId}/unwatch`,
        expect.objectContaining({
          method: "POST",
          environmentId: "wait-host",
        }),
      );
    }
  });

  it("navigates directly to the source or target thread when clicked", async () => {
    using _locale = testUiLocale("zh-CN");
    setup([waitItem()]);
    await using screen = await render(<ActiveWaitsBar />);
    const router = screen.router!;

    await screen.getByRole("button", { name: "打开源会话 主会话" }).click();
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/wait-host/thread-main"));

    await screen.getByRole("button", { name: "打开目标会话 后端会话" }).click();
    await vi.waitFor(() =>
      expect(router.state.location.pathname).toBe("/wait-host/thread-backend"),
    );
  });

  it("aggregates active waits across multiple hosts with host badges", async () => {
    using _locale = testUiLocale("zh-CN");
    const previousHosts = mockHostState.hosts;
    mockHostState.hosts = [
      { environmentId: "wait-a" as EnvironmentId, label: "主机一" },
      { environmentId: "wait-b" as EnvironmentId, label: "主机二" },
    ];
    try {
      const fetchApi = vi.mocked(fetchWebCustomApi);
      fetchApi.mockReset();
      fetchApi.mockImplementation(async (path, options) => {
        const envId = options?.environmentId;
        const item =
          envId === "wait-a"
            ? waitItem({ taskId: "task-a", summary: "主机一等待任务" })
            : waitItem({ taskId: "task-b", summary: "主机二等待任务" });
        if (path === `${API_BASE}/waits`) {
          return Response.json({
            ok: true,
            waits: [item],
            serverNowMs: SERVER_NOW_MS,
            updatedAt: new Date(SERVER_NOW_MS).toISOString(),
          });
        }
        if (path === `${API_BASE}/events`) {
          const initialPayload = {
            waits: [item],
            serverNowMs: SERVER_NOW_MS,
            updatedAt: new Date(SERVER_NOW_MS).toISOString(),
          };
          return new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(
                  new TextEncoder().encode(
                    `event: snapshot\ndata: ${JSON.stringify(initialPayload)}\n\n`,
                  ),
                );
                options?.signal?.addEventListener("abort", () => controller.close(), {
                  once: true,
                });
              },
            }),
            { headers: { "Content-Type": "text/event-stream" } },
          );
        }
        return new Response(null, { status: 404 });
      });

      await using screen = await render(<ActiveWaitsBar />);
      await expect.element(screen.getByText("主机一等待任务")).toBeVisible();
      await expect.element(screen.getByText("主机二等待任务")).toBeVisible();
      await expect.element(screen.getByText("主机一")).toBeVisible();
      await expect.element(screen.getByText("主机二")).toBeVisible();
    } finally {
      mockHostState.hosts = previousHosts;
    }
  });

  it("displays project context for cross-project and same-project waits", async () => {
    using _locale = testUiLocale("zh-CN");
    const envId = EnvironmentId.make("wait-host");
    const webProject: Project = {
      id: ProjectId.make("proj-web"),
      environmentId: envId,
      title: "前端项目",
      workspaceRoot: "/work/web",
      repositoryIdentity: null,
      defaultModelSelection: null,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
      scripts: [],
    };
    const apiProject: Project = {
      id: ProjectId.make("proj-api"),
      environmentId: envId,
      title: "后端项目",
      workspaceRoot: "/work/api",
      repositoryIdentity: null,
      defaultModelSelection: null,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
      scripts: [],
    };
    using _restore = {
      [Symbol.dispose]: () => {
        vi.mocked(useProjects).mockReset();
        vi.mocked(useQuietThreadShells).mockReset();
      },
    };
    vi.mocked(useProjects).mockReturnValue([webProject, apiProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      makeThreadFixture({
        environmentId: envId,
        projectId: webProject.id,
        id: ThreadId.make("thread-main"),
        title: "主会话",
      }),
      makeThreadFixture({
        environmentId: envId,
        projectId: apiProject.id,
        id: ThreadId.make("thread-backend"),
        title: "后端会话",
      }),
      makeThreadFixture({
        environmentId: envId,
        projectId: webProject.id,
        id: ThreadId.make("thread-peer-web"),
        title: "前端子任务",
      }),
    ]);

    setup([
      waitItem({
        taskId: "cross-proj",
        sourceThreadId: "thread-main",
        targetThreadId: "thread-backend",
      }),
      waitItem({
        taskId: "same-proj",
        sourceThreadId: "thread-main",
        sourceTitle: "主会话",
        targetThreadId: "thread-peer-web",
        targetTitle: "前端子任务",
      }),
    ]);

    await using screen = await render(<ActiveWaitsBar />);
    const projectLabels = [...screen.container.querySelectorAll("[data-wait-projects]")].map(
      (node) => node.textContent,
    );
    expect(projectLabels).toEqual(["前端项目 → 后端项目", "前端项目"]);
  });
});
