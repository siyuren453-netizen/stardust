import {
  type BuildProgressReport,
  type OrchestrationV2TurnItem,
  type ThreadId,
  type RunId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as BuildProgressService from "./buildProgressService.ts";

const MAX_TIMESTAMP_MS = 8.64e15;

export type BuildPlatform = BuildProgressReport["platform"];

export type BuildStageKey = "preparing" | "building" | "packaging" | "signing" | "finalizing";

export interface BuildCommandClassification {
  readonly platform: BuildPlatform;
  readonly label: string;
  readonly stage: BuildStageKey;
  readonly percent: number;
  readonly version: string;
}

export interface WorkspaceBuildMetadata {
  readonly packageVersion?: string | undefined;
  readonly tauriVersion?: string | undefined;
  readonly buildScripts?: Readonly<Record<string, string>> | undefined;
}

export type CommandExecutionTurnItem = Extract<
  OrchestrationV2TurnItem,
  { readonly type: "command_execution" }
>;

export interface LogFileSnapshot {
  readonly size: number;
  readonly mtimeMs: number;
  readonly cursor?: OutputCursor | undefined;
}

export interface TrackedBuildCommand {
  readonly threadId: ThreadId;
  readonly runId?: RunId | null | undefined;
  readonly input?: string | undefined;
  readonly startedAtMs?: number | undefined;
  readonly project: string;
  readonly workspaceRoot?: string | null | undefined;
  readonly workspaceMeta?: WorkspaceBuildMetadata | null | undefined;
  readonly classification: BuildCommandClassification;
  readonly terminal: boolean;
  readonly background?: boolean | undefined;
  readonly outputCursor?: OutputCursor | undefined;
  readonly outputTail?: string | undefined;
  readonly artifactPath?: string | undefined;
  readonly logPath?: string | undefined;
  readonly logSnapshot?: LogFileSnapshot | undefined;
}

export interface ObserveCommandExecutionDeps {
  readonly buildProgress: Pick<
    BuildProgressService.BuildProgressService["Service"],
    "report" | "removeRunning"
  >;
  readonly resolveProjectName: (threadId: ThreadId) => Effect.Effect<string>;
  readonly resolveWorkspaceRoot?:
    | ((threadId: ThreadId) => Effect.Effect<string | null>)
    | undefined;
  readonly resolveWorkspaceMetadata?:
    | ((workspaceRoot: string) => Effect.Effect<WorkspaceBuildMetadata | null>)
    | undefined;
  readonly trackedJobs?: Map<string, TrackedBuildCommand>;
  readonly hostPlatform?: NodeJS.Platform;
  readonly onLogPathDetected?:
    | ((itemId: string, logPath: string) => Effect.Effect<void>)
    | undefined;
  readonly onJobTerminated?: ((itemId: string) => Effect.Effect<void>) | undefined;
}

export interface OutputCounts {
  readonly compiling: number;
  readonly gradleTasks: number;
}

export interface OutputCursor {
  readonly length: number;
  readonly tail: string;
  readonly counts: OutputCounts;
}

export interface StageEstimate {
  readonly stage: BuildStageKey;
  readonly percent: number;
}

export interface CandidateMatch {
  readonly priority: number;
  readonly classification: BuildCommandClassification;
}

export function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function clampText(value: string, fallback: string, maxLength = 200): string {
  const trimmed = value.trim();
  const text = trimmed.length > 0 ? trimmed : fallback;
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

export function clampEpochMs(epochMs: number): number {
  if (!Number.isFinite(epochMs)) return 0;
  return Math.max(0, Math.min(MAX_TIMESTAMP_MS, Math.floor(epochMs)));
}

export function setBounded<K, V>(map: Map<K, V>, key: K, value: V, maxSize: number): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}
