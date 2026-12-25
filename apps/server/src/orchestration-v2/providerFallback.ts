import {
  DEFAULT_MODEL_FALLBACK_CHAINS,
  isCodexQuotaPoolContinuationCompatible,
  isCodexQuotaPoolEligibleProvider,
  isProviderAvailable,
  type ModelSelection,
  type OrchestrationV2ProviderFailure,
  type OrchestrationV2Run,
  type ProviderInstanceConfig,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderModel,
  type ServerProviderUsageWindow,
  type ServerSettings,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { findModelForOptions } from "@t3tools/shared/model";
import { antigravityQuotaPool } from "@t3tools/shared/usageLimits";

export function antigravityCrossPoolCandidates(
  exhaustedModel: string,
  candidates: ReadonlyArray<string>,
  previouslyExhaustedModels: ReadonlyArray<string> = [],
): ReadonlyArray<string> {
  const exhaustedPool = antigravityQuotaPool(exhaustedModel);
  if (exhaustedPool === undefined) return [];
  const exhaustedPools = new Set([
    exhaustedPool,
    ...previouslyExhaustedModels.map(antigravityQuotaPool),
  ]);
  return candidates.filter((model) => {
    const pool = antigravityQuotaPool(model);
    return pool !== undefined && !exhaustedPools.has(pool);
  });
}

const CODEX_SAFETY_THRESHOLD_PERCENT = 90;
const CODEX_BOTTLENECK_TIE_BAND_PERCENT = 5;

const ACCOUNT_USAGE_LIMIT_PATTERN =
  /usage[_-]limit[_-](?:reached|exceeded)|\busageLimitExceeded\b|\binsufficient_quota\b|\b(?:hit|reached) (?:your |the )?usage limit\b|\busage limit (?:has been |was )?(?:reached|exceeded)\b|已达到用量上限|额度已用完/i;

const MODEL_CAPACITY_FAILURE_PATTERN =
  /selected\s+model\s+is\s+at\s+capacity|(?:^|[^a-z0-9])(?:at\s+capacity|capacity(?:[\s_-]+(?:exceeded|exhausted|limit|reached|full))?|insufficient[\s_-]*capacity|model[\s_-]*capacity|overloaded(?:[\s_-]*error)?|overload|temporarily[\s_-]+unavailable|(?:service|model)[\s_-]+unavailable|rate[\s_-]*limit(?:ed|s|\s+exceeded)?|too[\s_-]+many[\s_-]+requests|resource[\s_-]+exhausted|(?:http\s*)?(?:429|503|529)|cooldown|cooling[\s_-]+down|high[\s_-]+(?:demand|load)|(?:model|server)[\s_-]+is[\s_-]+busy)(?:$|[^a-z0-9])|模型满载|当前满载|容量已满|服务过载|过载|冷却中/i;

export function isAccountUsageLimitFailure(
  failure: OrchestrationV2ProviderFailure | null | undefined,
): boolean {
  if (!failure) return false;
  if (failure.class === "permission_error" || failure.class === "validation_error") return false;
  return (
    ACCOUNT_USAGE_LIMIT_PATTERN.test(failure.message) ||
    (failure.code !== null && ACCOUNT_USAGE_LIMIT_PATTERN.test(failure.code))
  );
}

export function isModelCapacityFailure(
  failure: OrchestrationV2ProviderFailure | null | undefined,
): boolean {
  if (!failure) return false;
  if (failure.class === "permission_error" || failure.class === "validation_error") return false;
  if (isAccountUsageLimitFailure(failure)) return false;
  return (
    MODEL_CAPACITY_FAILURE_PATTERN.test(failure.message) ||
    failure.code === "rateLimitExceeded" ||
    (failure.code !== null && MODEL_CAPACITY_FAILURE_PATTERN.test(failure.code))
  );
}

export function isModelFallbackTriggerFailure(
  failure: OrchestrationV2ProviderFailure | null | undefined,
): boolean {
  if (!failure) return false;
  return (
    failure.class === "usage_limit" ||
    isAccountUsageLimitFailure(failure) ||
    isModelCapacityFailure(failure)
  );
}

export function fallbackTargetKey(instanceId: ProviderInstanceId, model: string): string {
  return `${instanceId}\0${model}`;
}

export function attemptedFallbackTargets(
  source: OrchestrationV2Run,
  runs: ReadonlyArray<OrchestrationV2Run>,
): {
  readonly attemptedInstances: ReadonlySet<ProviderInstanceId>;
  readonly attemptedTargets: ReadonlySet<string>;
  readonly attemptedModelsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlySet<string>>;
  readonly root: OrchestrationV2Run | null;
} {
  const attemptedInstances = new Set<ProviderInstanceId>();
  const attemptedTargets = new Set<string>();
  const attemptedModelsByInstance = new Map<ProviderInstanceId, Set<string>>();
  const seenRuns = new Set<string>();
  let root = source;
  while (!seenRuns.has(root.id)) {
    seenRuns.add(root.id);
    attemptedInstances.add(root.providerInstanceId);
    const model = root.modelSelection?.model;
    if (model) {
      attemptedTargets.add(fallbackTargetKey(root.providerInstanceId, model));
      let models = attemptedModelsByInstance.get(root.providerInstanceId);
      if (models === undefined) {
        models = new Set<string>();
        attemptedModelsByInstance.set(root.providerInstanceId, models);
      }
      models.add(model);
    }
    if (root.providerFallbackOfRunId === undefined) break;
    const previous = runs.find((run) => run.id === root.providerFallbackOfRunId);
    if (previous === undefined) {
      return { attemptedInstances, attemptedTargets, attemptedModelsByInstance, root: null };
    }
    root = previous;
  }
  return { attemptedInstances, attemptedTargets, attemptedModelsByInstance, root };
}

export function attemptedFallbackInstanceIds(
  source: OrchestrationV2Run,
  runs: ReadonlyArray<OrchestrationV2Run>,
): {
  readonly attempted: ReadonlySet<ProviderInstanceId>;
  readonly root: OrchestrationV2Run | null;
} {
  const { attemptedInstances, root } = attemptedFallbackTargets(source, runs);
  return { attempted: attemptedInstances, root };
}

function effectiveModelFallbackChain(
  configured: Readonly<Record<string, ReadonlyArray<string>>> | undefined,
  sourceModel: string,
): ReadonlyArray<string> {
  if (configured !== undefined && Object.hasOwn(configured, sourceModel)) {
    return configured[sourceModel] ?? [];
  }
  return DEFAULT_MODEL_FALLBACK_CHAINS[sourceModel] ?? [];
}

export function modelFallbackCandidates(
  settings: Pick<ServerSettings, "providerFallbackEnabled" | "modelFallbackChains">,
  source: OrchestrationV2Run,
  runs: ReadonlyArray<OrchestrationV2Run>,
  availableModels?: ReadonlyArray<ServerProviderModel>,
): ReadonlyArray<string> {
  if (!settings.providerFallbackEnabled) return [];
  const { attemptedModelsByInstance, root } = attemptedFallbackTargets(source, runs);
  if (root === null) return [];
  const sourceModel = source.modelSelection?.model;
  if (!sourceModel) return [];

  const attemptedOnInstance =
    attemptedModelsByInstance.get(source.providerInstanceId) ?? new Set<string>([sourceModel]);
  const rootModel = root.modelSelection?.model;
  const startModels =
    root.providerInstanceId === source.providerInstanceId && rootModel && rootModel !== sourceModel
      ? [rootModel, sourceModel]
      : [sourceModel];

  const availableSlugs =
    availableModels !== undefined && availableModels.length > 0
      ? new Set(availableModels.map((model) => model.slug))
      : null;

  const visited = new Set<string>(startModels);
  const pending: string[] = [];
  for (const start of startModels) {
    pending.push(...effectiveModelFallbackChain(settings.modelFallbackChains, start));
  }

  const candidates: string[] = [];
  for (let i = 0; i < pending.length; i++) {
    const rawCandidate = pending[i];
    const candidate = rawCandidate?.trim();
    if (!candidate || visited.has(candidate)) continue;
    visited.add(candidate);
    if (
      !attemptedOnInstance.has(candidate) &&
      (availableSlugs === null || availableSlugs.has(candidate))
    ) {
      candidates.push(candidate);
    }
    pending.push(...effectiveModelFallbackChain(settings.modelFallbackChains, candidate));
  }
  return candidates;
}

export type FallbackPlanEntry =
  | {
      readonly kind: "model";
      readonly instanceId: ProviderInstanceId;
      readonly model: string;
    }
  | {
      readonly kind: "provider";
      readonly instanceId: ProviderInstanceId;
    };

export function planFallbackCandidates(input: {
  readonly failure: OrchestrationV2ProviderFailure | null | undefined;
  readonly source: OrchestrationV2Run;
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
  readonly modelCandidates: ReadonlyArray<string>;
  readonly providerCandidates: ReadonlyArray<ProviderInstanceId>;
  readonly preferProviders?: boolean;
  readonly crossPool?: boolean;
}): ReadonlyArray<FallbackPlanEntry> {
  const { attemptedTargets } = attemptedFallbackTargets(input.source, input.runs);
  const modelEntries: FallbackPlanEntry[] = [];
  const seenModels = new Set<string>();
  for (const model of input.modelCandidates) {
    const key = fallbackTargetKey(input.source.providerInstanceId, model);
    if (seenModels.has(model) || attemptedTargets.has(key)) continue;
    seenModels.add(model);
    modelEntries.push({
      kind: "model",
      instanceId: input.source.providerInstanceId,
      model,
    });
  }

  const providerEntries: FallbackPlanEntry[] = [];
  const seenProviders = new Set<ProviderInstanceId>([input.source.providerInstanceId]);
  for (const instanceId of input.providerCandidates) {
    if (seenProviders.has(instanceId)) continue;
    seenProviders.add(instanceId);
    providerEntries.push({ kind: "provider", instanceId });
  }

  if (!input.crossPool && !isModelCapacityFailure(input.failure)) return providerEntries;
  return input.preferProviders
    ? [...providerEntries, ...modelEntries]
    : [...modelEntries, ...providerEntries];
}

export function formatProviderFallbackNoticeMessage(input: {
  readonly fromInstanceId: ProviderInstanceId;
  readonly toInstanceId: ProviderInstanceId;
  readonly fromLabel: string;
  readonly toLabel: string;
  readonly fromModel?: string | undefined;
  readonly toModel?: string | undefined;
  readonly isFailureFallback: boolean;
}): string {
  const modelChanged =
    input.fromModel !== undefined &&
    input.toModel !== undefined &&
    input.fromModel !== input.toModel;
  const sameInstance = input.fromInstanceId === input.toInstanceId;
  if (sameInstance && modelChanged) {
    return `${input.fromModel} 当前满载或限流，已从 ${input.fromModel} 自动切换到 ${input.toModel}`;
  }
  if (!sameInstance && modelChanged) {
    return `已从 ${input.fromLabel}（${input.fromModel}）自动切换到 ${input.toLabel}（${input.toModel}）`;
  }
  return input.isFailureFallback
    ? `${input.fromLabel} 额度已用完或触发限流，已自动切到 ${input.toLabel}`
    : `已从 ${input.fromLabel} 自动切换到 ${input.toLabel}`;
}

export function providerFallbackCandidates(
  settings: Pick<ServerSettings, "providerFallbackEnabled" | "providerFallbackChains">,
  source: OrchestrationV2Run,
  runs: ReadonlyArray<OrchestrationV2Run>,
): ReadonlyArray<ProviderInstanceId> {
  if (!settings.providerFallbackEnabled) return [];
  const { attempted, root } = attemptedFallbackInstanceIds(source, runs);
  if (root === null) return [];
  const visited = new Set<ProviderInstanceId>([root.providerInstanceId]);
  const pending = [...(settings.providerFallbackChains[root.providerInstanceId] ?? [])];
  const candidates: ProviderInstanceId[] = [];
  for (let i = 0; i < pending.length; i++) {
    const instanceId = pending[i]!;
    if (visited.has(instanceId)) continue;
    visited.add(instanceId);
    if (!attempted.has(instanceId)) candidates.push(instanceId);
    pending.push(...(settings.providerFallbackChains[instanceId] ?? []));
  }
  return candidates;
}

interface CodexFallbackHealth {
  readonly instanceId: ProviderInstanceId;
  readonly explicitIndex: number;
  readonly providerOrder: number;
  readonly available: boolean;
  readonly exhausted: boolean;
  readonly quotaKnown: boolean;
  readonly healthy: boolean;
  readonly bottleneckRemainingPercent: number | null;
  readonly soonestResetMs: number | null;
}

function readEffectiveWindow(
  window: ServerProviderUsageWindow,
  now: number,
): {
  readonly usedPercent: number;
  readonly remainingPercent: number;
  readonly resetsInMs: number | null;
} {
  const resetAtMs = window.resetsAt !== undefined ? Date.parse(window.resetsAt) : Number.NaN;
  const resetValid = Number.isFinite(resetAtMs);
  if (resetValid && resetAtMs <= now) {
    return { usedPercent: 0, remainingPercent: 100, resetsInMs: null };
  }
  const usedPercent = Math.min(100, Math.max(0, window.usedPercent));
  return {
    usedPercent,
    remainingPercent: Math.max(0, 100 - usedPercent),
    resetsInMs: resetValid ? resetAtMs - now : null,
  };
}

function isFallbackProviderAvailable(provider: ServerProvider): boolean {
  return (
    provider.enabled &&
    provider.installed &&
    provider.auth.status !== "unauthenticated" &&
    isProviderAvailable(provider)
  );
}

function evaluateCodexFallbackHealth(
  provider: ServerProvider,
  explicitIndex: number,
  providerOrder: number,
  now: number,
): CodexFallbackHealth {
  const available = isFallbackProviderAvailable(provider);
  const limits = provider.usageLimits;
  if (!available) {
    return {
      instanceId: provider.instanceId,
      explicitIndex,
      providerOrder,
      available: false,
      exhausted: false,
      quotaKnown: false,
      healthy: false,
      bottleneckRemainingPercent: null,
      soonestResetMs: null,
    };
  }
  if (
    limits?.zeroSpendCap === true ||
    (limits?.access !== undefined && limits.access.status !== "allowed")
  ) {
    return {
      instanceId: provider.instanceId,
      explicitIndex,
      providerOrder,
      available: true,
      exhausted: true,
      quotaKnown: true,
      healthy: false,
      bottleneckRemainingPercent: 0,
      soonestResetMs: null,
    };
  }
  if (!limits || limits.unavailable !== undefined) {
    return {
      instanceId: provider.instanceId,
      explicitIndex,
      providerOrder,
      available: true,
      exhausted: false,
      quotaKnown: false,
      healthy: false,
      bottleneckRemainingPercent: null,
      soonestResetMs: null,
    };
  }

  const sessionWindows = limits.windows.filter((window) => window.kind === "session");
  const weeklyWindows = limits.windows.filter((window) => window.kind === "weekly");
  const planWindows =
    sessionWindows.length > 0 || weeklyWindows.length > 0
      ? [...sessionWindows, ...weeklyWindows]
      : limits.windows.filter((window) => window.id !== "individual");

  if (planWindows.length === 0) {
    return {
      instanceId: provider.instanceId,
      explicitIndex,
      providerOrder,
      available: true,
      exhausted: false,
      quotaKnown: false,
      healthy: false,
      bottleneckRemainingPercent: null,
      soonestResetMs: null,
    };
  }

  let minRemaining = 100;
  let soonestResetMs: number | null = null;
  let exhausted = false;
  for (const window of planWindows) {
    const reading = readEffectiveWindow(window, now);
    if (reading.usedPercent >= 100) exhausted = true;
    if (reading.remainingPercent < minRemaining) {
      minRemaining = reading.remainingPercent;
    }
    if (
      reading.resetsInMs !== null &&
      (soonestResetMs === null || reading.resetsInMs < soonestResetMs)
    ) {
      soonestResetMs = reading.resetsInMs;
    }
  }

  return {
    instanceId: provider.instanceId,
    explicitIndex,
    providerOrder,
    available: true,
    exhausted: exhausted && limits.canUseCredits !== true,
    quotaKnown: true,
    healthy: !exhausted && 100 - minRemaining < CODEX_SAFETY_THRESHOLD_PERCENT,
    bottleneckRemainingPercent: minRemaining,
    soonestResetMs,
  };
}

export function isCodexFallbackQuotaExhausted(provider: ServerProvider, now: number): boolean {
  return provider.driver === "codex" && evaluateCodexFallbackHealth(provider, 0, 0, now).exhausted;
}

function orderKnownCodexCandidates(
  entries: ReadonlyArray<CodexFallbackHealth>,
): ReadonlyArray<CodexFallbackHealth> {
  const remaining = [...entries];
  const ordered: CodexFallbackHealth[] = [];
  while (remaining.length > 0) {
    let maxBottleneck = -1;
    for (const entry of remaining) {
      const value = entry.bottleneckRemainingPercent ?? -1;
      if (value > maxBottleneck) maxBottleneck = value;
    }
    const bandFloor = maxBottleneck - CODEX_BOTTLENECK_TIE_BAND_PERCENT;
    let bestIndex = 0;
    for (let i = 1; i < remaining.length; i++) {
      const candidate = remaining[i]!;
      const best = remaining[bestIndex]!;
      const candidateInBand = (candidate.bottleneckRemainingPercent ?? -1) >= bandFloor;
      const bestInBand = (best.bottleneckRemainingPercent ?? -1) >= bandFloor;
      if (candidateInBand !== bestInBand) {
        if (candidateInBand) bestIndex = i;
        continue;
      }
      if (candidateInBand && bestInBand) {
        const candidateReset = candidate.soonestResetMs ?? Number.POSITIVE_INFINITY;
        const bestReset = best.soonestResetMs ?? Number.POSITIVE_INFINITY;
        if (candidateReset !== bestReset) {
          if (candidateReset < bestReset) bestIndex = i;
          continue;
        }
      }
      const candidateRemaining = candidate.bottleneckRemainingPercent ?? -1;
      const bestRemaining = best.bottleneckRemainingPercent ?? -1;
      if (candidateRemaining !== bestRemaining) {
        if (candidateRemaining > bestRemaining) bestIndex = i;
        continue;
      }
      if (candidate.explicitIndex !== best.explicitIndex) {
        if (candidate.explicitIndex < best.explicitIndex) bestIndex = i;
        continue;
      }
      if (candidate.providerOrder < best.providerOrder) {
        bestIndex = i;
      }
    }
    ordered.push(remaining.splice(bestIndex, 1)[0]!);
  }
  return ordered;
}

export interface RankCodexFallbackCandidatesInput {
  readonly sourceInstanceId: ProviderInstanceId;
  readonly candidates: ReadonlyArray<ProviderInstanceId>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly attemptedInstanceIds?: ReadonlySet<ProviderInstanceId>;
  readonly now: number;
}

export function rankCodexFallbackCandidates(
  input: RankCodexFallbackCandidatesInput,
): ReadonlyArray<ProviderInstanceId> {
  const { now } = input;
  const excluded = new Set<ProviderInstanceId>(input.attemptedInstanceIds ?? []);
  excluded.add(input.sourceInstanceId);

  const providerById = new Map<
    ProviderInstanceId,
    { readonly provider: ServerProvider; readonly order: number }
  >();
  for (const [order, provider] of input.providers.entries()) {
    providerById.set(provider.instanceId, { provider, order });
  }

  const ranked: ProviderInstanceId[] = [];
  const knownHealthy: CodexFallbackHealth[] = [];
  const knownTight: CodexFallbackHealth[] = [];
  const creditOverage: CodexFallbackHealth[] = [];
  const unknownQuota: ProviderInstanceId[] = [];
  const flushCodexSegment = () => {
    ranked.push(
      ...orderKnownCodexCandidates(knownHealthy).map((entry) => entry.instanceId),
      ...orderKnownCodexCandidates(knownTight).map((entry) => entry.instanceId),
      ...orderKnownCodexCandidates(creditOverage).map((entry) => entry.instanceId),
      ...unknownQuota,
    );
    knownHealthy.length = 0;
    knownTight.length = 0;
    creditOverage.length = 0;
    unknownQuota.length = 0;
  };

  for (const [index, instanceId] of input.candidates.entries()) {
    if (excluded.has(instanceId)) continue;
    excluded.add(instanceId);
    const match = providerById.get(instanceId);
    // Rank only between manual cross-provider steps, including IDs missing from the live snapshot.
    if (match?.provider.driver !== "codex") {
      flushCodexSegment();
      if (match === undefined || isFallbackProviderAvailable(match.provider))
        ranked.push(instanceId);
      continue;
    }
    const health = evaluateCodexFallbackHealth(match.provider, index, match.order, now);
    if (!health.available || health.exhausted) continue;
    if (!health.quotaKnown) unknownQuota.push(instanceId);
    else if (health.bottleneckRemainingPercent === 0) creditOverage.push(health);
    else if (health.healthy) knownHealthy.push(health);
    else knownTight.push(health);
  }
  flushCodexSegment();
  return ranked;
}

export function codexQuotaPoolMembers(
  sourceInstanceId: ProviderInstanceId,
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyArray<ProviderInstanceId> {
  const source = providers.find((provider) => provider.instanceId === sourceInstanceId);
  const groupKey = source?.continuation?.groupKey;
  if (source === undefined || !isCodexQuotaPoolEligibleProvider(source) || groupKey === undefined) {
    return [];
  }
  return providers
    .filter(
      (provider) =>
        isCodexQuotaPoolContinuationCompatible(source, provider) &&
        isCodexQuotaPoolEligibleProvider(provider) &&
        provider.continuation?.groupKey === groupKey &&
        provider.auth.status === "authenticated" &&
        isFallbackProviderAvailable(provider),
    )
    .map((provider) => provider.instanceId);
}

export function codexQuotaPoolStartCandidates(
  input: RankCodexFallbackCandidatesInput & {
    readonly blockedInstanceIds: ReadonlySet<ProviderInstanceId>;
    readonly threshold: number;
  },
): ReadonlyArray<ProviderInstanceId> {
  const source = input.providers.find((provider) => provider.instanceId === input.sourceInstanceId);
  if (source === undefined) return [];
  const current = evaluateCodexFallbackHealth(source, 0, 0, input.now);
  const exhausted =
    !current.available || current.exhausted || input.blockedInstanceIds.has(input.sourceInstanceId);
  const remaining = current.bottleneckRemainingPercent;
  if (
    !exhausted &&
    (remaining === null || input.threshold === 100 || 100 - remaining < input.threshold)
  )
    return [];
  const candidates = input.candidates.filter((instanceId) => {
    if (input.blockedInstanceIds.has(instanceId)) return false;
    const provider = input.providers.find((candidate) => candidate.instanceId === instanceId);
    if (
      source.continuation?.groupKey !== undefined &&
      (provider === undefined ||
        !isCodexQuotaPoolEligibleProvider(provider) ||
        !isCodexQuotaPoolContinuationCompatible(source, provider))
    ) {
      return false;
    }
    if (exhausted || remaining === null) return true;
    if (provider === undefined) return false;
    const alternative = evaluateCodexFallbackHealth(provider, 0, 0, input.now);
    return (alternative.bottleneckRemainingPercent ?? -1) > remaining;
  });
  return rankCodexFallbackCandidates({ ...input, candidates });
}

export function modelFallbackModelSelection(
  instanceId: ProviderInstanceId,
  source: ModelSelection,
  targetModelSlug: string,
  models: ReadonlyArray<ServerProviderModel> | undefined,
): ModelSelection {
  if (source.options === undefined || source.options.length === 0) {
    return { instanceId, model: targetModelSlug };
  }
  const targetModel = models?.find((model) => model.slug === targetModelSlug);
  const descriptors = targetModel?.capabilities?.optionDescriptors;
  if (descriptors === undefined) {
    return { instanceId, model: targetModelSlug, options: [...source.options] };
  }
  const descriptorById = new Map(descriptors.map((descriptor) => [descriptor.id, descriptor]));
  const compatibleOptions = source.options.filter((selection) => {
    const descriptor = descriptorById.get(selection.id);
    if (descriptor === undefined) return false;
    if (descriptor.type === "boolean") return typeof selection.value === "boolean";
    return (
      typeof selection.value === "string" &&
      descriptor.options.some((choice) => choice.id === selection.value)
    );
  });
  return compatibleOptions.length > 0
    ? { instanceId, model: targetModelSlug, options: compatibleOptions }
    : { instanceId, model: targetModelSlug };
}

export function providerFallbackModelSelection(
  instanceId: ProviderInstanceId,
  source: ModelSelection,
  sharedDriver: string | undefined,
  models: ReadonlyArray<ServerProviderModel> | undefined,
): ModelSelection | null {
  if (
    sharedDriver !== undefined &&
    (models === undefined || findModelForOptions(models, source.model, sharedDriver) !== undefined)
  ) {
    return { ...source, instanceId };
  }
  const model = models?.find((model) => model.isDefault) ?? models?.[0];
  return model === undefined ? null : { instanceId, model: model.slug };
}

const AI_GUARD_EGRESS_STALE_MS = 90_000;
const AI_GUARD_EGRESS_FUTURE_TOLERANCE_MS = 5_000;
const decodeAiGuardJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const AI_GUARD_EGRESS_FILES = [
  { kind: "claude" as const, directory: "claude-ip-guard", defaultPort: 12451 },
  { kind: "claude" as const, directory: "claude-ip-guard-2", defaultPort: 12453 },
  { kind: "codex" as const, directory: "codex-ip-guard" },
] as const;

type AiGuardEgressFileSpec = (typeof AI_GUARD_EGRESS_FILES)[number];

const LOCAL_PROXY_PORT_PATTERN =
  /^(?:https?|socks5h?):\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})(?:\/|$)/i;

function extractLoopbackProxyPort(rawUrl: string): number | null {
  const match = LOCAL_PROXY_PORT_PATTERN.exec(rawUrl.trim());
  if (match === null) return null;
  const port = Number(match[1]);
  return Number.isSafeInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

/** Extracts the local loopback proxy port configured on a provider instance, if any. */
export function providerInstanceProxyPort(
  instanceConfig: Pick<ProviderInstanceConfig, "environment"> | undefined,
): number | null {
  const environment = instanceConfig?.environment;
  if (!environment?.length) return null;
  const byUpperName = new Map<string, string>();
  for (const variable of environment) {
    if (typeof variable.value !== "string" || variable.value.trim().length === 0) continue;
    byUpperName.set(variable.name.toUpperCase(), variable.value);
  }
  for (const key of ["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY"] as const) {
    const raw = byUpperName.get(key);
    if (raw === undefined) continue;
    const port = extractLoopbackProxyPort(raw);
    if (port !== null) return port;
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function aiGuardBlockedPortsFromStates(
  entries: ReadonlyArray<{ readonly spec: AiGuardEgressFileSpec; readonly state: unknown }>,
  nowMs: number,
): ReadonlySet<number> {
  const blocked = new Set<number>();
  for (const { spec, state } of entries) {
    const record = asRecord(state);
    if (record === null) continue;
    const updatedAt = typeof record.updatedAt === "number" ? record.updatedAt : Number.NaN;
    const age = nowMs - updatedAt;
    const fresh =
      Number.isFinite(age) &&
      age >= -AI_GUARD_EGRESS_FUTURE_TOLERANCE_MS &&
      age <= AI_GUARD_EGRESS_STALE_MS;
    if (spec.kind === "claude") {
      const port =
        typeof record.listenPort === "number" &&
        Number.isSafeInteger(record.listenPort) &&
        record.listenPort >= 1 &&
        record.listenPort <= 65535
          ? record.listenPort
          : spec.defaultPort;
      if (!fresh || record.ready !== true) {
        blocked.add(port);
      }
      continue;
    }
    const slots = Array.isArray(record.slots) ? record.slots : [];
    for (const rawSlot of slots) {
      const slot = asRecord(rawSlot);
      if (slot === null || slot.standby === true) continue;
      const port =
        typeof slot.listenPort === "number" &&
        Number.isSafeInteger(slot.listenPort) &&
        slot.listenPort >= 1 &&
        slot.listenPort <= 65535
          ? slot.listenPort
          : null;
      if (port !== null && (!fresh || slot.ready !== true)) {
        blocked.add(port);
      }
    }
  }
  return blocked;
}

export interface AiGuardEgressReader {
  readonly readBlockedPorts: (nowMs: number) => Effect.Effect<ReadonlySet<number>>;
  readonly isInstanceEgressBlocked: (
    settings: Pick<ServerSettings, "providerInstances">,
    instanceId: ProviderInstanceId,
    nowMs: number,
  ) => Effect.Effect<boolean>;
  readonly blockedInstanceIds: (
    settings: Pick<ServerSettings, "providerInstances">,
    instanceIds: ReadonlyArray<ProviderInstanceId>,
    nowMs: number,
  ) => Effect.Effect<ReadonlySet<ProviderInstanceId>>;
}

/**
 * Reads local `~/.orca/<guard>/egress-state.json` files with an mtime+size cache.
 * Missing or unreadable files are skipped silently so machines without aiGuard are unaffected.
 */
export const makeAiGuardEgressReader = Effect.fn("providerFallback.makeAiGuardEgressReader")(
  function* (options?: { readonly baseDir?: string }) {
    const fileSystem = Option.getOrUndefined(yield* Effect.serviceOption(FileSystem.FileSystem));
    const path = Option.getOrUndefined(yield* Effect.serviceOption(Path.Path));
    const homeDirectory = yield* HostProcess.HomeDirectory;
    const baseDir =
      options?.baseDir ?? (path !== undefined ? path.join(homeDirectory, ".orca") : undefined);
    const fileCache = new Map<
      string,
      { readonly mtimeMs: number | null; readonly size: bigint; readonly state: unknown }
    >();

    const readBlockedPorts = Effect.fn("providerFallback.aiGuard.readBlockedPorts")(function* (
      nowMs: number,
    ): Effect.fn.Return<ReadonlySet<number>> {
      if (fileSystem === undefined || path === undefined || baseDir === undefined) {
        return new Set<number>();
      }
      const loaded: Array<{ readonly spec: AiGuardEgressFileSpec; readonly state: unknown }> = [];
      for (const spec of AI_GUARD_EGRESS_FILES) {
        const filePath = path.join(baseDir, spec.directory, "egress-state.json");
        const statOption = yield* fileSystem.stat(filePath).pipe(Effect.option);
        if (Option.isNone(statOption) || statOption.value.type !== "File") {
          fileCache.delete(filePath);
          continue;
        }
        const mtimeMs = Option.isSome(statOption.value.mtime)
          ? statOption.value.mtime.value.getTime()
          : null;
        const size = statOption.value.size;
        const cached = fileCache.get(filePath);
        if (cached !== undefined && cached.mtimeMs === mtimeMs && cached.size === size) {
          loaded.push({ spec, state: cached.state });
          continue;
        }
        const rawOption = yield* fileSystem.readFileString(filePath).pipe(Effect.option);
        if (Option.isNone(rawOption)) {
          fileCache.delete(filePath);
          continue;
        }
        const parsedOption = yield* decodeAiGuardJson(rawOption.value).pipe(Effect.option);
        if (Option.isNone(parsedOption)) {
          fileCache.delete(filePath);
          continue;
        }
        fileCache.set(filePath, { mtimeMs, size, state: parsedOption.value });
        loaded.push({ spec, state: parsedOption.value });
      }
      return aiGuardBlockedPortsFromStates(loaded, nowMs);
    });

    const isInstanceEgressBlocked: AiGuardEgressReader["isInstanceEgressBlocked"] = (
      settings,
      instanceId,
      nowMs,
    ) => {
      const port = providerInstanceProxyPort(settings.providerInstances[instanceId]);
      if (port === null) return Effect.succeed(false);
      return readBlockedPorts(nowMs).pipe(Effect.map((blocked) => blocked.has(port)));
    };

    const blockedInstanceIds: AiGuardEgressReader["blockedInstanceIds"] = (
      settings,
      instanceIds,
      nowMs,
    ) => {
      const bindings: Array<{ readonly instanceId: ProviderInstanceId; readonly port: number }> =
        [];
      for (const instanceId of instanceIds) {
        const port = providerInstanceProxyPort(settings.providerInstances[instanceId]);
        if (port !== null) bindings.push({ instanceId, port });
      }
      if (bindings.length === 0) return Effect.succeed(new Set<ProviderInstanceId>());
      return readBlockedPorts(nowMs).pipe(
        Effect.map(
          (blocked) =>
            new Set(
              bindings.filter(({ port }) => blocked.has(port)).map(({ instanceId }) => instanceId),
            ),
        ),
      );
    };

    return {
      readBlockedPorts,
      isInstanceEgressBlocked,
      blockedInstanceIds,
    } satisfies AiGuardEgressReader;
  },
);
