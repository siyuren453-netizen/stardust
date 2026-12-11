// @effect-diagnostics nodeBuiltinImport:off - filesystem fixtures for the native swarm board proxy.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  AuthOrchestrationReadScope,
  AuthSessionId,
  type AuthEnvironmentScope,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";
import { afterEach, describe, expect, it } from "vite-plus/test";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { swarmRootKey } from "./swarmBoardRoute.ts";
import {
  SWARM_NATIVE_TICKET_PATH,
  buildNativePreloadJs,
  createSwarmNativeRouteLayer,
  rewriteNativeAppJs,
  rewriteNativeHiveJs,
  rewriteNativeIndexHtml,
  swarmNativeBasePath,
} from "./swarmNativeRoute.ts";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

const INDEX_HTML = `<!doctype html><html><head>
<script src="/preload.js"></script>
<link rel="stylesheet" href="/styles.css">
<link rel="stylesheet" href="/hive.css">
</head><body>
<script src="/gif.js"></script>
<script src="/hive.js"></script>
<script src="/app.js"></script>
</body></html>`;

const APP_JS = [
  "const r = await getJson(`/api/swarm?${q}`);",
  "const m = await getJson(`/api/swarm/messages?${q}`);",
  "const raw = await getJson(`/api/swarm/raw${conv}`);",
  "const res = await f('/narrator_bootstrap.js', { method: 'GET' });",
].join("\n");

const HIVE_JS =
  "fr.filter(f=>f && typeof f.path==='string' && f.path.startsWith('/')).map(f=>({ src:`/api/frame?conversationId=${c}` }))";

const SIDECAR_MAIN = `import { SidecarApp, Response } from 'sidecar_sdk';
const app = new SidecarApp();
app.api('/api/swarm', (data) => data.conversationId === 'slow' ? new Promise(() => {}) : ({
  data,
  pid: process.pid,
  dataDir: process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR,
  overview: process.env.SWARM_OVERVIEW,
}), 'GET');
app.api('/api/swarm/raw', (data) => new Response(data.large ? 'x'.repeat(8 * 1024 * 1024 + 1) : 'raw-body', { contentType: 'text/plain', status: 202 }), 'GET');
app.run();
`;

async function writeNativeFixture(options?: { readonly withNativeBoard?: boolean }) {
  const stateDir = await makeTempDir("swarm-native-");
  const appDataDir = NodePath.join(
    stateDir,
    "providers",
    "antigravity",
    "profile-a",
    "antigravity-acp",
  );
  const brainDir = NodePath.join(appDataDir, "brain", "brain-1");
  await NodeFSP.mkdir(NodePath.join(brainDir, ".system_generated", "swarm"), { recursive: true });
  await NodeFSP.writeFile(NodePath.join(brainDir, "shot.png"), "png-bytes");
  await NodeFSP.writeFile(NodePath.join(brainDir, "notes.txt"), "secret");
  if (options?.withNativeBoard !== false) {
    const nativeDir = NodePath.join(
      appDataDir,
      "builtin",
      "plugins",
      "swarm",
      "sidecars",
      "swarm_board",
    );
    await NodeFSP.mkdir(nativeDir, { recursive: true });
    const files: Record<string, string> = {
      "main.mjs": SIDECAR_MAIN,
      "index.html": INDEX_HTML,
      "app.js": APP_JS,
      "hive.js": HIVE_JS,
      "styles.css": ":root{}",
      "hive.css": ".hive{}",
      "gif.js": "// gif",
      "narrator_bootstrap.js": "// narrator",
    };
    for (const [name, content] of Object.entries(files)) {
      await NodeFSP.writeFile(NodePath.join(nativeDir, name), content, "utf8");
    }
  }
  const outsideDir = await makeTempDir("swarm-native-outside-");
  await NodeFSP.writeFile(NodePath.join(outsideDir, "leak.png"), "outside");
  const appDataReal = await NodeFSP.realpath(appDataDir);
  return {
    stateDir,
    rootKey: swarmRootKey(appDataReal),
    appDataReal,
    shotPath: NodePath.join(await NodeFSP.realpath(brainDir), "shot.png"),
    notesPath: NodePath.join(await NodeFSP.realpath(brainDir), "notes.txt"),
    outsidePath: NodePath.join(await NodeFSP.realpath(outsideDir), "leak.png"),
  };
}

function makeSwitchableAuthLayer(state: {
  mode: "unauthenticated" | "no-scope" | "read";
}): Layer.Layer<EnvironmentAuth.EnvironmentAuth> {
  const stub = {
    authenticateHttpRequest: () => {
      if (state.mode === "unauthenticated") {
        return Effect.fail(new EnvironmentAuth.ServerAuthMissingCredentialError());
      }
      const scopes: ReadonlyArray<AuthEnvironmentScope> =
        state.mode === "read" ? [AuthOrchestrationReadScope] : [];
      return Effect.succeed({
        sessionId: AuthSessionId.make("sess-swarm-native"),
        subject: "tester",
        method: "bearer-access-token" as const,
        scopes,
      });
    },
  } as unknown as EnvironmentAuth.EnvironmentAuth["Service"];
  return Layer.succeed(EnvironmentAuth.EnvironmentAuth, stub);
}

function makeHandler(input: {
  readonly stateDir: string;
  readonly auth: { mode: "unauthenticated" | "no-scope" | "read" };
  readonly ticketTtlMs?: number;
  readonly requestTimeoutMs?: number;
}) {
  const layer = createSwarmNativeRouteLayer({
    scanRoots: [input.stateDir],
    appDataRoots: [],
    ...(input.ticketTtlMs !== undefined ? { ticketTtlMs: input.ticketTtlMs } : {}),
    ...(input.requestTimeoutMs !== undefined ? { requestTimeoutMs: input.requestTimeoutMs } : {}),
  }).pipe(Layer.provideMerge(makeSwitchableAuthLayer(input.auth)));
  return HttpRouter.toWebHandler(layer, { disableLogger: true });
}

const ORIGIN = "http://127.0.0.1:3773";

async function issueTicket(handler: (request: Request) => Promise<Response>) {
  const response = await handler(
    new Request(`${ORIGIN}${SWARM_NATIVE_TICKET_PATH}`, { method: "POST" }),
  );
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

describe("swarm native rewrites", () => {
  it("rewrites native asset and API paths under the proxy base path", () => {
    const basePath = swarmNativeBasePath("0123456789abcdef");
    const html = rewriteNativeIndexHtml(INDEX_HTML, basePath, "tick et");
    for (const name of ["preload.js", "styles.css", "hive.css", "gif.js", "hive.js", "app.js"]) {
      expect(html).toContain(`"${basePath}/${name}?token=tick%20et"`);
    }
    expect(rewriteNativeIndexHtml(INDEX_HTML, basePath, null)).toContain(
      `src="${basePath}/app.js"`,
    );

    const app = rewriteNativeAppJs(APP_JS, basePath);
    expect(app).toContain(`getJson(\`${basePath}/api/swarm?`);
    expect(app).toContain(`getJson(\`${basePath}/api/swarm/messages?`);
    expect(app).toContain(`getJson(\`${basePath}/api/swarm/raw`);
    expect(app).toContain(`f('${basePath}/narrator_bootstrap.js'`);

    const hive = rewriteNativeHiveJs(HIVE_JS, basePath);
    expect(hive).toContain(`src:\`${basePath}/api/frame?`);
    expect(hive).not.toContain("f.path.startsWith('/')");
    const pathTest = /\/\^\(\?:.*?\.test\(f\.path\)/.exec(hive)?.[0] ?? "";
    const accepts = new Function("f", `return ${pathTest};`) as (f: { path: string }) => boolean;
    expect(accepts({ path: "/home/a.png" })).toBe(true);
    expect(accepts({ path: "C:\\Users\\a.png" })).toBe(true);
    expect(accepts({ path: "D:/x/a.png" })).toBe(true);
    expect(accepts({ path: "relative.png" })).toBe(false);

    const preload = buildNativePreloadJs(basePath);
    expect(preload).toContain(JSON.stringify(basePath));
    expect(preload).toContain("glimmer-swarm-toggle-conversation");
    expect(preload).toContain('searchParams.set("token", token)');
    expect(() => new Function(preload)).not.toThrow();
  });
});

describe("/api/custom/swarm-native", () => {
  it("issues a ticket to a directly opened authenticated page and keeps the sidecar after a timeout", async () => {
    const fixture = await writeNativeFixture();
    const auth: Parameters<typeof makeHandler>[0]["auth"] = { mode: "read" };
    const { handler, dispose } = makeHandler({
      stateDir: fixture.stateDir,
      auth,
      requestTimeoutMs: 250,
    });
    const basePath = swarmNativeBasePath(fixture.rootKey);
    const request = (path: string) => handler(new Request(`${ORIGIN}${basePath}${path}`));
    try {
      const index = await request("/");
      expect(index.status).toBe(200);
      const html = await index.text();
      const preloadPath = /src="([^"]+\/preload\.js\?token=[^"]+)"/u.exec(html)?.[1];
      expect(preloadPath).toBeDefined();
      const ticket = new URL(preloadPath!, ORIGIN).searchParams.get("token");
      expect(ticket).toBeTruthy();

      auth.mode = "unauthenticated";
      expect((await handler(new Request(new URL(preloadPath!, ORIGIN)))).status).toBe(200);
      const getPid = async () => {
        const result = await request(`/api/swarm?token=${ticket}`);
        expect(result.status).toBe(200);
        return ((await result.json()) as { pid: number }).pid;
      };
      const pid = await getPid();
      expect((await request(`/api/swarm?conversationId=slow&token=${ticket}`)).status).toBe(500);
      expect(await getPid()).toBe(pid);
    } finally {
      await dispose();
    }
  });

  it("issues tickets only to orchestration:read sessions and accepts them for whitelisted static files", async () => {
    const fixture = await writeNativeFixture();
    const auth = { mode: "unauthenticated" as "unauthenticated" | "no-scope" | "read" };
    const { handler, dispose } = makeHandler({ stateDir: fixture.stateDir, auth });
    const basePath = swarmNativeBasePath(fixture.rootKey);
    try {
      expect((await issueTicket(handler)).status).toBe(401);
      auth.mode = "no-scope";
      expect((await issueTicket(handler)).status).toBe(403);
      auth.mode = "read";
      const issued = await issueTicket(handler);
      expect(issued.status).toBe(200);
      const ticket = String(issued.json.ticket);
      expect(ticket.length).toBeGreaterThanOrEqual(40);
      auth.mode = "unauthenticated";

      const get = (path: string, init?: RequestInit) =>
        handler(new Request(`${ORIGIN}${basePath}${path}`, init));
      const withTicket = `token=${encodeURIComponent(ticket)}`;

      const index = await get(`/?conversationId=brain-1&${withTicket}`);
      expect(index.status).toBe(200);
      expect(index.headers.get("referrer-policy")).toBe("no-referrer");
      expect(index.headers.get("content-security-policy")).toMatch(/^sandbox allow-scripts /);
      const html = await index.text();
      expect(html).toContain(`src="${basePath}/app.js?${withTicket}"`);
      expect(html).toContain(`href="${basePath}/styles.css?${withTicket}"`);

      const app = await get(`/app.js?${withTicket}`);
      expect(app.status).toBe(200);
      expect(await app.text()).toContain(`${basePath}/api/swarm/messages`);
      const hive = await get("/hive.js", { headers: { "x-sidecar-token": ticket } });
      expect(await hive.text()).toContain(`${basePath}/api/frame`);
      const preload = await get(`/preload.js?${withTicket}`);
      expect(preload.headers.get("content-type")).toContain("javascript");
      expect(await preload.text()).toContain(JSON.stringify(basePath));
      expect((await get(`/styles.css?${withTicket}`)).status).toBe(200);

      for (const blocked of [
        "/main.mjs",
        "/README.md",
        "/sidecar.json",
        "/_sidecar/send-message",
        "/..%2Fmain.mjs",
        "/api/swarm/../../main.mjs",
      ]) {
        expect((await get(`${blocked}?${withTicket}`)).status).toBe(404);
      }

      expect((await get(`/api/ticket-renew?${withTicket}`)).status).toBe(204);
      const expired = await get("/api/ticket-renew?token=forged");
      expect(expired.status).toBe(401);
      expect(expired.headers.get("access-control-allow-origin")).toBe("*");
      expect((await get("/app.js?token=forged")).status).toBe(401);
      expect((await get("/app.js")).status).toBe(401);
      expect(
        (
          await handler(
            new Request(`${ORIGIN}${swarmNativeBasePath("ffffffffffffffff")}/?${withTicket}`),
          )
        ).status,
      ).toBe(404);

      auth.mode = "read";
      expect((await get("/app.js")).status).toBe(200);
    } finally {
      await dispose();
    }
  });

  it("rejects expired tickets and roots without a native board", async () => {
    const fixture = await writeNativeFixture({ withNativeBoard: false });
    const auth = { mode: "read" as "unauthenticated" | "no-scope" | "read" };
    const { handler, dispose } = makeHandler({ stateDir: fixture.stateDir, auth, ticketTtlMs: 0 });
    try {
      const ticket = String((await issueTicket(handler)).json.ticket);
      auth.mode = "unauthenticated";
      const basePath = swarmNativeBasePath(fixture.rootKey);
      expect(
        (await handler(new Request(`${ORIGIN}${basePath}/?token=${encodeURIComponent(ticket)}`)))
          .status,
      ).toBe(401);
      auth.mode = "read";
      expect((await handler(new Request(`${ORIGIN}${basePath}/`))).status).toBe(404);
    } finally {
      await dispose();
    }
  });

  it("serves brain screenshots only for image files that resolve inside the app data brain directory", async () => {
    const fixture = await writeNativeFixture();
    const auth = { mode: "read" as "unauthenticated" | "no-scope" | "read" };
    const { handler, dispose } = makeHandler({ stateDir: fixture.stateDir, auth });
    const frame = (path: string) =>
      handler(
        new Request(
          `${ORIGIN}${swarmNativeBasePath(fixture.rootKey)}/api/frame?conversationId=brain-1&path=${encodeURIComponent(path)}`,
        ),
      );
    try {
      const ok = await frame(fixture.shotPath);
      expect(ok.status).toBe(200);
      expect(ok.headers.get("content-type")).toBe("image/png");
      expect(await ok.text()).toBe("png-bytes");
      expect(ok.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
      expect((await frame(fixture.notesPath)).status).toBe(404);
      expect((await frame(fixture.outsidePath)).status).toBe(404);
      expect((await frame("relative/shot.png")).status).toBe(404);
      expect(
        (
          await frame(
            NodePath.join(fixture.appDataReal, "brain", "brain-1", "..", "..", "..", "x.png"),
          )
        ).status,
      ).toBe(404);
    } finally {
      await dispose();
    }
  });

  it("spawns the native sidecar through the bundled sidecar_sdk shim, proxies read-only APIs, and stops it on dispose", async () => {
    const fixture = await writeNativeFixture();
    const auth = { mode: "read" as "unauthenticated" | "no-scope" | "read" };
    const { handler, dispose } = makeHandler({ stateDir: fixture.stateDir, auth });
    const basePath = swarmNativeBasePath(fixture.rootKey);
    let pid = 0;
    try {
      const ticket = String((await issueTicket(handler)).json.ticket);
      auth.mode = "unauthenticated";
      const response = await handler(
        new Request(`${ORIGIN}${basePath}/api/swarm?conversationId=brain-1&omitRaw=1`, {
          headers: { "x-sidecar-token": ticket },
        }),
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      const body = (await response.json()) as {
        data: Record<string, string>;
        pid: number;
        dataDir: string;
        overview: string;
      };
      pid = body.pid;
      expect(body.data).toEqual({ conversationId: "brain-1", omitRaw: "1" });
      expect(body.overview).toBe("true");
      expect(body.dataDir).toBe(
        NodePath.join(fixture.appDataReal, "sidecar_data", "swarm", "swarm_board", "data"),
      );

      const raw = await handler(
        new Request(`${ORIGIN}${basePath}/api/swarm/raw?token=${encodeURIComponent(ticket)}`),
      );
      expect(raw.status).toBe(202);
      expect(await raw.text()).toBe("raw-body");
      const oversized = await handler(
        new Request(`${ORIGIN}${basePath}/api/swarm/raw?large=1`, {
          headers: { "x-sidecar-token": ticket },
        }),
      );
      expect(oversized.status).toBe(502);

      const again = await handler(
        new Request(`${ORIGIN}${basePath}/api/swarm?token=${encodeURIComponent(ticket)}`),
      );
      expect(((await again.json()) as { pid: number }).pid).toBe(pid);
    } finally {
      await dispose();
    }
    expect(pid).toBeGreaterThan(0);
    expect(() => process.kill(pid, 0)).toThrow();
  });

  it("strips X-Sidecar-Background-Poll in preload fetch shim to avoid opaque-origin CORS preflights", () => {
    const preload = buildNativePreloadJs(swarmNativeBasePath("0123456789abcdef"));
    expect(preload).toContain("x-sidecar-background-poll");
    expect(preload).toContain("stripPreflightHeaders");
  });
});
