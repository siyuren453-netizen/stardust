import { expect, it, vi } from "vite-plus/test";
import { BOT_TEMPLATES } from "@t3tools/shared/custom/orca-bot-templates";
import type { BotImportPreviewPlan } from "@t3tools/shared/custom/orca-bot-types";
import type { BotHomeClient } from "../../custom/botHomeClient";
import { initializeMobileBot, searchMobileBotTemplates } from "./mobileBotProvisioning";

it("shows all 24 templates across five groups and searches the localized names", () => {
  const groups = searchMobileBotTemplates("");
  expect(groups).toHaveLength(5);
  expect(
    groups
      .flatMap((entry) => entry.templates)
      .map((entry) => entry.id)
      .sort(),
  ).toEqual(BOT_TEMPLATES.map((entry) => entry.id).sort());
  const template = BOT_TEMPLATES.find((entry) => entry.category === "personal")!;
  expect(searchMobileBotTemplates(template.nameZh).at(-1)?.templates).toContain(template);
});

it("initializes a template from its counted catalog ID and imports the confirmed host path", async () => {
  const client = {
    list: vi.fn<BotHomeClient["list"]>().mockResolvedValue([]),
    save: vi.fn<BotHomeClient["save"]>(),
    import: vi.fn<BotHomeClient["import"]>(),
  };
  const template = BOT_TEMPLATES[0]!;
  const preview: BotImportPreviewPlan = {
    sourcePath: "/host/.orca/bots/chosen",
    name: "Imported",
    comesOver: {
      soul: true,
      memoryFactCount: 1,
      memoryTopicCount: 0,
      skills: [],
      schedules: [],
      avatar: null,
    },
    staysBehind: { sensitiveFiles: 2, redactedLines: 0, unsupportedConnectors: [] },
  };
  await initializeMobileBot(client, "template-thread", {
    kind: "template",
    template,
    name: template.nameZh,
  });
  await initializeMobileBot(client, "import-thread", { kind: "import", preview, name: "My Bot" });
  expect(client.save).toHaveBeenCalledWith("template-thread", {
    templateId: template.id,
    threadId: "template-thread",
    name: template.nameZh,
  });
  expect(client.import).toHaveBeenCalledOnce();
  expect(client.import).toHaveBeenCalledWith({
    threadId: "import-thread",
    sourcePath: preview.sourcePath,
    name: "My Bot",
  });
});
