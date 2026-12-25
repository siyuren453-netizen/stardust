// @effect-diagnostics nodeBuiltinImport:off - Heavy-load queue config persistence requires Node filesystem, crypto, and path APIs.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type { ModelSelection, RunId, ThreadId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Scope from "effect/Scope";

import * as ServerConfig from "../config.ts";

export const DEFAULT_MAX_HEAVY_CONCURRENT = 3;
export const MIN_HEAVY_CONCURRENT = 1;
export const MAX_HEAVY_CONCURRENT = 8;
const HEAVY_LOAD_CONFIG_FILE_NAME = "heavy-load-queue.json";
const DEFAULT_HEAVY_SLOT_TTL_MS = 30 * 60 * 1_000;

export class HeavyLoadQueueConfigValidationError extends Schema.TaggedError<HeavyLoadQueueConfigValidationError>()(
  "HeavyLoadQueueConfigValidationError",
  {
    message: Schema.String,
  },
) {}

class HeavyLoadQueuePersistenceError extends Schema.TaggedError<HeavyLoadQueuePersistenceError>()(
  "HeavyLoadQueuePersistenceError",
  { cause: Schema.Defect() },
) {}

export interface HeavyLoadQueueConfig {
  readonly enabled: boolean;
  readonly maxConcurrent: number;
}

export interface HeavyLoadQueueConfigUpdateInput {
  readonly enabled?: boolean | undefined;
  readonly maxConcurrent?: number | undefined;
}

export type HeavyLoadReason = "high_effort" | "flagship_model" | "extended_thinking";

export interface ClassifyHeavyLoadRunInput {
  readonly modelSelection: Pick<ModelSelection, "model"> & {
    readonly provider?: string | undefined;
    readonly instanceId?: string | undefined;
    readonly options?:
      | ReadonlyArray<{ readonly id: string; readonly value: string | boolean }>
      | undefined;
  };
}

export interface HeavyLoadClassification {
  readonly isHeavy: boolean;
  readonly reason: HeavyLoadReason | null;
  readonly effort: string | null;
  readonly model: string;
}

export interface HeavyLoadQueueActiveItem {
  readonly ticketId: string;
  readonly queueId: string;
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly title: string;
  readonly model: string;
  readonly effort: string | null;
  readonly reason: HeavyLoadReason;
  readonly enqueuedAt: string;
  readonly enqueuedAtMs: number;
  readonly startedAt: string;
  readonly startedAtMs: number;
  readonly bypassed: boolean;
}

export interface HeavyLoadQueueWaitingItem {
  readonly ticketId: string;
  readonly queueId: string;
  readonly threadId: ThreadId;
  readonly runId: RunId;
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
  readonly active: ReadonlyArray<HeavyLoadQueueActiveItem>;
  readonly queued: ReadonlyArray<HeavyLoadQueueWaitingItem>;
  readonly updatedAt: string;
}

export interface HeavyLoadAcquireInput {
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly title: string;
  readonly modelSelection: ClassifyHeavyLoadRunInput["modelSelection"];
  readonly ancestorThreadIds?: ReadonlyArray<ThreadId> | undefined;
  readonly watchAbort?: Effect.Effect<void> | undefined;
}

export type HeavyLoadAcquireResult =
  | {
      readonly status: "bypassed";
      readonly ticketId: null;
      readonly classification: HeavyLoadClassification;
    }
  | {
      readonly status: "acquired";
      readonly ticketId: string;
      readonly bypassed: boolean;
      readonly classification: HeavyLoadClassification;
    }
  | {
      readonly status: "cancelled";
      readonly ticketId: null;
      readonly classification: HeavyLoadClassification;
    };

export interface HeavyLoadTargetSelector {
  readonly ticketId?: string | undefined;
  readonly queueId?: string | undefined;
  readonly threadId?: ThreadId | string | undefined;
}

export interface HeavyLoadReleaseSelector {
  readonly ticketId?: string | undefined;
  readonly queueId?: string | undefined;
  readonly runId?: RunId | string | undefined;
  readonly threadId?: ThreadId | string | undefined;
}

export interface HeavyLoadPrioritizeResult {
  readonly found: boolean;
  readonly ticketId?: string | undefined;
  readonly queueId?: string | undefined;
  readonly threadId?: ThreadId | undefined;
  readonly snapshot: HeavyLoadQueueSnapshot;
}

export interface HeavyLoadCancelResult {
  readonly cancelledCount: number;
  readonly snapshot: HeavyLoadQueueSnapshot;
}

export interface MakeHeavyLoadQueueServiceOptions {
  readonly enabled?: boolean | undefined;
  readonly maxConcurrent?: number | undefined;
  readonly slotTtlMs?: number | undefined;
  readonly leaseTtlMs?: number | undefined;
  readonly stateDir?: string | undefined;
}

const EFFORT_OPTION_ID_RE =
  /^(?:reasoning[_-]?effort|effort|thinking[_-]?level|thought[_-]?level|reasoning)$/i;
const EXTENDED_THINKING_OPTION_ID_RE =
  /^(?:extended[_-]?thinking|thinking|thinking[_-]?budget|reasoning[_-]?budget|budget[_-]?tokens)$/i;

const HIGH_EFFORT_VALUES: ReadonlySet<string> = new Set([
  "high",
  "xhigh",
  "extra",
  "extra_high",
  "max",
  "maximum",
  "medium_high",
  "very_high",
  "deep",
]);

const LOW_EFFORT_VALUES: ReadonlySet<string> = new Set([
  "none",
  "off",
  "minimal",
  "low",
  "fast",
  "instant",
  "quick",
  "disabled",
  "false",
]);

const MOCK_OR_REPLAY_MODEL_RE = /(?:^|[-_/.:])(replay|mock|test-model)(?:$|[-_/.:])/i;
const LIGHTWEIGHT_MODEL_RE =
  /(?:^|[-_/.:])(haiku|mini|nano|flash|lite|fast|instant|small|spark)(?:$|[-_/.:\d])/i;
const GPT_6_2_SOL_MODEL_RE = /(?:^|[-_/.:])gpt[-_.]?6[._-]2[-_.]?sol(?:$|[-_/.:\d])/i;
const FLAGSHIP_MODEL_RE =
  /(?:^|[-_/.:])(opus|astra|o1|o3|pro)(?:$|[-_/.:\d])|(?:^|[-_/.:])gpt[-_.]?[56](?:[._-]\d+)?(?:$|[-_/.:])/i;

const EXTENDED_THINKING_MIN_BUDGET_TOKENS = 8_000;

function normalizeOptionValue(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/gu, "_");
}

export function parseMaxHeavyConcurrent(rawValue?: string | undefined): number {
  if (rawValue === undefined) {
    return DEFAULT_MAX_HEAVY_CONCURRENT;
  }
  const trimmed = rawValue.trim();
  if (trimmed.length === 0 || !/^\d+$/u.test(trimmed)) {
    return DEFAULT_MAX_HEAVY_CONCURRENT;
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_MAX_HEAVY_CONCURRENT;
  }
  return Math.max(MIN_HEAVY_CONCURRENT, Math.min(MAX_HEAVY_CONCURRENT, parsed));
}

const ANTIGRAVITY_INSTANCE_ID_RE = /^(?:provider-instance:)?antigravity(?:$|[-_.:])/i;

function isAntigravitySelection(
  modelSelection: ClassifyHeavyLoadRunInput["modelSelection"],
): boolean {
  const provider = modelSelection.provider?.trim().toLowerCase();
  if (provider === "antigravity") {
    return true;
  }
  const instanceId = modelSelection.instanceId?.trim();
  return instanceId !== undefined && ANTIGRAVITY_INSTANCE_ID_RE.test(instanceId);
}

export function classifyHeavyLoadRun(input: ClassifyHeavyLoadRunInput): HeavyLoadClassification {
  const model = input.modelSelection.model.trim();
  const options = input.modelSelection.options ?? [];

  if (
    isAntigravitySelection(input.modelSelection) ||
    model.length === 0 ||
    MOCK_OR_REPLAY_MODEL_RE.test(model)
  ) {
    return { isHeavy: false, reason: null, effort: null, model };
  }

  let effort: string | null = null;
  let normalizedEffort: string | null = null;
  let hasExtendedThinking = false;

  for (const option of options) {
    const id = option.id.trim();
    if (EFFORT_OPTION_ID_RE.test(id) && typeof option.value === "string") {
      const trimmedValue = option.value.trim();
      if (trimmedValue.length > 0) {
        effort = trimmedValue;
        normalizedEffort = normalizeOptionValue(trimmedValue);
      }
    }
    if (EXTENDED_THINKING_OPTION_ID_RE.test(id)) {
      if (option.value === true) {
        hasExtendedThinking = true;
      } else if (typeof option.value === "string") {
        const normalized = normalizeOptionValue(option.value);
        const numericBudget = Number.parseInt(normalized, 10);
        if (
          normalized === "enabled" ||
          normalized === "on" ||
          normalized === "true" ||
          normalized === "high" ||
          normalized === "max" ||
          (Number.isFinite(numericBudget) && numericBudget >= EXTENDED_THINKING_MIN_BUDGET_TOKENS)
        ) {
          hasExtendedThinking = true;
        }
      }
    }
  }

  if (normalizedEffort !== null && HIGH_EFFORT_VALUES.has(normalizedEffort)) {
    return { isHeavy: true, reason: "high_effort", effort, model };
  }

  if (hasExtendedThinking) {
    return { isHeavy: true, reason: "extended_thinking", effort, model };
  }

  if (normalizedEffort !== null && LOW_EFFORT_VALUES.has(normalizedEffort)) {
    return { isHeavy: false, reason: null, effort, model };
  }

  if (LIGHTWEIGHT_MODEL_RE.test(model) || GPT_6_2_SOL_MODEL_RE.test(model)) {
    return { isHeavy: false, reason: null, effort, model };
  }

  if (FLAGSHIP_MODEL_RE.test(model)) {
    return { isHeavy: true, reason: "flagship_model", effort, model };
  }

  return { isHeavy: false, reason: null, effort, model };
}

type QueueWaitOutcome =
  | { readonly status: "acquired"; readonly ticketId: string; readonly bypassed: boolean }
  | { readonly status: "cancelled" };

interface ActiveSlotRecord {
  readonly provider: string;
  readonly queueId: string;
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly title: string;
  readonly model: string;
  readonly effort: string | null;
  readonly reason: HeavyLoadReason;
  readonly enqueuedAtMs: number;
  readonly startedAtMs: number;
  expiresAtMs: number;
  readonly bypassed: boolean;
  readonly ancestorBypassed: boolean;
  leaseGeneration: number;
  ttlFiber: Fiber.Fiber<void> | null;
}

interface QueuedEntryRecord {
  readonly provider: string;
  readonly queueId: string;
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly title: string;
  readonly model: string;
  readonly effort: string | null;
  readonly reason: HeavyLoadReason;
  readonly enqueuedAtMs: number;
  readonly deferred: Deferred.Deferred<QueueWaitOutcome>;
}

export class HeavyLoadQueueService extends Context.Service<
  HeavyLoadQueueService,
  {
    readonly acquire: (
      input: HeavyLoadAcquireInput,
    ) => Effect.Effect<HeavyLoadAcquireResult, never>;
    readonly heartbeat: (selector: HeavyLoadReleaseSelector) => Effect.Effect<boolean, never>;
    readonly release: (selector: HeavyLoadReleaseSelector) => Effect.Effect<boolean, never>;
    readonly prioritize: (
      selector: HeavyLoadTargetSelector,
    ) => Effect.Effect<HeavyLoadPrioritizeResult, never>;
    readonly cancel: (
      selector: HeavyLoadTargetSelector,
    ) => Effect.Effect<HeavyLoadCancelResult, never>;
    readonly getConfig: Effect.Effect<HeavyLoadQueueConfig, never>;
    readonly updateConfig: (
      input: HeavyLoadQueueConfigUpdateInput,
    ) => Effect.Effect<
      HeavyLoadQueueSnapshot,
      HeavyLoadQueueConfigValidationError | HeavyLoadQueuePersistenceError
    >;
    readonly getStatus: Effect.Effect<HeavyLoadQueueSnapshot, never>;
    readonly getStatusSync: () => HeavyLoadQueueSnapshot;
    readonly subscribe: (listener: (snapshot: HeavyLoadQueueSnapshot) => void) => () => void;
  }
>()("t3/custom/heavyLoadQueueService") {}

function formatIsoSafe(epochMs: number): string {
  return DateTime.formatIso(DateTime.makeUnsafe(epochMs));
}

function clampMaxConcurrent(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return parseMaxHeavyConcurrent(process.env.T3CODE_MAX_HEAVY_CONCURRENT);
  }
  return Math.max(MIN_HEAVY_CONCURRENT, Math.min(MAX_HEAVY_CONCURRENT, Math.trunc(value)));
}

function clampSlotTtlMs(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return DEFAULT_HEAVY_SLOT_TTL_MS;
  }
  return Math.max(1_000, Math.trunc(value));
}

async function writeJsonAtomically(filePath: string, payload: unknown): Promise<void> {
  const directory = NodePath.dirname(filePath);
  await NodeFSP.mkdir(directory, { recursive: true });
  const tempPath = `${filePath}.${NodeCrypto.randomBytes(6).toString("hex")}.tmp`;
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;
  try {
    await NodeFSP.writeFile(tempPath, serialized, { encoding: "utf8", mode: 0o600 });
    await NodeFSP.rename(tempPath, filePath);
  } finally {
    await NodeFSP.rm(tempPath, { force: true }).catch(() => undefined);
  }
}

async function loadStoredHeavyLoadQueueConfig(
  configPath: string,
): Promise<Partial<HeavyLoadQueueConfig> | null> {
  try {
    const raw = await NodeFSP.readFile(configPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const storedEnabled = typeof record.enabled === "boolean" ? record.enabled : undefined;
    const storedMaxConcurrent =
      typeof record.maxConcurrent === "number" && Number.isInteger(record.maxConcurrent)
        ? Math.max(MIN_HEAVY_CONCURRENT, Math.min(MAX_HEAVY_CONCURRENT, record.maxConcurrent))
        : undefined;
    if (storedEnabled === undefined && storedMaxConcurrent === undefined) {
      return null;
    }
    return {
      ...(storedEnabled === undefined ? {} : { enabled: storedEnabled }),
      ...(storedMaxConcurrent === undefined ? {} : { maxConcurrent: storedMaxConcurrent }),
    };
  } catch {
    return null;
  }
}

export const makeHeavyLoadQueueService = Effect.fn("HeavyLoadQueueService.make")(function* (
  options?: MakeHeavyLoadQueueServiceOptions,
): Effect.fn.Return<HeavyLoadQueueService["Service"], never, Scope.Scope> {
  const scope = yield* Effect.scope;
  const trimmedStateDir = options?.stateDir?.trim();
  const configPath =
    trimmedStateDir !== undefined && trimmedStateDir.length > 0
      ? NodePath.join(trimmedStateDir, HEAVY_LOAD_CONFIG_FILE_NAME)
      : null;
  const storedConfig =
    configPath === null
      ? null
      : yield* Effect.promise(() => loadStoredHeavyLoadQueueConfig(configPath));
  let enabled = storedConfig?.enabled ?? options?.enabled ?? true;
  let maxConcurrent = storedConfig?.maxConcurrent ?? clampMaxConcurrent(options?.maxConcurrent);
  const slotTtlMs = clampSlotTtlMs(options?.leaseTtlMs ?? options?.slotTtlMs);
  const configLock = yield* Semaphore.make(1);

  const activeById = new Map<string, ActiveSlotRecord>();
  const ancestorBypassedById = new Map<string, ActiveSlotRecord>();
  const queued: QueuedEntryRecord[] = [];
  const listeners = new Set<(snapshot: HeavyLoadQueueSnapshot) => void>();

  let version = 0;
  let sequence = 0;
  let lastUpdatedAtMs = yield* Clock.currentTimeMillis;

  const nextQueueId = () => {
    sequence += 1;
    return `hlq_${sequence}`;
  };

  const buildSnapshot = (nowMs: number): HeavyLoadQueueSnapshot => {
    const activeItems: HeavyLoadQueueActiveItem[] = [...activeById.values()]
      .toSorted((left, right) => left.startedAtMs - right.startedAtMs)
      .map((slot) => ({
        ticketId: slot.queueId,
        queueId: slot.queueId,
        threadId: slot.threadId,
        runId: slot.runId,
        title: slot.title,
        model: slot.model,
        effort: slot.effort,
        reason: slot.reason,
        enqueuedAt: formatIsoSafe(slot.enqueuedAtMs),
        enqueuedAtMs: slot.enqueuedAtMs,
        startedAt: formatIsoSafe(slot.startedAtMs),
        startedAtMs: slot.startedAtMs,
        bypassed: slot.bypassed,
      }));
    const queuedItems: HeavyLoadQueueWaitingItem[] = queued.map((entry, index) => ({
      ticketId: entry.queueId,
      queueId: entry.queueId,
      threadId: entry.threadId,
      runId: entry.runId,
      title: entry.title,
      model: entry.model,
      effort: entry.effort,
      reason: entry.reason,
      position: index + 1,
      enqueuedAt: formatIsoSafe(entry.enqueuedAtMs),
      enqueuedAtMs: entry.enqueuedAtMs,
      activeCountAhead: activeItems.length,
    }));
    return {
      version,
      enabled,
      maxConcurrent,
      active: activeItems,
      queued: queuedItems,
      updatedAt: formatIsoSafe(Math.max(lastUpdatedAtMs, nowMs)),
    };
  };

  const notifyListeners = (nowMs: number) => {
    version += 1;
    lastUpdatedAtMs = nowMs;
    if (listeners.size === 0) return;
    const snapshot = buildSnapshot(nowMs);
    for (const listener of Array.from(listeners)) {
      try {
        listener(snapshot);
      } catch {
        // Subscriber failures must never affect queue transitions.
      }
    }
  };

  const cancelTtlFiber = (slot: ActiveSlotRecord): Effect.Effect<void> => {
    const fiber = slot.ttlFiber;
    slot.ttlFiber = null;
    return fiber === null ? Effect.void : Fiber.interrupt(fiber).pipe(Effect.asVoid);
  };

  const armSlotTtl = (slot: ActiveSlotRecord, delayMs = slotTtlMs): Effect.Effect<void> =>
    Effect.suspend(() => {
      const generation = slot.leaseGeneration + 1;
      slot.leaseGeneration = generation;
      return Effect.sleep(Duration.millis(Math.max(1, delayMs))).pipe(
        Effect.andThen(
          Effect.gen(function* () {
            if (slot.leaseGeneration !== generation) {
              return;
            }
            const currentNowMs = yield* Clock.currentTimeMillis;
            if (currentNowMs < slot.expiresAtMs) {
              slot.ttlFiber = null;
              yield* armSlotTtl(slot, slot.expiresAtMs - currentNowMs);
              return;
            }
            slot.ttlFiber = null;
            yield* releaseInternal({ ticketId: slot.queueId });
          }),
        ),
        Effect.asVoid,
        Effect.forkIn(scope),
        Effect.tap((fiber) =>
          Effect.sync(() => {
            if (
              slot.leaseGeneration === generation &&
              (activeById.has(slot.queueId) || ancestorBypassedById.has(slot.queueId))
            ) {
              slot.ttlFiber = fiber;
            }
          }),
        ),
        Effect.asVoid,
      );
    });

  // Internal queue transition helpers share the enclosing service operation span.
  const releaseAllQueued = Effect.fnUntraced(function* (nowMs: number) {
    let promoted = false;
    while (queued.length > 0) {
      const next = queued.shift();
      if (next === undefined) break;
      const slot: ActiveSlotRecord = {
        provider: next.provider,
        queueId: next.queueId,
        threadId: next.threadId,
        runId: next.runId,
        title: next.title,
        model: next.model,
        effort: next.effort,
        reason: next.reason,
        enqueuedAtMs: next.enqueuedAtMs,
        startedAtMs: nowMs,
        expiresAtMs: nowMs + slotTtlMs,
        bypassed: true,
        ancestorBypassed: false,
        leaseGeneration: 0,
        ttlFiber: null,
      };
      activeById.set(slot.queueId, slot);
      yield* armSlotTtl(slot);
      const resolved = yield* Deferred.succeed(next.deferred, {
        status: "acquired",
        ticketId: slot.queueId,
        bypassed: true,
      });
      if (!resolved) {
        activeById.delete(slot.queueId);
        yield* cancelTtlFiber(slot);
        continue;
      }
      promoted = true;
    }
    return promoted;
  });

  const available = (provider: string) =>
    activeById.size < maxConcurrent &&
    [...activeById.values()].filter((slot) => slot.provider === provider).length <
      Math.max(1, maxConcurrent - 1);

  const promoteFromQueue = Effect.fnUntraced(function* (nowMs: number) {
    if (!enabled) {
      return yield* releaseAllQueued(nowMs);
    }
    let promoted = false;
    while (activeById.size < maxConcurrent && queued.length > 0) {
      const index = queued.findIndex((entry) => available(entry.provider));
      if (index < 0) break;
      const [next] = queued.splice(index, 1);
      if (next === undefined) break;
      const slot: ActiveSlotRecord = {
        provider: next.provider,
        queueId: next.queueId,
        threadId: next.threadId,
        runId: next.runId,
        title: next.title,
        model: next.model,
        effort: next.effort,
        reason: next.reason,
        enqueuedAtMs: next.enqueuedAtMs,
        startedAtMs: nowMs,
        expiresAtMs: nowMs + slotTtlMs,
        bypassed: false,
        ancestorBypassed: false,
        leaseGeneration: 0,
        ttlFiber: null,
      };
      activeById.set(slot.queueId, slot);
      yield* armSlotTtl(slot);
      const resolved = yield* Deferred.succeed(next.deferred, {
        status: "acquired",
        ticketId: slot.queueId,
        bypassed: false,
      });
      if (!resolved) {
        activeById.delete(slot.queueId);
        yield* cancelTtlFiber(slot);
        continue;
      }
      promoted = true;
    }
    return promoted;
  });

  const sweepExpired = Effect.fnUntraced(function* (nowMs: number) {
    const expired: ActiveSlotRecord[] = [];
    for (const [id, slot] of activeById) {
      if (nowMs >= slot.expiresAtMs) {
        activeById.delete(id);
        expired.push(slot);
      }
    }
    for (const [id, slot] of ancestorBypassedById) {
      if (nowMs >= slot.expiresAtMs) {
        ancestorBypassedById.delete(id);
        expired.push(slot);
      }
    }
    if (expired.length === 0) return false;
    for (const slot of expired) {
      yield* cancelTtlFiber(slot);
    }
    yield* promoteFromQueue(nowMs);
    notifyListeners(nowMs);
    return true;
  });

  const hasActiveAncestor = (
    threadId: ThreadId,
    ancestorThreadIds: ReadonlyArray<ThreadId> | undefined,
  ): boolean => {
    if (!ancestorThreadIds || ancestorThreadIds.length === 0) return false;
    const ancestors = new Set<string>();
    for (const id of ancestorThreadIds) {
      if (id && id !== threadId) {
        ancestors.add(String(id));
      }
    }
    if (ancestors.size === 0) return false;
    for (const slot of activeById.values()) {
      if (ancestors.has(String(slot.threadId))) return true;
    }
    for (const slot of ancestorBypassedById.values()) {
      if (ancestors.has(String(slot.threadId))) return true;
    }
    return false;
  };

  const findExistingActiveByRun = (runId: RunId): ActiveSlotRecord | undefined => {
    for (const slot of activeById.values()) {
      if (slot.runId === runId) return slot;
    }
    for (const slot of ancestorBypassedById.values()) {
      if (slot.runId === runId) return slot;
    }
    return undefined;
  };

  const matchesReleaseSelector = (
    slot: ActiveSlotRecord,
    selector: HeavyLoadReleaseSelector,
  ): boolean => {
    const ticketId =
      selector.ticketId !== undefined && selector.ticketId.trim().length > 0
        ? selector.ticketId.trim()
        : selector.queueId !== undefined && selector.queueId.trim().length > 0
          ? selector.queueId.trim()
          : undefined;
    if (ticketId !== undefined) {
      return slot.queueId === ticketId;
    }
    if (selector.runId !== undefined) {
      return String(slot.runId) === String(selector.runId);
    }
    if (selector.threadId !== undefined) {
      return String(slot.threadId) === String(selector.threadId);
    }
    return false;
  };

  const heartbeat = Effect.fn("HeavyLoadQueueService.heartbeat")(function* (
    selector: HeavyLoadReleaseSelector,
  ): Effect.fn.Return<boolean, never> {
    const nowMs = yield* Clock.currentTimeMillis;
    yield* sweepExpired(nowMs);
    const matched: ActiveSlotRecord[] = [];
    for (const slot of activeById.values()) {
      if (matchesReleaseSelector(slot, selector)) {
        matched.push(slot);
      }
    }
    for (const slot of ancestorBypassedById.values()) {
      if (matchesReleaseSelector(slot, selector)) {
        matched.push(slot);
      }
    }
    if (matched.length === 0) {
      return false;
    }
    for (const slot of matched) {
      slot.expiresAtMs = nowMs + slotTtlMs;
      yield* cancelTtlFiber(slot);
      yield* armSlotTtl(slot);
    }
    return true;
  });

  const releaseInternal = Effect.fn("HeavyLoadQueueService.release")(function* (
    selector: HeavyLoadReleaseSelector,
  ) {
    const nowMs = yield* Clock.currentTimeMillis;
    const removed: ActiveSlotRecord[] = [];
    for (const [id, slot] of activeById) {
      if (matchesReleaseSelector(slot, selector)) {
        activeById.delete(id);
        removed.push(slot);
      }
    }
    for (const [id, slot] of ancestorBypassedById) {
      if (matchesReleaseSelector(slot, selector)) {
        ancestorBypassedById.delete(id);
        removed.push(slot);
      }
    }
    if (removed.length === 0) {
      return false;
    }
    for (const slot of removed) {
      yield* cancelTtlFiber(slot);
    }
    yield* promoteFromQueue(nowMs);
    notifyListeners(nowMs);
    return true;
  });

  const removeQueuedEntry = (queueId: string): QueuedEntryRecord | null => {
    const index = queued.findIndex((entry) => entry.queueId === queueId);
    if (index === -1) return null;
    const [removed] = queued.splice(index, 1);
    return removed ?? null;
  };

  const acquire = Effect.fn("HeavyLoadQueueService.acquire")(function* (
    input: HeavyLoadAcquireInput,
  ): Effect.fn.Return<HeavyLoadAcquireResult, never> {
    const nowMs = yield* Clock.currentTimeMillis;
    yield* sweepExpired(nowMs);

    const classification = classifyHeavyLoadRun({ modelSelection: input.modelSelection });
    if (!classification.isHeavy || classification.reason === null) {
      return { status: "bypassed", ticketId: null, classification };
    }
    const reason = classification.reason;
    const provider = input.modelSelection.instanceId ?? input.modelSelection.provider ?? "default";

    const existing = findExistingActiveByRun(input.runId);
    if (existing !== undefined) {
      return {
        status: "acquired",
        ticketId: existing.queueId,
        bypassed: existing.bypassed,
        classification,
      };
    }

    if (hasActiveAncestor(input.threadId, input.ancestorThreadIds)) {
      const ticketId = nextQueueId();
      const slot: ActiveSlotRecord = {
        provider,
        queueId: ticketId,
        threadId: input.threadId,
        runId: input.runId,
        title: input.title,
        model: classification.model,
        effort: classification.effort,
        reason,
        enqueuedAtMs: nowMs,
        startedAtMs: nowMs,
        expiresAtMs: nowMs + slotTtlMs,
        bypassed: true,
        ancestorBypassed: true,
        leaseGeneration: 0,
        ttlFiber: null,
      };
      ancestorBypassedById.set(ticketId, slot);
      yield* armSlotTtl(slot);
      return { status: "acquired", ticketId, bypassed: true, classification };
    }

    if (!enabled) {
      const ticketId = nextQueueId();
      const slot: ActiveSlotRecord = {
        provider,
        queueId: ticketId,
        threadId: input.threadId,
        runId: input.runId,
        title: input.title,
        model: classification.model,
        effort: classification.effort,
        reason,
        enqueuedAtMs: nowMs,
        startedAtMs: nowMs,
        expiresAtMs: nowMs + slotTtlMs,
        bypassed: true,
        ancestorBypassed: false,
        leaseGeneration: 0,
        ttlFiber: null,
      };
      activeById.set(ticketId, slot);
      yield* armSlotTtl(slot);
      notifyListeners(nowMs);
      return { status: "acquired", ticketId, bypassed: true, classification };
    }

    if (available(provider) && !queued.some((entry) => available(entry.provider))) {
      const ticketId = nextQueueId();
      const slot: ActiveSlotRecord = {
        provider,
        queueId: ticketId,
        threadId: input.threadId,
        runId: input.runId,
        title: input.title,
        model: classification.model,
        effort: classification.effort,
        reason,
        enqueuedAtMs: nowMs,
        startedAtMs: nowMs,
        expiresAtMs: nowMs + slotTtlMs,
        bypassed: false,
        ancestorBypassed: false,
        leaseGeneration: 0,
        ttlFiber: null,
      };
      activeById.set(ticketId, slot);
      yield* armSlotTtl(slot);
      notifyListeners(nowMs);
      return { status: "acquired", ticketId, bypassed: false, classification };
    }

    const deferred = yield* Deferred.make<QueueWaitOutcome>();
    const entry: QueuedEntryRecord = {
      provider,
      queueId: nextQueueId(),
      threadId: input.threadId,
      runId: input.runId,
      title: input.title,
      model: classification.model,
      effort: classification.effort,
      reason,
      enqueuedAtMs: nowMs,
      deferred,
    };
    queued.push(entry);
    notifyListeners(nowMs);

    const cleanupIfStillPendingOrGranted = Effect.gen(function* () {
      const removed = removeQueuedEntry(entry.queueId);
      if (removed !== null) {
        yield* Deferred.succeed(removed.deferred, { status: "cancelled" });
        const cleanupNowMs = yield* Clock.currentTimeMillis;
        notifyListeners(cleanupNowMs);
        return;
      }
      yield* releaseInternal({ ticketId: entry.queueId });
    });

    const waitEffect: Effect.Effect<QueueWaitOutcome | { readonly status: "aborted" }> =
      input.watchAbort === undefined
        ? Deferred.await(entry.deferred)
        : Effect.raceFirst(
            Deferred.await(entry.deferred),
            input.watchAbort.pipe(Effect.as({ status: "aborted" as const })),
          );

    const outcome = yield* waitEffect.pipe(
      Effect.onInterrupt(() => cleanupIfStillPendingOrGranted),
    );

    if (outcome.status === "aborted") {
      yield* cleanupIfStillPendingOrGranted;
      return { status: "cancelled", ticketId: null, classification };
    }
    if (outcome.status === "cancelled") {
      return { status: "cancelled", ticketId: null, classification };
    }
    return {
      status: "acquired",
      ticketId: outcome.ticketId,
      bypassed: outcome.bypassed,
      classification,
    };
  });

  const matchesTarget = (entry: QueuedEntryRecord, selector: HeavyLoadTargetSelector): boolean => {
    const targetId =
      selector.ticketId !== undefined && selector.ticketId.trim().length > 0
        ? selector.ticketId.trim()
        : selector.queueId !== undefined && selector.queueId.trim().length > 0
          ? selector.queueId.trim()
          : undefined;
    if (targetId !== undefined) {
      return entry.queueId === targetId;
    }
    if (selector.threadId !== undefined && String(selector.threadId).trim().length > 0) {
      return String(entry.threadId) === String(selector.threadId).trim();
    }
    return false;
  };

  const prioritize = Effect.fn("HeavyLoadQueueService.prioritize")(function* (
    selector: HeavyLoadTargetSelector,
  ): Effect.fn.Return<HeavyLoadPrioritizeResult, never> {
    const nowMs = yield* Clock.currentTimeMillis;
    yield* sweepExpired(nowMs);

    const index = queued.findIndex((entry) => matchesTarget(entry, selector));
    if (index === -1) {
      return { found: false, snapshot: buildSnapshot(nowMs) };
    }
    const [entry] = queued.splice(index, 1);
    if (entry === undefined) {
      return { found: false, snapshot: buildSnapshot(nowMs) };
    }

    const slot: ActiveSlotRecord = {
      provider: entry.provider,
      queueId: entry.queueId,
      threadId: entry.threadId,
      runId: entry.runId,
      title: entry.title,
      model: entry.model,
      effort: entry.effort,
      reason: entry.reason,
      enqueuedAtMs: entry.enqueuedAtMs,
      startedAtMs: nowMs,
      expiresAtMs: nowMs + slotTtlMs,
      bypassed: true,
      ancestorBypassed: false,
      leaseGeneration: 0,
      ttlFiber: null,
    };
    activeById.set(slot.queueId, slot);
    yield* armSlotTtl(slot);
    const resolved = yield* Deferred.succeed(entry.deferred, {
      status: "acquired",
      ticketId: slot.queueId,
      bypassed: true,
    });
    if (!resolved) {
      activeById.delete(slot.queueId);
      yield* cancelTtlFiber(slot);
      return { found: false, snapshot: buildSnapshot(nowMs) };
    }
    notifyListeners(nowMs);
    return {
      found: true,
      ticketId: entry.queueId,
      queueId: entry.queueId,
      threadId: entry.threadId,
      snapshot: buildSnapshot(nowMs),
    };
  });

  const cancel = Effect.fn("HeavyLoadQueueService.cancel")(function* (
    selector: HeavyLoadTargetSelector,
  ): Effect.fn.Return<HeavyLoadCancelResult, never> {
    const nowMs = yield* Clock.currentTimeMillis;
    yield* sweepExpired(nowMs);

    const cancelled: QueuedEntryRecord[] = [];
    for (let index = queued.length - 1; index >= 0; index -= 1) {
      const entry = queued[index];
      if (entry !== undefined && matchesTarget(entry, selector)) {
        queued.splice(index, 1);
        cancelled.push(entry);
      }
    }
    if (cancelled.length === 0) {
      return { cancelledCount: 0, snapshot: buildSnapshot(nowMs) };
    }
    for (const entry of cancelled) {
      yield* Deferred.succeed(entry.deferred, { status: "cancelled" });
    }
    notifyListeners(nowMs);
    return {
      cancelledCount: cancelled.length,
      snapshot: buildSnapshot(nowMs),
    };
  });

  const getConfig = Effect.sync((): HeavyLoadQueueConfig => ({
    enabled,
    maxConcurrent,
  }));

  const updateConfig = Effect.fn("HeavyLoadQueueService.updateConfig")(
    function* (
      input: HeavyLoadQueueConfigUpdateInput,
    ): Effect.fn.Return<
      HeavyLoadQueueSnapshot,
      HeavyLoadQueueConfigValidationError | HeavyLoadQueuePersistenceError
    > {
      if (input.enabled === undefined && input.maxConcurrent === undefined) {
        return yield* new HeavyLoadQueueConfigValidationError({
          message: "请至少提供 enabled 或 maxConcurrent 之一。",
        });
      }
      if (input.enabled !== undefined && typeof input.enabled !== "boolean") {
        return yield* new HeavyLoadQueueConfigValidationError({
          message: "enabled 必须为布尔值。",
        });
      }
      if (
        input.maxConcurrent !== undefined &&
        (typeof input.maxConcurrent !== "number" ||
          !Number.isInteger(input.maxConcurrent) ||
          input.maxConcurrent < MIN_HEAVY_CONCURRENT ||
          input.maxConcurrent > MAX_HEAVY_CONCURRENT)
      ) {
        return yield* new HeavyLoadQueueConfigValidationError({
          message: `maxConcurrent 必须为 ${MIN_HEAVY_CONCURRENT}～${MAX_HEAVY_CONCURRENT} 之间的整数。`,
        });
      }

      const nextEnabled = input.enabled ?? enabled;
      const nextMaxConcurrent = input.maxConcurrent ?? maxConcurrent;
      if (configPath !== null) {
        yield* Effect.tryPromise({
          try: () =>
            writeJsonAtomically(configPath, {
              enabled: nextEnabled,
              maxConcurrent: nextMaxConcurrent,
            }),
          catch: (cause) => new HeavyLoadQueuePersistenceError({ cause }),
        });
      }
      enabled = nextEnabled;
      maxConcurrent = nextMaxConcurrent;

      const nowMs = yield* Clock.currentTimeMillis;
      yield* sweepExpired(nowMs);
      if (!enabled) {
        yield* releaseAllQueued(nowMs);
      } else {
        yield* promoteFromQueue(nowMs);
      }
      notifyListeners(nowMs);
      return buildSnapshot(nowMs);
    },
    Effect.uninterruptible,
    configLock.withPermit,
  );

  const getStatus = Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    yield* sweepExpired(nowMs);
    return buildSnapshot(nowMs);
  }).pipe(Effect.withSpan("HeavyLoadQueueService.getStatus"));

  const getStatusSync = (): HeavyLoadQueueSnapshot => buildSnapshot(lastUpdatedAtMs);

  const subscribe = (listener: (snapshot: HeavyLoadQueueSnapshot) => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  return HeavyLoadQueueService.of({
    acquire,
    heartbeat,
    release: releaseInternal,
    prioritize,
    cancel,
    getConfig,
    updateConfig,
    getStatus,
    getStatusSync,
    subscribe,
  });
});

export const layer: Layer.Layer<HeavyLoadQueueService> = Layer.effect(
  HeavyLoadQueueService,
  Effect.gen(function* () {
    const configOption = yield* Effect.serviceOption(ServerConfig.ServerConfig);
    const stateDir = Option.isSome(configOption) ? configOption.value.stateDir : undefined;
    return yield* makeHeavyLoadQueueService(stateDir === undefined ? undefined : { stateDir });
  }),
);
