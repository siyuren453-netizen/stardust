import { it, expect, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { testUiLocale } from "../../test/uiLocale";
import { render } from "../../test/render";
import { AiGuardPage } from "./AiGuardPage";

const fixture = vi.hoisted(() => ({
  offline: false,
  save: vi.fn(),
  importLogins: vi.fn(),
  requests: vi.fn(),
  saved: false,
  hasPassword: true,
}));
vi.mock("../env", () => ({ isElectron: true }));
vi.mock("./multiHostEnvironments", () => ({
  useMultiHostEnvironments: () => ({
    primaryEnvironmentId: "mac",
    allTargets: [{ environmentId: "mac", label: "Mac Mini" }],
  }),
}));
vi.mock("./customHttpClient", () => ({
  resolveWebCustomApiTarget: () => ({ isPrimaryTarget: true, httpBaseUrl: "http://127.0.0.1" }),
  fetchWebCustomApi: async (path: string, options: { body: string }) => {
    fixture.requests(path);
    const body = JSON.parse(options.body);
    if (path.endsWith("/guard")) {
      if (body.action !== "logs") return Response.json({});
      const blocked = body.channel === "blocked";
      return Response.json([
        {
          at: Date.now(),
          target: "api.example.org:443",
          slot: 1,
          result: blocked ? "block" : "tunnel",
          reason: blocked ? "目标不可用" : "",
          ms: 1300,
          connectMs: 82,
        },
      ]);
    }
    if (path.endsWith("/importLogins")) {
      fixture.importLogins(body);
      fixture.saved = true;
      return Response.json({ updated: 1, skipped: 0 });
    }
    if (path.endsWith("/saveLogin")) {
      fixture.save(body);
      fixture.saved = true;
      fixture.hasPassword = true;
      return Response.json({ id: "saved" });
    }
    if (path.endsWith("/loginDetail"))
      return Response.json(
        body.field === "details"
          ? { login: "sample1@example.org", label: "工作账号" }
          : { value: "synthetic-clipboard-value" },
      );
    return Response.json({
      quotaFailures: path.endsWith("/refreshQuotas") ? ["devin"] : [],
      gateway: true,
      guards: ["Claude 1", "Claude 2", "Codex"].map((name, i) => ({
        id: ["claude1", "claude2", "codex"][i],
        name,
        online: !(fixture.offline && i === 0),
        blocked: 113,
        slots: Array.from(
          { length: i === 2 ? 7 : fixture.offline && i === 0 ? 0 : 1 },
          (_, slot) => ({
            guard: ["claude1", "claude2", "codex"][i],
            id: i === 1 ? 2 : slot + 1,
            ip: "203.0.113.24",
            country: "KR",
            node: "韩国 · 家宽 03",
            active: 8,
            total: 2684,
            blocked: 113,
            ready: i !== 2 || slot !== 0,
            verified: Date.now() - (i === 2 && slot === 1 ? 120000 : 5000),
            standby: i === 2 && slot === 6,
            reason: i === 2 && slot === 0 ? "出口核验失败：出口国家不符" : "",
            risk: i === 2 && slot === 0 ? 0 : undefined,
            changes: i === 2 && slot === 0 ? 3 : undefined,
            browserGrants: i === 1 ? ["geolocation"] : [],
          }),
        ),
      })),
      accounts: Array.from({ length: 12 }, (_, i) => {
        const provider = i === 0 ? "claude" : i === 2 ? "devin" : "codex";
        return {
          provider,
          id: String(i),
          ref: String(i),
          name: i === 11 ? `sample11.${"long".repeat(12)}@example.org` : `sample${i}@example.org`,
          plan: "Pro",
          ready: true,
          state: i === 6 ? "守卫未就绪" : "运行中",
          stats:
            i === 4
              ? {
                  count: 100,
                  errors: 42,
                  success: 58,
                  limited: 0,
                  recent: { count: 10, errors: 1 },
                }
              : undefined,
          week: { used: 20, resetsAt: i === 6 ? "2099-01-02T03:00:00Z" : undefined },
          five: {
            used: 30,
            stale: provider === "claude",
            resetsAt: i === 6 ? "2099-01-01T03:00:00Z" : undefined,
          },
        };
      }),
      notes: {},
      codes: fixture.saved
        ? [
            {
              id: "saved",
              label: "工作账号",
              loginHint: "sa•••@•••",
              hasOtp: true,
              hasPassword: fixture.hasPassword,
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
it("opens just the missing password and refuses autofill for a different account", async () => {
  using _locale = testUiLocale("zh-CN");
  fixture.saved = true;
  fixture.hasPassword = false;
  fixture.save.mockReset();
  await using screen = await render(<AiGuardPage />);
  await page.getByText("密码库", { exact: true }).click();
  await page.getByRole("button", { name: "补填密码" }).click();
  const password = page.getByLabelText("密码", { exact: true });
  const login = page.getByLabelText("登录账号");
  const save = page.getByRole("button", { name: "保存", exact: true });
  await expect.element(password).toHaveFocus();
  const dialog = page.getByRole("dialog").element().getBoundingClientRect();
  const input = password.element().getBoundingClientRect();
  expect(input.left).toBeGreaterThan(dialog.left);
  expect(input.right).toBeLessThan(dialog.right);
  await expect.element(login).toHaveValue("sample1@example.org");
  await expect.element(page.getByLabelText("两步验证密钥")).not.toBeInTheDocument();
  await login.fill("another@example.org");
  await password.fill("fixture value");
  await save.click();
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("请选择 sample1@example.org 的密码");
  expect(fixture.save).not.toHaveBeenCalled();
  await login.fill("sample1@example.org");
  await save.click();
  await expect.element(page.getByRole("button", { name: "复制密码" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "复制验证码" })).toBeVisible();
  expect(fixture.save).toHaveBeenCalledExactlyOnceWith({ id: "saved", password: "fixture value" });
  expect(screen.container.textContent).not.toContain("fixture value");
});
it("previews only matching accounts in a password export, then refreshes the vault after confirmation", async () => {
  using _locale = testUiLocale("zh-CN");
  fixture.saved = false;
  fixture.importLogins.mockReset();
  await using screen = await render(<AiGuardPage />);
  await page.getByText("密码库", { exact: true }).click();
  await page.getByRole("button", { name: "导入密码" }).click();
  const input = page.getByLabelText("选择 CSV 文件");
  const file = (csv: string) => new File([csv], "export.csv", { type: "text/csv" });
  await userEvent.upload(input, file("bad-format"));
  await expect.element(page.getByRole("alert")).toBeVisible();
  const csv =
    "Title,URL,Username,Password,Notes,OTPAuth\r\nWork,https://chatgpt.com,sample1@example.org,test-value,irrelevant,\r\nOther,https://example.org,sample1@example.org,unrelated,,";
  await userEvent.upload(input, file(csv));
  await expect.element(page.getByText(/匹配到 1 个账号/)).toBeVisible();
  expect(fixture.importLogins).not.toHaveBeenCalled();
  expect(screen.container.textContent).not.toContain("test-value");
  await page.getByRole("button", { name: "确认导入" }).click();
  await expect.element(page.getByText(/已补全 1 个账号/)).toBeVisible();
  await expect.element(page.getByRole("button", { name: "复制密码" })).toBeVisible();
  expect(fixture.importLogins).toHaveBeenCalledExactlyOnceWith({
    items: [
      { account: "1", site: "chatgpt.com", login: "sample1@example.org", password: "test-value" },
    ],
  });
});
it("reads provider quotas only when the user refreshes the account overview", async () => {
  using _locale = testUiLocale("zh-CN");
  fixture.requests.mockClear();
  await using screen = await render(<AiGuardPage />);
  await expect.element(page.getByText("sample0@example.org")).toBeVisible();
  expect(fixture.requests).toHaveBeenCalledExactlyOnceWith("/api/custom/ai-guard/status");
  const account = page.getByRole("button", { name: /sample0@example.org/ });
  await account.click();
  await page.getByRole("button", { name: "刷新额度" }).click();
  await expect.element(page.getByText("Devin 额度未完全更新")).toBeVisible();
  await expect.element(account).toHaveAttribute("aria-expanded", "true");
  expect(fixture.requests).toHaveBeenLastCalledWith("/api/custom/ai-guard/refreshQuotas");
  await page.getByText("密码库", { exact: true }).click();
  expect(screen.container.textContent).not.toContain("未完全更新");
  await page.getByRole("button", { name: "刷新", exact: true }).click();
  expect(fixture.requests).toHaveBeenLastCalledWith("/api/custom/ai-guard/status");
  await page.getByText("账号", { exact: true }).click();
  await expect.element(account).toHaveAttribute("aria-expanded", "false");
});
it("shows every account with its provider mark and opens just one set of details", async () => {
  using _locale = testUiLocale("zh-CN");
  fixture.saved = false;
  await page.viewport(1120, 812);
  await using screen = await render(<AiGuardPage />);
  await expect.element(page.getByText("sample1@example.org")).toBeVisible();
  expect(screen.container.querySelector("iframe")).toBeNull();
  expect(screen.container.querySelectorAll("section h2 button")).toHaveLength(3);
  for (const element of screen.container.querySelectorAll("section h2")) {
    const logo = element.querySelector("svg");
    expect(logo?.getAttribute("viewBox")).not.toBe("0 0 24 24");
    const rows = element.closest("section")!.querySelectorAll("div > div > button[aria-expanded]");
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.querySelector("svg")?.isEqualNode(logo)).toBe(true);
      expect(row.getAttribute("aria-expanded")).toBe("false");
    }
  }
  const saveActions = page.getByRole("button", { name: "保存登录信息" });
  expect(page.getByRole("button", { name: /@example.org/ }).elements()).toHaveLength(12);
  expect(saveActions.elements()).toHaveLength(0);
  expect(screen.container.textContent).not.toContain("运行中");
  const codex = page.getByRole("button", { name: /^Codex/ });
  await expect.element(page.getByText("服务繁忙（10%）")).toBeVisible();
  const issue = page.getByRole("button", { name: /sample6@example.org/ });
  await expect.element(issue.getByText("守卫未就绪")).toBeVisible();
  expect(issue.element().textContent).toMatch(/5 小时\s*70%/);
  expect(issue.element().textContent).toMatch(/7 天\s*80%/);
  await expect.element(page.getByText("7 天重置")).not.toBeInTheDocument();
  await page.viewport(320, 720);
  const viewport = screen.container.querySelector('[data-slot="scroll-area-viewport"]')!;
  expect(viewport.scrollWidth).toBeLessThanOrEqual(viewport.clientWidth + 1);
  await issue.getByText("70%").click();
  await expect.element(issue).toHaveAttribute("aria-expanded", "true");
  await expect.element(page.getByText("5 小时重置")).toBeVisible();
  await expect.element(page.getByText("7 天重置")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "编辑备注" })).toBeVisible();
  const longAccount = page.getByRole("button", { name: /sample11\./ });
  const longName = longAccount.getByText(/sample11\./).element();
  expect(longName.scrollWidth).toBeGreaterThan(longName.clientWidth);
  longAccount.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(longAccount).toHaveAttribute("aria-expanded", "true");
  await expect.element(issue).toHaveAttribute("aria-expanded", "false");
  await expect.element(page.getByText("7 天重置")).not.toBeInTheDocument();
  expect(saveActions.elements()).toHaveLength(1);
  expect(longName.scrollWidth).toBeLessThanOrEqual(longName.clientWidth + 1);
  expect(viewport.scrollWidth).toBeLessThanOrEqual(viewport.clientWidth + 1);
  await userEvent.keyboard(" ");
  await expect.element(longAccount).toHaveAttribute("aria-expanded", "false");
  await codex.click();
  await expect.element(issue).not.toBeInTheDocument();
  await codex.click();
  await expect.element(issue).toHaveAttribute("aria-expanded", "false");
});
it("saves the selected account and keeps vault actions independent of the account list", async () => {
  using _locale = testUiLocale("zh-CN");
  fixture.saved = false;
  fixture.save.mockReset();
  fixture.requests.mockClear();
  await page.viewport(1120, 812);
  await using screen = await render(<AiGuardPage />);
  await page.getByRole("button", { name: /sample0@example.org/ }).click();
  await page.getByRole("button", { name: /sample1@example.org/ }).click();
  expect(screen.container.textContent?.match(/sample1@example.org/g)).toHaveLength(1);
  await page.getByRole("button", { name: "保存登录信息" }).click();
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await expect.element(page.getByLabelText("登录账号")).toHaveValue("sample1@example.org");
  await expect.element(page.getByLabelText("登录账号")).toHaveAttribute("autocomplete", "username");
  await expect
    .element(page.getByLabelText("密码", { exact: true }))
    .toHaveAttribute("autocomplete", "current-password");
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
  await page.viewport(320, 720);
  const viewport = screen.container.querySelector('[data-slot="scroll-area-viewport"]')!;
  expect(viewport.scrollWidth).toBeLessThanOrEqual(viewport.clientWidth + 1);
  const saved = page.getByRole("button", { name: /工作账号/ });
  await expect.element(saved).toHaveAttribute("aria-expanded", "true");
  await saved.click();
  await expect.element(page.getByRole("button", { name: "复制密码" })).not.toBeInTheDocument();
  await saved.click();
  expect(fixture.requests).not.toHaveBeenCalledWith("/api/custom/ai-guard/loginDetail");
  const passwordCopy = page.getByRole("button", { name: "复制密码" });
  const accountCopy = page.getByRole("button", { name: "复制账号" });
  const otpCopy = page.getByRole("button", { name: "复制验证码" });
  const passwordRect = passwordCopy.element().getBoundingClientRect();
  expect(passwordRect.left).toBeLessThan(accountCopy.element().getBoundingClientRect().left);
  expect(otpCopy.element().getBoundingClientRect().top).toBeLessThan(passwordRect.bottom);
  using copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await passwordCopy.click();
  await expect.element(page.getByRole("button", { name: "已复制" })).toBeVisible();
  expect(copy).toHaveBeenCalledWith("synthetic-clipboard-value");
  expect(screen.container.textContent).not.toContain("synthetic-clipboard-value");
  copy.mockRejectedValueOnce(new Error("private clipboard failure"));
  await otpCopy.click();
  await expect.element(page.getByRole("alert").getByText(/复制失败/)).toBeVisible();
  expect(screen.container.textContent).not.toContain("已复制");
  expect(screen.container.textContent).not.toContain("private clipboard failure");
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

it("keeps the global status and gives an action when an offline guard has no slots", async () => {
  using _locale = testUiLocale("zh-CN");
  fixture.offline = true;
  try {
    await using screen = await render(<AiGuardPage />);
    await page.getByText("守卫", { exact: true }).click();
    await expect.element(page.getByRole("status")).toHaveTextContent("部分阻断");
    await expect.element(page.getByText(/守卫离线.*等待恢复连接/)).toBeVisible();
    expect(screen.container.textContent).not.toContain("当前可用");
    await page.getByRole("button", { name: "Claude 2", exact: true }).click();
    await expect.element(page.getByRole("status")).toHaveTextContent("部分阻断");
    await expect.element(page.getByText("当前可用")).toBeVisible();
  } finally {
    fixture.offline = false;
  }
});

it("keeps network status separate from browser permissions and labels each log result", async () => {
  using _locale = testUiLocale("zh-CN");
  await page.viewport(390, 820);
  await using screen = await render(<AiGuardPage />);
  await page.getByText("守卫", { exact: true }).click();
  await expect.element(page.getByText("出口已核验")).toBeVisible();
  await expect.element(page.getByRole("status")).toHaveTextContent("部分阻断");
  await expect.element(page.getByText("当前可用")).toBeVisible();
  await expect.element(page.getByText("api.example.org")).toBeVisible();
  await expect.element(page.getByText("82 ms")).toBeVisible();
  window.dispatchEvent(new Event("offline"));
  await expect.element(page.getByRole("status")).toHaveTextContent("待核验");
  expect(screen.container.textContent).not.toContain("出口已核验");
  expect(screen.container.textContent).not.toContain("当前可用");
  window.dispatchEvent(new Event("online"));
  await expect.element(page.getByText("出口已核验")).toBeVisible();
  expect(screen.container.textContent).not.toContain("tunnel");
  expect(screen.container.textContent).not.toContain("槽位 1");
  await page.getByRole("button", { name: "阻断", exact: true }).click();
  await expect.element(page.getByText("已阻断", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Claude 2", exact: true }).click();
  await page.getByText("请检查浏览器权限").click();
  await expect.element(page.getByText("有允许记录：位置")).toBeVisible();
  await expect.element(page.getByText("电脑守卫无法核验")).toBeVisible();
  await page.getByRole("button", { name: "Codex", exact: true }).click();
  const blockedSlot = page.getByRole("button", { name: /槽位 1/ });
  await expect.element(blockedSlot.getByText("出口国家不符")).toBeVisible();
  expect(blockedSlot.element().textContent).toContain("请检查出口和上游节点");
  expect(blockedSlot.element().textContent).toContain("风险分 0");
  expect(blockedSlot.element().textContent).toContain("24 小时换址 3 次");
  const expired = page.getByRole("button", { name: /槽位 2/ });
  await expect.element(expired.getByText("核验已过期")).toBeVisible();
  expect(expired.element().textContent).toContain("2 分钟前核验");
  expect(expired.element().textContent).not.toContain("当前可用");
  const standby = page.getByRole("button", { name: /备用槽位/ });
  const seventh = page.getByText("槽位 7", { exact: true });
  await expect.element(seventh).not.toBeInTheDocument();
  await standby.click();
  await expect.element(seventh).toBeVisible();
  await standby.click();
  await expect.element(seventh).not.toBeInTheDocument();
  await expect.element(page.getByText("已阻断 113")).toBeVisible();
  for (const width of [390, 1120]) {
    await page.viewport(width, 820);
    const row = blockedSlot.element();
    expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth + 1);
    const status = blockedSlot.getByText("已阻断", { exact: true }).element();
    const reason = blockedSlot.getByText("出口国家不符").element();
    const exit = blockedSlot.getByText(/203\.0\.113\.24 · KR · 韩国/).element();
    expect(status.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      exit.getBoundingClientRect().top,
    );
    expect(exit.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      reason.getBoundingClientRect().top,
    );
    expect(getComputedStyle(reason).color).toBe(getComputedStyle(status).color);
    expect(getComputedStyle(reason).color).not.toBe(
      getComputedStyle(expired.getByText("核验已过期").element()).color,
    );
  }
  await page.viewport(390, 820);
  const table = screen.container.querySelector("table")!;
  expect(table.scrollWidth).toBeLessThanOrEqual(table.clientWidth + 1);
  await page.getByText("预热", { exact: true }).first().click();
  await expect.element(page.getByText("预热记录")).toBeVisible();
  await page.getByText("定时与提醒").click();
  await expect.element(page.getByRole("dialog")).toBeVisible();
});
