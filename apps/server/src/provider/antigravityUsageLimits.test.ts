import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Layer from "effect/Layer";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";
import { FetchHttpClient, HttpClient, HttpClientError, HttpClientResponse } from "effect/http";

import {
  AntigravityCliUsageError,
  AntigravityKeyringError,
  decodeGoKeyringSecret,
  makeAntigravityUsageProbe,
  readWindowsCliCredential,
} from "./antigravityUsageLimits.ts";

const summary = {
  groups: [
    {
      displayName: "Gemini Models",
      buckets: [
        {
          bucketId: "gemini-weekly",
          window: "weekly",
          remainingFraction: 0.96,
          resetTime: "2026-10-12T19:41:43Z",
        },
        {
          bucketId: "gemini-5h",
          window: "5h",
          remainingFraction: 0.91,
          resetTime: "2026-10-09T16:06:01Z",
        },
      ],
    },
    {
      displayName: "Claude and GPT models",
      buckets: [
        {
          bucketId: "3p-weekly",
          window: "weekly",
          remainingFraction: 0,
          resetTime: "2026-10-10T15:28:22Z",
        },
        {
          bucketId: "3p-5h",
          window: "5h",
          remainingFraction: 0.44,
          resetTime: "2026-10-09T16:06:30Z",
        },
      ],
    },
  ],
};

const fixture = Effect.fn("AntigravityUsageTest.fixture")(function* (
  options: {
    summary?: unknown;
    /** Per-host quota summaries; hosts not listed fall back to `summary`. */
    summaryByHost?: Record<string, unknown>;
    models?: unknown;
    summaryStatus?: number;
    /** Per-host summary statuses; hosts not listed fall back to `summaryStatus`. */
    summaryStatusByHost?: Record<string, number>;
    /** Fail the first N summary requests to a given host with a TransportError. */
    summaryTransportFailuresByHost?: Record<string, number>;
    tokenStatus?: number;
    refreshToken?: string;
    userId?: string;
    userInfoAt?: number;
    cliAccessToken?: string;
    missingToken?: boolean;
    authMethod?: "oauth-personal" | "oauth-business" | "gemini-api-key";
    keyringSecret?: string;
    readKeyringSecret?: Parameters<typeof makeAntigravityUsageProbe>[0]["readKeyringSecret"];
    runCliUsage?: Parameters<typeof makeAntigravityUsageProbe>[0]["runCliUsage"];
    /** Reads the OS keyring instead of `keyringSecret`. */
    nativeKeyring?: boolean;
  } = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const profileDirectory = yield* fs.makeTempDirectoryScoped();
  yield* fs.makeDirectory(path.join(profileDirectory, "antigravity-acp"));
  const tokenPath = path.join(profileDirectory, "antigravity-acp", "acp_token.json");
  const writeToken = (refreshToken: string) =>
    fs.writeFileString(
      tokenPath,
      JSON.stringify({
        client_id: "client-id",
        client_secret: "client-secret",
        refresh_token: refreshToken,
        project_id: "project-id",
      }),
    );
  if (!options.missingToken) yield* writeToken(options.refreshToken ?? "refresh-a");
  const requests: Array<{ url: string; body: string }> = [];
  const transportFailuresRemaining = new Map<string, number>(
    Object.entries(options.summaryTransportFailuresByHost ?? {}),
  );
  const http = HttpClient.make((request, url, _signal, fiber) =>
    Effect.suspend(() => {
      const init = Context.getOrUndefined(fiber.context, FetchHttpClient.RequestInit);
      expect(init?.redirect).toBe("manual");
      const body =
        request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
      requests.push({ url: request.url, body });
      if (request.url.endsWith(":retrieveUserQuotaSummary")) {
        const remaining = transportFailuresRemaining.get(url.host) ?? 0;
        if (remaining > 0) {
          transportFailuresRemaining.set(url.host, remaining - 1);
          return Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({
                request,
                cause: new Error("ECONNRESET"),
              }),
            }),
          );
        }
      }
      if (request.url.endsWith("/token")) {
        expect(new URLSearchParams(body).get("grant_type")).toBe("refresh_token");
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json(
              { access_token: "access-token", expires_in: 3600 },
              { status: options.tokenStatus ?? 200 },
            ),
          ),
        );
      }
      expect(request.headers.authorization).toBe(
        `Bearer ${options.cliAccessToken ?? "access-token"}`,
      );
      if (request.url.endsWith("/userinfo")) {
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            options.userId
              ? Response.json({ id: options.userId, email: "someone@example.com" })
              : Response.json({}, { status: 403 }),
          ),
        );
      }
      expect(JSON.parse(body)).toEqual(options.missingToken ? {} : { project: "project-id" });
      expect(request.headers["user-agent"]).toMatch(/^antigravity\/hub\/2\.24\.0 /);
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          request.url.endsWith(":retrieveUserQuotaSummary")
            ? Response.json(options.summaryByHost?.[url.host] ?? options.summary ?? summary, {
                status: options.summaryStatusByHost?.[url.host] ?? options.summaryStatus ?? 200,
              })
            : Response.json(options.models ?? { models: {} }),
        ),
      );
    }).pipe(
      Effect.tap(() =>
        request.url.endsWith("/userinfo") && options.userInfoAt !== undefined
          ? TestClock.setTime(options.userInfoAt)
          : Effect.void,
      ),
    ),
  );
  const usage = yield* makeAntigravityUsageProbe({
    profileDirectory,
    authMethod: options.authMethod ?? "oauth-personal",
    ...(options.runCliUsage ? { runCliUsage: options.runCliUsage } : {}),
    ...(options.nativeKeyring
      ? {}
      : { readKeyringSecret: options.readKeyringSecret ?? Effect.succeed(options.keyringSecret) }),
  }).pipe(Effect.provideService(HttpClient.HttpClient, http));
  return { ...usage, requests, writeToken, tokenPath };
});

describe("Antigravity subscription limits", () => {
  // Oracle: the 10:16 UTC payload and its narrow Workaround rule.
  it.effect("omits rolling resets for untouched summary buckets and keeps used Gemini resets", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-10-21T10:16:04Z")));
      const { probe } = yield* fixture({
        summary: {
          groups: [
            {
              buckets: [
                {
                  bucketId: "3p-5h",
                  window: "5h",
                  remainingFraction: 1,
                  resetTime: "2026-10-21T15:16:05Z",
                },
                {
                  bucketId: "3p-weekly",
                  window: "weekly",
                  remainingFraction: 1,
                  resetTime: "2026-10-28T10:16:05Z",
                },
                {
                  bucketId: "gemini-5h",
                  window: "5h",
                  remainingFraction: 0.848104,
                  resetTime: "2026-10-21T13:29:53Z",
                  description:
                    "You have used some of your 5-hour limit, it will fully refresh in 3 hours, 13 minutes.",
                },
                {
                  bucketId: "gemini-weekly",
                  window: "weekly",
                  remainingFraction: 0.9620177,
                  resetTime: "2026-10-28T08:29:53Z",
                  description:
                    "You have used some of your weekly limit, it will fully refresh in 6 days, 22 hours.",
                },
              ],
            },
          ],
        },
      });
      const limits = yield* probe;
      const byId = new Map(limits.windows.map((window) => [window.id, window]));
      expect(byId.get("3p-5h")).toEqual({
        id: "3p-5h",
        label: "Claude & GPT (shared) · 5-hour",
        kind: "session",
        usedPercent: 0,
        windowDurationMins: 300,
      });
      expect(byId.get("3p-weekly")).toEqual({
        id: "3p-weekly",
        label: "Claude & GPT (shared) · Weekly",
        kind: "weekly",
        usedPercent: 0,
        windowDurationMins: 10080,
      });
      expect(byId.get("gemini-5h")?.resetsAt).toBe("2026-10-21T13:29:53.000Z");
      expect(byId.get("gemini-weekly")?.resetsAt).toBe("2026-10-28T08:29:53.000Z");
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  // Oracle: measure the tolerance from the summary request, after auth.
  it.effect("uses summary request time after authentication for the reset tolerance", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-10-21T10:16:02Z")));
      const { probe } = yield* fixture({
        userInfoAt: DateTime.toEpochMillis(DateTime.makeUnsafe("2026-10-21T10:16:04Z")),
        summary: {
          buckets: [
            {
              bucketId: "3p-5h",
              window: "5h",
              remainingFraction: 1,
              resetTime: "2026-10-21T15:17:03Z",
            },
          ],
        },
      });
      expect((yield* probe).windows[0]?.resetsAt).toBeUndefined();
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  // Oracle: keep descriptions, measured resets, and spent buckets.
  it.effect("keeps summary resets with a description, a distant reset, or no quota left", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-10-21T10:16:04Z")));
      const { probe } = yield* fixture({
        summary: {
          buckets: [
            {
              bucketId: "described",
              window: "5h",
              remainingFraction: 1,
              description: "Reported reset",
              resetTime: "2026-10-21T15:16:04Z",
            },
            {
              bucketId: "distant",
              window: "weekly",
              remainingFraction: 1,
              resetTime: "2026-10-28T12:16:04Z",
            },
            {
              bucketId: "spent",
              window: "5h",
              remainingFraction: 0,
              resetTime: "2026-10-21T15:16:04Z",
            },
            {
              bucketId: "overfull",
              window: "5h",
              remainingFraction: 1.01,
              resetTime: "2026-10-21T15:16:04Z",
            },
            {
              bucketId: "empty-description",
              window: "5h",
              remainingFraction: 1,
              description: "",
              resetTime: "2026-10-21T15:16:04Z",
            },
          ],
        },
      });
      expect((yield* probe).windows.map(({ id, resetsAt }) => ({ id, resetsAt }))).toEqual([
        { id: "described", resetsAt: "2026-10-21T15:16:04.000Z" },
        { id: "empty-description", resetsAt: "2026-10-21T15:16:04.000Z" },
        { id: "overfull", resetsAt: "2026-10-21T15:16:04.000Z" },
        { id: "spent", resetsAt: "2026-10-21T15:16:04.000Z" },
        { id: "distant", resetsAt: "2026-10-28T12:16:04.000Z" },
      ]);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  // Oracle: the 60-second tolerance applies to both known window lengths.
  it.effect("omits summary resets 59 seconds away but keeps resets 61 seconds away", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-10-21T10:16:04Z")));
      const { probe } = yield* fixture({
        summary: {
          buckets: [
            {
              bucketId: "5h-before",
              window: "5h",
              remainingFraction: 1,
              resetTime: "2026-10-21T15:15:05Z",
            },
            {
              bucketId: "5h-after",
              window: "5h",
              remainingFraction: 1,
              resetTime: "2026-10-21T15:17:05Z",
            },
            {
              bucketId: "5h-edge",
              window: "5h",
              remainingFraction: 1,
              resetTime: "2026-10-21T15:17:04Z",
            },
            {
              bucketId: "weekly-after",
              window: "weekly",
              remainingFraction: 1,
              resetTime: "2026-10-28T10:17:03Z",
            },
            {
              bucketId: "weekly-before",
              window: "weekly",
              remainingFraction: 1,
              resetTime: "2026-10-28T10:15:03Z",
            },
            {
              bucketId: "weekly-edge",
              window: "weekly",
              remainingFraction: 1,
              resetTime: "2026-10-28T10:15:04Z",
            },
          ],
        },
      });
      expect((yield* probe).windows.map(({ id, resetsAt }) => ({ id, resetsAt }))).toEqual([
        { id: "5h-after", resetsAt: "2026-10-21T15:17:05.000Z" },
        { id: "5h-before", resetsAt: undefined },
        { id: "5h-edge", resetsAt: undefined },
        { id: "weekly-after", resetsAt: undefined },
        { id: "weekly-before", resetsAt: "2026-10-28T10:15:03.000Z" },
        { id: "weekly-edge", resetsAt: undefined },
      ]);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  // Oracle: workspace sign-ins are metered on cloudcode-pa, so its reading wins even when less used.
  it.effect("reports a business account's quota from the endpoint it is metered on", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-10-21T10:16:04Z")));
      const { probe } = yield* fixture({
        authMethod: "oauth-business",
        summaryByHost: {
          "daily-cloudcode-pa.googleapis.com": {
            buckets: [
              {
                bucketId: "3p-5h",
                window: "5h",
                remainingFraction: 1,
                resetTime: "2026-10-21T15:16:04Z",
              },
              {
                bucketId: "3p-weekly",
                window: "weekly",
                remainingFraction: 0.5,
                resetTime: "2026-10-27T10:16:04Z",
              },
            ],
          },
          "cloudcode-pa.googleapis.com": {
            buckets: [
              {
                bucketId: "3p-5h",
                window: "5h",
                remainingFraction: 0.5,
                resetTime: "2026-10-21T13:16:04Z",
              },
              {
                bucketId: "3p-weekly",
                window: "weekly",
                remainingFraction: 1,
                resetTime: "2026-10-28T10:16:04Z",
              },
            ],
          },
        },
      });
      expect((yield* probe).windows).toEqual([
        {
          id: "3p-5h",
          label: "Claude & GPT (shared) · 5-hour",
          kind: "session",
          usedPercent: 50,
          windowDurationMins: 300,
          resetsAt: "2026-10-21T13:16:04.000Z",
        },
        {
          id: "3p-weekly",
          label: "Claude & GPT (shared) · Weekly",
          kind: "weekly",
          usedPercent: 0,
          windowDurationMins: 10080,
        },
      ]);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  // Oracle: model quotas have no evidence for the summary-only rule.
  it.effect("keeps full model fallback resets even at a full window from the request", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-10-21T10:16:04Z")));
      const { probe } = yield* fixture({
        summaryStatus: 404,
        models: {
          models: {
            "gemini-a": {
              quotaInfo: { remainingFraction: 1, resetTime: "2026-10-21T15:16:04Z" },
              weeklyQuotaInfo: { remainingFraction: 1, resetTime: "2026-10-28T10:16:04Z" },
            },
          },
        },
      });
      expect(
        (yield* probe).windows.map(({ id, resetsAt, windowDurationMins }) => ({
          id,
          resetsAt,
          windowDurationMins,
        })),
      ).toEqual([
        { id: "gemini-weekly", resetsAt: "2026-10-28T10:16:04.000Z", windowDurationMins: 10080 },
        { id: "gemini-quota", resetsAt: "2026-10-21T15:16:04.000Z", windowDurationMins: undefined },
      ]);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect("reports separate Gemini and shared Claude/GPT five-hour and weekly limits", () =>
    Effect.gen(function* () {
      const { probe, requests } = yield* fixture();
      const limits = yield* probe;
      expect(limits.windows).toHaveLength(4);
      expect(limits.unavailable).toBeUndefined();
      expect(limits.credentialFingerprint).toMatch(/^[0-9a-f]{64}$/);
      const byId = new Map(limits.windows.map((window) => [window.id, window]));
      expect(byId.get("gemini-weekly")?.usedPercent).toBeCloseTo(4);
      expect(byId.get("gemini-5h")?.usedPercent).toBeCloseTo(9);
      expect(byId.get("3p-weekly")).toMatchObject({
        label: "Claude & GPT (shared) · Weekly",
        kind: "weekly",
        usedPercent: 100,
        windowDurationMins: 10080,
        resetsAt: "2026-10-10T15:28:22.000Z",
      });
      expect(byId.get("3p-5h")).toMatchObject({ kind: "session", windowDurationMins: 300 });
      expect(byId.get("3p-5h")?.usedPercent).toBeCloseTo(56);
      yield* probe;
      expect(requests.filter((request) => request.url.endsWith("/token"))).toHaveLength(1);
      expect(
        requests.filter((request) => request.url.endsWith(":retrieveUserQuotaSummary")),
      ).toHaveLength(4);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect("merges quota groups that only one endpoint reports", () =>
    Effect.gen(function* () {
      const { probe } = yield* fixture({
        summaryByHost: {
          // The daily endpoint can omit Gemini while the other endpoint returns all groups.
          "daily-cloudcode-pa.googleapis.com": {
            groups: [
              {
                displayName: "Claude and GPT models",
                buckets: [
                  { bucketId: "3p-weekly", window: "weekly", remainingFraction: 0.5 },
                  { bucketId: "3p-5h", window: "5h", remainingFraction: 0.3 },
                ],
              },
            ],
          },
        },
      });
      const limits = yield* probe;
      expect(limits.windows.map((window) => window.id).toSorted()).toEqual([
        "3p-5h",
        "3p-weekly",
        "gemini-5h",
        "gemini-weekly",
      ]);
      const byId = new Map(limits.windows.map((window) => [window.id, window]));
      expect(byId.get("gemini-weekly")?.label).toBe("Gemini · Weekly");
      expect(byId.get("3p-5h")?.usedPercent).toBeCloseTo(70);
      expect(byId.get("3p-weekly")?.usedPercent).toBe(50);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  // Oracle: reported payloads for a personal sign-in, whose runtime meters on the daily endpoint.
  it.effect("reports a personal account's quota from the daily endpoint it is metered on", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-11-07T12:00:00Z")));
      const argon = (remainingFraction: number, resetTime: string) => ({
        groups: [
          {
            displayName: "Gemini 4 Argon",
            buckets: [
              {
                bucketId: "gemini-argon-wtu-weekly",
                window: "weekly",
                remainingFraction,
                resetTime,
              },
            ],
          },
        ],
      });
      const { probe } = yield* fixture({
        authMethod: "oauth-personal",
        summaryByHost: {
          "daily-cloudcode-pa.googleapis.com": argon(0.8623059, "2026-11-14T08:41:35Z"),
          "cloudcode-pa.googleapis.com": argon(0, "2026-11-08T18:27:14Z"),
        },
      });
      expect((yield* probe).windows).toEqual([
        expect.objectContaining({
          id: "gemini-argon-wtu-weekly",
          usedPercent: expect.closeTo(13.77, 2),
          resetsAt: "2026-11-14T08:41:35.000Z",
        }),
      ]);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect("labels Argon and Carbon quotas apart from the default Gemini quota", () =>
    Effect.gen(function* () {
      const { probe } = yield* fixture({
        summary: {
          groups: [
            ...summary.groups,
            {
              displayName: "Gemini 4 Argon",
              buckets: [
                { bucketId: "gemini-argon-wtu-weekly", window: "weekly", remainingFraction: 0.6 },
              ],
            },
            {
              displayName: "Gemini 4 Carbon",
              buckets: [
                { bucketId: "gemini-carbon-wtu-weekly", window: "weekly", remainingFraction: 0.4 },
              ],
            },
            {
              displayName: " ",
              buckets: [{ bucketId: "gemini-carbon-5h", window: "5h", remainingFraction: 0.8 }],
            },
          ],
        },
      });
      const limits = yield* probe;
      const byId = new Map(limits.windows.map((window) => [window.id, window]));
      expect(byId.get("gemini-weekly")?.label).toBe("Gemini · Weekly");
      expect(byId.get("gemini-argon-wtu-weekly")?.label).toBe("Gemini 4 Argon · Weekly");
      expect(byId.get("gemini-carbon-wtu-weekly")?.label).toBe("Gemini 4 Carbon · Weekly");
      expect(byId.get("gemini-carbon-5h")?.label).toBe("Gemini Carbon · 5-hour");
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect("keeps one endpoint's quotas when the other fails", () =>
    Effect.gen(function* () {
      const { probe } = yield* fixture({
        summaryStatusByHost: { "daily-cloudcode-pa.googleapis.com": 503 },
      });
      const limits = yield* probe;
      expect(limits.unavailable).toBeUndefined();
      expect(limits.windows).toHaveLength(4);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect("returns probeFailed instead of fake 100% fallback when the metered host fails", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-10-21T10:16:04Z")));
      const { probe, requests } = yield* fixture({
        authMethod: "oauth-personal",
        summaryTransportFailuresByHost: { "daily-cloudcode-pa.googleapis.com": 2 },
        summaryByHost: {
          "cloudcode-pa.googleapis.com": {
            buckets: [
              {
                bucketId: "gemini-5h",
                window: "5h",
                remainingFraction: 1,
                resetTime: "2026-10-21T15:16:04Z",
              },
              {
                bucketId: "gemini-weekly",
                window: "weekly",
                remainingFraction: 1,
                resetTime: "2026-10-28T10:16:04Z",
              },
            ],
          },
        },
        models: {
          models: {
            "gemini-pro": {
              modelProvider: "MODEL_PROVIDER_GOOGLE",
              quotaInfo: { remainingFraction: 1, resetTime: "2026-10-21T15:16:04Z" },
            },
          },
        },
      });
      const limits = yield* probe;
      expect(limits.unavailable?.reason).toBe("probeFailed");
      expect(limits.windows).toEqual([]);
      expect(requests.some((req) => req.url.endsWith(":fetchAvailableModels"))).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect("retries once on a transient transport reset from the metered host", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-10-21T10:16:04Z")));
      const { probe } = yield* fixture({
        authMethod: "oauth-personal",
        summaryTransportFailuresByHost: { "daily-cloudcode-pa.googleapis.com": 1 },
        summaryByHost: {
          "daily-cloudcode-pa.googleapis.com": {
            buckets: [
              {
                bucketId: "gemini-5h",
                window: "5h",
                remainingFraction: 0.78,
                resetTime: "2026-10-21T11:00:00Z",
                description: "used",
              },
              {
                bucketId: "3p-5h",
                window: "5h",
                remainingFraction: 1,
                disabled: true,
              },
            ],
          },
          "cloudcode-pa.googleapis.com": {
            buckets: [
              {
                bucketId: "gemini-5h",
                window: "5h",
                remainingFraction: 1,
                resetTime: "2026-10-21T15:16:04Z",
              },
              {
                bucketId: "3p-5h",
                window: "5h",
                remainingFraction: 1,
                resetTime: "2026-10-21T15:16:04Z",
              },
            ],
          },
        },
      });
      const limits = yield* probe;
      expect(limits.unavailable).toBeUndefined();
      expect(limits.windows).toEqual([
        {
          id: "gemini-5h",
          label: "Gemini · 5-hour",
          kind: "session",
          usedPercent: expect.closeTo(22, 2),
          resetsAt: "2026-10-21T11:00:00.000Z",
          windowDurationMins: 300,
        },
      ]);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect("re-reads changed credentials and clears cached access after sign-out", () =>
    Effect.gen(function* () {
      const { probe, clear, requests, writeToken, tokenPath } = yield* fixture();
      const first = yield* probe;
      yield* writeToken("refresh-b");
      const second = yield* probe;
      expect(second.credentialFingerprint).not.toBe(first.credentialFingerprint);
      expect(requests.filter((request) => request.url.endsWith("/token"))).toHaveLength(2);
      yield* (yield* FileSystem.FileSystem).remove(tokenPath);
      expect((yield* probe).unavailable?.reason).toBe("unsupported");
      yield* writeToken("refresh-b");
      yield* probe;
      expect(requests.filter((request) => request.url.endsWith("/token"))).toHaveLength(3);
      yield* clear;
      yield* probe;
      expect(requests.filter((request) => request.url.endsWith("/token"))).toHaveLength(4);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect("names one Google account the same way from every sign-in", () =>
    Effect.gen(function* () {
      const read = (refreshToken: string, userId: string) =>
        fixture({ refreshToken, userId }).pipe(Effect.flatMap((usage) => usage.probe));
      const machineA = yield* read("refresh-a", "google-user-1");
      const machineB = yield* read("refresh-b", "google-user-1");
      const otherAccount = yield* read("refresh-c", "google-user-2");
      expect(machineA.credentialFingerprint).toMatch(/^[0-9a-f]{64}$/);
      expect(machineB.credentialFingerprint).toBe(machineA.credentialFingerprint);
      expect(otherAccount.credentialFingerprint).not.toBe(machineA.credentialFingerprint);
      expect(JSON.stringify(machineA)).not.toMatch(/google-user-1|someone@example.com/);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect("falls back to model quotas without inventing a window duration", () =>
    Effect.gen(function* () {
      const { probe } = yield* fixture({
        summaryStatus: 404,
        models: {
          models: {
            "gemini-a": {
              modelProvider: "MODEL_PROVIDER_GOOGLE",
              quotaInfo: { remainingFraction: 0.8, resetTime: "2026-10-10T12:00:00Z" },
            },
            "gemini-b": {
              modelProvider: "MODEL_PROVIDER_GOOGLE",
              quotaInfo: { remainingFraction: 0.6, resetTime: "2026-10-10T12:00:00Z" },
            },
            "claude-a": { quotaInfo: { remainingFraction: 0.2 } },
          },
        },
      });
      const limits = yield* probe;
      expect(limits.windows).toHaveLength(2);
      expect(limits.windows.find((window) => window.id === "gemini-quota")?.usedPercent).toBe(40);
      expect(
        limits.windows.every(
          (window) => window.kind === "other" && window.windowDurationMins === undefined,
        ),
      ).toBe(true);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect("skips disabled and missing fractions and clamps valid percentages", () =>
    Effect.gen(function* () {
      const { probe } = yield* fixture({
        summary: {
          buckets: [
            { bucketId: "disabled", remainingFraction: 0, disabled: true },
            { bucketId: "missing", resetTime: "2026-10-10T12:00:00Z" },
            { bucketId: "gemini-5h", window: "5h", remainingFraction: 2, resetTime: "invalid" },
          ],
        },
      });
      expect((yield* probe).windows).toEqual([
        {
          id: "gemini-5h",
          kind: "session",
          label: "Gemini · 5-hour",
          usedPercent: 0,
          windowDurationMins: 300,
        },
      ]);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect("returns a safe failure when OAuth refresh fails", () =>
    Effect.gen(function* () {
      const { probe } = yield* fixture({ tokenStatus: 401 });
      const limits = yield* probe;
      expect(limits.windows).toEqual([]);
      expect(limits.unavailable?.reason).toBe("probeFailed");
      expect(JSON.stringify(limits)).not.toMatch(/client-secret|refresh-a|access-token/);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect("reads the native CLI's stored sign-in when acp_token.json is absent", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { probe, tokenPath } = yield* fixture({ missingToken: true });
      // The 1.5.x CLI never writes acp_token.json; without a keyring it stores this file instead.
      yield* fs.writeFileString(
        path.join(path.dirname(tokenPath), "antigravity-oauth-token"),
        JSON.stringify({
          token: {
            access_token: "access-token",
            token_type: "Bearer",
            refresh_token: "refresh-a",
            expiry: "2099-01-01T00:00:00Z",
            expires_in: 3600,
          },
          auth_method: "consumer",
          id_token_email: "someone@example.com",
        }),
      );
      const limits = yield* probe;
      expect(limits.unavailable?.message).not.toBe(
        "Sign in with Google to see Antigravity limits.",
      );
      expect(limits.unavailable?.reason).not.toBe("unsupported");
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect(
    "shares CLI account lookups and invalidates them on token changes, expiry and clear",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const options = { missingToken: true, userId: "google-user-1", cliAccessToken: "cli-a" };
        const { probe, clear, requests, tokenPath } = yield* fixture(options);
        const cliPath = path.join(path.dirname(tokenPath), "antigravity-oauth-token");
        const writeCliToken = (expiry: string) =>
          fs.writeFileString(
            cliPath,
            JSON.stringify({ token: { access_token: options.cliAccessToken, expiry } }),
          );
        const userInfoCalls = () =>
          requests.filter((request) => request.url.endsWith("/userinfo")).length;
        yield* TestClock.setTime(Date.parse("2026-10-09T12:00:00Z"));
        yield* writeCliToken("2026-10-09T13:00:00Z");
        const [first, second] = yield* Effect.all([probe, probe], { concurrency: 2 });
        expect(first.windows).toHaveLength(4);
        expect(first).toEqual(second);
        expect(yield* probe).toEqual(first);
        expect(userInfoCalls()).toBe(1);

        options.cliAccessToken = "cli-b";
        options.userId = "google-user-2";
        yield* writeCliToken("2026-10-09T13:00:00Z");
        const rotated = yield* probe;
        expect(rotated.windows).toEqual(first.windows);
        expect(rotated.credentialFingerprint).not.toBe(first.credentialFingerprint);
        expect(userInfoCalls()).toBe(2);

        yield* TestClock.setTime(Date.parse("2026-10-09T13:00:00Z"));
        expect((yield* probe).unavailable?.reason).toBe("probeFailed");
        expect(userInfoCalls()).toBe(2);
        yield* writeCliToken("2026-10-09T14:00:00Z");
        expect((yield* probe).credentialFingerprint).toBe(rotated.credentialFingerprint);
        expect(userInfoCalls()).toBe(3);

        yield* clear;
        yield* probe;
        expect(userInfoCalls()).toBe(4);
        yield* fs.remove(cliPath);
        expect((yield* probe).unavailable?.reason).toBe("unsupported");
        yield* writeCliToken("2026-10-09T14:00:00Z");
        yield* probe;
        expect(userInfoCalls()).toBe(5);
      }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect("rechecks a failed CLI account lookup at the next probe", () =>
    Effect.gen(function* () {
      const options = {
        authMethod: "oauth-business" as const,
        missingToken: true,
        keyringSecret: JSON.stringify({
          token: { access_token: "access-token", expiry: "2099-01-01T00:00:00Z" },
        }),
        userId: "",
      };
      const { probe, requests } = yield* fixture(options);
      const first = yield* probe;
      options.userId = "google-user-1";
      const second = yield* probe;
      expect(second.windows).toEqual(first.windows);
      expect(second.credentialFingerprint).not.toBe(first.credentialFingerprint);
      expect((yield* probe).credentialFingerprint).toBe(second.credentialFingerprint);
      expect(requests.filter((request) => request.url.endsWith("/userinfo"))).toHaveLength(2);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect("reads a Gemini Enterprise keyring sign-in and reports when it has expired", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-10-09T12:00:00Z")));
      const keyringSecret = (expiry: string) =>
        JSON.stringify({ token: { access_token: "access-token", refresh_token: "r", expiry } });
      // Google account instances keep their own sign-in; the shared entry belongs to another app.
      const personal = yield* fixture({
        missingToken: true,
        keyringSecret: keyringSecret("2026-10-09T14:00:00Z"),
      });
      expect((yield* personal.probe).unavailable?.message).toBe(
        "Sign in with Google to see Antigravity limits.",
      );
      expect(personal.requests).toEqual([]);

      const signedIn = yield* fixture({
        authMethod: "oauth-business",
        missingToken: true,
        userId: "google-user-1",
        keyringSecret: keyringSecret("2026-10-09T14:00:00.123456789+01:00"),
      });
      const limits = yield* signedIn.probe;
      expect(limits.unavailable).toBeUndefined();
      expect(limits.windows).toHaveLength(4);
      expect(signedIn.requests.some((request) => request.url.endsWith("/token"))).toBe(false);

      const expired = yield* fixture({
        authMethod: "oauth-business",
        missingToken: true,
        keyringSecret: keyringSecret("2026-10-09T12:00:30Z"),
      });
      expect((yield* expired.probe).unavailable?.reason).toBe("probeFailed");
      expect(expired.requests).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect(
    "reads a macOS Google account keychain sign-in only when this profile recorded oauth-personal auth",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        yield* TestClock.setTime(
          DateTime.toEpochMillis(DateTime.makeUnsafe("2026-10-09T12:00:00Z")),
        );
        const keyringSecret = JSON.stringify({
          token: {
            access_token: "macos-keychain-token",
            refresh_token: "r",
            expiry: "2026-10-09T14:00:00Z",
          },
        });

        // Unsigned macOS Google profile must still ignore the shared keychain entry.
        const unsignedMac = yield* fixture({
          missingToken: true,
          keyringSecret,
          cliAccessToken: "macos-keychain-token",
          userId: "google-user-mac",
        }).pipe(Effect.provideService(HostProcess.Platform, "darwin"));
        expect(yield* unsignedMac.hasSavedSignIn).toBe(false);
        expect((yield* unsignedMac.probe).unavailable?.message).toBe(
          "Sign in with Google to see Antigravity limits.",
        );
        expect(unsignedMac.requests).toEqual([]);

        // Once this profile records oauth-personal in acp-auth-state.json, macOS falls back to keychain.
        const authStatePath = path.join(
          path.dirname(unsignedMac.tokenPath),
          "cache",
          "acp-auth-state.json",
        );
        yield* fs.makeDirectory(path.dirname(authStatePath), { recursive: true });
        yield* fs.writeFileString(authStatePath, JSON.stringify({ methodId: "oauth-personal" }));
        expect(yield* unsignedMac.hasSavedSignIn).toBe(true);
        const macLimits = yield* unsignedMac.probe;
        expect(macLimits.unavailable).toBeUndefined();
        expect(macLimits.windows).toHaveLength(4);

        // When a per-profile file token exists on macOS, it still takes precedence over keychain.
        const fileTokenMac = yield* fixture({
          missingToken: true,
          keyringSecret,
          cliAccessToken: "macos-file-token",
          userId: "google-user-mac-file",
        }).pipe(Effect.provideService(HostProcess.Platform, "darwin"));
        yield* fs.writeFileString(
          path.join(path.dirname(fileTokenMac.tokenPath), "antigravity-oauth-token"),
          JSON.stringify({
            token: {
              access_token: "macos-file-token",
              expiry: "2026-10-09T14:00:00Z",
            },
          }),
        );
        const fileLimits = yield* fileTokenMac.probe;
        expect(fileLimits.unavailable).toBeUndefined();
        expect(fileLimits.windows).toHaveLength(4);

        // Non-macOS still keeps Google account profiles isolated from the shared OS keyring.
        const signedInWin = yield* fixture({
          missingToken: true,
          keyringSecret,
          cliAccessToken: "macos-keychain-token",
          userId: "google-user-win",
        }).pipe(Effect.provideService(HostProcess.Platform, "win32"));
        const winAuthStatePath = path.join(
          path.dirname(signedInWin.tokenPath),
          "cache",
          "acp-auth-state.json",
        );
        yield* fs.makeDirectory(path.dirname(winAuthStatePath), { recursive: true });
        yield* fs.writeFileString(winAuthStatePath, JSON.stringify({ methodId: "oauth-personal" }));
        expect(yield* signedInWin.hasSavedSignIn).toBe(false);
        expect((yield* signedInWin.probe).unavailable?.message).toBe(
          "Sign in with Google to see Antigravity limits.",
        );
      }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it.effect.each([
    { expiry: "1970-01-01T01:00:00Z", refreshAfterMs: 58 * 60_000 },
    { expiry: undefined, refreshAfterMs: 15 * 60_000 },
  ])("shares the macOS keyring entry for $refreshAfterMs ms", ({ expiry, refreshAfterMs }) =>
    Effect.gen(function* () {
      let reads = 0;
      const usage = yield* fixture({
        authMethod: "oauth-business",
        missingToken: true,
        readKeyringSecret: Effect.sync(() => {
          reads++;
          return JSON.stringify({ token: { access_token: "access-token", expiry } });
        }),
      });
      yield* Effect.all([usage.hasSavedSignIn, usage.probe], { concurrency: 2 });
      yield* TestClock.adjust(refreshAfterMs - 1);
      expect((yield* usage.probe).unavailable).toBeUndefined();
      expect(reads).toBe(1);
      yield* TestClock.adjust(1);
      expect(yield* usage.hasSavedSignIn).toBe(true);
      expect(reads).toBe(2);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      Effect.provideService(HostProcess.Platform, "darwin"),
    ),
  );

  it.effect("rereads the macOS keyring after the upstream refuses a cached token", () =>
    Effect.gen(function* () {
      let reads = 0;
      let status = 200;
      const usage = yield* fixture({
        authMethod: "oauth-business",
        missingToken: true,
        get summaryStatus() {
          return status;
        },
        readKeyringSecret: Effect.sync(() => {
          reads++;
          return JSON.stringify({ token: { access_token: "access-token" } });
        }),
      });
      expect((yield* usage.probe).unavailable).toBeUndefined();
      status = 401;
      expect((yield* usage.probe).unavailable?.reason).toBe("probeFailed");
      expect(reads).toBe(1);
      status = 200;
      expect((yield* usage.probe).unavailable).toBeUndefined();
      expect(reads).toBe(2);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      Effect.provideService(HostProcess.Platform, "darwin"),
    ),
  );

  it.effect("does not prompt again during the macOS keyring refusal cooldown", () =>
    Effect.gen(function* () {
      let reads = 0;
      const usage = yield* fixture({
        authMethod: "oauth-business",
        missingToken: true,
        readKeyringSecret: Effect.suspend(() => {
          reads++;
          return Effect.fail(new AntigravityKeyringError({ cause: new Error("denied") }));
        }),
      });
      expect(yield* usage.hasSavedSignIn).toBe(false);
      yield* TestClock.adjust("9 minutes");
      expect((yield* usage.probe).unavailable?.reason).toBe("probeFailed");
      expect(reads).toBe(1);
      yield* TestClock.adjust("1 minute");
      expect(yield* usage.hasSavedSignIn).toBe(false);
      expect(reads).toBe(2);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      Effect.provideService(HostProcess.Platform, "darwin"),
    ),
  );

  it.effect(
    "reads macOS quota via the CLI usage command without touching the system Keychain",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        yield* TestClock.setTime(
          DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-11T14:30:00Z")),
        );
        let cliCalls = 0;
        let keyringCalls = 0;
        const cliPayload = JSON.stringify({
          status: "SUCCESS",
          command: {
            name: "usage",
            data: {
              groups: [
                {
                  name: "Gemini Models",
                  buckets: [
                    {
                      id: "gemini-weekly",
                      name: "Weekly Limit Remaining",
                      description: "You have used some of your weekly limit.",
                      window: "weekly",
                      remaining_fraction: 0.88,
                      reset_time: "2026-12-16T10:13:44Z",
                    },
                    {
                      id: "gemini-5h",
                      name: "Five Hour Limit Remaining",
                      description: "You have used some of your 5-hour limit.",
                      window: "5h",
                      remaining_fraction: 0.87,
                      reset_time: "2026-12-11T16:20:23Z",
                    },
                  ],
                },
                {
                  name: "Claude and GPT models",
                  buckets: [
                    {
                      id: "3p-5h",
                      name: "Five Hour Limit Remaining",
                      window: "5h",
                      remaining_fraction: 1,
                    },
                  ],
                },
              ],
            },
          },
        });
        const usage = yield* fixture({
          missingToken: true,
          readKeyringSecret: Effect.sync(() => {
            keyringCalls++;
            return undefined;
          }),
          runCliUsage: Effect.sync(() => {
            cliCalls++;
            return { _tag: "ok" as const, stdout: cliPayload };
          }),
        });

        // Unsigned macOS profile still does not run the CLI against the machine-wide Keychain.
        expect(yield* usage.hasSavedSignIn).toBe(false);
        expect((yield* usage.probe).unavailable?.reason).toBe("unsupported");
        expect(cliCalls).toBe(0);
        expect(keyringCalls).toBe(0);

        const authStatePath = path.join(
          path.dirname(usage.tokenPath),
          "cache",
          "acp-auth-state.json",
        );
        yield* fs.makeDirectory(path.dirname(authStatePath), { recursive: true });
        yield* fs.writeFileString(authStatePath, JSON.stringify({ methodId: "oauth-personal" }));

        const [signedIn, limits] = yield* Effect.all([usage.hasSavedSignIn, usage.probe], {
          concurrency: 2,
        });
        expect(signedIn).toBe(true);
        expect(cliCalls).toBe(1);
        expect(keyringCalls).toBe(0);
        expect(usage.requests).toEqual([]);
        expect(limits.unavailable).toBeUndefined();
        expect(limits.windows.map((window) => [window.id, Math.round(window.usedPercent)])).toEqual(
          [
            ["3p-5h", 0],
            ["gemini-5h", 13],
            ["gemini-weekly", 12],
          ],
        );

        // Cached for 5 minutes (300s), refreshes once expired, and invalidated immediately by clear.
        yield* TestClock.adjust("299 seconds");
        expect((yield* usage.probe).unavailable).toBeUndefined();
        expect(cliCalls).toBe(1);
        yield* TestClock.adjust("2 seconds");
        expect((yield* usage.probe).unavailable).toBeUndefined();
        expect(cliCalls).toBe(2);
        yield* usage.clear;
        expect((yield* usage.probe).unavailable).toBeUndefined();
        expect(cliCalls).toBe(3);

        // Native macOS keyring fallback without runCliUsage must never access @napi-rs/keyring.
        const nativeMac = yield* fixture({
          authMethod: "oauth-business",
          missingToken: true,
          nativeKeyring: true,
        });
        expect(yield* nativeMac.hasSavedSignIn).toBe(false);
        expect((yield* nativeMac.probe).unavailable?.reason).toBe("unsupported");

        // Signed-out and failing CLI outcomes map to unsupported and probeFailed respectively.
        const signedOutCli = yield* fixture({
          authMethod: "oauth-business",
          missingToken: true,
          runCliUsage: Effect.succeed({ _tag: "signedOut" as const }),
        });
        expect(yield* signedOutCli.hasSavedSignIn).toBe(false);
        expect((yield* signedOutCli.probe).unavailable?.reason).toBe("unsupported");

        const failedCli = yield* fixture({
          authMethod: "oauth-business",
          missingToken: true,
          runCliUsage: Effect.fail(new AntigravityCliUsageError({ detail: "boom" })),
        });
        expect(yield* failedCli.hasSavedSignIn).toBe(false);
        expect((yield* failedCli.probe).unavailable?.reason).toBe("probeFailed");
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        Effect.provideService(HostProcess.Platform, "darwin"),
      ),
  );

  it.effect.runIf(HostProcess.Platform.defaultValue() === "win32")(
    "reads go-keyring's Windows credential target without changing it",
    (ctx) =>
      Effect.gen(function* () {
        // Never overwrite a real sign-in on a developer's machine.
        if (readWindowsCliCredential(HostProcess.Architecture.defaultValue())) return ctx.skip();
        yield* TestClock.setTime(
          DateTime.toEpochMillis(DateTime.makeUnsafe("2026-10-09T12:00:00Z")),
        );
        const keyringModule = "@napi-rs/keyring";
        const keyring = yield* Effect.promise(() =>
          import(/* @vite-ignore */ keyringModule).catch(() => undefined),
        );
        if (!keyring) return ctx.skip();
        const { AsyncEntry } = keyring as {
          readonly AsyncEntry: {
            withTarget(
              target: string,
              service: string,
              user: string,
            ): {
              setSecret(secret: Uint8Array): Promise<void>;
              deleteCredential(): Promise<void>;
            };
          };
        };
        // go-keyring writes the UTF-8 JSON at `<service>:<user>`.
        const target = AsyncEntry.withTarget("gemini:antigravity", "gemini", "antigravity");
        const stored = new TextEncoder().encode(
          JSON.stringify({
            token: { access_token: "access-token", expiry: "2026-10-09T14:00:00Z" },
          }),
        );
        yield* Effect.acquireRelease(
          Effect.promise(() => target.setSecret(stored)),
          () => Effect.promise(() => target.deleteCredential()),
        );
        const { probe } = yield* fixture({
          authMethod: "oauth-business",
          missingToken: true,
          nativeKeyring: true,
        });
        const limits = yield* probe;
        expect(limits.unavailable).toBeUndefined();
        expect(limits.windows).toHaveLength(4);
        expect(readWindowsCliCredential(HostProcess.Architecture.defaultValue())).toEqual(
          Buffer.from(stored),
        );
      }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );

  it("decodes go-keyring's macOS encodings", () => {
    const value = '{"token":{}}';
    const bytes = (text: string) => new TextEncoder().encode(text);
    expect(decodeGoKeyringSecret(bytes(value))).toBe(value);
    expect(
      decodeGoKeyringSecret(bytes(`go-keyring-base64:${Buffer.from(value).toString("base64")}`)),
    ).toBe(value);
    expect(
      decodeGoKeyringSecret(bytes(`go-keyring-encoded:${Buffer.from(value).toString("hex")}`)),
    ).toBe(value);
  });

  it.effect("does not make network requests for API keys or missing sign-ins", () =>
    Effect.gen(function* () {
      for (const options of [{ authMethod: "gemini-api-key" as const }, { missingToken: true }]) {
        const { probe, requests } = yield* fixture(options);
        expect((yield* probe).unavailable?.reason).toBe("unsupported");
        expect(requests).toEqual([]);
      }
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );
});
