import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import * as Option from "effect/Option";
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

export interface AttentionRowSummary {
  readonly kind: "error" | "approval" | "user_input";
  readonly description: string | null;
  readonly canReviewInline: boolean;
  readonly timestamp: string;
}

const MAX_ATTENTION_PREVIEW_CHARS = 96;

function normalizePreviewText(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const collapsed = raw.replace(/\s+/gu, " ").trim();
  if (collapsed.length === 0) return null;
  if (collapsed.length <= MAX_ATTENTION_PREVIEW_CHARS) return collapsed;
  return `${collapsed.slice(0, MAX_ATTENTION_PREVIEW_CHARS - 1).trimEnd()}…`;
}

export function summarizeAttentionThread(
  thread: EnvironmentThreadShell,
  projectTitle?: string | null,
): AttentionRowSummary {
  const failed = classifyBoardStatus(thread).status === "error";
  const trimmedProject = projectTitle?.trim() || null;
  const latestMessagePreview = normalizePreviewText(thread.source?.latestVisibleMessage?.text);
  const timestamp = thread.pendingRequestCreatedAt ?? thread.updatedAt;

  if (failed) {
    return {
      kind: "error",
      description: normalizePreviewText(thread.runtime?.lastError) ?? trimmedProject,
      canReviewInline: false,
      timestamp,
    };
  }

  if (thread.hasPendingApprovals) {
    return {
      kind: "approval",
      description: trimmedProject ?? latestMessagePreview,
      canReviewInline: true,
      timestamp,
    };
  }

  return {
    kind: "user_input",
    description: trimmedProject ?? latestMessagePreview,
    canReviewInline: false,
    timestamp,
  };
}

export interface ThreadProjectionSnapshotState {
  readonly status: string;
  readonly data: Option.Option<OrchestrationV2ThreadProjection>;
}

export interface ThreadProjectionReader {
  readonly subscribe: (listener: (state: ThreadProjectionSnapshotState) => void) => () => void;
}

export const ON_DEMAND_PROJECTION_TIMEOUT_MS = 2_500;

export function readThreadProjectionOnce(
  reader: ThreadProjectionReader,
  timeoutMs = ON_DEMAND_PROJECTION_TIMEOUT_MS,
): Promise<OrchestrationV2ThreadProjection | null> {
  return new Promise((resolve) => {
    let settled = false;
    let unsubscribe: (() => void) | null = null;
    const finish = (projection: OrchestrationV2ThreadProjection | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const release = unsubscribe;
      unsubscribe = null;
      release?.();
      resolve(projection);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    unsubscribe = reader.subscribe((state) => {
      const projection = Option.getOrNull(state.data);
      if (projection !== null) {
        finish(projection);
        return;
      }
      if (state.status === "deleted" || state.status === "error") {
        finish(null);
      }
    });
    if (settled && unsubscribe) {
      const release = unsubscribe;
      unsubscribe = null;
      release();
    }
  });
}
