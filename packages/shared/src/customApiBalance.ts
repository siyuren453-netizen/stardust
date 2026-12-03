import {
  isCustomApiEndpointProvider,
  isSecretReference,
  type EnvironmentId,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";

export interface NormalizedCustomApiSite {
  readonly origin: string;
  readonly host: string;
  readonly hostname: string;
  readonly normalizedBaseUrl: string;
}

export interface CustomApiBalanceProviderMetadata {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly displayName: string;
  readonly baseUrl?: string | undefined;
  readonly secretRefKey?: string | undefined;
  readonly accentColor?: string | undefined;
  readonly iconUrl?: string | undefined;
}

export interface CustomApiBalanceSnapshotLike {
  readonly checkedAt?: string | undefined;
  readonly providerType?: string | undefined;
  readonly endpoint?: string | undefined;
  readonly currency?: string | undefined;
  readonly unlimited: boolean;
  readonly planName?: string | undefined;
  readonly remaining?: number | undefined;
  readonly used?: number | undefined;
  readonly total?: number | undefined;
}

export interface CustomApiBalanceProviderGroup<
  TProvider extends CustomApiBalanceProviderMetadata = CustomApiBalanceProviderMetadata,
> {
  readonly key: string;
  readonly siteName: string;
  readonly host: string | null;
  readonly origin: string | null;
  readonly credentialKey: string;
  readonly primaryProvider: TProvider;
  readonly providers: ReadonlyArray<TProvider>;
}

export interface CustomApiBalanceSiteInput<
  TProvider extends CustomApiBalanceProviderMetadata = CustomApiBalanceProviderMetadata,
  TBalance extends CustomApiBalanceSnapshotLike = CustomApiBalanceSnapshotLike,
> {
  readonly provider: TProvider;
  readonly result?: TBalance | null | undefined;
  readonly error?: string | null | undefined;
  readonly checking?: boolean | undefined;
  readonly updatedAt?: number | undefined;
}

export interface DeduplicatedCustomApiBalanceSite<
  TProvider extends CustomApiBalanceProviderMetadata = CustomApiBalanceProviderMetadata,
  TBalance extends CustomApiBalanceSnapshotLike = CustomApiBalanceSnapshotLike,
> {
  readonly key: string;
  readonly siteName: string;
  readonly host: string | null;
  readonly origin: string | null;
  readonly currency: string | null;
  readonly remaining: number | null;
  readonly remainingUsd: number | null;
  readonly formattedAmount: string | null;
  readonly unlimited: boolean;
  readonly planName: string | null;
  readonly primaryProvider: TProvider;
  readonly providers: ReadonlyArray<TProvider>;
  readonly result: TBalance | null;
  readonly error: string | null;
  readonly checking: boolean;
  readonly updatedAt: number;
}

export interface CustomApiBalanceSummaryOptions {
  readonly locale?: "zh" | "en" | undefined;
  readonly unlimitedLabel?: string | undefined;
  readonly formatAmount?: ((amount: number, currency: string) => string) | undefined;
}

export interface SummarizedCustomApiBalances<
  TProvider extends CustomApiBalanceProviderMetadata = CustomApiBalanceProviderMetadata,
  TBalance extends CustomApiBalanceSnapshotLike = CustomApiBalanceSnapshotLike,
> {
  readonly sites: ReadonlyArray<DeduplicatedCustomApiBalanceSite<TProvider, TBalance>>;
  readonly resolvedSites: ReadonlyArray<DeduplicatedCustomApiBalanceSite<TProvider, TBalance>>;
  readonly configuredSiteCount: number;
  readonly resolvedSiteCount: number;
  readonly hasUnlimited: boolean;
  readonly currency: string | null;
  /** Compact site-aware label: e.g. `BB $25.94`, `BB $25.94 · Sub2 $12.00`, `BB 等 3 站 $45.94`. */
  readonly displayLabel: string | null;
  /** Amount-only deduplicated total: e.g. `$25.94` or `$37.94`. */
  readonly totalAmountLabel: string | null;
  /** Concise site names label: e.g. `BB`, `BB · Sub2`, `BB 等 3 站`. */
  readonly siteNamesLabel: string | null;
}

const API_PATH_SUFFIX_PATTERN =
  /\/(?:api\/(?:chat|generate|tags|show)|v\d+(?:alpha|beta)?\/(?:chat\/completions|completions|responses|messages|models)|chat\/completions|completions|responses|messages|models|v\d+(?:alpha|beta)?|api)$/iu;

const BRIDGE_PREFIX_PATTERN =
  /^(?:(?:claude\s*code|codex|chatgpt|custom\s*api|自定义接口|自定义\s*api)(?:\s*[-–—:|·/]+\s*|\s+)|(?:claude|openai)\s*(?:[-–—:|·/]+\s*|\s*(?=[（(])))/iu;

const BRIDGE_SUFFIX_PATTERN =
  /(?:\s*[-–—:|·/]+\s*(?:claude\s*code|claude|codex|chatgpt|openai|custom\s*api|自定义接口|自定义\s*api)|\s*[（(]\s*(?:claude\s*code|claude|codex|chatgpt|openai|custom\s*api|自定义接口|自定义\s*api)\s*[)）]|\s+(?:claude\s*code|claude|codex|chatgpt))$/iu;

const GENERIC_DISPLAY_NAMES = new Set([
  "claude",
  "claude code",
  "codex",
  "chatgpt",
  "openai",
  "openai-compatible",
  "anthropic",
  "anthropic-compatible",
  "custom api",
  "customapi",
  "custom",
  "relay",
  "api",
  "自定义接口",
  "自定义api",
  "自定义 api",
  "中转",
  "中转站",
]);

const AUTO_INSTANCE_ID_PATTERN =
  /^(?:customapi|claudeagent|codex)[-_](?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|\d+)$/iu;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function defaultUnlimitedBalanceLabel(locale: "zh" | "en" = "zh"): string {
  return locale === "zh" ? "不限量" : "Unlimited";
}

export function normalizeBalanceCurrencyKey(currency: string | null | undefined): string {
  const normalized = (currency ?? "").trim().toUpperCase();
  if (normalized === "$" || normalized === "USD") return "USD";
  if (normalized === "¥" || normalized === "CNY" || normalized === "RMB") return "CNY";
  if (normalized === "€" || normalized === "EUR") return "EUR";
  return normalized || "USD";
}

function formatDefaultCustomApiBalanceMoney(amount: number, currency: string): string {
  if (!Number.isFinite(amount)) return "–";
  const sign = amount < 0 ? "-" : "";
  const abs = Math.abs(amount);
  const digits = abs > 0 && abs < 0.01 ? 4 : 2;
  const formatted = abs.toFixed(digits);
  const normalized = normalizeBalanceCurrencyKey(currency);
  if (normalized === "USD") return `${sign}$${formatted}`;
  if (normalized === "CNY") return `${sign}¥${formatted}`;
  if (normalized === "EUR") return `${sign}€${formatted}`;
  return `${sign}${formatted} ${normalized}`;
}

export function normalizeCustomApiSiteUrl(
  rawUrl: string | null | undefined,
): NormalizedCustomApiSite | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) return null;

  let parsed: URL;
  try {
    parsed = new URL(/^[a-z][a-z\d+.-]*:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) {
    return null;
  }

  const protocol = parsed.protocol.toLowerCase();
  const hostname = parsed.hostname.toLowerCase().replace(/\.$/u, "");
  const isDefaultPort =
    parsed.port === "" ||
    (protocol === "https:" && parsed.port === "443") ||
    (protocol === "http:" && parsed.port === "80");
  const host = isDefaultPort ? hostname : `${hostname}:${parsed.port}`;
  const origin = `${protocol}//${host}`;

  let pathname = parsed.pathname.replace(/\/{2,}/gu, "/").replace(/\/+$/u, "");
  for (let step = 0; step < 4; step += 1) {
    const stripped = pathname.replace(API_PATH_SUFFIX_PATTERN, "").replace(/\/+$/u, "");
    if (stripped === pathname) break;
    pathname = stripped;
  }

  return {
    origin,
    host,
    hostname,
    normalizedBaseUrl: `${origin}${pathname}`,
  };
}

export function formatConciseSiteHost(host: string | null | undefined): string | null {
  if (typeof host !== "string") return null;
  const trimmed = host.trim().toLowerCase();
  if (trimmed.length === 0) return null;

  let concise = trimmed.startsWith("www.") && trimmed.length > 4 ? trimmed.slice(4) : trimmed;
  const hostWithoutPort = concise.split(":")[0] ?? concise;
  const segments = hostWithoutPort.split(".").filter((segment) => segment.length > 0);
  if (segments.length >= 3 && segments[0] === "api") {
    concise = concise.slice(4);
  }
  return concise || trimmed;
}

export function cleanCustomApiSiteDisplayName(
  rawName: string | null | undefined,
  instanceId?: string | null | undefined,
): string | null {
  if (typeof rawName !== "string") return null;
  let cleaned = rawName.trim();
  if (cleaned.length === 0) return null;

  if (/^https?:\/\//iu.test(cleaned)) {
    const normalized = normalizeCustomApiSiteUrl(cleaned);
    return normalized ? formatConciseSiteHost(normalized.host) : null;
  }

  for (let step = 0; step < 3; step += 1) {
    const next = cleaned
      .replace(BRIDGE_PREFIX_PATTERN, "")
      .replace(BRIDGE_SUFFIX_PATTERN, "")
      .trim();
    if (next === cleaned) break;
    cleaned = next;
  }

  if (
    (cleaned.startsWith("(") && cleaned.endsWith(")")) ||
    (cleaned.startsWith("（") && cleaned.endsWith("）"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }

  cleaned = cleaned.replace(/^[-–—:|·/\s]+|[-–—:|·/\s]+$/gu, "").trim();
  if (cleaned.length === 0) return null;

  const lower = cleaned.toLowerCase();
  if (GENERIC_DISPLAY_NAMES.has(lower)) return null;
  if (AUTO_INSTANCE_ID_PATTERN.test(cleaned)) return null;
  if (
    instanceId &&
    cleaned === instanceId &&
    /^(?:customapi|claudeagent|codex)[-_]/iu.test(cleaned)
  ) {
    return null;
  }

  return cleaned;
}

export function isCustomApiBalanceEligibleProvider(
  provider: Pick<ServerProvider, "instanceId" | "driver" | "enabled" | "auth">,
  providerInstances?: ServerSettings["providerInstances"] | undefined,
): boolean {
  if (!provider.enabled || !isCustomApiEndpointProvider(provider)) return false;
  if (provider.driver === "customApi" || provider.auth.type === "customEndpoint") {
    return true;
  }
  const savedInstance = providerInstances?.[provider.instanceId];
  const config = isPlainRecord(savedInstance?.config) ? savedInstance.config : undefined;
  const configuredUrl =
    typeof config?.customApiBaseUrl === "string"
      ? config.customApiBaseUrl.trim()
      : typeof config?.baseUrl === "string"
        ? config.baseUrl.trim()
        : "";
  return configuredUrl.length > 0;
}

export function extractCustomApiProviderMetadata(
  provider: Pick<
    ServerProvider,
    "instanceId" | "driver" | "displayName" | "auth" | "accentColor" | "iconUrl"
  >,
  environmentId: EnvironmentId,
  providerInstances?: ServerSettings["providerInstances"] | undefined,
): CustomApiBalanceProviderMetadata {
  const savedInstance = providerInstances?.[provider.instanceId];
  const config = isPlainRecord(savedInstance?.config) ? savedInstance.config : undefined;

  const rawConfiguredUrl =
    provider.driver === "customApi"
      ? typeof config?.baseUrl === "string"
        ? config.baseUrl
        : undefined
      : typeof config?.customApiBaseUrl === "string"
        ? config.customApiBaseUrl
        : typeof config?.baseUrl === "string"
          ? config.baseUrl
          : undefined;

  const rawAuthEndpoint =
    typeof provider.auth.endpoint === "string" ? provider.auth.endpoint : undefined;
  const baseUrl =
    rawConfiguredUrl && rawConfiguredUrl.trim().length > 0
      ? rawConfiguredUrl.trim()
      : rawAuthEndpoint && rawAuthEndpoint.trim().length > 0
        ? rawAuthEndpoint.trim()
        : undefined;

  const rawKey =
    provider.driver === "customApi" ? config?.apiKey : (config?.customApiKey ?? config?.apiKey);
  const secretRefKey = isSecretReference(rawKey)
    ? `ref:${rawKey.provider}:${rawKey.reference}`
    : undefined;

  const displayName =
    provider.displayName?.trim() ||
    savedInstance?.displayName?.trim() ||
    String(provider.instanceId);

  return {
    environmentId,
    instanceId: provider.instanceId,
    driver: provider.driver,
    displayName,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
    ...(secretRefKey !== undefined ? { secretRefKey } : {}),
    ...(provider.accentColor ? { accentColor: provider.accentColor } : {}),
    ...(provider.iconUrl ? { iconUrl: provider.iconUrl } : {}),
  };
}

function scoreProviderAsPrimary(provider: CustomApiBalanceProviderMetadata): number {
  let score = 0;
  if (provider.driver === "customApi") score += 100;
  const cleaned = cleanCustomApiSiteDisplayName(provider.displayName, provider.instanceId);
  if (cleaned !== null) {
    score += 30;
    if (cleaned === provider.displayName.trim()) {
      score += 15;
    }
  }
  if (provider.baseUrl) score += 10;
  return score;
}

function resolveCustomApiSiteName(
  providers: ReadonlyArray<
    Pick<CustomApiBalanceProviderMetadata, "driver" | "displayName" | "instanceId">
  >,
  host: string | null | undefined,
  fallbackProviderType?: string | null | undefined,
): string {
  const ordered = [...providers].sort((left, right) => {
    const leftCustom = left.driver === "customApi" ? 1 : 0;
    const rightCustom = right.driver === "customApi" ? 1 : 0;
    if (leftCustom !== rightCustom) return rightCustom - leftCustom;
    const leftCleaned = cleanCustomApiSiteDisplayName(left.displayName, left.instanceId);
    const rightCleaned = cleanCustomApiSiteDisplayName(right.displayName, right.instanceId);
    const leftExact = leftCleaned !== null && leftCleaned === left.displayName.trim() ? 1 : 0;
    const rightExact = rightCleaned !== null && rightCleaned === right.displayName.trim() ? 1 : 0;
    if (leftExact !== rightExact) return rightExact - leftExact;
    return (leftCleaned?.length ?? 999) - (rightCleaned?.length ?? 999);
  });

  for (const provider of ordered) {
    const cleaned = cleanCustomApiSiteDisplayName(provider.displayName, provider.instanceId);
    if (cleaned) return cleaned;
  }

  const conciseHost = formatConciseSiteHost(host);
  if (conciseHost) return conciseHost;

  for (const provider of ordered) {
    const trimmed = provider.displayName.trim();
    if (trimmed.length > 0) return trimmed;
  }

  return fallbackProviderType?.trim() || "API";
}

function resolveCredentialKey(
  provider: Pick<CustomApiBalanceProviderMetadata, "secretRefKey">,
): string {
  const key = provider.secretRefKey?.trim();
  if (!key) return "default";
  const reference = /^ref\s*:\s*([^:]+)\s*:\s*(.+)$/iu.exec(key);
  return reference ? `ref:${reference[1]?.trim().toLowerCase()}:${reference[2]?.trim()}` : key;
}

function buildConfigGroupKey(provider: CustomApiBalanceProviderMetadata): {
  readonly key: string;
  readonly site: NormalizedCustomApiSite | null;
  readonly credentialKey: string;
} {
  const site = normalizeCustomApiSiteUrl(provider.baseUrl);
  const credentialKey = resolveCredentialKey(provider);
  if (site) {
    return {
      key: `${site.host}::${credentialKey}`,
      site,
      credentialKey,
    };
  }
  return {
    key: `instance::${provider.environmentId}::${provider.instanceId}`,
    site: null,
    credentialKey,
  };
}

/**
 * Deduplicates configured custom-API / bridged providers that point to the same relay site
 * and credential before balance queries or list rendering.
 */
export function groupCustomApiBalanceProviders<TProvider extends CustomApiBalanceProviderMetadata>(
  providers: ReadonlyArray<TProvider>,
): ReadonlyArray<CustomApiBalanceProviderGroup<TProvider>> {
  const buckets = new Map<
    string,
    {
      readonly key: string;
      readonly site: NormalizedCustomApiSite | null;
      readonly credentialKey: string;
      readonly providers: TProvider[];
    }
  >();

  for (const provider of providers) {
    const { key, site, credentialKey } = buildConfigGroupKey(provider);
    const existing = buckets.get(key);
    if (existing) {
      existing.providers.push(provider);
    } else {
      buckets.set(key, {
        key,
        site,
        credentialKey,
        providers: [provider],
      });
    }
  }

  const groups: CustomApiBalanceProviderGroup<TProvider>[] = [];
  for (const bucket of buckets.values()) {
    const ranked = [...bucket.providers].sort(
      (left, right) => scoreProviderAsPrimary(right) - scoreProviderAsPrimary(left),
    );
    const primaryProvider = ranked[0]!;
    groups.push({
      key: bucket.key,
      siteName: resolveCustomApiSiteName(bucket.providers, bucket.site?.host),
      host: bucket.site?.host ?? null,
      origin: bucket.site?.origin ?? null,
      credentialKey: bucket.credentialKey,
      primaryProvider,
      providers: bucket.providers,
    });
  }

  return groups;
}

export function computeBalanceRemainingAmount(
  balance: Pick<CustomApiBalanceSnapshotLike, "remaining" | "used" | "total" | "unlimited">,
): number | null {
  if (balance.unlimited) return null;
  if (balance.remaining !== undefined && Number.isFinite(balance.remaining)) {
    return balance.remaining;
  }
  if (
    balance.total !== undefined &&
    balance.used !== undefined &&
    Number.isFinite(balance.total) &&
    Number.isFinite(balance.used)
  ) {
    return Math.max(0, balance.total - balance.used);
  }
  return null;
}

function parseCheckedAtMs(checkedAt: string | undefined): number {
  if (!checkedAt) return 0;
  const parsed = Date.parse(checkedAt);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatSiteNamesLabel(
  siteNames: ReadonlyArray<string>,
  locale: "zh" | "en",
): string | null {
  if (siteNames.length === 0) return null;
  if (siteNames.length === 1) return siteNames[0]!;
  if (siteNames.length === 2) return `${siteNames[0]} · ${siteNames[1]}`;
  return locale === "zh"
    ? `${siteNames[0]} 等 ${siteNames.length} 站`
    : `${siteNames[0]} +${siteNames.length - 1}`;
}

function formatTotalsByCurrency(
  sites: ReadonlyArray<{
    readonly unlimited: boolean;
    readonly remaining: number | null;
    readonly currency: string | null;
  }>,
  formatAmount: (amount: number, currency: string) => string,
  unlimitedLabel: string,
): {
  readonly totalLabel: string | null;
  readonly primaryCurrency: string | null;
  readonly hasUnlimited: boolean;
} {
  const totals = new Map<string, number>();
  let hasUnlimited = false;

  for (const site of sites) {
    if (site.unlimited) {
      hasUnlimited = true;
      continue;
    }
    if (site.remaining === null || !Number.isFinite(site.remaining)) {
      continue;
    }
    const currencyKey = normalizeBalanceCurrencyKey(site.currency);
    totals.set(currencyKey, (totals.get(currencyKey) ?? 0) + site.remaining);
  }

  if (totals.size > 0) {
    const entries = [...totals.entries()].sort(([left], [right]) => {
      if (left === "USD" && right !== "USD") return -1;
      if (right === "USD" && left !== "USD") return 1;
      return 0;
    });
    const primaryCurrency = entries[0]![0];
    const totalLabel = entries
      .slice(0, 2)
      .map(([currency, amount]) => formatAmount(amount, currency))
      .join(" · ");
    return { totalLabel, primaryCurrency, hasUnlimited };
  }

  return {
    totalLabel: hasUnlimited ? unlimitedLabel : null,
    primaryCurrency: null,
    hasUnlimited,
  };
}

/**
 * Deduplicates balance readings across custom API and bridged agent instances, returning
 * per-site structured details and concise site-named summary copy.
 */
export function summarizeCustomApiBalancesBySite<
  TProvider extends CustomApiBalanceProviderMetadata,
  TBalance extends CustomApiBalanceSnapshotLike,
>(
  items: ReadonlyArray<CustomApiBalanceSiteInput<TProvider, TBalance>>,
  options?: CustomApiBalanceSummaryOptions,
): SummarizedCustomApiBalances<TProvider, TBalance> {
  const locale = options?.locale ?? "zh";
  const unlimitedLabel = options?.unlimitedLabel ?? defaultUnlimitedBalanceLabel(locale);
  const formatAmount = options?.formatAmount ?? formatDefaultCustomApiBalanceMoney;

  interface MutableBucket {
    readonly key: string;
    host: string | null;
    origin: string | null;
    currency: string | null;
    readonly providers: TProvider[];
    readonly providerIds: Set<string>;
    bestResult: TBalance | null;
    bestResultFreshness: number;
    bestError: string | null;
    checking: boolean;
    updatedAt: number;
  }

  const buckets = new Map<string, MutableBucket>();
  const keyByBaseKey = new Map<string, string>();

  for (const item of items) {
    const result = item.result ?? null;
    const normalizedFromResult = normalizeCustomApiSiteUrl(result?.endpoint);
    const normalizedFromConfig = normalizeCustomApiSiteUrl(item.provider.baseUrl);
    const normalizedSite = normalizedFromConfig ?? normalizedFromResult;
    const credentialKey = resolveCredentialKey(item.provider);
    const currency = result ? normalizeBalanceCurrencyKey(result.currency) : null;

    let bucketKey: string;
    if (normalizedSite) {
      const baseKey = `${normalizedSite.host}::${credentialKey}`;
      if (currency !== null) {
        const exactKey = `${baseKey}::${currency}`;
        // Merge into an earlier pending/error bucket for the same site if no currency was set yet.
        const existingBaseBucket = buckets.get(baseKey);
        if (existingBaseBucket && !buckets.has(exactKey)) {
          buckets.delete(baseKey);
          buckets.set(exactKey, {
            ...existingBaseBucket,
            key: exactKey,
            currency,
          });
          keyByBaseKey.set(baseKey, exactKey);
        }
        bucketKey = exactKey;
        if (!keyByBaseKey.has(baseKey)) {
          keyByBaseKey.set(baseKey, exactKey);
        }
      } else {
        bucketKey = keyByBaseKey.get(baseKey) ?? baseKey;
      }
    } else {
      bucketKey = `instance::${item.provider.environmentId}::${item.provider.instanceId}`;
    }

    let bucket = buckets.get(bucketKey);
    if (!bucket) {
      bucket = {
        key: bucketKey,
        host: normalizedSite?.host ?? null,
        origin: normalizedSite?.origin ?? null,
        currency,
        providers: [],
        providerIds: new Set<string>(),
        bestResult: null,
        bestResultFreshness: -1,
        bestError: null,
        checking: false,
        updatedAt: 0,
      };
      buckets.set(bucketKey, bucket);
    }

    const providerKey = `${item.provider.environmentId}:${item.provider.instanceId}`;
    if (!bucket.providerIds.has(providerKey)) {
      bucket.providerIds.add(providerKey);
      bucket.providers.push(item.provider);
    }
    if (normalizedSite && !bucket.host) {
      bucket.host = normalizedSite.host;
      bucket.origin = normalizedSite.origin;
    }
    if (item.checking === true) {
      bucket.checking = true;
    }
    const itemUpdatedAt = item.updatedAt ?? 0;
    if (itemUpdatedAt > bucket.updatedAt) {
      bucket.updatedAt = itemUpdatedAt;
    }
    if (result) {
      const freshness = Math.max(itemUpdatedAt, parseCheckedAtMs(result.checkedAt));
      if (!bucket.bestResult || freshness >= bucket.bestResultFreshness) {
        bucket.bestResult = result;
        bucket.bestResultFreshness = freshness;
        bucket.currency = normalizeBalanceCurrencyKey(result.currency);
      }
    } else if (item.error && !bucket.bestError) {
      bucket.bestError = item.error;
    }
  }

  const sites: DeduplicatedCustomApiBalanceSite<TProvider, TBalance>[] = [];
  for (const bucket of buckets.values()) {
    const ranked = [...bucket.providers].sort(
      (left, right) => scoreProviderAsPrimary(right) - scoreProviderAsPrimary(left),
    );
    const primaryProvider = ranked[0]!;
    const result = bucket.bestResult;
    const unlimited = result?.unlimited === true;
    const remaining = result ? computeBalanceRemainingAmount(result) : null;
    const currency = result ? normalizeBalanceCurrencyKey(result.currency) : bucket.currency;
    const formattedAmount = unlimited
      ? unlimitedLabel
      : remaining !== null && currency !== null
        ? formatAmount(remaining, currency)
        : null;
    const siteName = resolveCustomApiSiteName(bucket.providers, bucket.host, result?.providerType);

    sites.push({
      key: bucket.key,
      siteName,
      host: bucket.host,
      origin: bucket.origin,
      currency,
      remaining,
      remainingUsd: currency === "USD" ? remaining : null,
      formattedAmount,
      unlimited,
      planName: result?.planName?.trim() || null,
      primaryProvider,
      providers: bucket.providers,
      result,
      error: result ? null : bucket.bestError,
      checking: bucket.checking,
      updatedAt: bucket.updatedAt,
    });
  }

  const resolvedSites = sites.filter((site) => site.formattedAmount !== null);
  const { totalLabel, primaryCurrency, hasUnlimited } = formatTotalsByCurrency(
    resolvedSites,
    formatAmount,
    unlimitedLabel,
  );

  let displayLabel: string | null = null;
  if (resolvedSites.length === 1) {
    const only = resolvedSites[0]!;
    displayLabel = `${only.siteName} ${only.formattedAmount}`;
  } else if (resolvedSites.length === 2) {
    const [first, second] = resolvedSites;
    displayLabel = `${first!.siteName} ${first!.formattedAmount} · ${second!.siteName} ${second!.formattedAmount}`;
  } else if (resolvedSites.length >= 3) {
    const first = resolvedSites[0]!;
    const sitePrefix =
      locale === "zh"
        ? `${first.siteName} 等 ${resolvedSites.length} 站`
        : `${first.siteName} +${resolvedSites.length - 1}`;
    displayLabel = totalLabel ? `${sitePrefix} ${totalLabel}` : sitePrefix;
  }

  const namedSites = resolvedSites.length > 0 ? resolvedSites : sites;
  const siteNamesLabel = formatSiteNamesLabel(
    namedSites.map((site) => site.siteName),
    locale,
  );

  return {
    sites,
    resolvedSites,
    configuredSiteCount: sites.length,
    resolvedSiteCount: resolvedSites.length,
    hasUnlimited,
    currency: primaryCurrency,
    displayLabel,
    totalAmountLabel: totalLabel,
    siteNamesLabel,
  };
}
