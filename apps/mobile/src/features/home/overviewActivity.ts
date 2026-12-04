import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { classifyBoardStatus } from "../../custom/panoramicBoard";
export function overviewActivity(threads: readonly EnvironmentThreadShell[]) {
  const waiting: EnvironmentThreadShell[] = [];
  const running: EnvironmentThreadShell[] = [];
  for (const thread of threads) {
    if (thread.archivedAt || thread.deletedAt) continue;
    const status = classifyBoardStatus(thread).status;
    if (status === "error" || status === "needs_you") waiting.push(thread);
    else if (status === "running") running.push(thread);
  }
  return { waiting, running };
}
