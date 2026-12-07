import { ProviderInstanceId, type OrchestrationV2AppThread } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, it } from "@effect/vitest";
import {
  buildAssistantContext,
  buildBotHomeContext,
  prepareSpecialistsInjection,
} from "./assistantContext.ts";

it("includes the bot home and skill names while capping the injected soul and memory", () => {
  const text = buildBotHomeContext({
    homeDir: "/state/bots/research",
    soul: "Research\n" + "x".repeat(10_000) + "trailing soul",
    memory: Array.from({ length: 204 }, (_, i) => "Fact " + i).join("\n"),
    skills: Array.from({ length: 52 }, (_, i) => ({ name: "skill-" + i, content: "full skill" })),
  });
  expect(text).toContain("/state/bots/research");
  expect(text).toContain("Research");
  expect(text).toContain("Fact 199");
  expect(text).toContain("skill-49");
  expect(text).not.toMatch(/trailing soul|Fact 200|skill-50|full skill/u);
  expect(text.length).toBeLessThan(12_000);
});

it("guides a Bot to ask for decisions, track progress, and keep long-term memory", () => {
  const text = buildBotHomeContext({
    homeDir: "/state/bots/research",
    soul: "",
    memory: "",
    skills: [],
  });
  expect(text).toContain('bot_item_upsert with kind="question", status="needs_you", and options');
  expect(text).toContain("bot_item_comment to record progress");
  expect(text).toContain("bot_memory_write to keep durable facts");
  expect(text).toContain("tool_search");
  const profile = buildAssistantContext(
    { name: "Assistant", profile: { kind: "assistant", role: "Research", instructions: "" } },
    [],
  );
  expect(profile).not.toContain("bot_item_upsert");
});

it.effect(
  "sends complete specialists on first prompt, registry changes and session recreation",
  () =>
    Effect.gen(function* () {
      const butler = {
        name: "Butler",
        profile: { kind: "butler", role: "Coordinator", instructions: "" },
      } as const;
      const specialists = Array.from(
        { length: 45 },
        (_, index) =>
          ({
            title: `Specialist ${index}`,
            assistantProfile: {
              kind: "assistant",
              role: "Reviewer",
              instructions: "Review",
              references: "Notes",
              rules: "Verify",
            },
            modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "model" },
          }) as OrchestrationV2AppThread,
      );
      const prepare = (threads: ReadonlyArray<OrchestrationV2AppThread>, hash?: string) =>
        prepareSpecialistsInjection(
          `${buildAssistantContext(butler, threads)}\n\nUser message:\nReview this`,
          hash,
        );
      const first = yield* prepare(specialists);
      expect(first?.text).toContain('"name":"Specialist 44"');
      expect(first?.text).toContain('"target":{"providerInstanceId":"codex","model":"model"}');
      expect(first?.text).toContain('"references":"Notes","rules":"Verify"');
      const same = yield* prepare(specialists, first?.hash);
      expect(same?.text).not.toContain("Specialists available in this environment");
      expect(same?.text).toContain("User message:\nReview this");
      const updated = yield* prepare(specialists.slice(0, -1), first?.hash);
      expect(updated?.hash).not.toBe(first?.hash);
      expect(updated?.text).toContain('"name":"Specialist 43"');
      expect((yield* prepare(specialists))?.text).toBe(first?.text);
    }),
);

it.effect("loads specialists beyond the 40-row projection preview during provider injection", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      CREATE TABLE orchestration_v2_projection_threads
        (thread_id TEXT, title TEXT, payload_json TEXT, archived_at TEXT, deleted_at TEXT)
    `;
    for (let i = 0; i < 41; i++) {
      const title = `Specialist-${i.toString().padStart(2, "0")}`;
      const payload = {
        title,
        assistantProfile: { kind: "assistant", role: "Reviewer", instructions: "Review" },
        modelSelection: { instanceId: "codex", model: "model" },
      };
      yield* sql`
        INSERT INTO orchestration_v2_projection_threads
          (thread_id, title, payload_json) VALUES (${title}, ${title}, ${JSON.stringify(payload)})
      `;
    }
    const preview = buildAssistantContext(
      {
        name: "Butler",
        profile: { kind: "butler", role: "Coordinator", instructions: "" },
      },
      [],
    );
    const injection = yield* prepareSpecialistsInjection(preview, undefined, sql);
    expect(injection?.text).toContain('"name":"Specialist-40"');
    const unchanged = yield* prepareSpecialistsInjection(preview, injection?.hash, sql);
    expect(unchanged?.text).not.toContain("Specialists available in this environment");
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
