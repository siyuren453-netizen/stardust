// @effect-diagnostics nodeBuiltinImport:off globalTimers:off - hosts the local Antigravity swarm_board sidecar: child process lifecycle, bounded static reads and loopback proxying need direct Node APIs; child process timers run outside the Effect runtime.
import * as Input from "./customInput.ts";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import { AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { authenticateRawRouteWithScope } from "../http.ts";
import {
  isPathInsideRoot,
  resolveSwarmAppDataRootByKey,
  resolveSwarmScanSources,
  type SwarmAppDataRoot,
  type SwarmScanSourceOptions,
} from "./swarmBoardRoute.ts";

const validNativeQuery = Input.queryValidator({
  token: Input.optionalString(4096),
  path: Input.optionalString(32768),
  conversationId: Input.optionalString(256),
});

const SWARM_NATIVE_BASE_PATH = "/api/custom/swarm-native";
export const SWARM_NATIVE_TICKET_PATH = `${SWARM_NATIVE_BASE_PATH}/ticket`;

const DEFAULT_TICKET_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_TICKETS = 256;
const DEFAULT_IDLE_MS = 10 * 60 * 1000;
const IDLE_SWEEP_MS = 60 * 1000;
const SIDECAR_START_TIMEOUT_MS = 20_000;
const SIDECAR_REQUEST_TIMEOUT_MS = 15_000;
const SIDECAR_EXIT_WAIT_MS = 3_000;
const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const MAX_PROXY_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_BUFFERED_RESPONSES = 4;
const MAX_FRAME_PATH_CHARS = 4096;
const ROOT_KEY_RE = /^[0-9a-f]{16}$/;
const LISTENING_RE = /\[sidecar\] listening on 127\.0\.0\.1:(\d+)/;
const NO_STORE = { "cache-control": "no-store", "x-content-type-options": "nosniff" } as const;
// The board runs in an opaque-origin sandboxed iframe; the ticket in the URL, not ambient
// credentials, authorizes these reads.
const SANDBOX_READABLE = {
  ...NO_STORE,
  "access-control-allow-origin": "*",
  "content-security-policy": "default-src 'none'; sandbox",
} as const;
// Mirrors the iframe's sandbox so the board page stays opaque-origin even when opened directly.
const NATIVE_INDEX_HEADERS = {
  ...NO_STORE,
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-downloads",
} as const;

const STATIC_FILES: Readonly<Record<string, readonly [string, string]>> = {
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  "/hive.css": ["hive.css", "text/css; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/hive.js": ["hive.js", "text/javascript; charset=utf-8"],
  "/gif.js": ["gif.js", "text/javascript; charset=utf-8"],
  "/narrator_bootstrap.js": ["narrator_bootstrap.js", "text/plain; charset=utf-8"],
};
const PROXIED_API_PATHS = new Set(["/api/swarm", "/api/swarm/messages", "/api/swarm/raw"]);
const FRAME_TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};
const INDEX_ASSET_RE =
  /((?:src|href)=")\/(preload\.js|styles\.css|hive\.css|gif\.js|hive\.js|app\.js)"/g;

export function swarmNativeBasePath(rootKey: string): string {
  return `${SWARM_NATIVE_BASE_PATH}/${rootKey}`;
}

function tokenSuffix(ticket: string | null): string {
  return ticket ? `?token=${encodeURIComponent(ticket)}` : "";
}

export function rewriteNativeIndexHtml(html: string, basePath: string, ticket: string | null) {
  const suffix = tokenSuffix(ticket);
  return html.replace(
    INDEX_ASSET_RE,
    (_match, prefix: string, name: string) => `${prefix}${basePath}/${name}${suffix}"`,
  );
}

export function rewriteNativeAppJs(source: string, basePath: string): string {
  return source
    .replaceAll("'/api/swarm", `'${basePath}/api/swarm`)
    .replaceAll("`/api/swarm", `\`${basePath}/api/swarm`)
    .replaceAll("'/narrator_bootstrap.js'", `'${basePath}/narrator_bootstrap.js'`);
}

export function rewriteNativeHiveJs(source: string, basePath: string): string {
  return source
    .replaceAll("`/api/frame", `\`${basePath}/api/frame`)
    .replaceAll("f.path.startsWith('/')", "/^(?:\\/|[a-zA-Z]:[\\\\/])/.test(f.path)");
}

export function buildNativePreloadJs(basePath: string, leaseIntervalMs = 5 * 60_000): string {
  return `(function () {
  var BASE = ${JSON.stringify(basePath)};
  var params = new URLSearchParams(window.location.search);
  var token = document.currentScript
    ? new URL(document.currentScript.src).searchParams.get("token")
    : params.get("token");
  var conversationId = params.get("conversationId");
  var ROUTED = /^\\/(?:api\\/swarm(?:[/?]|$)|api\\/frame(?:\\?|$)|narrator_bootstrap\\.js(?:\\?|$))/;
  var root = document.documentElement;

  function route(url) {
    return typeof url === "string" && ROUTED.test(url) ? BASE + url : url;
  }

  function stripPreflightHeaders(options) {
    if (!options || !options.headers) return options;
    var headers = new Headers(options.headers);
    headers.delete("x-sidecar-background-poll");
    var hasAny = false;
    headers.forEach(function () { hasAny = true; });
    if (hasAny) {
      return Object.assign({}, options, { headers: headers });
    }
    var copy = Object.assign({}, options);
    delete copy.headers;
    return copy;
  }

  function secureFetch(url, options) {
    var target = route(url);
    if (token && typeof target === "string") {
      var resolved = new URL(target, window.location.href);
      if (!resolved.searchParams.has("token")) resolved.searchParams.set("token", token);
      target = resolved.toString();
    }
    return fetch(target, stripPreflightHeaders(options));
  }

  function schemeFromBackground() {
    var probe = document.createElement("span");
    probe.style.cssText = "position:absolute;visibility:hidden;color:var(--background, #f7f7f8)";
    root.appendChild(probe);
    var color = getComputedStyle(probe).color;
    probe.remove();
    var nums = (color.match(/[\\d.]+/g) || []).map(Number);
    if (nums.length < 3) return null;
    var scale = color.indexOf("color(") === 0 ? 1 : 255;
    var lum = (0.2126 * nums[0] + 0.7152 * nums[1] + 0.0722 * nums[2]) / scale;
    return lum < 0.5 ? "dark" : "light";
  }

  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || data.type !== "theme-change" || !data.payload) return;
    var vars = data.payload.cssVariables;
    if (vars && typeof vars === "object") {
      Object.keys(vars).forEach(function (key) {
        if (key.indexOf("--") === 0 && typeof vars[key] === "string") {
          root.style.setProperty(key, vars[key]);
        }
      });
    }
    var theme = data.payload.theme === "dark" || data.payload.theme === "light"
      ? data.payload.theme
      : schemeFromBackground();
    if (theme && root.dataset.theme !== theme) root.dataset.theme = theme;
  });

  function applyBodyStyles() {
    if (!document.body) return;
    document.body.style.margin = "0";
    document.body.style.padding = "0";
    document.body.style.background = "var(--background, #fafafa)";
    document.body.style.color = "var(--foreground, #333)";
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", applyBodyStyles);
  } else {
    applyBodyStyles();
  }

  function postToHost(message) {
    if (window.parent && window.parent !== window) window.parent.postMessage(message, "*");
  }

  if (token) {
    var leaseExpired = false;
    function renewTicket() {
      if (leaseExpired) return;
      secureFetch(BASE + "/api/ticket-renew", { cache: "no-store" }).then(function (response) {
        if (!leaseExpired && (response.status === 401 || response.status === 403)) {
          leaseExpired = true;
          clearInterval(leaseTimer);
          var notice = document.createElement("div");
          notice.setAttribute("role", "status");
          notice.textContent = "蜂群看板连接已过期，请关闭后重新打开。";
          (document.body || root).prepend(notice);
        }
      }).catch(function () {});
    }
    var leaseTimer = setInterval(renewTicket, ${leaseIntervalMs});
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) renewTicket();
    });
    window.addEventListener("online", renewTicket);
  }

  function readOnly() {
    return Promise.reject(new Error("The Glimmer swarm view is read-only."));
  }

  window.sidecar = {
    conversationId: conversationId,
    fetch: secureFetch,
    getWorkspaceUris: function () { return Promise.resolve([]); },
    onWorkspaceChange: function () { return function () {}; },
    agent: {
      sendMessage: readOnly,
      startConversation: readOnly,
      getConversationMetadata: readOnly
    },
    ui: {
      toggleConversation: function (convId) {
        if (typeof convId !== "string" || convId.length === 0) return;
        postToHost({ type: "glimmer-swarm-toggle-conversation", conversationId: convId });
      },
      toggleAuxPane: function () {},
      addArtifactComment: function () {}
    },
    auth: {
      requestCredentialRefresh: function () {}
    }
  };
})();
`;
}

const SDK_SHIM_SOURCE = `import { createServer } from "node:http";
export class Response {
  constructor(body, { contentType = "text/plain", status = 200, headers } = {}) {
    this.body = body;
    this.contentType = contentType;
    this.status = status;
    this.headers = headers;
  }
}
function send(res, status, contentType, body, headers) {
  res.writeHead(status, { "Content-Type": contentType, ...headers });
  res.end(body);
}
export class SidecarApp {
  #pages = new Map();
  #apis = new Map();
  get config() {
    return {
      projectId: process.env.ANTIGRAVITY_PROJECT_ID,
      conversationId: process.env.ANTIGRAVITY_CONVERSATION_ID,
    };
  }
  sendMessage() { throw new Error("read-only"); }
  startConversation() { throw new Error("read-only"); }
  getConversationMetadata() { return {}; }
  page(path, handler) { this.#pages.set(path, handler); }
  api(path, handler, method = "POST") {
    if (!this.#apis.has(path)) this.#apis.set(path, new Map());
    this.#apis.get(path).set(method.toUpperCase(), handler);
  }
  run() {
    const token = process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN;
    const server = createServer(async (req, res) => {
      try {
        if (token && req.headers["x-sidecar-token"] !== token) {
          return send(res, 401, "application/json", JSON.stringify({ error: "unauthorized" }));
        }
        if (req.method !== "GET") {
          return send(res, 405, "application/json", JSON.stringify({ error: "Method Not Allowed" }));
        }
        const url = new URL(req.url, "http://127.0.0.1");
        const page = this.#pages.get(url.pathname);
        const handler = this.#apis.get(url.pathname)?.get("GET");
        if (!page && !handler) return send(res, 404, "text/plain", "Not found");
        const data = {};
        for (const [key, value] of url.searchParams) {
          if (key.toLowerCase() !== "token") data[key] = value;
        }
        const result = await (page ? page() : handler(data));
        if (result && typeof result === "object" && typeof result.contentType === "string" && result.body !== undefined) {
          const body = typeof result.body === "string" ? result.body : Buffer.from(result.body);
          return send(res, result.status || 200, result.contentType, body, result.headers);
        }
        if (page) {
          return send(res, 200, url.pathname.endsWith(".js") ? "application/javascript" : "text/html", result);
        }
        send(res, 200, "application/json", JSON.stringify(result));
      } catch (error) {
        send(res, 500, "application/json", JSON.stringify({ error: String(error?.message ?? error) }));
      }
    });
    return new Promise((resolve) => {
      const port = Number.parseInt(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT ?? "0", 10) || 0;
      server.listen(port, "127.0.0.1", () => {
        console.log("[sidecar] listening on 127.0.0.1:" + server.address().port);
        resolve(server);
      });
    });
  }
}
`;

function dataModuleUrl(source: string): string {
  return `data:text/javascript;base64,${Buffer.from(source, "utf8").toString("base64")}`;
}

function buildSidecarLoaderUrl(): string {
  const hooksUrl = dataModuleUrl(
    `export async function resolve(specifier, context, next) {
  if (specifier === "sidecar_sdk") return { shortCircuit: true, url: ${JSON.stringify(dataModuleUrl(SDK_SHIM_SOURCE))} };
  return next(specifier, context);
}`,
  );
  // The parent holds stdin open; EOF means the host died, so the sidecar must not outlive it.
  return dataModuleUrl(`import { register } from "node:module";
register(${JSON.stringify(hooksUrl)});
process.stdin.on("end", () => process.exit(0));
process.stdin.on("error", () => process.exit(0));
process.stdin.resume();`);
}

function requestLoopback(
  port: number,
  pathWithQuery: string,
  uiToken: string,
  timeoutMs: number,
): Promise<{ readonly status: number; readonly contentType: string; readonly bytes: Uint8Array }> {
  return new Promise((resolve, reject) => {
    const request = NodeHttp.get(
      {
        host: "127.0.0.1",
        port,
        path: pathWithQuery,
        headers: { "x-sidecar-token": uiToken },
        timeout: timeoutMs,
      },
      (response) => {
        let buffer = Buffer.alloc(0);
        let bytes = 0;
        response.on("data", (chunk: Buffer) => {
          const needed = bytes + chunk.length;
          if (needed > MAX_PROXY_RESPONSE_BYTES) {
            resolve({
              status: 502,
              contentType: "text/plain",
              bytes: Buffer.from("Swarm response too large."),
            });
            response.destroy();
            return;
          }
          if (needed > buffer.length) {
            const capacity = Math.min(
              MAX_PROXY_RESPONSE_BYTES,
              Math.max(needed, buffer.length * 2),
            );
            const next = Buffer.allocUnsafe(capacity);
            buffer.copy(next, 0, 0, bytes);
            buffer = next;
          }
          chunk.copy(buffer, bytes);
          bytes = needed;
        });
        response.on("error", reject);
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 502,
            contentType: response.headers["content-type"] ?? "application/json",
            bytes: buffer.subarray(0, bytes),
          }),
        );
      },
    );
    request.on("timeout", () => request.destroy(new Error("swarm_board sidecar timed out")));
    request.on("error", reject);
  });
}

interface RunningSidecar {
  readonly child: NodeChildProcess.ChildProcess;
  readonly uiToken: string;
  readonly port: Promise<number>;
  readonly exited: Promise<void>;
  lastUsedMs: number;
}

export interface SwarmNativeSidecarManager {
  readonly ensure: (
    root: SwarmAppDataRoot & { readonly nativeBoardDir: string },
    nowMs: number,
  ) => Promise<{ readonly port: number; readonly uiToken: string }>;
  readonly request: (
    root: SwarmAppDataRoot & { readonly nativeBoardDir: string },
    nowMs: number,
    pathWithQuery: string,
  ) => Promise<{
    readonly status: number;
    readonly contentType: string;
    readonly bytes: Uint8Array;
  }>;
  readonly discard: (rootKey: string) => void;
  readonly sweepIdle: (nowMs: number) => void;
  readonly closeAll: () => Promise<void>;
  readonly runningCount: () => number;
}

function stopSidecar(sidecar: RunningSidecar): Promise<void> {
  sidecar.child.stdin?.end();
  if (sidecar.child.exitCode === null && sidecar.child.signalCode === null) {
    sidecar.child.kill();
  }
  return Promise.race([
    sidecar.exited,
    new Promise<void>((resolve) => setTimeout(resolve, SIDECAR_EXIT_WAIT_MS).unref()),
  ]);
}

function makeSwarmNativeSidecarManager(options?: {
  readonly execPath?: string | undefined;
  readonly idleMs?: number | undefined;
  readonly requestTimeoutMs?: number | undefined;
}): SwarmNativeSidecarManager {
  const execPath = options?.execPath ?? process.execPath;
  const idleMs = options?.idleMs ?? DEFAULT_IDLE_MS;
  const requestTimeoutMs = options?.requestTimeoutMs ?? SIDECAR_REQUEST_TIMEOUT_MS;
  const running = new Map<string, RunningSidecar>();
  let bufferedResponses = 0;
  let loaderUrl: string | null = null;

  const discard = (rootKey: string) => {
    const sidecar = running.get(rootKey);
    if (!sidecar) return;
    running.delete(rootKey);
    void stopSidecar(sidecar);
  };

  const spawnSidecar = (
    root: SwarmAppDataRoot & { readonly nativeBoardDir: string },
    nowMs: number,
  ): RunningSidecar => {
    loaderUrl ??= buildSidecarLoaderUrl();
    const uiToken = NodeCrypto.randomBytes(24).toString("base64url");
    const child = NodeChildProcess.spawn(
      execPath,
      ["--import", loaderUrl, NodePath.join(root.nativeBoardDir, "main.mjs")],
      {
        cwd: root.nativeBoardDir,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: "1",
          SWARM_OVERVIEW: "true",
          SWARM_GRAPH_TAB: "true",
          SWARM_RAW_TAB: "true",
          ANTIGRAVITY_EXECUTABLE_DATA_DIR: NodePath.join(
            root.appDataDir,
            "sidecar_data",
            "swarm",
            "swarm_board",
            "data",
          ),
          ANTIGRAVITY_LS_ADDRESS: "127.0.0.1:1",
          ANTIGRAVITY_CSRF_TOKEN: "local-readonly",
          ANTIGRAVITY_SIDECAR_WEB_PORT: "0",
          ANTIGRAVITY_SIDECAR_UI_TOKEN: uiToken,
        },
      },
    );
    const exited = new Promise<void>((resolve) => {
      child.once("exit", () => resolve());
      child.once("error", () => resolve());
    });
    const port = new Promise<number>((resolve, reject) => {
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => {
        reject(new Error(`swarm_board sidecar did not start: ${stderr.slice(-400)}`));
        if (running.get(root.rootKey)?.child === child) discard(root.rootKey);
      }, SIDECAR_START_TIMEOUT_MS);
      timer.unref();
      child.stdout?.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
        const match = LISTENING_RE.exec(stdout);
        if (match) {
          clearTimeout(timer);
          resolve(Number(match[1]));
        } else if (stdout.length > 16_384) {
          stdout = stdout.slice(-1024);
        }
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr = `${stderr}${chunk.toString("utf8")}`.slice(-2048);
      });
      void exited.then(() => {
        clearTimeout(timer);
        reject(new Error(`swarm_board sidecar exited: ${stderr.slice(-400)}`));
        if (running.get(root.rootKey)?.child === child) running.delete(root.rootKey);
      });
    });
    port.catch(() => undefined);
    return { child, uiToken, port, exited, lastUsedMs: nowMs };
  };

  const ensure: SwarmNativeSidecarManager["ensure"] = async (root, nowMs) => {
    let sidecar = running.get(root.rootKey);
    if (!sidecar || sidecar.child.exitCode !== null || sidecar.child.signalCode !== null) {
      sidecar = spawnSidecar(root, nowMs);
      running.set(root.rootKey, sidecar);
    }
    sidecar.lastUsedMs = Math.max(sidecar.lastUsedMs, nowMs);
    return { port: await sidecar.port, uiToken: sidecar.uiToken };
  };

  return {
    ensure,
    request: async (root, nowMs, pathWithQuery) => {
      if (bufferedResponses >= MAX_BUFFERED_RESPONSES) {
        return {
          status: 503,
          contentType: "text/plain",
          bytes: Buffer.from("Swarm proxy is busy."),
        };
      }
      bufferedResponses++;
      try {
        const sidecar = await ensure(root, nowMs);
        try {
          return await requestLoopback(
            sidecar.port,
            pathWithQuery,
            sidecar.uiToken,
            requestTimeoutMs,
          );
        } catch (cause) {
          const current = running.get(root.rootKey);
          if (
            current?.uiToken === sidecar.uiToken &&
            (current.child.exitCode !== null ||
              current.child.signalCode !== null ||
              (cause instanceof Error && "code" in cause && cause.code === "ECONNREFUSED"))
          ) {
            discard(root.rootKey);
          }
          throw cause;
        }
      } finally {
        bufferedResponses--;
      }
    },
    discard,
    sweepIdle: (nowMs) => {
      for (const [rootKey, sidecar] of running) {
        if (nowMs - sidecar.lastUsedMs >= idleMs) discard(rootKey);
      }
    },
    closeAll: async () => {
      const sidecars = [...running.values()];
      running.clear();
      await Promise.all(sidecars.map(stopSidecar));
    },
    runningCount: () => running.size,
  };
}

function makeTicketStore(ttlMs: number) {
  const tickets = new Map<string, number>();
  return {
    issue: (nowMs: number) => {
      for (const [ticket, expiresAt] of tickets) {
        if (expiresAt <= nowMs) tickets.delete(ticket);
      }
      while (tickets.size >= MAX_TICKETS) {
        const oldest = tickets.keys().next().value;
        if (oldest === undefined) break;
        tickets.delete(oldest);
      }
      const ticket = NodeCrypto.randomBytes(32).toString("base64url");
      const expiresAt = nowMs + ttlMs;
      tickets.set(ticket, expiresAt);
      return { ticket, expiresAt };
    },
    verify: (ticket: string, nowMs: number) => {
      const expiresAt = tickets.get(ticket);
      if (expiresAt === undefined) return false;
      if (expiresAt <= nowMs) {
        tickets.delete(ticket);
        return false;
      }
      tickets.set(ticket, nowMs + ttlMs);
      return true;
    },
  };
}

async function readBrainFrame(
  appDataDir: string,
  target: string | null,
): Promise<{ readonly bytes: Uint8Array; readonly type: string } | null> {
  if (!target || target.length > MAX_FRAME_PATH_CHARS || target.includes("\0")) return null;
  if (!NodePath.isAbsolute(target)) return null;
  if (!FRAME_TYPES[NodePath.extname(target).toLowerCase()]) return null;
  try {
    const brainDir = NodePath.join(appDataDir, "brain");
    const brainReal = await NodeFSP.realpath(brainDir);
    // Reject before realpath so a UNC target never makes Windows dial out to another host.
    const lexical = NodePath.resolve(target);
    if (!isPathInsideRoot(brainDir, lexical) && !isPathInsideRoot(brainReal, lexical)) return null;
    const real = await NodeFSP.realpath(target);
    const type = FRAME_TYPES[NodePath.extname(real).toLowerCase()];
    if (!type || real === brainReal || !isPathInsideRoot(brainReal, real)) return null;
    const stat = await NodeFSP.stat(real);
    if (!stat.isFile() || stat.size > MAX_FRAME_BYTES) return null;
    return { bytes: await NodeFSP.readFile(real), type };
  } catch {
    return null;
  }
}

class SwarmNativeError {
  readonly _tag = "SwarmNativeError";
  readonly cause: unknown;
  constructor(cause: unknown) {
    this.cause = cause;
  }
}

const notFound = () => HttpServerResponse.text("Not found", { status: 404, headers: NO_STORE });

function jsonError(status: number, error: string, code: string) {
  return HttpServerResponse.jsonUnsafe({ error, code }, { status, headers: NO_STORE });
}

const handleAuthErrors = Effect.catchTags({
  EnvironmentAuthInvalidError: () =>
    Effect.succeed(jsonError(401, "Authentication required.", "unauthorized")),
  EnvironmentScopeRequiredError: () =>
    Effect.succeed(jsonError(403, "Missing required orchestration:read permission.", "forbidden")),
});

export function createSwarmNativeRouteLayer(
  options?: SwarmScanSourceOptions & {
    readonly execPath?: string | undefined;
    readonly idleMs?: number | undefined;
    readonly ticketTtlMs?: number | undefined;
    readonly requestTimeoutMs?: number | undefined;
  },
) {
  return Layer.unwrap(
    Effect.gen(function* () {
      const manager = yield* Effect.acquireRelease(
        Effect.sync(() => makeSwarmNativeSidecarManager(options)),
        (created) => Effect.promise(() => created.closeAll()),
      );
      yield* Effect.forkScoped(
        Clock.currentTimeMillis.pipe(
          Effect.map((nowMs) => manager.sweepIdle(nowMs)),
          Effect.repeat(Schedule.spaced(IDLE_SWEEP_MS)),
        ),
      );
      const ticketTtlMs = options?.ticketTtlMs ?? DEFAULT_TICKET_TTL_MS;
      const tickets = makeTicketStore(ticketTtlMs);

      const issueTicket = Effect.fn("SwarmNativeRoute.issueTicket")(function* () {
        yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);
        const nowMs = yield* Clock.currentTimeMillis;
        const issued = tickets.issue(nowMs);
        return HttpServerResponse.jsonUnsafe(
          {
            ticket: issued.ticket,
            expiresAt: DateTime.formatIso(DateTime.makeUnsafe(issued.expiresAt)),
          },
          { status: 200, headers: NO_STORE },
        );
      });

      const proxyApi = Effect.fn("SwarmNativeRoute.proxyApi")(function* (
        root: SwarmAppDataRoot & { readonly nativeBoardDir: string },
        subPath: string,
        url: URL,
      ) {
        const nowMs = yield* Clock.currentTimeMillis;
        const query = new URLSearchParams(url.searchParams);
        query.delete("token");
        const queryString = query.toString();
        const upstream = yield* Effect.tryPromise({
          try: () =>
            manager.request(root, nowMs, `${subPath}${queryString ? `?${queryString}` : ""}`),
          catch: (cause) => new SwarmNativeError(cause),
        });
        return HttpServerResponse.uint8Array(upstream.bytes, {
          status: upstream.status,
          contentType: upstream.contentType,
          headers: SANDBOX_READABLE,
        });
      });

      const serveNative = Effect.fn("SwarmNativeRoute.serve")(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const params = yield* HttpRouter.params;
        const rootKey = params.rootKey ?? "";
        if (!ROOT_KEY_RE.test(rootKey)) return notFound();
        const url = new URL(request.url, "http://127.0.0.1");
        const basePath = swarmNativeBasePath(rootKey);
        if (!validNativeQuery(url.searchParams)) return Input.invalidQuery();
        const queryTicket = url.searchParams.get("token");
        const headerTicket = request.headers["x-sidecar-token"];
        const ticket = queryTicket ?? (typeof headerTicket === "string" ? headerTicket : null);
        const nowMs = yield* Clock.currentTimeMillis;
        const validTicket = ticket !== null && tickets.verify(ticket, nowMs);
        if (!validTicket && url.pathname === `${basePath}/api/ticket-renew`) {
          return HttpServerResponse.empty({ status: 401, headers: SANDBOX_READABLE });
        }
        if (!validTicket) yield* authenticateRawRouteWithScope(AuthOrchestrationReadScope);

        const subPath = url.pathname.startsWith(basePath)
          ? url.pathname.slice(basePath.length) || "/"
          : "/";
        if (subPath === "/api/ticket-renew") {
          return HttpServerResponse.empty({ status: 204, headers: SANDBOX_READABLE });
        }
        const isIndex = subPath === "/" || subPath === "/index.html";
        const staticFile = STATIC_FILES[subPath];
        if (
          !isIndex &&
          !staticFile &&
          subPath !== "/preload.js" &&
          subPath !== "/api/frame" &&
          !PROXIED_API_PATHS.has(subPath)
        ) {
          return notFound();
        }

        const sources = yield* resolveSwarmScanSources(options);
        const resolved = yield* Effect.tryPromise({
          try: () => resolveSwarmAppDataRootByKey(rootKey, sources),
          catch: (cause) => new SwarmNativeError(cause),
        });
        if (resolved === null || resolved.nativeBoardDir === null) return notFound();
        const root = { ...resolved, nativeBoardDir: resolved.nativeBoardDir };

        if (subPath === "/preload.js") {
          return HttpServerResponse.text(
            buildNativePreloadJs(basePath, Math.min(5 * 60_000, Math.ceil(ticketTtlMs / 3))),
            {
              contentType: "text/javascript; charset=utf-8",
              headers: NO_STORE,
            },
          );
        }
        if (subPath === "/api/frame") {
          const frame = yield* Effect.promise(() =>
            readBrainFrame(root.appDataDir, url.searchParams.get("path")),
          );
          if (frame === null) return notFound();
          return HttpServerResponse.uint8Array(frame.bytes, {
            contentType: frame.type,
            headers: { ...SANDBOX_READABLE, "cache-control": "private, max-age=3600" },
          });
        }
        if (PROXIED_API_PATHS.has(subPath)) {
          return yield* proxyApi(root, subPath, url);
        }

        const [fileName, contentType] = isIndex
          ? (["index.html", "text/html; charset=utf-8"] as const)
          : staticFile!;
        const source = yield* Effect.tryPromise({
          try: () => NodeFSP.readFile(NodePath.join(root.nativeBoardDir, fileName), "utf8"),
          catch: (cause) => new SwarmNativeError(cause),
        });
        const body = isIndex
          ? rewriteNativeIndexHtml(
              source,
              basePath,
              validTicket ? ticket : tickets.issue(nowMs).ticket,
            )
          : fileName === "app.js"
            ? rewriteNativeAppJs(source, basePath)
            : fileName === "hive.js"
              ? rewriteNativeHiveJs(source, basePath)
              : source;
        return HttpServerResponse.text(body, {
          contentType,
          headers: isIndex
            ? NATIVE_INDEX_HEADERS
            : fileName === "narrator_bootstrap.js"
              ? SANDBOX_READABLE
              : NO_STORE,
        });
      });

      const failSoft = (message: string) =>
        Effect.orElseSucceed(() => jsonError(500, message, "internal_error"));

      return Layer.mergeAll(
        HttpRouter.add(
          "POST",
          SWARM_NATIVE_TICKET_PATH,
          issueTicket().pipe(handleAuthErrors, failSoft("Unexpected error while issuing ticket.")),
        ),
        HttpRouter.add(
          "GET",
          `${SWARM_NATIVE_BASE_PATH}/:rootKey`,
          serveNative().pipe(handleAuthErrors, failSoft("Native swarm board is unavailable.")),
        ),
        HttpRouter.add(
          "GET",
          `${SWARM_NATIVE_BASE_PATH}/:rootKey/*`,
          serveNative().pipe(handleAuthErrors, failSoft("Native swarm board is unavailable.")),
        ),
      );
    }),
  );
}

export const layerSwarmNativeRoute = createSwarmNativeRouteLayer();
