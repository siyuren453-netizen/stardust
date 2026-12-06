// @effect-diagnostics nodeBuiltinImport:off - Content-hash translation cache requires node:crypto.
import * as NodeCrypto from "node:crypto";

import type {
  ThoughtTranslateKind,
  ThoughtTranslateMode,
  UpstreamCallResult,
} from "./thoughtTranslateUpstream.ts";

interface GateWaiter {
  readonly tryAcquire: () => boolean;
}

class ConcurrencyGate {
  private active = 0;
  private readonly waiters: GateWaiter[] = [];
  private readonly maxConcurrency: number;
  private readonly maxQueue: number;

  constructor(maxConcurrency: number, maxQueue: number) {
    this.maxConcurrency = maxConcurrency;
    this.maxQueue = maxQueue;
  }

  private releaseSlot(): void {
    while (this.waiters.length > 0) {
      const next = this.waiters.shift()!;
      if (next.tryAcquire()) {
        return;
      }
    }
    this.active -= 1;
  }

  async run<T>(
    task: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly reason: "queue_full" | "aborted" }
  > {
    if (signal?.aborted) {
      return { ok: false, reason: "aborted" };
    }

    if (this.active < this.maxConcurrency) {
      this.active += 1;
    } else {
      if (this.waiters.length >= this.maxQueue) {
        return { ok: false, reason: "queue_full" };
      }
      const acquired = await new Promise<boolean>((resolve) => {
        let settled = false;
        const cleanup = () => {
          signal?.removeEventListener("abort", onAbort);
        };
        const waiter: GateWaiter = {
          tryAcquire: () => {
            if (settled || signal?.aborted) {
              return false;
            }
            settled = true;
            cleanup();
            resolve(true);
            return true;
          },
        };
        const onAbort = () => {
          if (settled) return;
          settled = true;
          cleanup();
          const index = this.waiters.indexOf(waiter);
          if (index !== -1) {
            this.waiters.splice(index, 1);
          }
          resolve(false);
        };
        this.waiters.push(waiter);
        signal?.addEventListener("abort", onAbort, { once: true });
      });
      if (!acquired) {
        return { ok: false, reason: "aborted" };
      }
    }

    try {
      if (signal?.aborted) {
        return { ok: false, reason: "aborted" };
      }
      const value = await task();
      return { ok: true, value };
    } finally {
      this.releaseSlot();
    }
  }
}

interface TranslationCacheEntry {
  readonly translatedText: string;
  readonly expiresAtMs: number;
}

class TranslationLruCache {
  private readonly entries = new Map<string, TranslationCacheEntry>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(maxEntries: number, ttlMs: number) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
  }

  get(key: string, nowMs: number): string | undefined {
    if (this.maxEntries <= 0) return undefined;
    const entry = this.entries.get(key);
    if (entry === undefined) return undefined;
    if (entry.expiresAtMs <= nowMs) {
      this.entries.delete(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.translatedText;
  }

  delete(key: string): void {
    this.entries.delete(key);
  }

  set(key: string, translatedText: string, nowMs: number): void {
    if (this.maxEntries <= 0) return;
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    this.entries.set(key, {
      translatedText,
      expiresAtMs: nowMs + this.ttlMs,
    });
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
  }
}

type GatedTranslationResult =
  | { readonly ok: true; readonly value: UpstreamCallResult }
  | { readonly ok: false; readonly reason: "queue_full" | "aborted" };

interface InFlightTranslationEntry {
  readonly controller: AbortController;
  waiterCount: number;
  readonly promise: Promise<GatedTranslationResult>;
}

export function buildTranslationKey(input: {
  readonly mode: ThoughtTranslateMode;
  readonly targetLang: string;
  readonly kind: ThoughtTranslateKind;
  readonly upstreamId: string;
  readonly text: string;
}): string {
  const normalizedText = input.text.replace(/\r\n/g, "\n").trim();
  const textHash = NodeCrypto.createHash("sha256").update(normalizedText, "utf8").digest("hex");
  return JSON.stringify([input.mode, input.targetLang, input.kind, input.upstreamId, textHash]);
}

async function awaitInFlightTranslation(
  inFlight: Map<string | symbol, InFlightTranslationEntry>,
  key: string | symbol,
  entry: InFlightTranslationEntry,
  callerSignal?: AbortSignal,
): Promise<GatedTranslationResult> {
  if (callerSignal?.aborted) {
    return { ok: false, reason: "aborted" };
  }

  entry.waiterCount += 1;

  return await new Promise<GatedTranslationResult>((resolve) => {
    let settled = false;
    const cleanup = () => {
      callerSignal?.removeEventListener("abort", onCallerAbort);
    };
    const onCallerAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      entry.waiterCount -= 1;
      if (entry.waiterCount <= 0) {
        if (inFlight.get(key) === entry) {
          inFlight.delete(key);
        }
        entry.controller.abort();
      }
      resolve({ ok: false, reason: "aborted" });
    };

    callerSignal?.addEventListener("abort", onCallerAbort, { once: true });

    void entry.promise.then((result) => {
      if (settled) return;
      settled = true;
      cleanup();
      entry.waiterCount = Math.max(0, entry.waiterCount - 1);
      resolve(result);
    });
  });
}

export function makeTranslationScheduler(options: {
  readonly maxConcurrency: number;
  readonly maxQueue: number;
  readonly cacheMaxEntries: number;
  readonly cacheTtlMs: number;
  readonly now: () => number;
}) {
  const { maxConcurrency, maxQueue, cacheMaxEntries, cacheTtlMs, now } = options;
  const gate = new ConcurrencyGate(maxConcurrency, maxQueue);
  const cache = new TranslationLruCache(cacheMaxEntries, cacheTtlMs);
  const inFlight = new Map<string | symbol, InFlightTranslationEntry>();

  const runDeduplicatedTranslate = (
    cacheKey: string | symbol,
    forceRetry: boolean,
    execute: (sharedSignal: AbortSignal) => Promise<UpstreamCallResult>,
    callerSignal?: AbortSignal,
  ): Promise<GatedTranslationResult> => {
    if (callerSignal?.aborted) {
      return Promise.resolve({ ok: false, reason: "aborted" });
    }
    let entry = forceRetry ? undefined : inFlight.get(cacheKey);
    if (entry === undefined) {
      const controller = new AbortController();
      const created: InFlightTranslationEntry = {
        controller,
        waiterCount: 0,
        promise: gate
          .run(() => execute(controller.signal), controller.signal)
          .then((result) => {
            if (
              typeof cacheKey === "string" &&
              inFlight.get(cacheKey) === created &&
              result.ok &&
              result.value.ok
            ) {
              cache.set(cacheKey, result.value.translatedText, now());
            }
            return result;
          })
          .catch((error: unknown): GatedTranslationResult => ({
            ok: true,
            value: {
              ok: false,
              status: 502,
              errorCode: "upstream_error",
              message: error instanceof Error ? error.message : "Translation request failed.",
            },
          }))
          .finally(() => {
            if (inFlight.get(cacheKey) === created) {
              inFlight.delete(cacheKey);
            }
          }),
      };
      inFlight.set(cacheKey, created);
      entry = created;
    }
    return awaitInFlightTranslation(inFlight, cacheKey, entry, callerSignal);
  };

  return { gate, cache, runDeduplicatedTranslate };
}
