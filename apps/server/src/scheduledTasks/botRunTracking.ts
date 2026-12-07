import { MessageId, ThreadId, type OrchestrationV2Run } from "@t3tools/contracts";
import { latestRootProviderFailure } from "@t3tools/shared/orchestrationV2ThreadError";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { BOT_RUN_ACTIONS, type BotRunStart } from "../custom/botHomeRuns.ts";
import type { BotHomeService } from "../custom/botHomeService.ts";
import {
  isTerminalRunStatus,
  type ThreadManagementService,
} from "../orchestration-v2/ThreadManagementService.ts";

type Homes = BotHomeService["Service"];
type Threads = ThreadManagementService["Service"];
type Shell = NonNullable<Effect.Success<ReturnType<Threads["getThreadShell"]>>>;

const parentOf = (thread: Shell) =>
  thread.lineage.relationshipToParent === "subagent" ? thread.lineage.parentThreadId : null;

export const resolveRunBot = Effect.fn("BotRuns.resolveBot")(function* (
  homes: Homes,
  threads: Threads,
  thread: Shell,
) {
  let current: Shell | null = thread;
  const visited = new Set<ThreadId>();
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    const parent: ThreadId | null = current.assistantConversationOf ?? parentOf(current);
    if (parent) {
      current = yield* threads.getThreadShell(parent);
    } else {
      return yield* homes.byThread(current.id);
    }
  }
  return null;
});

export const finishTrackedBotRun = Effect.fn("BotRuns.finishTrackedRun")(function* (
  homes: Homes,
  threads: Threads,
  botId: string,
  id: string,
  run: OrchestrationV2Run,
) {
  if (!isTerminalRunStatus(run.status)) return;
  const finishedAt = run.completedAt ? DateTime.formatIso(run.completedAt) : undefined;
  if (run.status === "completed") {
    const { messages } = yield* threads
      .getThreadRecords(run.threadId, ["messages"], {
        messageRoles: ["assistant"],
        messageRunIds: [run.id],
      })
      .pipe(Effect.orElseSucceed(() => ({ messages: [] })));
    const summary = messages.findLast((message) => message.text.trim() && !message.streaming)?.text;
    yield* homes.recordRunFinish(botId, id, { status: "completed", finishedAt, summary });
    return;
  }
  const { turnItems } = yield* threads
    .getThreadRecords(run.threadId, ["turnItems"], {
      turnItemRunId: run.id,
      turnItemTypes: ["error"],
      turnItemStatuses: ["failed"],
    })
    .pipe(Effect.orElseSucceed(() => ({ turnItems: [] })));
  yield* homes.recordRunFinish(botId, id, {
    status: run.status === "failed" ? "failed" : "cancelled",
    finishedAt,
    error: latestRootProviderFailure(run, turnItems)?.message,
  });
});

export function watchBotRuns(homes: Homes, threads: Threads) {
  return Stream.runForEach(threads.streamDomainEvents, (event) => {
    if (event.type !== "run.created" && event.type !== "run.updated") return Effect.void;
    const run = event.payload;
    const terminal = isTerminalRunStatus(run.status);
    if (event.type !== "run.created" && !terminal) return Effect.void;
    if (run.userMessageId.startsWith("scheduled-task-message:")) return Effect.void;
    const action = /^bot-action:(tidy|look_around):/u.exec(run.userMessageId)?.[1];
    if (!action && run.ordinal !== 1 && !run.delegatedTaskId) return Effect.void;
    return Effect.gen(function* () {
      const thread = yield* threads.getThreadShell(run.threadId);
      if (!thread) return;
      const parentThreadId = parentOf(thread);
      const trigger =
        action === "tidy" || action === "look_around"
          ? action
          : parentThreadId
            ? "delegated"
            : null;
      if (!trigger) return;
      const bot = yield* resolveRunBot(homes, threads, thread);
      if (!bot) return;
      const id = run.userMessageId;
      const input: BotRunStart = {
        id,
        trigger,
        title:
          trigger === "tidy" || trigger === "look_around"
            ? BOT_RUN_ACTIONS[trigger].title
            : thread.title,
        threadId: thread.id,
        parentThreadId,
        startedAt: DateTime.formatIso(run.requestedAt),
      };
      yield* homes.recordRunStart(bot.id, input);
      if (terminal) yield* finishTrackedBotRun(homes, threads, bot.id, id, run);
    }).pipe(Effect.catch((cause) => Effect.logWarning("Could not record Bot run", { cause })));
  }).pipe(Effect.catch((cause) => Effect.logWarning("Bot run tracking stopped", { cause })));
}

export const recoverBotRuns = Effect.fn("BotRuns.recover")(
  function* (homes: Homes, threads: Threads) {
    const bots = yield* homes.list();
    for (const bot of bots) {
      const { runs } = yield* homes.listRuns(bot.id);
      for (const run of runs) {
        if (
          run.status !== "running" ||
          !run.threadId ||
          !["tidy", "look_around", "delegated"].includes(run.trigger)
        )
          continue;
        const threadId = ThreadId.make(run.threadId);
        const thread = yield* threads.getThreadShell(threadId);
        if (!thread || thread.deletedAt) {
          yield* homes.recordRunFinish(bot.id, run.id, { status: "cancelled" });
          continue;
        }
        const records = yield* threads.getProjectThreadRecords(
          { projectId: thread.projectId, threadId },
          ["runs"],
          {
            runUserMessageId: MessageId.make(run.id),
          },
        );
        const stored = records.runs.findLast((entry) => entry.userMessageId === run.id);
        if (stored) yield* finishTrackedBotRun(homes, threads, bot.id, run.id, stored);
        else yield* homes.recordRunFinish(bot.id, run.id, { status: "cancelled" });
      }
    }
  },
  Effect.catch((cause) => Effect.logWarning("Could not recover Bot runs", { cause })),
);
