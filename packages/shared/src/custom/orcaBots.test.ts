import { expect, it } from "vite-plus/test";
import {
  BOT_MASCOT_IDS,
  isBotMascotAvatar,
  mascotAvatar,
  parseBotMascot,
  pickBotMascotForSeed,
} from "./orcaBotMascots.ts";
import {
  addBotMemoryFact,
  dropBotMemoryFact,
  parseBotMemoryFacts,
  soulDescription,
  starterSoul,
} from "./orcaBotSoul.ts";
import {
  BOT_TEMPLATE_CATEGORIES,
  BOT_TEMPLATE_SKILLS,
  BOT_TEMPLATE_SKILL_TEXT,
  BOT_TEMPLATES,
  botTemplate,
} from "./orcaBotTemplates.ts";

it("keeps the 20 Orca avatars and assigns a stable default", () => {
  expect(BOT_MASCOT_IDS).toEqual([
    "A1",
    "B1",
    "D1",
    "E1",
    "F1",
    "G1",
    "H1",
    "H2",
    "I1",
    "J1",
    "K2",
    "L2",
    "M1",
    "N1",
    "O1",
    "P3",
    "Q1",
    "R3",
    "S2",
    "T1",
  ]);
  for (const id of BOT_MASCOT_IDS) expect(parseBotMascot(mascotAvatar(id))).toBe(id);
  expect(isBotMascotAvatar("mascot:ZZ")).toBe(false);
  expect(parseBotMascot(" A1")).toBeNull();
  const picks = Array.from({ length: 100 }, (_, i) => pickBotMascotForSeed(String(i)));
  expect(new Set(picks).size).toBeGreaterThan(1);
  expect(picks).not.toContain("S2");
  expect(picks[42]).toBe(pickBotMascotForSeed("42"));
});

it("ships the 24 source templates with their skills and disabled drafts", () => {
  expect(BOT_TEMPLATES.map(({ id }) => id)).toEqual([
    "pr-review",
    "bug-investigation",
    "dependency-updates",
    "unreviewed-work",
    "workspace-cleanup",
    "security-check",
    "release",
    "release-notes",
    "ci-failures",
    "deploy-watch",
    "support",
    "feedback",
    "bug-intake",
    "issue-triage",
    "briefing",
    "docs-upkeep",
    "spec-drafts",
    "backlog-cleanup",
    "incident-notes",
    "oncall-handoff",
    "followup",
    "standup",
    "email-digest",
    "meeting-prep",
  ]);
  expect(new Set(BOT_TEMPLATES.map(({ category }) => category))).toEqual(
    new Set(BOT_TEMPLATE_CATEGORIES),
  );
  expect(Object.keys(BOT_TEMPLATE_SKILL_TEXT).sort()).toEqual([...BOT_TEMPLATE_SKILLS].sort());
  for (const template of BOT_TEMPLATES) {
    expect(botTemplate(template.id)).toBe(template);
    expect(template.nameZh).toMatch(/\p{Script=Han}/u);
    expect(template.descriptionZh).toMatch(/\p{Script=Han}/u);
    expect(template.example.every(Boolean)).toBe(true);
    expect(soulDescription(template.soul)).toBe(template.line);
    expect(template.soul).toContain(template.does);
    expect(template.soul).toContain("## Never");
    expect(BOT_MASCOT_IDS).toContain(template.mascot);
    for (const skill of template.skills)
      expect(BOT_TEMPLATE_SKILL_TEXT[skill]).toContain("name: " + skill);
    for (const draft of template.schedules)
      expect(draft).toMatchObject({
        enabled: false,
        rrule: expect.any(String),
        prompt: expect.any(String),
      });
  }
});

it("preserves headings, fences and metadata when adding, matching and forgetting facts", () => {
  expect(soulDescription(starterSoul("Amy"))).toBeNull();
  expect(soulDescription("# Bot\r\n\r\nFirst\r\nparagraph\r\n\r\nOther")).toBe("First paragraph");
  const old = "# Memory\r\n\r\n```\r\n- code\r\n```\r\n- 2026-01-02 Uses tea · from: chat\r\n";
  expect(parseBotMemoryFacts(old)).toEqual([
    { date: "2026-01-02", source: "chat", text: "Uses tea", line: 5 },
  ]);
  expect(addBotMemoryFact(old, "Uses   tea", "2026-12-07")).toBe(old);
  const next = addBotMemoryFact(old, "Likes\nwater", "2026-12-07");
  expect(parseBotMemoryFacts(next).map(({ text }) => text)).toEqual(["Likes water", "Uses tea"]);
  expect(dropBotMemoryFact(next, "- 2026-12-07 Likes water")).toEqual({ text: old, dropped: 1 });
  expect(dropBotMemoryFact(old, "code").dropped).toBe(0);
});
