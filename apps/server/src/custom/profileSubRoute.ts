// @effect-diagnostics nodeBuiltinImport:off -- Reads local exported Surge Verge profile files and secret token file from disk.
import * as Input from "./customInput.ts";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { ServerConfig } from "../config.ts";
import { requestUrl } from "../requestUrl.ts";

const validSubQuery = Input.queryValidator({ token: Input.optionalString(4096) });

const TOKEN_FILENAME = "profile-sub-token.json";
const SURGE_MANAGED_INTERVAL_SECONDS = 3600;
const ANDROID_UPDATE_INTERVAL_HOURS = "12";

type SubscriptionTarget = "android" | "surge" | "loon";

interface TargetSpec {
  readonly fileName: string;
  readonly downloadName: string;
  readonly contentType: string;
  readonly injectSurgeManagedHeader: boolean;
  readonly updateIntervalHours?: string;
}

class ProfileSubIoError extends Schema.TaggedError<ProfileSubIoError>()("ProfileSubIoError", {
  cause: Schema.Unknown,
}) {}

const TARGET_SPECS: Readonly<Record<SubscriptionTarget, TargetSpec>> = {
  android: {
    fileName: "SurgeVerge-Android-融合配置.yaml",
    downloadName: "SurgeVerge-Android.yaml",
    contentType: "text/yaml; charset=utf-8",
    injectSurgeManagedHeader: false,
    updateIntervalHours: ANDROID_UPDATE_INTERVAL_HOURS,
  },
  surge: {
    fileName: "SurgeVerge-Surge.conf",
    downloadName: "SurgeVerge-Surge.conf",
    contentType: "text/plain; charset=utf-8",
    injectSurgeManagedHeader: true,
  },
  loon: {
    fileName: "SurgeVerge-iOS-Loon.conf",
    downloadName: "SurgeVerge-Loon.conf",
    contentType: "text/plain; charset=utf-8",
    injectSurgeManagedHeader: false,
  },
};

export interface ProfileSubRouteOptions {
  readonly releaseDir?: string;
  readonly tokenFilePath?: string;
}

function jsonNoStore(body: unknown, status = 200) {
  return HttpServerResponse.jsonUnsafe(body, {
    status,
    headers: {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

function normalizeTarget(raw: string | undefined): SubscriptionTarget | null {
  if (!raw) {
    return null;
  }
  const key = raw
    .trim()
    .toLowerCase()
    .replace(/\.(?:yaml|yml|conf)$/i, "");
  if (key === "android" || key === "surge" || key === "loon") {
    return key;
  }
  return null;
}

function extractSearchParams(request: HttpServerRequest.HttpServerRequest): URLSearchParams {
  const parsed = requestUrl(request);
  if (Option.isSome(parsed)) {
    return parsed.value.searchParams;
  }
  const queryIndex = request.url.indexOf("?");
  return new URLSearchParams(queryIndex === -1 ? "" : request.url.slice(queryIndex + 1));
}

function extractProvidedToken(request: HttpServerRequest.HttpServerRequest): string | null {
  const queryToken = extractSearchParams(request).get("token")?.trim();
  if (queryToken && queryToken.length > 0) {
    return queryToken;
  }
  const authHeader = request.headers["authorization"];
  if (typeof authHeader === "string") {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match?.[1]?.trim()) {
      return match[1].trim();
    }
  }
  return null;
}

function timingSafeTokenEquals(expected: string, provided: string): boolean {
  const expectedDigest = NodeCrypto.createHash("sha256").update(expected, "utf8").digest();
  const providedDigest = NodeCrypto.createHash("sha256").update(provided, "utf8").digest();
  return NodeCrypto.timingSafeEqual(expectedDigest, providedDigest);
}

function isPrivateOrLocalHost(host: string): boolean {
  const withoutPort = host.startsWith("[")
    ? host.slice(1, host.indexOf("]") === -1 ? host.length : host.indexOf("]"))
    : (host.split(":")[0] ?? host);
  const lower = withoutPort.toLowerCase();
  if (
    lower === "localhost" ||
    lower === "::1" ||
    lower.endsWith(".local") ||
    lower.endsWith(".lan")
  ) {
    return true;
  }
  if (/^127\./.test(lower) || /^10\./.test(lower) || /^192\.168\./.test(lower)) {
    return true;
  }
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(lower)) {
    return true;
  }
  return false;
}

function sanitizeHeaderHost(raw: string | undefined): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  if (!/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::[0-9]{1,5})?$/iu.test(raw)) return null;
  const parsed = URL.parse(`https://${raw}`);
  return parsed?.host === undefined ? null : raw.toLowerCase();
}

function resolveRequestOrigin(
  request: HttpServerRequest.HttpServerRequest,
  configured: string,
): string | null {
  if (configured) {
    const url = URL.parse(configured);
    if (
      !url ||
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      return null;
    return url.origin;
  }
  const url = Option.getOrUndefined(requestUrl(request));
  const host = sanitizeHeaderHost(request.headers.host ?? url?.host);
  if (!host) return null;
  const proto = url?.protocol === "https:" || !isPrivateOrLocalHost(host) ? "https" : "http";
  return `${proto}://${host}`;
}

export function injectSurgeManagedConfigHeader(
  rawContent: string,
  managedUrl: string,
  intervalSeconds = SURGE_MANAGED_INTERVAL_SECONDS,
): string {
  const normalized = rawContent.replace(/^\uFEFF/, "");
  const lines = normalized.split(/\r?\n/);
  let startIndex = 0;
  if (lines[0]?.trim().toUpperCase().startsWith("#!MANAGED-CONFIG")) {
    startIndex = 1;
    while (startIndex < lines.length && lines[startIndex]?.trim() === "") {
      startIndex += 1;
    }
  }
  const headerLine = `#!MANAGED-CONFIG ${managedUrl} interval=${intervalSeconds} strict=false`;
  const body = lines.slice(startIndex).join("\n");
  return `${headerLine}\n\n${body}`;
}

async function readOrCreateToken(tokenFilePath: string, createdAtIso?: string): Promise<string> {
  try {
    const raw = await NodeFSP.readFile(tokenFilePath, "utf8");
    const parsed = JSON.parse(raw) as { token?: unknown };
    if (typeof parsed.token === "string" && parsed.token.trim().length >= 16) {
      return parsed.token.trim();
    }
    throw new Error("Invalid subscription token file.");
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
  }

  const token = NodeCrypto.randomBytes(32).toString("base64url");
  await NodeFSP.mkdir(NodePath.dirname(tokenFilePath), { recursive: true });
  const suffix = NodeCrypto.randomBytes(6).toString("hex");
  const tmpPath = `${tokenFilePath}.tmp.${process.pid}.${suffix}`;
  const payload = JSON.stringify(
    {
      token,
      createdAt: createdAtIso ?? DateTime.formatIso(DateTime.nowUnsafe()),
    },
    null,
    2,
  );
  await NodeFSP.writeFile(tmpPath, `${payload}\n`, { encoding: "utf8", mode: 0o600 });
  await NodeFSP.rename(tmpPath, tokenFilePath);
  return token;
}

const pendingTokens = new Map<string, Promise<string>>();

export function ensureProfileSubToken(
  tokenFilePath: string,
  createdAtIso?: string,
): Promise<string> {
  const path = NodePath.resolve(tokenFilePath);
  const pending = pendingTokens.get(path);
  if (pending) return pending;
  const result = readOrCreateToken(path, createdAtIso).finally(() => pendingTokens.delete(path));
  pendingTokens.set(path, result);
  return result;
}

export function makeProfileSubRoutes(options?: ProfileSubRouteOptions) {
  return HttpRouter.add(
    "GET",
    "/api/custom/sub/:target",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const params = yield* HttpRouter.params;
      const target = normalizeTarget(params["target"]);
      if (!target) {
        return jsonNoStore({ ok: false, error: "Unsupported subscription target." }, 404);
      }

      const releaseDir =
        options?.releaseDir?.trim() ||
        (yield* Config.String("GLIMMER_PROFILE_SUB_DIR").pipe(Config.withDefault(""))).trim() ||
        (yield* Config.String("GLIMMER_SUB_RELEASE_DIR").pipe(Config.withDefault(""))).trim();
      if (!releaseDir) {
        return jsonNoStore({ ok: false, error: "请先配置订阅目录 GLIMMER_PROFILE_SUB_DIR。" }, 503);
      }

      const serverConfig = yield* ServerConfig;
      const tokenFilePath =
        options?.tokenFilePath?.trim() || NodePath.join(serverConfig.secretsDir, TOKEN_FILENAME);
      const nowIso = DateTime.formatIso(yield* DateTime.now);

      const expectedToken = yield* Effect.tryPromise({
        try: () => ensureProfileSubToken(tokenFilePath, nowIso),
        catch: (cause) => new ProfileSubIoError({ cause }),
      });
      if (!validSubQuery(extractSearchParams(request))) return Input.invalidQuery();
      const providedToken = extractProvidedToken(request);
      if (!providedToken || !timingSafeTokenEquals(expectedToken, providedToken)) {
        return jsonNoStore({ ok: false, error: "Unauthorized." }, 401);
      }

      const spec = TARGET_SPECS[target];
      const configuredFileName = (yield* Config.String(
        `GLIMMER_PROFILE_SUB_${target.toUpperCase()}_FILE`,
      ).pipe(Config.withDefault(""))).trim();
      const fileName = configuredFileName || spec.fileName;
      if (fileName === "." || fileName === ".." || /[\\/:]/u.test(fileName)) {
        return jsonNoStore({ ok: false, error: "订阅文件名无效，请检查配置。" }, 503);
      }
      const filePath = NodePath.join(releaseDir, fileName);

      const fileStat = yield* Effect.tryPromise({
        try: () => NodeFSP.stat(filePath),
        catch: (cause) => new ProfileSubIoError({ cause }),
      }).pipe(Effect.option);
      if (Option.isNone(fileStat) || !fileStat.value.isFile()) {
        return jsonNoStore({ ok: false, error: "Profile file not found." }, 404);
      }

      let content = yield* Effect.tryPromise({
        try: () => NodeFSP.readFile(filePath, "utf8"),
        catch: (cause) => new ProfileSubIoError({ cause }),
      });
      if (spec.injectSurgeManagedHeader) {
        const configured = yield* Config.String("GLIMMER_PROFILE_SUB_ORIGIN").pipe(
          Config.withDefault(""),
        );
        const configuredOrigin = configured.trim();
        const host = request.headers.host ?? Option.getOrUndefined(requestUrl(request))?.host;
        const loopback = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]+)?$/iu.test(host ?? "");
        const origin =
          configuredOrigin || !loopback
            ? resolveRequestOrigin(request, configuredOrigin)
            : undefined;
        if (origin === null)
          return jsonNoStore(
            { ok: false, error: "订阅地址无效，请检查 GLIMMER_PROFILE_SUB_ORIGIN。" },
            400,
          );
        if (origin !== undefined) {
          const managedUrl = `${origin}/api/custom/sub/surge?token=${encodeURIComponent(expectedToken)}`;
          content = injectSurgeManagedConfigHeader(content, managedUrl);
        }
      }

      const headers: Record<string, string> = {
        "content-type": spec.contentType,
        "content-disposition": `attachment; filename="${spec.downloadName}"`,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "last-modified": fileStat.value.mtime.toUTCString(),
        ...(spec.updateIntervalHours
          ? { "profile-update-interval": spec.updateIntervalHours }
          : {}),
      };

      return HttpServerResponse.text(content, {
        status: 200,
        headers,
      });
    }).pipe(
      Effect.orElseSucceed(() =>
        jsonNoStore({ ok: false, error: "Failed to serve subscription profile." }, 500),
      ),
    ),
  );
}

export const layerProfileSubRoute = makeProfileSubRoutes();
