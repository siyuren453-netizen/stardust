import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts";

import {
  __resetCustomHttpAuthCacheForTests,
  __setDefaultDpopTokenRefresherForTests,
  type CustomServerConnection,
} from "./customHttp";
import {
  MOBILE_PERSONAL_SYNC_PATH,
  __resetMobileAssistantVisitsForTests,
  configureMobileAssistantVisitsStorage,
  fetchMobilePersonalSync,
  flushMobileAssistantVisitsPersistence,
  getMobileAssistantVisitsSnapshot,
  hydrateMobileAssistantVisits,
  mergeAssistantReadWatermarks,
  pushMobilePersonalSync,
  recordMobileAssistantVisits,
  syncMobileAssistantReadWatermarks,
  syncMobileQuickPromptsWithServer,
  syncMobileThoughtTranslatorWithServer,
  pushMobileThoughtTranslatorToServer,
  type MobileAssistantVisitsStorageAdapter,
} from "./personalSyncClient";
import {
  __resetQuickPromptsForTests,
  addMobileQuickPrompt,
  configureQuickPromptsStorage,
  flushMobileQuickPromptsPersistence,
  getMobileQuickPromptsSnapshot,
} from "./quickPrompts";
import {
  __resetThoughtTranslatorStateForTests,
  configureThoughtTranslatorStorage,
  flushThoughtTranslatorPersistence,
  getThoughtTranslatorConfigSnapshot,
  getThoughtTranslatorServerHasApiKey,
  updateThoughtTranslatorConfig,
} from "./thoughtTranslator";

const ENV_ID = EnvironmentId.make("env-personal-sync-test");
const CONNECTION: CustomServerConnection = {
  httpBaseUrl: "http://192.168.1.88:3773",
  bearerToken: "sync-bearer-token",
};

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createMemoryStorage() {
  let raw: string | null = null;
  const adapter: MobileAssistantVisitsStorageAdapter = {
    read: () => raw,
    write: (serialized: string) => {
      raw = serialized;
    },
  };
  return {
    adapter,
    getRaw: () => raw,
    setRaw: (next: string | null) => {
      raw = next;
    },
  };
}

afterEach(() => {
  __resetMobileAssistantVisitsForTests();
  __resetQuickPromptsForTests();
  __resetThoughtTranslatorStateForTests();
  __setDefaultDpopTokenRefresherForTests(null);
  __resetCustomHttpAuthCacheForTests();
});

describe("mobile personalSyncClient & persistent assistant read watermarks", () => {
  it("persists assistant read watermarks across app restarts and merges pre-hydration visits with Math.max", async () => {
    const storage = createMemoryStorage();
    configureMobileAssistantVisitsStorage(storage.adapter);

    const t1 = "2026-11-30T01:00:00.000Z";
    const t2 = "2026-11-30T02:00:00.000Z";
    const t0 = "2026-11-30T00:30:00.000Z";

    const first = recordMobileAssistantVisits(ENV_ID, ["thread-butler", "thread-task-1"], t1);
    expect(first.changedWatermarks).toEqual({
      [`${ENV_ID}:thread-butler`]: Date.parse(t1),
      [`${ENV_ID}:thread-task-1`]: Date.parse(t1),
    });

    // Older timestamps must never regress a read watermark.
    const regressed = recordMobileAssistantVisits(ENV_ID, ["thread-butler"], t0);
    expect(regressed.changedWatermarks).toEqual({});
    expect(getMobileAssistantVisitsSnapshot()[`${ENV_ID}:thread-butler`]).toBe(t1);

    await flushMobileAssistantVisitsPersistence();
    const persistedRaw = storage.getRaw();
    expect(persistedRaw).not.toBeNull();

    // Simulate OS killing and cold-restarting the mobile app.
    __resetMobileAssistantVisitsForTests();
    expect(getMobileAssistantVisitsSnapshot()).toEqual({});

    configureMobileAssistantVisitsStorage(storage.adapter);
    // Suppose user taps another thread before disk hydration resolves -> neither is lost.
    recordMobileAssistantVisits(ENV_ID, ["thread-butler"], t2);
    const hydrated = await hydrateMobileAssistantVisits();
    expect(hydrated[`${ENV_ID}:thread-butler`]).toBe(t2);
    expect(hydrated[`${ENV_ID}:thread-task-1`]).toBe(t1);
  });

  it("merges local and remote assistantReadWatermarks monotonically with Math.max and supports both scoped and raw thread keys", () => {
    const t1 = Date.parse("2026-11-30T01:00:00.000Z");
    const t2 = Date.parse("2026-11-30T02:00:00.000Z");
    const t3 = Date.parse("2026-11-30T03:00:00.000Z");

    const merged = mergeAssistantReadWatermarks(
      {
        [`${ENV_ID}:t-local-newer`]: new Date(t3).toISOString(),
        [`${ENV_ID}:t-remote-newer`]: new Date(t1).toISOString(),
      },
      {
        [`${ENV_ID}:t-local-newer`]: t2,
        [`${ENV_ID}:t-remote-newer`]: t2,
        "t-raw-from-other-client": t3,
      },
      ENV_ID,
    );

    expect(merged.changedLocal).toBe(true);
    expect(merged.mergedVisits[`${ENV_ID}:t-local-newer`]).toBe(new Date(t3).toISOString());
    expect(merged.mergedVisits[`${ENV_ID}:t-remote-newer`]).toBe(new Date(t2).toISOString());
    expect(merged.mergedVisits[`${ENV_ID}:t-raw-from-other-client`]).toBe(
      new Date(t3).toISOString(),
    );
    expect(merged.missingOrNewerForRemote).toEqual({
      [`${ENV_ID}:t-local-newer`]: t3,
    });
  });

  it("works offline with local persistence and automatically backfills server watermarks once online", async () => {
    const storage = createMemoryStorage();
    configureMobileAssistantVisitsStorage(storage.adapter);

    const tOffline = Date.parse("2026-11-30T03:15:00.000Z");
    const tRemoteOnly = Date.parse("2026-11-30T03:20:00.000Z");
    recordMobileAssistantVisits(ENV_ID, ["t-offline-read"], new Date(tOffline).toISOString());
    await flushMobileAssistantVisitsPersistence();

    // Offline sync degrades silently without losing local watermarks.
    const offlineFetch = vi.fn(async () => {
      throw new Error("Network request failed");
    }) as unknown as typeof fetch;
    const offlineResult = await syncMobileAssistantReadWatermarks({
      connection: CONNECTION,
      environmentId: ENV_ID,
      fetchImpl: offlineFetch,
    });
    expect(offlineResult.ok).toBe(false);
    expect(offlineResult.visits[`${ENV_ID}:t-offline-read`]).toBe(new Date(tOffline).toISOString());

    // Once reconnected: GET pulls remote watermarks, then PUT pushes the newer offline watermark.
    const putPayloads: Array<Record<string, unknown>> = [];
    const onlineFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      expect(url).toBe(`http://192.168.1.88:3773${MOBILE_PERSONAL_SYNC_PATH}`);
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "GET") {
        return makeJsonResponse({
          ok: true,
          version: 4,
          updatedAt: "2026-11-30T03:20:00.000Z",
          assistantReadWatermarks: {
            [`${ENV_ID}:t-desktop-read`]: tRemoteOnly,
          },
        });
      }
      const parsedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      putPayloads.push(parsedBody);
      return makeJsonResponse({
        ok: true,
        version: 5,
        updatedAt: "2026-11-30T03:21:00.000Z",
        assistantReadWatermarks: {
          [`${ENV_ID}:t-desktop-read`]: tRemoteOnly,
          [`${ENV_ID}:t-offline-read`]: tOffline,
        },
      });
    }) as unknown as typeof fetch;

    const synced = await syncMobileAssistantReadWatermarks({
      connection: CONNECTION,
      environmentId: ENV_ID,
      fetchImpl: onlineFetch,
    });
    expect(synced.ok).toBe(true);
    expect(synced.pushedCount).toBe(1);
    expect(putPayloads).toEqual([
      {
        expectedVersion: 4,
        assistantReadWatermarks: {
          [`${ENV_ID}:t-offline-read`]: tOffline,
        },
      },
    ]);
    expect(synced.visits[`${ENV_ID}:t-desktop-read`]).toBe(new Date(tRemoteOnly).toISOString());
    expect(synced.visits[`${ENV_ID}:t-offline-read`]).toBe(new Date(tOffline).toISOString());

    await flushMobileAssistantVisitsPersistence();
    expect(storage.getRaw()).toContain("t-desktop-read");
    expect(storage.getRaw()).toContain("t-offline-read");
  });

  it("syncs quick prompts and thought translator settings via /api/custom/personal-sync without storing plaintext API keys locally", async () => {
    const promptStorage = createMemoryStorage();
    const translatorStorage = createMemoryStorage();
    configureQuickPromptsStorage(promptStorage.adapter);
    configureThoughtTranslatorStorage(translatorStorage.adapter);

    const seenPuts: Array<Record<string, unknown>> = [];
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "GET") {
        return makeJsonResponse({
          ok: true,
          version: 7,
          updatedAt: "2026-11-30T04:00:00.000Z",
          quickPrompts: [
            { id: "synced-1", title: "同步提示词", tag: "跨端", content: "按步骤核查改动" },
          ],
          thoughtTranslator: {
            mode: "llm",
            view: "bilingual",
            targetLang: "zh-CN",
            baseUrl: "https://llm.example.test/v1",
            model: "qwen2.5:14b",
            hasApiKey: true,
          },
          assistantReadWatermarks: {},
        });
      }
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      seenPuts.push(body);
      return makeJsonResponse({
        ok: true,
        version: 8,
        updatedAt: "2026-11-30T04:01:00.000Z",
        thoughtTranslator: {
          mode: "llm",
          view: "bilingual",
          targetLang: "zh-CN",
          baseUrl: "https://llm.example.test/v1",
          model: "qwen2.5:14b",
          hasApiKey: !(
            typeof body.thoughtTranslator === "object" &&
            body.thoughtTranslator !== null &&
            (body.thoughtTranslator as Record<string, unknown>).clearApiKey === true
          ),
        },
        assistantReadWatermarks: {},
      });
    }) as unknown as typeof fetch;

    const promptSync = await syncMobileQuickPromptsWithServer({
      connection: CONNECTION,
      fetchImpl,
    });
    expect(promptSync.ok).toBe(true);
    expect(getMobileQuickPromptsSnapshot()).toEqual([
      { id: "synced-1", title: "同步提示词", tag: "跨端", content: "按步骤核查改动" },
    ]);
    await flushMobileQuickPromptsPersistence();
    expect(promptStorage.getRaw()).toContain("synced-1");

    const translatorSync = await syncMobileThoughtTranslatorWithServer({
      connection: CONNECTION,
      fetchImpl,
    });
    expect(translatorSync).toEqual({ ok: true, hasApiKey: true });
    expect(getThoughtTranslatorConfigSnapshot()).toMatchObject({
      mode: "llm",
      view: "bilingual",
      baseUrl: "https://llm.example.test/v1",
      model: "qwen2.5:14b",
    });
    expect(getThoughtTranslatorServerHasApiKey()).toBe(true);

    // Pushing an API key sends it to server encrypted storage without persisting plaintext locally.
    const pushKey = await pushMobileThoughtTranslatorToServer({
      connection: CONNECTION,
      patch: { apiKey: "sk-secret-value" },
      fetchImpl,
    });
    expect(pushKey.ok).toBe(true);
    await flushThoughtTranslatorPersistence();
    expect(translatorStorage.getRaw()).not.toContain("sk-secret-value");

    const clearKey = await pushMobileThoughtTranslatorToServer({
      connection: CONNECTION,
      patch: { clearApiKey: true },
      fetchImpl,
    });
    expect(clearKey.ok).toBe(true);
    expect(getThoughtTranslatorServerHasApiKey()).toBe(false);
    expect(seenPuts).toEqual([
      { thoughtTranslator: { apiKey: "sk-secret-value" } },
      { thoughtTranslator: { clearApiKey: true } },
    ]);

    // Also verifies raw GET/PUT helpers upload initial local mutations when server fields are absent.
    addMobileQuickPrompt({ title: "新本地模板", content: "本地内容" });
    updateThoughtTranslatorConfig({ mode: "machine" });
    const rawGet = await fetchMobilePersonalSync({ connection: CONNECTION, fetchImpl });
    expect(rawGet.ok).toBe(true);
    const rawPut = await pushMobilePersonalSync({
      connection: CONNECTION,
      patch: { quickPrompts: [] },
      fetchImpl,
    });
    expect(rawPut.ok).toBe(true);
  });

  it("persists unsent prompts across restart and merges independent server changes", async () => {
    const storage = createMemoryStorage();
    configureQuickPromptsStorage(storage.adapter);
    const local = addMobileQuickPrompt({ title: "Local", content: "mine" });
    await flushMobileQuickPromptsPersistence();
    __resetQuickPromptsForTests();
    configureQuickPromptsStorage(storage.adapter);
    const remote = { id: "remote", title: "Other", content: "theirs", tag: "" };
    const latest = { ...remote, content: "edited" };
    const base = {
      ok: true,
      version: 3,
      updatedAt: "2026-12-01T00:00:00.000Z",
      assistantReadWatermarks: {},
      quickPrompts: [remote],
    };
    const sent: unknown[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (_input, init) => {
      if (init?.method === "GET") return Response.json(base);
      const patch = JSON.parse(String(init?.body));
      sent.push(patch);
      if (sent.length === 1)
        return Response.json(
          {
            errorCode: "version_conflict",
            snapshot: { ...base, version: 4, quickPrompts: [latest] },
          },
          { status: 409 },
        );
      return Response.json({ ...base, version: 5, quickPrompts: patch.quickPrompts });
    });
    const result = await syncMobileQuickPromptsWithServer({ connection: CONNECTION, fetchImpl });
    expect(sent).toEqual([
      { expectedVersion: 3, quickPrompts: [local, remote] },
      { expectedVersion: 4, quickPrompts: [local, latest] },
    ]);
    expect(result).toEqual({ ok: true, prompts: [local, latest] });
  });

  it("syncs translateTitles bidirectionally and preserves up to 200 quick prompts", async () => {
    const promptStorage = createMemoryStorage();
    const translatorStorage = createMemoryStorage();
    configureQuickPromptsStorage(promptStorage.adapter);
    configureThoughtTranslatorStorage(translatorStorage.adapter);

    const remotePrompts = Array.from({ length: 210 }, (_, idx) => ({
      id: `prompt-${idx + 1}`,
      title: `模板 ${idx + 1}`,
      tag: "批量",
      content: `内容 ${idx + 1}`,
    }));

    const remoteFetch = vi.fn(async () =>
      makeJsonResponse({
        ok: true,
        version: 12,
        updatedAt: "2026-11-30T05:00:00.000Z",
        quickPrompts: remotePrompts,
        thoughtTranslator: {
          mode: "machine",
          view: "immersive",
          translateTitles: true,
          targetLang: "zh-CN",
          hasApiKey: false,
        },
        assistantReadWatermarks: {},
      }),
    ) as unknown as typeof fetch;

    const syncedPrompts = await syncMobileQuickPromptsWithServer({
      connection: CONNECTION,
      fetchImpl: remoteFetch,
    });
    expect(syncedPrompts.ok).toBe(true);
    expect(syncedPrompts.prompts).toHaveLength(200);
    expect(getMobileQuickPromptsSnapshot()).toHaveLength(200);
    expect(syncedPrompts.prompts[199]?.id).toBe("prompt-200");

    const syncedTranslator = await syncMobileThoughtTranslatorWithServer({
      connection: CONNECTION,
      fetchImpl: remoteFetch,
    });
    expect(syncedTranslator).toEqual({ ok: true, hasApiKey: false });
    expect(getThoughtTranslatorConfigSnapshot().translateTitles).toBe(true);

    // When server has no thoughtTranslator yet, initial local mutation pushes translateTitles too.
    __resetThoughtTranslatorStateForTests();
    configureThoughtTranslatorStorage(translatorStorage.adapter);
    updateThoughtTranslatorConfig({ mode: "machine", translateTitles: true });

    const pushedBodies: Array<Record<string, unknown>> = [];
    const emptyServerFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "GET") {
        return makeJsonResponse({
          ok: true,
          version: 1,
          updatedAt: "2026-11-30T05:01:00.000Z",
          assistantReadWatermarks: {},
        });
      }
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      pushedBodies.push(body);
      return makeJsonResponse({
        ok: true,
        version: 2,
        updatedAt: "2026-11-30T05:02:00.000Z",
        thoughtTranslator: {
          ...(body.thoughtTranslator as Record<string, unknown>),
          hasApiKey: false,
        },
        assistantReadWatermarks: {},
      });
    }) as unknown as typeof fetch;

    const initialPush = await syncMobileThoughtTranslatorWithServer({
      connection: CONNECTION,
      fetchImpl: emptyServerFetch,
    });
    expect(initialPush).toEqual({ ok: true, hasApiKey: false });
    expect(pushedBodies).toHaveLength(1);
    expect(pushedBodies[0]?.thoughtTranslator).toMatchObject({
      mode: "machine",
      translateTitles: true,
    });
  });
});
