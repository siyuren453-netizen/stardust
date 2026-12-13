import {
  AuthEnvironmentMaintainScope,
  AuthProvidersManageScope,
  AuthSessionId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import { describe, expect, it, vi } from "vite-plus/test";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { layer } from "./aiGuardRoute.ts";

const stub = vi.hoisted(() => vi.fn());
vi.mock("./aiGuard/service.mjs", () => ({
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
    for (const mode of ["missing", "cookie", "read", "partial"])
      expect((await post("status", mode)).status).toBe(mode === "missing" ? 401 : 403);
    expect((await post("unknown")).status).toBe(404);
    expect(stub).not.toHaveBeenCalled();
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
});
