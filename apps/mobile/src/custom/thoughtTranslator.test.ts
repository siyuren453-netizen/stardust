import { beforeEach, describe, expect, it, vi } from "@effect/vitest";

import { type CustomServerConnection } from "./customHttp";
import {
  DEFAULT_THOUGHT_TRANSLATOR_CONFIG,
  MAX_CONCURRENT_THOUGHT_TRANSLATIONS,
  THOUGHT_TRANSLATOR_STORAGE_FILE,
  __resetThoughtTranslatorStateForTests,
  clearThoughtTranslationCache,
  configureThoughtTranslatorStorage,
  flushThoughtTranslatorPersistence,
  getThoughtTranslationCacheSize,
  getThoughtTranslatorApiKey,
  getThoughtTranslatorConfigSnapshot,
  hydrateThoughtTranslatorConfig,
  parseThoughtTranslatorConfigJson,
  requestThoughtTranslation,
  serializeThoughtTranslatorConfig,
  setThoughtTranslatorApiKey,
  updateThoughtTranslatorConfig,
  type ThoughtTranslatorStorageAdapter,
} from "./thoughtTranslator";

const TEST_CONNECTION: CustomServerConnection = {
  httpBaseUrl: "https://glimmer.example.test/",
  bearerToken: "secret-token-123",
};

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("mobile thoughtTranslator persistence & cache behavior", () => {
  beforeEach(() => {
    __resetThoughtTranslatorStateForTests();
  });

  it("isolates host requests and keeps stream snapshots out of the completed cache", async () => {
    const otherConnection = { httpBaseUrl: "https://other.example.test" };
    const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
      const body = JSON.parse(String(init?.body));
      const host = new URL(String(url)).hostname;
      return makeJsonResponse({
        ok: true,
        translatedText: body.isStreaming ? `${host} snapshot` : host,
      });
    });
    const input = { text: "Identical thought across hosts", fetchImpl };
    const first = { ...input, connection: TEST_CONNECTION };
    const second = { ...input, connection: otherConnection };
    const [snapshot, other] = await Promise.all([
      requestThoughtTranslation({ ...first, forceRetry: true, isStreaming: true }),
      requestThoughtTranslation(second),
    ]);
    expect(snapshot).toMatchObject({ ok: true, translatedText: "glimmer.example.test snapshot" });
    expect(other).toMatchObject({ ok: true, translatedText: "other.example.test" });
    expect(await requestThoughtTranslation(first)).toMatchObject({
      ok: true,
      translatedText: "glimmer.example.test",
      fromCache: false,
    });
    expect(await requestThoughtTranslation(second)).toMatchObject({
      ok: true,
      translatedText: "other.example.test",
      fromCache: true,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("defaults to machine + immersive mode and parses/normalizes persisted JSON safely", () => {
    expect(THOUGHT_TRANSLATOR_STORAGE_FILE).toBe("mobile-thought-translator.json");
    expect(getThoughtTranslatorConfigSnapshot()).toEqual(DEFAULT_THOUGHT_TRANSLATOR_CONFIG);
    expect(DEFAULT_THOUGHT_TRANSLATOR_CONFIG.mode).toBe("machine");
    expect(DEFAULT_THOUGHT_TRANSLATOR_CONFIG.view).toBe("immersive");

    const serialized = serializeThoughtTranslatorConfig({
      ...DEFAULT_THOUGHT_TRANSLATOR_CONFIG,
      mode: "llm",
      view: "bilingual",
      translateTitles: true,
      baseUrl: "https://api.example.test/v1",
      model: "qwen2.5:7b",
    });
    expect(parseThoughtTranslatorConfigJson(serialized)).toEqual({
      mode: "llm",
      view: "bilingual",
      translateTitles: true,
      targetLang: "zh-CN",
      baseUrl: "https://api.example.test/v1",
      model: "qwen2.5:7b",
    });

    // Invalid mode/view fall back to defaults instead of breaking startup.
    expect(
      parseThoughtTranslatorConfigJson(
        JSON.stringify({
          mode: "invalid-mode",
          view: "unknown-view",
          targetLang: "  ",
          baseUrl: "  http://127.0.0.1:11434/v1  ",
          model: "  llama3  ",
        }),
      ),
    ).toEqual({
      mode: "machine",
      view: "immersive",
      translateTitles: false,
      targetLang: "zh-CN",
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "llama3",
    });

    expect(parseThoughtTranslatorConfigJson(null)).toBeNull();
    expect(parseThoughtTranslatorConfigJson("")).toBeNull();
    expect(parseThoughtTranslatorConfigJson("{bad json")).toBeNull();
    expect(parseThoughtTranslatorConfigJson("[]")).toBeNull();
  });

  it("persists config updates and restores them on hydrate across restarts", async () => {
    let persistedRaw: string | null = null;
    const adapter: ThoughtTranslatorStorageAdapter = {
      read: async () => persistedRaw,
      write: async (serialized) => {
        persistedRaw = serialized;
      },
    };

    configureThoughtTranslatorStorage(adapter);
    await hydrateThoughtTranslatorConfig();
    expect(getThoughtTranslatorConfigSnapshot().mode).toBe("machine");

    updateThoughtTranslatorConfig({
      mode: "llm",
      view: "bilingual",
      baseUrl: "https://llm.example.test/v1",
      model: "deepseek-chat",
    });
    await flushThoughtTranslatorPersistence();
    expect(persistedRaw).not.toBeNull();

    // Simulate cold app restart while keeping persisted file contents intact.
    __resetThoughtTranslatorStateForTests();
    expect(getThoughtTranslatorConfigSnapshot()).toEqual(DEFAULT_THOUGHT_TRANSLATOR_CONFIG);

    configureThoughtTranslatorStorage(adapter);
    const restored = await hydrateThoughtTranslatorConfig();
    expect(restored).toEqual({
      mode: "llm",
      view: "bilingual",
      translateTitles: false,
      targetLang: "zh-CN",
      baseUrl: "https://llm.example.test/v1",
      model: "deepseek-chat",
    });
    expect(getThoughtTranslatorConfigSnapshot()).toEqual(restored);
  });

  it("serializes rapid config writes in order and recovers when an earlier write fails", async () => {
    const firstStarted = createDeferred<void>();
    const firstGate = createDeferred<void>();
    const secondStarted = createDeferred<void>();
    const secondGate = createDeferred<void>();
    const writeEvents: string[] = [];
    const writtenPayloads: string[] = [];
    let callCount = 0;

    const adapter: ThoughtTranslatorStorageAdapter = {
      read: async () => null,
      write: async (serialized) => {
        callCount += 1;
        const currentCall = callCount;
        writeEvents.push(`start:${currentCall}`);
        if (currentCall === 1) {
          firstStarted.resolve();
          await firstGate.promise;
          writeEvents.push(`fail:${currentCall}`);
          throw new Error("disk temporarily busy");
        }
        if (currentCall === 2) {
          secondStarted.resolve();
          await secondGate.promise;
        }
        writtenPayloads.push(serialized);
        writeEvents.push(`end:${currentCall}`);
      },
    };

    configureThoughtTranslatorStorage(adapter);
    await hydrateThoughtTranslatorConfig();

    updateThoughtTranslatorConfig({ mode: "off" });
    updateThoughtTranslatorConfig({ mode: "machine", view: "bilingual" });
    updateThoughtTranslatorConfig({ mode: "llm", model: "qwen2.5:14b" });

    // Second write must not begin before the first write settles.
    await firstStarted.promise;
    expect(writeEvents).toEqual(["start:1"]);

    firstGate.resolve();
    await secondStarted.promise;
    expect(writeEvents).toEqual(["start:1", "fail:1", "start:2"]);

    secondGate.resolve();
    await flushThoughtTranslatorPersistence();

    expect(writeEvents).toEqual(["start:1", "fail:1", "start:2", "end:2", "start:3", "end:3"]);
    const lastSaved = parseThoughtTranslatorConfigJson(
      writtenPayloads[writtenPayloads.length - 1] ?? null,
    );
    expect(lastSaved?.mode).toBe("llm");
    expect(lastSaved?.view).toBe("bilingual");
    expect(lastSaved?.model).toBe("qwen2.5:14b");
  });

  it("deduplicates concurrent hydrate calls and preserves newer local edits made during hydrate", async () => {
    const readGate = createDeferred<string | null>();
    const readSpy = vi.fn(async () => readGate.promise);
    const writeSpy = vi.fn(async () => undefined);

    configureThoughtTranslatorStorage({
      read: readSpy,
      write: writeSpy,
    });

    const p1 = hydrateThoughtTranslatorConfig();
    const p2 = hydrateThoughtTranslatorConfig();
    expect(readSpy).toHaveBeenCalledTimes(1);

    // User changes setting before initial disk read finishes.
    updateThoughtTranslatorConfig({ mode: "off", view: "bilingual" });

    // Disk returns older persisted setting; it must not clobber the user's newer edit.
    readGate.resolve(
      serializeThoughtTranslatorConfig({
        ...DEFAULT_THOUGHT_TRANSLATOR_CONFIG,
        mode: "machine",
        view: "immersive",
      }),
    );

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.mode).toBe("off");
    expect(r1.view).toBe("bilingual");
    expect(r2).toEqual(r1);
    expect(getThoughtTranslatorConfigSnapshot()).toEqual(r1);
  });

  it("supports clearing cached translations, updating in-memory API keys, and retrying after failures", async () => {
    setThoughtTranslatorApiKey("  sk-temp-key  ");
    expect(getThoughtTranslatorApiKey()).toBe("sk-temp-key");

    let attempts = 0;
    const fetchImpl = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) {
        return makeJsonResponse({ ok: false, message: "Upstream 502" }, 502);
      }
      return makeJsonResponse({ ok: true, translatedText: "已成功重试翻译。" }, 200);
    }) as unknown as typeof fetch;

    const failed = await requestThoughtTranslation({
      text: "Inspecting mobile retry button behavior.",
      connection: TEST_CONNECTION,
      fetchImpl,
    });
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.skipped).toBeUndefined();
      expect(failed.error).toContain("Upstream 502");
    }
    expect(getThoughtTranslationCacheSize()).toBe(0);

    const retried = await requestThoughtTranslation({
      text: "Inspecting mobile retry button behavior.",
      forceRetry: true,
      connection: TEST_CONNECTION,
      fetchImpl,
    });
    expect(retried).toEqual({
      ok: true,
      translatedText: "已成功重试翻译。",
      fromCache: false,
    });
    expect(getThoughtTranslationCacheSize()).toBe(1);

    clearThoughtTranslationCache();
    expect(getThoughtTranslationCacheSize()).toBe(0);
  });

  it("caps concurrent translation requests at 3 and drains queued requests cleanly", async () => {
    let activeCount = 0;
    let maxActiveCount = 0;
    let onNextStart: (() => void) | null = null;
    const pendingRequests: Array<{
      readonly text: string;
      readonly signal: AbortSignal | null | undefined;
      readonly deferred: ReturnType<typeof createDeferred<Response>>;
    }> = [];

    const waitForStartedCount = async (expected: number): Promise<void> => {
      while (pendingRequests.length < expected) {
        await new Promise<void>((resolve) => {
          onNextStart = resolve;
        });
      }
    };

    const fetchImpl = vi.fn<typeof fetch>((_url, init) => {
      const body = JSON.parse(String(init?.body)) as { readonly text: string };
      activeCount += 1;
      maxActiveCount = Math.max(maxActiveCount, activeCount);
      const deferred = createDeferred<Response>();
      pendingRequests.push({ text: body.text, signal: init?.signal, deferred });
      const notify = onNextStart;
      onNextStart = null;
      notify?.();
      return deferred.promise.finally(() => {
        activeCount -= 1;
      });
    });

    const total = 10;
    const cancelQueued = new AbortController();
    const promises = Array.from({ length: total }, (_, index) =>
      requestThoughtTranslation({
        text: `English thought header number ${index}`,
        kind: "title",
        connection: TEST_CONNECTION,
        fetchImpl,
        ...(index === 5 ? { signal: cancelQueued.signal } : {}),
      }),
    );

    await waitForStartedCount(3);
    expect(MAX_CONCURRENT_THOUGHT_TRANSLATIONS).toBe(3);
    expect(activeCount).toBe(3);
    expect(pendingRequests).toHaveLength(3);

    // Cancel a queued item before it reaches fetch; it must never hit the network.
    cancelQueued.abort(new Error("user scrolled away"));
    const cancelledResult = await promises[5];
    expect(cancelledResult).toMatchObject({ ok: false, error: "user scrolled away" });

    // Resolve requests one by one and confirm concurrency never exceeds 3.
    const expectedNetworkCalls = total - 1;
    for (let cursor = 0; cursor < expectedNetworkCalls; cursor += 1) {
      await waitForStartedCount(cursor + 1);
      expect(activeCount).toBeLessThanOrEqual(3);
      const current = pendingRequests[cursor]!;
      current.deferred.resolve(
        makeJsonResponse({ ok: true, translatedText: `译:${current.text}` }),
      );
      await promises.find((_, idx) => `English thought header number ${idx}` === current.text);
    }

    const results = await Promise.all(promises);
    expect(maxActiveCount).toBe(3);
    expect(fetchImpl).toHaveBeenCalledTimes(expectedNetworkCalls);
    for (let index = 0; index < total; index += 1) {
      if (index === 5) {
        expect(results[index]?.ok).toBe(false);
      } else {
        expect(results[index]).toEqual({
          ok: true,
          translatedText: `译:English thought header number ${index}`,
          fromCache: false,
        });
      }
    }
  });

  it("keeps shared in-flight request alive when one waiter aborts and aborts network only after the last waiter cancels", async () => {
    const firstFetchStarted = createDeferred<void>();
    const firstFetchGate = createDeferred<Response>();
    let capturedSignal: AbortSignal | null | undefined;
    const fetchImpl = vi.fn<typeof fetch>((_url, init) => {
      capturedSignal = init?.signal;
      firstFetchStarted.resolve();
      return new Promise<Response>((resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => reject(new Error("underlying fetch aborted")),
          { once: true },
        );
        void firstFetchGate.promise.then(resolve, reject);
      });
    });

    const waiterA = new AbortController();
    const waiterB = new AbortController();
    const reqA = requestThoughtTranslation({
      text: "Shared reasoning block across views",
      connection: TEST_CONNECTION,
      fetchImpl,
      signal: waiterA.signal,
    });
    const reqB = requestThoughtTranslation({
      text: "Shared reasoning block across views",
      connection: TEST_CONNECTION,
      fetchImpl,
      signal: waiterB.signal,
    });

    await firstFetchStarted.promise;
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(capturedSignal?.aborted).toBe(false);

    // First caller aborts: waiterA settles immediately as cancelled, but network stays alive for waiterB.
    waiterA.abort(new Error("panel A unmounted"));
    expect(await reqA).toMatchObject({ ok: false, error: "panel A unmounted" });
    expect(capturedSignal?.aborted).toBe(false);

    firstFetchGate.resolve(makeJsonResponse({ ok: true, translatedText: "共享思考块译文" }));
    expect(await reqB).toEqual({
      ok: true,
      translatedText: "共享思考块译文",
      fromCache: false,
    });
    expect(getThoughtTranslationCacheSize()).toBe(1);

    // Second scenario: all waiters abort -> underlying fetch MUST abort once the last waiter cancels.
    const secondFetchStarted = createDeferred<void>();
    let secondSignal: AbortSignal | null | undefined;
    const secondFetch = vi.fn<typeof fetch>((_url, init) => {
      secondSignal = init?.signal;
      secondFetchStarted.resolve();
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("second fetch aborted")), {
          once: true,
        });
      });
    });

    const c1 = new AbortController();
    const c2 = new AbortController();
    const p1 = requestThoughtTranslation({
      text: "Abort when everyone leaves",
      connection: TEST_CONNECTION,
      fetchImpl: secondFetch,
      signal: c1.signal,
    });
    const p2 = requestThoughtTranslation({
      text: "Abort when everyone leaves",
      connection: TEST_CONNECTION,
      fetchImpl: secondFetch,
      signal: c2.signal,
    });

    await secondFetchStarted.promise;
    expect(secondFetch).toHaveBeenCalledTimes(1);
    expect(secondSignal?.aborted).toBe(false);

    c1.abort(new Error("first left"));
    expect(await p1).toMatchObject({ ok: false, error: "first left" });
    expect(secondSignal?.aborted).toBe(false);

    c2.abort(new Error("last left"));
    expect(await p2).toMatchObject({ ok: false, error: "last left" });
    expect(secondSignal?.aborted).toBe(true);
  });
});
