import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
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
  await expect.element(screen.getByText("子代理 3 · 2 运行中")).toBeVisible();
  await expect.element(screen.getByText("子代理 2")).toBeVisible();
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
