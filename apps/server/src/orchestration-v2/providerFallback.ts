import {
  isProviderAvailable,
  type ModelSelection,
  type OrchestrationV2Run,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderModel,
  type ServerProviderUsageWindow,
  type ServerSettings,
} from "@t3tools/contracts";

const CODEX_SAFETY_THRESHOLD_PERCENT = 90;
const CODEX_BOTTLENECK_TIE_BAND_PERCENT = 5;

export function attemptedFallbackInstanceIds(
  source: OrchestrationV2Run,
  runs: ReadonlyArray<OrchestrationV2Run>,
): {
  readonly attempted: ReadonlySet<ProviderInstanceId>;
  readonly root: OrchestrationV2Run | null;
} {
  const attempted = new Set<ProviderInstanceId>();
  const seenRuns = new Set<string>();
  let root = source;
  while (!seenRuns.has(root.id)) {
    seenRuns.add(root.id);
    attempted.add(root.providerInstanceId);
    if (root.providerFallbackOfRunId === undefined) break;
    const previous = runs.find((run) => run.id === root.providerFallbackOfRunId);
    if (previous === undefined) return { attempted, root: null };
    root = previous;
  }
  return { attempted, root };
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
  if (source?.driver !== "codex" || groupKey === undefined) return [];
  return providers
    .filter(
      (provider) =>
        provider.instanceId !== sourceInstanceId &&
        provider.driver === "codex" &&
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
    if (exhausted || remaining === null) return true;
    const provider = input.providers.find((candidate) => candidate.instanceId === instanceId);
    if (provider === undefined) return false;
    const alternative = evaluateCodexFallbackHealth(provider, 0, 0, input.now);
    return (alternative.bottleneckRemainingPercent ?? -1) > remaining;
  });
  return rankCodexFallbackCandidates({ ...input, candidates });
}

export function providerFallbackModelSelection(
  instanceId: ProviderInstanceId,
  source: ModelSelection,
  sameDriver: boolean,
  models: ReadonlyArray<ServerProviderModel> | undefined,
): ModelSelection | null {
  const sameModel = sameDriver && models?.find((model) => model.slug === source.model);
  if (sameModel || (sameDriver && models === undefined)) return { ...source, instanceId };
  const model = models?.find((model) => model.isDefault) ?? models?.[0];
  return model === undefined ? null : { instanceId, model: model.slug };
}
