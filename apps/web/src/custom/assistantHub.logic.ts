import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts";

export function isAvailableAssistant(
  thread: EnvironmentThreadShell,
  environmentId: EnvironmentId | null,
): boolean {
  return (
    thread.environmentId === environmentId &&
    thread.assistantProfile !== undefined &&
    thread.deletedAt == null &&
    thread.archivedAt == null
  );
}

export function matchesAssistant(thread: EnvironmentThreadShell, query: string): boolean {
  const search = query.trim().normalize("NFKC").toLocaleLowerCase();
  return [
    thread.title,
    thread.assistantProfile?.role,
    thread.modelSelection.model,
    thread.assistantReply?.text,
  ].some((value) => value?.normalize("NFKC").toLocaleLowerCase().includes(search));
}
