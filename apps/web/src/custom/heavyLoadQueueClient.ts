/* oxlint-disable t3code/no-untranslated-copy -- custom heavy-load queue HTTP client returns plain diagnostic fallback messages */
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { DpopProof } from "@t3tools/client-runtime/relay";
import { AuthOrchestrationReadScope, type EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { layer as dpopLayer, loadOrCreateProofKey } from "../cloud/dpop";
import { readDesktopPrimaryBearerToken } from "../environments/primary/desktopAuth";
import { subscribeAtomChanges } from "../rpc/atomRegistry";
import { readPrimaryEnvironmentId } from "../state/environments";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { environmentSession, readPreparedConnection, sessionHasScope } from "../state/session";

const HEAVY_LOAD_QUEUE_API_BASE = "/api/custom/load-queue";

const SSE_INITIAL_RETRY_MS = 1_500;
const SSE_MAX_RETRY_MS = 30_000;
const SSE_AUTH_INITIAL_BACKOFF_MS = 2_000;
const SSE_AUTH_MAX_BACKOFF_MS = 60_000;
const SSE_RECOVERY_DEBOUNCE_MS = 250;

export const DEFAULT_HEAVY_LOAD_MAX_CONCURRENT = 3;
export const HEAVY_LOAD_MAX_CONCURRENT_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

export type HeavyLoadReason = "high_effort" | "flagship_model" | "extended_thinking";

export interface HeavyLoadQueueActiveItem {
  readonly queueId: string;
  readonly threadId: string;
  readonly runId: string;
  readonly title: string;
  readonly model: string;
  readonly effort: string | null;
  readonly reason: HeavyLoadReason;
  readonly startedAt: string;
  readonly startedAtMs: number;
  readonly bypassed: boolean;
}

export interface HeavyLoadQueueWaitingItem {
  readonly queueId: string;
  readonly threadId: string;
  readonly runId: string;
  readonly title: string;
  readonly model: string;
  readonly effort: string | null;
  readonly reason: HeavyLoadReason;
  readonly position: number;
  readonly enqueuedAt: string;
  readonly enqueuedAtMs: number;
  readonly activeCountAhead: number;
}

export interface HeavyLoadQueueSnapshot {
  readonly version: number;
  readonly enabled: boolean;
  readonly maxConcurrent: number;
  readonly active: readonly HeavyLoadQueueActiveItem[];
  readonly queued: readonly HeavyLoadQueueWaitingItem[];
  readonly updatedAt: string;
}

export type HeavyLoadQueueFetchResult =
  | { readonly ok: true; readonly snapshot: HeavyLoadQueueSnapshot }
  | { readonly ok: false; readonly error: string; readonly status?: number | undefined };

export type HeavyLoadQueueUpdateConfigResult =
  | { readonly ok: true; readonly snapshot: HeavyLoadQueueSnapshot }
  | { readonly ok: false; readonly error: string; readonly status?: number | undefined };

export type HeavyLoadQueuePrioritizeResult =
  | {
      readonly ok: true;
      readonly found: boolean;
      readonly snapshot: HeavyLoadQueueSnapshot;
    }
  | { readonly ok: false; readonly error: string; readonly status?: number | undefined };

export type HeavyLoadQueueCancelResult =
  | {
      readonly ok: true;
      readonly cancelled: boolean;
      readonly cancelledCount: number;
      readonly snapshot: HeavyLoadQueueSnapshot;
    }
  | { readonly ok: false; readonly error: string; readonly status?: number | undefined };

export interface HeavyLoadSseFrame {
  readonly event: string;
  readonly data: string;
}

export const EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT: HeavyLoadQueueSnapshot = Object.freeze({
  version: 0,
  enabled: true,
  maxConcurrent: DEFAULT_HEAVY_LOAD_MAX_CONCURRENT,
  active: Object.freeze([]),
  queued: Object.freeze([]),
  updatedAt: "",
});

let cachedDpopKeyPromise: Promise<DpopProof.DpopProofKey | null> | null = null;

function readFallbackOrigin(): string {
  if (typeof window !== "undefined" && window.location?.href) {
    return window.location.href;
  }
  return "http://127.0.0.1";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function readFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function normalizeReason(value: unknown): HeavyLoadReason {
  if (value === "high_effort" || value === "flagship_model" || value === "extended_thinking") {
    return value;
  }
  return "flagship_model";
}

function parseActiveItem(raw: unknown): HeavyLoadQueueActiveItem | null {
  if (!isRecord(raw)) return null;
  const queueId = readString(raw.queueId).trim();
  const threadId = readString(raw.threadId).trim();
  if (!queueId || !threadId) return null;
  const startedAt = readString(raw.startedAt);
  const parsedMs = startedAt ? Date.parse(startedAt) : Number.NaN;
  const startedAtMs = readFiniteNumber(raw.startedAtMs, Number.isFinite(parsedMs) ? parsedMs : 0);
  return {
    queueId,
    threadId,
    runId: readString(raw.runId),
    title: readString(raw.title),
    model: readString(raw.model),
    effort: typeof raw.effort === "string" && raw.effort.trim().length > 0 ? raw.effort : null,
    reason: normalizeReason(raw.reason),
    startedAt,
    startedAtMs,
    bypassed: raw.bypassed === true,
  };
}

function parseWaitingItem(
  raw: unknown,
  fallbackPosition: number,
): HeavyLoadQueueWaitingItem | null {
  if (!isRecord(raw)) return null;
  const queueId = readString(raw.queueId).trim();
  const threadId = readString(raw.threadId).trim();
  if (!queueId || !threadId) return null;
  const enqueuedAt = readString(raw.enqueuedAt);
  const parsedMs = enqueuedAt ? Date.parse(enqueuedAt) : Number.NaN;
  const enqueuedAtMs = readFiniteNumber(raw.enqueuedAtMs, Number.isFinite(parsedMs) ? parsedMs : 0);
  return {
    queueId,
    threadId,
    runId: readString(raw.runId),
    title: readString(raw.title),
    model: readString(raw.model),
    effort: typeof raw.effort === "string" && raw.effort.trim().length > 0 ? raw.effort : null,
    reason: normalizeReason(raw.reason),
    position: Math.max(1, Math.trunc(readFiniteNumber(raw.position, fallbackPosition))),
    enqueuedAt,
    enqueuedAtMs,
    activeCountAhead: Math.max(0, Math.trunc(readFiniteNumber(raw.activeCountAhead, 0))),
  };
}

export function parseHeavyLoadQueueSnapshot(raw: unknown): HeavyLoadQueueSnapshot | null {
  if (!isRecord(raw)) return null;
  const active = Array.isArray(raw.active)
    ? raw.active
        .map(parseActiveItem)
        .filter((entry): entry is HeavyLoadQueueActiveItem => entry !== null)
    : [];
  const queued = Array.isArray(raw.queued)
    ? raw.queued
        .map((entry, index) => parseWaitingItem(entry, index + 1))
        .filter((entry): entry is HeavyLoadQueueWaitingItem => entry !== null)
    : [];
  if (!Array.isArray(raw.active) && !Array.isArray(raw.queued)) {
    return null;
  }
  return {
    version: Math.max(0, Math.trunc(readFiniteNumber(raw.version, 0))),
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : true,
    maxConcurrent: Math.max(
      1,
      Math.min(
        8,
        Math.trunc(readFiniteNumber(raw.maxConcurrent, DEFAULT_HEAVY_LOAD_MAX_CONCURRENT)),
      ),
    ),
    active,
    queued,
    updatedAt: readString(raw.updatedAt),
  };
}

export function parseHeavyLoadQueueSseFrames(
  chunk: string,
  carry = "",
): { readonly events: readonly HeavyLoadSseFrame[]; readonly rest: string } {
  const combined = (carry + chunk).replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const segments = combined.split("\n\n");
  const rest = segments.pop() ?? "";
  const events: HeavyLoadSseFrame[] = [];

  for (const rawBlock of segments) {
    if (!rawBlock.trim()) continue;
    let eventName = "message";
    const dataLines: string[] = [];

    for (const line of rawBlock.split("\n")) {
      if (line.length === 0 || line.startsWith(":")) continue;
      const colonIndex = line.indexOf(":");
      const field = colonIndex === -1 ? line : line.slice(0, colonIndex);
      let value = colonIndex === -1 ? "" : line.slice(colonIndex + 1);
      if (value.startsWith(" ")) {
        value = value.slice(1);
      }
      if (field === "event") {
        eventName = value.trim() || "message";
      } else if (field === "data") {
        dataLines.push(value);
      }
    }

    if (dataLines.length > 0) {
      events.push({ event: eventName, data: dataLines.join("\n") });
    }
  }

  return { events, rest };
}

export function findQueuedEntryForThread(
  snapshot: HeavyLoadQueueSnapshot | null | undefined,
  threadId: string | null | undefined,
): HeavyLoadQueueWaitingItem | null {
  if (!snapshot || !threadId) return null;
  return snapshot.queued.find((entry) => entry.threadId === threadId) ?? null;
}

export function formatQueueElapsedSeconds(enqueuedAtMs: number, nowMs: number): string {
  const totalSeconds =
    Number.isFinite(enqueuedAtMs) && enqueuedAtMs > 0
      ? Math.max(0, Math.floor((nowMs - enqueuedAtMs) / 1_000))
      : 0;
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

function buildHeavyLoadQueueUrl(
  pathname: string,
  httpBaseUrl?: string | null,
  fallbackOrigin: string = readFallbackOrigin(),
): string {
  if (!httpBaseUrl) return pathname;
  try {
    return new URL(pathname, new URL(httpBaseUrl, fallbackOrigin)).toString();
  } catch {
    return pathname;
  }
}

async function loadBrowserDpopKey(): Promise<DpopProof.DpopProofKey | null> {
  if (cachedDpopKeyPromise === null) {
    cachedDpopKeyPromise = Effect.runPromise(
      loadOrCreateProofKey().pipe(Effect.provide(dpopLayer)),
    ).catch(() => {
      cachedDpopKeyPromise = null;
      return null;
    });
  }
  return cachedDpopKeyPromise;
}

async function createRemoteDpopProofHeader(
  method: string,
  absoluteUrl: string,
  accessToken: string,
): Promise<string | null> {
  const key = await loadBrowserDpopKey();
  if (!key) return null;
  return Effect.runPromise(
    DpopProof.createProof({
      method,
      url: absoluteUrl,
      accessToken,
      key,
    }).pipe(Effect.provide(dpopLayer)),
  ).catch(() => null);
}

interface ResolvedQueueRequestConfig {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly credentials: RequestCredentials;
}

async function resolveHeavyLoadQueueRequestConfig(input: {
  readonly method: string;
  readonly pathname: string;
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly extraHeaders?: Readonly<Record<string, string>> | undefined;
}): Promise<ResolvedQueueRequestConfig> {
  const resolvedEnvId = input.environmentId ?? readPrimaryEnvironmentId();
  const connection = resolvedEnvId ? readPreparedConnection(resolvedEnvId) : null;
  const url = buildHeavyLoadQueueUrl(input.pathname, connection?.httpBaseUrl);
  const headers: Record<string, string> = {
    ...input.extraHeaders,
  };

  if (connection?.httpAuthorization?._tag === "Bearer") {
    headers.Authorization = `Bearer ${connection.httpAuthorization.token}`;
    return { url, headers, credentials: "omit" };
  }

  if (connection?.httpAuthorization?._tag === "Dpop") {
    const accessToken = connection.httpAuthorization.accessToken;
    const absoluteUrl = new URL(url, readFallbackOrigin()).toString();
    const proof = await createRemoteDpopProofHeader(input.method, absoluteUrl, accessToken);
    headers.Authorization = `DPoP ${accessToken}`;
    if (proof) {
      headers.DPoP = proof;
    }
    return { url, headers, credentials: "omit" };
  }

  if (
    typeof window !== "undefined" &&
    window.desktopBridge &&
    (!connection || connection.target._tag === "PrimaryConnectionTarget")
  ) {
    const token = await readDesktopPrimaryBearerToken().catch(() => null);
    if (token) {
      headers.Authorization = `Bearer ${token}`;
      return { url, headers, credentials: "omit" };
    }
  }

  return { url, headers, credentials: "include" };
}

function readServerError(payload: unknown, fallback: string): string {
  if (isRecord(payload)) {
    if (typeof payload.error === "string" && payload.error.trim().length > 0) {
      return payload.error.trim();
    }
    if (typeof payload.message === "string" && payload.message.trim().length > 0) {
      return payload.message.trim();
    }
  }
  return fallback;
}

export async function fetchHeavyLoadQueueStatus(options?: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}): Promise<HeavyLoadQueueFetchResult> {
  try {
    const config = await resolveHeavyLoadQueueRequestConfig({
      method: "GET",
      pathname: `${HEAVY_LOAD_QUEUE_API_BASE}/status`,
      environmentId: options?.environmentId,
      extraHeaders: { Accept: "application/json" },
    });
    const fetchFn = options?.fetchImpl ?? fetch;
    const response = await fetchFn(config.url, {
      method: "GET",
      headers: config.headers,
      credentials: config.credentials,
      ...(options?.signal !== undefined ? { signal: options.signal } : {}),
    });
    const payload: unknown = await response.json().catch(() => null);
    const snapshot = parseHeavyLoadQueueSnapshot(payload);
    if (!response.ok || !snapshot) {
      return {
        ok: false,
        status: response.status,
        error: readServerError(payload, `HTTP ${response.status}`),
      };
    }
    publishSharedHeavyLoadQueueSnapshot(options?.environmentId ?? null, snapshot);
    return { ok: true, snapshot };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Failed to load queue status.",
    };
  }
}

export async function updateHeavyLoadQueueConfig(input: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly enabled?: boolean | undefined;
  readonly maxConcurrent?: number | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}): Promise<HeavyLoadQueueUpdateConfigResult> {
  try {
    const config = await resolveHeavyLoadQueueRequestConfig({
      method: "PUT",
      pathname: `${HEAVY_LOAD_QUEUE_API_BASE}/config`,
      environmentId: input.environmentId,
      extraHeaders: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
    });
    const fetchFn = input.fetchImpl ?? fetch;
    const response = await fetchFn(config.url, {
      method: "PUT",
      headers: config.headers,
      credentials: config.credentials,
      body: JSON.stringify({
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.maxConcurrent !== undefined ? { maxConcurrent: input.maxConcurrent } : {}),
      }),
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
    });
    const payload: unknown = await response.json().catch(() => null);
    const snapshot = parseHeavyLoadQueueSnapshot(payload);
    if (!response.ok || !snapshot) {
      return {
        ok: false,
        status: response.status,
        error: readServerError(payload, `HTTP ${response.status}`),
      };
    }
    publishSharedHeavyLoadQueueSnapshot(input.environmentId ?? null, snapshot);
    return { ok: true, snapshot };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Failed to update queue config.",
    };
  }
}

export async function prioritizeHeavyLoadQueueEntry(input: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly threadId?: string | undefined;
  readonly queueId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}): Promise<HeavyLoadQueuePrioritizeResult> {
  try {
    const config = await resolveHeavyLoadQueueRequestConfig({
      method: "POST",
      pathname: `${HEAVY_LOAD_QUEUE_API_BASE}/prioritize`,
      environmentId: input.environmentId,
      extraHeaders: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
    });
    const fetchFn = input.fetchImpl ?? fetch;
    const response = await fetchFn(config.url, {
      method: "POST",
      headers: config.headers,
      credentials: config.credentials,
      body: JSON.stringify({
        ...(input.queueId !== undefined ? { queueId: input.queueId } : {}),
        ...(input.threadId !== undefined ? { threadId: input.threadId } : {}),
      }),
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
    });
    const payload: unknown = await response.json().catch(() => null);
    const snapshot = parseHeavyLoadQueueSnapshot(payload);
    if (!response.ok || !snapshot) {
      return {
        ok: false,
        status: response.status,
        error: readServerError(payload, `HTTP ${response.status}`),
      };
    }
    publishSharedHeavyLoadQueueSnapshot(input.environmentId ?? null, snapshot);
    return {
      ok: true,
      found: isRecord(payload) && payload.found === true,
      snapshot,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Failed to prioritize queued task.",
    };
  }
}

export async function cancelHeavyLoadQueueEntry(input: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly threadId?: string | undefined;
  readonly queueId?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}): Promise<HeavyLoadQueueCancelResult> {
  try {
    const config = await resolveHeavyLoadQueueRequestConfig({
      method: "POST",
      pathname: `${HEAVY_LOAD_QUEUE_API_BASE}/cancel`,
      environmentId: input.environmentId,
      extraHeaders: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
    });
    const fetchFn = input.fetchImpl ?? fetch;
    const response = await fetchFn(config.url, {
      method: "POST",
      headers: config.headers,
      credentials: config.credentials,
      body: JSON.stringify({
        ...(input.queueId !== undefined ? { queueId: input.queueId } : {}),
        ...(input.threadId !== undefined ? { threadId: input.threadId } : {}),
      }),
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
    });
    const payload: unknown = await response.json().catch(() => null);
    const snapshot = parseHeavyLoadQueueSnapshot(payload);
    if (!response.ok || !snapshot) {
      return {
        ok: false,
        status: response.status,
        error: readServerError(payload, `HTTP ${response.status}`),
      };
    }
    publishSharedHeavyLoadQueueSnapshot(input.environmentId ?? null, snapshot);
    return {
      ok: true,
      cancelled: isRecord(payload) && payload.cancelled === true,
      cancelledCount:
        isRecord(payload) && typeof payload.cancelledCount === "number"
          ? payload.cancelledCount
          : 0,
      snapshot,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Failed to cancel queued task.",
    };
  }
}

interface EnvironmentReadySignal {
  readonly targetChanged?: boolean | undefined;
  readonly authChanged?: boolean | undefined;
}

export interface SubscribeSharedHeavyLoadQueueOptions {
  readonly fetchImpl?: typeof fetch | undefined;
  readonly onError?: ((error: string) => void) | undefined;
  readonly subscribeEnvironmentReady?:
    | ((onReady: (signal?: EnvironmentReadySignal) => void) => () => void)
    | undefined;
  readonly nowMs?: (() => number) | undefined;
}

function readPreparedConnectionFingerprint(prepared: PreparedConnection | null): {
  readonly baseUrl: string;
  readonly authKey: string;
} {
  if (!prepared) {
    return { baseUrl: "", authKey: "none" };
  }
  const baseUrl = prepared.httpBaseUrl;
  const auth = prepared.httpAuthorization;
  if (auth?._tag === "Bearer") {
    return { baseUrl, authKey: `bearer:${auth.token}` };
  }
  if (auth?._tag === "Dpop") {
    return { baseUrl, authKey: `dpop:${auth.accessToken}` };
  }
  return { baseUrl, authKey: `target:${prepared.target._tag}` };
}

function subscribeDefaultEnvironmentReady(
  environmentId: EnvironmentId | null,
  onReady: (signal?: EnvironmentReadySignal) => void,
): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  let currentEnvId: EnvironmentId | null = environmentId ?? readPrimaryEnvironmentId();
  let lastFingerprint = readPreparedConnectionFingerprint(
    currentEnvId ? readPreparedConnection(currentEnvId) : null,
  );
  let unsubscribeEnvAtoms: (() => void) | null = null;

  const detachEnvAtoms = () => {
    unsubscribeEnvAtoms?.();
    unsubscribeEnvAtoms = null;
  };

  const attachEnvAtoms = (targetEnvId: EnvironmentId | null) => {
    detachEnvAtoms();
    if (!targetEnvId) return;

    const unsubPrepared = subscribeAtomChanges(
      environmentSession.preparedConnectionValueAtom(targetEnvId),
      (preparedOption) => {
        if (Option.isNone(preparedOption)) {
          lastFingerprint = { baseUrl: "", authKey: "none" };
          return;
        }
        const nextFingerprint = readPreparedConnectionFingerprint(preparedOption.value);
        const targetChanged = nextFingerprint.baseUrl !== lastFingerprint.baseUrl;
        const authChanged = targetChanged || nextFingerprint.authKey !== lastFingerprint.authKey;
        lastFingerprint = nextFingerprint;
        onReady({ targetChanged, authChanged });
      },
    );

    const unsubSession = subscribeAtomChanges(
      environmentSession.sessionStateAtom(targetEnvId),
      (result) => {
        if (sessionHasScope(result, AuthOrchestrationReadScope)) {
          onReady({ authChanged: true });
        }
      },
    );

    unsubscribeEnvAtoms = () => {
      unsubPrepared();
      unsubSession();
    };
  };

  attachEnvAtoms(currentEnvId);

  const unsubPrimary =
    environmentId === null
      ? subscribeAtomChanges(primaryEnvironmentIdAtom, (nextPrimaryEnvId) => {
          if (nextPrimaryEnvId === currentEnvId) return;
          currentEnvId = nextPrimaryEnvId;
          lastFingerprint = readPreparedConnectionFingerprint(
            currentEnvId ? readPreparedConnection(currentEnvId) : null,
          );
          attachEnvAtoms(currentEnvId);
          if (currentEnvId !== null) {
            onReady({ targetChanged: true, authChanged: true });
          }
        })
      : () => {};

  const handleOnline = () => {
    onReady({});
  };
  const hasWindowListeners =
    typeof window.addEventListener === "function" &&
    typeof window.removeEventListener === "function";
  if (hasWindowListeners) {
    window.addEventListener("online", handleOnline);
  }

  return () => {
    if (hasWindowListeners) {
      window.removeEventListener("online", handleOnline);
    }
    unsubPrimary();
    detachEnvAtoms();
  };
}

function subscribeHeavyLoadQueueEvents(input: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly onSnapshot: (snapshot: HeavyLoadQueueSnapshot) => void;
  readonly onError?: ((error: string) => void) | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly subscribeEnvironmentReady?:
    | ((onReady: (signal?: EnvironmentReadySignal) => void) => () => void)
    | undefined;
  readonly nowMs?: (() => number) | undefined;
}): () => void {
  const nowMs = input.nowMs ?? Date.now;
  let disposed = false;
  let retryDelayMs = SSE_INITIAL_RETRY_MS;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let scheduledConnectAtMs: number | null = null;
  let activeController: AbortController | null = null;
  let authFailureCount = 0;
  let lastAuthFailureAtMs: number | null = null;
  let endpointMissing = false;

  const clearRetryTimer = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    scheduledConnectAtMs = null;
  };

  const abortActiveStream = () => {
    if (activeController !== null) {
      activeController.abort();
      activeController = null;
    }
  };

  const isDocumentHidden = () =>
    typeof document !== "undefined" && document.visibilityState === "hidden";

  const scheduleConnectAfter = (delayMs: number) => {
    if (disposed || input.signal?.aborted || isDocumentHidden()) return;
    const clampedDelayMs = Math.max(0, delayMs);
    const targetAtMs = nowMs() + clampedDelayMs;
    if (
      retryTimer !== null &&
      scheduledConnectAtMs !== null &&
      scheduledConnectAtMs <= targetAtMs
    ) {
      return;
    }
    clearRetryTimer();
    scheduledConnectAtMs = targetAtMs;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      scheduledConnectAtMs = null;
      void connect();
    }, clampedDelayMs);
  };

  const scheduleReconnect = () => {
    if (disposed || input.signal?.aborted || isDocumentHidden()) return;
    clearRetryTimer();
    const delay = retryDelayMs;
    retryDelayMs = Math.min(SSE_MAX_RETRY_MS, retryDelayMs * 2);
    scheduleConnectAfter(delay);
  };

  const computeAuthBackoffRemainingMs = (): number => {
    if (authFailureCount === 0 || lastAuthFailureAtMs === null) {
      return 0;
    }
    const backoffMs = Math.min(
      SSE_AUTH_MAX_BACKOFF_MS,
      SSE_AUTH_INITIAL_BACKOFF_MS * 2 ** (authFailureCount - 1),
    );
    const elapsedMs = Math.max(0, nowMs() - lastAuthFailureAtMs);
    return Math.max(0, backoffMs - elapsedMs);
  };

  const requestRecoveryConnect = (
    reason: "visibility" | "environment-ready",
    signal?: EnvironmentReadySignal,
  ) => {
    if (disposed || input.signal?.aborted || isDocumentHidden()) return;
    if (signal?.targetChanged) {
      endpointMissing = false;
    }
    if (endpointMissing) return;
    if (activeController !== null) return;

    if (authFailureCount === 0) {
      retryDelayMs = SSE_INITIAL_RETRY_MS;
      if (reason === "visibility") {
        clearRetryTimer();
        void connect();
      } else {
        scheduleConnectAfter(SSE_RECOVERY_DEBOUNCE_MS);
      }
      return;
    }

    const remainingBackoffMs = computeAuthBackoffRemainingMs();
    // On the initial boot race where auth settles right after the first 401/403, recover after a
    // short debounce; subsequent auth failures enforce exponential backoff to prevent spin-loops.
    const delayMs =
      reason === "environment-ready" && signal?.authChanged === true && authFailureCount === 1
        ? SSE_RECOVERY_DEBOUNCE_MS
        : Math.max(SSE_RECOVERY_DEBOUNCE_MS, remainingBackoffMs);
    scheduleConnectAfter(delayMs);
  };

  const connect = async () => {
    if (disposed || input.signal?.aborted || isDocumentHidden()) return;
    clearRetryTimer();
    abortActiveStream();
    const controller = new AbortController();
    activeController = controller;

    const releaseActiveController = () => {
      if (activeController === controller) {
        activeController = null;
      }
    };

    try {
      let configErrorMessage: string | null = null;
      const config = await resolveHeavyLoadQueueRequestConfig({
        method: "GET",
        pathname: `${HEAVY_LOAD_QUEUE_API_BASE}/events`,
        environmentId: input.environmentId,
        extraHeaders: {
          Accept: "text/event-stream",
          "Cache-Control": "no-cache",
        },
      }).catch((error: unknown) => {
        configErrorMessage = error instanceof Error ? error.message : "Queue stream error";
        return null;
      });
      if (disposed || controller.signal.aborted) return;
      if (config === null) {
        releaseActiveController();
        if (configErrorMessage !== null) {
          input.onError?.(configErrorMessage);
        }
        scheduleReconnect();
        return;
      }

      const fetchFn = input.fetchImpl ?? fetch;
      let fetchErrorMessage: string | null = null;
      const response = await fetchFn(config.url, {
        method: "GET",
        headers: config.headers,
        credentials: config.credentials,
        signal: controller.signal,
      }).catch((error: unknown) => {
        fetchErrorMessage = error instanceof Error ? error.message : "Queue stream error";
        return null;
      });

      if (disposed || controller.signal.aborted) return;
      if (!response || !response.ok || !response.body) {
        releaseActiveController();
        void response?.body?.cancel().catch(() => undefined);
        if (response && !response.ok) {
          // Do not auto-loop on 401/403/404; wait for visibility or environment readiness recovery.
          if (response.status === 401 || response.status === 403) {
            authFailureCount += 1;
            lastAuthFailureAtMs = nowMs();
            input.onError?.(`HTTP ${response.status}`);
            return;
          }
          if (response.status === 404) {
            endpointMissing = true;
            input.onError?.(`HTTP ${response.status}`);
            return;
          }
          input.onError?.(`HTTP ${response.status}`);
        } else if (fetchErrorMessage !== null) {
          input.onError?.(fetchErrorMessage);
        }
        scheduleReconnect();
        return;
      }

      retryDelayMs = SSE_INITIAL_RETRY_MS;
      authFailureCount = 0;
      lastAuthFailureAtMs = null;
      endpointMissing = false;
      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let carry = "";

      const readLoop = async (): Promise<boolean> => {
        for (;;) {
          const readResult = await reader.read().catch(() => null);
          if (disposed || controller.signal.aborted) {
            return false;
          }
          if (readResult === null || readResult.done) {
            return true;
          }
          const chunk = decoder.decode(readResult.value, { stream: true });
          const parsed = parseHeavyLoadQueueSseFrames(chunk, carry);
          carry = parsed.rest;
          for (const frame of parsed.events) {
            if (frame.event === "snapshot" || frame.event === "message") {
              let parsedJson: unknown = null;
              try {
                parsedJson = JSON.parse(frame.data);
              } catch {
                continue;
              }
              const snapshot = parseHeavyLoadQueueSnapshot(parsedJson);
              if (snapshot !== null) {
                input.onSnapshot(snapshot);
              }
            }
          }
        }
      };

      const endedUnexpectedly = await readLoop();
      releaseActiveController();
      void reader.cancel().catch(() => undefined);
      if (endedUnexpectedly && !disposed && !controller.signal.aborted) {
        scheduleReconnect();
      }
    } finally {
      releaseActiveController();
    }
  };

  const handleVisibilityChange = () => {
    if (disposed) return;
    if (isDocumentHidden()) {
      clearRetryTimer();
      abortActiveStream();
      return;
    }
    requestRecoveryConnect("visibility");
  };

  const handleEnvironmentReady = (signal?: EnvironmentReadySignal) => {
    if (disposed) return;
    requestRecoveryConnect("environment-ready", signal);
  };

  const handleExternalAbort = () => {
    dispose();
  };

  const unsubscribeEnvironmentReady = input.subscribeEnvironmentReady
    ? input.subscribeEnvironmentReady(handleEnvironmentReady)
    : subscribeDefaultEnvironmentReady(input.environmentId ?? null, handleEnvironmentReady);

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clearRetryTimer();
    abortActiveStream();
    unsubscribeEnvironmentReady();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    }
    input.signal?.removeEventListener("abort", handleExternalAbort);
  };

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibilityChange);
  }
  input.signal?.addEventListener("abort", handleExternalAbort, { once: true });

  void connect();
  return dispose;
}

interface SharedQueueSubscription {
  latestSnapshot: HeavyLoadQueueSnapshot;
  readonly listeners: Set<(snapshot: HeavyLoadQueueSnapshot) => void>;
  readonly unsubscribe: () => void;
}

const sharedSubscriptions = new Map<string, SharedQueueSubscription>();

function resolveSharedSubscriptionKeys(environmentId: EnvironmentId | null): ReadonlySet<string> {
  const keys = new Set<string>();
  const primaryEnvId = readPrimaryEnvironmentId();
  if (environmentId === null) {
    keys.add("__primary__");
    if (primaryEnvId !== null) {
      keys.add(String(primaryEnvId));
    }
  } else {
    keys.add(String(environmentId));
    if (primaryEnvId !== null && environmentId === primaryEnvId) {
      keys.add("__primary__");
    }
  }
  return keys;
}

function publishSharedHeavyLoadQueueSnapshot(
  environmentId: EnvironmentId | null,
  snapshot: HeavyLoadQueueSnapshot,
): void {
  for (const key of resolveSharedSubscriptionKeys(environmentId)) {
    const entry = sharedSubscriptions.get(key);
    if (!entry) continue;
    entry.latestSnapshot = snapshot;
    for (const subscriber of Array.from(entry.listeners)) {
      subscriber(snapshot);
    }
  }
}

/**
 * Shares a single authenticated SSE connection per environment across split panes and views.
 */
export function subscribeSharedHeavyLoadQueue(
  environmentId: EnvironmentId | null,
  listener: (snapshot: HeavyLoadQueueSnapshot) => void,
  options?: SubscribeSharedHeavyLoadQueueOptions,
): () => void {
  const key = environmentId ? String(environmentId) : "__primary__";
  let entry = sharedSubscriptions.get(key);
  if (entry === undefined) {
    const listeners = new Set<(snapshot: HeavyLoadQueueSnapshot) => void>();
    const created: SharedQueueSubscription = {
      latestSnapshot: EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT,
      listeners,
      unsubscribe: () => {},
    };
    const unsubscribe = subscribeHeavyLoadQueueEvents({
      environmentId,
      ...(options?.fetchImpl !== undefined ? { fetchImpl: options.fetchImpl } : {}),
      ...(options?.onError !== undefined ? { onError: options.onError } : {}),
      ...(options?.subscribeEnvironmentReady !== undefined
        ? { subscribeEnvironmentReady: options.subscribeEnvironmentReady }
        : {}),
      ...(options?.nowMs !== undefined ? { nowMs: options.nowMs } : {}),
      onSnapshot: (snapshot) => {
        created.latestSnapshot = snapshot;
        for (const subscriber of Array.from(listeners)) {
          subscriber(snapshot);
        }
      },
    });
    entry = {
      get latestSnapshot() {
        return created.latestSnapshot;
      },
      set latestSnapshot(value: HeavyLoadQueueSnapshot) {
        created.latestSnapshot = value;
      },
      listeners,
      unsubscribe,
    };
    sharedSubscriptions.set(key, entry);
  }

  entry.listeners.add(listener);
  listener(entry.latestSnapshot);

  return () => {
    const current = sharedSubscriptions.get(key);
    if (!current) return;
    current.listeners.delete(listener);
    if (current.listeners.size === 0) {
      sharedSubscriptions.delete(key);
      current.unsubscribe();
    }
  };
}
