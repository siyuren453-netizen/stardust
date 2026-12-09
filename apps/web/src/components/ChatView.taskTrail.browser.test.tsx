import { createMemoryHistory } from "@tanstack/react-router";
import { NodeId, ProviderDriverKind, TurnItemId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { refreshTheme } from "~/hooks/useTheme";
import { startI18n, whenLocaleReady } from "~/i18n/runtime";
import { getRouter } from "~/router";
import { applyThemePalette } from "~/themePalette";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";
import { testUiLocale } from "../../test/uiLocale";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it.each([
  [1280, 800],
  [1440, 900],
])("keeps delegated work clear of the capsule and composer at %i × %i", async (width, height) => {
  using _locale = testUiLocale("zh-CN");
  await page.viewport(width, height);
  const thread = threadWithHistory("release", 8);
  const last = thread.items.findLast((item) => item.type === "assistant_message")!;
  const shortTitle = "v1.2.6 最终包重建（含 Windows 修复）";
  const title =
    width === 1280
      ? shortTitle
      : shortTitle +
        "：重新构建安装包、核对数字签名和校验值，验证升级、卸载与回滚流程，再汇总所有平台的发布验收结果。" +
        "逐项记录各系统上的首次安装、覆盖安装和卸载结果，对照发布说明核实每项修复，登记仍需处理的问题。";
  const child = threadWithHistory("windows-build", 1);
  using _environment = installFakeEnvironment([
    {
      ...thread,
      title: "微光发布",
      runs: [
        ...thread.runs.slice(0, -1),
        { ...thread.runs.at(-1)!, status: "waiting", completedAt: null },
      ],
      items: [
        ...thread.items,
        ...Array.from({ length: 6 }, (_, index) => ({
          ...last,
          type: "file_search" as const,
          id: TurnItemId.make(`search-${index}`),
          ordinal: last.ordinal + index + 1,
          pattern: "*.tsx",
        })),
        {
          ...last,
          type: "subagent",
          id: TurnItemId.make("delegate"),
          subagentId: NodeId.make("windows-build"),
          origin: "app_owned",
          driver: ProviderDriverKind.make("codex"),
          providerInstanceId: thread.runs.at(-1)!.providerInstanceId,
          childThreadId: child.id,
          ordinal: last.ordinal + 7,
          status: "running",
          completedAt: null,
          startedAt: null,
          title,
          prompt: title,
          result: null,
        },
      ],
    },
    {
      ...child,
      title,
      providerSubagentOf: thread.id,
      runs: [{ ...child.runs[0]!, status: "running", completedAt: null }],
    },
  ]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "zh",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  startI18n();
  await whenLocaleReady();
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using app = await render(<AppRoot router={router} />, { router: false });
  const inspector = page.getByRole("complementary", { name: "会话上下文" });
  const delegated = inspector.getByText(title, { exact: true });
  await expect.element(delegated).toBeVisible();
  // Direction A places delegated subagents and task progress in the right context inspector,
  // with no floating capsule or subagent bar above the composer.
  await expect.element(page.getByRole("region", { name: "当前子智能体" })).not.toBeInTheDocument();
  expect(document.querySelector("[data-plan-capsule]")).toBeNull();
  using _theme = { [Symbol.dispose]: () => refreshTheme() };
  const composer = app.container.querySelector("[data-chat-composer-form]")!;
  for (const appearance of ["light", "dark"] as const) {
    document.documentElement.classList.toggle("dark", appearance === "dark");
    applyThemePalette("stardust", appearance);
    await vi.waitFor(() => {
      const inspectorBox = inspector.element().getBoundingClientRect();
      const composerBox = composer.getBoundingClientRect();
      expect(composerBox.right).toBeLessThanOrEqual(inspectorBox.left + 1);
    });
  }
  await expect.element(inspector.getByRole("button", { name: /^(?:打开|进入) / })).toBeVisible();
});
