import { BOT_TEMPLATES, type BotTemplate } from "@t3tools/shared/custom/orca-bot-templates";
import type { BotImportPreviewPlan } from "@t3tools/shared/custom/orca-bot-types";
import type { BotHomeClient } from "../../custom/botHomeClient";

export const MOBILE_BOT_TEMPLATE_GROUPS = [
  "coding",
  "releases",
  "support",
  "planning",
  "ops",
] as const;

export function searchMobileBotTemplates(search: string) {
  const query = search.trim().toLowerCase();
  return MOBILE_BOT_TEMPLATE_GROUPS.map((category) => ({
    category,
    templates: BOT_TEMPLATES.filter((template) => {
      const group = template.category === "personal" ? "ops" : template.category;
      return (
        group === category &&
        [template.name, template.nameZh, template.line, template.descriptionZh].some((value) =>
          value.toLowerCase().includes(query),
        )
      );
    }),
  }));
}

export type MobileBotProvisionRequest =
  | { kind: "template"; template: BotTemplate; name: string }
  | { kind: "import"; preview: BotImportPreviewPlan; name: string };

export async function initializeMobileBot(
  client: Pick<BotHomeClient, "list" | "save" | "import">,
  threadId: string,
  request: MobileBotProvisionRequest,
) {
  const existing = (await client.list()).find((bot) => bot.threadId === threadId);
  if (request.kind === "template") {
    return client.save(existing?.id ?? threadId, {
      threadId,
      name: request.name,
      templateId: request.template.id,
    });
  }
  if (existing) return existing;
  return client.import({ sourcePath: request.preview.sourcePath, name: request.name, threadId });
}
