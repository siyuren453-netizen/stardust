import {
  EnvironmentId,
  type StorageTidyActionInput,
  type StorageTidyState,
} from "@t3tools/contracts";
import { page } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import { testUiLocale } from "../../../test/uiLocale";
import { render } from "../../../test/render";
import "~/index.css";
import { UsageDiskChip } from "../usage/UsageDiskChip";
import { fixtureResultState, fixtureState } from "./storageTidy.fixture";

const ENVIRONMENT = EnvironmentId.make("workstation");

const hoisted = vi.hoisted(() => ({
  idle: undefined as unknown,
  run: undefined as unknown,
  serverOs: "darwin" as "darwin" | "windows" | "linux",
}));

vi.mock(import("~/i18n/useUiText"), async () => {
  const { uiText } = await import("~/i18n");
  return {
    useUiText: () => (source: string, values?: Readonly<Record<string, unknown>>) =>
      uiText(source, values, "zh-CN"),
  };
});
vi.mock(import("~/state/server"), async (original) => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const actual = await original();
  const { fixtureState: initial } = await import("./storageTidy.fixture");
  const queried = Atom.make(AsyncResult.success(initial));
  hoisted.idle = initial;
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      storageTidyState: (() => queried) as never,
      storageTidyAct: {
        ...actual.serverEnvironment.storageTidyAct,
        permissionAtom: () => Atom.make(true),
      } as never,
      updateSettings: {
        ...actual.serverEnvironment.updateSettings,
        permissionAtom: () => Atom.make(true),
      },
    },
  };
});
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: () => ENVIRONMENT,
  useEnvironments: (() => ({ environments: [] })) as never,
}));
vi.mock(import("../settings/SettingsScopeContext"), async (original) => ({
  ...(await original()),
  useOptionalSettingsScope: (() => {
    const environment = {
      environmentId: ENVIRONMENT,
      label: "Workstation",
      serverConfig: {
        environment: {
          platform: { os: hoisted.serverOs },
        },
      },
    };
    return {
      scope: { kind: "environment", environmentId: ENVIRONMENT },
      search: {},
      groups: [],
      environments: [environment],
      connectedEnvironments: [environment],
      targets: [],
      target: null,
      singleEnvironment: true,
      deviceOnly: false,
      selectScope: () => undefined,
      environment,
    };
  }) as never,
}));
vi.mock(import("~/custom/sessionDataClient"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    getSessionDataOverview: vi.fn(async () => ({
      ok: true as const,
      data: {
        scannedAt: "2026-01-01T00:00:00.000Z",
        totalBytes: 2048,
        database: {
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
        ],
        retention: {
          archivedThreadsAfterDays: null,
          providerSessionDataAfterDays: null,
          logsAfterDays: null,
          browserArtifactsAfterDays: null,
        },
      },
    })),
  };
});
vi.mock(import("~/custom/SubagentArchiveCard"), () => ({
  SubagentArchiveCard: () => <></>,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => (value: unknown) =>
    (hoisted.run as (v: unknown) => unknown)(value)) as never,
}));

import { StorageTidyEnvironment, StorageTidySettingsPanel } from "./StorageTidyPage";

it("scan → results → clean sends only ids the user chose, never reminders", async () => {
  using _locale = testUiLocale("zh-CN");
  const calls: StorageTidyActionInput[] = [];
  const executing: StorageTidyState = { ...fixtureResultState, phase: "executing" };
  hoisted.run = async ({ input }: { input: StorageTidyActionInput }) => {
    calls.push(input);
    return { _tag: "Success", value: input.action === "scan" ? fixtureResultState : executing };
  };
  await using screen = await render(<StorageTidyEnvironment environmentId={ENVIRONMENT} />);
  await expect.element(page.getByRole("heading", { name: "存储与清理", level: 1 })).toBeVisible();
  await expect.element(page.getByRole("heading", { name: "会话数据管理" })).toBeVisible();
  await page.getByRole("button", { name: /^扫描/ }).click();
  expect(calls).toEqual([{ action: "scan" }]);
  await expect.element(page.getByTestId("tidy-results")).toBeVisible();

  // A 看一眼 item joins the preselected 放心清 items.
  await page.getByRole("checkbox", { name: "选择 Codex 会话记录" }).click();
  await page.getByRole("button", { name: "清理已选项" }).click();
  expect(calls).toEqual([{ action: "scan" }]);
  await page.getByRole("alertdialog").getByRole("button", { name: "清理已选项" }).click();
  const execute = calls.find((call) => call.action === "execute");
  if (execute?.action !== "execute") throw new Error("execute was not sent");
  expect(execute.rescue).toBe(true);
  expect(execute.itemIds).toContain("sess-codex");
  expect(execute.itemIds).toContain("mole-developer");
  for (const forbidden of ["wt-dirty", "t3-data", "build-dirty", "wt-unmerged"])
    expect(execute.itemIds).not.toContain(forbidden);
  await expect.element(page.getByText("正在清理…").first()).toBeVisible();
  expect(screen.container.querySelector('[data-mode="executing"]')).not.toBeNull();
});

it("macOS shows the storage panel, session data manager card, and usage disk chip", async () => {
  using _locale = testUiLocale("zh-CN");
  hoisted.serverOs = "darwin";
  const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  try {
    await using screen = await render(
      <>
        <StorageTidySettingsPanel />
        <UsageDiskChip environmentId={ENVIRONMENT} />
      </>,
      { router: "/settings/storage" },
    );
    await expect.element(page.getByRole("heading", { name: "存储与清理", level: 1 })).toBeVisible();
    await expect.element(page.getByRole("heading", { name: "会话数据管理" })).toBeVisible();
    await expect.element(page.getByText("Archived task")).toBeVisible();
    const chip = screen.container.querySelector<HTMLAnchorElement>(
      '[data-testid="usage-disk-chip"]',
    )!;
    expect(chip.textContent).toContain("磁盘剩余 40.0 GB");
    expect(chip.getAttribute("href")).toBe("/settings/storage");
    expect(fixtureState.volumes[0]?.internal).toBe(true);
  } finally {
    platform.mockRestore();
  }
});

it("Windows shows storage cleanup, session data manager card, and the usage disk chip", async () => {
  using _locale = testUiLocale("zh-CN");
  hoisted.serverOs = "windows";
  const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
  try {
    await using screen = await render(
      <>
        <StorageTidySettingsPanel />
        <UsageDiskChip environmentId={ENVIRONMENT} />
      </>,
      { router: "/settings/storage" },
    );
    await expect.element(page.getByRole("heading", { name: "存储与清理", level: 1 })).toBeVisible();
    await expect.element(page.getByRole("heading", { name: "会话数据管理" })).toBeVisible();
    await expect.element(page.getByText("数据总占用")).toBeVisible();
    await expect.element(page.getByText("Archived task")).toBeVisible();
    const chip = screen.container.querySelector<HTMLAnchorElement>(
      '[data-testid="usage-disk-chip"]',
    )!;
    expect(chip).not.toBeNull();
    expect(chip.textContent).toContain("磁盘剩余 40.0 GB");
    expect(chip.getAttribute("href")).toBe("/settings/storage");
  } finally {
    platform.mockRestore();
  }
});

it("unsupported platforms show the macOS and Windows availability notice", async () => {
  using _locale = testUiLocale("zh-CN");
  hoisted.serverOs = "linux";
  const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  try {
    await using _screen = await render(<StorageTidySettingsPanel />, {
      router: "/settings/storage",
    });
    await expect
      .element(page.getByRole("heading", { name: "存储与清理目前支持 macOS 与 Windows" }))
      .toBeVisible();
  } finally {
    platform.mockRestore();
  }
});
