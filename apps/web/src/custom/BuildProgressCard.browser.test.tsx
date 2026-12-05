import type { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../test/render";
import { testUiLocale } from "../../test/uiLocale";
import { BuildProgressCard } from "./BuildProgressCard";
import type { BuildProgressJob } from "./buildProgressClient";
import { fetchWebCustomApi } from "./customHttpClient";

const mockHostState = vi.hoisted(() => ({
  hosts: [
    {
      environmentId: "build-host" as EnvironmentId,
      label: "Build Host",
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

const API_BASE = "/api/custom/build-progress";
const SERVER_NOW_MS = 400_000;

function job(overrides: Partial<BuildProgressJob> = {}): BuildProgressJob {
  return {
    jobId: "job-1",
    project: "微光 Glimmer",
    platform: "web",
    version: "v2.4.112",
    stage: "building",
    percent: 42,
    status: "running",
    startedAtMs: SERVER_NOW_MS - 40_000,
    updatedAtMs: SERVER_NOW_MS - 10_000,
    estimatedTotalMs: 70_000,
    estimatedRemainingMs: 30_000,
    ...overrides,
  };
}

function setup(
  initialJobs: readonly BuildProgressJob[] = [],
  initialHistory: readonly BuildProgressJob[] = [],
) {
  let jobs = initialJobs;
  let history = initialHistory;
  let serverNowMs = SERVER_NOW_MS;
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
  const snapshot = () => ({
    jobs,
    history,
    historyAvgDurationMs: {},
    serverNowMs,
    updatedAt: new Date(serverNowMs).toISOString(),
  });
  const fetchApi = vi.mocked(fetchWebCustomApi);
  fetchApi.mockReset();
  fetchApi.mockImplementation(async (path, options) => {
    if (path === `${API_BASE}/status`) return Response.json({ ok: true, ...snapshot() });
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
    if (path.startsWith(`${API_BASE}/jobs/`) && options?.method === "DELETE") {
      const jobId = decodeURIComponent(path.slice(`${API_BASE}/jobs/`.length));
      jobs = jobs.filter((entry) => entry.jobId !== jobId);
      serverNowMs += 1;
      return Response.json({ ok: true, removed: true, ...snapshot() });
    }
    if (
      path.startsWith(`${API_BASE}/`) &&
      path.endsWith("/push-transfer") &&
      options?.method === "POST"
    ) {
      return Response.json({ ok: true, id: "transfer-1", name: "glimmer.exe" });
    }
    return new Response(null, { status: 404 });
  });
  return {
    fetchApi,
    sendJobs(nextJobs: readonly BuildProgressJob[], nextHistory?: readonly BuildProgressJob[]) {
      if (!stream) throw new Error("Build progress stream is unavailable");
      jobs = nextJobs;
      if (nextHistory !== undefined) history = nextHistory;
      serverNowMs += 1;
      stream.enqueue(
        new TextEncoder().encode(`event: snapshot\ndata: ${JSON.stringify(snapshot())}\n\n`),
      );
    },
  };
}

describe("BuildProgressCard", () => {
  it("has zero footer height when only completed jobs and history remain", async () => {
    const completed = job({ status: "succeeded", finishedAtMs: SERVER_NOW_MS });
    const { sendJobs } = setup([completed], [completed]);
    await using screen = await render(<BuildProgressCard />);
    await act(() => sendJobs([completed], [completed]));
    expect(screen.container).toBeEmptyDOMElement();
  });

  it("shows parallel jobs and updates their stage and progress from SSE", async () => {
    using _locale = testUiLocale("zh-CN");
    using _now = vi.spyOn(Date, "now").mockReturnValue(10_000);
    const initialJob = job();
    const { sendJobs } = setup([initialJob]);
    await using screen = await render(<BuildProgressCard />);
    await expect.element(screen.getByText("42%", { exact: true })).toBeVisible();
    await expect.element(page.getByRole("progressbar")).not.toBeInTheDocument();
    await screen.getByRole("button", { name: /42%/ }).click();
    const details = page.getByRole("dialog");

    const secondJob = job({
      jobId: "job-2",
      project: "Surge Verge",
      platform: "windows",
      version: "v0.8.99",
      percent: 76,
      estimatedRemainingMs: 90_000,
    });
    await act(() => sendJobs([{ ...initialJob, stage: "signing", percent: 59 }, secondJob]));

    await expect.element(screen.getByRole("button", { name: /正在打包 · 2 项/ })).toBeVisible();
    await expect.element(details.getByText("59%", { exact: true })).toBeVisible();
    await expect.element(details.getByText("76%", { exact: true })).toBeVisible();
    await expect.element(details.getByText("签名中", { exact: true })).toBeVisible();
    await expect.element(details.getByText("预计还需 30 秒", { exact: true })).toBeVisible();
    await expect.element(details.getByText("预计还需 1 分 30 秒", { exact: true })).toBeVisible();
    await expect
      .element(details.getByRole("progressbar", { name: "Surge Verge · Windows · v0.8.99" }))
      .toHaveAttribute("aria-valuenow", "76");
  });

  it("ticks only while visible and catches up immediately on return", async () => {
    using _locale = testUiLocale("zh-CN");
    const { sendJobs } = setup();
    await using screen = await render(<BuildProgressCard />);
    using _timers = fakeTimers();
    using hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    await act(() => sendJobs([job()]));
    await act(() => screen.container.querySelector("button")!.click());
    expect(document.querySelector("[data-slot=popover-popup]")?.textContent).toContain(
      "预计还需 30 秒",
    );

    await act(() => vi.advanceTimersByTime(1_000));
    expect(document.querySelector("[data-slot=popover-popup]")?.textContent).toContain(
      "预计还需 29 秒",
    );

    hidden.mockReturnValue(true);
    await act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(3_000);
    });
    expect(document.querySelector("[data-slot=popover-popup]")?.textContent).toContain(
      "预计还需 29 秒",
    );

    hidden.mockReturnValue(false);
    await act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(document.querySelector("[data-slot=popover-popup]")?.textContent).toContain(
      "预计还需 26 秒",
    );
  });

  it("shows the total time and failure reason and dismisses both records", async () => {
    using _locale = testUiLocale("zh-CN");
    const { fetchApi } = setup([
      job({ status: "succeeded", percent: 100, finishedAtMs: SERVER_NOW_MS }),
      job({ jobId: "job-2", status: "failed", error: "签名失败", estimatedRemainingMs: null }),
    ]);
    await using screen = await render(<BuildProgressCard />);
    await screen.getByRole("button").click();
    const details = page.getByRole("dialog");
    const elapsed = details.getByText("已完成 · 用时 40 秒");
    const failure = details.getByText("签名失败", { exact: true });
    await expect.element(elapsed).toBeVisible();
    await expect.element(failure).toBeVisible();

    const dismiss = details.getByRole("button", { name: "关闭打包记录" }).first();
    await dismiss.click();
    await expect.element(elapsed).not.toBeInTheDocument();
    await expect.element(failure).toBeVisible();
    await dismiss.click();
    await expect.element(screen.getByRole("button")).not.toBeInTheDocument();
    for (const jobId of ["job-1", "job-2"]) {
      expect(fetchApi).toHaveBeenCalledWith(
        `${API_BASE}/jobs/${jobId}`,
        expect.objectContaining({
          method: "DELETE",
          environmentId: "build-host",
        }),
      );
    }
  });

  it("expands completed history, shows tailError, jumps to sourceThreadId, and pushes artifact to transfer box", async () => {
    using _locale = testUiLocale("zh-CN");
    const historyJobs: readonly BuildProgressJob[] = [
      job({
        jobId: "hist-ok",
        label: "桌面端安装包",
        status: "succeeded",
        percent: 100,
        finishedAtMs: SERVER_NOW_MS - 5_000,
        sourceThreadId: "thread-release-1",
        artifactPath: "D:/releases/glimmer-v2.7.0.exe",
      }),
      job({
        jobId: "hist-fail",
        label: "移动端构建",
        status: "failed",
        percent: 82,
        error: "Gradle 构建失败",
        tailError: "Task :app:bundleRelease FAILED\nExecution failed for task",
        finishedAtMs: SERVER_NOW_MS - 10_000,
      }),
    ];
    const { fetchApi } = setup([], historyJobs);
    await using screen = await render(<BuildProgressCard historyOnly />);

    await screen.getByRole("button", { name: "打包记录" }).click();
    const details = page.getByRole("dialog");
    await expect.element(details.getByText("桌面端安装包")).toBeVisible();
    await expect.element(details.getByText("移动端构建")).toBeVisible();

    await details.getByRole("button", { name: "查看尾部报错" }).click();
    await expect.element(details.getByText(/Task :app:bundleRelease FAILED/)).toBeVisible();

    await details.getByRole("button", { name: "推到中转箱" }).click();
    expect(fetchApi).toHaveBeenCalledWith(
      `${API_BASE}/hist-ok/push-transfer`,
      expect.objectContaining({
        method: "POST",
        environmentId: "build-host",
      }),
    );

    const router = screen.router!;
    await details.getByRole("button", { name: "来源会话" }).click();
    await vi.waitFor(() =>
      expect(router.state.location.pathname).toBe("/build-host/thread-release-1"),
    );
  });

  it("aggregates builds across multiple hosts with host badges", async () => {
    using _locale = testUiLocale("zh-CN");
    const previousHosts = mockHostState.hosts;
    mockHostState.hosts = [
      { environmentId: "host-a" as EnvironmentId, label: "主机甲" },
      { environmentId: "host-b" as EnvironmentId, label: "主机乙" },
    ];
    try {
      const fetchApi = vi.mocked(fetchWebCustomApi);
      fetchApi.mockReset();
      fetchApi.mockImplementation(async (path, options) => {
        const envId = options?.environmentId;
        const hostJob =
          envId === "host-a"
            ? job({ jobId: "job-a", label: "甲构建", percent: 30 })
            : job({ jobId: "job-b", label: "乙构建", percent: 70 });
        if (path === `${API_BASE}/status`) {
          return Response.json({
            ok: true,
            jobs: [hostJob],
            history: [],
            historyAvgDurationMs: {},
            serverNowMs: SERVER_NOW_MS,
            updatedAt: new Date(SERVER_NOW_MS).toISOString(),
          });
        }
        if (path === `${API_BASE}/events`) {
          const initialPayload = {
            jobs: [hostJob],
            history: [],
            historyAvgDurationMs: {},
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

      await using screen = await render(<BuildProgressCard />);
      await screen.getByRole("button", { name: /正在打包/ }).click();
      await expect.element(page.getByText("甲构建")).toBeVisible();
      await expect.element(page.getByText("乙构建")).toBeVisible();
      await expect.element(page.getByText("主机甲")).toBeVisible();
      await expect.element(page.getByText("主机乙")).toBeVisible();
    } finally {
      mockHostState.hosts = previousHosts;
    }
  });

  it("never shows 0s left when ETA expires and switches long-running preparing jobs to building + live elapsed", async () => {
    using _locale = testUiLocale("zh-CN");
    const { sendJobs } = setup();
    await using screen = await render(<BuildProgressCard />);
    using _timers = fakeTimers();
    using _hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);

    // 1. Fresh preparing job (<60s) with 2s ETA counts down to 1s then flips directly to live elapsed instead of "0 秒".
    await act(() =>
      sendJobs([
        job({
          jobId: "job-countdown",
          stage: "preparing",
          percent: 10,
          startedAtMs: SERVER_NOW_MS - 58_000,
          updatedAtMs: SERVER_NOW_MS,
          estimatedRemainingMs: 2_000,
        }),
      ]),
    );
    await act(() => screen.container.querySelector("button")!.click());
    expect(document.querySelector("[data-slot=popover-popup]")?.textContent).toContain("准备中");
    expect(document.querySelector("[data-slot=popover-popup]")?.textContent).toContain(
      "预计还需 2 秒",
    );

    await act(() => vi.advanceTimersByTime(1_000));
    expect(document.querySelector("[data-slot=popover-popup]")?.textContent).toContain("准备中");
    expect(document.querySelector("[data-slot=popover-popup]")?.textContent).toContain(
      "预计还需 1 秒",
    );

    await act(() => vi.advanceTimersByTime(1_000));
    expect(document.querySelector("[data-slot=popover-popup]")?.textContent).not.toContain(
      "预计还需 0 秒",
    );
    expect(document.querySelector("[data-slot=popover-popup]")?.textContent).not.toContain(
      "准备中",
    );
    expect(document.querySelector("[data-slot=popover-popup]")?.textContent).toContain("构建中");
    expect(document.querySelector("[data-slot=popover-popup]")?.textContent).toContain(
      "已耗时 1 分 00 秒",
    );

    await act(() => vi.advanceTimersByTime(1_000));
    expect(document.querySelector("[data-slot=popover-popup]")?.textContent).toContain(
      "已耗时 1 分 01 秒",
    );

    // 2. Server snapshot already over ETA (estimatedRemainingMs: 0, 11m 20s elapsed) renders "构建中" + "已耗时 11 分 20 秒".
    await act(() =>
      sendJobs([
        job({
          jobId: "job-overtime",
          stage: "preparing",
          percent: 10,
          startedAtMs: SERVER_NOW_MS - (11 * 60 + 20) * 1_000,
          updatedAtMs: SERVER_NOW_MS,
          estimatedRemainingMs: 0,
        }),
      ]),
    );
    expect(document.querySelector("[data-slot=popover-popup]")?.textContent).not.toContain(
      "预计还需 0 秒",
    );
    expect(document.querySelector("[data-slot=popover-popup]")?.textContent).not.toContain(
      "准备中",
    );
    expect(document.querySelector("[data-slot=popover-popup]")?.textContent).toContain("构建中");
    expect(document.querySelector("[data-slot=popover-popup]")?.textContent).toContain(
      "已耗时 11 分 20 秒",
    );

    await act(() => vi.advanceTimersByTime(1_000));
    expect(document.querySelector("[data-slot=popover-popup]")?.textContent).toContain(
      "已耗时 11 分 21 秒",
    );
  });

  it("renders English Building and live Elapsed copy when preparing job runs past ETA", async () => {
    using _locale = testUiLocale("en");
    setup([
      job({
        jobId: "job-overtime-en",
        stage: "preparing",
        percent: 10,
        startedAtMs: SERVER_NOW_MS - (11 * 60 + 20) * 1_000,
        updatedAtMs: SERVER_NOW_MS,
        estimatedRemainingMs: 0,
      }),
    ]);
    await using screen = await render(<BuildProgressCard />);
    await screen.getByRole("button", { name: /Building/ }).click();
    await expect.element(page.getByText("Building", { exact: true })).toBeVisible();
    await expect.element(page.getByText("Elapsed 11m 20s", { exact: true })).toBeVisible();
    expect(document.querySelector("[data-slot=popover-popup]")?.textContent).not.toContain(
      "0s left",
    );
    expect(document.querySelector("[data-slot=popover-popup]")?.textContent).not.toContain(
      "Preparing",
    );
  });
});
