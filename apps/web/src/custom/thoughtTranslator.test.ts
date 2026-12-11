import { BearerConnectionTarget } from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import * as sessions from "../state/session";
import {
  DEFAULT_THOUGHT_TRANSLATOR_CONFIG,
  THOUGHT_TRANSLATOR_CONFIG_STORAGE_KEY,
  THOUGHT_TRANSLATOR_SECRET_STORAGE_KEY,
  __resetThoughtTranslatorStateForTests,
  clearThoughtTranslatorApiKey,
  diagnoseThoughtTranslator,
  extractUniqueSourcePaths,
  getThoughtTranslatorConfigSnapshot,
  getThoughtTranslatorHasApiKey,
  normalizeThoughtTitleSource,
  parseSourcePathSpans,
  requestThoughtTranslation,
  saveThoughtTranslatorApiKey,
  shouldTranslateThoughtTitle,
  syncThoughtTranslatorFromServer,
  updateThoughtTranslatorConfig,
} from "./thoughtTranslator";

function installMemoryLocalStorage() {
  const store = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
  vi.stubGlobal("localStorage", storage);
  return store;
}

describe("thoughtTranslator config & secret isolation", () => {
  beforeEach(() => {
    installMemoryLocalStorage();
    __resetThoughtTranslatorStateForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defaults to mode off, never writes plaintext apiKey to localStorage, and syncs encrypted key status via /api/custom/personal-sync", async () => {
    expect(getThoughtTranslatorConfigSnapshot()).toEqual(DEFAULT_THOUGHT_TRANSLATOR_CONFIG);
    expect(getThoughtTranslatorConfigSnapshot().mode).toBe("off");
    expect(getThoughtTranslatorHasApiKey()).toBe(false);

    updateThoughtTranslatorConfig({
      mode: "llm",
      view: "immersive",
      translateTitles: true,
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "qwen2.5:7b",
    });

    const syncCalls: Array<{ readonly method: string; readonly body?: Record<string, unknown> }> =
      [];
    const syncFetch = vi.fn<typeof fetch>(async (_input, init) => {
      const method = init?.method ?? "GET";
      const body =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : undefined;
      syncCalls.push({ method, ...(body ? { body } : {}) });
      const trPatch = body?.thoughtTranslator as Record<string, unknown> | undefined;
      const nextHasKey = trPatch?.clearApiKey === true ? false : Boolean(trPatch?.apiKey);
      return new Response(
        JSON.stringify({
          ok: true,
          version: syncCalls.length,
          updatedAt: "2026-11-30T00:00:00.000Z",
          thoughtTranslator: {
            mode: "llm",
            view: "immersive",
            translateTitles: true,
            targetLang: "zh-CN",
            baseUrl: "http://127.0.0.1:11434/v1",
            model: "qwen2.5:7b",
            hasApiKey: nextHasKey,
          },
          assistantReadWatermarks: {},
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const saved = await saveThoughtTranslatorApiKey("sk-never-store-in-localstorage", {
      fetchImpl: syncFetch,
    });
    expect(saved).toEqual({ ok: true, hasApiKey: true });
    expect(getThoughtTranslatorHasApiKey()).toBe(true);

    // Inspect EVERY localStorage key to prove zero plaintext API key residue.
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)!;
      const val = localStorage.getItem(key) ?? "";
      expect(val).not.toContain("sk-never-store-in-localstorage");
    }
    const rawConfig = localStorage.getItem(THOUGHT_TRANSLATOR_CONFIG_STORAGE_KEY) ?? "";
    expect(rawConfig).not.toContain("apiKey");
    expect(localStorage.getItem(THOUGHT_TRANSLATOR_SECRET_STORAGE_KEY)).toBeNull();

    // Clearing removes server key and updates local hasApiKey flag.
    const cleared = await clearThoughtTranslatorApiKey({ fetchImpl: syncFetch });
    expect(cleared).toEqual({ ok: true, hasApiKey: false });
    expect(getThoughtTranslatorHasApiKey()).toBe(false);
    expect(syncCalls[1]?.body).toEqual({
      thoughtTranslator: { clearApiKey: true },
    });

    // Re-hydrating from storage preserves non-secret config cleanly without secrets.
    __resetThoughtTranslatorStateForTests();
    expect(getThoughtTranslatorConfigSnapshot()).toMatchObject({
      mode: "llm",
      view: "immersive",
      translateTitles: true,
      model: "qwen2.5:7b",
    });
    expect(getThoughtTranslatorHasApiKey()).toBe(false);
  });

  it("migrates legacy plaintext localStorage apiKey to server on first sync and immediately wipes it locally", async () => {
    localStorage.setItem(
      THOUGHT_TRANSLATOR_CONFIG_STORAGE_KEY,
      JSON.stringify({
        mode: "llm",
        view: "bilingual",
        translateTitles: false,
        targetLang: "zh-CN",
        baseUrl: "https://api.example.test/v1",
        model: "gpt-4o-mini",
      }),
    );
    localStorage.setItem(
      THOUGHT_TRANSLATOR_SECRET_STORAGE_KEY,
      JSON.stringify({ apiKey: "sk-legacy-plaintext-key" }),
    );
    __resetThoughtTranslatorStateForTests();

    const seenRequests: Array<{
      readonly method: string;
      readonly body?: Record<string, unknown>;
    }> = [];
    const fetchSpy = vi.fn<typeof fetch>(async (_input, init) => {
      const method = init?.method ?? "GET";
      const body =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : undefined;
      seenRequests.push({ method, ...(body ? { body } : {}) });
      return new Response(
        JSON.stringify({
          ok: true,
          version: 1,
          updatedAt: "2026-11-30T00:00:00.000Z",
          thoughtTranslator: {
            mode: "llm",
            view: "bilingual",
            translateTitles: false,
            targetLang: "zh-CN",
            baseUrl: "https://api.example.test/v1",
            model: "gpt-4o-mini",
            hasApiKey: true,
          },
          assistantReadWatermarks: {},
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const migrated = await syncThoughtTranslatorFromServer({ fetchImpl: fetchSpy });
    expect(migrated).toBe(true);
    expect(seenRequests).toHaveLength(1);
    expect(seenRequests[0]?.method).toBe("PUT");
    expect(seenRequests[0]?.body).toEqual({
      thoughtTranslator: {
        mode: "llm",
        view: "bilingual",
        translateTitles: false,
        targetLang: "zh-CN",
        baseUrl: "https://api.example.test/v1",
        model: "gpt-4o-mini",
        apiKey: "sk-legacy-plaintext-key",
      },
    });

    // Legacy plaintext key must be wiped from localStorage immediately, leaving only hasApiKey status.
    expect(localStorage.getItem(THOUGHT_TRANSLATOR_SECRET_STORAGE_KEY)).toBeNull();
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)!;
      expect(localStorage.getItem(key) ?? "").not.toContain("sk-legacy-plaintext-key");
    }
    expect(getThoughtTranslatorHasApiKey()).toBe(true);
  });

  it("omits apiKey on translate and diagnose requests unless explicitly provided for that call", async () => {
    updateThoughtTranslatorConfig({
      mode: "llm",
      baseUrl: "https://api.example.test/v1",
      model: "gpt-4o-mini",
    });

    const capturedBodies: Array<Record<string, unknown>> = [];
    const fetchSpy = vi.fn<typeof fetch>(async (input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      capturedBodies.push(body);
      if (String(input).endsWith("/diagnose")) {
        return new Response(
          JSON.stringify({
            ok: true,
            mode: "llm",
            latencyMs: 30,
            statusCode: 200,
            message: "ok",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          mode: "llm",
          translatedText: "使用服务端加密密钥完成翻译",
          latencyMs: 25,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    await requestThoughtTranslation({ text: "Server holds encrypted key", fetchImpl: fetchSpy });
    await diagnoseThoughtTranslator({ fetchImpl: fetchSpy });
    await diagnoseThoughtTranslator({ apiKey: "sk-fresh-one-shot", fetchImpl: fetchSpy });

    expect(capturedBodies).toHaveLength(3);
    expect(Object.hasOwn(capturedBodies[0]!, "apiKey")).toBe(false);
    expect(Object.hasOwn(capturedBodies[1]!, "apiKey")).toBe(false);
    expect(capturedBodies[2]?.apiKey).toBe("sk-fresh-one-shot");
  });

  it("makes zero network requests when mode is off", async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const result = await requestThoughtTranslation({
      text: "Inspecting apps/web/src/App.tsx:10",
      fetchImpl: fetchSpy,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.skipped).toBe(true);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("caches translations, deduplicates concurrent requests, and supports single-block forceRetry", async () => {
    updateThoughtTranslatorConfig({ mode: "machine" });

    let calls = 0;
    const fetchSpy = vi.fn<typeof fetch>().mockImplementation(async () => {
      calls += 1;
      return new Response(
        JSON.stringify({
          ok: true,
          mode: "machine",
          translatedText: `译文第 ${calls} 版`,
          latencyMs: 25,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    // Two simultaneous requests for the same text coalesce into a single fetch.
    const [first, second] = await Promise.all([
      requestThoughtTranslation({ text: "Check cache hit", fetchImpl: fetchSpy }),
      requestThoughtTranslation({ text: "Check cache hit", fetchImpl: fetchSpy }),
    ]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(first).toEqual({ ok: true, translatedText: "译文第 1 版", fromCache: false });
    expect(second).toEqual({ ok: true, translatedText: "译文第 1 版", fromCache: false });

    // Subsequent call reads directly from cache.
    const cached = await requestThoughtTranslation({
      text: "Check cache hit",
      fetchImpl: fetchSpy,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(cached).toEqual({ ok: true, translatedText: "译文第 1 版", fromCache: true });

    // Force retry bypasses and updates the cache entry.
    const retried = await requestThoughtTranslation({
      text: "Check cache hit",
      forceRetry: true,
      fetchImpl: fetchSpy,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(retried).toEqual({ ok: true, translatedText: "译文第 2 版", fromCache: false });
  });

  it.each(["thought", "title"] as const)(
    "isolates %s translations and retries by host",
    async (kind) => {
      updateThoughtTranslatorConfig({ mode: "machine" });
      const firstId = EnvironmentId.make("first");
      const secondId = EnvironmentId.make("second");
      using _connections = vi
        .spyOn(sessions, "readPreparedConnection")
        .mockImplementation((id) => ({
          environmentId: id,
          label: id,
          httpBaseUrl: `https://${id}.example.test`,
          socketUrl: `wss://${id}.example.test/ws`,
          httpAuthorization: { _tag: "Bearer", token: "test-token" },
          target: new BearerConnectionTarget({ environmentId: id, label: id, connectionId: id }),
        }));
      const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
        const body = JSON.parse(String(init?.body));
        const host = new URL(String(url)).hostname;
        return Response.json({
          ok: true,
          translatedText: body.forceRetry ? `${host} refreshed` : host,
        });
      });
      const input = { text: "Identical thought across hosts", kind, fetchImpl };
      const [first, second] = await Promise.all([
        requestThoughtTranslation({ ...input, environmentId: firstId }),
        requestThoughtTranslation({ ...input, environmentId: secondId }),
      ]);
      expect(first).toMatchObject({ ok: true, translatedText: "first.example.test" });
      expect(second).toMatchObject({ ok: true, translatedText: "second.example.test" });
      expect(
        await requestThoughtTranslation({ ...input, environmentId: firstId, forceRetry: true }),
      ).toMatchObject({ ok: true, translatedText: "first.example.test refreshed" });
      expect(await requestThoughtTranslation({ ...input, environmentId: secondId })).toMatchObject({
        ok: true,
        translatedText: "second.example.test",
        fromCache: true,
      });
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    },
  );

  it("keeps the shared fetch alive when one concurrent caller aborts so remaining callers still resolve", async () => {
    updateThoughtTranslatorConfig({ mode: "machine" });

    let capturedSignal: AbortSignal | undefined;
    let resolveFetch!: (response: Response) => void;
    let notifyFetchStarted!: () => void;
    const fetchStarted = new Promise<void>((resolve) => {
      notifyFetchStarted = resolve;
    });
    const fetchSpy = vi.fn<typeof fetch>((_input, init) => {
      capturedSignal = init?.signal ?? undefined;
      notifyFetchStarted();
      return new Promise<Response>((resolve, reject) => {
        resolveFetch = resolve;
        capturedSignal?.addEventListener(
          "abort",
          () => reject(new DOMException("The operation was aborted.", "AbortError")),
          { once: true },
        );
      });
    });

    const controllerA = new AbortController();
    const controllerB = new AbortController();

    const promiseA = requestThoughtTranslation({
      text: "Shared thought across split panes",
      signal: controllerA.signal,
      fetchImpl: fetchSpy,
    });
    const promiseB = requestThoughtTranslation({
      text: "Shared thought across split panes",
      signal: controllerB.signal,
      fetchImpl: fetchSpy,
    });

    await fetchStarted;
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(capturedSignal).toBeDefined();
    expect(capturedSignal?.aborted).toBe(false);

    // Caller A aborts; only caller A rejects and the underlying request stays alive for caller B.
    controllerA.abort();
    await expect(promiseA).rejects.toMatchObject({ name: "AbortError" });
    expect(capturedSignal?.aborted).toBe(false);

    resolveFetch(
      new Response(
        JSON.stringify({
          ok: true,
          mode: "machine",
          translatedText: "分屏共享的思考译文",
          latencyMs: 18,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const resultB = await promiseB;
    expect(resultB).toEqual({
      ok: true,
      translatedText: "分屏共享的思考译文",
      fromCache: false,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // The completed translation is also cached for subsequent callers.
    const cached = await requestThoughtTranslation({
      text: "Shared thought across split panes",
      fetchImpl: fetchSpy,
    });
    expect(cached).toEqual({
      ok: true,
      translatedText: "分屏共享的思考译文",
      fromCache: true,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("aborts the underlying fetch only when all concurrent waiters abort, and allows a fresh retry afterwards", async () => {
    updateThoughtTranslatorConfig({ mode: "machine" });

    const observedSignals: Array<AbortSignal | undefined> = [];
    let notifyFirstFetchStarted!: () => void;
    const firstFetchStarted = new Promise<void>((resolve) => {
      notifyFirstFetchStarted = resolve;
    });
    const fetchSpy = vi.fn<typeof fetch>((_input, init) => {
      const signal = init?.signal ?? undefined;
      observedSignals.push(signal);
      if (observedSignals.length === 1) {
        notifyFirstFetchStarted();
        return new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener(
            "abort",
            () => reject(new DOMException("The operation was aborted.", "AbortError")),
            { once: true },
          );
        });
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            ok: true,
            mode: "machine",
            translatedText: "重新发起后的译文",
            latencyMs: 15,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    });

    const controllerA = new AbortController();
    const controllerB = new AbortController();

    const promiseA = requestThoughtTranslation({
      text: "Cancel only when everyone leaves",
      signal: controllerA.signal,
      fetchImpl: fetchSpy,
    });
    const promiseB = requestThoughtTranslation({
      text: "Cancel only when everyone leaves",
      signal: controllerB.signal,
      fetchImpl: fetchSpy,
    });

    await firstFetchStarted;
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    controllerA.abort();
    await expect(promiseA).rejects.toMatchObject({ name: "AbortError" });
    expect(observedSignals[0]?.aborted).toBe(false);

    controllerB.abort();
    await expect(promiseB).rejects.toMatchObject({ name: "AbortError" });
    expect(observedSignals[0]?.aborted).toBe(true);

    // A new caller immediately after cancellation starts a fresh fetch instead of joining the aborted one.
    const resultC = await requestThoughtTranslation({
      text: "Cancel only when everyone leaves",
      fetchImpl: fetchSpy,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(observedSignals[1]?.aborted).toBe(false);
    expect(resultC).toEqual({
      ok: true,
      translatedText: "重新发起后的译文",
      fromCache: false,
    });
  });

  it("rejects immediately with AbortError for an already-aborted signal without fetching", async () => {
    updateThoughtTranslatorConfig({ mode: "machine" });

    const fetchSpy = vi.fn<typeof fetch>();
    const alreadyAborted = new AbortController();
    alreadyAborted.abort();

    await expect(
      requestThoughtTranslation({
        text: "Should not start network request",
        signal: alreadyAborted.signal,
        fetchImpl: fetchSpy,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("sends kind=title payload and parses diagnostic responses cleanly", async () => {
    updateThoughtTranslatorConfig({
      mode: "llm",
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "qwen2.5:7b",
    });

    const fetchSpy = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      if (String(input).endsWith("/diagnose")) {
        return new Response(
          JSON.stringify({
            ok: true,
            mode: "llm",
            latencyMs: 84,
            statusCode: 200,
            target: "http://127.0.0.1:11434/v1/chat/completions",
            sample: "正在检查 src/app.ts:12。",
            message: "Translation endpoint is reachable.",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      expect(body.kind).toBe("title");
      return new Response(
        JSON.stringify({
          ok: true,
          mode: "llm",
          translatedText: "修复液面高度计算",
          latencyMs: 40,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const titleResult = await requestThoughtTranslation({
      text: "Fix liquid height calculation",
      kind: "title",
      fetchImpl: fetchSpy,
    });
    expect(titleResult).toEqual({
      ok: true,
      translatedText: "修复液面高度计算",
      fromCache: false,
    });

    const diagnose = await diagnoseThoughtTranslator({ fetchImpl: fetchSpy });
    expect(diagnose).toMatchObject({
      ok: true,
      mode: "llm",
      latencyMs: 84,
      statusCode: 200,
      sample: "正在检查 src/app.ts:12。",
    });
  });

  it("skips translation while streaming and caps title payloads to 240 characters", async () => {
    const config = updateThoughtTranslatorConfig({
      mode: "machine",
      translateTitles: true,
    });

    const longBody = `${"Inspecting streaming reasoning details across modules.\n\n".repeat(160)}tail`;
    expect(longBody.length).toBeGreaterThan(8_000);

    expect(
      shouldTranslateThoughtTitle({
        config,
        sourceText: longBody,
        isStreaming: true,
      }),
    ).toBe(false);
    expect(
      shouldTranslateThoughtTitle({
        config,
        sourceText: longBody,
        isStreaming: false,
      }),
    ).toBe(true);

    const normalized = normalizeThoughtTitleSource(longBody);
    expect(normalized.length).toBeLessThanOrEqual(240);
    expect(normalized).not.toContain("\n");

    const withSurrogateAtBoundary = `${"a".repeat(239)}😀tail`;
    const safeSlice = normalizeThoughtTitleSource(withSurrogateAtBoundary);
    expect(safeSlice.length).toBe(239);
    expect(safeSlice).toBe("a".repeat(239));

    const sentTexts: string[] = [];
    const fetchSpy = vi.fn<typeof fetch>().mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { text?: string };
      sentTexts.push(body.text ?? "");
      return new Response(
        JSON.stringify({
          ok: true,
          mode: "machine",
          translatedText: "正在检查流式推理详情",
          latencyMs: 12,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const streamingResult = await requestThoughtTranslation({
      text: longBody,
      kind: "title",
      isStreaming: true,
      fetchImpl: fetchSpy,
    });
    expect(streamingResult.ok).toBe(false);
    if (!streamingResult.ok) {
      expect(streamingResult.skipped).toBe(true);
    }
    expect(fetchSpy).not.toHaveBeenCalled();

    const settledResult = await requestThoughtTranslation({
      text: longBody,
      kind: "title",
      isStreaming: false,
      fetchImpl: fetchSpy,
    });
    expect(settledResult).toEqual({
      ok: true,
      translatedText: "正在检查流式推理详情",
      fromCache: false,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(sentTexts).toHaveLength(1);
    expect(sentTexts[0]!.length).toBeLessThanOrEqual(240);
    expect(sentTexts[0]).toBe(normalized);
  });

  it("caps concurrent translation requests to 3 in FIFO order and skips aborted queued items", async () => {
    updateThoughtTranslatorConfig({ mode: "machine" });

    let inFlight = 0;
    let peakInFlight = 0;
    let releaseImmediately = false;
    const startedOrder: string[] = [];
    const resolvers: Array<() => void> = [];

    const fetchSpy = vi.fn<typeof fetch>().mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { text?: string };
      const label = body.text ?? "";
      startedOrder.push(label);
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      if (!releaseImmediately) {
        await new Promise<void>((resolve) => {
          resolvers.push(resolve);
        });
      }
      inFlight -= 1;
      return new Response(
        JSON.stringify({
          ok: true,
          mode: "machine",
          translatedText: `译:${label}`,
          latencyMs: 5,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const cancelQueued = new AbortController();
    const promises = Array.from({ length: 18 }, (_, index) =>
      requestThoughtTranslation({
        text: `Thought item ${index + 1}`,
        kind: "title",
        signal: index === 6 ? cancelQueued.signal : undefined,
        fetchImpl: fetchSpy,
      }),
    );

    await vi.waitFor(() => {
      expect(startedOrder).toHaveLength(3);
    });
    expect(peakInFlight).toBe(3);

    // Abort item 7 while still waiting in the frontend queue — it must never hit fetch.
    cancelQueued.abort();
    await expect(promises[6]).rejects.toMatchObject({ name: "AbortError" });

    releaseImmediately = true;
    for (const resolve of resolvers.splice(0)) {
      resolve();
    }

    const settled = await Promise.allSettled(promises);
    expect(peakInFlight).toBe(3);
    expect(fetchSpy).toHaveBeenCalledTimes(17);
    expect(startedOrder).not.toContain("Thought item 7");
    expect(startedOrder.slice(0, 6)).toEqual([
      "Thought item 1",
      "Thought item 2",
      "Thought item 3",
      "Thought item 4",
      "Thought item 5",
      "Thought item 6",
    ]);
    for (let i = 0; i < settled.length; i += 1) {
      if (i === 6) {
        expect(settled[i]?.status).toBe("rejected");
        continue;
      }
      expect(settled[i]).toEqual({
        status: "fulfilled",
        value: {
          ok: true,
          translatedText: `译:Thought item ${i + 1}`,
          fromCache: false,
        },
      });
    }
  });
});

describe("parseSourcePathSpans", () => {
  it("extracts paths with :line, :line:col, #L, and #L-L ranges while preserving full text", () => {
    const input =
      "Check apps/web/src/App.tsx:42 and packages/shared/index.ts#L10-L20 plus SessionStatsBar.tsx:15:3.";
    const spans = parseSourcePathSpans(input);

    const paths = spans.filter((span) => span.kind === "path");
    expect(paths).toEqual([
      {
        kind: "path",
        raw: "apps/web/src/App.tsx:42",
        path: "apps/web/src/App.tsx",
        line: 42,
        endLine: null,
        column: null,
      },
      {
        kind: "path",
        raw: "packages/shared/index.ts#L10-L20",
        path: "packages/shared/index.ts",
        line: 10,
        endLine: 20,
        column: null,
      },
      {
        kind: "path",
        raw: "SessionStatsBar.tsx:15:3",
        path: "SessionStatsBar.tsx",
        line: 15,
        endLine: null,
        column: 3,
      },
    ]);

    const reconstructed = spans
      .map((span) => (span.kind === "text" ? span.text : span.raw))
      .join("");
    expect(reconstructed).toBe(input);
  });

  it("ignores URLs, timestamps, and plain version numbers", () => {
    const input =
      "Visit https://example.com/docs/app.ts:443 at 12:30:05 for v1.2.3, then open ./src/server.ts#L8.";
    const paths = extractUniqueSourcePaths(input);
    expect(paths).toEqual([
      {
        kind: "path",
        raw: "./src/server.ts#L8",
        path: "./src/server.ts",
        line: 8,
        endLine: null,
        column: null,
      },
    ]);
  });
});
