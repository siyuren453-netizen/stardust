import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import { it as effectIt } from "@effect/vitest";
import { describe, expect, it } from "vite-plus/test";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as MailButlerService from "./mailButlerService.ts";
import { makeLayer } from "./mailButlerRoute.ts";

const result = { installed: true, accounts: [], folders: [], totalUnread: 0 };
function route(mode: "missing" | "read" | "operate" | "cookie" = "operate") {
  const service = {
    status: Effect.succeed(result),
    messages: () => Effect.succeed(result),
    detail: () => Effect.succeed(result),
    sync: () => Effect.succeed(result),
    action: () => Effect.succeed(result),
  } as unknown as MailButlerService.MailButlerService;
  const auth = Layer.succeed(EnvironmentAuth.EnvironmentAuth, {
    authenticateHttpRequest: () =>
      mode === "missing"
        ? Effect.fail(new EnvironmentAuth.ServerAuthMissingCredentialError())
        : Effect.succeed({
            sessionId: AuthSessionId.make("mail-fixture"),
            subject: "fixture",
            method: mode === "cookie" ? "browser-session-cookie" : "dpop-access-token",
            scopes:
              mode === "operate"
                ? [AuthOrchestrationReadScope, AuthOrchestrationOperateScope]
                : mode === "read" || mode === "cookie"
                  ? [AuthOrchestrationReadScope]
                  : [],
          }),
  } as unknown as EnvironmentAuth.EnvironmentAuth["Service"]);
  return HttpRouter.toWebHandler(makeLayer(service).pipe(Layer.provideMerge(auth)), {
    disableLogger: true,
  });
}
async function post(
  operation: string,
  mode: "missing" | "read" | "operate" | "cookie" = "operate",
  body: unknown = {},
) {
  const { handler, dispose } = route(mode);
  try {
    return await handler(
      new Request(`http://localhost/api/custom/mail-butler/${operation}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  } finally {
    await dispose();
  }
}

describe("mail-butler custom route", () => {
  it("enforces credentials and scopes while allowing browser cookies", async () => {
    expect((await post("status", "missing")).status).toBe(401);
    expect((await post("status", "read")).status).toBe(200);
    expect((await post("sync", "read")).status).toBe(403);
    expect((await post("sync", "operate")).status).toBe(200);
    expect((await post("status", "cookie")).status).toBe(200);
    expect((await post("unknown")).status).toBe(404);
  });
  it("validates JSON and action parameters and never caches responses", async () => {
    const malformed = await post("messages", "operate", { limit: 0 });
    expect(malformed.status).toBe(400);
    expect((await post("messages", "operate", { query: 123 })).status).toBe(400);
    expect((await post("messages", "operate", { query: "" })).status).toBe(200);
    expect(malformed.headers.get("cache-control")).toBe("no-store");
    expect(
      (await post("action", "operate", { accountId: "a", uids: ["1"], action: "archive" })).status,
    ).toBe(400);
    expect(
      (await post("action", "operate", { accountId: "a", uids: ["1"], action: "read" })).status,
    ).toBe(200);
    expect((await post("messages", "operate", { folder: "archive" })).status).toBe(200);
    expect(
      (await post("detail", "operate", { accountId: "a", uid: "1", folder: "archive" })).status,
    ).toBe(200);
  });
  it("returns a sanitized unavailable response", async () => {
    const service = {
      status: Effect.fail(
        new MailButlerService.MailButlerCommandError({ cause: new Error("secret") }),
      ),
    } as unknown as MailButlerService.MailButlerService;
    const auth = Layer.succeed(EnvironmentAuth.EnvironmentAuth, {
      authenticateHttpRequest: () =>
        Effect.succeed({
          sessionId: AuthSessionId.make("mail-fixture"),
          subject: "fixture",
          method: "dpop-access-token",
          scopes: [AuthOrchestrationReadScope],
        }),
    } as unknown as EnvironmentAuth.EnvironmentAuth["Service"]);
    const { handler, dispose } = HttpRouter.toWebHandler(
      makeLayer(service).pipe(Layer.provideMerge(auth)),
      { disableLogger: true },
    );
    try {
      const response = await handler(
        new Request("http://localhost/api/custom/mail-butler/status", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        }),
      );
      expect(response.status).toBe(503);
      expect(await response.text()).not.toContain("secret");
    } finally {
      await dispose();
    }
  });
  it("broadcasts SSE change events on successful sync and action, and stays silent on read/error", async () => {
    const events: MailButlerService.MailButlerChangeEvent[] = [];
    const unsubscribe = MailButlerService.subscribeMailButlerChanges((event) => {
      events.push(event);
    });
    try {
      expect((await post("status", "operate", {})).status).toBe(200);
      expect(events).toEqual([]);
      expect((await post("sync", "operate", { accountId: "acc-1" })).status).toBe(200);
      expect(
        (await post("action", "operate", { accountId: "acc-1", uids: ["42"], action: "read" }))
          .status,
      ).toBe(200);
      expect(events).toMatchObject([
        { operation: "sync", accountId: "acc-1" },
        { operation: "action", accountId: "acc-1", action: "read" },
      ]);
    } finally {
      unsubscribe();
    }
  });
  effectIt.effect("notifies onChange listeners from MailButlerService sync and action", () =>
    Effect.gen(function* () {
      const serviceEvents: MailButlerService.MailButlerChangeEvent[] = [];
      const localService = MailButlerService.makeService({
        runner: (async () => ({ stdout: JSON.stringify({ ok: true }), stderr: "" })) as never,
        onChange: (event) => {
          serviceEvents.push(event);
        },
      });
      yield* localService.sync({ accountId: "acc-2" });
      yield* localService.action({ accountId: "acc-2", uids: ["7"], action: "flag" });
      expect(serviceEvents).toMatchObject([
        { operation: "sync", accountId: "acc-2" },
        { operation: "action", accountId: "acc-2", action: "flag" },
      ]);
    }),
  );
});
