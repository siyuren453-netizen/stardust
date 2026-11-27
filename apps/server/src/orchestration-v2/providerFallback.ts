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

function evaluateCodexFallbackHealth(
  provider: ServerProvider,
  explicitIndex: number,
  providerOrder: number,
  now: number,
): CodexFallbackHealth {
  const available =
    provider.enabled &&
    provider.installed &&
    provider.auth.status !== "unauthenticated" &&
    isProviderAvailable(provider);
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
  if (limits?.zeroSpendCap === true) {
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
    exhausted,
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

  const explicitIndexById = new Map<ProviderInstanceId, number>();
  for (const [index, instanceId] of input.candidates.entries()) {
    if (!explicitIndexById.has(instanceId)) {
      explicitIndexById.set(instanceId, index);
    }
  }

  const knownHealthyCodex: CodexFallbackHealth[] = [];
  const knownTightCodex: CodexFallbackHealth[] = [];
  const unknownQuotaCodex: Array<{
    readonly instanceId: ProviderInstanceId;
    readonly explicitIndex: number;
    readonly providerOrder: number;
  }> = [];
  const nonCodexExplicit: ProviderInstanceId[] = [];
  const seenNonCodex = new Set<ProviderInstanceId>();
  const seenCodex = new Set<ProviderInstanceId>();

  const considerCodexProvider = (
    instanceId: ProviderInstanceId,
    provider: ServerProvider,
    order: number,
  ) => {
    if (excluded.has(instanceId) || seenCodex.has(instanceId)) return;
    seenCodex.add(instanceId);
    const explicitIndex = explicitIndexById.get(instanceId) ?? Number.MAX_SAFE_INTEGER;
    const health = evaluateCodexFallbackHealth(provider, explicitIndex, order, now);
    if (!health.available || health.exhausted) return;
    if (health.quotaKnown) {
      if (health.healthy) knownHealthyCodex.push(health);
      else knownTightCodex.push(health);
      return;
    }
    unknownQuotaCodex.push({ instanceId, explicitIndex, providerOrder: order });
  };

  for (const instanceId of input.candidates) {
    if (excluded.has(instanceId)) continue;
    const match = providerById.get(instanceId);
    if (match === undefined) {
      if (!seenNonCodex.has(instanceId)) {
        seenNonCodex.add(instanceId);
        nonCodexExplicit.push(instanceId);
      }
      continue;
    }
    if (match.provider.driver === "codex") {
      considerCodexProvider(instanceId, match.provider, match.order);
    } else if (!seenNonCodex.has(instanceId)) {
      seenNonCodex.add(instanceId);
      nonCodexExplicit.push(instanceId);
    }
  }

  unknownQuotaCodex.sort(
    (left, right) =>
      left.explicitIndex - right.explicitIndex || left.providerOrder - right.providerOrder,
  );

  return [
    ...orderKnownCodexCandidates(knownHealthyCodex).map((entry) => entry.instanceId),
    ...orderKnownCodexCandidates(knownTightCodex).map((entry) => entry.instanceId),
    ...unknownQuotaCodex.map((entry) => entry.instanceId),
    ...nonCodexExplicit,
  ];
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
