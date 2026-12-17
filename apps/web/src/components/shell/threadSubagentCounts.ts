import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  summarizeThreadSubagents as summarizeSharedThreadSubagents,
  type ThreadSubagentSummary,
} from "@t3tools/client-runtime/state/thread-subagent-summary";

export type { ThreadSubagentSummary } from "@t3tools/client-runtime/state/thread-subagent-summary";

export function summarizeThreadSubagents(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyMap<string, ThreadSubagentSummary> {
  return summarizeSharedThreadSubagents(threads);
}
