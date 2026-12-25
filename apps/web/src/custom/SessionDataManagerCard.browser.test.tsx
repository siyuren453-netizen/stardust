import { EnvironmentId } from "@t3tools/contracts";
import { page } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import { testUiLocale } from "../../test/uiLocale";
import { render } from "../../test/render";
import "~/index.css";

const environmentId = EnvironmentId.make("session-data-test");

const mocks = vi.hoisted(() => ({
  getSessionDataOverview: vi.fn(),
  deleteSessionThreads: vi.fn(),
  compactSessionDatabase: vi.fn(),
  requestSessionReclaim: vi.fn(),
  cleanProviderSessionData: vi.fn(),
}));

vi.mock(import("./sessionDataClient"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    getSessionDataOverview: mocks.getSessionDataOverview,
    deleteSessionThreads: mocks.deleteSessionThreads,
    compactSessionDatabase: mocks.compactSessionDatabase,
    requestSessionReclaim: mocks.requestSessionReclaim,
    cleanProviderSessionData: mocks.cleanProviderSessionData,
  };
});

vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      updateSettings: {
        ...actual.serverEnvironment.updateSettings,
        permissionAtom: () => Atom.make(true),
      },
    },
  };
});

import { SessionDataManagerCard } from "./SessionDataManagerCard";

function setupMocks() {
  mocks.getSessionDataOverview.mockReset().mockResolvedValue({
    ok: true as const,
    data: {
      scannedAt: "2026-01-01T00:00:00.000Z",
      totalBytes: 2048,
      reclaimScheduled: false,
      heavyDataDir: {
        configuredPath: "/Volumes/SSD/data",
        activePath: null,
        mounted: false,
        warning: null,
      },
      database: {
        breakdown: {
          turnItemsBytes: 1,
          nodesBytes: 2,
          eventsBytes: 3,
          legacyEventsBytes: 4,
          messagesBytes: 5,
          indexesBytes: 6,
          freelistBytes: 7,
        },
        fileBytes: 1024,
        walBytes: 0,
        reclaimableBytes: 0,
        eventsBytes: 512,
        projectionBytes: 512,
        activeThreadCount: 1,
        archivedThreadCount: 1,
        deletedThreadCount: 0,
        incrementalVacuumEnabled: true,
      },
      buckets: [
        {
          id: "logs" as const,
          label: "Logs",
          description: "",
          totalBytes: 1024,
          cleanableBytes: 512,
          itemCount: 2,
          cleanableItemCount: 1,
          cleanable: true,
          olderThanDaysDefault: 7,
        },
      ],
      threads: [
        {
          threadId: "t1",
          title: "Archived task",
          projectId: "p",
          projectName: "Demo",
          archived: true,
          pinned: false,
          active: false,
          isSubagent: false,
          messageCount: 3,
          turnItemCount: 3,
          estimatedBytes: 100,
          attachmentBytes: 20,
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
        {
          threadId: "t2",
          title: "Pinned task",
          projectId: "p",
          projectName: "Demo",
          archived: false,
          pinned: true,
          active: false,
          isSubagent: false,
          messageCount: 5,
          turnItemCount: 5,
          estimatedBytes: 200,
          attachmentBytes: 0,
          updatedAt: "2026-01-02T00:00:00.000Z",
        },
        {
          threadId: "t3",
          title: "Resident Butler",
          projectId: "p",
          projectName: "Demo",
          archived: false,
          pinned: false,
          active: false,
          isSubagent: false,
          protectedAssistant: true,
          messageCount: 8,
          turnItemCount: 8,
          estimatedBytes: 300,
          attachmentBytes: 0,
          updatedAt: "2026-01-03T00:00:00.000Z",
        },
      ],
      retention: {
        archivedThreadsAfterDays: null,
        providerSessionDataAfterDays: null,
        logsAfterDays: null,
        browserArtifactsAfterDays: null,
      },
    },
  });
  mocks.deleteSessionThreads.mockReset().mockResolvedValue({
    ok: true as const,
    data: {
      ok: true as const,
      deletedCount: 1,
      skippedCount: 0,
      purgedRowCount: 4,
      freedAttachmentBytes: 20,
    },
  });
  mocks.compactSessionDatabase.mockReset().mockResolvedValue({
    ok: true as const,
    data: {
      ok: true as const,
      beforeBytes: 2048,
      afterBytes: 1024,
      freedBytes: 1024,
      deletedEventCount: 2,
      purgedRowCount: 1,
      reclaimedPages: 4,
    },
  });
  mocks.cleanProviderSessionData.mockReset().mockResolvedValue({
    ok: true as const,
    data: {
      ok: true as const,
      removedCount: 1,
      freedBytes: 512,
      skippedCount: 0,
    },
  });
}

it("shows session overview and protects destructive actions behind confirmation", async () => {
  setupMocks();
  using _locale = testUiLocale("zh-CN");
  await using screen = await render(
    <SessionDataManagerCard environmentId={environmentId} canWrite />,
  );

  await expect.element(screen.getByRole("heading", { name: "会话数据管理" })).toBeVisible();
  await expect.element(screen.getByText("数据总占用")).toBeVisible();
  await expect.element(screen.getByText("Archived task")).toBeVisible();

  await expect
    .element(screen.getByRole("checkbox", { name: "选择会话 Pinned task" }))
    .toBeDisabled();
  await expect
    .element(screen.getByRole("checkbox", { name: "选择会话 Resident Butler" }))
    .toBeDisabled();
  await expect.element(screen.getByText("受保护助手", { exact: true })).toBeVisible();

  await screen.getByRole("checkbox", { name: "选择会话 Archived task" }).click();
  await screen.getByRole("button", { name: "删除已选会话" }).click();
  expect(mocks.deleteSessionThreads).not.toHaveBeenCalled();

  const deleteDialog = page.getByRole("alertdialog");
  await expect.element(deleteDialog).toBeVisible();
  await deleteDialog.getByRole("button", { name: "永久删除" }).click();
  await vi.waitFor(() =>
    expect(mocks.deleteSessionThreads).toHaveBeenCalledWith(environmentId, {
      threadIds: ["t1"],
    }),
  );

  await screen.getByRole("checkbox", { name: "轮转日志" }).click();
  await screen.getByRole("button", { name: "清理已选类别" }).click();
  expect(mocks.cleanProviderSessionData).not.toHaveBeenCalled();

  const cleanDialog = page.getByRole("alertdialog");
  await expect.element(cleanDialog).toBeVisible();
  await cleanDialog.getByRole("button", { name: "确认清理" }).click();
  await vi.waitFor(() =>
    expect(mocks.cleanProviderSessionData).toHaveBeenCalledWith(environmentId, {
      bucketIds: ["logs"],
    }),
  );

  await screen.getByRole("button", { name: "一键在线清理" }).click();
  await vi.waitFor(() => expect(mocks.compactSessionDatabase).toHaveBeenCalledWith(environmentId));
  await expect.element(screen.getByText("legacy_events")).toBeVisible();
  await expect.element(screen.getByText("外置盘未挂载")).toBeVisible();
  mocks.requestSessionReclaim.mockResolvedValue({ ok: true, data: { ok: true, scheduled: true } });
  await screen.getByRole("button", { name: "预约下次重启时缩容一次" }).click();
  await vi.waitFor(() => expect(mocks.requestSessionReclaim).toHaveBeenCalledWith(environmentId));
});
