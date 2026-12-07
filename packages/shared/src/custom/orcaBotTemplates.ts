// Adapted from Orca. See the MIT license in ./orca-bots/LICENSE.
import type { BotMascotId } from "./orcaBotMascots.ts";
import { templateLabelsZh } from "./orca-bots/names.zh.ts";
import type { BotScheduleDraft } from "./orcaBotTypes.ts";
import { BOT_TEMPLATES_CODING } from "./orca-bots/coding.ts";
import { BOT_TEMPLATES_OPS, BOT_TEMPLATES_PERSONAL } from "./orca-bots/ops-personal.ts";
import { BOT_TEMPLATES_PLANNING } from "./orca-bots/planning.ts";
import { BOT_TEMPLATES_RELEASES } from "./orca-bots/releases.ts";
import { BOT_TEMPLATES_SUPPORT } from "./orca-bots/support.ts";

type AutomationEventSource = "github" | "linear" | "slack" | "calendar" | "webhook";
type BotPackageConnector = "github" | "linear" | "slack" | "google" | "composio";

export const BOT_TEMPLATE_CATEGORIES = [
  "coding",
  "releases",
  "support",
  "planning",
  "ops",
  "personal",
] as const;
export type BotTemplateCategory = (typeof BOT_TEMPLATE_CATEGORIES)[number];

/** Our own small skills, shared across templates; the host writes each into the new bot's home. */
export const BOT_TEMPLATE_SKILLS = [
  "pr-review-checklist",
  "bug-reproduction",
  "ci-failure-triage",
  "release-readiness",
  "release-notes-style",
  "dependency-upgrade",
  "security-checklist",
  "issue-triage",
  "feedback-themes",
  "status-brief",
  "spec-format",
  "incident-timeline",
  "workspace-hygiene",
] as const;
export type BotTemplateSkill = (typeof BOT_TEMPLATE_SKILLS)[number];

/** A schedule made with the bot, turned off. `rrule` is any schedule the scheduler parses (cron here). */
type ScheduleDefinition = {
  id: string;
  /** When it runs, as the template page says it ("Mondays at 9 AM"). */
  when: string;
  /** What it posts ("New advisories and major versions"). */
  what: string;
  rrule: string;
  prompt: string;
};

/** An event automation the bot offers in its first chat: it needs a repo or channel only the owner knows. */
export type BotTemplateEvent = {
  id: string;
  /** "When you’re asked to review a pull request: review it and post here". */
  name: string;
  source: AutomationEventSource;
  event: string;
  prompt: string;
};

export type BotTemplateDefinition = {
  id: string;
  category: BotTemplateCategory;
  name: string;
  /** One line: what a bot made from it does. */
  line: string;
  /** What it does in its first chat. */
  firstChat: string;
  /** The picture a new bot from it starts with. */
  mascot: BotMascotId;
  watches: string;
  does: string;
  reports: string;
  connectors: readonly BotPackageConnector[];
  schedules: readonly ScheduleDefinition[];
  events: readonly BotTemplateEvent[];
  skills: readonly BotTemplateSkill[];
  /** What Orca can't do for it yet, in plain words; the bot explains the manual step. */
  needsSetup?: string;
  /** Two lines of what such a bot posts. */
  example: readonly [string, string];
};

export type BotTemplate = Omit<BotTemplateDefinition, "schedules"> & {
  readonly nameZh: string;
  readonly descriptionZh: string;
  readonly soul: string;
  readonly schedules: readonly BotScheduleDraft[];
};

export function botTemplateSoul(
  name: string,
  template: Pick<BotTemplateDefinition, "name" | "line" | "watches" | "does" | "reports">,
): string {
  return (
    [
      `# ${name}`,
      template.line,
      "## How I work\n\n" +
        [
          `- Watches: ${template.watches}`,
          `- Does: ${template.does}`,
          `- Reports: ${template.reports}`,
          `- Started from the ${template.name} template.`,
        ].join("\n"),
      "## Never\n\n- Change anything (comments, labels, pull requests, posts anywhere but here) until my owner says I can. I start by reading and reporting only.",
      "",
    ]
      .join("\n\n")
      .trimEnd() + "\n"
  );
}

export const BOT_TEMPLATES: readonly BotTemplate[] = [
  ...BOT_TEMPLATES_CODING,
  ...BOT_TEMPLATES_RELEASES,
  ...BOT_TEMPLATES_SUPPORT,
  ...BOT_TEMPLATES_PLANNING,
  ...BOT_TEMPLATES_OPS,
  ...BOT_TEMPLATES_PERSONAL,
].map((template) => ({
  ...template,
  nameZh: templateLabelsZh[template.id]![0],
  descriptionZh: templateLabelsZh[template.id]![1],
  soul: botTemplateSoul(template.name, template),
  schedules: template.schedules.map((schedule) => ({ ...schedule, enabled: false })),
}));

export function botTemplate(id: string | null | undefined): BotTemplate | null {
  return BOT_TEMPLATES.find((entry) => entry.id === id) ?? null;
}

export { BOT_TEMPLATE_SKILL_TEXT } from "./orca-bots/skills.ts";
