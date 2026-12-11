// @effect-diagnostics nodeBuiltinImport:off -- Tests create temporary release and secret files on disk.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it as effectIt } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import { describe, expect, it } from "vite-plus/test";

import { ServerConfig } from "../config.ts";
import {
  ensureProfileSubToken,
  injectSurgeManagedConfigHeader,
  makeProfileSubRoutes,
} from "./profileSubRoute.ts";

async function withTestSubEnv(
  run: (ctx: {
    readonly dir: string;
    readonly releaseDir: string;
    readonly tokenFilePath: string;
    readonly token: string;
    readonly handler: (request: Request) => Promise<Response>;
  }) => Promise<void>,
  options?: {
    readonly configuredDir?: "environment" | "missing";
    readonly origin?: string;
    readonly surgeFile?: string;
  },
) {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "glimmer-profile-sub-"));
  const releaseDir = NodePath.join(dir, "releases");
  const secretsDir = NodePath.join(dir, "secrets");
  const tokenFilePath = NodePath.join(secretsDir, "profile-sub-token.json");
  await NodeFSP.mkdir(releaseDir, { recursive: true });
  await NodeFSP.writeFile(
    NodePath.join(releaseDir, "SurgeVerge-Android-融合配置.yaml"),
    "mixed-port: 7890\nrules:\n  - DOMAIN-SUFFIX,natfrp.cloud,DIRECT\n",
    "utf8",
  );
  await NodeFSP.writeFile(
    NodePath.join(releaseDir, "SurgeVerge-Surge.conf"),
    "# Surge Verge -> Surge 6\n\n[General]\nloglevel = notify\n",
    "utf8",
  );

  const token =
    options?.configuredDir === "missing" ? "" : await ensureProfileSubToken(tokenFilePath);
  const configLayer = Layer.succeed(ServerConfig, {
    secretsDir,
  } as unknown as ServerConfig["Service"]);
  const services = Layer.mergeAll(
    configLayer,
    NodeServices.layer,
    NodeHttpPlatform.layer,
    ConfigProvider.layer(
      ConfigProvider.fromEnv({
        env: {
          ...(options?.configuredDir === "environment"
            ? { GLIMMER_PROFILE_SUB_DIR: releaseDir }
            : {}),
          ...(options?.surgeFile ? { GLIMMER_PROFILE_SUB_SURGE_FILE: options.surgeFile } : {}),
          ...(options?.origin ? { GLIMMER_PROFILE_SUB_ORIGIN: options.origin } : {}),
        },
      }),
    ),
  );
  const web = HttpRouter.toWebHandler(
    makeProfileSubRoutes({ ...(options?.configuredDir ? {} : { releaseDir }), tokenFilePath }).pipe(
      HttpRouter.provideRequest(services),
    ),
    { disableLogger: true },
  );

  try {
    await run({
      dir,
      releaseDir,
      tokenFilePath,
      token,
      handler: web.handler,
    });
  } finally {
    await web.dispose();
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
}

describe("profileSubRoute", () => {
  effectIt.effect("concurrent first readers receive the same persisted token", () =>
    Effect.promise(() =>
      withTestSubEnv(async ({ dir }) => {
        const path = NodePath.join(dir, "fresh", "token.json");
        const tokens = await Promise.all(
          Array.from({ length: 12 }, () => ensureProfileSubToken(path)),
        );
        expect(new Set(tokens).size).toBe(1);
        expect(await ensureProfileSubToken(path)).toBe(tokens[0]);
      }),
    ),
  );

  effectIt.effect("uses the configured origin and requires a subscription directory", () =>
    Effect.promise(async () => {
      await withTestSubEnv(
        async ({ handler, token }) => {
          const res = await handler(
            new Request("http://localhost/api/custom/sub/surge", {
              headers: { authorization: `Bearer ${token}`, "x-forwarded-host": "proxy.example" },
            }),
          );
          expect(res.status).toBe(200);
          expect((await res.text()).split("\n")[0]).toContain(
            "https://profiles.example/api/custom/sub/surge?",
          );
        },
        { configuredDir: "environment", origin: "https://profiles.example" },
      );
      await withTestSubEnv(
        async ({ handler, token, tokenFilePath }) => {
          const res = await handler(
            new Request("http://localhost/api/custom/sub/android", {
              headers: { authorization: `Bearer ${token}` },
            }),
          );
          expect(res.status).toBe(503);
          expect(await res.text()).toContain("GLIMMER_PROFILE_SUB_DIR");
          await expect(NodeFSP.stat(tokenFilePath)).rejects.toMatchObject({ code: "ENOENT" });
        },
        { configuredDir: "missing" },
      );
    }),
  );
  it("replaces an existing managed header cleanly when injecting #!MANAGED-CONFIG", () => {
    const input =
      "#!MANAGED-CONFIG https://old.example/sub interval=60\n\n[General]\nipv6 = false\n";
    const output = injectSurgeManagedConfigHeader(
      input,
      "https://new.example/api/custom/sub/surge?token=abc",
    );
    const lines = output.split("\n");
    expect(lines[0]).toBe(
      "#!MANAGED-CONFIG https://new.example/api/custom/sub/surge?token=abc interval=3600 strict=false",
    );
    expect(output).not.toContain("old.example");
    expect(output).toContain("[General]\nipv6 = false");
  });

  it("rejects missing or invalid tokens with 401 and no-store", async () => {
    await withTestSubEnv(async ({ handler }) => {
      const noToken = await handler(new Request("http://127.0.0.1:3773/api/custom/sub/android"));
      expect(noToken.status).toBe(401);
      expect(noToken.headers.get("cache-control")).toBe("no-store");

      const wrongToken = await handler(
        new Request("http://127.0.0.1:3773/api/custom/sub/surge?token=wrong-token-value"),
      );
      expect(wrongToken.status).toBe(401);
    });
  });

  it("serves Android YAML and Surge 6 config with dynamic #!MANAGED-CONFIG header", async () => {
    await withTestSubEnv(async ({ handler, token }) => {
      const androidResp = await handler(
        new Request(
          `https://desktop-gkl51mt.tailf7574f.ts.net/api/custom/sub/android?token=${token}`,
          {
            headers: {
              host: "desktop-gkl51mt.tailf7574f.ts.net",
              "x-forwarded-proto": "https",
            },
          },
        ),
      );
      expect(androidResp.status).toBe(200);
      expect(androidResp.headers.get("profile-update-interval")).toBe("12");
      expect(androidResp.headers.get("cache-control")).toBe("no-store");
      expect(await androidResp.text()).toContain("DOMAIN-SUFFIX,natfrp.cloud,DIRECT");

      const surgeResp = await handler(
        new Request(`https://frp-hip.com:16542/api/custom/sub/surge?token=${token}`, {
          headers: {
            host: "frp-hip.com:16542",
            "x-forwarded-host": "proxy.example",
          },
        }),
      );
      expect(surgeResp.status).toBe(200);
      const surgeBody = await surgeResp.text();
      expect(
        surgeBody.startsWith(
          `#!MANAGED-CONFIG https://frp-hip.com:16542/api/custom/sub/surge?token=${token} interval=3600 strict=false\n\n`,
        ),
      ).toBe(true);
      expect(surgeBody).toContain("[General]");

      const nyatResp = await handler(
        new Request(`https://glimmer.nyat.app/api/custom/sub/surge?token=${token}`, {
          headers: {
            host: "glimmer.nyat.app",
            "x-forwarded-proto": "https",
          },
        }),
      );
      expect(nyatResp.status).toBe(200);
      expect(
        (await nyatResp.text()).startsWith(
          `#!MANAGED-CONFIG https://glimmer.nyat.app/api/custom/sub/surge?token=${token} interval=3600 strict=false\n\n`,
        ),
      ).toBe(true);
    });
  });

  it("returns 404 for unknown targets and missing files", async () => {
    await withTestSubEnv(async ({ handler, token }) => {
      const unknownResp = await handler(
        new Request(`http://127.0.0.1:3773/api/custom/sub/../../etc/passwd?token=${token}`),
      );
      expect(unknownResp.status).toBe(404);

      const missingLoon = await handler(
        new Request(`http://127.0.0.1:3773/api/custom/sub/loon?token=${token}`),
      );
      expect(missingLoon.status).toBe(404);
    });
  });
});

it("serves a configured filename and preserves its managed header on loopback", async () => {
  await withTestSubEnv(
    async ({ handler, token, releaseDir }) => {
      const content = "#!MANAGED-CONFIG https://original.example/conf interval=60\r\n[General]\r\n";
      await NodeFSP.writeFile(NodePath.join(releaseDir, "custom.conf"), content);
      for (const host of ["localhost:3773", "127.0.0.1", "[::1]:3773"]) {
        const result = await handler(
          new Request(`http://${host}/api/custom/sub/surge?token=${token}`, {
            headers: { host },
          }),
        );
        expect(result.status).toBe(200);
        expect(await result.text()).toBe(content);
      }
    },
    { surgeFile: "custom.conf" },
  );
});
