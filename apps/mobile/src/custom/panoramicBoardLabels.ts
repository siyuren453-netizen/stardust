import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../i18n/messages";

export type BoardStatus = "running" | "needs_you" | "done" | "error";
export type BoardRange = "today" | "7d" | "30d" | "all";
export type BoardBucket = "all" | "needs_you" | "running" | "done" | "error";
export type BoardRelationKind =
  | "subagent"
  | "delegated"
  | "side_chat"
  | "workflow_step"
  | "assistant_conversation";

export const BOARD_NO_PROJECT_KEY = "__no_project__";

export interface BoardStatusInfo {
  readonly status: BoardStatus;
  readonly label: string;
}

export type BoardSwarmStatus = "active" | "completed";
export type BoardSwarmMemberState = "running" | "waiting" | "stopped" | "killed";

export function parseTimestampMs(raw: string | null | undefined): number {
  if (!raw) return 0;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function boardShortTitle(
  raw: string | null | undefined,
  maxChars = 22,
  resolve: MessageResolver = m,
): string {
  const cleaned = (raw ?? "").replace(/\s+/g, " ").trim();
  if (cleaned.length === 0) return resolve(msg("Parent task"));
  const chars = Array.from(cleaned);
  if (chars.length <= maxChars) return cleaned;
  return `${chars.slice(0, Math.max(1, maxChars - 1)).join("")}…`;
}

export function boardShortModelName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const segments = trimmed.split("/");
  return segments.at(-1) ?? trimmed;
}

export function isNoProjectLabel(name: string | null | undefined, isScratch?: boolean): boolean {
  if (isScratch === true) return true;
  const trimmed = name?.trim() ?? "";
  return trimmed.length === 0 || trimmed.toLowerCase() === "no project";
}

export function projectDisplayName(
  name: string | null | undefined,
  isScratch?: boolean,
  resolve: MessageResolver = m,
): string {
  if (isNoProjectLabel(name, isScratch)) {
    return resolve(msg("No project"));
  }
  return name!.trim();
}

export function classifyBoardStatus(
  thread: EnvironmentThreadShell,
  resolve: MessageResolver = m,
): BoardStatusInfo {
  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") {
    return { status: "needs_you", label: resolve(msg("Needs approval")) };
  }
  if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input") {
    return { status: "needs_you", label: resolve(msg("Needs reply")) };
  }
  if (thread.pendingSubagentRequest != null) {
    return { status: "needs_you", label: resolve(msg("Needs attention")) };
  }
  if (thread.interactionMode === "plan" && thread.hasActionableProposedPlan) {
    return { status: "needs_you", label: resolve(msg("Plan ready")) };
  }
  if ((thread.pendingGuestMessageCount ?? 0) > 0) {
    return { status: "needs_you", label: resolve(msg("Needs review")) };
  }
  if (threadRuntimeIsActive(thread.runtime)) {
    const runtimeStatus = thread.runtime?.status;
    if (runtimeStatus === "preparing" || runtimeStatus === "starting") {
      return { status: "running", label: resolve(msg("Starting")) };
    }
    if (runtimeStatus === "queued") {
      return { status: "running", label: resolve(msg("Queued")) };
    }
    if (runtimeStatus === "waiting" || thread.blockedOnThreadWait) {
      return {
        status: "running",
        label: resolve(msg("Waiting", { $context: "thread status" })),
      };
    }
    return { status: "running", label: resolve(msg("Running")) };
  }
  if (backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks)) {
    return {
      status: "running",
      label: resolve(msg("Background", { $context: "task running in background" })),
    };
  }
  if (thread.settledOverride === "settled") {
    return {
      status: "done",
      label: resolve(msg("Settled", { $context: "task status" })),
    };
  }
  const latestRunStatus = thread.latestRun?.status;
  if (latestRunStatus === "completed") {
    return { status: "done", label: resolve(msg("Completed")) };
  }
  if (
    latestRunStatus === "interrupted" ||
    latestRunStatus === "cancelled" ||
    latestRunStatus === "rolled_back"
  ) {
    return { status: "done", label: resolve(msg("Stopped")) };
  }
  if (latestRunStatus === "failed" || thread.runtime?.status === "failed") {
    return { status: "error", label: resolve(msg("Failed")) };
  }
  if (thread.runtime?.lastError != null) {
    return { status: "error", label: resolve(msg("Connection error")) };
  }
  return { status: "done", label: resolve(msg("Idle")) };
}

export function boardStatus(thread: EnvironmentThreadShell): BoardStatus {
  return classifyBoardStatus(thread).status;
}

export function formatBoardRelativeTime(
  isoTimestamp: string | null | undefined,
  nowMs: number,
  resolve: MessageResolver = m,
): string {
  const targetMs = parseTimestampMs(isoTimestamp);
  if (targetMs <= 0) return "";
  const deltaSeconds = Math.max(0, Math.floor((nowMs - targetMs) / 1000));
  if (deltaSeconds < 45) return resolve(msg("Just now"));
  const minutes = Math.max(1, Math.floor(deltaSeconds / 60));
  if (minutes < 60) return resolve(msg("{minutes}m ago", { minutes }));
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return resolve(msg("{hours}h ago", { hours }));
  const days = Math.floor(hours / 24);
  if (days < 30) return resolve(msg("{days}d ago", { days }));
  const target = new Date(targetMs);
  const month = String(target.getMonth() + 1).padStart(2, "0");
  const day = String(target.getDate()).padStart(2, "0");
  return `${month}-${day}`;
}

export interface BoardErrorSummary {
  readonly summary: string;
  readonly detail: string;
  readonly matched: boolean;
}

const BOARD_ERROR_SUMMARY_RULES: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly summary: string;
}> = [
  {
    pattern:
      /rate[\s_-]*limit|too many requests|\b429\b|insufficient[\s_-]*quota|quota|exhausted|capacity|overloaded|billing|credit/i,
    summary: msg("Quota or rate limit reached. Try again later."),
  },
  {
    pattern:
      /unauthoriz|forbidden|\b401\b|\b403\b|invalid[\s_-]*(api[\s_-]*)?key|auth(entication|orization)?(\s+(failed|error|required))?|token[\s_-]*(expired|invalid)|expired[\s_-]*token|login[\s_-]*required|not[\s_-]*logged[\s_-]*in|sign[\s_-]*in|credential/i,
    summary: msg("Sign-in or authorization expired. Re-authenticate to continue."),
  },
  {
    pattern: /timed?\s*out|timeout|etimedout|deadline[\s_-]*exceeded|aborterror|took too long/i,
    summary: msg("Request timed out. Try again later."),
  },
  {
    pattern:
      /context[\s_-]*(length|window)|maximum context|too many tokens|token limit|payload too large|\b413\b/i,
    summary: msg("Context is too long. Start a new task to continue."),
  },
  {
    pattern:
      /econnrefused|econnreset|enotfound|enetunreach|ehostunreach|fetch failed|network(\s+error)?|socket(\s+(hang\s+up|closed))?|connection[\s_-]*(refused|reset|closed|lost|failed)|websocket|disconnected|offline|unable to connect|cannot connect|\bdns\b/i,
    summary: msg("Network error. Check your host or connection."),
  },
  {
    pattern:
      /provider[\s_-]*session|(failed to|cannot|unable to)\s+(open|start|create)\b.*session|session[\s_-]*(failed|closed|ended|terminated|disconnected|error)|\bacp\b|\bspawn\b|\benoent\b|child process|exited with code|not installed|command not found|executable not found/i,
    summary: msg("Failed to start provider session. Retry or switch models."),
  },
  {
    pattern: /\b50[0234]\b|internal server error|bad gateway|service unavailable|upstream/i,
    summary: msg("Server temporarily unavailable. Try again later."),
  },
  {
    pattern: /\beacces\b|\beperm\b|permission denied|access denied/i,
    summary: msg("Permission denied. Check folder and access settings."),
  },
];

export function summarizeBoardError(
  rawError: string | null | undefined,
  resolve: MessageResolver = m,
): BoardErrorSummary | null {
  const detail = rawError?.trim() ?? "";
  if (detail.length === 0) return null;

  for (const rule of BOARD_ERROR_SUMMARY_RULES) {
    if (rule.pattern.test(detail)) {
      return {
        summary: resolve(rule.summary),
        detail,
        matched: true,
      };
    }
  }

  const firstLine =
    detail
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? detail;
  const cleaned = firstLine
    .replace(/^(?:(?:Unhandled|Rpc|Provider|Runtime)?Error)\s*:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();

  return {
    summary: cleaned.length > 0 ? cleaned : detail,
    detail,
    matched: false,
  };
}

export function classifySwarmMemberState(
  input: {
    readonly phase: string;
    readonly killed?: boolean | undefined;
  },
  resolve: MessageResolver = m,
): { readonly state: BoardSwarmMemberState; readonly label: string } {
  const phase = input.phase.trim().toUpperCase();
  if (input.killed === true || phase === "KILLED") {
    return {
      state: "killed",
      label: resolve(msg("Ended", { $context: "swarm member state" })),
    };
  }
  if (phase === "RUNNING" || phase === "WORKING" || phase === "ACTIVE") {
    return { state: "running", label: resolve(msg("Running")) };
  }
  if (phase === "WAITING" || phase === "IDLE") {
    return {
      state: "waiting",
      label: resolve(msg("Waiting", { $context: "swarm member state" })),
    };
  }
  return { state: "stopped", label: resolve(msg("Stopped")) };
}

export function formatSwarmMemberSummary(
  swarm: {
    readonly runningMembers: number;
    readonly waitingMembers: number;
    readonly killedMembers: number;
    readonly stoppedMembers: number;
    readonly totalMembers: number;
  },
  resolve: MessageResolver = m,
): string {
  const parts: string[] = [];
  if (swarm.runningMembers > 0) {
    parts.push(resolve(msg("{count} running", { count: swarm.runningMembers })));
  }
  if (swarm.waitingMembers > 0) {
    parts.push(resolve(msg("{count} waiting", { count: swarm.waitingMembers })));
  }
  const finishedCount = swarm.killedMembers + swarm.stoppedMembers;
  if (finishedCount > 0) {
    parts.push(resolve(msg("{count} ended", { count: finishedCount })));
  }
  if (parts.length === 0) {
    return swarm.totalMembers > 0
      ? resolve(
          msg("{count, plural, one {{count} member} other {{count} members}}", {
            count: swarm.totalMembers,
          }),
        )
      : resolve(msg("No members"));
  }
  return parts.join(" · ");
}
