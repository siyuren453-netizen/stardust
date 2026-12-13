import { it, expect, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { testUiLocale } from "../../test/uiLocale";
import { render } from "../../test/render";
import { AiGuardPage } from "./AiGuardPage";

const fixture = vi.hoisted(() => ({
  save: vi.fn(),
  saved: false,
}));
vi.mock("../env", () => ({ isElectron: true }));
vi.mock("./multiHostEnvironments", () => ({
  useMultiHostEnvironments: () => ({
    primaryEnvironmentId: "mac",
    allTargets: [{ environmentId: "mac", label: "Mac Mini" }],
  }),
}));
vi.mock("./customHttpClient", () => ({
  fetchWebCustomApi: async (path: string, options: { body: string }) => {
    const body = JSON.parse(options.body);
    if (path.endsWith("/saveLogin")) {
      fixture.save(body);
      fixture.saved = true;
      return Response.json({ id: "saved" });
    }
    if (path.endsWith("/loginDetail"))
      return Response.json(
        body.field === "details"
          ? { login: "sample1@example.org", label: "工作账号" }
          : { value: "synthetic-clipboard-value" },
      );
    return Response.json({
      gateway: true,
      guards: ["Claude 1", "Claude 2", "Codex"].map((name, i) => ({
        id: ["claude1", "claude2", "codex"][i],
        name,
        online: true,
        slots: [],
      })),
      accounts: ["claude", "codex", "devin"].map((provider, i) => ({
        provider,
        id: String(i),
        ref: String(i),
        name: "sample" + i + "@example.org",
        plan: "Pro",
        ready: true,
        state: "运行中",
        week: { used: 20 },
        five: { used: 30, stale: provider === "claude" },
      })),
      notes: {},
      codes: fixture.saved
        ? [
            {
              id: "saved",
              label: "工作账号",
              loginHint: "sa•••@•••",
              hasOtp: true,
              hasPassword: true,
              account: "1",
            },
          ]
        : [],
      history: [],
      config: {},
      busy: false,
    });
  },
}));
it("renders a native overview with real provider marks, expandable actions and no iframe", async () => {
  using _locale = testUiLocale("zh-CN");
  fixture.saved = false;
  fixture.save.mockReset();
  await page.viewport(1120, 812);
  await using screen = await render(<AiGuardPage />);
  await expect.element(page.getByText("sample1@example.org")).toBeVisible();
  expect(screen.container.querySelector("iframe")).toBeNull();
  expect(screen.container.querySelectorAll("section h2 svg")).toHaveLength(3);
  await page.getByText("sample1@example.org").click();
  await expect.element(page.getByRole("button", { name: "保存登录信息" })).toBeVisible();
  await page.getByRole("button", { name: "保存登录信息" }).click();
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await expect.element(page.getByLabelText("登录账号")).toHaveValue("sample1@example.org");
  await expect
    .element(page.getByLabelText("密码", { exact: true }))
    .toHaveAttribute("type", "password");
  await expect.element(page.getByLabelText("两步验证密钥")).toHaveAttribute("type", "password");
  await page.getByLabelText("名称", { exact: true }).fill("工作账号");
  await page.getByLabelText("密码", { exact: true }).fill("fixture value");
  await page.getByLabelText("两步验证密钥").fill("fixture input");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect.element(page.getByText("登录信息已保存")).toBeVisible();
  expect(fixture.save).toHaveBeenCalledWith(
    expect.objectContaining({
      account: "1",
      label: "工作账号",
      login: "sample1@example.org",
      password: "fixture value",
      secret: "fixture input",
    }),
  );
  await expect.element(page.getByText("待刷新", { exact: true })).toBeVisible();
  await page.getByText("密码库", { exact: true }).click();
  await expect.element(page.getByText("工作账号")).toBeVisible();
  expect(screen.container.textContent).not.toContain("@example.org");
  using copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await page.getByRole("button", { name: "复制密码" }).click();
  await expect.element(page.getByRole("button", { name: "已复制" })).toBeVisible();
  expect(copy).toHaveBeenCalledWith("synthetic-clipboard-value");
  expect(screen.container.textContent).not.toContain("synthetic-clipboard-value");
  await page.getByRole("button", { name: "编辑", exact: true }).click();
  await expect.element(page.getByLabelText("登录账号")).toHaveValue("sample1@example.org");
  await expect.element(page.getByLabelText("密码", { exact: true })).toHaveValue("");
  await expect.element(page.getByLabelText("两步验证密钥")).toHaveValue("");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect.element(page.getByText("登录信息已保存")).toBeVisible();
  const edited = fixture.save.mock.calls.at(-1)?.[0];
  expect(edited.id).toBe("saved");
  expect(edited).not.toHaveProperty("secret");
  expect(edited).not.toHaveProperty("password");
});
