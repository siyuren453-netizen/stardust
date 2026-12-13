import { it, expect, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../test/render";
import { AiGuardPage } from "./AiGuardPage";

vi.mock("../env", () => ({ isElectron: true }));
vi.mock("./multiHostEnvironments", () => ({
  useMultiHostEnvironments: () => ({
    primaryEnvironmentId: "mac",
    allTargets: [{ environmentId: "mac", label: "Mac Mini" }],
  }),
}));
vi.mock("./customHttpClient", () => ({
  fetchWebCustomApi: async () =>
    Response.json({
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
        five: { used: 30 },
      })),
      notes: {},
      codes: [],
      history: [],
      config: {},
      busy: false,
    }),
}));
it("renders a native overview with real provider marks, expandable actions and no iframe", async () => {
  await page.viewport(1120, 812);
  await using screen = await render(<AiGuardPage />);
  await expect.element(page.getByText("sample1@example.org")).toBeVisible();
  expect(screen.container.querySelector("iframe")).toBeNull();
  expect(screen.container.querySelectorAll("section h2 svg")).toHaveLength(3);
  await page.getByText("sample1@example.org").click();
  await expect.element(page.getByRole("button", { name: "绑定验证码" })).toBeVisible();
  await page.getByRole("button", { name: "绑定验证码" }).click();
  await expect.element(page.getByRole("dialog")).toBeVisible();
});
