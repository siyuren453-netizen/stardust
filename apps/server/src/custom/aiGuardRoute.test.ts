import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthEnvironmentMaintainScope,
  AuthProvidersManageScope,
  AuthSessionId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { HttpRouter } from "effect/http";
import { describe, expect, it, vi } from "vite-plus/test";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { layer } from "./aiGuardRoute.ts";

const stub = vi.hoisted(() => vi.fn());
vi.mock("./aiGuard/accounts.mjs", () => ({
  overview: async () => ({ accounts: [{ id: "codex/fixture" }], guards: [], gateway: true }),
}));
vi.mock("./aiGuard/service.mjs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./aiGuard/service.mjs")>()),
  createGuard: () => ({ run: stub }),
  installed: () => false,
}));
async function post(operation: string, mode = "paired", body: unknown = {}) {
  const auth = Layer.succeed(EnvironmentAuth.EnvironmentAuth, {
    authenticateHttpRequest: () =>
      mode === "missing"
        ? Effect.fail(new EnvironmentAuth.ServerAuthMissingCredentialError())
        : Effect.succeed({
            sessionId: AuthSessionId.make("guard-fixture"),
            subject: "fixture",
            method: mode === "cookie" ? "browser-session-cookie" : "dpop-access-token",
            scopes:
              mode === "read"
                ? []
                : mode === "partial"
                  ? [AuthProvidersManageScope]
                  : [AuthProvidersManageScope, AuthEnvironmentMaintainScope],
          }),
  } as unknown as EnvironmentAuth.EnvironmentAuth["Service"]);
  const { handler, dispose } = HttpRouter.toWebHandler(layer.pipe(Layer.provideMerge(auth)), {
    disableLogger: true,
  });
  try {
    return await handler(
      new Request("http://localhost/api/custom/ai-guard/" + operation, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  } finally {
    await dispose();
  }
}
describe("AI guard on a paired device", () => {
  it("rejects missing credentials, cookies, partial scopes and unknown operations before contacting the service", async () => {
    for (const operation of ["status", "refreshQuotas", "loginDetail", "saveLogin", "importLogins"])
      for (const mode of ["missing", "cookie", "read", "partial"])
        expect((await post(operation, mode)).status).toBe(mode === "missing" ? 401 : 403);
    expect((await post("unknown")).status).toBe(404);
    expect(stub).not.toHaveBeenCalled();
  });
  it("only returns import counts to an authorized client without caching", async () => {
    stub.mockResolvedValueOnce({ updated: 1, skipped: 0 });
    const response = await post("importLogins", "paired", { items: [] });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ updated: 1, skipped: 0 });
  });
  it("dispatches a manual quota read on paired devices without caching it", async () => {
    stub.mockResolvedValueOnce({ accounts: [], quotaFailures: ["claude"] });
    const response = await post("refreshQuotas");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ accounts: [], quotaFailures: ["claude"] });
    expect(stub).toHaveBeenLastCalledWith("refreshQuotas", {});
  });
  it("stores an individual login without returning secrets in status or allowing cached reads", async () => {
    const { createGuard } =
      await vi.importActual<typeof import("./aiGuard/service.mjs")>("./aiGuard/service.mjs");
    await Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const service = createGuard(yield* fs.makeTempDirectoryScoped());
      const send = (op: string, body = {}) => {
        stub.mockImplementationOnce(service.run);
        return post(op, "paired", body);
      };
      const login = "synthetic@example.org";
      const password = "sample-" + login;
      const saved = yield* Effect.promise(() => send("saveLogin", { login, password }));
      expect(saved.status).toBe(200);
      const { id } = yield* Effect.promise(() => saved.json() as Promise<{ id: string }>);
      for (const operation of ["status", "codes"]) {
        const response = yield* Effect.promise(() => send(operation));
        const text = yield* Effect.promise(() => response.text());
        expect(text).toContain(id);
        expect(text).not.toContain(login);
        expect(text).not.toContain(password);
      }
      const response = yield* Effect.promise(() => send("loginDetail", { id, field: "password" }));
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(yield* Effect.promise(() => response.json())).toEqual({ value: password });
      const invalid = yield* Effect.promise(() => send("loginDetail", { id, field: "secret" }));
      expect(invalid.status).toBe(400);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.runPromise);
  });
  it("uses only the embedded service, without giving clients executable HTML or a page key", async () => {
    expect((await post("mobile")).status).toBe(404);
    stub.mockResolvedValueOnce({ accounts: [] });
    expect(await (await post("status")).json()).toEqual({ accounts: [] });
    expect(stub).toHaveBeenCalledWith("status", {});
    stub.mockRejectedValueOnce(new Error("private"));
    const res = await post("codes");
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("private");
  });
  it.each([undefined, "", "自动任务未完成"])(
    "keeps status and history readable when the warm-up warning is %j",
    async (error) => {
      const { createGuard } =
        await vi.importActual<typeof import("./aiGuard/service.mjs")>("./aiGuard/service.mjs");
      await Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped();
        const store = path.join(dir, "magpie-ai-guard");
        yield* fs.makeDirectory(store);
        yield* fs.writeFileString(
          path.join(store, "history.json"),
          JSON.stringify({ history: [], alerts: {}, error }),
        );
        const service = createGuard(dir);
        for (const operation of ["status", "history"]) {
          stub.mockImplementationOnce(service.run);
          const response = yield* Effect.promise(() => post(operation));
          expect(response.status).toBe(200);
          const data = yield* Effect.promise(() => response.json());
          expect(data).toMatchObject({ history: [] });
          if (error === undefined) expect(data).not.toHaveProperty("error");
          else expect(data).toHaveProperty("error", error);
          if (operation === "status")
            expect(data).toHaveProperty("accounts", [{ id: "codex/fixture" }]);
        }
        stub.mockImplementationOnce(service.run);
        const invalid = yield* Effect.promise(() => post("warm", "paired", { mode: "invalid" }));
        expect(invalid.status).toBe(400);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.runPromise);
    },
  );
});
