import type { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../test/render";
import { testUiLocale } from "../../test/uiLocale";
import { BuildProgressCard } from "./BuildProgressCard";
import type { BuildProgressJob } from "./buildProgressClient";
import { fetchWebCustomApi } from "./customHttpClient";

vi.mock("./customHttpClient", () => ({ fetchWebCustomApi: vi.fn() }));
vi.mock("../state/environments", () => ({
  usePrimaryEnvironmentId: () => "build-host" as EnvironmentId,
}));
vi.mock("../state/session", () => ({ useEnvironmentScope: () => true }));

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

function setup(initialJobs: readonly BuildProgressJob[] = []) {
  let jobs = initialJobs;
  let serverNowMs = SERVER_NOW_MS;
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
  const snapshot = () => ({
    jobs,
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
    return new Response(null, { status: 404 });
  });
  return {
    fetchApi,
    sendJobs(nextJobs: readonly BuildProgressJob[]) {
      if (!stream) throw new Error("Build progress stream is unavailable");
      jobs = nextJobs;
      serverNowMs += 1;
      stream.enqueue(
        new TextEncoder().encode(`event: snapshot\ndata: ${JSON.stringify(snapshot())}\n\n`),
      );
    },
  };
}

describe("BuildProgressCard", () => {
  it("adds no content when there are no build jobs", async () => {
    const { sendJobs } = setup();
    await using screen = await render(<BuildProgressCard />);
    await act(() => sendJobs([]));
    expect(screen.container).toBeEmptyDOMElement();
  });

  it("shows parallel jobs and updates their stage and progress from SSE", async () => {
    using _locale = testUiLocale("zh-CN");
    using _now = vi.spyOn(Date, "now").mockReturnValue(10_000);
    const initialJob = job();
    const { sendJobs } = setup([initialJob]);
    await using screen = await render(<BuildProgressCard />);
    await expect.element(screen.getByText("42%", { exact: true })).toBeVisible();

    const secondJob = job({
      jobId: "job-2",
      project: "Surge Verge",
      platform: "windows",
      version: "v0.8.99",
      percent: 76,
      estimatedRemainingMs: 90_000,
    });
    await act(() => sendJobs([{ ...initialJob, stage: "signing", percent: 59 }, secondJob]));

    await expect.element(screen.getByRole("heading", { name: "正在打包 · 2 项" })).toBeVisible();
    await expect.element(screen.getByText("59%", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("76%", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("签名中", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("预计还需 30 秒", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("预计还需 1 分 30 秒", { exact: true })).toBeVisible();
    await expect
      .element(screen.getByRole("progressbar", { name: "Surge Verge · Windows · v0.8.99" }))
      .toHaveAttribute("aria-valuenow", "76");
  });

  it("ticks only while visible and catches up immediately on return", async () => {
    using _locale = testUiLocale("zh-CN");
    const { sendJobs } = setup();
    await using screen = await render(<BuildProgressCard />);
    using _timers = fakeTimers();
    using hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    await act(() => sendJobs([job()]));
    expect(screen.container.textContent).toContain("预计还需 30 秒");

    await act(() => vi.advanceTimersByTime(1_000));
    expect(screen.container.textContent).toContain("预计还需 29 秒");

    hidden.mockReturnValue(true);
    await act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(3_000);
    });
    expect(screen.container.textContent).toContain("预计还需 29 秒");

    hidden.mockReturnValue(false);
    await act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(screen.container.textContent).toContain("预计还需 26 秒");
  });

  it("shows the total time and failure reason and dismisses both records", async () => {
    using _locale = testUiLocale("zh-CN");
    const { fetchApi } = setup([
      job({ status: "succeeded", percent: 100, finishedAtMs: SERVER_NOW_MS }),
      job({ jobId: "job-2", status: "failed", error: "签名失败", estimatedRemainingMs: null }),
    ]);
    await using screen = await render(<BuildProgressCard />);
    const elapsed = screen.getByText("已完成 · 用时 40 秒");
    const failure = screen.getByText("签名失败", { exact: true });
    await expect.element(elapsed).toBeVisible();
    await expect.element(failure).toBeVisible();

    const dismiss = screen.getByRole("button", { name: "关闭打包记录" }).first();
    await dismiss.click();
    await expect.element(elapsed).not.toBeInTheDocument();
    await expect.element(failure).toBeVisible();
    await dismiss.click();
    await expect.element(screen.getByRole("region", { name: "打包进度" })).not.toBeInTheDocument();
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
});
