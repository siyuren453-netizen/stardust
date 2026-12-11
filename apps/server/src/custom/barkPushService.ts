// @effect-diagnostics nodeBuiltinImport:off - Bark push config persistence and SSRF protection require Node filesystem, crypto, and DNS APIs.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type { MilestoneEvent } from "@t3tools/contracts";
import { buildTailscaleHttpsBaseUrl, readTailscaleStatus } from "@t3tools/tailscale";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { checkEndpointDns, classifyEndpointHost, type EgressDnsLookup } from "../egress.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as MilestoneHub from "../milestones/MilestoneHub.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { forkParked } from "../serverActivation.ts";

const BARK_CONFIG_FILE_NAME = "bark-push.json";
const DEFAULT_BARK_TIMEOUT_MS = 10_000;
const BARK_DISPATCH_CONCURRENCY = 4;
const BARK_GROUP_NAME = "微光";
const MAX_BARK_URL_LENGTH = 2048;
const BARK_ICON_PATH = "/apple-touch-icon.png";
const BARK_TAILSCALE_PROBE_TIMEOUT = Duration.seconds(2);
const BARK_URL_SECRET_NAME = "bark-push-url";

class BarkPushPersistenceError extends Schema.TaggedError<BarkPushPersistenceError>()(
  "BarkPushPersistenceError",
  { cause: Schema.Defect() },
) {}

export class BarkPushValidationError extends Schema.TaggedError<BarkPushValidationError>()(
  "BarkPushValidationError",
  {
    message: Schema.String,
  },
) {}

const isBarkPushValidationError = Schema.is(BarkPushValidationError);

const BarkWirePayloadJson = Schema.fromJsonString(
  Schema.Struct({
    title: Schema.String,
    body: Schema.String,
    group: Schema.String,
    url: Schema.String,
    isArchive: Schema.Number,
    icon: Schema.optionalKey(Schema.String),
  }),
);
const encodeBarkWirePayloadJson = Schema.encodeSync(BarkWirePayloadJson);

export interface BarkConfig {
  readonly enabled: boolean;
  readonly serverUrl: string;
  readonly updatedAt: string;
  readonly iconUrl?: string | undefined;
}

export interface BarkPublicConfig extends BarkConfig {
  readonly configured: boolean;
  readonly maskedUrl: string;
}

export interface BarkNotification {
  readonly title: string;
  readonly body: string;
  readonly url: string;
}

export interface BarkDeliveryResult {
  readonly ok: boolean;
  readonly statusCode: number | null;
  readonly error?: string | undefined;
}

export interface BarkPushRuntimeOptions {
  readonly fetchImpl?: typeof fetch | undefined;
  readonly timeoutMs?: number | undefined;
  readonly dnsLookup?: EgressDnsLookup | undefined;
  readonly iconUrl?: string | null | undefined;
  readonly resolveDefaultIconUrl?: (() => Effect.Effect<string | null>) | undefined;
}

export interface BarkPushServiceOptions extends BarkPushRuntimeOptions {
  readonly stateDir: string;
}

function nowIsoString(): string {
  return DateTime.formatIso(DateTime.nowUnsafe());
}

function truncateText(text: string, maxLength: number): string {
  const normalized = text.trim().replace(/\s+/gu, " ");
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

/**
 * Validates and normalizes a Bark push endpoint URL.
 * Requires http:// or https://, blocks private/loopback/metadata hosts (SSRF),
 * rejects embedded credentials/query/hash, requires a non-empty device key path segment,
 * and strips trailing slashes.
 */
export function validateBarkServerUrl(input: string): string {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    throw new BarkPushValidationError({
      message: "请填写 Bark 推送地址。",
    });
  }
  if (trimmed.length > MAX_BARK_URL_LENGTH) {
    throw new BarkPushValidationError({
      message: "Bark 推送地址过长，请检查输入。",
    });
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new BarkPushValidationError({
      message: "Bark 推送地址格式无效，请填写完整的 http:// 或 https:// 地址。",
    });
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new BarkPushValidationError({
      message: "Bark 推送地址仅支持 http:// 或 https:// 协议。",
    });
  }

  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new BarkPushValidationError({
      message: "Bark 推送地址不能包含用户名或密码。",
    });
  }

  if (parsed.search.length > 0 || parsed.hash.length > 0) {
    throw new BarkPushValidationError({
      message: "Bark 推送地址只需填写到设备 Key 为止，不需要附加查询参数或锚点。",
    });
  }

  const { kind } = classifyEndpointHost(parsed);
  if (kind === "missing") {
    throw new BarkPushValidationError({
      message: "Bark 推送地址缺少有效主机名。",
    });
  }
  if (kind === "loopback") {
    throw new BarkPushValidationError({
      message: "出于安全考虑，不允许使用本机回环地址作为 Bark 推送目标。",
    });
  }
  if (kind === "blocked_host") {
    throw new BarkPushValidationError({
      message: "出于安全考虑，不允许使用内网或云元数据主机名作为 Bark 推送目标。",
    });
  }
  if (kind === "blocked_ip") {
    throw new BarkPushValidationError({
      message: "出于安全考虑，不允许使用内网、回环或保留 IP 地址作为 Bark 推送目标。",
    });
  }

  const cleanPath = parsed.pathname.replace(/\/+$/u, "");
  if (cleanPath.length === 0 || cleanPath.includes("//")) {
    throw new BarkPushValidationError({
      message:
        "Bark 推送地址必须包含有效的设备 Key 路径段（例如 https://api.day.app/你的设备Key）。",
    });
  }

  const segments = cleanPath.split("/").slice(1);
  if (segments.length === 0) {
    throw new BarkPushValidationError({
      message: "Bark 推送地址必须包含有效的设备 Key 路径段。",
    });
  }

  for (const segment of segments) {
    if (segment.length === 0 || segment === "." || segment === "..") {
      throw new BarkPushValidationError({
        message: "Bark 推送地址包含无效路径段，请检查设备 Key。",
      });
    }
    let decoded = segment;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      throw new BarkPushValidationError({
        message: "Bark 推送地址中的设备 Key 编码无效。",
      });
    }
    if (decoded.trim().length === 0) {
      throw new BarkPushValidationError({
        message: "Bark 推送地址必须包含非空的设备 Key。",
      });
    }
  }

  return `${parsed.origin}${cleanPath}`;
}

function tryValidateBarkServerUrl(
  input: string,
): { readonly ok: true; readonly url: string } | { readonly ok: false; readonly error: string } {
  try {
    return { ok: true, url: validateBarkServerUrl(input) };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Bark 推送地址无效。",
    };
  }
}

export function maskBarkServerUrl(serverUrl: string): string {
  const trimmed = serverUrl.trim();
  if (trimmed.length === 0) {
    return "";
  }
  try {
    const parsed = new URL(trimmed);
    const cleanPath = parsed.pathname.replace(/\/+$/u, "");
    const segments = cleanPath.split("/");
    if (segments.length <= 1) {
      return parsed.origin;
    }
    const lastIndex = segments.length - 1;
    const key = segments[lastIndex] ?? "";
    const maskedKey = key.length <= 6 ? "***" : `${key.slice(0, 2)}***${key.slice(key.length - 2)}`;
    segments[lastIndex] = maskedKey;
    return `${parsed.origin}${segments.join("/")}`;
  } catch {
    return "";
  }
}

const BUILD_COMPLETION_BARK_MIN_DURATION_MS = 30_000;

export interface BuildCompletionBarkInput {
  readonly project: string;
  readonly platform: string;
  readonly version: string;
  readonly label?: string | undefined;
  readonly status: "succeeded" | "failed";
  readonly durationMs: number;
  readonly sourceThreadId?: string | undefined;
  readonly environmentId?: string | undefined;
  readonly error?: string | undefined;
}

function formatBuildDurationZh(durationMs: number): string {
  const totalSeconds = Math.max(1, Math.round(durationMs / 1_000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) return `${seconds} 秒`;
  const hours = Math.floor(minutes / 60);
  if (hours === 0) {
    return seconds > 0 ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分钟`;
  }
  const remMinutes = minutes % 60;
  return remMinutes > 0 ? `${hours} 小时 ${remMinutes} 分` : `${hours} 小时`;
}

function formatBuildPlatformZh(platform: string): string {
  switch (platform.toLowerCase()) {
    case "windows":
      return "Windows";
    case "macos":
      return "macOS";
    case "linux":
      return "Linux";
    case "ios":
      return "iOS";
    case "android":
      return "Android";
    case "web":
      return "网页";
    default:
      return platform;
  }
}

export function formatBuildCompletionBarkNotification(
  input: BuildCompletionBarkInput,
): BarkNotification | null {
  if (
    !Number.isFinite(input.durationMs) ||
    input.durationMs <= BUILD_COMPLETION_BARK_MIN_DURATION_MS
  ) {
    return null;
  }
  const project = truncateText(input.project || "项目", 40);
  const target = input.label?.trim() || `${formatBuildPlatformZh(input.platform)} 构建`;
  const durationText = formatBuildDurationZh(input.durationMs);
  const title = input.status === "succeeded" ? `编译完成 · ${project}` : `编译失败 · ${project}`;
  const errorHint =
    input.status === "failed" && input.error?.trim() ? truncateText(input.error, 80) : "";
  const body =
    input.status === "succeeded"
      ? truncateText(`${target}已完成，耗时 ${durationText}。`, 140)
      : truncateText(
          errorHint
            ? `${target}失败（耗时 ${durationText}）：${errorHint}`
            : `${target}失败，耗时 ${durationText}。`,
          140,
        );
  const url =
    input.environmentId && input.sourceThreadId
      ? `glimmer://thread/${encodeURIComponent(input.environmentId)}/${encodeURIComponent(input.sourceThreadId)}`
      : "glimmer://";
  return { title, body, url };
}

export function mapMilestoneToBarkNotification(
  event: MilestoneEvent,
  input: {
    readonly environmentId: string;
    readonly threadTitle: string | null;
  },
): BarkNotification | null {
  if (event.threadId === null) {
    return null;
  }

  let title: string | null = null;
  if (
    event.type === "thread.run_settled" &&
    !event.isSubagentChild &&
    event.workflowRunId === undefined
  ) {
    if (event.outcome === "completed") {
      title = "任务已完成";
    } else if (event.outcome === "failed") {
      title = "任务执行失败";
    }
  } else if (event.type === "thread.needs_input") {
    if (event.kind === "approval") {
      title = "需要你的审批";
    } else if (event.kind === "user_input") {
      title = "等待你的回复";
    }
  }

  if (title === null) {
    return null;
  }

  const rawBody = input.threadTitle?.trim() ?? "";
  const body = rawBody.length > 0 ? truncateText(rawBody, 140) : "点击查看会话详情";
  const url = `glimmer://thread/${encodeURIComponent(input.environmentId)}/${encodeURIComponent(event.threadId)}`;
  return { title, body, url };
}

async function writeJsonAtomically(
  filePath: string,
  payload: unknown,
  mode?: number,
): Promise<void> {
  const directory = NodePath.dirname(filePath);
  await NodeFSP.mkdir(directory, { recursive: true });
  const tempPath = `${filePath}.${NodeCrypto.randomBytes(6).toString("hex")}.tmp`;
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;
  try {
    await NodeFSP.writeFile(tempPath, serialized, {
      encoding: "utf8",
      ...(mode === undefined ? {} : { mode }),
    });
    await NodeFSP.rename(tempPath, filePath);
  } finally {
    await NodeFSP.rm(tempPath, { force: true }).catch(() => undefined);
  }
}

export function normalizeBarkIconUrl(input: string | null | undefined): string | undefined {
  if (typeof input !== "string") {
    return undefined;
  }
  const trimmed = input.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_BARK_URL_LENGTH) {
    return undefined;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return undefined;
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return undefined;
  }
  const { kind } = classifyEndpointHost(parsed);
  if (kind !== "dns" && kind !== "public_ip") {
    return undefined;
  }
  return parsed.toString();
}

export function buildGlimmerBarkIconUrlFromOrigin(
  originUrl: string | null | undefined,
): string | undefined {
  if (typeof originUrl !== "string") {
    return undefined;
  }
  const trimmed = originUrl.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  try {
    const parsed = new URL(trimmed);
    return normalizeBarkIconUrl(`${parsed.origin}${BARK_ICON_PATH}`);
  } catch {
    return undefined;
  }
}

async function loadStoredBarkConfig(
  configPath: string,
): Promise<(Omit<BarkConfig, "serverUrl"> & { readonly legacyUrl?: string }) | null> {
  try {
    const raw = await NodeFSP.readFile(configPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const legacyUrl = typeof record.serverUrl === "string" ? record.serverUrl.trim() : undefined;
    const iconUrl = normalizeBarkIconUrl(
      typeof record.iconUrl === "string" ? record.iconUrl : undefined,
    );
    return {
      enabled: record.enabled === true,
      ...(legacyUrl === undefined ? {} : { legacyUrl }),
      updatedAt:
        typeof record.updatedAt === "string" && record.updatedAt.length > 0
          ? record.updatedAt
          : nowIsoString(),
      ...(iconUrl === undefined ? {} : { iconUrl }),
    };
  } catch {
    return null;
  }
}

async function verifyBarkTargetDns(
  validatedUrl: string,
  options: {
    readonly dnsLookup?: EgressDnsLookup | undefined;
    readonly hasCustomFetch: boolean;
  },
): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  const parsed = new URL(validatedUrl);
  const { host, kind } = classifyEndpointHost(parsed);
  if (kind !== "dns") {
    return { ok: true };
  }

  // Avoid real system DNS calls when tests inject a mocked fetch implementation without dnsLookup.
  if (!options.dnsLookup && options.hasCustomFetch) {
    return { ok: true };
  }

  const dnsResult = await checkEndpointDns(parsed.hostname, options.dnsLookup, {
    allowProxyFakeIp: true,
  });
  if (dnsResult === "allowed") {
    return { ok: true };
  }
  const messages = {
    empty: `无法解析 Bark 目标域名（${host}），出于安全已拦截推送请求。`,
    blocked: `Bark 目标域名（${host}）解析到了内网、回环或云元数据 IP，出于安全已拦截推送请求。`,
    failed: `无法校验 Bark 目标域名 DNS 结果（${host}），出于安全已拦截推送请求。`,
  };
  return { ok: false, error: messages[dnsResult] };
}

function toPublicConfig(config: BarkConfig): BarkPublicConfig {
  const configured = config.serverUrl.length > 0 && tryValidateBarkServerUrl(config.serverUrl).ok;
  return {
    enabled: config.enabled,
    configured,
    serverUrl: config.serverUrl,
    maskedUrl: configured ? maskBarkServerUrl(config.serverUrl) : "",
    updatedAt: config.updatedAt,
  };
}

function parseBarkErrorFromBody(status: number, rawText: string): string {
  const trimmed = rawText.trim();
  if (trimmed.length === 0) {
    return `Bark 服务返回 HTTP ${status}。`;
  }
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (typeof parsed.message === "string" && parsed.message.trim().length > 0) {
      return `Bark 服务返回错误（HTTP ${status}）：${parsed.message.trim().slice(0, 160)}`;
    }
  } catch {
    // Fall back to plain response text below.
  }
  return `Bark 服务返回 HTTP ${status}：${trimmed.slice(0, 160)}`;
}

function isAbortTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return error.name === "TimeoutError" || error.name === "AbortError";
}

function extractBarkHostLabel(targetUrl: string): string {
  try {
    return new URL(targetUrl).host || "目标服务器";
  } catch {
    return "目标服务器";
  }
}

function collectErrorChainDetails(error: unknown): {
  readonly codes: ReadonlyArray<string>;
  readonly names: ReadonlyArray<string>;
  readonly messages: ReadonlyArray<string>;
} {
  const codes: string[] = [];
  const names: string[] = [];
  const messages: string[] = [];
  const seen = new Set<unknown>();
  const queue: unknown[] = [error];

  while (queue.length > 0 && seen.size < 12) {
    const current = queue.shift();
    if (current === null || current === undefined || seen.has(current)) {
      continue;
    }
    seen.add(current);

    if (typeof current === "object") {
      const record = current as {
        readonly name?: unknown;
        readonly code?: unknown;
        readonly errno?: unknown;
        readonly message?: unknown;
        readonly cause?: unknown;
        readonly errors?: unknown;
      };
      if (typeof record.name === "string" && record.name.trim().length > 0) {
        names.push(record.name.trim());
      }
      if (typeof record.code === "string" && record.code.trim().length > 0) {
        codes.push(record.code.trim().toUpperCase());
      } else if (typeof record.errno === "string" && record.errno.trim().length > 0) {
        codes.push(record.errno.trim().toUpperCase());
      }
      if (typeof record.message === "string" && record.message.trim().length > 0) {
        messages.push(record.message.trim());
      }
      if (record.cause !== undefined) {
        queue.push(record.cause);
      }
      if (Array.isArray(record.errors)) {
        for (const nested of record.errors) {
          queue.push(nested);
        }
      }
    } else if (typeof current === "string" && current.trim().length > 0) {
      messages.push(current.trim());
    }
  }

  return { codes, names, messages };
}

function isGenericFetchFailureMessage(message: string): boolean {
  const normalized = message.trim().toLowerCase();
  return (
    normalized.length === 0 ||
    normalized === "fetch failed" ||
    normalized === "typeerror: fetch failed" ||
    normalized === "network error" ||
    normalized === "failed to fetch"
  );
}

export function formatBarkNetworkError(error: unknown, targetUrl: string): string {
  const host = extractBarkHostLabel(targetUrl);
  const { codes, names, messages } = collectErrorChainDetails(error);
  const codeSet = new Set(codes);

  if (
    isAbortTimeoutError(error) ||
    names.includes("TimeoutError") ||
    names.includes("AbortError") ||
    codeSet.has("UND_ERR_CONNECT_TIMEOUT") ||
    codeSet.has("UND_ERR_HEADERS_TIMEOUT") ||
    codeSet.has("UND_ERR_BODY_TIMEOUT") ||
    codeSet.has("ETIMEDOUT") ||
    messages.some((msg) => /connect timeout|timed?\s*out/i.test(msg))
  ) {
    return `连接 Bark 服务器（${host}）超时，请检查本机代理分流或网络节点是否能访问该域名，或改用自建 Bark 地址。`;
  }

  if (codeSet.has("ENOTFOUND") || codeSet.has("EAI_AGAIN") || codeSet.has("EAI_NONAME")) {
    return `无法解析 Bark 服务器域名（${host}），请检查网络连接、DNS 设置或推送地址是否填写正确。`;
  }

  if (codeSet.has("ECONNREFUSED")) {
    return `Bark 服务器（${host}）拒绝连接，请检查推送地址端口是否正确，或确认自建 Bark 服务已正常启动。`;
  }

  if (
    codeSet.has("ECONNRESET") ||
    codeSet.has("EPIPE") ||
    codeSet.has("UND_ERR_SOCKET") ||
    messages.some((msg) => /other side closed|connection reset/i.test(msg))
  ) {
    return `连接 Bark 服务器（${host}）时连接被中途断开，请检查本机代理分流或节点稳定性后重试。`;
  }

  if (codeSet.has("EHOSTUNREACH") || codeSet.has("ENETUNREACH")) {
    return `当前网络无法访问 Bark 服务器（${host}），请检查本机网络连接或代理配置。`;
  }

  if (
    codes.some(
      (code) =>
        code.startsWith("CERT_") ||
        code.startsWith("ERR_TLS_") ||
        code.startsWith("ERR_SSL_") ||
        code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" ||
        code === "SELF_SIGNED_CERT_IN_CHAIN" ||
        code === "DEPTH_ZERO_SELF_SIGNED_CERT",
    )
  ) {
    return `连接 Bark 服务器（${host}）时安全证书校验失败，请检查代理软件证书或自建服务器的 HTTPS 证书配置。`;
  }

  if (messages.some((msg) => /redirect/i.test(msg))) {
    return "出于安全考虑，Bark 推送不支持重定向跳转，请填写最终直连的 Bark 推送地址。";
  }

  const specificDetail = [...messages].reverse().find((msg) => !isGenericFetchFailureMessage(msg));
  if (specificDetail !== undefined) {
    return `连接 Bark 服务器（${host}）失败（${specificDetail.slice(0, 120)}），请检查本机代理或网络连接后重试。`;
  }

  return `连接 Bark 服务器（${host}）失败，请检查本机代理分流、网络节点或推送地址是否正确。`;
}

export class BarkPushService extends Context.Service<
  BarkPushService,
  {
    readonly getConfig: Effect.Effect<BarkPublicConfig>;
    readonly saveConfig: (input: {
      readonly enabled: boolean;
      readonly serverUrl: string;
    }) => Effect.Effect<BarkPublicConfig, BarkPushValidationError | BarkPushPersistenceError>;
    readonly send: (notification: BarkNotification) => Effect.Effect<BarkDeliveryResult>;
    readonly sendTest: Effect.Effect<BarkDeliveryResult>;
  }
>()("t3/custom/barkPushService") {}

export const makeBarkPushServiceForDir = Effect.fn("BarkPushService.makeForDir")(function* (
  stateDir: string,
  options: BarkPushRuntimeOptions = {},
) {
  const hasCustomFetch = options.fetchImpl !== undefined;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = Math.max(50, options.timeoutMs ?? DEFAULT_BARK_TIMEOUT_MS);
  const configPath = NodePath.join(stateDir, BARK_CONFIG_FILE_NAME);

  const secretStore = yield* ServerSecretStore.ServerSecretStore;
  const mutationLock = yield* Semaphore.make(1);
  const writeUrl = (url: string) =>
    url
      ? secretStore.set(BARK_URL_SECRET_NAME, Buffer.from(url, "utf8"))
      : secretStore.remove(BARK_URL_SECRET_NAME);
  const persistConfig = ({ serverUrl: _serverUrl, ...snapshot }: BarkConfig) =>
    Effect.tryPromise({
      try: () => writeJsonAtomically(configPath, snapshot, 0o600),
      catch: (cause) => new BarkPushPersistenceError({ cause }),
    });

  const stored = yield* Effect.promise(() => loadStoredBarkConfig(configPath));
  const { legacyUrl, ...metadata } = stored ?? { enabled: false, updatedAt: nowIsoString() };
  const savedUrl = Option.map(yield* secretStore.get(BARK_URL_SECRET_NAME), (bytes) =>
    Buffer.from(bytes).toString("utf8"),
  );
  const candidate = legacyUrl ?? Option.getOrElse(savedUrl, () => "");
  const validated = tryValidateBarkServerUrl(candidate);
  const serverUrl = validated.ok && stored !== null ? validated.url : "";
  let currentConfig: BarkConfig = {
    ...metadata,
    enabled: metadata.enabled && serverUrl !== "",
    serverUrl,
  };
  if (legacyUrl !== undefined) {
    yield* writeUrl(serverUrl).pipe(
      Effect.mapError((cause) => new BarkPushPersistenceError({ cause })),
      Effect.andThen(persistConfig(currentConfig)),
      Effect.uninterruptible,
    );
  }

  let cachedDefaultIconUrl: string | null | undefined =
    options.iconUrl !== undefined ? (normalizeBarkIconUrl(options.iconUrl) ?? null) : undefined;

  const resolveNotificationIconUrl = Effect.fn("BarkPushService.resolveNotificationIconUrl")(
    function* (config: BarkConfig): Effect.fn.Return<string | undefined> {
      const configuredIcon = normalizeBarkIconUrl(config.iconUrl);
      if (configuredIcon !== undefined) {
        return configuredIcon;
      }
      if (cachedDefaultIconUrl === undefined) {
        const envIcon = yield* Config.String("GLIMMER_BARK_ICON_URL").pipe(
          Config.withDefault(""),
          Effect.orElseSucceed(() => ""),
        );
        const fromEnv = normalizeBarkIconUrl(envIcon);
        if (fromEnv !== undefined) {
          cachedDefaultIconUrl = fromEnv;
        } else if (options.resolveDefaultIconUrl) {
          const dynamicUrl = yield* options
            .resolveDefaultIconUrl()
            .pipe(Effect.orElseSucceed(() => null));
          cachedDefaultIconUrl = normalizeBarkIconUrl(dynamicUrl) ?? null;
        } else {
          cachedDefaultIconUrl = null;
        }
      }
      return cachedDefaultIconUrl ?? undefined;
    },
  );

  const getConfig: BarkPushService["Service"]["getConfig"] = Effect.sync(() =>
    toPublicConfig(currentConfig),
  );

  const saveConfig: BarkPushService["Service"]["saveConfig"] = Effect.fn(
    "BarkPushService.saveConfig",
  )(
    function* (input) {
      const trimmedUrl = input.serverUrl.trim();
      if (input.enabled && trimmedUrl.length === 0) {
        return yield* new BarkPushValidationError({
          message: "启用 Bark 推送前请先填写 Bark 推送地址。",
        });
      }

      let normalizedUrl = "";
      if (trimmedUrl.length > 0) {
        normalizedUrl = yield* Effect.try({
          try: () => validateBarkServerUrl(trimmedUrl),
          catch: (error) =>
            isBarkPushValidationError(error)
              ? error
              : new BarkPushValidationError({
                  message: error instanceof Error ? error.message : "Bark 推送地址无效。",
                }),
        });
      }

      const nextConfig: BarkConfig = {
        enabled: input.enabled,
        serverUrl: normalizedUrl,
        updatedAt: DateTime.formatIso(yield* DateTime.now),
        ...(currentConfig.iconUrl === undefined ? {} : { iconUrl: currentConfig.iconUrl }),
      };
      const previous = yield* secretStore
        .get(BARK_URL_SECRET_NAME)
        .pipe(Effect.mapError((cause) => new BarkPushPersistenceError({ cause })));
      yield* writeUrl(nextConfig.serverUrl).pipe(
        Effect.andThen(persistConfig(nextConfig)),
        Effect.tapError(() =>
          Option.isSome(previous)
            ? secretStore.set(BARK_URL_SECRET_NAME, previous.value)
            : secretStore.remove(BARK_URL_SECRET_NAME),
        ),
        Effect.mapError((cause) =>
          cause instanceof BarkPushPersistenceError
            ? cause
            : new BarkPushPersistenceError({ cause }),
        ),
      );
      currentConfig = nextConfig;
      return toPublicConfig(nextConfig);
    },
    Effect.uninterruptible,
    mutationLock.withPermit,
  );

  const deliverNotification = Effect.fn("BarkPushService.deliver")(function* (
    notification: BarkNotification,
  ): Effect.fn.Return<BarkDeliveryResult> {
    const config = currentConfig;
    if (!config.enabled) {
      return { ok: false, statusCode: null, error: "Bark 推送尚未启用。" };
    }
    if (config.serverUrl.length === 0) {
      return { ok: false, statusCode: null, error: "尚未配置 Bark 推送地址。" };
    }

    const validated = tryValidateBarkServerUrl(config.serverUrl);
    if (!validated.ok) {
      return { ok: false, statusCode: null, error: validated.error };
    }
    const validatedUrl = validated.url;

    const dnsCheck = yield* Effect.promise(() =>
      verifyBarkTargetDns(validatedUrl, {
        dnsLookup: options.dnsLookup,
        hasCustomFetch,
      }),
    );
    if (!dnsCheck.ok) {
      yield* Effect.logWarning("Blocked Bark push delivery by egress DNS check.", {
        target: maskBarkServerUrl(validatedUrl),
        error: dnsCheck.error,
      });
      return { ok: false, statusCode: null, error: dnsCheck.error };
    }

    const icon = yield* resolveNotificationIconUrl(config);
    const serializedBody = encodeBarkWirePayloadJson({
      title: notification.title,
      body: notification.body,
      group: BARK_GROUP_NAME,
      url: notification.url,
      isArchive: 1,
      ...(icon === undefined ? {} : { icon }),
    });

    const outcome = yield* Effect.promise(async (fiberSignal): Promise<BarkDeliveryResult> => {
      const attemptDelivery = async (): Promise<{
        readonly result: BarkDeliveryResult;
        readonly retryable: boolean;
      }> => {
        try {
          const response = await fetchImpl(validatedUrl, {
            method: "POST",
            headers: {
              "content-type": "application/json; charset=utf-8",
              accept: "application/json",
            },
            body: serializedBody,
            redirect: "error",
            signal: AbortSignal.any([fiberSignal, AbortSignal.timeout(timeoutMs)]),
          });
          if (response.status >= 300 && response.status < 400) {
            return {
              result: {
                ok: false,
                statusCode: response.status,
                error: "出于安全考虑，Bark 推送不支持重定向跳转。",
              },
              retryable: false,
            };
          }
          const responseText = await response.text().catch(() => "");
          if (response.ok) {
            if (responseText.trim().length > 0) {
              try {
                const parsed = JSON.parse(responseText) as Record<string, unknown>;
                if (typeof parsed.code === "number" && parsed.code !== 200) {
                  const detail =
                    typeof parsed.message === "string" && parsed.message.trim().length > 0
                      ? parsed.message.trim().slice(0, 160)
                      : `状态码 ${parsed.code}`;
                  return {
                    result: {
                      ok: false,
                      statusCode: response.status,
                      error: `Bark 服务拒绝推送：${detail}`,
                    },
                    retryable: false,
                  };
                }
              } catch {
                // Plain-text 2xx responses are treated as success.
              }
            }
            return { result: { ok: true, statusCode: response.status }, retryable: false };
          }
          return {
            result: {
              ok: false,
              statusCode: response.status,
              error: parseBarkErrorFromBody(response.status, responseText),
            },
            retryable: false,
          };
        } catch (error) {
          const isRedirect = collectErrorChainDetails(error).messages.some((msg) =>
            /redirect/i.test(msg),
          );
          return {
            result: {
              ok: false,
              statusCode: null,
              error: formatBarkNetworkError(error, validatedUrl),
            },
            retryable: !isRedirect && !fiberSignal.aborted,
          };
        }
      };

      const first = await attemptDelivery();
      // Retry once on transient network errors or request timeout (statusCode === null).
      if (!first.result.ok && first.result.statusCode === null && first.retryable) {
        return (await attemptDelivery()).result;
      }
      return first.result;
    });

    if (!outcome.ok) {
      yield* Effect.logWarning("Bark push notification delivery failed.", {
        target: maskBarkServerUrl(validatedUrl),
        statusCode: outcome.statusCode,
        error: outcome.error,
      });
    }
    return outcome;
  });

  const sendTest: BarkPushService["Service"]["sendTest"] = Effect.gen(function* () {
    if (currentConfig.serverUrl.length === 0) {
      return {
        ok: false,
        statusCode: null,
        error: "请先填写并保存 Bark 推送地址。",
      };
    }
    if (!currentConfig.enabled) {
      return {
        ok: false,
        statusCode: null,
        error: "请先开启 Bark 推送并保存后再发送测试。",
      };
    }
    return yield* deliverNotification({
      title: "微光 Bark 推送测试",
      body: "锁屏推送通道已打通，点击通知可直接打开微光。",
      url: "glimmer://",
    });
  }).pipe(Effect.withSpan("BarkPushService.sendTest"));

  return BarkPushService.of({
    getConfig,
    saveConfig,
    send: deliverNotification,
    sendTest,
  });
});

const makeBarkPushService = Effect.fn("BarkPushService.make")(function* (
  options: BarkPushRuntimeOptions = {},
) {
  const config = yield* ServerConfig.ServerConfig;
  const spawnerOption = yield* Effect.serviceOption(ChildProcessSpawner.ChildProcessSpawner);
  const resolveDefaultIconUrl =
    options.resolveDefaultIconUrl ??
    (Option.isSome(spawnerOption)
      ? () =>
          readTailscaleStatus.pipe(
            Effect.map((status) => {
              if (status.running === false || !status.magicDnsName) {
                return null;
              }
              const origin = buildTailscaleHttpsBaseUrl({
                magicDnsName: status.magicDnsName,
                servePort: config.tailscaleServePort,
              });
              return buildGlimmerBarkIconUrlFromOrigin(origin) ?? null;
            }),
            Effect.timeoutOption(BARK_TAILSCALE_PROBE_TIMEOUT),
            Effect.map(Option.getOrNull),
            Effect.orElseSucceed(() => null),
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawnerOption.value),
          )
      : undefined);
  return yield* makeBarkPushServiceForDir(config.stateDir, {
    ...options,
    ...(resolveDefaultIconUrl === undefined ? {} : { resolveDefaultIconUrl }),
  });
});

export const layer = Layer.effect(BarkPushService, makeBarkPushService());

export const layerWithOptions = (options: BarkPushServiceOptions) =>
  Layer.effect(BarkPushService, makeBarkPushServiceForDir(options.stateDir, options));

const startBarkMilestoneDispatcher = Effect.fn("BarkPushService.startMilestoneDispatcher")(
  function* () {
    const barkPush = yield* BarkPushService;
    const hub = yield* MilestoneHub.MilestoneHub;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const serverEnvironment = yield* ServerEnvironment.ServerEnvironment;
    const environmentId = yield* serverEnvironment.getEnvironmentId;

    const handleMilestone = Effect.fn("BarkPushService.handleMilestone")(function* (
      event: MilestoneEvent,
    ) {
      const candidate = mapMilestoneToBarkNotification(event, {
        environmentId,
        threadTitle: null,
      });
      if (candidate === null || event.threadId === null) {
        return;
      }

      const config = yield* barkPush.getConfig;
      if (!config.enabled || !config.configured) {
        return;
      }

      const thread = yield* projections
        .getThread(event.threadId)
        .pipe(Effect.orElseSucceed(() => null));
      const payload = mapMilestoneToBarkNotification(event, {
        environmentId,
        threadTitle: thread?.title ?? null,
      });
      if (payload === null) {
        return;
      }

      yield* barkPush.send(payload);
    });

    const events = yield* hub.subscribe({ includeSubagentChildren: true });

    yield* forkParked(
      events.pipe(
        Stream.mapEffect(
          (event) =>
            handleMilestone(event).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Failed to dispatch Bark push notification for milestone.", {
                  milestoneId: event.id,
                  milestoneType: event.type,
                  cause,
                }),
              ),
            ),
          { concurrency: BARK_DISPATCH_CONCURRENCY, unordered: true },
        ),
        Stream.runDrain,
        Effect.catchCause((cause) =>
          Effect.logWarning("Bark push milestone dispatcher stream stopped unexpectedly.", {
            cause,
          }),
        ),
      ),
    );
  },
);

export const layerMilestoneDispatcher = Layer.effectDiscard(startBarkMilestoneDispatcher());
