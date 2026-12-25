import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { beforeEach, describe, expect, it, vi } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts";
import { verifyDpopProof } from "@t3tools/shared/dpop";
import { normalizeDpopHtu } from "@t3tools/shared/dpopCommon";

import {
  ALL_ASSISTANT_PRESETS,
  ASSISTANT_PRESET_CATALOG,
  buildAssistantConversationItems,
  buildMobileAssistantCards,
  assistantAvatarPreset,
  assistantAllowsDelegation,
  createAssistantPresetDraft,
  filterMobileAssistantHub,
  resolveAssistantVisual,
  resolveFallbackConversationId,
  type MobileAssistantThread,
} from "./assistantProfiles";
import {
  BARK_PUSH_CONFIG_PATH,
  BARK_PUSH_TEST_PATH,
  fetchBarkPushConfig,
  maskBarkServerUrl,
  normalizeAndValidateBarkUrl,
  saveBarkPushConfig,
  sendBarkPushTest,
} from "./barkPush";
import { shouldHighlightCompactAction } from "./contextLiquid";
import {
  buildCustomApiUrl,
  buildCustomAuthHeaders,
  fetchCustomApi,
  resolveCustomServerConnectionFromPrepared,
  type CustomDpopProofGenerator,
  type CustomServerConnection,
} from "./customHttp";
import { fetchSwarmBoardsSnapshot } from "./panoramicBoard";
import { fetchMobileSwarmBoards } from "./threadSwarm";
import {
  __resetPetPreferencesForTests,
  CELEBRATE_DURATION_MS,
  deriveMobilePetSessionStatus,
  getPetPreferencesSnapshot,
  IDLE_SLEEP_MS,
  PixelPetEngine,
  resolveOnDutyPetId,
  resolvePetFaction,
  setPixelPetEnabled,
  togglePetEnabled,
  togglePixelPetEnabled,
} from "./pet/petEngine";
import {
  ALL_PET_IDS,
  compilePixelMatrixToColorPaths,
  getMicroEffectColorPaths,
  getPetSpriteColorPaths,
  type PetPose,
} from "./pet/petSprites";
import {
  __resetThoughtTranslatorStateForTests,
  DEFAULT_THOUGHT_TRANSLATE_ENDPOINT,
  extractUniqueSourcePaths,
  getThoughtTranslationCacheSize,
  isAlreadyTargetChinese,
  parseSourcePathSpans,
  requestThoughtTranslation,
  updateThoughtTranslatorConfig,
} from "./thoughtTranslator";

const ENV_ID = EnvironmentId.make("env-mobile-test");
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

describe("customHttp helpers", () => {
  it("normalizes base URLs and builds Bearer / DPoP auth headers", () => {
    expect(buildCustomApiUrl("https://host.example.test/", "/api/custom/translate")).toBe(
      "https://host.example.test/api/custom/translate",
    );
    expect(
      buildCustomApiUrl("https://host.example.test/glimmer/", "api/custom/bark-push/test"),
    ).toBe("https://host.example.test/glimmer/api/custom/bark-push/test");
    expect(buildCustomApiUrl("ftp://host.example.test", "/api/custom/translate")).toBeNull();
    expect(buildCustomApiUrl("", "/api/custom/translate")).toBeNull();

    const headers = buildCustomAuthHeaders(TEST_CONNECTION, { includeJsonContentType: true });
    expect(headers.Authorization).toBe("Bearer secret-token-123");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers.Accept).toBe("application/json");

    const fromPrepared = resolveCustomServerConnectionFromPrepared({
      httpBaseUrl: "https://desktop.example.test",
      httpAuthorization: { _tag: "Bearer", token: "paired-tok" },
    });
    expect(fromPrepared).toEqual({
      httpBaseUrl: "https://desktop.example.test",
      bearerToken: "paired-tok",
    });

    const fixedEpochMs = Date.parse("2026-11-29T10:00:00.000Z");
    const fromDpopPrepared = resolveCustomServerConnectionFromPrepared({
      environmentId: ENV_ID,
      httpBaseUrl: "https://desktop-gkl51mt.tailf7574f.ts.net/",
      httpAuthorization: {
        _tag: "Dpop",
        accessToken: "dpop-tok-1",
        expiresAtEpochMs: fixedEpochMs + 60_000,
      },
    });
    expect(fromDpopPrepared).toEqual({
      httpBaseUrl: "https://desktop-gkl51mt.tailf7574f.ts.net/",
      authorizationHeader: "DPoP dpop-tok-1",
      dpop: {
        accessToken: "dpop-tok-1",
        environmentId: ENV_ID,
      },
    });
  });

  it("generates and attaches valid per-request RFC 9449 DPoP proofs across all custom APIs and retries once on 401 refresh", async () => {
    const fixedEpochMs = Date.parse("2026-11-29T10:00:00.000Z");
    const fixedEpochSeconds = Math.floor(fixedEpochMs / 1_000);
    const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("ec", {
      namedCurve: "P-256",
    });
    const publicJwk = publicKey.export({ format: "jwk" }) as {
      kty: "EC";
      crv: "P-256";
      x: string;
      y: string;
    };
    const encodeB64UrlJson = (value: unknown) =>
      Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
    const createDpopProof: CustomDpopProofGenerator = async ({ method, url, accessToken }) => {
      const htu = normalizeDpopHtu(url);
      if (htu === null) {
        throw new Error("Invalid DPoP URL");
      }
      const header = encodeB64UrlJson({
        typ: "dpop+jwt",
        alg: "ES256",
        jwk: { kty: "EC", crv: "P-256", x: publicJwk.x, y: publicJwk.y },
      });
      const ath = NodeCrypto.createHash("sha256").update(accessToken, "utf8").digest("base64url");
      const payload = encodeB64UrlJson({
        htm: method.toUpperCase(),
        htu,
        jti: NodeCrypto.randomUUID(),
        iat: fixedEpochSeconds,
        ath,
      });
      const signature = NodeCrypto.sign("sha256", Buffer.from(`${header}.${payload}`, "utf8"), {
        key: privateKey,
        dsaEncoding: "ieee-p1363",
      }).toString("base64url");
      return `${header}.${payload}.${signature}`;
    };

    const preparedConn = resolveCustomServerConnectionFromPrepared({
      environmentId: ENV_ID,
      httpBaseUrl: "https://desktop.example.ts.net",
      httpAuthorization: {
        _tag: "Dpop",
        accessToken: "dpop-access-token-1",
        expiresAtEpochMs: Date.parse("2099-01-01T00:00:00.000Z"),
      },
    })!;
    const dpopConnection: CustomServerConnection = {
      ...preparedConn,
      createDpopProof,
    };

    const verifiedCalls: Array<{
      readonly method: string;
      readonly url: string;
      readonly jti: string;
    }> = [];
    const verifyingFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = init?.headers as Record<string, string> | undefined;
      expect(headers?.Authorization).toMatch(/^DPoP /);
      expect(headers?.DPoP).toBeTruthy();

      const token = headers!.Authorization!.slice("DPoP ".length);
      const verified = verifyDpopProof({
        proof: headers!.DPoP!,
        method,
        url,
        nowEpochSeconds: fixedEpochSeconds,
        expectedAccessToken: token,
      });
      expect(verified.ok).toBe(true);
      if (verified.ok) {
        verifiedCalls.push({ method, url, jti: verified.jti });
      }

      if (url.includes(BARK_PUSH_CONFIG_PATH) && method === "GET") {
        return makeJsonResponse({
          ok: true,
          enabled: true,
          configured: true,
          serverUrl: "https://api.day.app/DpopTestKey123",
        });
      }
      if (url.includes(BARK_PUSH_CONFIG_PATH) && method === "POST") {
        return makeJsonResponse({
          ok: true,
          enabled: true,
          serverUrl: "https://api.day.app/DpopTestKey123",
        });
      }
      if (url.includes(BARK_PUSH_TEST_PATH)) {
        return makeJsonResponse({ ok: true, statusCode: 200 });
      }
      if (url.includes(DEFAULT_THOUGHT_TRANSLATE_ENDPOINT)) {
        return makeJsonResponse({ ok: true, translatedText: "已通过 DPoP 鉴权验证。" });
      }
      if (url.includes("/api/custom/swarm-boards")) {
        return makeJsonResponse({ scannedAt: "2026-11-29T10:00:00.000Z", boards: [] });
      }
      return makeJsonResponse({ ok: false }, 404);
    }) as unknown as typeof fetch;

    const getRes = await fetchBarkPushConfig({
      connection: dpopConnection,
      fetchImpl: verifyingFetch,
    });
    expect(getRes.ok).toBe(true);

    const saveRes = await saveBarkPushConfig({
      connection: dpopConnection,
      enabled: true,
      serverUrl: "https://api.day.app/DpopTestKey123",
      fetchImpl: verifyingFetch,
    });
    expect(saveRes.ok).toBe(true);

    const testRes = await sendBarkPushTest({
      connection: dpopConnection,
      fetchImpl: verifyingFetch,
    });
    expect(testRes.ok).toBe(true);

    __resetThoughtTranslatorStateForTests();
    const translateRes = await requestThoughtTranslation({
      text: "Verify DPoP proof signing for thought translation.",
      connection: dpopConnection,
      fetchImpl: verifyingFetch,
    });
    expect(translateRes.ok).toBe(true);

    const swarmRes = await fetchMobileSwarmBoards({
      connection: dpopConnection,
      fetchImpl: verifyingFetch,
    });
    expect(swarmRes.ok).toBe(true);

    const boardRes = await fetchSwarmBoardsSnapshot({
      connection: dpopConnection,
      fetchImpl: verifyingFetch,
    });
    expect(boardRes.ok).toBe(true);

    // Every call must use a fresh unique jti.
    expect(verifiedCalls).toHaveLength(6);
    expect(new Set(verifiedCalls.map((call) => call.jti)).size).toBe(6);

    // 401 triggers one refresh and re-signs with the renewed access token.
    let attempt = 0;
    const refreshFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      attempt += 1;
      const headers = init?.headers as Record<string, string>;
      const token = headers.Authorization!.slice("DPoP ".length);
      const verified = verifyDpopProof({
        proof: headers.DPoP!,
        method: "GET",
        url: String(input),
        nowEpochSeconds: fixedEpochSeconds,
        expectedAccessToken: token,
      });
      expect(verified.ok).toBe(true);
      if (attempt === 1) {
        expect(token).toBe("dpop-access-token-1");
        return makeJsonResponse({ ok: false, error: "expired" }, 401);
      }
      expect(token).toBe("dpop-access-token-2");
      return makeJsonResponse({ ok: true });
    }) as unknown as typeof fetch;

    const retryResponse = await fetchCustomApi({
      connection: {
        ...dpopConnection,
        refreshDpopToken: async ({ rejectedAccessToken }) => {
          expect(rejectedAccessToken).toBe("dpop-access-token-1");
          return { accessToken: "dpop-access-token-2" };
        },
      },
      pathname: BARK_PUSH_CONFIG_PATH,
      method: "GET",
      fetchImpl: refreshFetch,
    });
    expect(retryResponse.status).toBe(200);
    expect(attempt).toBe(2);
  });

  it("hides the misleading T3 Connect warning in LocalSettingsNotificationsRouteScreen", () => {
    const notificationsSource = NodeFS.readFileSync(
      NodePath.resolve(
        import.meta.dirname,
        "../features/settings/SettingsNotificationsRouteScreen.tsx",
      ),
      "utf8",
    );
    expect(notificationsSource).toContain(
      "<BarkPushSettingsCard environmentId={targetEnvironmentId} />",
    );
    expect(notificationsSource).not.toContain("Notifications require {product} in this app build.");
  });
});

describe("mobile pixel pet sprites & engine", () => {
  beforeEach(() => {
    __resetPetPreferencesForTests();
  });

  it("compiles all 4 pets and all poses into merged SVG color paths with flipX mirroring", () => {
    const poses: readonly PetPose[] = [
      "idle",
      "blink",
      "walkA",
      "walkB",
      "workA",
      "workB",
      "sleep",
      "cheer",
      "angry",
      "petted",
      "dragged",
      "approval",
    ];

    for (const petId of ALL_PET_IDS) {
      for (const pose of poses) {
        const normal = getPetSpriteColorPaths(petId, pose, false);
        const flipped = getPetSpriteColorPaths(petId, pose, true);
        expect(normal.length).toBeGreaterThan(0);
        expect(flipped.length).toBe(normal.length);
        for (const layer of normal) {
          expect(layer.color).toMatch(/^#[0-9A-Fa-f]{6}$/);
          expect(layer.d).toContain("M");
        }
      }
    }

    const tiny = compilePixelMatrixToColorPaths(["a..b"], { a: "#111111", b: "#222222" }, false);
    const tinyFlipped = compilePixelMatrixToColorPaths(
      ["a..b"],
      { a: "#111111", b: "#222222" },
      true,
    );
    expect(tiny.find((p) => p.color === "#111111")?.d).toBe("M0 0h1v1h-1Z");
    expect(tinyFlipped.find((p) => p.color === "#111111")?.d).toBe("M3 0h1v1h-1Z");
    expect(getMicroEffectColorPaths("heart").length).toBeGreaterThan(0);
  });

  it("maps model providers to pet factions and derives session status", () => {
    expect(resolvePetFaction({ model: "claude-opus-4" })).toBe("fox");
    expect(resolvePetFaction({ model: "gemini-pro-orchestrator-neon" })).toBe("cat");
    expect(resolvePetFaction({ model: "gpt-6.2-sol" })).toBe("owl");
    expect(resolvePetFaction({ provider: "acpRegistry_devin" })).toBe("owl");
    expect(resolvePetFaction({ model: "deepseek-r1" })).toBe("penguin");
    expect(resolveOnDutyPetId("cat", ["fox", "owl"])).toBe("fox");

    expect(deriveMobilePetSessionStatus({ hasPendingApproval: true, isThinking: true })).toBe(
      "approval",
    );
    expect(deriveMobilePetSessionStatus({ isThinking: true, isRunning: true })).toBe("thinking");
    expect(deriveMobilePetSessionStatus({ isRunning: true })).toBe("running");
    expect(deriveMobilePetSessionStatus({ latestRunStatus: "failed" })).toBe("error");
    expect(deriveMobilePetSessionStatus({ latestRunStatus: "cancelled", hasError: true })).toBe(
      "idle",
    );
  });

  it("handles thinking -> running -> idle celebration, approval, error calming, pokes, and sleep", () => {
    const engine = new PixelPetEngine(1_000);

    // 1. Initial idle
    engine.sync(
      {
        enabledPets: ALL_PET_IDS,
        factionPetId: "cat",
        status: "idle",
        threadKey: "t-1",
        mode: "vivid",
        reducedMotion: false,
        stageWidth: 360,
      },
      1_000,
    );
    expect(engine.getOnDutyPetId()).toBe("cat");
    expect(engine.isAsleep(1_000)).toBe(false);

    // 2. Enter thinking
    engine.sync(
      {
        enabledPets: ALL_PET_IDS,
        factionPetId: "cat",
        status: "thinking",
        threadKey: "t-1",
        mode: "vivid",
        reducedMotion: false,
        stageWidth: 360,
      },
      2_000,
    );
    const thinkingSnap = engine.getSnapshot(2_000);
    const catThinking = thinkingSnap.actors.find((actor) => actor.id === "cat");
    expect(catThinking?.pose).toMatch(/^work[AB]$/);
    expect(catThinking?.showThinkingSpark).toBe(true);
    expect(thinkingSnap.bubble?.text).toBe("认真思考中…");
    expect(engine.needsAnimation(2_000)).toBe(true);

    // 3. Running -> clean idle triggers celebrate
    engine.sync(
      {
        enabledPets: ALL_PET_IDS,
        factionPetId: "cat",
        status: "running",
        threadKey: "t-1",
        mode: "vivid",
        reducedMotion: false,
        stageWidth: 360,
      },
      3_000,
    );
    engine.sync(
      {
        enabledPets: ALL_PET_IDS,
        factionPetId: "cat",
        status: "idle",
        threadKey: "t-1",
        latestRunStatus: "completed",
        mode: "vivid",
        reducedMotion: false,
        stageWidth: 360,
      },
      4_000,
    );
    expect(engine.isCelebrating(4_100)).toBe(true);
    const celebrateSnap = engine.getSnapshot(4_100);
    expect(celebrateSnap.actors.every((actor) => actor.pose === "cheer")).toBe(true);
    expect(celebrateSnap.bubble?.text).toBe("大功告成！");

    // 4. Error -> poke calms on-duty pet
    const afterCelebrate = 4_000 + CELEBRATE_DURATION_MS + 500;
    engine.sync(
      {
        enabledPets: ALL_PET_IDS,
        factionPetId: "cat",
        status: "error",
        threadKey: "t-1",
        latestRunStatus: "failed",
        mode: "vivid",
        reducedMotion: false,
        stageWidth: 360,
      },
      afterCelebrate,
    );
    const errSnap = engine.getSnapshot(afterCelebrate);
    expect(errSnap.actors.find((a) => a.id === "cat")?.pose).toBe("angry");
    expect(errSnap.actors.find((a) => a.id === "cat")?.showAngerMark).toBe(true);

    engine.pokePet("cat", afterCelebrate + 200);
    const calmedSnap = engine.getSnapshot(afterCelebrate + 250);
    expect(calmedSnap.actors.find((a) => a.id === "cat")?.pose).toBe("petted");
    expect(calmedSnap.bubble?.text).toBe("好吧，原谅你啦~");

    // 5. Back to idle (failed run must NOT celebrate), then 4 pokes -> angry -> feed calms
    const tIdle = afterCelebrate + 3_000;
    engine.sync(
      {
        enabledPets: ALL_PET_IDS,
        factionPetId: "cat",
        status: "idle",
        threadKey: "t-1",
        latestRunStatus: "failed",
        mode: "vivid",
        reducedMotion: false,
        stageWidth: 360,
      },
      tIdle,
    );
    expect(engine.isCelebrating(tIdle)).toBe(false);

    engine.pokePet("owl", tIdle + 100);
    engine.pokePet("owl", tIdle + 300);
    engine.pokePet("owl", tIdle + 500);
    engine.pokePet("owl", tIdle + 700);
    expect(engine.getSnapshot(tIdle + 750).actors.find((a) => a.id === "owl")?.pose).toBe("angry");
    expect(engine.getSnapshot(tIdle + 750).bubble?.text).toBe("哼！要投喂才哄得好！");

    engine.feedPet("owl", "donut", tIdle + 900);
    expect(engine.getSnapshot(tIdle + 950).actors.find((a) => a.id === "owl")?.pose).toBe("petted");
    expect(engine.getSnapshot(tIdle + 950).bubble?.text).toBe("好吧，原谅你啦~");

    // 6. Idle long enough -> sleep at 0fps
    const sleepAt = tIdle + 900 + IDLE_SLEEP_MS + 3_000;
    engine.step(sleepAt);
    expect(engine.isAsleep(sleepAt)).toBe(true);
    expect(engine.needsAnimation(sleepAt)).toBe(false);
    expect(
      engine.getSnapshot(sleepAt).actors.every((a) => a.pose === "sleep" && a.showSleepZzz),
    ).toBe(true);

    // 7. Off mode hides actors
    engine.sync(
      {
        enabledPets: ALL_PET_IDS,
        factionPetId: "cat",
        status: "idle",
        threadKey: "t-1",
        mode: "off",
        reducedMotion: false,
        stageWidth: 360,
      },
      sleepAt + 100,
    );
    expect(engine.getSnapshot(sleepAt + 100).actors).toHaveLength(0);
  });

  it("manages pet switch preferences and guarantees at least one active pet", () => {
    // Pets are opt-in: a fresh install starts with them off.
    expect(getPetPreferencesSnapshot().enabled).toBe(false);
    expect(getPetPreferencesSnapshot().mode).toBe("off");
    togglePixelPetEnabled();
    expect(getPetPreferencesSnapshot().enabled).toBe(true);
    expect(getPetPreferencesSnapshot().mode).toBe("vivid");
    togglePixelPetEnabled();
    expect(getPetPreferencesSnapshot().enabled).toBe(false);
    expect(getPetPreferencesSnapshot().mode).toBe("off");

    setPixelPetEnabled(true);
    expect(getPetPreferencesSnapshot().enabled).toBe(true);
    expect(getPetPreferencesSnapshot().mode).toBe("vivid");

    togglePetEnabled("fox");
    togglePetEnabled("owl");
    togglePetEnabled("penguin");
    expect(getPetPreferencesSnapshot().enabledPets).toEqual(["cat"]);
    // Trying to disable the last remaining pet is ignored.
    togglePetEnabled("cat");
    expect(getPetPreferencesSnapshot().enabledPets).toEqual(["cat"]);
  });
});

describe("mobile thought translator", () => {
  beforeEach(() => {
    __resetThoughtTranslatorStateForTests();
  });

  it("sends authenticated translation requests, caches hits, and deduplicates in-flight calls", async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls += 1;
      const url = String(input);
      expect(url).toBe(`https://glimmer.example.test${DEFAULT_THOUGHT_TRANSLATE_ENDPOINT}`);
      expect((init?.headers as Record<string, string> | undefined)?.Authorization).toBe(
        "Bearer secret-token-123",
      );
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(body.mode).toBe("machine");
      expect(body.targetLang).toBe("zh-CN");
      expect(body.kind).toBe("thought");
      return makeJsonResponse({
        ok: true,
        translatedText: "正在检查 src/app.ts:42 中的类型定义。",
      });
    }) as unknown as typeof fetch;

    const text = "Checking type definitions in src/app.ts:42 before refactoring.";

    // Concurrent calls should deduplicate into a single HTTP request.
    const [first, second] = await Promise.all([
      requestThoughtTranslation({ text, connection: TEST_CONNECTION, fetchImpl: fetchMock }),
      requestThoughtTranslation({ text, connection: TEST_CONNECTION, fetchImpl: fetchMock }),
    ]);

    expect(calls).toBe(1);
    expect(first).toEqual({
      ok: true,
      translatedText: "正在检查 src/app.ts:42 中的类型定义。",
      fromCache: false,
    });
    expect(second).toEqual(first);
    expect(getThoughtTranslationCacheSize()).toBe(1);

    // Subsequent call hits local memory cache.
    const cached = await requestThoughtTranslation({
      text,
      connection: TEST_CONNECTION,
      fetchImpl: fetchMock,
    });
    expect(calls).toBe(1);
    expect(cached).toEqual({
      ok: true,
      translatedText: "正在检查 src/app.ts:42 中的类型定义。",
      fromCache: true,
    });

    // forceRetry bypasses cache.
    const retried = await requestThoughtTranslation({
      text,
      forceRetry: true,
      connection: TEST_CONNECTION,
      fetchImpl: fetchMock,
    });
    expect(calls).toBe(2);
    expect(retried.ok).toBe(true);
  });

  it("silently degrades to original text on network errors, HTTP failures, or missing connection", async () => {
    const source = "Analyzing the root cause of the mobile layout overflow.";

    const offline = await requestThoughtTranslation({
      text: source,
      connection: null,
    });
    expect(offline.ok).toBe(false);
    if (!offline.ok) {
      expect(offline.fallbackText).toBe(source);
    }

    const networkFailFetch = vi.fn(async () => {
      throw new Error("Network request failed");
    }) as unknown as typeof fetch;
    const netResult = await requestThoughtTranslation({
      text: source,
      connection: TEST_CONNECTION,
      fetchImpl: networkFailFetch,
    });
    expect(netResult.ok).toBe(false);
    if (!netResult.ok) {
      expect(netResult.fallbackText).toBe(source);
    }

    const serverErrorFetch = vi.fn(async () =>
      makeJsonResponse({ ok: false, message: "Upstream timed out" }, 504),
    ) as unknown as typeof fetch;
    const httpResult = await requestThoughtTranslation({
      text: source,
      connection: TEST_CONNECTION,
      fetchImpl: serverErrorFetch,
    });
    expect(httpResult.ok).toBe(false);
    if (!httpResult.ok) {
      expect(httpResult.fallbackText).toBe(source);
      expect(httpResult.error).toContain("Upstream timed out");
    }
  });

  it("skips streaming thoughts, already-Chinese thoughts, and parses source path spans", async () => {
    const fetchSpy = vi.fn() as unknown as typeof fetch;

    const streaming = await requestThoughtTranslation({
      text: "Planning next edits...",
      isStreaming: true,
      connection: TEST_CONNECTION,
      fetchImpl: fetchSpy,
    });
    expect(streaming.ok).toBe(false);
    if (!streaming.ok) expect(streaming.skipped).toBe(true);

    expect(
      isAlreadyTargetChinese("正在核对 `apps/mobile/src/custom/index.ts` 的导出", "zh-CN"),
    ).toBe(true);
    expect(
      isAlreadyTargetChinese("Checking apps/mobile/src/custom/index.ts exports", "zh-CN"),
    ).toBe(false);

    const chinese = await requestThoughtTranslation({
      text: "先检查 `src/custom/barkPush.ts` 中的地址校验逻辑。",
      connection: TEST_CONNECTION,
      fetchImpl: fetchSpy,
    });
    expect(chinese.ok).toBe(false);
    if (!chinese.ok) expect(chinese.skipped).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();

    updateThoughtTranslatorConfig({ mode: "off" });
    const disabled = await requestThoughtTranslation({
      text: "Still English text",
      connection: TEST_CONNECTION,
      fetchImpl: fetchSpy,
    });
    expect(disabled.ok).toBe(false);
    if (!disabled.ok) expect(disabled.skipped).toBe(true);

    const spans = parseSourcePathSpans(
      "Inspect apps/mobile/src/custom/pet/petEngine.ts:42 and ignore https://example.com/a.ts",
    );
    const paths = extractUniqueSourcePaths(
      "Inspect apps/mobile/src/custom/pet/petEngine.ts:42 and apps/mobile/src/custom/pet/petEngine.ts:42",
    );
    expect(spans.some((span) => span.kind === "path" && span.line === 42)).toBe(true);
    expect(paths).toHaveLength(1);
    expect(paths[0]?.path).toBe("apps/mobile/src/custom/pet/petEngine.ts");
  });
});

describe("mobile Bark push validation & API", () => {
  it("normalizes valid Bark URLs and rejects malformed or keyless URLs", () => {
    expect(normalizeAndValidateBarkUrl("  https://api.day.app/AbCdEf123456///  ")).toEqual({
      ok: true,
      normalizedUrl: "https://api.day.app/AbCdEf123456",
      isEmpty: false,
    });
    expect(normalizeAndValidateBarkUrl("http://192.168.1.20:8080/my-device-key/")).toEqual({
      ok: true,
      normalizedUrl: "http://192.168.1.20:8080/my-device-key",
      isEmpty: false,
    });
    expect(normalizeAndValidateBarkUrl("   ")).toEqual({
      ok: true,
      normalizedUrl: "",
      isEmpty: true,
    });

    expect(normalizeAndValidateBarkUrl("https://api.day.app").ok).toBe(false);
    expect(normalizeAndValidateBarkUrl("https://api.day.app/").ok).toBe(false);
    expect(normalizeAndValidateBarkUrl("ftp://api.day.app/key123").ok).toBe(false);
    expect(normalizeAndValidateBarkUrl("https://user:pass@api.day.app/key123").ok).toBe(false);
    expect(normalizeAndValidateBarkUrl("https://api.day.app/key with space").ok).toBe(false);
    expect(normalizeAndValidateBarkUrl("not-a-url").ok).toBe(false);

    expect(maskBarkServerUrl("https://api.day.app/AbCdEf123456")).toBe(
      "https://api.day.app/AbC****456",
    );
  });

  it("calls GET/POST bark-push endpoints with Bearer auth and guards invalid saves", async () => {
    const notificationEvents = { approval: true, input: false, completion: false, failure: true };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      expect((init?.headers as Record<string, string> | undefined)?.Authorization).toBe(
        "Bearer secret-token-123",
      );

      if (url.endsWith(BARK_PUSH_CONFIG_PATH) && method === "GET") {
        return makeJsonResponse({
          ok: true,
          enabled: true,
          configured: true,
          serverUrl: "https://api.day.app/AbCdEf123456",
          maskedUrl: "https://api.day.app/AbC****456",
          notificationEvents,
        });
      }
      if (url.endsWith(BARK_PUSH_CONFIG_PATH) && method === "POST") {
        const body = JSON.parse(String(init?.body)) as {
          enabled: boolean;
          serverUrl: string;
          notificationEvents: typeof notificationEvents;
        };
        return makeJsonResponse({
          ok: true,
          enabled: body.enabled,
          serverUrl: body.serverUrl,
          notificationEvents: body.notificationEvents,
          updatedAt: "2026-11-29T04:00:00.000Z",
        });
      }
      if (url.endsWith(BARK_PUSH_TEST_PATH) && method === "POST") {
        return makeJsonResponse({ ok: true, statusCode: 200 });
      }
      return makeJsonResponse({ ok: false, error: "Not found" }, 404);
    }) as unknown as typeof fetch;

    const fetched = await fetchBarkPushConfig({
      connection: TEST_CONNECTION,
      fetchImpl: fetchMock,
    });
    expect(fetched.ok).toBe(true);
    if (fetched.ok) {
      expect(fetched.config.enabled).toBe(true);
      expect(fetched.config.notificationEvents).toEqual(notificationEvents);
      expect(fetched.config.serverUrl).toBe("https://api.day.app/AbCdEf123456");
    }

    // Enabling without URL fails client-side before calling fetch.
    const invalidSave = await saveBarkPushConfig({
      connection: TEST_CONNECTION,
      enabled: true,
      serverUrl: "",
      fetchImpl: fetchMock,
    });
    expect(invalidSave.ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const saved = await saveBarkPushConfig({
      connection: TEST_CONNECTION,
      enabled: true,
      serverUrl: "https://api.day.app/NewKey999///",
      notificationEvents: { ...notificationEvents, input: true },
      fetchImpl: fetchMock,
    });
    expect(saved.ok).toBe(true);
    if (saved.ok) {
      expect(saved.config.serverUrl).toBe("https://api.day.app/NewKey999");
      expect(saved.config.notificationEvents).toEqual({ ...notificationEvents, input: true });
    }

    const tested = await sendBarkPushTest({
      connection: TEST_CONNECTION,
      fetchImpl: fetchMock,
    });
    expect(tested).toEqual({ ok: true, statusCode: 200 });
  });
});

describe("mobile assistant hub profiles & mapping", () => {
  it("uses a synced appearance and delegation choice, including assistants saved before either option existed", () => {
    const profile = createAssistantPresetDraft("development").profile;
    expect(assistantAvatarPreset(profile)).toBe("development");
    expect(assistantAllowsDelegation(profile)).toBe(true);
    const edited = { ...profile, avatarPreset: "design" as const, allowDelegation: false };
    expect(assistantAvatarPreset(edited)).toBe("design");
    expect(assistantAllowsDelegation(edited)).toBe(false);
    expect(assistantAllowsDelegation(undefined)).toBe(false);
  });

  it("provides all 7 core Glimmer assistant presets with localized metadata and distinct visuals", () => {
    expect(ALL_ASSISTANT_PRESETS).toEqual([
      "butler",
      "development",
      "slides",
      "writing",
      "intelligence",
      "research",
      "design",
    ]);

    const shapes = new Set<string>();
    for (const preset of ALL_ASSISTANT_PRESETS) {
      const def = ASSISTANT_PRESET_CATALOG[preset];
      const draft = createAssistantPresetDraft(preset);
      const visual = resolveAssistantVisual(preset);
      expect(draft.name).toBe(def.name);
      expect(draft.profile.role.length).toBeGreaterThan(4);
      expect(draft.profile.instructions.length).toBeGreaterThan(10);
      expect(visual.shape.path).toContain("M");
      shapes.add(visual.shape.id);
    }
    expect(shapes.size).toBe(7);

    // Custom non-preset assistants resolve deterministically by seed.
    const customA = resolveAssistantVisual(undefined, "thread-xyz");
    const customB = resolveAssistantVisual(undefined, "thread-xyz");
    expect(customA).toEqual(customB);
  });

  it("pins butler first, groups history, tracks unread & delegated tasks, and filters by query", () => {
    const threads: MobileAssistantThread[] = [
      {
        id: "t-dev",
        environmentId: ENV_ID,
        title: "代码开发",
        createdAt: "2026-11-29T01:00:00.000Z",
        updatedAt: "2026-11-29T03:00:00.000Z",
        assistantProfile: createAssistantPresetDraft("development").profile,
        assistantReply: {
          text: "已完成单元测试修复。",
          updatedAt: "2026-11-29T03:05:00.000Z",
        },
        modelSelection: { provider: "codex", model: "gpt-6.2-sol" },
        runtime: { status: "running" },
      },
      {
        id: "t-butler",
        environmentId: ENV_ID,
        title: "常驻管家",
        createdAt: "2026-11-28T10:00:00.000Z",
        updatedAt: "2026-11-29T02:00:00.000Z",
        lastVisitedAt: "2026-11-29T02:00:00.000Z",
        assistantProfile: createAssistantPresetDraft("butler").profile,
        assistantReply: {
          text: "所有并行任务已同步推进。",
          updatedAt: "2026-11-29T02:30:00.000Z",
        },
        modelSelection: { provider: "claudeAgent", model: "claude-opus-4" },
      },
      {
        id: "t-butler-conv-2",
        environmentId: ENV_ID,
        title: "移动端第二批统筹",
        createdAt: "2026-11-29T02:10:00.000Z",
        updatedAt: "2026-11-29T02:40:00.000Z",
        assistantConversationOf: "t-butler",
        assistantReply: {
          text: "四个模块已进入最终核验。",
          updatedAt: "2026-11-29T02:45:00.000Z",
        },
      },
      {
        id: "t-delegated-1",
        environmentId: ENV_ID,
        title: "实现原生像素小宠物",
        createdAt: "2026-11-29T02:15:00.000Z",
        updatedAt: "2026-11-29T02:50:00.000Z",
        delegatedFrom: { environmentId: ENV_ID, threadId: "t-butler-conv-2" } as never,
        hasPendingApprovals: true,
        modelSelection: { provider: "antigravity", model: "gemini-4-neon" },
      },
    ];

    const hub = buildMobileAssistantCards({
      threads,
      environmentId: ENV_ID,
      localVisitsByKey: {
        [`${ENV_ID}:t-dev`]: "2026-11-29T03:00:00.000Z",
      },
    });

    // Butler is always pinned before other assistants even if dev is newer.
    expect(hub.configured.map((item) => item.thread.id)).toEqual(["t-butler", "t-dev"]);
    expect(hub.configured[0]?.isButler).toBe(true);
    expect(hub.configured[0]?.conversationCount).toBe(2);
    expect(hub.configured[0]?.subtitle).toBe("四个模块已进入最终核验。");
    expect(hub.configured[0]?.unread).toBe(true);

    expect(hub.configured[1]?.mood).toBe("working");
    expect(hub.configured[1]?.unread).toBe(true);

    // Remaining 5 uninstalled presets are surfaced for quick creation.
    expect(hub.presets.map((item) => item.preset)).toEqual([
      "slides",
      "writing",
      "intelligence",
      "research",
      "design",
    ]);

    // Delegated child task linked through butler's follow-up conversation.
    expect(hub.tasks).toHaveLength(1);
    expect(hub.tasks[0]?.thread.id).toBe("t-delegated-1");
    expect(hub.tasks[0]?.assistant.id).toBe("t-butler");
    expect(hub.tasks[0]?.status).toBe("waiting");

    // Legacy subagents that wrongly inherited assistantConversationOf must never hijack butler history.
    const contaminatedSubagent: MobileAssistantThread = {
      id: "t-subagent-contaminated",
      environmentId: ENV_ID,
      title: "情报员：调研美国独享静态家宽",
      createdAt: "2026-11-29T03:00:00.000Z",
      updatedAt: "2026-11-29T03:05:00.000Z",
      assistantConversationOf: "t-butler",
      lineage: {
        relationshipToParent: "subagent",
        parentThreadId: "t-butler-conv-2",
      },
    };
    const hubWithContaminatedSubagent = buildMobileAssistantCards({
      threads: [...threads, contaminatedSubagent],
      environmentId: ENV_ID,
    });
    expect(hubWithContaminatedSubagent.configured[0]?.history.map((item) => item.id)).toEqual([
      "t-butler-conv-2",
      "t-butler",
    ]);
    expect(hubWithContaminatedSubagent.tasks.map((task) => task.thread.id)).toContain(
      "t-subagent-contaminated",
    );

    // Search & filter
    const filteredSlides = filterMobileAssistantHub({
      configured: hub.configured,
      presets: hub.presets,
      tasks: hub.tasks,
      filter: "assistants",
      query: "ppt",
    });
    expect(filteredSlides.configured).toHaveLength(0);
    expect(filteredSlides.presets.map((p) => p.preset)).toEqual(["slides"]);
    expect(filteredSlides.tasks).toHaveLength(0);

    const filteredDelegated = filterMobileAssistantHub({
      configured: hub.configured,
      presets: hub.presets,
      tasks: hub.tasks,
      filter: "delegated",
      query: "像素小宠物",
    });
    expect(filteredDelegated.configured).toHaveLength(0);
    expect(filteredDelegated.presets).toHaveLength(0);
    expect(filteredDelegated.tasks).toHaveLength(1);
  });

  it("excludes subagent and delegated child threads from configured assistants even with inherited assistantProfile", () => {
    const butlerProfile = {
      kind: "butler" as const,
      role: "统筹跨项目目标与委派",
      preset: "butler" as const,
    };
    const hub = buildMobileAssistantCards({
      environmentId: ENV_ID,
      threads: [
        {
          id: "t-butler",
          environmentId: ENV_ID,
          title: "常驻管家",
          createdAt: "2026-11-29T01:00:00.000Z",
          updatedAt: "2026-11-29T02:00:00.000Z",
          assistantProfile: butlerProfile,
        },
        {
          id: "t-swarm-worker",
          environmentId: ENV_ID,
          title: "@board-dev",
          createdAt: "2026-11-29T02:01:00.000Z",
          updatedAt: "2026-11-29T02:05:00.000Z",
          assistantProfile: butlerProfile,
          lineage: { parentThreadId: "t-butler", relationshipToParent: "subagent" },
        },
        {
          id: "t-delegated-child",
          environmentId: ENV_ID,
          title: "代码开发：临时任务",
          createdAt: "2026-11-29T02:02:00.000Z",
          updatedAt: "2026-11-29T02:06:00.000Z",
          assistantProfile: butlerProfile,
          delegatedFrom: { environmentId: ENV_ID, threadId: "t-butler" } as never,
        },
      ],
    });
    expect(hub.configured.map((item) => item.thread.id)).toEqual(["t-butler"]);
    expect(hub.tasks.map((item) => item.thread.id)).toEqual([
      "t-delegated-child",
      "t-swarm-worker",
    ]);
  });

  it("collects, filters, sorts assistant conversations by latest activity and resolves delete fallback targets", () => {
    const otherEnvId = EnvironmentId.make("env-other");
    const nowMs = Date.parse("2026-12-02T10:00:00.000Z");

    const threads: MobileAssistantThread[] = [
      {
        id: "t-butler",
        environmentId: ENV_ID,
        title: "常驻管家",
        createdAt: "2026-12-01T08:00:00.000Z",
        updatedAt: "2026-12-02T09:50:00.000Z",
        assistantProfile: createAssistantPresetDraft("butler").profile,
        assistantReply: {
          text: "主线进展已汇总完毕。",
          updatedAt: "2026-12-02T09:55:00.000Z",
        },
        hasPendingApprovals: true,
      },
      {
        id: "t-conv-running",
        environmentId: ENV_ID,
        title: "移动端对话切换排查",
        createdAt: "2026-12-02T09:00:00.000Z",
        updatedAt: "2026-12-02T09:59:40.000Z",
        latestUserMessageAt: "2026-12-02T09:59:40.000Z",
        assistantConversationOf: "t-butler",
        runtime: { status: "running" },
      },
      {
        id: "t-conv-error",
        environmentId: ENV_ID,
        title: "常驻管家",
        createdAt: "2026-12-02T08:30:00.000Z",
        updatedAt: "2026-12-02T08:45:00.000Z",
        assistantConversationOf: "t-butler",
        latestRun: { status: "failed" },
      },
      {
        id: "t-conv-idle",
        environmentId: ENV_ID,
        title: "   ",
        createdAt: "2026-12-01T10:00:00.000Z",
        updatedAt: "2026-12-01T10:00:00.000Z",
        assistantConversationOf: "t-butler",
      },
      {
        id: "t-conv-deleted",
        environmentId: ENV_ID,
        title: "已删除对话",
        createdAt: "2026-12-02T09:59:50.000Z",
        updatedAt: "2026-12-02T09:59:50.000Z",
        deletedAt: "2026-12-02T09:59:55.000Z",
        assistantConversationOf: "t-butler",
      },
      {
        id: "t-conv-archived",
        environmentId: ENV_ID,
        title: "已归档对话",
        createdAt: "2026-12-02T09:59:50.000Z",
        updatedAt: "2026-12-02T09:59:50.000Z",
        archivedAt: "2026-12-02T09:59:55.000Z",
        assistantConversationOf: "t-butler",
      },
      {
        id: "t-conv-other-env",
        environmentId: otherEnvId,
        title: "另一台主机对话",
        createdAt: "2026-12-02T09:59:50.000Z",
        updatedAt: "2026-12-02T09:59:50.000Z",
        assistantConversationOf: "t-butler",
      },
      {
        id: "t-conv-other-assistant",
        environmentId: ENV_ID,
        title: "别的助手对话",
        createdAt: "2026-12-02T09:59:50.000Z",
        updatedAt: "2026-12-02T09:59:50.000Z",
        assistantConversationOf: "t-dev",
      },
      {
        id: "t-delegated-subagent",
        environmentId: ENV_ID,
        title: "交办子任务",
        createdAt: "2026-12-02T09:59:50.000Z",
        updatedAt: "2026-12-02T09:59:50.000Z",
        assistantConversationOf: "t-butler",
        delegatedFrom: { environmentId: ENV_ID, threadId: "t-butler" } as never,
      },
    ];

    const items = buildAssistantConversationItems({
      threads,
      environmentId: ENV_ID,
      assistantThreadId: "t-butler",
      nowMs,
    });

    expect(items.map((item) => item.id)).toEqual([
      "t-conv-running",
      "t-butler",
      "t-conv-error",
      "t-conv-idle",
    ]);
    expect(items.map((item) => item.title)).toEqual([
      "移动端对话切换排查",
      "主对话",
      "新对话",
      "新对话",
    ]);
    expect(items.map((item) => item.isRoot)).toEqual([false, true, false, false]);
    expect(items.map((item) => item.status)).toEqual(["running", "waiting", "error", "idle"]);
    expect(items[0]?.relativeTime).toBe("刚刚");
    expect(items[1]?.relativeTime).toBe("5 分钟前");
    expect(items[1]?.preview).toBe("主线进展已汇总完毕。");

    // Root conversation keeps custom independent title when explicitly distinct from assistantName.
    const withIndependentRootTitle = buildAssistantConversationItems({
      threads: [
        {
          ...threads[0]!,
          title: "年度规划主线",
        },
      ],
      environmentId: ENV_ID,
      assistantThreadId: "t-butler",
      assistantName: "常驻管家",
      nowMs,
    });
    expect(withIndependentRootTitle[0]?.title).toBe("年度规划主线");
    expect(withIndependentRootTitle[0]?.isRoot).toBe(true);

    // Deleting a non-current conversation keeps currentConversationId unchanged.
    expect(
      resolveFallbackConversationId({
        conversations: items,
        currentConversationId: "t-butler",
        deletedConversationId: "t-conv-error",
        assistantThreadId: "t-butler",
      }),
    ).toBe("t-butler");

    // Deleting the currently active child conversation falls back to the newest remaining conversation.
    expect(
      resolveFallbackConversationId({
        conversations: items,
        currentConversationId: "t-conv-running",
        deletedConversationId: "t-conv-running",
        assistantThreadId: "t-butler",
      }),
    ).toBe("t-butler");

    // Deleting a current conversation when another child is newest falls back to that newest child.
    expect(
      resolveFallbackConversationId({
        conversations: [items[0]!, items[2]!, items[1]!],
        currentConversationId: "t-conv-running",
        deletedConversationId: "t-conv-running",
        assistantThreadId: "t-butler",
      }),
    ).toBe("t-conv-error");

    // Deleting the sole listed child conversation falls back to assistantThreadId even if root wasn't in the slice.
    expect(
      resolveFallbackConversationId({
        conversations: [items[0]!],
        currentConversationId: "t-conv-running",
        deletedConversationId: "t-conv-running",
        assistantThreadId: "t-butler",
      }),
    ).toBe("t-butler");
  });

  it("highlights one-tap /compact action when context usage reaches warning or danger thresholds", () => {
    expect(shouldHighlightCompactAction({ hasData: false, level: "danger" })).toBe(false);
    expect(shouldHighlightCompactAction({ hasData: true, level: "normal" })).toBe(false);
    expect(shouldHighlightCompactAction({ hasData: true, level: "warning" })).toBe(true);
    expect(shouldHighlightCompactAction({ hasData: true, level: "danger" })).toBe(true);
  });
});
