export interface BuildProgressJob {
  readonly jobId: string;
  readonly project: string;
  readonly platform: string;
  readonly version: string;
  readonly label?: string;
  readonly stage: string;
  readonly percent: number;
  readonly status: "running" | "succeeded" | "failed";
  readonly startedAtMs: number;
  readonly updatedAtMs: number;
  readonly finishedAtMs?: number;
  readonly estimatedTotalMs: number | null;
  readonly estimatedRemainingMs: number | null;
  readonly pid?: number;
  readonly error?: string;
  readonly sourceThreadId?: string;
  readonly artifactPath?: string;
  readonly tailError?: string;
}

export interface BuildProgressSnapshot {
  readonly jobs: readonly BuildProgressJob[];
  readonly history: readonly BuildProgressJob[];
  readonly historyAvgDurationMs: Readonly<Record<string, number>>;
  readonly serverNowMs: number;
  readonly updatedAt: string;
}

const MAX_BUILD_HISTORY_ITEMS = 20;

interface EtaSample {
  readonly remainingMs: number;
  readonly sampledAtMs: number;
}

export interface BuildProgressItem {
  readonly job: BuildProgressJob;
  readonly eta: EtaSample | null;
  readonly historical?: boolean;
}

export function shouldPollBuildProgress(input: {
  readonly appActive: boolean;
  readonly focused: boolean;
  readonly visible: boolean;
  readonly hasConnection: boolean;
}): boolean {
  return input.appActive && input.focused && input.visible && input.hasConnection;
}

export function buildProgressPollInterval(items: readonly BuildProgressItem[]): number {
  return items.some(({ job }) => job.status === "running") ? 2_500 : 8_000;
}

export function smoothBuildProgressEta(
  remainingMs: number | null,
  sampledAtMs: number,
  previous: EtaSample | null,
): EtaSample | null {
  if (remainingMs === null || !Number.isFinite(remainingMs) || remainingMs < 0) return null;
  if (previous === null || remainingMs === 0) return { remainingMs, sampledAtMs };
  const elapsedMs = Math.max(0, sampledAtMs - previous.sampledAtMs);
  const projectedMs = Math.max(0, previous.remainingMs - elapsedMs);
  return { remainingMs: projectedMs * 0.65 + remainingMs * 0.35, sampledAtMs };
}

export const DEFAULT_HEAVY_LOAD_MAX_CONCURRENT = 3;
export const HEAVY_LOAD_MAX_CONCURRENT_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

export type HeavyLoadReason = "high_effort" | "flagship_model" | "extended_thinking";

export interface HeavyLoadActiveItem {
  readonly ticketId?: string | undefined;
  readonly queueId: string;
  readonly threadId: string;
  readonly runId: string;
  readonly title: string;
  readonly model: string;
  readonly effort: string | null;
  readonly reason: HeavyLoadReason;
  readonly enqueuedAt?: string | undefined;
  readonly enqueuedAtMs?: number | undefined;
  readonly startedAt: string;
  readonly startedAtMs: number;
  readonly bypassed: boolean;
}

export interface HeavyLoadWaitingItem {
  readonly ticketId?: string | undefined;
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
  readonly active: ReadonlyArray<HeavyLoadActiveItem>;
  readonly queued: ReadonlyArray<HeavyLoadWaitingItem>;
  readonly updatedAt: string;
}

export const EMPTY_HEAVY_LOAD_QUEUE_SNAPSHOT: HeavyLoadQueueSnapshot = Object.freeze({
  version: 0,
  enabled: true,
  maxConcurrent: DEFAULT_HEAVY_LOAD_MAX_CONCURRENT,
  active: Object.freeze([]),
  queued: Object.freeze([]),
  updatedAt: "",
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function readNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function normalizeReason(value: unknown): HeavyLoadReason {
  if (value === "high_effort" || value === "flagship_model" || value === "extended_thinking") {
    return value;
  }
  return "flagship_model";
}

function parseActiveItem(raw: unknown): HeavyLoadActiveItem | null {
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

function parseWaitingItem(raw: unknown, fallbackPos: number): HeavyLoadWaitingItem | null {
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

export function parseHeavyLoadQueueSnapshot(raw: unknown): HeavyLoadQueueSnapshot | null {
  if (!isRecord(raw)) return null;
  if (!Array.isArray(raw.active) && !Array.isArray(raw.queued)) return null;
  const active = Array.isArray(raw.active)
    ? raw.active
        .map(parseActiveItem)
        .filter((entry): entry is HeavyLoadActiveItem => entry !== null)
    : [];
  const queued = Array.isArray(raw.queued)
    ? raw.queued
        .map((entry, index) => parseWaitingItem(entry, index + 1))
        .filter((entry): entry is HeavyLoadWaitingItem => entry !== null)
    : [];
  return {
    version: Math.max(0, Math.trunc(readNumber(raw.version, 0))),
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : true,
    maxConcurrent: Math.max(
      1,
      Math.min(8, Math.trunc(readNumber(raw.maxConcurrent, DEFAULT_HEAVY_LOAD_MAX_CONCURRENT))),
    ),
    active,
    queued,
    updatedAt: readString(raw.updatedAt),
  };
}

export type ThoughtTranslatorMode = "off" | "machine" | "llm";
export type ThoughtTranslatorView = "immersive" | "bilingual";
export type ThoughtTranslationKind = "thought" | "title";

export interface ThoughtTranslatorConfig {
  readonly mode: ThoughtTranslatorMode;
  readonly view: ThoughtTranslatorView;
  readonly translateTitles: boolean;
  readonly targetLang: string;
  readonly baseUrl: string;
  readonly model: string;
}

export const DEFAULT_THOUGHT_TRANSLATOR_CONFIG: ThoughtTranslatorConfig = Object.freeze({
  mode: "machine",
  view: "immersive",
  translateTitles: false,
  targetLang: "zh-CN",
  baseUrl: "http://127.0.0.1:11434/v1",
  model: "",
});

export function parseBuildProgressSnapshot(value: unknown): BuildProgressSnapshot | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const rawJobs = Array.isArray(record.jobs)
    ? (record.jobs as readonly BuildProgressJob[])
    : Array.isArray(record.builds)
      ? (record.builds as readonly BuildProgressJob[])
      : null;
  if (
    !rawJobs ||
    typeof record.serverNowMs !== "number" ||
    !Number.isFinite(record.serverNowMs) ||
    typeof record.updatedAt !== "string"
  ) {
    return null;
  }
  const historyAvgDurationMs =
    typeof record.historyAvgDurationMs === "object" && record.historyAvgDurationMs !== null
      ? (record.historyAvgDurationMs as Readonly<Record<string, number>>)
      : {};
  const history = Array.isArray(record.history)
    ? (record.history as readonly BuildProgressJob[]).slice(0, MAX_BUILD_HISTORY_ITEMS)
    : [];
  return {
    jobs: rawJobs,
    history,
    historyAvgDurationMs,
    serverNowMs: record.serverNowMs,
    updatedAt: record.updatedAt,
  };
}

export const CUSTOM_EVENT_TOPICS = [
  "file-transfer",
  "build-progress",
  "peer-dispatch",
  "system-metrics",
  "group-rooms",
  "bots",
  "mail-butler",
  "personal-sync",
] as const;
export type CustomEventTopic = (typeof CUSTOM_EVENT_TOPICS)[number];

export interface CustomEventMessage<Topic extends string = CustomEventTopic> {
  readonly topic: Topic;
  readonly kind: "snapshot" | "update";
  readonly payload: unknown;
  readonly timestamp: number;
}

export function parseCustomEventMessage(event: string, data: string): CustomEventMessage | null {
  const topic = CUSTOM_EVENT_TOPICS.find((candidate) => candidate === event);
  return topic ? parseCustomEventEnvelope(topic, data) : null;
}

export function parseCustomEventEnvelope<Topic extends string>(
  topic: Topic,
  data: string,
): CustomEventMessage<Topic> | null {
  let record: unknown;
  try {
    record = JSON.parse(data);
  } catch {
    return null;
  }
  if (
    !isRecord(record) ||
    record.topic !== topic ||
    (record.kind !== "snapshot" && record.kind !== "update") ||
    !Object.hasOwn(record, "payload") ||
    typeof record.timestamp !== "number" ||
    !Number.isFinite(record.timestamp)
  )
    return null;
  return { topic, kind: record.kind, timestamp: record.timestamp, payload: record.payload };
}
