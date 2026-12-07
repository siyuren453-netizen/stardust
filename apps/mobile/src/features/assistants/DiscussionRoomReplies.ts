import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { environmentThreadDetails } from "../../state/threads";
import { buildThreadFeed } from "../../lib/threadActivity";

function discussionRepliesAtom(environmentId: EnvironmentId, threadIds: string) {
  return Atom.make((get) => {
    const result = new Map<string, string>();
    const completed = new Set<string>();
    for (const raw of JSON.parse(threadIds) as string[]) {
      const thread = get(
        environmentThreadDetails.threadAtom({ environmentId, threadId: ThreadId.make(raw) }),
      );
      if (!thread) continue;
      const projection = thread.projection;
      const runMessages = new Map(projection.runs.map((run) => [run.id, run.userMessageId]));
      for (const run of projection.runs) {
        if (run.completedAt && run.userMessageId) completed.add(run.userMessageId);
      }
      for (const entry of buildThreadFeed(projection.visibleTurnItems, {
        attempts: projection.attempts,
        nodes: projection.nodes,
      })) {
        if (entry.type !== "message" || entry.message.role !== "assistant" || !entry.message.runId)
          continue;
        const id = runMessages.get(entry.message.runId);
        if (id && entry.message.text)
          result.set(id, [result.get(id), entry.message.text].filter(Boolean).join("\n"));
      }
    }
    return { answers: result, completed };
  });
}

export const roomRepliesByEnvironment = Atom.family((environmentId: EnvironmentId) =>
  Atom.family((threadIds: string) => discussionRepliesAtom(environmentId, threadIds)),
);
