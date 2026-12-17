import {
  antigravityQuotaPool,
  collectLimitPools,
  magpieQuotaSummary,
  workBuddyQuotaAccount,
  quotaReadingStale,
  remainingPercent,
  type LimitAccount,
  type LimitPool,
} from "@t3tools/shared/usageLimits";
import { isLocalUsageAddress } from "../features/usage/usageSourceLabels";
import {
  DEFAULT_SERVER_SETTINGS,
  isCodexQuotaPoolEligibleProvider,
  isCustomApiEndpointProvider,
  isProviderAvailable,
  type ModelSelection,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
  type ServerSettings,
  type UsageLimitSourceSnapshots,
} from "@t3tools/contracts";
import {
  CODEX_QUOTA_POOL_GROUP_KEY,
  buildCodexQuotaPoolSummary,
  buildLimitPoolUnifiedQuotaCard,
  codexAccountAuthIssue,
  codexAccountBlockReason,
  codexQuotaPoolText,
  formatCodexResetDuration,
  formatUnifiedQuotaWindowLabel,
  isCodexQuotaPoolEnabled,
  orderProviderLimitWindows,
  quotaRemainingTone,
  readCodexQuotaWindow,
  unifiedQuotaProviderTitle,
  type CodexQuotaPoolSummary,
  type CodexQuotaPoolTranslator,
  type CodexQuotaWindowReading,
  type QuotaRemainingTone,
  type UnifiedQuotaWindowItem,
} from "./codexQuotaPool";

export interface ThreadQuotaProviderCard {
  readonly id: string;
  readonly providerKey: string;
  readonly driver: string | null;
  readonly instanceIds: ReadonlyArray<ProviderInstanceId>;
  readonly title: string;
  readonly shortLabel: string;
  readonly accountCount: number;
  readonly usableCount: number;
  readonly totalUsableCount: number;
  readonly canTakeOverCount: number;
  readonly takeOverCandidateCount: number;
  readonly unknownCount: number;
  readonly isPooled: boolean;
  readonly isActive: boolean;
  readonly headlinePercent: number | null;
  readonly tone: QuotaRemainingTone;
  readonly soonestResetMs: number | null;
  readonly statusText: string | null;
  readonly primaryWindows: ReadonlyArray<UnifiedQuotaWindowItem>;
  readonly secondaryWindows: ReadonlyArray<UnifiedQuotaWindowItem>;
  readonly magpieSummary?: string | undefined;
  readonly staleCheckedAt?: string | undefined;
  readonly codexPoolSummary?: CodexQuotaPoolSummary | undefined;
}

export type ThreadQuotaConfig = Pick<
  Parameters<typeof buildThreadQuotaOverview>[0],
  "providers" | "settings" | "usageLimitSources"
>;

export interface ThreadQuotaOverview {
  readonly activeCard: ThreadQuotaProviderCard | null;
  readonly cards: ReadonlyArray<ThreadQuotaProviderCard>;
  readonly byProviderKey: ReadonlyMap<string, ThreadQuotaProviderCard>;
  readonly pillLabel: string;
  readonly pillPercent: number | null;
  readonly pillTone: QuotaRemainingTone;
  readonly hasAnyQuotaData: boolean;
}

const PROVIDER_DISPLAY_ORDER = ["codex", "claudeAgent", "antigravity", "cursor", "grok"] as const;

function providerOrderRank(driver: string | null): number {
  if (!driver) return PROVIDER_DISPLAY_ORDER.length + 1;
  const index = PROVIDER_DISPLAY_ORDER.indexOf(driver as (typeof PROVIDER_DISPLAY_ORDER)[number]);
  return index < 0 ? PROVIDER_DISPLAY_ORDER.length : index;
}

function isAntigravity3pWindow(window: Pick<ServerProviderUsageWindow, "id" | "label">): boolean {
  return window.id.startsWith("3p-") || /claude\s*[&/]\s*gpt/i.test(window.label);
}

function isAntigravityGeminiWindow(
  window: Pick<ServerProviderUsageWindow, "id" | "label">,
): boolean {
  return window.id.startsWith("gemini-") || /^gemini\b/i.test(window.label);
}

function antigravityProduct(model: string | null | undefined) {
  const slug = model?.trim().split("/").at(-1) ?? "";
  switch (antigravityQuotaPool(slug)) {
    case "third-party":
      return /^gpt/i.test(slug) ? "GPT" : "Claude";
    case "gemini":
      return "Gemini";
    default:
      return null;
  }
}

function splitQuotaWindows<T extends Pick<ServerProviderUsageWindow, "id" | "label">>(
  driver: string | null,
  windows: readonly T[],
  model?: string | null,
) {
  if (driver !== "antigravity") return { product: null, primary: windows, secondary: [] };
  const product = antigravityProduct(model);
  const gemini = windows.filter(isAntigravityGeminiWindow);
  const shared = windows.filter(isAntigravity3pWindow);
  if (!gemini.length && !shared.length) return { product, primary: windows, secondary: [] };
  const useShared = product ? product !== "Gemini" : gemini.length === 0;
  return {
    product,
    primary: useShared ? shared : gemini,
    secondary: useShared ? gemini : shared,
  };
}

/**
 * Suppresses 5-hour session windows whose owning weekly bucket is already 100% used,
 * so UI never shows a misleading "100%" session bar when the weekly cap is exhausted.
 */
export function normalizeEffectiveQuotaWindows(
  driver: string,
  windows: ReadonlyArray<ServerProviderUsageWindow>,
  now: number,
): ReadonlyArray<CodexQuotaWindowReading> {
  const readings = windows.map((window) => readCodexQuotaWindow(window, now));
  const findExhaustedWeekly = (
    predicate: (reading: CodexQuotaWindowReading) => boolean,
  ): CodexQuotaWindowReading | undefined =>
    readings.find(
      (reading) => reading.kind === "weekly" && reading.exhausted && predicate(reading),
    );

  return readings.map((reading) => {
    if (reading.kind !== "session" || reading.exhausted) return reading;
    let blockingWeekly: CodexQuotaWindowReading | undefined;
    if (driver === "claudeAgent") {
      blockingWeekly = findExhaustedWeekly(
        (candidate) => candidate.id === "seven_day" || candidate.kind === "weekly",
      );
    } else if (driver === "codex") {
      blockingWeekly = findExhaustedWeekly(() => true);
    } else if (driver === "antigravity") {
      if (isAntigravity3pWindow(reading)) {
        blockingWeekly = findExhaustedWeekly((candidate) => isAntigravity3pWindow(candidate));
      } else if (isAntigravityGeminiWindow(reading)) {
        blockingWeekly = findExhaustedWeekly((candidate) => isAntigravityGeminiWindow(candidate));
      }
    }
    if (!blockingWeekly) return reading;
    return {
      ...reading,
      remainingPercent: 0,
      usedPercent: 100,
      exhausted: true,
      resetsInMs: blockingWeekly.resetsInMs ?? reading.resetsInMs,
      resetsAt: blockingWeekly.resetsAt ?? reading.resetsAt,
    };
  });
}

function quotaCardTitle(
  driver: string,
  fallback: string,
  product: string | null,
  t: CodexQuotaPoolTranslator,
  isCodexPooled = false,
) {
  return product && product !== "Gemini"
    ? `Antigravity · ${product}`
    : unifiedQuotaProviderTitle(driver, fallback, { isCodexPooled, t });
}

function shortProviderLabel(driver: string, fallbackTitle: string): string {
  if (driver === "codex") return "Codex";
  if (driver === "claudeAgent") return "Claude";
  if (driver === "antigravity") return "Antigravity";
  if (driver === "cursor") return "Cursor";
  return fallbackTitle || driver;
}

function computeHeadlineAndReset(windows: ReadonlyArray<UnifiedQuotaWindowItem>): {
  readonly headlinePercent: number | null;
  readonly soonestResetMs: number | null;
} {
  let headlinePercent: number | null = null;
  let soonestResetMs: number | null = null;
  for (const window of windows) {
    if (window.percent !== null) {
      headlinePercent =
        headlinePercent === null ? window.percent : Math.min(headlinePercent, window.percent);
    }
    if (
      window.resetsInMs !== null &&
      (soonestResetMs === null || window.resetsInMs < soonestResetMs)
    ) {
      soonestResetMs = window.resetsInMs;
    }
  }
  return { headlinePercent, soonestResetMs };
}

function filterCursorDisplayWindows(
  windows: ReadonlyArray<CodexQuotaWindowReading>,
): ReadonlyArray<CodexQuotaWindowReading> {
  const hasAuto = windows.some((window) => window.id === "autoPercentUsed");
  const hasApi = windows.some((window) => window.id === "apiPercentUsed");
  if (!hasAuto || !hasApi) return windows;
  return windows.filter((window) => window.id !== "totalPercentUsed");
}

function buildSingleProviderCard(input: {
  readonly provider: ServerProvider;
  readonly isActive: boolean;
  readonly activeModelSlug?: string | null | undefined;
  readonly now: number;
  readonly t: CodexQuotaPoolTranslator;
}): ThreadQuotaProviderCard | null {
  const { provider, isActive, activeModelSlug, now, t } = input;
  if (!provider.enabled || !provider.installed || isCustomApiEndpointProvider(provider)) {
    return null;
  }
  const limits = provider.usageLimits;
  const authIssue = codexAccountAuthIssue(provider);
  const blocked = authIssue ? undefined : codexAccountBlockReason(limits);
  const unsupported = limits?.unavailable?.reason === "unsupported";
  if (unsupported && !authIssue && !blocked) return null;

  const rawWindows = limits?.windows ?? [];
  if (rawWindows.length === 0 && !authIssue && !blocked) return null;

  const effective = normalizeEffectiveQuotaWindows(provider.driver, rawWindows, now);
  const filtered = provider.driver === "cursor" ? filterCursorDisplayWindows(effective) : effective;
  const ordered = orderProviderLimitWindows(provider.driver, filtered);

  const { product, primary, secondary } = splitQuotaWindows(
    provider.driver,
    ordered,
    isActive ? activeModelSlug : null,
  );

  const toWindowItem = (reading: CodexQuotaWindowReading): UnifiedQuotaWindowItem => ({
    key: `${reading.kind}:${reading.id}`,
    label: formatUnifiedQuotaWindowLabel(reading, provider.driver, t),
    percent: reading.remainingPercent,
    resetsInMs: reading.resetsInMs,
  });

  const primaryWindows = primary.map(toWindowItem);
  const secondaryWindows = secondary.map(toWindowItem);
  const { headlinePercent: rawHeadline, soonestResetMs } = computeHeadlineAndReset(primaryWindows);
  const available = isProviderAvailable(provider) && !authIssue && !blocked;
  const headlinePercent = authIssue || blocked ? 0 : rawHeadline;
  const exhausted = headlinePercent !== null && headlinePercent <= 0;
  const statusText = authIssue
    ? t(authIssue)
    : blocked
      ? t(blocked)
      : !available
        ? t("Unavailable")
        : exhausted
          ? t("Exhausted")
          : null;
  const tone: QuotaRemainingTone =
    authIssue || blocked || !available ? "critical" : quotaRemainingTone(headlinePercent);

  const fallbackTitle = provider.displayName?.trim() || provider.instanceId;
  const title = quotaCardTitle(provider.driver, fallbackTitle, product, t);

  return {
    id: `provider:${provider.instanceId}`,
    providerKey: provider.instanceId,
    driver: provider.driver,
    instanceIds: [provider.instanceId],
    title,
    shortLabel: product ?? shortProviderLabel(provider.driver, fallbackTitle),
    accountCount: 1,
    usableCount: available && !exhausted ? 1 : 0,
    totalUsableCount: available && !exhausted ? 1 : 0,
    canTakeOverCount: 0,
    takeOverCandidateCount: 0,
    unknownCount: available && !exhausted && effective.length === 0 ? 1 : 0,
    isPooled: false,
    isActive,
    headlinePercent,
    tone,
    soonestResetMs,
    statusText,
    primaryWindows,
    secondaryWindows,
  };
}

export function formatCompactProviderQuotaDetail(
  card: ThreadQuotaProviderCard,
  t: CodexQuotaPoolTranslator = codexQuotaPoolText,
): string | null {
  const parts: string[] = [];
  for (const window of card.primaryWindows.slice(0, 2)) {
    if (window.percent === null) continue;
    parts.push(`${window.label} ${window.percent}%`);
  }
  if (card.isPooled && card.accountCount >= 2) {
    parts.push(
      t("{usable}/{total} ready", {
        usable: card.usableCount,
        total: card.accountCount,
      }),
    );
  } else if (card.soonestResetMs !== null && parts.length > 0) {
    parts.push(
      t("Resets in {duration}", {
        duration: formatCodexResetDuration(card.soonestResetMs, t),
      }),
    );
  }
  if (parts.length > 0) return parts.join(" · ");
  return card.statusText;
}

function collectCliProxyPools(sources: UsageLimitSourceSnapshots, now: number) {
  const accounts: LimitAccount[] = [];
  for (const source of sources) {
    if (source.kind !== "cliproxy" || source.error !== undefined) continue;
    for (const account of source.accounts) {
      const limits = account.usageLimits;
      if (!limits) continue;
      accounts.push({
        key: JSON.stringify([source.id, account.id, account.workspaceId]),
        driver: account.driver,
        displayName: null,
        email: account.email,
        plan: account.plan,
        accentColor: undefined,
        environments: [],
        sourceLabel: source.label,
        redeem: null,
        limits: limits.unavailable ? { ...limits, windows: [] } : limits,
      });
    }
  }

  return collectLimitPools(accounts, now);
}

function buildCliProxyQuotaCard(
  pool: LimitPool,
  model: string | null,
  now: number,
  t: CodexQuotaPoolTranslator,
): ThreadQuotaProviderCard {
  const { driver } = pool;
  const { product, primary, secondary } = splitQuotaWindows(driver, pool.windows, model);
  const accounts = product
    ? pool.accounts.map((account) => ({
        ...account,
        limits: {
          ...account.limits,
          windows: splitQuotaWindows(driver, account.limits.windows, model).primary,
        },
      }))
    : pool.accounts;
  const pooled = buildLimitPoolUnifiedQuotaCard({
    pool: { ...pool, accounts, windows: primary },
    driverLabel: driver,
    now,
    t,
  });
  const secondaryWindows = secondary.length
    ? buildLimitPoolUnifiedQuotaCard({
        pool: { ...pool, windows: secondary },
        driverLabel: driver,
        now,
        t,
      }).windows
    : [];
  const { headlinePercent, soonestResetMs } = computeHeadlineAndReset(pooled.windows);
  const usableCount = pooled.accounts.filter(
    (account) => account.usable && account.windows.length > 0,
  ).length;
  const providerKey = driver === "codex" ? CODEX_QUOTA_POOL_GROUP_KEY : `cliproxy:${driver}`;
  const isPooled = pooled.accounts.length >= 2;
  return {
    id: `cliproxy:${driver}`,
    providerKey,
    driver,
    instanceIds: [],
    title: quotaCardTitle(driver, pooled.title, product, t, isPooled),
    shortLabel: product ?? shortProviderLabel(driver, pooled.title),
    accountCount: pooled.accounts.length,
    usableCount,
    totalUsableCount: usableCount,
    canTakeOverCount: 0,
    takeOverCandidateCount: 0,
    unknownCount: pooled.accounts.filter(
      (account) => account.usable && account.windows.length === 0,
    ).length,
    isPooled,
    isActive: false,
    headlinePercent,
    tone: usableCount === 0 ? "critical" : quotaRemainingTone(headlinePercent),
    soonestResetMs,
    statusText: usableCount === 0 ? t(headlinePercent === 0 ? "Exhausted" : "Unavailable") : null,
    primaryWindows: pooled.windows,
    secondaryWindows,
  };
}

export function buildThreadQuotaOverview(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings?:
    | Pick<ServerSettings, "codexQuotaPoolEnabled" | "codexQuotaPoolThreshold">
    | null
    | undefined;
  readonly usageLimitSources?: UsageLimitSourceSnapshots | undefined;
  readonly activeSelection?: Pick<ModelSelection, "instanceId" | "model"> | null | undefined;
  readonly now: number;
  readonly connected?: boolean | undefined;
  readonly t?: CodexQuotaPoolTranslator | undefined;
}): ThreadQuotaOverview {
  const t = input.t ?? codexQuotaPoolText;
  let cards: ThreadQuotaProviderCard[] = [];
  const activeInstanceId = input.activeSelection?.instanceId ?? null;
  const activeModelSlug = input.activeSelection?.model ?? null;

  const httpCoveredInstanceIds = new Set<ProviderInstanceId>();
  for (const source of input.usageLimitSources ?? []) {
    if (source.kind !== "http") continue;
    for (const account of source.quotaAccounts ?? []) {
      if (account.providerInstanceId) {
        httpCoveredInstanceIds.add(account.providerInstanceId);
      }
    }
  }
  const nativeProviders =
    httpCoveredInstanceIds.size > 0
      ? input.providers.filter((provider) => !httpCoveredInstanceIds.has(provider.instanceId))
      : input.providers;

  const handledCodexIds = new Set<ProviderInstanceId>(httpCoveredInstanceIds);
  const codexGroups = isCodexQuotaPoolEnabled(input.settings)
    ? [nativeProviders]
    : nativeProviders.filter(isCodexQuotaPoolEligibleProvider).map((provider) => [provider]);
  for (const providers of codexGroups) {
    const codexSummary = buildCodexQuotaPoolSummary({
      providers,
      settings: input.settings,
      activeInstanceId,
      now: input.now,
      connected: input.connected ?? true,
    });
    if (!codexSummary) continue;
    const codexInstanceIds = codexSummary.accounts.map((account) => account.instanceId);
    for (const instanceId of codexInstanceIds) {
      handledCodexIds.add(instanceId);
    }
    const isActive = activeInstanceId !== null && codexInstanceIds.includes(activeInstanceId);
    const primaryWindows: UnifiedQuotaWindowItem[] = [];
    if (codexSummary.sessionRemainingPercent !== null) {
      primaryWindows.push({
        key: "session",
        label: t("5h"),
        percent: codexSummary.sessionRemainingPercent,
        resetsInMs: codexSummary.sessionResetsInMs,
      });
    }
    if (codexSummary.weeklyRemainingPercent !== null) {
      primaryWindows.push({
        key: "weekly",
        label: t("Weekly"),
        percent: codexSummary.weeklyRemainingPercent,
        resetsInMs: codexSummary.weeklyResetsInMs,
      });
    }
    if (primaryWindows.length === 0 && codexSummary.accounts.length === 1) {
      for (const reading of codexSummary.accounts[0]?.windows ?? []) {
        primaryWindows.push({
          key: `${reading.kind}:${reading.id}`,
          label: formatUnifiedQuotaWindowLabel(reading, "codex", t),
          percent: reading.remainingPercent,
          resetsInMs: reading.resetsInMs,
        });
      }
    }

    const { headlinePercent: computedHeadline, soonestResetMs } =
      computeHeadlineAndReset(primaryWindows);
    const headlinePercent = codexSummary.poolAuthIssue
      ? 0
      : (codexSummary.bottleneckRemainingPercent ?? computedHeadline);
    const statusText = codexSummary.poolAuthIssue
      ? t(codexSummary.poolAuthIssue)
      : codexSummary.availableCount === 0
        ? t("Unavailable")
        : codexSummary.usableCount === 0
          ? t("Exhausted")
          : null;
    const tone: QuotaRemainingTone = codexSummary.poolAuthIssue
      ? "critical"
      : codexSummary.usableCount === 0
        ? "critical"
        : quotaRemainingTone(headlinePercent);
    const providerKey = codexSummary.isPooled
      ? CODEX_QUOTA_POOL_GROUP_KEY
      : (codexInstanceIds[0] ?? CODEX_QUOTA_POOL_GROUP_KEY);

    const codexCard: ThreadQuotaProviderCard = {
      id: codexSummary.isPooled ? "codex-pool" : `provider:${providerKey}`,
      providerKey,
      driver: "codex",
      instanceIds: codexInstanceIds,
      title: unifiedQuotaProviderTitle("codex", "Codex", {
        isCodexPooled: codexSummary.isPooled,
        t,
      }),
      shortLabel: "Codex",
      accountCount: codexSummary.totalCount,
      usableCount: codexSummary.usableCount,
      totalUsableCount: codexSummary.totalUsableCount,
      canTakeOverCount: codexSummary.canTakeOverCount,
      takeOverCandidateCount: codexSummary.takeOverCandidateCount,
      unknownCount: codexSummary.unknownCount,
      isPooled: codexSummary.isPooled,
      isActive,
      headlinePercent,
      tone,
      soonestResetMs,
      statusText,
      primaryWindows,
      secondaryWindows: [],
      codexPoolSummary: codexSummary,
    };
    cards.push(codexCard);
  }

  for (const provider of input.providers) {
    if (handledCodexIds.has(provider.instanceId)) continue;
    const card = buildSingleProviderCard({
      provider,
      isActive: activeInstanceId === provider.instanceId,
      activeModelSlug,
      now: input.now,
      t,
    });
    if (!card) continue;
    cards.push(card);
  }

  const providersById = new Map(nativeProviders.map((provider) => [provider.instanceId, provider]));
  for (const pool of collectCliProxyPools(input.usageLimitSources ?? [], input.now)) {
    const localCardsWithQuota = cards.filter(
      (card) =>
        card.driver === pool.driver &&
        card.headlinePercent !== null &&
        card.primaryWindows.length > 0 &&
        card.instanceIds.some((instanceId) => {
          const provider = providersById.get(instanceId);
          return (
            provider !== undefined &&
            isProviderAvailable(provider) &&
            !codexAccountAuthIssue(provider) &&
            !provider.usageLimits?.unavailable &&
            !codexAccountBlockReason(provider.usageLimits) &&
            (provider.usageLimits?.windows.length ?? 0) > 0
          );
        }),
    );
    const measured = new Set(localCardsWithQuota.flatMap((card) => card.instanceIds));
    const instanceIds = nativeProviders
      .filter(
        (provider) =>
          provider.driver === pool.driver &&
          provider.enabled &&
          provider.installed &&
          !isCustomApiEndpointProvider(provider) &&
          (provider.driver !== "codex" || isCodexQuotaPoolEligibleProvider(provider)) &&
          !measured.has(provider.instanceId),
      )
      .map((provider) => provider.instanceId);
    if (measured.size > 0 && instanceIds.length === 0) continue;
    const isActive = activeInstanceId !== null && instanceIds.includes(activeInstanceId);
    const proxyCard = buildCliProxyQuotaCard(pool, isActive ? activeModelSlug : null, input.now, t);
    if (proxyCard.headlinePercent === null && !proxyCard.secondaryWindows.length) continue;
    cards = cards.filter((card) => !card.instanceIds.some((id) => instanceIds.includes(id)));
    cards.push({ ...proxyCard, instanceIds, isActive });
  }

  for (const source of input.usageLimitSources ?? []) {
    if (workBuddyQuotaAccount(source)) continue;
    const accounts = source.quotaAccounts ?? [];
    if (accounts.length === 0) continue;
    const coveredInstanceIds = [
      ...new Set(
        accounts.flatMap((account) =>
          account.providerInstanceId ? [account.providerInstanceId] : [],
        ),
      ),
    ];
    const canonicalDrivers = new Set(["claudeAgent", "codex", "antigravity", "cursor"]);
    const inferredDriver =
      coveredInstanceIds
        .map(
          (id) =>
            input.providers.find((provider) => provider.instanceId === id)?.driver ??
            (canonicalDrivers.has(id) ? id : null),
        )
        .find((driver): driver is NonNullable<typeof driver> => driver !== null) ?? null;
    const isActive = activeInstanceId !== null && coveredInstanceIds.includes(activeInstanceId);
    type WindowGroup = Pick<CodexQuotaWindowReading, "kind" | "id" | "label"> & {
      percents: number[];
      soonestResetMs: number | null;
    };
    const grouped = new Map<string, WindowGroup>();
    let resetPassed = false;
    for (const account of accounts) {
      for (const window of account.windows) {
        if (!Number.isFinite(window.usedPercent)) continue;
        const reading = readCodexQuotaWindow(window, input.now);
        const measured = remainingPercent(window);
        if (window.resetsAt && Date.parse(window.resetsAt) <= input.now) resetPassed = true;
        const key = `${reading.kind}:${reading.id}`;
        const existing = grouped.get(key);
        if (existing) {
          existing.percents.push(measured);
          if (
            reading.resetsInMs !== null &&
            (existing.soonestResetMs === null || reading.resetsInMs < existing.soonestResetMs)
          ) {
            existing.soonestResetMs = reading.resetsInMs;
          }
        } else {
          grouped.set(key, {
            id: reading.id,
            kind: reading.kind,
            label: reading.label,
            percents: [measured],
            soonestResetMs: reading.resetsInMs,
          });
        }
      }
    }
    const { product, primary, secondary } = splitQuotaWindows(
      inferredDriver,
      [...grouped.values()],
      isActive ? activeModelSlug : null,
    );
    const toWindowItem = (group: WindowGroup): UnifiedQuotaWindowItem => ({
      key: `${group.kind}:${group.id}`,
      label: formatUnifiedQuotaWindowLabel(group, inferredDriver ?? "http", t),
      percent: Math.round(
        group.percents.reduce((sum, value) => sum + value, 0) / group.percents.length,
      ),
      resetsInMs: group.soonestResetMs,
    });
    const primaryWindows = primary.map(toWindowItem);
    const { headlinePercent, soonestResetMs } = computeHeadlineAndReset(primaryWindows);
    const magpie = magpieQuotaSummary(source);
    const sourceName = magpie
      ? t("Codex account pool")
      : isLocalUsageAddress(source.label)
        ? t("External source")
        : source.label;
    const shortLabel = magpie
      ? sourceName
      : inferredDriver
        ? shortProviderLabel(inferredDriver, sourceName)
        : sourceName;
    const stale =
      resetPassed ||
      quotaReadingStale(
        { checkedAt: source.checkedAt, windows: [] },
        input.now,
        input.connected,
        !!source.error,
      );
    const httpCard: ThreadQuotaProviderCard = {
      id: `http:${source.id}`,
      providerKey: `http:${source.id}`,
      driver: inferredDriver,
      instanceIds: coveredInstanceIds,
      title: product ? quotaCardTitle("antigravity", sourceName, product, t) : sourceName,
      shortLabel: product ?? shortLabel,
      magpieSummary: magpie?.summary,
      staleCheckedAt: stale ? source.checkedAt : undefined,
      accountCount: accounts.length,
      usableCount: accounts.length,
      totalUsableCount: accounts.length,
      canTakeOverCount: 0,
      takeOverCandidateCount: 0,
      unknownCount: accounts.filter((account) => account.windows.length === 0).length,
      isPooled: accounts.length >= 2,
      isActive,
      headlinePercent,
      tone: quotaRemainingTone(headlinePercent),
      soonestResetMs,
      statusText: headlinePercent !== null && headlinePercent <= 0 ? t("Exhausted") : null,
      primaryWindows,
      secondaryWindows: secondary.map(toWindowItem),
    };
    cards.push(httpCard);
  }

  // Hermes lacks Array#toSorted; copy before sorting.
  const orderedCards = [...cards].sort((left, right) => {
    const rankDiff = providerOrderRank(left.driver) - providerOrderRank(right.driver);
    if (rankDiff !== 0) return rankDiff;
    return left.title.localeCompare(right.title);
  });

  const byProviderKey = new Map<string, ThreadQuotaProviderCard>();
  for (const card of cards) {
    byProviderKey.set(card.providerKey, card);
    for (const instanceId of card.instanceIds) byProviderKey.set(instanceId, card);
  }
  const activeCard = orderedCards.find((card) => card.isActive) ?? null;
  const hasAnyQuotaData = orderedCards.some(
    (card) =>
      card.headlinePercent !== null || card.statusText !== null || card.secondaryWindows.length > 0,
  );

  // Never show an unrelated provider's quota when the active thread already selected a specific model.
  const hasActiveSelection = activeInstanceId !== null;
  const fallbackCard = hasActiveSelection
    ? activeCard
    : (activeCard ??
      orderedCards.find((card) => card.headlinePercent !== null) ??
      orderedCards[0] ??
      null);

  const pillPercent = activeCard ? activeCard.headlinePercent : null;
  const pillTone: QuotaRemainingTone = activeCard
    ? activeCard.tone
    : fallbackCard
      ? fallbackCard.tone
      : "unavailable";
  const pillLabel =
    activeCard && activeCard.headlinePercent !== null
      ? `额度 ${activeCard.headlinePercent}%`
      : activeCard?.statusText
        ? `额度 · ${activeCard.statusText}`
        : fallbackCard && fallbackCard.headlinePercent !== null
          ? `额度 ${fallbackCard.shortLabel} ${fallbackCard.headlinePercent}%`
          : "额度";

  return {
    activeCard,
    cards: orderedCards,
    byProviderKey,
    pillLabel,
    pillPercent,
    pillTone,
    hasAnyQuotaData,
  };
}

export const DEFAULT_CODEX_THRESHOLD = DEFAULT_SERVER_SETTINGS.codexQuotaPoolThreshold;
