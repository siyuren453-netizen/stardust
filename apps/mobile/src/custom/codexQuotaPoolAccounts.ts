import {
  DEFAULT_SERVER_SETTINGS,
  isCodexQuotaPoolContinuationCompatible,
  isCodexQuotaPoolEligibleProvider,
  isProviderAvailable,
  type ModelSelection,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
  type ServerProviderUsageWindow,
  type ServerSettings,
} from "@t3tools/contracts";
import { remainingPercent } from "@t3tools/shared/usageLimits";
import { CODEX_PLAN_WEIGHT } from "./codexPlanWeight";
import {
  type CodexQuotaPoolCopyKey,
  codexAccountBlockReason,
  type CodexAccountAuthIssueKey,
  codexAccountAuthIssue,
  compactCodexAccountName,
  type CodexAccountIdentity,
  formatCodexAccountIdentity,
} from "./codexQuotaPoolText";

export const CODEX_QUOTA_POOL_GROUP_KEY = "__codex_quota_pool__";

export const CODEX_QUOTA_POOL_THRESHOLDS = [80, 85, 90, 95, 100] as const;

export const CODEX_QUOTA_POOL_FRESH_MS = 30 * 60_000;

const CODEX_BOTTLENECK_TIE_BAND_PERCENT = 5;

export interface CodexQuotaWindowReading {
  readonly id: string;
  readonly kind: ServerProviderUsageWindow["kind"];
  readonly label: string;
  readonly remainingPercent: number;
  readonly usedPercent: number;
  readonly exhausted: boolean;
  readonly resetsInMs: number | null;
  readonly resetsAt?: string | undefined;
  readonly windowDurationMins?: number | undefined;
}

export function readCodexQuotaWindow(
  window: ServerProviderUsageWindow,
  now: number,
): CodexQuotaWindowReading {
  const resetAt = window.resetsAt === undefined ? Number.NaN : Date.parse(window.resetsAt);
  const resetValid = Number.isFinite(resetAt);
  if (resetValid && resetAt <= now) {
    return {
      id: window.id,
      kind: window.kind,
      label: window.label,
      remainingPercent: 100,
      usedPercent: 0,
      exhausted: false,
      resetsInMs: null,
      resetsAt: window.resetsAt,
    };
  }
  const remaining = remainingPercent(window);
  const used = Math.max(0, Math.min(100, Math.round(window.usedPercent)));
  return {
    id: window.id,
    kind: window.kind,
    label: window.label,
    remainingPercent: remaining,
    usedPercent: used,
    exhausted: used >= 100,
    resetsInMs: resetValid ? resetAt - now : null,
    resetsAt: window.resetsAt,
    ...(window.windowDurationMins !== undefined
      ? { windowDurationMins: window.windowDurationMins }
      : {}),
  };
}

export interface CodexPoolAccountStatus {
  readonly provider: ServerProvider;
  readonly instanceId: ProviderInstanceId;
  readonly identity: CodexAccountIdentity;
  readonly available: boolean;
  readonly usable: boolean;
  readonly active: boolean;
  readonly inPool: boolean;
  readonly authIssue: CodexAccountAuthIssueKey | undefined;
  readonly blocked: CodexQuotaPoolCopyKey | undefined;
  readonly exhausted: boolean;
  readonly usingCredits: boolean;
  readonly needsRefresh: boolean;
  readonly windows: ReadonlyArray<CodexQuotaWindowReading>;
  readonly sessionWindow: CodexQuotaWindowReading | null;
  readonly weeklyWindow: CodexQuotaWindowReading | null;
  readonly bottleneckRemainingPercent: number | null;
  readonly soonestResetMs: number | null;
  readonly resetCredits: number | undefined;
}

function isLimitsFresh(
  limits: ServerProviderUsageLimits | undefined,
  now: number,
  connected: boolean,
): boolean {
  if (!connected || !limits || limits.unavailable !== undefined) return false;
  const checkedAt = Date.parse(limits.checkedAt);
  return Number.isFinite(checkedAt) && now - checkedAt <= CODEX_QUOTA_POOL_FRESH_MS;
}

export function evaluateCodexAccountQuota(
  provider: ServerProvider,
  now: number,
  options?: {
    readonly activeInstanceId?: ProviderInstanceId | null | undefined;
    readonly groupKey?: string | undefined;
    readonly connected?: boolean | undefined;
  },
): CodexPoolAccountStatus {
  const connected = options?.connected ?? true;
  const limits = provider.usageLimits;
  const authIssue = codexAccountAuthIssue(provider);
  const blocked = authIssue ? undefined : codexAccountBlockReason(limits);
  const available =
    connected &&
    provider.enabled &&
    provider.installed &&
    provider.auth.status === "authenticated" &&
    isProviderAvailable(provider);
  const reportedWindows = limits?.unavailable === undefined ? (limits?.windows ?? []) : [];
  const planWindows = reportedWindows.filter(
    (window) => window.kind === "session" || window.kind === "weekly",
  );
  const relevantWindows =
    planWindows.length > 0
      ? planWindows
      : reportedWindows.filter((window) => window.id !== "individual");
  const fresh = isLimitsFresh(limits, now, connected);
  const needsRefresh =
    available &&
    !blocked &&
    relevantWindows.some((window) => {
      const resetAt = window.resetsAt === undefined ? Number.NaN : Date.parse(window.resetsAt);
      return Number.isFinite(resetAt) && resetAt <= now;
    });
  const readings =
    available && !authIssue && !blocked
      ? relevantWindows
          .filter((window) => Number.isFinite(window.usedPercent))
          .map((window) => readCodexQuotaWindow(window, now))
      : [];
  const planExhausted = readings.some((reading) => reading.exhausted);
  const usingCredits = planExhausted && limits?.canUseCredits === true;
  const exhausted = limits?.zeroSpendCap === true || (planExhausted && !usingCredits);
  const sessionWindow = readings.find((reading) => reading.kind === "session") ?? null;
  const weeklyWindow = readings.find((reading) => reading.kind === "weekly") ?? null;

  let bottleneckRemainingPercent: number | null = null;
  let soonestResetMs: number | null = null;
  if (limits?.zeroSpendCap === true || blocked !== undefined) {
    bottleneckRemainingPercent = 0;
  } else if (readings.length > 0) {
    bottleneckRemainingPercent = Math.min(...readings.map((reading) => reading.remainingPercent));
    for (const reading of readings) {
      if (
        reading.resetsInMs !== null &&
        (soonestResetMs === null || reading.resetsInMs < soonestResetMs)
      ) {
        soonestResetMs = reading.resetsInMs;
      }
    }
  }

  const active =
    options?.activeInstanceId !== undefined &&
    options.activeInstanceId !== null &&
    provider.instanceId === options.activeInstanceId;
  const inPool =
    options?.groupKey === undefined ||
    active ||
    provider.continuation?.groupKey === options.groupKey;
  const usable = available && !authIssue && !blocked && !exhausted;

  return {
    provider,
    instanceId: provider.instanceId,
    identity: formatCodexAccountIdentity({
      displayName: provider.displayName,
      email: provider.auth.email,
      plan: provider.auth.label,
      fallbackKey: provider.instanceId,
    }),
    available,
    usable,
    active,
    inPool,
    authIssue,
    blocked,
    exhausted,
    usingCredits,
    needsRefresh,
    windows: readings,
    sessionWindow,
    weeklyWindow,
    bottleneckRemainingPercent,
    soonestResetMs,
    resetCredits: fresh ? limits?.resetCredits?.availableCount : undefined,
  };
}

export interface CodexQuotaPoolSummary {
  readonly enabled: boolean;
  readonly threshold: number;
  readonly isPooled: boolean;
  readonly totalCount: number;
  readonly availableCount: number;
  readonly usableCount: number;
  readonly totalUsableCount: number;
  readonly canTakeOverCount: number;
  readonly takeOverCandidateCount: number;
  readonly unknownCount: number;
  readonly activeInstanceId: ProviderInstanceId | null;
  readonly sessionRemainingPercent: number | null;
  readonly sessionResetsInMs: number | null;
  readonly weeklyRemainingPercent: number | null;
  readonly weeklyResetsInMs: number | null;
  readonly bottleneckRemainingPercent: number | null;
  readonly poolAuthIssue: CodexAccountAuthIssueKey | undefined;
  readonly accounts: ReadonlyArray<CodexPoolAccountStatus>;
}

function aggregatePooledWindow(
  accounts: ReadonlyArray<CodexPoolAccountStatus>,
  kind: "session" | "weekly",
): { readonly remainingPercent: number | null; readonly resetsInMs: number | null } {
  const entries: Array<{
    readonly reading: CodexQuotaWindowReading;
    readonly plan: string | undefined;
  }> = [];
  for (const account of accounts) {
    if (!account.inPool || !account.usable) continue;
    const reading = kind === "session" ? account.sessionWindow : account.weeklyWindow;
    if (!reading) continue;
    entries.push({ reading, plan: account.provider.auth.label });
  }
  if (entries.length === 0) {
    return { remainingPercent: null, resetsInMs: null };
  }
  const capacities = entries.map((entry) =>
    entry.plan ? CODEX_PLAN_WEIGHT[entry.plan] : undefined,
  );
  const usePlanWeights = capacities.every((value): value is number => value !== undefined);
  let totalWeight = 0;
  let weightedRemaining = 0;
  let soonestResetMs: number | null = null;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const weight = usePlanWeights ? capacities[i]! : 1;
    totalWeight += weight;
    weightedRemaining += entry.reading.remainingPercent * weight;
    if (
      entry.reading.resetsInMs !== null &&
      (soonestResetMs === null || entry.reading.resetsInMs < soonestResetMs)
    ) {
      soonestResetMs = entry.reading.resetsInMs;
    }
  }
  return {
    remainingPercent: totalWeight > 0 ? Math.round(weightedRemaining / totalWeight) : null,
    resetsInMs: soonestResetMs,
  };
}

export function isCodexQuotaPoolEnabled(
  settings: Pick<ServerSettings, "codexQuotaPoolEnabled"> | null | undefined,
): boolean {
  return settings?.codexQuotaPoolEnabled ?? DEFAULT_SERVER_SETTINGS.codexQuotaPoolEnabled;
}

export function buildCodexQuotaPoolSummary(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings?:
    | Pick<ServerSettings, "codexQuotaPoolEnabled" | "codexQuotaPoolThreshold">
    | null
    | undefined;
  readonly activeInstanceId?: ProviderInstanceId | null | undefined;
  readonly now: number;
  readonly connected?: boolean | undefined;
}): CodexQuotaPoolSummary | null {
  const codexProviders = input.providers.filter((provider) =>
    isCodexQuotaPoolEligibleProvider(provider),
  );
  if (codexProviders.length === 0) return null;

  const enabled = isCodexQuotaPoolEnabled(input.settings);
  const threshold =
    input.settings?.codexQuotaPoolThreshold ?? DEFAULT_SERVER_SETTINGS.codexQuotaPoolThreshold;
  const activeProvider =
    input.activeInstanceId !== null && input.activeInstanceId !== undefined
      ? codexProviders.find((provider) => provider.instanceId === input.activeInstanceId)
      : undefined;
  const groupKey = activeProvider?.continuation?.groupKey;

  const evaluated = codexProviders.map((provider) =>
    evaluateCodexAccountQuota(provider, input.now, {
      activeInstanceId: activeProvider?.instanceId,
      groupKey,
      connected: input.connected,
    }),
  );

  const accounts = evaluated.map((account) => ({
    ...account,
    inPool:
      activeProvider === undefined ||
      account.active ||
      (enabled &&
        account.available &&
        (activeProvider.continuation?.groupKey === undefined ||
          isCodexQuotaPoolContinuationCompatible(activeProvider, account.provider))),
  }));

  // Hermes lacks Array#toSorted; copy before sorting.
  const sortedAccounts = [...accounts].sort((left, right) => {
    if (left.usable !== right.usable) return Number(right.usable) - Number(left.usable);
    if (left.active !== right.active) return Number(right.active) - Number(left.active);
    const leftRem = left.bottleneckRemainingPercent ?? -1;
    const rightRem = right.bottleneckRemainingPercent ?? -1;
    if (leftRem !== rightRem) return rightRem - leftRem;
    return left.identity.name.localeCompare(right.identity.name);
  });

  const session = aggregatePooledWindow(sortedAccounts, "session");
  const weekly = aggregatePooledWindow(sortedAccounts, "weekly");
  const availableCount = sortedAccounts.filter((account) => account.available).length;
  const totalUsableCount = sortedAccounts.filter((account) => account.usable).length;
  const usableCount = sortedAccounts.filter((account) => account.inPool && account.usable).length;
  const activeAccount = sortedAccounts.find((account) => account.active);
  const canSwitch =
    activeAccount !== undefined &&
    activeProvider?.continuation?.groupKey !== undefined &&
    (activeAccount.blocked !== undefined ||
      !activeAccount.available ||
      activeAccount.exhausted ||
      (activeAccount.bottleneckRemainingPercent !== null &&
        input.settings?.codexQuotaPoolThreshold !== 100 &&
        100 - activeAccount.bottleneckRemainingPercent >= threshold));
  const canTakeOverCount = canSwitch
    ? sortedAccounts.filter((account) => {
        if (!account.inPool || account.active || !account.usable || account.windows.length === 0)
          return false;
        if (
          activeAccount.bottleneckRemainingPercent === null ||
          activeAccount.exhausted ||
          activeAccount.blocked !== undefined ||
          !activeAccount.available
        ) {
          return true;
        }
        return (
          account.bottleneckRemainingPercent !== null &&
          account.bottleneckRemainingPercent > activeAccount.bottleneckRemainingPercent
        );
      }).length
    : 0;
  const takeOverCandidateCount =
    activeAccount === undefined
      ? 0
      : sortedAccounts.filter((account) => account.inPool && !account.active).length;
  const unknownCount = sortedAccounts.filter(
    (account) => account.inPool && account.usable && account.windows.length === 0,
  ).length;
  const poolAuthIssue =
    sortedAccounts.length > 0 && sortedAccounts.every((account) => account.authIssue !== undefined)
      ? sortedAccounts.some((account) => account.authIssue === "Sign-in expired")
        ? ("Sign-in expired" as const)
        : ("Not signed in" as const)
      : undefined;

  const remainingCandidates = [session.remainingPercent, weekly.remainingPercent].filter(
    (value): value is number => value !== null,
  );
  const bottleneckRemainingPercent =
    remainingCandidates.length > 0 ? Math.min(...remainingCandidates) : null;

  return {
    enabled,
    threshold,
    isPooled: enabled && codexProviders.length >= 2,
    totalCount: accounts.length,
    availableCount,
    usableCount,
    activeInstanceId: activeProvider?.instanceId ?? null,
    sessionRemainingPercent: session.remainingPercent,
    sessionResetsInMs: session.resetsInMs,
    weeklyRemainingPercent: weekly.remainingPercent,
    weeklyResetsInMs: weekly.resetsInMs,
    bottleneckRemainingPercent,
    poolAuthIssue,
    accounts: sortedAccounts,
    totalUsableCount,
    canTakeOverCount,
    takeOverCandidateCount,
    unknownCount,
  };
}

/** Selects the best pooled Codex instance matching server smart-switch health ordering. */
export function pickBestCodexPoolInstance(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly candidateInstanceIds: ReadonlyArray<ProviderInstanceId>;
  readonly activeInstanceId?: ProviderInstanceId | null | undefined;
  readonly preferredInstanceId?: ProviderInstanceId | null | undefined;
  readonly threshold?: number | undefined;
  readonly now: number;
}): ProviderInstanceId | null {
  if (input.candidateInstanceIds.length === 0) return null;
  const providerById = new Map(input.providers.map((provider) => [provider.instanceId, provider]));
  const eligibleCandidateIds = input.candidateInstanceIds.filter((instanceId) => {
    const provider = providerById.get(instanceId);
    return provider === undefined || isCodexQuotaPoolEligibleProvider(provider);
  });
  if (eligibleCandidateIds.length === 0) return null;
  const candidateSet = new Set(eligibleCandidateIds);
  const threshold = input.threshold ?? DEFAULT_SERVER_SETTINGS.codexQuotaPoolThreshold;

  const evaluate = (instanceId: ProviderInstanceId): CodexPoolAccountStatus | null => {
    const provider = providerById.get(instanceId);
    if (!provider || !isCodexQuotaPoolEligibleProvider(provider)) return null;
    return evaluateCodexAccountQuota(provider, input.now, {
      activeInstanceId: input.activeInstanceId,
    });
  };

  if (input.preferredInstanceId && candidateSet.has(input.preferredInstanceId)) {
    const preferred = evaluate(input.preferredInstanceId);
    if (!preferred || preferred.usable) {
      return input.preferredInstanceId;
    }
  }

  if (input.activeInstanceId && candidateSet.has(input.activeInstanceId)) {
    const active = evaluate(input.activeInstanceId);
    if (active && active.usable) {
      const remaining = active.bottleneckRemainingPercent;
      const underThreshold = remaining === null || threshold === 100 || 100 - remaining < threshold;
      if (underThreshold) {
        return input.activeInstanceId;
      }
    }
  }

  const statuses = eligibleCandidateIds
    .map((instanceId, order) => ({ instanceId, order, status: evaluate(instanceId) }))
    .filter((entry) => entry.status !== null && entry.status.usable);

  if (statuses.length === 0) {
    return input.activeInstanceId && candidateSet.has(input.activeInstanceId)
      ? input.activeInstanceId
      : (eligibleCandidateIds[0] ?? null);
  }

  const known = statuses.filter(
    (entry) =>
      entry.status!.bottleneckRemainingPercent !== null &&
      entry.status!.bottleneckRemainingPercent > 0,
  );
  if (known.length > 0) {
    const maxRemaining = Math.max(
      ...known.map((entry) => entry.status!.bottleneckRemainingPercent ?? 0),
    );
    const bandFloor = maxRemaining - CODEX_BOTTLENECK_TIE_BAND_PERCENT;
    const ordered = [...known].sort((left, right) => {
      const leftRem = left.status!.bottleneckRemainingPercent ?? -1;
      const rightRem = right.status!.bottleneckRemainingPercent ?? -1;
      const leftInBand = leftRem >= bandFloor;
      const rightInBand = rightRem >= bandFloor;
      if (leftInBand !== rightInBand) return Number(rightInBand) - Number(leftInBand);
      if (leftInBand && rightInBand) {
        const leftReset = left.status!.soonestResetMs ?? Number.POSITIVE_INFINITY;
        const rightReset = right.status!.soonestResetMs ?? Number.POSITIVE_INFINITY;
        if (leftReset !== rightReset) return leftReset - rightReset;
      }
      if (leftRem !== rightRem) return rightRem - leftRem;
      return left.order - right.order;
    });
    return ordered[0]!.instanceId;
  }

  const creditOverage = statuses.find((entry) => entry.status!.usingCredits);
  if (creditOverage) return creditOverage.instanceId;

  return statuses[0]!.instanceId;
}

export interface PooledModelOptionLike {
  readonly catalogSlug?: string;
  readonly key: string;
  readonly providerKey: string;
  readonly providerLabel: string;
  readonly providerDriver: string;
  readonly isUnavailable?: boolean | undefined;
  readonly isHidden?: boolean | undefined;
  readonly selection: {
    readonly instanceId: ProviderInstanceId;
    readonly model: string;
  };
}

export interface PooledProviderGroupLike<TModel extends PooledModelOptionLike> {
  readonly providerKey: string;
  readonly providerLabel: string;
  readonly models: ReadonlyArray<TModel>;
}

export interface CollapsedCodexGroupsResult<
  TModel extends PooledModelOptionLike,
  TGroup extends PooledProviderGroupLike<TModel>,
> {
  readonly groups: ReadonlyArray<TGroup>;
  readonly isPooled: boolean;
  readonly pooledCodexInstanceIds: ReadonlySet<ProviderInstanceId>;
  readonly pooledFavoriteKeys: ReadonlySet<string>;
  readonly representativeInstanceId: ProviderInstanceId | undefined;
}

/**
 * Collapses >= 2 Codex provider groups into one unified Smart Quota Pool section
 * while preserving real `${instanceId}:${model}` keys on every model row.
 */
export function collapseCodexProviderGroups<
  TModel extends PooledModelOptionLike,
  TGroup extends PooledProviderGroupLike<TModel>,
>(input: {
  readonly groups: ReadonlyArray<TGroup>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings?:
    | Pick<ServerSettings, "codexQuotaPoolEnabled" | "codexQuotaPoolThreshold">
    | null
    | undefined;
  readonly activeSelection?: Pick<ModelSelection, "instanceId" | "model"> | null | undefined;
  readonly preferredCodexInstanceId?: ProviderInstanceId | null | undefined;
  readonly favoriteKeys: ReadonlySet<string>;
  readonly now: number;
  readonly poolLabel: string;
}): CollapsedCodexGroupsResult<TModel, TGroup> {
  const eligibleCodexIds = new Set<ProviderInstanceId>(
    input.providers
      .filter((provider) => isCodexQuotaPoolEligibleProvider(provider))
      .map((provider) => provider.instanceId),
  );
  const isEligibleCodexGroup = (group: TGroup): boolean => {
    const firstModel = group.models[0];
    return (
      firstModel !== undefined &&
      firstModel.providerDriver === "codex" &&
      eligibleCodexIds.has(firstModel.selection.instanceId)
    );
  };
  const codexGroups = input.groups.filter(isEligibleCodexGroup);
  const enabled = isCodexQuotaPoolEnabled(input.settings);
  if (!enabled || codexGroups.length < 2) {
    return {
      groups: input.groups,
      isPooled: false,
      pooledCodexInstanceIds: new Set(),
      pooledFavoriteKeys: input.favoriteKeys,
      representativeInstanceId: codexGroups[0]?.models[0]?.selection.instanceId,
    };
  }

  const pooledCodexInstanceIds = new Set<ProviderInstanceId>();
  const candidatesBySlug = new Map<string, TModel[]>();
  const slugOrder: string[] = [];
  for (const group of codexGroups) {
    for (const model of group.models) {
      pooledCodexInstanceIds.add(model.selection.instanceId);
      const slug = model.catalogSlug ?? model.selection.model;
      const existing = candidatesBySlug.get(slug);
      if (existing) {
        existing.push(model);
      } else {
        slugOrder.push(slug);
        candidatesBySlug.set(slug, [model]);
      }
    }
  }

  const threshold =
    input.settings?.codexQuotaPoolThreshold ?? DEFAULT_SERVER_SETTINGS.codexQuotaPoolThreshold;
  const unifiedModels: TModel[] = [];
  const pooledFavoriteKeys = new Set(input.favoriteKeys);

  for (const slug of slugOrder) {
    const candidates = candidatesBySlug.get(slug) ?? [];
    if (candidates.length === 0) continue;

    const usable = candidates.filter(
      (candidate) => !candidate.isUnavailable && !candidate.isHidden,
    );
    const poolCandidates = usable.length > 0 ? usable : candidates;

    const exactPreferred =
      input.preferredCodexInstanceId !== null && input.preferredCodexInstanceId !== undefined
        ? poolCandidates.find(
            (candidate) => candidate.selection.instanceId === input.preferredCodexInstanceId,
          )
        : undefined;
    const exactActive = candidates.find(
      (candidate) =>
        candidate.selection.instanceId === input.activeSelection?.instanceId &&
        candidate.selection.model === input.activeSelection.model,
    );

    let chosen: TModel;
    if (exactPreferred) {
      chosen = exactPreferred;
    } else if (exactActive) {
      chosen = exactActive;
    } else {
      const bestInstanceId = pickBestCodexPoolInstance({
        providers: input.providers,
        candidateInstanceIds: poolCandidates.map((candidate) => candidate.selection.instanceId),
        activeInstanceId: input.activeSelection?.instanceId,
        preferredInstanceId: input.preferredCodexInstanceId,
        threshold,
        now: input.now,
      });
      chosen =
        poolCandidates.find((candidate) => candidate.selection.instanceId === bestInstanceId) ??
        poolCandidates[0]!;
    }

    unifiedModels.push({
      ...chosen,
      providerKey: CODEX_QUOTA_POOL_GROUP_KEY,
      providerLabel: input.poolLabel,
    });

    if (candidates.some((model) => input.favoriteKeys.has(model.key))) {
      pooledFavoriteKeys.add(chosen.key);
    }
  }

  const representativeInstanceId =
    pickBestCodexPoolInstance({
      providers: input.providers,
      candidateInstanceIds: [...pooledCodexInstanceIds],
      activeInstanceId: input.activeSelection?.instanceId,
      preferredInstanceId: input.preferredCodexInstanceId,
      threshold,
      now: input.now,
    }) ?? unifiedModels[0]?.selection.instanceId;

  const firstCodexGroup = codexGroups[0]!;
  const unifiedGroup: TGroup = {
    ...firstCodexGroup,
    providerKey: CODEX_QUOTA_POOL_GROUP_KEY,
    providerLabel: input.poolLabel,
    models: unifiedModels,
  };

  let inserted = false;
  const groups: TGroup[] = [];
  for (const group of input.groups) {
    if (isEligibleCodexGroup(group)) {
      if (!inserted) {
        groups.push(unifiedGroup);
        inserted = true;
      }
      continue;
    }
    groups.push(group);
  }

  return {
    groups,
    isPooled: true,
    pooledCodexInstanceIds,
    pooledFavoriteKeys,
    representativeInstanceId,
  };
}

export function filterRedundantCodexNotices(
  notices: ReadonlyArray<string>,
  codexAccounts: ReadonlyArray<CodexPoolAccountStatus>,
): ReadonlyArray<string> {
  if (codexAccounts.length === 0 || notices.length === 0) return notices;
  const shown = new Set<string>();
  for (const account of codexAccounts) {
    const names = [
      account.provider.displayName,
      account.identity.name,
      account.identity.fullName,
      account.provider.instanceId,
      account.provider.auth.email,
    ];
    for (const candidate of names) {
      const normalized = candidate?.trim().toLowerCase();
      if (normalized) shown.add(normalized);
    }
  }
  return notices.filter((notice) => {
    const rawSubject = (notice.split(": ", 1)[0] ?? "").trim();
    if (!rawSubject) return true;
    const strippedEnv = rawSubject.includes(" · ")
      ? rawSubject.slice(rawSubject.indexOf(" · ") + 3).trim()
      : rawSubject;
    const compacted = compactCodexAccountName(strippedEnv).toLowerCase();
    return (
      !shown.has(rawSubject.toLowerCase()) &&
      !shown.has(strippedEnv.toLowerCase()) &&
      !shown.has(compacted)
    );
  });
}
