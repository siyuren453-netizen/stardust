// @effect-diagnostics nodeBuiltinImport:off - hashes the exact provider-facing specialist JSON.
import * as NodeCrypto from "node:crypto";
import { type AssistantProfile, OrchestrationV2AppThread } from "@t3tools/contracts";
import { loadedBotMemoryLines } from "@t3tools/shared/custom/orca-bot-soul";
import type { BotHomeContext } from "@t3tools/shared/custom/orca-bot-types";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

const PROFILE_PREFIX = "Use this user-configured assistant profile for this request: ";
const SPECIALISTS_PREFIX = "Specialists available in this environment: ";
const SPECIALISTS_INSTRUCTIONS =
  "When the user asks you to hand off work, use delegate_task with the requested specialist's target. Include that specialist's name, role, instructions, references and rules in the task and use their name in its title. Report actual results from the resulting task.";
const BOT_HOME_INSTRUCTIONS =
  "Use bot_home_read for your Bot Home summary and bot_items_list to find work items. " +
  'When a decision needs the user, use bot_item_upsert with kind="question", status="needs_you", and options containing the choices. ' +
  "Use bot_item_comment to record progress and bot_item_upsert to create or update work. " +
  "Use bot_memory_write to keep durable facts and bot_skills_list to find your skills. " +
  "If these tools are deferred, find them with tool_search.";

export function buildBotHomeContext(bot: BotHomeContext): string {
  const memory = loadedBotMemoryLines(bot.memory).lines.join("\n");
  const bounded = (content: string) =>
    content.length <= 8_000 ? content : content.slice(0, 8_000) + "…";
  return (
    BOT_HOME_INSTRUCTIONS +
    "\n" +
    "Use this local bot home for this request. Read further notes and skill instructions from its files as needed. " +
    JSON.stringify({
      homeDir: bot.homeDir,
      "SOUL.md": bounded(bot.soul),
      "MEMORY.md": bounded(memory),
      skills: bot.skills.slice(0, 50).map(({ name }) => name),
    })
  );
}

export function buildAssistantContext(
  assistant: { readonly name: string; readonly profile: AssistantProfile },
  threads: ReadonlyArray<OrchestrationV2AppThread>,
): string {
  const identity = JSON.stringify({
    name: assistant.name,
    role: assistant.profile.role,
    instructions: assistant.profile.instructions,
    references: assistant.profile.references || undefined,
    rules: assistant.profile.rules || undefined,
  });
  const profile = `${PROFILE_PREFIX}${identity}`;
  if (assistant.profile.kind !== "butler") return profile;

  return [
    profile,
    SPECIALISTS_INSTRUCTIONS,
    SPECIALISTS_PREFIX + serializeSpecialists(threads),
  ].join("\n\n");
}

function serializeSpecialists(
  threads: ReadonlyArray<
    Pick<OrchestrationV2AppThread, "title" | "assistantProfile" | "modelSelection">
  >,
): string {
  const specialists = threads.flatMap((thread) =>
    thread.assistantProfile?.kind === "assistant" &&
    thread.assistantProfile.allowDelegation !== false
      ? [
          {
            name: thread.title,
            role: thread.assistantProfile.role,
            instructions: thread.assistantProfile.instructions,
            references: thread.assistantProfile.references || undefined,
            rules: thread.assistantProfile.rules || undefined,
            target: {
              providerInstanceId: thread.modelSelection.instanceId,
              model: thread.modelSelection.model,
              ...(thread.modelSelection.options === undefined
                ? {}
                : { options: thread.modelSelection.options }),
            },
          },
        ]
      : [],
  );
  return JSON.stringify(specialists);
}

const { title, assistantProfile, modelSelection } = OrchestrationV2AppThread.fields;
const decodeThread = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ title, assistantProfile, modelSelection })),
);
const specialistSection = `\n\n${SPECIALISTS_INSTRUCTIONS}\n\n${SPECIALISTS_PREFIX}`;

export const prepareSpecialistsInjection = Effect.fn(
  "AssistantContext.prepareSpecialistsInjection",
)(function* (text: string, previousHash: string | undefined, sql?: SqlClient.SqlClient) {
  if (!text.startsWith(PROFILE_PREFIX)) return undefined;
  const start = text.indexOf(specialistSection);
  if (start === -1 || text.indexOf("\n") !== start) return undefined;
  const jsonStart = start + specialistSection.length;
  const separator = text.indexOf("\n", jsonStart);
  const end = separator === -1 ? text.length : separator;
  let json = text.slice(jsonStart, end);
  if (sql !== undefined) {
    const fullList = yield* Effect.gen(function* () {
      const rows = yield* sql<{ readonly payload_json: string }>`
          SELECT payload_json FROM orchestration_v2_projection_threads
          WHERE deleted_at IS NULL AND archived_at IS NULL
            AND json_extract(payload_json, '$.assistantProfile.kind') = 'assistant'
          ORDER BY title, thread_id
        `;
      return yield* Effect.forEach(rows, ({ payload_json }) => decodeThread(payload_json));
    }).pipe(Effect.option);
    if (fullList._tag === "Some") json = serializeSpecialists(fullList.value);
    else return undefined;
  }
  const hash = NodeCrypto.createHash("sha256").update(json).digest("hex");
  const section = hash === previousHash ? "" : specialistSection + json;
  return { hash, text: text.slice(0, start) + section + text.slice(end) };
});
