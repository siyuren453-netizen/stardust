// @effect-diagnostics nodeBuiltinImport:off -- Tests inspect persisted JSON and encrypted secret files on disk.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as EffectNodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import { describe } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { SECRET_REDACTED } from "../settingsSecrets.ts";
import { makePersonalSyncRoutes } from "./personalSyncRoute.ts";
import {
  PersonalSyncService,
  decryptPersonalSyncSecret,
  encryptPersonalSyncSecret,
  isRedactedSecretPlaceholder,
  makePersonalSyncServiceForDir,
  mergeAssistantReadWatermarks,
  validatePersonalSyncPatch,
} from "./personalSyncService.ts";

function buildRouteHandler(
  service: PersonalSyncService["Service"],
  credential: "operate" | "read" | "none",
) {
  const authLayer = Layer.mock(EnvironmentAuth.EnvironmentAuth)({
    authenticateHttpRequest: () =>
      credential === "none"
        ? Effect.fail(new EnvironmentAuth.ServerAuthInvalidCredentialError({}))
        : Effect.succeed({
            sessionId: AuthSessionId.make("personal-sync-test"),
            subject: "test",
            method: "browser-session-cookie",
            scopes:
              credential === "operate"
                ? [AuthOrchestrationReadScope, AuthOrchestrationOperateScope]
                : [AuthOrchestrationReadScope],
          } as EnvironmentAuth.AuthenticatedSession),
  });

  const services = Layer.mergeAll(
    Layer.succeed(PersonalSyncService, service),
    authLayer,
    NodeServices.layer,
    NodeHttpPlatform.layer,
  );
  return HttpRouter.toWebHandler(
    makePersonalSyncRoutes().pipe(HttpRouter.provideRequest(services)),
    { disableLogger: true },
  );
}

describe("PersonalSync pure helpers & encryption", () => {
  it("seals and unseals secrets with AES-256-GCM without exposing plaintext bytes", () => {
    const key = NodeCrypto.randomBytes(32);
    const plaintext = "sk-live-super-secret-thought-translator-key-987654";
    const sealed = encryptPersonalSyncSecret(key, plaintext);

    expect(Buffer.from(sealed).toString("utf8")).not.toContain(plaintext);
    expect(decryptPersonalSyncSecret(key, sealed)).toBe(plaintext);

    const wrongKey = NodeCrypto.randomBytes(32);
    expect(decryptPersonalSyncSecret(wrongKey, sealed)).toBeNull();

    const tampered = Uint8Array.from(sealed);
    tampered[tampered.byteLength - 1] = (tampered[tampered.byteLength - 1] ?? 0) ^ 0xff;
    expect(decryptPersonalSyncSecret(key, tampered)).toBeNull();
  });

  it("detects redacted secret placeholders without rejecting real keys", () => {
    expect(isRedactedSecretPlaceholder(SECRET_REDACTED)).toBe(true);
    expect(isRedactedSecretPlaceholder("••••••")).toBe(true);
    expect(isRedactedSecretPlaceholder("******")).toBe(true);
    expect(isRedactedSecretPlaceholder("sk-live-123")).toBe(false);
    expect(isRedactedSecretPlaceholder("")).toBe(false);
  });

  it("merges assistantReadWatermarks monotonically with Math.max", () => {
    const first = mergeAssistantReadWatermarks(
      { "thread-a": 1000, "thread-b": 5000 },
      { "thread-a": 2500, "thread-b": 3000, "thread-c": 800 },
    );
    expect(first.changed).toBe(true);
    expect(first.merged).toEqual({
      "thread-a": 2500,
      "thread-b": 5000,
      "thread-c": 800,
    });

    const stale = mergeAssistantReadWatermarks(first.merged, {
      "thread-a": 1200,
      "thread-b": 5000,
    });
    expect(stale.changed).toBe(false);
    expect(stale.merged).toEqual(first.merged);
  });

  it("validates patch payload shapes and rejects invalid fields", () => {
    expect(validatePersonalSyncPatch(null).ok).toBe(false);
    expect(validatePersonalSyncPatch([]).ok).toBe(false);
    expect(validatePersonalSyncPatch({ quickPrompts: "not-an-array" }).ok).toBe(false);
    expect(validatePersonalSyncPatch({ thoughtTranslator: { mode: "unknown" } }).ok).toBe(false);
    expect(validatePersonalSyncPatch({ thoughtTranslator: { view: "side" } }).ok).toBe(false);
    expect(validatePersonalSyncPatch({ assistantReadWatermarks: { a: -1 } }).ok).toBe(false);
    expect(validatePersonalSyncPatch({ assistantReadWatermarks: { a: "100" } }).ok).toBe(false);

    for (const expectedVersion of [-1, 1.5, null, "1"]) {
      expect(validatePersonalSyncPatch({ expectedVersion, quickPrompts: [] }).ok).toBe(false);
    }
    const valid = validatePersonalSyncPatch({
      quickPrompts: [{ id: "p1", title: "审阅", tag: "代码", content: "请逐行检查" }],
      thoughtTranslator: {
        mode: "llm",
        view: "bilingual",
        targetLang: "zh-CN",
        baseUrl: "https://api.example.com/v1",
        model: "gpt-4o-mini",
        apiKey: "sk-test",
      },
      assistantReadWatermarks: { "thread-1": 1760000000000 },
    });
    expect(valid.ok).toBe(true);
  });
});

describe("PersonalSyncService encrypted persistence & HTTP routes", () => {
  it.effect("migrates the encrypted key and restores it when sync metadata cannot be saved", () => {
    const envLayer = ServerSecretStore.layer.pipe(
      Layer.provideMerge(
        ServerConfig.layerTest(process.cwd(), { prefix: "t3-personal-sync-legacy-" }),
      ),
      Layer.provideMerge(Layer.mergeAll(NodeServices.layer, EffectNodeCrypto.layer)),
    );
    return Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const secrets = yield* ServerSecretStore.ServerSecretStore;
      const secretName = "personal-sync-thought-translator-api-key";
      const legacyKeyName = "personal-sync-encryption-key";
      const legacyMaster = NodeCrypto.randomBytes(32);
      const apiKey = "legacy-api-key";
      yield* secrets.set(legacyKeyName, legacyMaster);
      yield* secrets.set(secretName, encryptPersonalSyncSecret(legacyMaster, apiKey));

      const service = yield* makePersonalSyncServiceForDir(stateDir);
      const current = yield* service.getState;
      expect((yield* service.getThoughtTranslatorCredentials).apiKey).toBe(apiKey);
      expect((yield* secrets.get(legacyKeyName))._tag).toBe("None");
      const migratedSecret = yield* secrets.get(secretName);

      yield* Effect.promise(() => NodeFSP.mkdir(NodePath.join(stateDir, "personal-sync.json")));
      for (const thoughtTranslator of [{ apiKey: "new-api-key" }, { clearApiKey: true }]) {
        const failure = yield* service.patchState({ thoughtTranslator }).pipe(Effect.flip);
        expect(failure._tag).toBe("PersonalSyncPersistenceError");
        expect(yield* service.getState).toEqual(current);
        expect((yield* service.getThoughtTranslatorCredentials).apiKey).toBe(apiKey);
        expect(yield* secrets.get(secretName)).toEqual(migratedSecret);
      }
    }).pipe(Effect.provide(envLayer));
  });

  it.effect(
    "persists state to stateDir, stores apiKey via ServerSecretStore, keeps it out of sync JSON, and merges watermarks across restarts",
    () => {
      const envLayer = ServerSecretStore.layer.pipe(
        Layer.provideMerge(
          ServerConfig.layerTest(process.cwd(), { prefix: "t3-personal-sync-test-" }),
        ),
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, EffectNodeCrypto.layer)),
      );

      return Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const service = yield* makePersonalSyncServiceForDir(config.stateDir);

        const initial = yield* service.getState;
        expect(initial.version).toBe(0);
        expect(initial.quickPrompts).toBeUndefined();
        expect(initial.thoughtTranslator).toBeUndefined();
        expect(initial.assistantReadWatermarks).toEqual({});

        const secretKey = "sk-personal-sync-plaintext-must-never-leak-778899";
        const afterFirstPut = yield* service.patchState({
          quickPrompts: [{ id: "q1", title: "快速总结", tag: "常用", content: "用三句话总结改动" }],
          thoughtTranslator: {
            mode: "llm",
            view: "bilingual",
            targetLang: "zh-CN",
            baseUrl: "https://api.openai.com/v1",
            model: "gpt-4o-mini",
            apiKey: secretKey,
          },
          assistantReadWatermarks: {
            "thread-1": 1000,
            "thread-2": 2000,
          },
        });

        expect(afterFirstPut.version).toBe(1);
        expect(afterFirstPut.quickPrompts).toEqual([
          { id: "q1", title: "快速总结", tag: "常用", content: "用三句话总结改动" },
        ]);
        expect(afterFirstPut.thoughtTranslator).toEqual({
          mode: "llm",
          view: "bilingual",
          targetLang: "zh-CN",
          baseUrl: "https://api.openai.com/v1",
          model: "gpt-4o-mini",
          hasApiKey: true,
        });
        expect("apiKey" in (afterFirstPut.thoughtTranslator ?? {})).toBe(false);
        expect(JSON.stringify(afterFirstPut)).not.toContain(secretKey);

        // The sync file contains no key.
        const persistedJsonRaw = yield* Effect.promise(() =>
          NodeFSP.readFile(NodePath.join(config.stateDir, "personal-sync.json"), "utf8"),
        );
        expect(persistedJsonRaw).not.toContain(secretKey);
        expect(persistedJsonRaw).not.toContain("apiKey");

        const secretBytes = yield* Effect.promise(() =>
          NodeFSP.readFile(
            NodePath.join(config.secretsDir, "personal-sync-thought-translator-api-key.bin"),
          ),
        );
        expect(secretBytes.toString("utf8").endsWith(secretKey)).toBe(true);

        // Partial patch with redacted placeholder preserves stored key & merges watermarks monotonically.
        const afterPartialPut = yield* service.patchState({
          thoughtTranslator: {
            model: "gpt-4.1-mini",
            apiKey: SECRET_REDACTED,
          },
          assistantReadWatermarks: {
            "thread-1": 500, // older timestamp must NOT regress
            "thread-2": 4500,
            "thread-3": 900,
          },
        });
        expect(afterPartialPut.version).toBe(2);
        expect(afterPartialPut.thoughtTranslator).toEqual({
          mode: "llm",
          view: "bilingual",
          targetLang: "zh-CN",
          baseUrl: "https://api.openai.com/v1",
          model: "gpt-4.1-mini",
          hasApiKey: true,
        });
        expect(afterPartialPut.assistantReadWatermarks).toEqual({
          "thread-1": 1000,
          "thread-2": 4500,
          "thread-3": 900,
        });

        // Simulate server restart against the same stateDir + ServerSecretStore.
        const restartedService = yield* makePersonalSyncServiceForDir(config.stateDir);
        const restoredState = yield* restartedService.getState;
        expect(restoredState.version).toBe(2);
        expect(restoredState.thoughtTranslator?.hasApiKey).toBe(true);
        expect(restoredState.thoughtTranslator?.model).toBe("gpt-4.1-mini");
        expect(restoredState.assistantReadWatermarks).toEqual({
          "thread-1": 1000,
          "thread-2": 4500,
          "thread-3": 900,
        });

        const credentials = yield* restartedService.getThoughtTranslatorCredentials;
        expect(credentials).toEqual({
          baseUrl: "https://api.openai.com/v1",
          model: "gpt-4.1-mini",
          apiKey: secretKey,
          hasApiKey: true,
        });

        // clearApiKey removes the encrypted secret cleanly.
        const afterClear = yield* restartedService.patchState({
          thoughtTranslator: { clearApiKey: true },
        });
        expect(afterClear.version).toBe(3);
        expect(afterClear.thoughtTranslator?.hasApiKey).toBe(false);
        const credentialsAfterClear = yield* restartedService.getThoughtTranslatorCredentials;
        expect(credentialsAfterClear.apiKey).toBe("");
        expect(credentialsAfterClear.hasApiKey).toBe(false);
      }).pipe(Effect.provide(envLayer));
    },
  );

  it.effect(
    "enforces AuthOrchestrationOperateScope on GET/PUT /api/custom/personal-sync and honors response contract",
    () => {
      const envLayer = ServerSecretStore.layer.pipe(
        Layer.provideMerge(
          ServerConfig.layerTest(process.cwd(), { prefix: "t3-personal-sync-route-test-" }),
        ),
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, EffectNodeCrypto.layer)),
      );

      return Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const service = yield* makePersonalSyncServiceForDir(config.stateDir);

        const unauth = buildRouteHandler(service, "none");
        try {
          const getRes = yield* Effect.promise(() =>
            unauth.handler(new Request("http://127.0.0.1/api/custom/personal-sync")),
          );
          expect(getRes.status).toBe(401);

          const putRes = yield* Effect.promise(() =>
            unauth.handler(
              new Request("http://127.0.0.1/api/custom/personal-sync", {
                method: "PUT",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ assistantReadWatermarks: { t1: 100 } }),
              }),
            ),
          );
          expect(putRes.status).toBe(401);
        } finally {
          yield* Effect.promise(() => unauth.dispose());
        }

        const readOnly = buildRouteHandler(service, "read");
        try {
          const getRes = yield* Effect.promise(() =>
            readOnly.handler(new Request("http://127.0.0.1/api/custom/personal-sync")),
          );
          expect(getRes.status).toBe(403);

          const putRes = yield* Effect.promise(() =>
            readOnly.handler(
              new Request("http://127.0.0.1/api/custom/personal-sync", {
                method: "PUT",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ assistantReadWatermarks: { t1: 100 } }),
              }),
            ),
          );
          expect(putRes.status).toBe(403);
        } finally {
          yield* Effect.promise(() => readOnly.dispose());
        }

        const authorized = buildRouteHandler(service, "operate");
        try {
          const invalidRes = yield* Effect.promise(() =>
            authorized.handler(
              new Request("http://127.0.0.1/api/custom/personal-sync", {
                method: "PUT",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ thoughtTranslator: { mode: "bogus" } }),
              }),
            ),
          );
          expect(invalidRes.status).toBe(400);

          const apiKey = "sk-route-encrypted-key-321";
          const putRes = yield* Effect.promise(() =>
            authorized.handler(
              new Request("http://127.0.0.1/api/custom/personal-sync", {
                method: "PUT",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  quickPrompts: [{ id: "p1", title: "测试", tag: "QA", content: "跑定向测试" }],
                  thoughtTranslator: {
                    mode: "llm",
                    view: "immersive",
                    targetLang: "zh-CN",
                    baseUrl: "https://api.example.com/v1",
                    model: "gpt-4o-mini",
                    apiKey,
                  },
                  assistantReadWatermarks: { "bot-1": 12345 },
                }),
              }),
            ),
          );
          expect(putRes.status).toBe(200);
          expect(putRes.headers.get("cache-control")).toBe("no-store");
          const putBody = (yield* Effect.promise(() => putRes.json())) as Record<string, unknown>;
          expect(putBody.ok).toBe(true);
          expect(putBody.version).toBe(1);
          expect(typeof putBody.updatedAt).toBe("string");
          expect(JSON.stringify(putBody)).not.toContain(apiKey);
          expect(putBody.thoughtTranslator).toEqual({
            mode: "llm",
            view: "immersive",
            targetLang: "zh-CN",
            baseUrl: "https://api.example.com/v1",
            model: "gpt-4o-mini",
            hasApiKey: true,
          });
          expect(putBody.assistantReadWatermarks).toEqual({ "bot-1": 12345 });

          const blindReplace = yield* Effect.promise(() =>
            authorized.handler(
              new Request("http://127.0.0.1/api/custom/personal-sync", {
                method: "PUT",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ quickPrompts: [] }),
              }),
            ),
          );
          expect(blindReplace.status).toBe(409);
          expect(yield* Effect.promise(() => blindReplace.json())).toMatchObject({
            errorCode: "version_conflict",
            snapshot: { version: 1, quickPrompts: putBody.quickPrompts },
          });

          const competingWrite = (id: string) =>
            authorized.handler(
              new Request("http://127.0.0.1/api/custom/personal-sync", {
                method: "PUT",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ expectedVersion: 1, assistantReadWatermarks: { [id]: 1 } }),
              }),
            );
          const responses = yield* Effect.promise(() =>
            Promise.all([competingWrite("a"), competingWrite("b")]),
          );
          expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
          const conflict = yield* Effect.promise(() =>
            responses.find((response) => response.status === 409)!.json(),
          );
          expect(conflict).toMatchObject({
            ok: false,
            errorCode: "version_conflict",
            snapshot: { version: 2 },
          });
          expect(JSON.stringify(conflict)).not.toContain(apiKey);

          const getRes = yield* Effect.promise(() =>
            authorized.handler(new Request("http://127.0.0.1/api/custom/personal-sync")),
          );
          expect(getRes.status).toBe(200);
          expect(getRes.headers.get("cache-control")).toBe("no-store");
          const getBody = (yield* Effect.promise(() => getRes.json())) as Record<string, unknown>;
          const { ok, ...snapshot } = getBody;
          expect(ok).toBe(true);
          expect(conflict).toMatchObject({ snapshot });
        } finally {
          yield* Effect.promise(() => authorized.dispose());
        }
      }).pipe(Effect.provide(envLayer));
    },
  );

  it.effect(
    "publishes change events to subscribers on persisted writes and stops after unsubscribe",
    () => {
      const envLayer = ServerSecretStore.layer.pipe(
        Layer.provideMerge(
          ServerConfig.layerTest(process.cwd(), { prefix: "t3-personal-sync-sub-test-" }),
        ),
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, EffectNodeCrypto.layer)),
      );
      return Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const service = yield* makePersonalSyncServiceForDir(config.stateDir);
        const events: Array<{ readonly version: number; readonly updatedAt: string }> = [];
        const unsubscribe = service.subscribe((event) => {
          events.push(event);
        });
        yield* service.patchState({ assistantReadWatermarks: { "t-1": 100 } });
        // No-op write (stale watermark) should not publish.
        yield* service.patchState({ assistantReadWatermarks: { "t-1": 50 } });
        expect(events).toHaveLength(1);
        expect(events[0]?.version).toBe(1);

        unsubscribe();
        yield* service.patchState({ assistantReadWatermarks: { "t-1": 200 } });
        expect(events).toHaveLength(1);
      }).pipe(Effect.provide(envLayer));
    },
  );
});
