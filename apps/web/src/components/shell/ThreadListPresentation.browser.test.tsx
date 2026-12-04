import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";
import { makeThreadFixture } from "../../test-fixtures";
import {
  ThreadListMark,
  ThreadListTime,
  ThreadStatusLine,
  threadMarkStatus,
  threadListStatus,
} from "./ThreadListPresentation";

vi.mock(import("../../hooks/useNowMinute"), () => ({ useNowMinute: () => "2026-12-01T10:12" }));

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
