import { ProviderDriverKind, ProviderInstanceId, RunId } from "@t3tools/contracts";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import { DateTime } from "effect";
import { expect, it, vi } from "vite-plus/test";
import "~/index.css";
import { render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";
import { useNowSecond } from "../../hooks/useNowSecond";
import { makeThreadFixture } from "../../test-fixtures";
import {
  ThreadListMark,
  ThreadListTime,
  ThreadStatusLine,
  ThreadSubagentBadge,
  threadMarkStatus,
  threadListStatus,
} from "./ThreadListPresentation";

vi.mock(import("../../hooks/useNowMinute"), () => ({ useNowMinute: () => "2026-12-01T10:12" }));
vi.mock(import("../../hooks/useNowSecond"), () => ({
  useNowSecond: vi.fn(() => Date.parse("2026-12-01T10:12:00.000Z")),
}));

it("keeps the model in view while running or awaiting a decision, without cluttering idle rows", async () => {
  const base = makeThreadFixture();
  const thread = {
    ...base,
    modelSelection: { ...base.modelSelection, model: "codex/gpt-6.3-astra" },
  };
  await using screen = await render(
    <>
      <ThreadStatusLine thread={thread} status="working" unread={false} />
      <ThreadStatusLine thread={thread} status="approval" unread={false} />
      <ThreadStatusLine thread={thread} status="ready" unread={false} />
    </>,
  );
  expect(
    [...screen.container.querySelectorAll("[data-active-thread-model]")].map(
      (el) => el.textContent,
    ),
  ).toEqual(["6.3 Astra", "6.3 Astra"]);
});

it("pairs the provider ring with a localized status, error reason, runtime and relative time", async () => {
  using _locale = testUiLocale("zh-CN");
  const thread = makeThreadFixture();
  const started = "2026-12-01T10:00:00.000Z";
  const runtime = {
    status: "running" as const,
    activeRunId: null,
    providerInstanceId: thread.providerInstanceId,
    providerName: "Codex",
    lastError: null,
    updatedAt: started,
    activityStartedAt: started,
  };
  const variants = [
    { thread, expected: "idle", label: "空闲" },
    { thread, expected: "unread", label: "有新结果" },
    { thread: { ...thread, hasPendingApprovals: true }, expected: "waiting", label: "等你批准" },
    { thread: { ...thread, runtime }, expected: "running", label: "运行中 · 已跑 12 分钟" },
    {
      thread: {
        ...thread,
        runtime: { ...runtime, status: "failed" as const, lastError: "找不到签名文件" },
      },
      expected: "error",
      label: /出错.*找不到签名文件/,
    },
  ];
  for (const variant of variants) {
    const status = threadListStatus(variant.thread);
    const unread = variant.expected === "unread";
    await using screen = await render(
      <>
        <ThreadListMark
          thread={variant.thread}
          provider={null}
          status={threadMarkStatus(status, unread)}
        />
        <ThreadStatusLine thread={variant.thread} status={status} unread={unread} />
        <ThreadListTime timestamp={started} environmentId={thread.environmentId} />
      </>,
    );
    expect(
      screen.container.querySelector("[data-agent-status]")?.getAttribute("data-agent-status"),
    ).toBe(variant.expected);
    await expect.element(screen.getByText(variant.label)).toBeVisible();
    await expect.element(screen.getByText(/分钟前/)).toBeVisible();
  }
});

it("renders live second-precision elapsed time, dual stacked provider icons when switched, and subagent counts", async () => {
  using _locale = testUiLocale("zh-CN");
  const baseThread = makeThreadFixture();
  const codexId = ProviderInstanceId.make("codex");
  const claudeId = ProviderInstanceId.make("claude-code");
  const providerMap = new Map([
    [codexId, { driverKind: ProviderDriverKind.make("codex"), displayName: "Codex" }],
    [claudeId, { driverKind: ProviderDriverKind.make("claudeAgent"), displayName: "Claude" }],
  ]);

  vi.mocked(useNowSecond).mockReturnValueOnce(Date.parse("2026-12-01T10:00:35.000Z"));
  const shortRunning = {
    ...baseThread,
    modelSelection: { instanceId: claudeId, model: "claude-sonnet" },
    providerInstanceHistory: [codexId, claudeId],
    runtime: {
      status: "running" as const,
      activeRunId: null,
      providerInstanceId: claudeId,
      providerName: "Claude",
      lastError: null,
      updatedAt: "2026-12-01T10:00:00.000Z",
      activityStartedAt: "2026-12-01T10:00:00.000Z",
    },
  };

  await using screen = await render(
    <div>
      <div data-testid="switched">
        <ThreadListMark
          thread={shortRunning}
          provider={providerMap.get(claudeId)}
          providerEntryByInstanceId={providerMap}
          status="running"
        />
        <ThreadStatusLine thread={shortRunning} status="working" unread={false} />
        <ThreadSubagentBadge total={3} running={2} />
      </div>
      <div data-testid="single">
        <ThreadListMark
          thread={baseThread}
          provider={providerMap.get(codexId)}
          providerEntryByInstanceId={providerMap}
          status="idle"
        />
        <ThreadSubagentBadge total={2} running={0} />
      </div>
    </div>,
  );

  await expect.element(screen.getByText("运行中 · 已跑 35 秒")).toBeVisible();
  const runningBadge = screen.container.querySelector(
    '[data-testid="switched"] .shell-thread-subagents',
  );
  expect(runningBadge?.textContent?.trim()).toBe("2/3");
  expect(runningBadge?.getAttribute("aria-label")).toBe("子代理 3 个 · 2 个运行中");
  expect(runningBadge?.getAttribute("data-running")).toBe("true");
  const idleBadge = screen.container.querySelector(
    '[data-testid="single"] .shell-thread-subagents',
  );
  expect(idleBadge?.textContent?.trim()).toBe("2");
  expect(idleBadge?.getAttribute("aria-label")).toBe("子代理 2 个");
  expect(idleBadge?.getAttribute("data-running")).toBe("false");
  expect(
    screen.container.querySelector('[data-testid="switched"] [data-provider-stack="true"]'),
  ).not.toBeNull();
  expect(
    screen.container
      .querySelector('[data-testid="switched"] [data-provider-stack="true"]')
      ?.getAttribute("aria-label"),
  ).toBe("由 Codex 切换至 Claude");
  expect(
    screen.container.querySelector('[data-testid="single"] [data-provider-stack="true"]'),
  ).toBeNull();
});

it("skips retired same-driver instance IDs and unrecognized IDs instead of rendering two-letter initials", async () => {
  using _locale = testUiLocale("zh-CN");
  const baseThread = makeThreadFixture();
  const codexId = ProviderInstanceId.make("codex");
  const antigravityId = ProviderInstanceId.make("antigravity");
  const retiredClaudeId = ProviderInstanceId.make(
    "claudeAgent-c53fcf97-0403-4af1-8c39-cb34a9a173fe",
  );
  const currentClaudeId = ProviderInstanceId.make("claudeAgent");
  const unknownId = ProviderInstanceId.make("legacy-removed-unknown-123");
  const providerMap = new Map([
    [codexId, { driverKind: ProviderDriverKind.make("codex"), displayName: "Codex" }],
    [
      antigravityId,
      { driverKind: ProviderDriverKind.make("antigravity"), displayName: "Antigravity" },
    ],
    [
      currentClaudeId,
      { driverKind: ProviderDriverKind.make("claudeAgent"), displayName: "Claude" },
    ],
  ]);

  const retiredSameDriverThread = {
    ...baseThread,
    modelSelection: { instanceId: currentClaudeId, model: "claude-sonnet" },
    providerInstanceHistory: [codexId, antigravityId, retiredClaudeId, currentClaudeId],
  };
  const unknownHistoryThread = {
    ...baseThread,
    modelSelection: { instanceId: currentClaudeId, model: "claude-sonnet" },
    providerInstanceHistory: [unknownId, currentClaudeId],
  };

  await using screen = await render(
    <div>
      <div data-testid="retired-same-driver">
        <ThreadListMark
          thread={retiredSameDriverThread}
          provider={providerMap.get(currentClaudeId)}
          providerEntryByInstanceId={providerMap}
          status="idle"
        />
      </div>
      <div data-testid="unknown-history">
        <ThreadListMark
          thread={unknownHistoryThread}
          provider={providerMap.get(currentClaudeId)}
          providerEntryByInstanceId={providerMap}
          status="idle"
        />
      </div>
    </div>,
  );

  const stack = screen.container.querySelector(
    '[data-testid="retired-same-driver"] [data-provider-stack="true"]',
  );
  expect(stack).not.toBeNull();
  expect(stack?.getAttribute("aria-label")).toBe("由 Antigravity 切换至 Claude");
  expect(stack?.textContent?.trim()).toBe("");

  const unknownStack = screen.container.querySelector(
    '[data-testid="unknown-history"] [data-provider-stack="true"]',
  );
  expect(unknownStack).toBeNull();
  expect(
    screen.container.querySelector('[data-testid="unknown-history"]')?.textContent?.trim(),
  ).toBe("");
});

it("keeps status, compact subagent badge, and time non-overlapping at 245px and collapses in order when narrower", async () => {
  using _locale = testUiLocale("zh-CN");
  const wasDark = document.documentElement.classList.contains("dark");
  document.documentElement.setAttribute("data-theme-id", "stardust");
  using _themeCleanup = {
    [Symbol.dispose]: () => {
      document.documentElement.removeAttribute("data-theme-id");
      document.documentElement.classList.toggle("dark", wasDark);
    },
  };

  const baseThread = makeThreadFixture();
  const runningThread = {
    ...baseThread,
    runtime: {
      status: "running" as const,
      activeRunId: null,
      providerInstanceId: baseThread.providerInstanceId,
      providerName: "Codex",
      lastError: null,
      updatedAt: "2026-12-01T10:09:54.000Z",
      activityStartedAt: "2026-12-01T10:09:54.000Z",
    },
  };
  const renderRow = (width: number, timestamp: string) => (
    <div data-app-sidebar="">
      <div data-shell-thread="running" style={{ width }}>
        <ThreadListMark thread={runningThread} provider={null} status="running" />
        <div className="shell-thread-title-line">
          <span className="min-w-0 flex-1 truncate">修左栏子代理排版</span>
        </div>
        <div className="shell-thread-detail">
          <div className="shell-thread-detail-main">
            <ThreadStatusLine thread={runningThread} status="working" unread={false} />
            <ThreadSubagentBadge total={3} running={2} />
          </div>
          <span className="glimmer-num shrink-0 text-xs text-(--glimmer-t3) tabular-nums empty:hidden">
            <ThreadListTime timestamp={timestamp} environmentId={runningThread.environmentId} />
          </span>
        </div>
      </div>
    </div>
  );

  await using screen = await render(renderRow(245, "2026-12-01T10:12:00.000Z"));
  const detail = screen.container.querySelector<HTMLElement>(".shell-thread-detail")!;
  const statusEl = screen.container.querySelector<HTMLElement>(".shell-thread-status")!;
  const badgeEl = screen.container.querySelector<HTMLElement>(".shell-thread-subagents")!;
  const countEl = screen.container.querySelector<HTMLElement>(".shell-thread-subagents-count");
  const timeEl = screen.container.querySelector<HTMLElement>(".shell-thread-time")!;

  expect(statusEl.textContent).toBe("运行中 · 已跑 2 分 6 秒");
  expect(badgeEl.textContent?.trim()).toBe("2/3");
  expect(badgeEl.textContent).not.toContain("运行中");
  expect(badgeEl.getAttribute("aria-label")).toBe("子代理 3 个 · 2 个运行中");
  expect(timeEl.textContent).toBe("刚刚");

  const detailRect = detail.getBoundingClientRect();
  const statusRect = statusEl.getBoundingClientRect();
  const badgeRect = badgeEl.getBoundingClientRect();
  const timeRect = timeEl.getBoundingClientRect();

  expect(statusRect.left).toBeGreaterThanOrEqual(detailRect.left - 0.5);
  expect(statusRect.right).toBeLessThanOrEqual(badgeRect.left + 0.5);
  expect(badgeRect.right).toBeLessThanOrEqual(timeRect.left + 0.5);
  expect(timeRect.right).toBeLessThanOrEqual(detailRect.right + 0.5);
  expect(statusEl.scrollWidth).toBeLessThanOrEqual(statusEl.clientWidth + 1);
  expect(timeEl.scrollWidth).toBeLessThanOrEqual(timeEl.clientWidth + 1);
  expect(countEl).not.toBeNull();
  expect(getComputedStyle(countEl!).display).not.toBe("none");

  // Stage 1: narrower row truncates status first while keeping subagent count and full time.
  await screen.rerender(renderRow(204, "2026-12-01T10:12:00.000Z"));
  const stage1Status = screen.container.querySelector<HTMLElement>(".shell-thread-status")!;
  const stage1Badge = screen.container.querySelector<HTMLElement>(".shell-thread-subagents")!;
  const stage1Count = screen.container.querySelector<HTMLElement>(".shell-thread-subagents-count")!;
  const stage1Time = screen.container.querySelector<HTMLElement>(".shell-thread-time")!;
  const stage1Detail = screen.container.querySelector<HTMLElement>(".shell-thread-detail")!;

  expect(stage1Status.scrollWidth).toBeGreaterThan(stage1Status.clientWidth);
  expect(getComputedStyle(stage1Count).display).not.toBe("none");
  expect(stage1Status.getBoundingClientRect().right).toBeLessThanOrEqual(
    stage1Badge.getBoundingClientRect().left + 0.5,
  );
  expect(stage1Badge.getBoundingClientRect().right).toBeLessThanOrEqual(
    stage1Time.getBoundingClientRect().left + 0.5,
  );
  expect(stage1Time.getBoundingClientRect().right).toBeLessThanOrEqual(
    stage1Detail.getBoundingClientRect().right + 0.5,
  );

  // Stage 2 & 3: even narrower row hides subagent count (leaving icon) while keeping full time.
  await screen.rerender(renderRow(170, "2026-12-01T10:00:00.000Z"));
  const stage2Detail = screen.container.querySelector<HTMLElement>(".shell-thread-detail")!;
  const stage2Badge = screen.container.querySelector<HTMLElement>(".shell-thread-subagents")!;
  const stage2Icon = stage2Badge.querySelector("svg")!;
  const stage2Count = screen.container.querySelector<HTMLElement>(".shell-thread-subagents-count")!;
  const stage2Time = screen.container.querySelector<HTMLElement>(".shell-thread-time")!;

  expect(getComputedStyle(stage2Count).display).toBe("none");
  expect(stage2Icon.getBoundingClientRect().width).toBeGreaterThan(0);
  expect(stage2Time.textContent).toBe("12 分钟前");
  expect(stage2Badge.getBoundingClientRect().right).toBeLessThanOrEqual(
    stage2Time.getBoundingClientRect().left + 0.5,
  );
  expect(stage2Time.getBoundingClientRect().right).toBeLessThanOrEqual(
    stage2Detail.getBoundingClientRect().right + 0.5,
  );
  expect(stage2Time.scrollWidth).toBeLessThanOrEqual(stage2Time.clientWidth + 1);

  // Dark and light graphite themes both distinguish running subagents in green from idle subagents.
  await screen.rerender(
    <div data-app-sidebar="">
      <div data-shell-thread="running" style={{ width: 245 }}>
        <div className="shell-thread-detail">
          <div className="shell-thread-detail-main">
            <ThreadSubagentBadge total={3} running={2} />
            <ThreadSubagentBadge total={3} running={0} />
          </div>
        </div>
      </div>
    </div>,
  );
  for (const dark of [false, true]) {
    document.documentElement.classList.toggle("dark", dark);
    const runningColor = getComputedStyle(
      screen.container.querySelector('.shell-thread-subagents[data-running="true"]')!,
    ).color;
    const idleColor = getComputedStyle(
      screen.container.querySelector('.shell-thread-subagents[data-running="false"]')!,
    ).color;
    expect(runningColor).not.toBe(idleColor);
  }
  document.documentElement.classList.remove("dark");
});

it("shows waiting-on-subagents status instead of idle while subagents run, and recovers once finished", async () => {
  using _locale = testUiLocale("zh-CN");
  const base = makeThreadFixture();
  const waitingThread = presentThreadShell(base.environmentId, {
    ...base.source,
    latestRunId: RunId.make("run-parent-waiting"),
    status: "waiting",
    latestRunCompletedAt: DateTime.makeUnsafe("2026-12-01T10:11:00.000Z"),
    lastVisitedAt: DateTime.makeUnsafe("2026-12-01T10:11:30.000Z"),
    pendingBackgroundTasks: [
      { taskId: "sub-1", kind: "subagent" },
      { taskId: "sub-2", kind: "subagent" },
      { taskId: "sub-3", kind: "subagent" },
      { taskId: "sub-4", kind: "subagent" },
    ],
  });
  const waitingStatus = threadListStatus(waitingThread);
  expect(waitingStatus).toBe("waiting");

  await using screen = await render(
    <div className="shell-thread-detail">
      <ThreadStatusLine thread={waitingThread} status={waitingStatus} unread={false} />
      <ThreadSubagentBadge total={4} running={4} />
    </div>,
  );
  await expect.element(screen.getByText("等子任务")).toBeVisible();
  expect(screen.container.querySelector(".shell-thread-status")?.textContent).not.toBe("空闲");
  expect(
    screen.container.querySelector(".shell-thread-subagents")?.getAttribute("aria-label"),
  ).toBe("子代理 4 个 · 4 个运行中");

  // Once all subagents finish, status returns to Idle (or New result when unread).
  const finishedThread = presentThreadShell(base.environmentId, {
    ...base.source,
    latestRunId: RunId.make("run-parent-waiting"),
    status: "completed",
    latestRunCompletedAt: DateTime.makeUnsafe("2026-12-01T10:11:00.000Z"),
    lastVisitedAt: DateTime.makeUnsafe("2026-12-01T10:11:30.000Z"),
    pendingBackgroundTasks: [],
  });
  const finishedStatus = threadListStatus(finishedThread);
  expect(finishedStatus).toBe("ready");

  await screen.rerender(
    <div className="shell-thread-detail">
      <ThreadStatusLine thread={finishedThread} status={finishedStatus} unread={false} />
      <ThreadSubagentBadge total={4} running={0} />
    </div>,
  );
  await expect.element(screen.getByText("空闲")).toBeVisible();
  expect(
    screen.container.querySelector(".shell-thread-subagents")?.getAttribute("aria-label"),
  ).toBe("子代理 4 个");

  // Materialized running child subagents also keep status out of Idle even without pendingBackgroundTasks.
  const materializedStatus = threadListStatus(finishedThread, 2);
  expect(materializedStatus).toBe("waiting");
  await screen.rerender(
    <div className="shell-thread-detail">
      <ThreadStatusLine
        thread={finishedThread}
        status={materializedStatus}
        unread={false}
        runningSubagents={2}
      />
      <ThreadSubagentBadge total={3} running={2} />
    </div>,
  );
  await expect.element(screen.getByText("等子任务")).toBeVisible();

  // Non-subagent waiting (e.g. an awaited monitor) keeps the generic Waiting label.
  const waitingMonitorThread = presentThreadShell(base.environmentId, {
    ...base.source,
    latestRunId: RunId.make("run-parent-waiting"),
    status: "waiting",
    pendingBackgroundTasks: [{ taskId: "mon-1", kind: "monitor", awaited: true }],
  });
  await screen.rerender(
    <div className="shell-thread-detail">
      <ThreadStatusLine
        thread={waitingMonitorThread}
        status={threadListStatus(waitingMonitorThread)}
        unread={false}
      />
    </div>,
  );
  await expect.element(screen.getByText("等待中")).toBeVisible();
});
