import type { BotImportPreviewPlan } from "@t3tools/shared/custom/orca-bot-types";
import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../test/render";
import { BotImportDialog } from "./BotImportDialog";
import { botHomeClient } from "./botHomeClient";

vi.mock("./botHomeClient", () => ({ botHomeClient: vi.fn() }));
vi.mock("./BotSetupForm", () => ({
  BotSetupForm: ({ name }: { name: string }) => <output>{name}</output>,
}));

it("scans the selected machine, previews paused schedules and skipped files, and carries the result into setup", async () => {
  const host = EnvironmentId.make("remote");
  const plan: BotImportPreviewPlan = {
    sourcePath: "/host/orca/writer",
    name: "Writer",
    comesOver: {
      soul: true,
      memoryFactCount: 2,
      memoryTopicCount: 1,
      skills: ["writing"],
      avatar: "mascot:J1",
      schedules: [
        {
          id: "weekly",
          when: "Mondays",
          what: "Write the summary",
          rrule: "0 8 * * 1",
          prompt: "Write",
          enabled: false,
        },
      ],
    },
    staysBehind: { sensitiveFiles: 1, redactedLines: 2, unsupportedConnectors: ["Slack"] },
  };
  const api: Pick<ReturnType<typeof botHomeClient>, "sources" | "preview"> = {
    sources: async () => [
      {
        app: "orca",
        home: "/host/orca",
        bots: [{ name: "Writer", agent: "orca", path: "writer", absolutePath: plan.sourcePath }],
      },
    ],
    preview: async (sourcePath) => {
      expect(sourcePath).toBe(plan.sourcePath);
      return plan;
    },
  };
  vi.mocked(botHomeClient).mockImplementation((environmentId) => {
    expect(environmentId).toBe(host);
    return api as ReturnType<typeof botHomeClient>;
  });
  await using _screen = await render(
    <BotImportDialog environmentId={host} onClose={() => undefined} />,
  );
  await page.getByRole("button", { name: /Writer/ }).click();
  await expect.element(page.getByText("2 facts, 1 memory topics", { exact: false })).toBeVisible();
  await expect.element(page.getByText("Mondays · Write the summary")).toBeVisible();
  await expect.element(page.getByText("1 sensitive files, 2 redacted lines")).toBeVisible();
  await page.getByRole("button", { name: "Continue import" }).click();
  await expect.element(page.getByRole("status").getByText("Writer")).toBeVisible();
});
