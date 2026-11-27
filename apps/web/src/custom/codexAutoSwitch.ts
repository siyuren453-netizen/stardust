import {
  isProviderAvailable,
  type ModelSelection,
  type OrchestrationV2Run,
  type ProviderInstanceId,
  type RunId,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { latestExecutedRun } from "@t3tools/shared/orchestrationV2ThreadError";
import { useSyncExternalStore } from "react";

export type CodexAutoSwitchStrategy = "threshold" | "healthiest";

export interface CodexAutoSwitchConfig {
  readonly enabled: boolean;
  readonly strategy: CodexAutoSwitchStrategy;
  readonly switchThresholdPercent: number;
  readonly poolInstanceIds: readonly string[];
}

export const CODEX_AUTO_SWITCH_STORAGE_KEY = "stardust.custom.codexAutoSwitch.v1";
export const CODEX_AUTO_SWITCH_THRESHOLDS = [80, 85, 90, 95] as const;
const MIN_SWITCH_THRESHOLD_PERCENT = 50;
const MAX_SWITCH_THRESHOLD_PERCENT = 99;
const BOTTLENECK_TIE_BAND_PERCENT = 5;

export const DEFAULT_CODEX_AUTO_SWITCH_CONFIG: CodexAutoSwitchConfig = Object.freeze({
  enabled: true,
  strategy: "threshold",
  switchThresholdPercent: 90,
  poolInstanceIds: Object.freeze([]),
});

const configListeners = new Set<() => void>();
let cachedConfig: CodexAutoSwitchConfig | null = null;
let cachedStorageRaw: string | null | undefined;
let storageListenerAttached = false;

const lockListeners = new Set<() => void>();
const lockedThreadKeys = new Set<string>();

function readStorageRaw(): string | null {
  if (typeof localStorage === "undefined") {
    return null;
  }
  try {
    return localStorage.getItem(CODEX_AUTO_SWITCH_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStorageRaw(serialized: string): boolean {
  if (typeof localStorage === "undefined") {
    return false;
  }
  try {
    localStorage.setItem(CODEX_AUTO_SWITCH_STORAGE_KEY, serialized);
    return true;
  } catch {
    // Keep the in-memory config authoritative when storage quota or private mode blocks writes.
    return false;
  }
}

function clampThreshold(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_CODEX_AUTO_SWITCH_CONFIG.switchThresholdPercent;
  }
  return Math.min(
    MAX_SWITCH_THRESHOLD_PERCENT,
    Math.max(MIN_SWITCH_THRESHOLD_PERCENT, Math.round(value)),
  );
}

function normalizePoolInstanceIds(entries: unknown): readonly string[] {
  if (!Array.isArray(entries)) {
    return DEFAULT_CODEX_AUTO_SWITCH_CONFIG.poolInstanceIds;
  }
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const entry of entries) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    normalized.push(trimmed);
  }
  return normalized;
}

function parseCodexAutoSwitchConfig(raw: string | null): CodexAutoSwitchConfig {
  if (raw === null || raw.trim().length === 0) {
    return DEFAULT_CODEX_AUTO_SWITCH_CONFIG;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return DEFAULT_CODEX_AUTO_SWITCH_CONFIG;
    }
    const record = parsed as Record<string, unknown>;
    const strategy: CodexAutoSwitchStrategy =
      record.strategy === "healthiest" || record.strategy === "threshold"
        ? record.strategy
        : DEFAULT_CODEX_AUTO_SWITCH_CONFIG.strategy;
    return {
      enabled:
        typeof record.enabled === "boolean"
          ? record.enabled
          : DEFAULT_CODEX_AUTO_SWITCH_CONFIG.enabled,
      strategy,
      switchThresholdPercent: clampThreshold(record.switchThresholdPercent),
      poolInstanceIds: normalizePoolInstanceIds(record.poolInstanceIds),
    };
  } catch {
    return DEFAULT_CODEX_AUTO_SWITCH_CONFIG;
  }
}

function emitConfigChange(): void {
  for (const listener of configListeners) {
    listener();
  }
}

function emitLockChange(): void {
  for (const listener of lockListeners) {
    listener();
  }
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key !== null && event.key !== CODEX_AUTO_SWITCH_STORAGE_KEY) {
    return;
  }
  const nextRaw = event.key === null ? readStorageRaw() : event.newValue;
  if (nextRaw === cachedStorageRaw && cachedConfig !== null) {
    return;
  }
  cachedStorageRaw = nextRaw;
  cachedConfig = parseCodexAutoSwitchConfig(nextRaw);
  emitConfigChange();
}

function ensureStorageListener(): void {
  if (storageListenerAttached || typeof window === "undefined") {
    return;
  }
  window.addEventListener("storage", handleStorageEvent);
  storageListenerAttached = true;
}

export function getCodexAutoSwitchConfigSnapshot(): CodexAutoSwitchConfig {
  if (cachedConfig !== null) {
    return cachedConfig;
  }
  const raw = readStorageRaw();
  cachedStorageRaw = raw;
  cachedConfig = parseCodexAutoSwitchConfig(raw);
  return cachedConfig;
}

function subscribeCodexAutoSwitchConfig(listener: () => void): () => void {
  ensureStorageListener();
  configListeners.add(listener);
  return () => {
    configListeners.delete(listener);
  };
}

export function useCodexAutoSwitchConfig(): CodexAutoSwitchConfig {
  return useSyncExternalStore(
    subscribeCodexAutoSwitchConfig,
    getCodexAutoSwitchConfigSnapshot,
    () => DEFAULT_CODEX_AUTO_SWITCH_CONFIG,
  );
}

function arraysEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

function commitCodexAutoSwitchConfig(next: CodexAutoSwitchConfig): CodexAutoSwitchConfig {
  const serialized = JSON.stringify(next);
  cachedConfig = next;
  if (writeStorageRaw(serialized)) {
    cachedStorageRaw = serialized;
  }
  emitConfigChange();
  return next;
}

function updateCodexAutoSwitchConfig(patch: Partial<CodexAutoSwitchConfig>): CodexAutoSwitchConfig {
  const current = getCodexAutoSwitchConfigSnapshot();
  const next: CodexAutoSwitchConfig = {
    enabled: patch.enabled ?? current.enabled,
    strategy: patch.strategy ?? current.strategy,
    switchThresholdPercent:
      patch.switchThresholdPercent !== undefined
        ? clampThreshold(patch.switchThresholdPercent)
        : current.switchThresholdPercent,
    poolInstanceIds:
      patch.poolInstanceIds !== undefined
        ? normalizePoolInstanceIds(patch.poolInstanceIds)
        : current.poolInstanceIds,
  };
  if (
    next.enabled === current.enabled &&
    next.strategy === current.strategy &&
    next.switchThresholdPercent === current.switchThresholdPercent &&
    arraysEqual(next.poolInstanceIds, current.poolInstanceIds)
  ) {
    return current;
  }
  return commitCodexAutoSwitchConfig(next);
}

export function setCodexAutoSwitchEnabled(enabled: boolean): CodexAutoSwitchConfig {
  return updateCodexAutoSwitchConfig({ enabled });
}

export function setCodexAutoSwitchStrategy(
  strategy: CodexAutoSwitchStrategy,
): CodexAutoSwitchConfig {
  return updateCodexAutoSwitchConfig({ strategy });
}

export function setCodexAutoSwitchThreshold(thresholdPercent: number): CodexAutoSwitchConfig {
  return updateCodexAutoSwitchConfig({ switchThresholdPercent: thresholdPercent });
}

export function setCodexAutoSwitchPoolInstanceIds(
  poolInstanceIds: readonly string[],
): CodexAutoSwitchConfig {
  return updateCodexAutoSwitchConfig({ poolInstanceIds });
}

export function isCodexInstanceInPool(
  instanceId: string,
  poolInstanceIds: readonly string[],
): boolean {
  return poolInstanceIds.length === 0 || poolInstanceIds.includes(instanceId);
}

export function toggleCodexAutoSwitchPoolInstance(
  instanceId: string,
  allEnabledCodexIds: readonly string[],
): CodexAutoSwitchConfig {
  const current = getCodexAutoSwitchConfigSnapshot();
  const effectiveSet = new Set<string>(
    current.poolInstanceIds.length === 0 ? allEnabledCodexIds : current.poolInstanceIds,
  );
  if (effectiveSet.has(instanceId)) {
    effectiveSet.delete(instanceId);
  } else {
    effectiveSet.add(instanceId);
  }
  // Keep empty array as the canonical "all enabled Codex accounts" mode.
  const allIncluded =
    allEnabledCodexIds.length > 0 && allEnabledCodexIds.every((id) => effectiveSet.has(id));
  if (allIncluded) {
    return updateCodexAutoSwitchConfig({ poolInstanceIds: [] });
  }
  const ordered = allEnabledCodexIds.filter((id) => effectiveSet.has(id));
  for (const id of effectiveSet) {
    if (!ordered.includes(id)) ordered.push(id);
  }
  return updateCodexAutoSwitchConfig({ poolInstanceIds: ordered });
}

export function isCodexAutoSwitchLocked(threadKey: string | null): boolean {
  return threadKey !== null && lockedThreadKeys.has(threadKey);
}

export function setCodexAutoSwitchLocked(threadKey: string, locked: boolean): void {
  const alreadyLocked = lockedThreadKeys.has(threadKey);
  if (alreadyLocked === locked) return;
  if (locked) {
    lockedThreadKeys.add(threadKey);
  } else {
    lockedThreadKeys.delete(threadKey);
  }
  emitLockChange();
}

export function toggleCodexAutoSwitchLocked(threadKey: string): boolean {
  const next = !lockedThreadKeys.has(threadKey);
  setCodexAutoSwitchLocked(threadKey, next);
  return next;
}

function subscribeCodexAutoSwitchLocks(listener: () => void): () => void {
  lockListeners.add(listener);
  return () => {
    lockListeners.delete(listener);
  };
}

export function useCodexAutoSwitchThreadLocked(threadKey: string | null): boolean {
  return useSyncExternalStore(
    subscribeCodexAutoSwitchLocks,
    () => isCodexAutoSwitchLocked(threadKey),
    () => false,
  );
}

export interface CodexWindowQuota {
  readonly usedPercent: number;
  readonly remainingPercent: number;
  readonly resetsAt: string | null;
  readonly resetsInMs: number | null;
  readonly exhausted: boolean;
}

export interface CodexAccountQuotaHealth {
  readonly instanceId: ProviderInstanceId;
  readonly label: string;
  readonly available: boolean;
  readonly quotaKnown: boolean;
  readonly quotaUnavailableReason: string | null;
  readonly exhausted: boolean;
  readonly session: CodexWindowQuota | null;
  readonly weekly: CodexWindowQuota | null;
  readonly bottleneckRemainingPercent: number | null;
  readonly soonestResetMs: number | null;
  readonly healthyForThreshold: boolean;
}

export type CodexAutoSwitchReason =
  | "disabled"
  | "locked"
  | "not-codex"
  | "single-account"
  | "current-healthy"
  | "already-optimal"
  | "threshold-exceeded"
  | "healthiest-selected"
  | "current-unavailable"
  | "forced-switch"
  | "no-better-candidate";

export interface CodexAutoSwitchDecision {
  readonly shouldSwitch: boolean;
  readonly targetInstanceId: ProviderInstanceId | null;
  readonly current: CodexAccountQuotaHealth | null;
  readonly target: CodexAccountQuotaHealth | null;
  readonly reason: CodexAutoSwitchReason;
  readonly candidates: readonly CodexAccountQuotaHealth[];
}

export interface SelectOptimalCodexInstanceInput {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly currentInstanceId: ProviderInstanceId | null;
  readonly config: CodexAutoSwitchConfig;
  readonly threadKey?: string | null;
  readonly locked?: boolean;
  readonly excludeInstanceIds?: ReadonlyArray<ProviderInstanceId>;
  readonly forceSwitch?: boolean;
  readonly now?: number;
}

export function resolveCodexDisplayName(provider: ServerProvider): string {
  const displayName = provider.displayName?.trim();
  return displayName && displayName.length > 0 ? displayName : provider.instanceId;
}

function readWindowQuota(window: ServerProviderUsageWindow, now: number): CodexWindowQuota {
  const resetMs = window.resetsAt !== undefined ? Date.parse(window.resetsAt) : Number.NaN;
  const resetValid = Number.isFinite(resetMs);
  if (resetValid && resetMs <= now) {
    return {
      usedPercent: 0,
      remainingPercent: 100,
      resetsAt: null,
      resetsInMs: null,
      exhausted: false,
    };
  }
  const usedPercent = Math.min(100, Math.max(0, Math.round(window.usedPercent)));
  const remainingPercent = Math.max(0, 100 - usedPercent);
  return {
    usedPercent,
    remainingPercent,
    resetsAt: resetValid ? (window.resetsAt ?? null) : null,
    resetsInMs: resetValid ? resetMs - now : null,
    exhausted: usedPercent >= 100,
  };
}

function pickMostConstrainedWindow(
  windows: ReadonlyArray<ServerProviderUsageWindow>,
  now: number,
): CodexWindowQuota | null {
  if (windows.length === 0) return null;
  let constrained: CodexWindowQuota | null = null;
  for (const window of windows) {
    const quota = readWindowQuota(window, now);
    if (
      constrained === null ||
      quota.remainingPercent < constrained.remainingPercent ||
      (quota.remainingPercent === constrained.remainingPercent &&
        (quota.resetsInMs ?? Number.POSITIVE_INFINITY) <
          (constrained.resetsInMs ?? Number.POSITIVE_INFINITY))
    ) {
      constrained = quota;
    }
  }
  return constrained;
}

export function evaluateCodexAccountHealth(
  provider: ServerProvider,
  switchThresholdPercent: number,
  now = Date.now(),
): CodexAccountQuotaHealth {
  const label = resolveCodexDisplayName(provider);
  const available =
    provider.enabled &&
    provider.installed &&
    provider.auth.status !== "unauthenticated" &&
    isProviderAvailable(provider);
  const limits = provider.usageLimits;
  if (!available) {
    return {
      instanceId: provider.instanceId,
      label,
      available: false,
      quotaKnown: false,
      quotaUnavailableReason: null,
      exhausted: false,
      session: null,
      weekly: null,
      bottleneckRemainingPercent: null,
      soonestResetMs: null,
      healthyForThreshold: false,
    };
  }
  if (limits?.zeroSpendCap === true) {
    return {
      instanceId: provider.instanceId,
      label,
      available: true,
      quotaKnown: true,
      quotaUnavailableReason: null,
      exhausted: true,
      session: null,
      weekly: null,
      bottleneckRemainingPercent: 0,
      soonestResetMs: null,
      healthyForThreshold: false,
    };
  }
  if (!limits) {
    return {
      instanceId: provider.instanceId,
      label,
      available: true,
      quotaKnown: false,
      quotaUnavailableReason: null,
      exhausted: false,
      session: null,
      weekly: null,
      bottleneckRemainingPercent: null,
      soonestResetMs: null,
      healthyForThreshold: false,
    };
  }
  if (limits.unavailable !== undefined) {
    return {
      instanceId: provider.instanceId,
      label,
      available: true,
      quotaKnown: false,
      quotaUnavailableReason: limits.unavailable.reason,
      exhausted: false,
      session: null,
      weekly: null,
      bottleneckRemainingPercent: null,
      soonestResetMs: null,
      healthyForThreshold: false,
    };
  }

  const session = pickMostConstrainedWindow(
    limits.windows.filter((window) => window.kind === "session"),
    now,
  );
  const weekly = pickMostConstrainedWindow(
    limits.windows.filter((window) => window.kind === "weekly"),
    now,
  );
  const fallbackWindow =
    session === null && weekly === null
      ? pickMostConstrainedWindow(
          limits.windows.filter((window) => window.id !== "individual"),
          now,
        )
      : null;

  const activeWindows = [session, weekly, fallbackWindow].filter(
    (entry): entry is CodexWindowQuota => entry !== null,
  );
  if (activeWindows.length === 0) {
    return {
      instanceId: provider.instanceId,
      label,
      available: true,
      quotaKnown: false,
      quotaUnavailableReason: null,
      exhausted: false,
      session: null,
      weekly: null,
      bottleneckRemainingPercent: null,
      soonestResetMs: null,
      healthyForThreshold: false,
    };
  }

  let bottleneckRemainingPercent = 100;
  let soonestResetMs: number | null = null;
  let exhausted = false;
  for (const window of activeWindows) {
    if (window.exhausted) exhausted = true;
    if (window.remainingPercent < bottleneckRemainingPercent) {
      bottleneckRemainingPercent = window.remainingPercent;
    }
    if (
      window.resetsInMs !== null &&
      (soonestResetMs === null || window.resetsInMs < soonestResetMs)
    ) {
      soonestResetMs = window.resetsInMs;
    }
  }

  const threshold = clampThreshold(switchThresholdPercent);
  const healthyForThreshold = !exhausted && 100 - bottleneckRemainingPercent < threshold;

  return {
    instanceId: provider.instanceId,
    label,
    available: true,
    quotaKnown: true,
    quotaUnavailableReason: null,
    exhausted,
    session,
    weekly,
    bottleneckRemainingPercent,
    soonestResetMs,
    healthyForThreshold,
  };
}

export function evaluateCodexPoolHealth(
  providers: ReadonlyArray<ServerProvider>,
  config: CodexAutoSwitchConfig,
  now = Date.now(),
): readonly CodexAccountQuotaHealth[] {
  return providers
    .filter((provider) => provider.driver === "codex" && provider.enabled)
    .map((provider) => evaluateCodexAccountHealth(provider, config.switchThresholdPercent, now));
}

function tierOf(health: CodexAccountQuotaHealth): number {
  if (health.healthyForThreshold) return 3;
  if (health.quotaKnown && !health.exhausted) return 2;
  if (!health.exhausted && health.quotaUnavailableReason === null) return 1;
  return 0;
}

function pickOptimalCandidate(
  eligible: ReadonlyArray<CodexAccountQuotaHealth>,
  currentInstanceId: ProviderInstanceId | null,
): CodexAccountQuotaHealth | null {
  if (eligible.length === 0) return null;
  let maxTier = 0;
  for (const item of eligible) {
    const tier = tierOf(item);
    if (tier > maxTier) maxTier = tier;
  }
  const topTier = eligible.filter((item) => tierOf(item) === maxTier);
  if (topTier.length === 1) return topTier[0]!;

  if (maxTier >= 2) {
    let maxBottleneck = -1;
    for (const item of topTier) {
      const bottleneck = item.bottleneckRemainingPercent ?? -1;
      if (bottleneck > maxBottleneck) maxBottleneck = bottleneck;
    }
    const bandFloor = maxBottleneck - BOTTLENECK_TIE_BAND_PERCENT;
    const band = topTier.filter((item) => (item.bottleneckRemainingPercent ?? -1) >= bandFloor);

    let best = band[0]!;
    for (let i = 1; i < band.length; i++) {
      const candidate = band[i]!;
      const candidateReset = candidate.soonestResetMs ?? Number.POSITIVE_INFINITY;
      const bestReset = best.soonestResetMs ?? Number.POSITIVE_INFINITY;
      if (candidateReset !== bestReset) {
        if (candidateReset < bestReset) best = candidate;
        continue;
      }
      const candidateBottleneck = candidate.bottleneckRemainingPercent ?? -1;
      const bestBottleneck = best.bottleneckRemainingPercent ?? -1;
      if (candidateBottleneck !== bestBottleneck) {
        if (candidateBottleneck > bestBottleneck) best = candidate;
        continue;
      }
      if (candidate.instanceId === currentInstanceId) {
        best = candidate;
      }
    }
    return best;
  }

  return topTier.find((item) => item.instanceId === currentInstanceId) ?? topTier[0]!;
}

export function selectOptimalCodexInstance(
  input: SelectOptimalCodexInstanceInput,
): CodexAutoSwitchDecision {
  const now = input.now ?? Date.now();
  const isLocked = input.locked ?? isCodexAutoSwitchLocked(input.threadKey ?? null);
  const currentProvider =
    input.currentInstanceId === null
      ? undefined
      : input.providers.find((provider) => provider.instanceId === input.currentInstanceId);

  if (currentProvider !== undefined && currentProvider.driver !== "codex") {
    return {
      shouldSwitch: false,
      targetInstanceId: input.currentInstanceId,
      current: null,
      target: null,
      reason: "not-codex",
      candidates: [],
    };
  }

  const allCodexHealth = evaluateCodexPoolHealth(input.providers, input.config, now);
  const currentHealth =
    input.currentInstanceId === null
      ? null
      : (allCodexHealth.find((entry) => entry.instanceId === input.currentInstanceId) ??
        (currentProvider
          ? evaluateCodexAccountHealth(currentProvider, input.config.switchThresholdPercent, now)
          : null));

  if (!input.config.enabled) {
    return {
      shouldSwitch: false,
      targetInstanceId: input.currentInstanceId,
      current: currentHealth,
      target: currentHealth,
      reason: "disabled",
      candidates: allCodexHealth,
    };
  }

  if (isLocked) {
    return {
      shouldSwitch: false,
      targetInstanceId: input.currentInstanceId,
      current: currentHealth,
      target: currentHealth,
      reason: "locked",
      candidates: allCodexHealth,
    };
  }

  const excluded = new Set<ProviderInstanceId>(input.excludeInstanceIds ?? []);
  const poolHealth = allCodexHealth.filter((entry) =>
    isCodexInstanceInPool(entry.instanceId, input.config.poolInstanceIds),
  );
  const eligible = poolHealth.filter(
    (entry) =>
      entry.available &&
      !entry.exhausted &&
      entry.quotaUnavailableReason === null &&
      !excluded.has(entry.instanceId),
  );

  if (!input.forceSwitch && allCodexHealth.length < 2) {
    return {
      shouldSwitch: false,
      targetInstanceId: input.currentInstanceId,
      current: currentHealth,
      target: currentHealth,
      reason: "single-account",
      candidates: allCodexHealth,
    };
  }

  const currentExcluded = input.currentInstanceId !== null && excluded.has(input.currentInstanceId);
  const currentUsable =
    currentHealth !== null &&
    currentHealth.available &&
    !currentHealth.exhausted &&
    currentHealth.quotaUnavailableReason === null &&
    !currentExcluded;

  if (!input.forceSwitch && input.config.strategy === "threshold" && currentUsable) {
    // Keep current account while healthy or before quota metrics arrive.
    if (currentHealth.healthyForThreshold || !currentHealth.quotaKnown) {
      return {
        shouldSwitch: false,
        targetInstanceId: input.currentInstanceId,
        current: currentHealth,
        target: currentHealth,
        reason: "current-healthy",
        candidates: allCodexHealth,
      };
    }
  }

  const best = pickOptimalCandidate(eligible, input.currentInstanceId);
  if (best === null) {
    return {
      shouldSwitch: false,
      targetInstanceId: input.forceSwitch ? null : input.currentInstanceId,
      current: currentHealth,
      target: null,
      reason: "no-better-candidate",
      candidates: allCodexHealth,
    };
  }

  if (best.instanceId === input.currentInstanceId) {
    return {
      shouldSwitch: false,
      targetInstanceId: input.currentInstanceId,
      current: currentHealth,
      target: best,
      reason: "already-optimal",
      candidates: allCodexHealth,
    };
  }

  if (input.forceSwitch) {
    return {
      shouldSwitch: true,
      targetInstanceId: best.instanceId,
      current: currentHealth,
      target: best,
      reason: "forced-switch",
      candidates: allCodexHealth,
    };
  }

  if (!currentUsable) {
    return {
      shouldSwitch: true,
      targetInstanceId: best.instanceId,
      current: currentHealth,
      target: best,
      reason: "current-unavailable",
      candidates: allCodexHealth,
    };
  }

  if (input.config.strategy === "threshold") {
    // Only switch away from an unhealthy current account if the alternative is actually healthier.
    const currentBottleneck = currentHealth.bottleneckRemainingPercent ?? -1;
    const bestBottleneck = best.bottleneckRemainingPercent ?? -1;
    if (!best.healthyForThreshold && bestBottleneck <= currentBottleneck) {
      return {
        shouldSwitch: false,
        targetInstanceId: input.currentInstanceId,
        current: currentHealth,
        target: currentHealth,
        reason: "no-better-candidate",
        candidates: allCodexHealth,
      };
    }
    return {
      shouldSwitch: true,
      targetInstanceId: best.instanceId,
      current: currentHealth,
      target: best,
      reason: "threshold-exceeded",
      candidates: allCodexHealth,
    };
  }

  // Healthiest strategy: switch when best is strictly healthier or resets sooner in the tie band.
  if (
    tierOf(best) > tierOf(currentHealth) ||
    (tierOf(best) === tierOf(currentHealth) &&
      ((best.bottleneckRemainingPercent ?? -1) > (currentHealth.bottleneckRemainingPercent ?? -1) ||
        (Math.abs(
          (best.bottleneckRemainingPercent ?? -1) -
            (currentHealth.bottleneckRemainingPercent ?? -1),
        ) <= BOTTLENECK_TIE_BAND_PERCENT &&
          (best.soonestResetMs ?? Number.POSITIVE_INFINITY) <
            (currentHealth.soonestResetMs ?? Number.POSITIVE_INFINITY))))
  ) {
    return {
      shouldSwitch: true,
      targetInstanceId: best.instanceId,
      current: currentHealth,
      target: best,
      reason: "healthiest-selected",
      candidates: allCodexHealth,
    };
  }

  return {
    shouldSwitch: false,
    targetInstanceId: input.currentInstanceId,
    current: currentHealth,
    target: currentHealth,
    reason: "already-optimal",
    candidates: allCodexHealth,
  };
}

export function resolveCodexSwitchedModelSelection(
  source: ModelSelection,
  targetProvider: ServerProvider | undefined,
  targetInstanceId: ProviderInstanceId,
): ModelSelection {
  const models = targetProvider?.models;
  if (!models || models.length === 0) {
    return { ...source, instanceId: targetInstanceId };
  }
  const hasSameModel = models.some((model) => model.slug === source.model);
  if (hasSameModel) {
    return { ...source, instanceId: targetInstanceId };
  }
  const fallbackModel = models.find((model) => model.isDefault) ?? models[0]!;
  return { instanceId: targetInstanceId, model: fallbackModel.slug };
}

export function hasCodexRunBeenSuperseded(
  runs: ReadonlyArray<OrchestrationV2Run>,
  failedRunId: RunId,
): boolean {
  const source = runs.find((run) => run.id === failedRunId);
  if (source === undefined || source.status !== "failed") {
    return true;
  }
  for (const run of runs) {
    if (run.id === failedRunId) continue;
    if (
      run.providerFallbackOfRunId === failedRunId ||
      run.manualContinuationOfRunId === failedRunId ||
      run.usageLimitContinuationOfRunId === failedRunId ||
      run.restartContinuationOfRunId === failedRunId
    ) {
      return true;
    }
    if (run.status === "queued" || run.status === "preparing" || run.status === "running") {
      return true;
    }
    if (run.ordinal > source.ordinal && !(run.status === "cancelled" && run.startedAt === null)) {
      return true;
    }
  }
  const latest = latestExecutedRun(runs);
  return latest !== null && latest.id !== failedRunId;
}

export function __resetCodexAutoSwitchStoreForTests(): void {
  cachedConfig = null;
  cachedStorageRaw = undefined;
  lockedThreadKeys.clear();
}
