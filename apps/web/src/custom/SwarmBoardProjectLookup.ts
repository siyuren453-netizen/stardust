import type { EnvironmentId } from "@t3tools/contracts";
import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";

import { useProjects, useQuietThreadShells } from "../state/entities";

export interface SwarmBoardProjectTarget {
  readonly environmentId?: EnvironmentId | undefined;
  readonly swarmId: string;
  readonly conversationId: string;
  readonly projectTitle?: string | null | undefined;
  readonly members: ReadonlyArray<{ readonly conversationId: string | null }>;
}

export interface SwarmBoardProjectIndex {
  readonly byScopedCandidateId: ReadonlyMap<string, string>;
  readonly byCandidateId: ReadonlyMap<string, string>;
}

export function useSwarmBoardProjectIndex(): SwarmBoardProjectIndex {
  const projects = useProjects();
  const threadShells = useQuietThreadShells();
  const projectTitleByKey = new Map(
    projects.map((project) => {
      const display = stardustDisplayText(project.title).trim();
      return [`${project.environmentId}:${project.id}`, display] as const;
    }),
  );
  const byScopedCandidateId = new Map<string, string>();
  const byCandidateId = new Map<string, string>();
  for (const thread of threadShells) {
    const projectTitle = projectTitleByKey.get(`${thread.environmentId}:${thread.projectId}`);
    if (!projectTitle) continue;
    const ids = [
      thread.id,
      thread.activeProviderThreadId,
      thread.lineage?.rootThreadId,
      thread.lineage?.parentThreadId,
    ];
    for (const raw of ids) {
      if (typeof raw !== "string") continue;
      const normalized = raw.trim().toLowerCase();
      if (!normalized) continue;
      const scopedKey = `${thread.environmentId}:${normalized}`;
      if (!byScopedCandidateId.has(scopedKey)) {
        byScopedCandidateId.set(scopedKey, projectTitle);
      }
      if (!byCandidateId.has(normalized)) {
        byCandidateId.set(normalized, projectTitle);
      }
    }
  }
  return { byScopedCandidateId, byCandidateId };
}

export function resolveSwarmBoardProjectTitle(
  board: SwarmBoardProjectTarget,
  fallbackEnvironmentId: EnvironmentId | null | undefined,
  index: SwarmBoardProjectIndex,
): string | null {
  const explicit = board.projectTitle?.trim();
  if (explicit) return stardustDisplayText(explicit);
  const envId = board.environmentId ?? fallbackEnvironmentId ?? null;
  const candidateIds: Array<string | null | undefined> = [board.conversationId, board.swarmId];
  for (const member of board.members) {
    candidateIds.push(member.conversationId);
  }
  for (const raw of candidateIds) {
    if (typeof raw !== "string") continue;
    const normalized = raw.trim().toLowerCase();
    if (!normalized) continue;
    if (envId !== null) {
      const scoped = index.byScopedCandidateId.get(`${envId}:${normalized}`);
      if (scoped) return scoped;
    }
    const unscoped = index.byCandidateId.get(normalized);
    if (unscoped) return unscoped;
  }
  return null;
}
