import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../test/render";
import { testUiLocale } from "../../test/uiLocale";
import { PersonalBackupCard } from "./PersonalBackupCard";
import {
  CONFIG_BACKUP_SCHEMA,
  CONFIG_BACKUP_VERSION,
  MODEL_EFFORT_MEMORY_STORAGE_KEY,
} from "./configBackup";

it("keeps a later edit when the user undoes an imported settings file", async () => {
  using _locale = testUiLocale("zh-CN");
  const key = MODEL_EFFORT_MEMORY_STORAGE_KEY;
  const original = localStorage.getItem(key);
  try {
    localStorage.removeItem(key);
    await using screen = await render(<PersonalBackupCard />);
    const input = screen.container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const raw = JSON.stringify({
      schema: CONFIG_BACKUP_SCHEMA,
      version: CONFIG_BACKUP_VERSION,
      entries: { [key]: { model: "high" } },
    });
    await userEvent.upload(input, new File([raw], "settings.json", { type: "application/json" }));
    await screen.getByRole("button", { name: "确认还原" }).click();
    expect(localStorage.getItem(key)).toBe(JSON.stringify({ model: "high" }));
    const edited = JSON.stringify({ model: "medium" });
    localStorage.setItem(key, edited);
    await screen.getByRole("button", { name: "撤销", exact: false }).click();
    await expect.element(screen.getByText("已撤销还原，保留了之后修改的设置。")).toBeVisible();
    expect(localStorage.getItem(key)).toBe(edited);
  } finally {
    if (original === null) localStorage.removeItem(key);
    else localStorage.setItem(key, original);
  }
});

it("reports a download that could not start instead of confirming the export", async () => {
  using _locale = testUiLocale("zh-CN");
  await using screen = await render(<PersonalBackupCard />);
  using _download = vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    throw new Error("download unavailable");
  });
  await screen.getByRole("button", { name: "导出备份" }).click();
  await expect.element(screen.getByText("备份下载未能启动，请重试。")).toBeVisible();
});
