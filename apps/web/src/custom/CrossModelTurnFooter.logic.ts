import type { HandoffTimelineRun } from "@t3tools/client-runtime/handoff";
import type {
  ModelSelection,
  OrchestrationV2RunStatus,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ServerProvider,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { getTriggerDisplayModelName, type ModelEsque } from "../components/chat/providerIconUtils";
import type { UiLocale } from "~/i18n";
import { splitWorkbenchText } from "./i18n/splitWorkbenchText";

type TimestampLike = DateTime.Utc | string | number | null | undefined;

export interface CrossModelFullRun extends HandoffTimelineRun {
  readonly status?: OrchestrationV2RunStatus | undefined;
  readonly requestedAt?: TimestampLike;
  readonly startedAt?: TimestampLike;
  readonly completedAt?: TimestampLike;
  readonly workStartedAt?: TimestampLike;
  readonly contextHandoffId?: string | null | undefined;
  readonly restartContinuationOfRunId?: RunId | string | undefined;
  readonly providerFallbackOfRunId?: RunId | string | undefined;
  readonly manualContinuationOfRunId?: RunId | string | undefined;
  readonly usageLimitContinuationOfRunId?: RunId | string | undefined;
}

export interface CrossModelAttempt {
  readonly runId: RunId | string;
  readonly attemptOrdinal: number;
  readonly providerInstanceId: ProviderInstanceId | string;
  readonly reason: "initial" | "steering_restart" | "retry" | "provider_recovery";
  readonly status: string;
}

type CrossModelSwitchScope = "none" | "cross-turn" | "same-turn";

export type CrossModelSwitchReason =
  | "provider_fallback"
  | "usage_limit"
  | "restart"
  | "manual"
  | "handoff"
  | null;

interface CrossModelEndpointSummary {
  readonly runId: string;
  readonly providerInstanceId: string;
  readonly providerLabel: string;
  readonly modelSlug: string;
  readonly modelShortName: string;
}

export interface CrossModelTurnSummary {
  readonly runId: string;
  readonly ordinal: number;
  readonly current: CrossModelEndpointSummary;
  readonly previous: CrossModelEndpointSummary | null;
  readonly switched: boolean;
  readonly switchScope: CrossModelSwitchScope;
  readonly switchReason: CrossModelSwitchReason;
  readonly inlineLabel: string;
  readonly status: OrchestrationV2RunStatus | string;
  readonly durationMs: number | null;
  readonly attemptCount: number;
  readonly fallbackCount: number;
}

interface ResolveCrossModelTurnInput {
  readonly runId: string | null | undefined;
  readonly runs: ReadonlyArray<HandoffTimelineRun>;
  readonly fullRuns?: ReadonlyArray<CrossModelFullRun> | undefined;
  readonly attempts?: ReadonlyArray<CrossModelAttempt> | undefined;
  readonly providers?: ReadonlyArray<ServerProvider> | undefined;
  readonly fallbackStatus?: string | undefined;
  readonly fallbackStartedAt?: TimestampLike;
  readonly fallbackCompletedAt?: TimestampLike;
  readonly isStreaming?: boolean | undefined;
}

const KNOWN_MODEL_PREFIXES = /^(?:anthropic|openai|google|openrouter|xai|deepseek|meta|mistral)\//i;
const TRAILING_DATE_SNAPSHOT = /-(?:20\d{6}|20\d{2}-\d{2}-\d{2})$/;

const MODEL_TOKEN_LABELS: Readonly<Record<string, string>> = {
  gpt: "GPT",
  claude: "Claude",
  sonnet: "Sonnet",
  opus: "Opus",
  haiku: "Haiku",
  gemini: "Gemini",
  codex: "Codex",
  grok: "Grok",
  deepseek: "DeepSeek",
  qwen: "Qwen",
  pro: "Pro",
  flash: "Flash",
  mini: "Mini",
  nano: "Nano",
  max: "Max",
  spark: "Spark",
  lite: "Lite",
  preview: "Preview",
};

function formatTokenSegment(segment: string): string {
  return MODEL_TOKEN_LABELS[segment.toLowerCase()] ?? segment;
}

export function formatCompactModelName(
  modelSlug: string,
  providerModel?: ModelEsque | undefined,
  driverKind?: ProviderDriverKind | null | undefined,
): string {
  if (providerModel) {
    const resolved = getTriggerDisplayModelName(providerModel, driverKind).trim();
    if (resolved.length > 0) {
      return resolved;
    }
  }

  const trimmed = modelSlug.trim();
  if (trimmed.length === 0) {
    return "unknown";
  }

  const stripped = trimmed.replace(KNOWN_MODEL_PREFIXES, "").replace(TRAILING_DATE_SNAPSHOT, "");

  // Normalize Claude 4.x style slugs like "claude-sonnet-4-6" -> "Sonnet 4.6"
  const claudeMatch = /^claude-(opus|sonnet|haiku)-(\d+)(?:-(\d+))?(?:-(.+))?$/i.exec(stripped);
  if (claudeMatch) {
    const family = formatTokenSegment(claudeMatch[1]!);
    const version = claudeMatch[3] ? `${claudeMatch[2]}.${claudeMatch[3]}` : claudeMatch[2]!;
    const suffix = claudeMatch[4]
      ? ` ${claudeMatch[4].split("-").map(formatTokenSegment).join(" ")}`
      : "";
    return `${family} ${version}${suffix}`;
  }

  // Normalize GPT style slugs like "gpt-5.3-codex" or "gpt-4o-mini" -> "GPT-5.3 Codex" / "GPT-4o Mini"
  const gptMatch = /^gpt-([0-9][0-9.a-z]*)(?:-(.+))?$/i.exec(stripped);
  if (gptMatch) {
    const version = gptMatch[1]!;
    const suffix = gptMatch[2]
      ? ` ${gptMatch[2].split("-").map(formatTokenSegment).join(" ")}`
      : "";
    return `${MODEL_TOKEN_LABELS.gpt}-${version}${suffix}`;
  }

  // Normalize Gemini style slugs like "gemini-2.5-pro" -> "Gemini 2.5 Pro"
  const geminiMatch = /^gemini-([0-9][0-9.]*)(?:-(.+))?$/i.exec(stripped);
  if (geminiMatch) {
    const version = geminiMatch[1]!;
    const suffix = geminiMatch[2]
      ? ` ${geminiMatch[2].split("-").map(formatTokenSegment).join(" ")}`
      : "";
    return `${MODEL_TOKEN_LABELS.gemini} ${version}${suffix}`;
  }

  return stripped;
}

export function formatProviderLabel(
  providerInstanceId: string,
  providers?: ReadonlyArray<ServerProvider> | undefined,
): string {
  const matched = providers?.find((candidate) => candidate.instanceId === providerInstanceId);
  if (matched) {
    const label = matched.displayName?.trim() ?? "";
    if (label.length > 0) return label;
  }

  switch (providerInstanceId) {
    case "claudeAgent":
      return "Claude";
    case "codex":
      return "Codex";
    case "cursor":
      return "Cursor";
    case "grok":
      return "Grok";
    case "opencode":
      return "OpenCode";
    case "antigravity":
      return "Antigravity";
    case "kiro":
      return "Kiro";
    case "pi":
      return "Pi";
    case "museCode":
      return "Muse Code";
    default:
      return providerInstanceId;
  }
}

function toEpochMillis(value: TimestampLike): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (DateTime.isDateTime(value)) {
    const ms = DateTime.toEpochMillis(value);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

export function formatTurnDuration(durationMs: number | null, locale: UiLocale): string | null {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0) {
    return null;
  }
  if (durationMs < 1000) {
    return splitWorkbenchText("Duration under 1s", undefined, locale);
  }
  const totalSeconds = durationMs / 1000;
  if (totalSeconds < 10) {
    const rounded = Math.round(totalSeconds * 10) / 10;
    return splitWorkbenchText("Duration seconds ({seconds})", { seconds: rounded }, locale);
  }
  const wholeSeconds = Math.round(totalSeconds);
  if (wholeSeconds < 60) {
    return splitWorkbenchText("Duration seconds ({seconds})", { seconds: wholeSeconds }, locale);
  }
  const minutes = Math.floor(wholeSeconds / 60);
  const seconds = wholeSeconds % 60;
  if (minutes < 60) {
    if (seconds === 0) {
      return splitWorkbenchText("Duration minutes ({minutes})", { minutes }, locale);
    }
    return splitWorkbenchText(
      "Duration minutes seconds ({minutes} {seconds})",
      { minutes, seconds },
      locale,
    );
  }
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return splitWorkbenchText(
    "Duration hours minutes ({hours} {minutes})",
    { hours, minutes: remainingMinutes },
    locale,
  );
}

function buildEndpointSummary(
  run: Pick<CrossModelFullRun, "id" | "providerInstanceId" | "modelSelection">,
  providers?: ReadonlyArray<ServerProvider> | undefined,
): CrossModelEndpointSummary {
  const provider = providers?.find((candidate) => candidate.instanceId === run.providerInstanceId);
  const modelSlug = run.modelSelection.model;
  const providerModel = provider?.models.find((candidate) => candidate.slug === modelSlug);
  return {
    runId: run.id,
    providerInstanceId: run.providerInstanceId,
    providerLabel: formatProviderLabel(run.providerInstanceId, providers),
    modelSlug,
    modelShortName: formatCompactModelName(modelSlug, providerModel, provider?.driver),
  };
}

function getContinuationParentId(run: CrossModelFullRun): {
  readonly parentRunId: string | null;
  readonly reason: CrossModelSwitchReason;
} {
  if (run.providerFallbackOfRunId) {
    return { parentRunId: run.providerFallbackOfRunId, reason: "provider_fallback" };
  }
  if (run.usageLimitContinuationOfRunId) {
    return { parentRunId: run.usageLimitContinuationOfRunId, reason: "usage_limit" };
  }
  if (run.restartContinuationOfRunId) {
    return { parentRunId: run.restartContinuationOfRunId, reason: "restart" };
  }
  if (run.manualContinuationOfRunId) {
    return { parentRunId: run.manualContinuationOfRunId, reason: "manual" };
  }
  if (run.contextHandoffId) {
    return { parentRunId: null, reason: "handoff" };
  }
  return { parentRunId: null, reason: null };
}

function sameEndpoint(
  left: Pick<CrossModelFullRun, "providerInstanceId" | "modelSelection">,
  right: Pick<CrossModelFullRun, "providerInstanceId" | "modelSelection">,
): boolean {
  return (
    left.providerInstanceId === right.providerInstanceId &&
    left.modelSelection.model === right.modelSelection.model
  );
}

function mergeRuns(
  handoffRuns: ReadonlyArray<HandoffTimelineRun>,
  fullRuns?: ReadonlyArray<CrossModelFullRun> | undefined,
): CrossModelFullRun[] {
  const byId = new Map<string, CrossModelFullRun>();
  for (const run of handoffRuns) {
    byId.set(run.id, run);
  }
  if (fullRuns) {
    for (const run of fullRuns) {
      byId.set(run.id, run);
    }
  }
  return [...byId.values()].sort((left, right) => left.ordinal - right.ordinal);
}

function formatSwitchInlineLabel(
  previous: CrossModelEndpointSummary,
  current: CrossModelEndpointSummary,
): string {
  if (previous.modelShortName !== current.modelShortName) {
    return `${previous.modelShortName} → ${current.modelShortName}`;
  }
  return `${previous.providerLabel}/${previous.modelShortName} → ${current.providerLabel}/${current.modelShortName}`;
}

export function resolveCrossModelTurnSummary(
  input: ResolveCrossModelTurnInput,
): CrossModelTurnSummary | null {
  const runId = input.runId?.trim();
  if (!runId) {
    return null;
  }

  const orderedRuns = mergeRuns(input.runs, input.fullRuns);
  const currentRun = orderedRuns.find((candidate) => candidate.id === runId);
  if (!currentRun) {
    return null;
  }

  const runsById = new Map<string, CrossModelFullRun>(
    orderedRuns.map((run) => [run.id, run] as const),
  );
  const currentEndpoint = buildEndpointSummary(currentRun, input.providers);

  // Trace same-turn fallback/continuation chain if present.
  const chainRunIds = new Set<string>([currentRun.id]);
  let fallbackCount = 0;
  let primarySwitchReason: CrossModelSwitchReason = getContinuationParentId(currentRun).reason;
  let chainDifferingParent: CrossModelFullRun | null = null;

  let cursor: CrossModelFullRun = currentRun;
  while (true) {
    const link = getContinuationParentId(cursor);
    if (!link.parentRunId || chainRunIds.has(link.parentRunId)) {
      break;
    }
    const parent = runsById.get(link.parentRunId);
    if (!parent) {
      fallbackCount += 1;
      break;
    }
    chainRunIds.add(parent.id);
    fallbackCount += 1;
    if (chainDifferingParent === null && !sameEndpoint(parent, currentRun)) {
      chainDifferingParent = parent;
    }
    cursor = parent;
  }

  // Also inspect attempts across this turn's run chain.
  const matchedAttempts = (input.attempts ?? []).filter((attempt) =>
    chainRunIds.has(attempt.runId),
  );
  const retryAttemptsCount = matchedAttempts.filter(
    (attempt) => attempt.reason !== "initial",
  ).length;
  const attemptCount = matchedAttempts.length > 0 ? matchedAttempts.length : 1 + fallbackCount;
  const totalFallbacks = fallbackCount + retryAttemptsCount;

  // Check if an earlier attempt in the same run used a different provider.
  const earlierDifferingAttempt = matchedAttempts.find(
    (attempt) =>
      attempt.runId === currentRun.id &&
      attempt.providerInstanceId !== currentRun.providerInstanceId,
  );

  let previousEndpoint: CrossModelEndpointSummary | null = null;
  let switchScope: CrossModelSwitchScope = "none";

  if (chainDifferingParent !== null) {
    previousEndpoint = buildEndpointSummary(chainDifferingParent, input.providers);
    switchScope = "same-turn";
  } else if (earlierDifferingAttempt !== undefined) {
    previousEndpoint = {
      runId: currentRun.id,
      providerInstanceId: earlierDifferingAttempt.providerInstanceId,
      providerLabel: formatProviderLabel(
        earlierDifferingAttempt.providerInstanceId,
        input.providers,
      ),
      modelSlug: currentRun.modelSelection.model,
      modelShortName: currentEndpoint.modelShortName,
    };
    switchScope = "same-turn";
    if (primarySwitchReason === null) {
      primarySwitchReason = "provider_fallback";
    }
  } else {
    // Compare with immediately preceding non-rolled-back run by ordinal.
    let priorRun: CrossModelFullRun | null = null;
    for (const candidate of orderedRuns) {
      if (candidate.ordinal >= currentRun.ordinal) break;
      if (candidate.status === "rolled_back") continue;
      if (chainRunIds.has(candidate.id)) continue;
      priorRun = candidate;
    }
    if (priorRun !== null) {
      previousEndpoint = buildEndpointSummary(priorRun, input.providers);
      if (!sameEndpoint(priorRun, currentRun)) {
        switchScope = "cross-turn";
      }
    }
  }

  const switched = switchScope !== "none" && previousEndpoint !== null;
  const inlineLabel =
    switched && previousEndpoint !== null
      ? formatSwitchInlineLabel(previousEndpoint, currentEndpoint)
      : currentEndpoint.modelShortName;

  const startMs =
    toEpochMillis(currentRun.workStartedAt) ??
    toEpochMillis(currentRun.startedAt) ??
    toEpochMillis(currentRun.requestedAt) ??
    toEpochMillis(input.fallbackStartedAt);
  const endMs =
    toEpochMillis(currentRun.completedAt) ??
    (input.isStreaming ? null : toEpochMillis(input.fallbackCompletedAt));
  const durationMs =
    startMs !== null && endMs !== null && endMs >= startMs ? endMs - startMs : null;

  const status =
    currentRun.status ?? input.fallbackStatus ?? (input.isStreaming ? "running" : "completed");

  return {
    runId: currentRun.id,
    ordinal: currentRun.ordinal,
    current: currentEndpoint,
    previous: previousEndpoint,
    switched,
    switchScope,
    switchReason: primarySwitchReason,
    inlineLabel,
    status,
    durationMs,
    attemptCount,
    fallbackCount: totalFallbacks,
  };
}

export function makeMinimalModelSelection(
  instanceId: ProviderInstanceId,
  model: string,
): ModelSelection {
  return {
    instanceId,
    model,
  } as ModelSelection;
}
