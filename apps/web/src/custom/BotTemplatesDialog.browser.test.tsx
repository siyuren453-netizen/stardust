import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../test/render";
import { BotTemplatesDialog } from "./BotTemplatesDialog";
import { BOT_TEMPLATES } from "@t3tools/shared/custom/orca-bot-templates";

vi.mock("./BotSetupForm", () => ({
  BotSetupForm: ({ name }: { name: string }) => <output>{name}</output>,
  saveTemplateBot: vi.fn(),
}));

it("finds a template by its localized name and shows its details before setup", async () => {
  const template = BOT_TEMPLATES.find((entry) => entry.schedules.length > 0)!;
  await using _screen = await render(
    <BotTemplatesDialog environmentId={EnvironmentId.make("remote")} onClose={() => undefined} />,
  );
  await page.getByRole("textbox", { name: "Search templates" }).fill(template.nameZh);
  await page.getByRole("button", { name: new RegExp(template.name) }).click();
  await expect.element(page.getByText("Example conversation")).toBeVisible();
  await expect.element(page.getByText("Paused schedule drafts")).toBeVisible();
  await page.getByRole("button", { name: "Use template" }).click();
  await expect.element(page.getByRole("status").getByText(template.name)).toBeVisible();
});
