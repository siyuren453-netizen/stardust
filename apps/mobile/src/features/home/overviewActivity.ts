import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { OrchestrationV2ThreadProjection, ServerProvider } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { msg } from "gt-react-native";

import { classifyBoardStatus } from "../../custom/panoramicBoard";
import { m, type MessageResolver } from "../../i18n/messages";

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

export interface OverviewThreadProviderVisual {
  readonly provider: string | null;
  readonly iconUrl?: string | null | undefined;
}

export function resolveOverviewThreadProviderVisual(
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver" | "iconUrl">> | undefined,
  thread: Pick<EnvironmentThreadShell, "providerInstanceId" | "modelSelection" | "runtime">,
): OverviewThreadProviderVisual {
  const primaryInstanceId =
    thread.runtime?.providerInstanceId ??
    thread.modelSelection?.instanceId ??
    thread.providerInstanceId;
  const matched =
    providers?.find((candidate) => candidate.instanceId === primaryInstanceId) ??
    providers?.find((candidate) => candidate.instanceId === thread.providerInstanceId);
  if (matched) {
    return { provider: matched.driver, iconUrl: matched.iconUrl };
  }
  const hints = [
    thread.runtime?.providerName,
    thread.modelSelection?.model,
    String(primaryInstanceId ?? ""),
  ]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .join(" ")
    .toLowerCase();
  if (hints.includes("claude")) return { provider: "claudeAgent" };
  if (hints.includes("antigravity") || hints.includes("gemini")) {
    return { provider: "antigravity" };
  }
  if (hints.includes("codex") || hints.includes("gpt") || hints.includes("openai")) {
    return { provider: "codex" };
  }
  if (hints.includes("cursor")) return { provider: "cursor" };
  if (hints.includes("grok")) return { provider: "grok" };
  if (hints.includes("opencode")) return { provider: "opencode" };
  if (hints.includes("kiro")) return { provider: "kiro" };
  return { provider: null };
}

export type OverviewProjectLike = {
  readonly title: string;
  readonly isScratch?: boolean | null | undefined;
};

export function resolveOverviewProjectLabel(
  project: OverviewProjectLike | null | undefined,
  resolve: MessageResolver = m,
): string {
  if (!project || project.isScratch === true) {
    return resolve(msg("No project"));
  }
  const trimmed = project.title.trim();
  if (trimmed.length === 0 || trimmed.toLowerCase() === "no project") {
    return resolve(msg("No project"));
  }
  return trimmed;
}

export function formatOverviewLocationLabel(input: {
  readonly project: OverviewProjectLike | null | undefined;
  readonly environmentLabel?: string | null | undefined;
  readonly hasMultipleEnvironments?: boolean | undefined;
  readonly resolve?: MessageResolver | undefined;
}): string {
  const projectLabel = resolveOverviewProjectLabel(input.project, input.resolve ?? m);
  const hostLabel = input.hasMultipleEnvironments ? input.environmentLabel?.trim() || null : null;
  return hostLabel ? `${projectLabel} · ${hostLabel}` : projectLabel;
}

export interface AttentionRowSummary {
  readonly kind: "error" | "approval" | "user_input";
  readonly description: string | null;
  readonly errorDetail: string | null;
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
      description: trimmedProject,
      errorDetail: normalizePreviewText(thread.runtime?.lastError),
      canReviewInline: false,
      timestamp,
    };
  }

  if (thread.hasPendingApprovals) {
    return {
      kind: "approval",
      description: trimmedProject ?? latestMessagePreview,
      errorDetail: null,
      canReviewInline: true,
      timestamp,
    };
  }

  return {
    kind: "user_input",
    description: trimmedProject ?? latestMessagePreview,
    errorDetail: null,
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
