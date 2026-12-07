// @effect-diagnostics nodeBuiltinImport:off - uses the native UUID generator for local records.
import * as NodeCrypto from "node:crypto";
import {
  buildBotRunTree,
  type BotBackgroundRunRecord,
  type BotRunPage,
} from "@t3tools/shared/custom/orca-bot-types";
import {
  BOT_DOCUMENT_BYTES,
  fileInfo,
  ownPath,
  readBotText,
  writeBotFile,
} from "./botHomeFiles.ts";

export const BOT_RUN_LIMIT = 100;

export const BOT_RUN_ACTIONS = {
  tidy: {
    title: "Tidy up memory",
    prompt:
      "Review your MEMORY.md and topic notes. Merge duplicates, keep useful facts, and summarize what changed.",
  },
  look_around: {
    title: "Look around the project",
    prompt:
      "Look around this project. Summarize how it is organized and save durable, useful facts to your memory.",
  },
} as const;

export const botActionId = (trigger: keyof typeof BOT_RUN_ACTIONS) =>
  `bot-action:${trigger}:${NodeCrypto.randomUUID()}`;

export type BotRunStart = Pick<BotBackgroundRunRecord, "trigger" | "title"> &
  Partial<
    Pick<BotBackgroundRunRecord, "id" | "startedAt" | "threadId" | "parentThreadId" | "scheduleId">
  >;

export type BotRunFinish = {
  readonly status: Exclude<BotBackgroundRunRecord["status"], "running">;
  readonly finishedAt?: string | undefined;
  readonly summary?: string | null | undefined;
  readonly error?: string | null | undefined;
};

export async function readBotRuns(home: string): Promise<readonly BotBackgroundRunRecord[]> {
  const path = await ownPath(home, "runs.json");
  const content = await readBotText(path, 4 * BOT_DOCUMENT_BYTES);
  if (content !== null) return JSON.parse(content) as readonly BotBackgroundRunRecord[];
  if (await fileInfo(path)) throw new Error("Unable to read Bot run history");
  return [];
}

export function botRunPage(
  all: readonly BotBackgroundRunRecord[],
  root: string | null,
  offset: number,
  limit: number,
): BotRunPage {
  const runs = all.slice(offset, offset + limit);
  return {
    runs,
    tree: buildBotRunTree(
      all.flatMap(({ threadId, parentThreadId, title }) =>
        threadId && threadId !== root && parentThreadId
          ? [{ threadId, parentThreadId, title }]
          : [],
      ),
    ),
    nextOffset: offset + runs.length < all.length ? offset + runs.length : null,
  };
}

export function startBotRun(
  botId: string,
  input: BotRunStart,
  now: string,
): BotBackgroundRunRecord {
  return {
    id: input.id ?? NodeCrypto.randomUUID(),
    botId,
    trigger: input.trigger,
    title: input.title.trim().slice(0, 300),
    status: "running",
    startedAt: input.startedAt ?? now,
    finishedAt: null,
    summary: null,
    threadId: input.threadId ?? null,
    parentThreadId: input.parentThreadId ?? null,
    scheduleId: input.scheduleId ?? null,
    error: null,
  };
}

export function finishBotRun(
  run: BotBackgroundRunRecord,
  input: BotRunFinish,
  now: string,
): BotBackgroundRunRecord {
  return {
    ...run,
    status: input.status,
    finishedAt: input.finishedAt ?? now,
    summary: input.summary?.trim().slice(0, 2_000) || null,
    error: input.error?.trim().slice(0, 1_000) || null,
  };
}

export async function writeBotRuns(home: string, runs: readonly BotBackgroundRunRecord[]) {
  await writeBotFile(await ownPath(home, "runs.json"), JSON.stringify(runs) + "\n");
}
