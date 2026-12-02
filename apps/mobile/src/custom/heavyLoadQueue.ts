/* oxlint-disable t3code/no-untranslated-copy -- custom mobile heavy-load queue client intentionally returns concise Chinese status errors */
import { buildCustomApiUrl, fetchCustomApi, type CustomServerConnection } from "./customHttp";

export const MOBILE_HEAVY_LOAD_QUEUE_API_BASE = "/api/custom/load-queue";
export const DEFAULT_MOBILE_HEAVY_LOAD_MAX_CONCURRENT = 3;
export const MOBILE_HEAVY_LOAD_MAX_CONCURRENT_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

export type MobileHeavyLoadReason = "high_effort" | "flagship_model" | "extended_thinking";

export interface MobileHeavyLoadActiveItem {
  readonly ticketId?: string | undefined;
  readonly queueId: string;
  readonly threadId: string;
  readonly runId: string;
  readonly title: string;
  readonly model: string;
  readonly effort: string | null;
  readonly reason: MobileHeavyLoadReason;
  readonly enqueuedAt?: string | undefined;
  readonly enqueuedAtMs?: number | undefined;
  readonly startedAt: string;
  readonly startedAtMs: number;
  readonly bypassed: boolean;
}

export interface MobileHeavyLoadWaitingItem {
  readonly ticketId?: string | undefined;
  readonly queueId: string;
  readonly threadId: string;
  readonly runId: string;
  readonly title: string;
  readonly model: string;
  readonly effort: string | null;
  readonly reason: MobileHeavyLoadReason;
  readonly position: number;
  readonly enqueuedAt: string;
  readonly enqueuedAtMs: number;
  readonly activeCountAhead: number;
}

export interface MobileHeavyLoadQueueSnapshot {
  readonly version: number;
  readonly enabled: boolean;
  readonly maxConcurrent: number;
  readonly active: ReadonlyArray<MobileHeavyLoadActiveItem>;
  readonly queued: ReadonlyArray<MobileHeavyLoadWaitingItem>;
  readonly updatedAt: string;
}

export const EMPTY_MOBILE_HEAVY_LOAD_QUEUE_SNAPSHOT: MobileHeavyLoadQueueSnapshot = Object.freeze({
  version: 0,
  enabled: true,
  maxConcurrent: DEFAULT_MOBILE_HEAVY_LOAD_MAX_CONCURRENT,
  active: Object.freeze([]),
  queued: Object.freeze([]),
  updatedAt: "",
});

export type FetchMobileHeavyLoadQueueResult =
  | { readonly ok: true; readonly snapshot: MobileHeavyLoadQueueSnapshot }
  | { readonly ok: false; readonly error: string; readonly status?: number | undefined };

export type UpdateMobileHeavyLoadQueueConfigResult =
  | { readonly ok: true; readonly snapshot: MobileHeavyLoadQueueSnapshot }
  | { readonly ok: false; readonly error: string; readonly status?: number | undefined };

export type PrioritizeMobileHeavyLoadQueueResult =
  | { readonly ok: true; readonly found: boolean; readonly snapshot: MobileHeavyLoadQueueSnapshot }
  | { readonly ok: false; readonly error: string; readonly status?: number | undefined };

export type CancelMobileHeavyLoadQueueResult =
  | {
      readonly ok: true;
      readonly cancelled: boolean;
      readonly cancelledCount: number;
      readonly snapshot: MobileHeavyLoadQueueSnapshot;
    }
  | { readonly ok: false; readonly error: string; readonly status?: number | undefined };

const STARTING_OR_PENDING_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "starting",
  "queued",
  "pending",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function readNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function normalizeReason(value: unknown): MobileHeavyLoadReason {
  if (value === "high_effort" || value === "flagship_model" || value === "extended_thinking") {
    return value;
  }
  return "flagship_model";
}

function parseActiveItem(raw: unknown): MobileHeavyLoadActiveItem | null {
  if (!isRecord(raw)) return null;
  const ticketId = readString(raw.ticketId).trim();
  const queueId = readString(raw.queueId).trim() || ticketId;
  const threadId = readString(raw.threadId).trim();
  if (!queueId || !threadId) return null;
  const startedAt = readString(raw.startedAt);
  const parsedMs = startedAt ? Date.parse(startedAt) : Number.NaN;
  const enqueuedAt = readString(raw.enqueuedAt);
  const parsedEnqueuedMs = enqueuedAt ? Date.parse(enqueuedAt) : Number.NaN;
  return {
    ...(ticketId ? { ticketId } : {}),
    queueId,
    threadId,
    runId: readString(raw.runId),
    title: readString(raw.title),
    model: readString(raw.model),
    effort: typeof raw.effort === "string" && raw.effort.trim().length > 0 ? raw.effort : null,
    reason: normalizeReason(raw.reason),
    ...(enqueuedAt ? { enqueuedAt } : {}),
    ...(Number.isFinite(parsedEnqueuedMs) || typeof raw.enqueuedAtMs === "number"
      ? {
          enqueuedAtMs: readNumber(
            raw.enqueuedAtMs,
            Number.isFinite(parsedEnqueuedMs) ? parsedEnqueuedMs : 0,
          ),
        }
      : {}),
    startedAt,
    startedAtMs: readNumber(raw.startedAtMs, Number.isFinite(parsedMs) ? parsedMs : 0),
    bypassed: raw.bypassed === true,
  };
}

function parseWaitingItem(raw: unknown, fallbackPos: number): MobileHeavyLoadWaitingItem | null {
  if (!isRecord(raw)) return null;
  const ticketId = readString(raw.ticketId).trim();
  const queueId = readString(raw.queueId).trim() || ticketId;
  const threadId = readString(raw.threadId).trim();
  if (!queueId || !threadId) return null;
  const enqueuedAt = readString(raw.enqueuedAt);
  const parsedMs = enqueuedAt ? Date.parse(enqueuedAt) : Number.NaN;
  return {
    ...(ticketId ? { ticketId } : {}),
    queueId,
    threadId,
    runId: readString(raw.runId),
    title: readString(raw.title),
    model: readString(raw.model),
    effort: typeof raw.effort === "string" && raw.effort.trim().length > 0 ? raw.effort : null,
    reason: normalizeReason(raw.reason),
    position: Math.max(1, Math.trunc(readNumber(raw.position, fallbackPos))),
    enqueuedAt,
    enqueuedAtMs: readNumber(raw.enqueuedAtMs, Number.isFinite(parsedMs) ? parsedMs : 0),
    activeCountAhead: Math.max(0, Math.trunc(readNumber(raw.activeCountAhead, 0))),
  };
}

export function parseMobileHeavyLoadQueueSnapshot(
  raw: unknown,
): MobileHeavyLoadQueueSnapshot | null {
  if (!isRecord(raw)) return null;
  if (!Array.isArray(raw.active) && !Array.isArray(raw.queued)) return null;
  const active = Array.isArray(raw.active)
    ? raw.active
        .map(parseActiveItem)
        .filter((entry): entry is MobileHeavyLoadActiveItem => entry !== null)
    : [];
  const queued = Array.isArray(raw.queued)
    ? raw.queued
        .map((entry, index) => parseWaitingItem(entry, index + 1))
        .filter((entry): entry is MobileHeavyLoadWaitingItem => entry !== null)
    : [];
  return {
    version: Math.max(0, Math.trunc(readNumber(raw.version, 0))),
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : true,
    maxConcurrent: Math.max(
      1,
      Math.min(
        8,
        Math.trunc(readNumber(raw.maxConcurrent, DEFAULT_MOBILE_HEAVY_LOAD_MAX_CONCURRENT)),
      ),
    ),
    active,
    queued,
    updatedAt: readString(raw.updatedAt),
  };
}

export function findMobileQueuedEntryForThread(
  snapshot: MobileHeavyLoadQueueSnapshot | null | undefined,
  threadId: string | null | undefined,
): MobileHeavyLoadWaitingItem | null {
  if (!snapshot || !threadId) return null;
  return snapshot.queued.find((entry) => entry.threadId === threadId) ?? null;
}

export function isThreadStartingOrPending(status: string | null | undefined): boolean {
  if (!status) return false;
  return STARTING_OR_PENDING_STATUSES.has(status.trim().toLowerCase());
}

export function shouldPollMobileHeavyLoadQueue(input: {
  readonly threadStatus?: string | null | undefined;
  readonly hasQueuedEntries: boolean;
  readonly appActive: boolean;
  readonly isFocused: boolean;
  readonly enabled?: boolean | undefined;
}): boolean {
  if (input.enabled === false || !input.appActive || !input.isFocused) {
    return false;
  }
  return input.hasQueuedEntries || isThreadStartingOrPending(input.threadStatus);
}

export function formatMobileQueueElapsed(enqueuedAtMs: number, nowMs: number): string {
  const totalSeconds =
    Number.isFinite(enqueuedAtMs) && enqueuedAtMs > 0
      ? Math.max(0, Math.floor((nowMs - enqueuedAtMs) / 1_000))
      : 0;
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

function readMobileServerError(payload: unknown, status: number): string {
  if (isRecord(payload)) {
    if (typeof payload.error === "string" && payload.error.trim().length > 0) {
      return payload.error.trim();
    }
    if (typeof payload.message === "string" && payload.message.trim().length > 0) {
      return payload.message.trim();
    }
  }
  return `请求失败 (${status})`;
}

export async function fetchMobileHeavyLoadQueueStatus(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<FetchMobileHeavyLoadQueueResult> {
  if (!input.connection) {
    return { ok: false, error: "当前未连接服务端" };
  }
  const pathname = `${MOBILE_HEAVY_LOAD_QUEUE_API_BASE}/status`;
  if (!buildCustomApiUrl(input.connection.httpBaseUrl, pathname)) {
    return { ok: false, error: "服务端地址无效" };
  }
  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname,
      method: "GET",
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const payload: unknown = await response.json().catch(() => null);
    const snapshot = parseMobileHeavyLoadQueueSnapshot(payload);
    if (!response.ok || !snapshot) {
      return {
        ok: false,
        status: response.status,
        error: readMobileServerError(payload, response.status),
      };
    }
    return { ok: true, snapshot };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "网络请求失败",
    };
  }
}

export async function updateMobileHeavyLoadQueueConfig(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly enabled?: boolean | undefined;
  readonly maxConcurrent?: number | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<UpdateMobileHeavyLoadQueueConfigResult> {
  if (!input.connection) {
    return { ok: false, error: "当前未连接服务端" };
  }
  const pathname = `${MOBILE_HEAVY_LOAD_QUEUE_API_BASE}/config`;
  if (!buildCustomApiUrl(input.connection.httpBaseUrl, pathname)) {
    return { ok: false, error: "服务端地址无效" };
  }
  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname,
      method: "PUT",
      includeJsonContentType: true,
      body: JSON.stringify({
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.maxConcurrent !== undefined ? { maxConcurrent: input.maxConcurrent } : {}),
      }),
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const payload: unknown = await response.json().catch(() => null);
    const snapshot = parseMobileHeavyLoadQueueSnapshot(payload);
    if (!response.ok || !snapshot) {
      return {
        ok: false,
        status: response.status,
        error: readMobileServerError(payload, response.status),
      };
    }
    return { ok: true, snapshot };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "网络请求失败",
    };
  }
}

export async function prioritizeMobileHeavyLoadQueueEntry(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly threadId?: string | undefined;
  readonly queueId?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<PrioritizeMobileHeavyLoadQueueResult> {
  if (!input.connection) {
    return { ok: false, error: "当前未连接服务端" };
  }
  const pathname = `${MOBILE_HEAVY_LOAD_QUEUE_API_BASE}/prioritize`;
  if (!buildCustomApiUrl(input.connection.httpBaseUrl, pathname)) {
    return { ok: false, error: "服务端地址无效" };
  }
  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname,
      method: "POST",
      includeJsonContentType: true,
      body: JSON.stringify({
        ...(input.queueId !== undefined ? { queueId: input.queueId } : {}),
        ...(input.threadId !== undefined ? { threadId: input.threadId } : {}),
      }),
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const payload: unknown = await response.json().catch(() => null);
    const snapshot = parseMobileHeavyLoadQueueSnapshot(payload);
    if (!response.ok || !snapshot) {
      return { ok: false, status: response.status, error: `请求失败 (${response.status})` };
    }
    return {
      ok: true,
      found: isRecord(payload) && payload.found === true,
      snapshot,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "网络请求失败",
    };
  }
}

export async function cancelMobileHeavyLoadQueueEntry(input: {
  readonly connection: CustomServerConnection | null | undefined;
  readonly threadId?: string | undefined;
  readonly queueId?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<CancelMobileHeavyLoadQueueResult> {
  if (!input.connection) {
    return { ok: false, error: "当前未连接服务端" };
  }
  const pathname = `${MOBILE_HEAVY_LOAD_QUEUE_API_BASE}/cancel`;
  if (!buildCustomApiUrl(input.connection.httpBaseUrl, pathname)) {
    return { ok: false, error: "服务端地址无效" };
  }
  try {
    const response = await fetchCustomApi({
      connection: input.connection,
      pathname,
      method: "POST",
      includeJsonContentType: true,
      body: JSON.stringify({
        ...(input.queueId !== undefined ? { queueId: input.queueId } : {}),
        ...(input.threadId !== undefined ? { threadId: input.threadId } : {}),
      }),
      fetchImpl: input.fetchImpl,
      signal: input.signal,
    });
    const payload: unknown = await response.json().catch(() => null);
    const snapshot = parseMobileHeavyLoadQueueSnapshot(payload);
    if (!response.ok || !snapshot) {
      return { ok: false, status: response.status, error: `请求失败 (${response.status})` };
    }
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
      error: error instanceof Error ? error.message : "网络请求失败",
    };
  }
}
