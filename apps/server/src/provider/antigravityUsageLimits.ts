import * as NodeModule from "node:module";

import type { AntigravitySettings, ServerProviderUsageWindow } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Cache from "effect/Cache";
import * as Clock from "effect/Clock";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as ChildProcess from "effect/process/ChildProcess";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientError,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/http";

import { collectUint8StreamText } from "@t3tools/provider-core/server/collectStreamText";
import {
  makeUnavailableUsageLimits,
  makeUsageLimits,
} from "@t3tools/provider-core/server/usageLimits";

function antigravityUserAgent(platform: NodeJS.Platform, architecture: NodeJS.Architecture) {
  return `antigravity/hub/2.24.0 (aidev_client; os_type=${platform}; arch=${architecture}; cl=963137146)`;
}

const DAILY_ENDPOINT = "https://daily-cloudcode-pa.googleapis.com";
const PROD_ENDPOINT = "https://cloudcode-pa.googleapis.com";
// The ACP runtime meters consumer tiers on the daily host and GCP-terms tiers on prod.
// The sign-in method stands in for the tier.
const ENDPOINTS = {
  "oauth-personal": [DAILY_ENDPOINT, PROD_ENDPOINT],
  "oauth-business": [PROD_ENDPOINT, DAILY_ENDPOINT],
};
const SUMMARY_WINDOW_MINS = new Map([
  ["5h", 5 * 60],
  ["weekly", 7 * 24 * 60],
]);
const MANUAL_REDIRECT: RequestInit = { redirect: "manual" };
const TokenFile = Schema.Struct({
  client_id: Schema.NonEmptyString,
  client_secret: Schema.NonEmptyString,
  refresh_token: Schema.NonEmptyString,
  project_id: Schema.optional(Schema.String),
});
// The 1.5.x CLI never writes acp_token.json: it keeps its sign-in in the OS keyring, or in
// antigravity-oauth-token without one or when T3 bypasses the keyring. It stores no OAuth client, so T3 cannot refresh it.
const CliToken = Schema.Struct({
  token: Schema.Struct({
    access_token: Schema.NonEmptyString,
    refresh_token: Schema.optional(Schema.String),
    expiry: Schema.optional(Schema.String),
  }),
});
const AcpAuthState = Schema.Struct({
  methodId: Schema.optional(Schema.String),
});
const TokenResponse = Schema.Struct({
  access_token: Schema.NonEmptyString,
  expires_in: Schema.Number.check(Schema.isGreaterThan(0)),
});
const UserInfo = Schema.Struct({ id: Schema.NonEmptyString });
const Quota = Schema.Struct({
  remainingFraction: Schema.optional(Schema.Number),
  resetTime: Schema.optional(Schema.String),
});
const Bucket = Schema.Struct({
  ...Quota.fields,
  bucketId: Schema.NonEmptyString,
  window: Schema.optional(Schema.String),
  displayName: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  disabled: Schema.optional(Schema.Boolean),
});
const Summary = Schema.Struct({
  groups: Schema.optional(
    Schema.Array(
      Schema.Struct({
        displayName: Schema.optional(Schema.String),
        buckets: Schema.optional(Schema.Array(Bucket)),
      }),
    ),
  ),
  buckets: Schema.optional(Schema.Array(Bucket)),
});
const CliUsageBucket = Schema.Struct({
  id: Schema.optional(Schema.NonEmptyString),
  bucketId: Schema.optional(Schema.NonEmptyString),
  name: Schema.optional(Schema.String),
  displayName: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  window: Schema.optional(Schema.String),
  remaining_fraction: Schema.optional(Schema.Number),
  remainingFraction: Schema.optional(Schema.Number),
  reset_time: Schema.optional(Schema.String),
  resetTime: Schema.optional(Schema.String),
  disabled: Schema.optional(Schema.Boolean),
});
const CliUsageGroup = Schema.Struct({
  name: Schema.optional(Schema.String),
  displayName: Schema.optional(Schema.String),
  buckets: Schema.optional(Schema.Array(CliUsageBucket)),
});
const CliUsageOutput = Schema.Struct({
  status: Schema.optional(Schema.String),
  command: Schema.optional(
    Schema.Struct({
      name: Schema.optional(Schema.String),
      data: Schema.optional(
        Schema.Struct({
          groups: Schema.optional(Schema.Array(CliUsageGroup)),
          buckets: Schema.optional(Schema.Array(CliUsageBucket)),
        }),
      ),
    }),
  ),
});
const Models = Schema.Struct({
  models: Schema.Record(
    Schema.String,
    Schema.Struct({
      modelProvider: Schema.optional(Schema.String),
      quotaInfo: Schema.optional(Quota),
      weeklyQuotaInfo: Schema.optional(Quota),
    }),
  ),
});

const decodeTokenFile = Schema.decodeEffect(Schema.fromJsonString(TokenFile));
const decodeCliToken = Schema.decodeEffect(Schema.fromJsonString(CliToken));
const decodeAcpAuthState = Schema.decodeEffect(Schema.fromJsonString(AcpAuthState));
const decodeTokenResponse = Schema.decodeUnknownEffect(TokenResponse);
const decodeUserInfo = Schema.decodeUnknownEffect(UserInfo);
const decodeSummary = Schema.decodeUnknownEffect(Summary);
const decodeCliUsageOutput = Schema.decodeEffect(Schema.fromJsonString(CliUsageOutput));
const decodeModels = Schema.decodeUnknownEffect(Models);

function iso(value: string | undefined): string | undefined {
  const parsed = value ? DateTime.make(value) : Option.none();
  return Option.isSome(parsed) ? DateTime.formatIso(parsed.value) : undefined;
}

function quotaWindow(
  id: string,
  label: string,
  quota: typeof Quota.Type,
  kind: ServerProviderUsageWindow["kind"] = "other",
  windowDurationMins?: number,
): ServerProviderUsageWindow | undefined {
  if (quota.remainingFraction === undefined || !Number.isFinite(quota.remainingFraction)) {
    return undefined;
  }
  const resetsAt = iso(quota.resetTime);
  return {
    id,
    label,
    kind,
    usedPercent: (1 - Math.max(0, Math.min(1, quota.remainingFraction))) * 100,
    ...(resetsAt ? { resetsAt } : {}),
    ...(windowDurationMins === undefined ? {} : { windowDurationMins }),
  };
}

function summaryResetTime(
  bucket: typeof Bucket.Type,
  windowDurationMins: number | undefined,
  requestedAt: number,
): string | undefined {
  // Untouched summary buckets report a rolling full-window reset.
  const untouched =
    bucket.remainingFraction === 1 &&
    bucket.description === undefined &&
    windowDurationMins !== undefined &&
    Math.abs(Date.parse(bucket.resetTime ?? "") - requestedAt - windowDurationMins * 60_000) <=
      60_000;
  return untouched ? undefined : bucket.resetTime;
}

const sha256 = Effect.fnUntraced(function* (text: string) {
  const digest = yield* (yield* Digest.Digest).digest(
    Digest.sha256,
    new TextEncoder().encode(text),
  );
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
});

/** go-keyring stores UTF-8, which it prefixes and encodes on macOS. */
export function decodeGoKeyringSecret(secret: ArrayLike<number>): string {
  // The binding resolves a plain number array at runtime despite its Uint8Array type.
  const text = new TextDecoder().decode(Uint8Array.from(secret));
  if (text.startsWith("go-keyring-base64:")) {
    return Buffer.from(text.slice("go-keyring-base64:".length), "base64").toString("utf8");
  }
  if (text.startsWith("go-keyring-encoded:")) {
    return Buffer.from(text.slice("go-keyring-encoded:".length), "hex").toString("utf8");
  }
  return text;
}

export class AntigravityKeyringError extends Schema.TaggedError<AntigravityKeyringError>()(
  "AntigravityKeyringError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not read the Antigravity sign-in from the system keyring.";
  }
}

export type AntigravityCliUsageResult =
  | { readonly _tag: "ok"; readonly stdout: string }
  | { readonly _tag: "signedOut" };

export class AntigravityCliUsageError extends Schema.TaggedError<AntigravityCliUsageError>()(
  "AntigravityCliUsageError",
  { detail: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return this.detail;
  }
}

const isAntigravityCliUsageError = Schema.is(AntigravityCliUsageError);

export const runAntigravityCliUsage = Effect.fn("AntigravityUsageProbe.runCliUsage")(
  function* <E>(input: {
    readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
    readonly fileSystem?: FileSystem.FileSystem;
    readonly resolveSpawn: Effect.Effect<
      { readonly command: string; readonly env: NodeJS.ProcessEnv },
      E
    >;
    readonly tempDirectory?: string;
  }): Effect.fn.Return<AntigravityCliUsageResult, AntigravityCliUsageError, Scope.Scope> {
    const { command, env } = yield* input.resolveSpawn.pipe(
      Effect.mapError(
        (cause) =>
          new AntigravityCliUsageError({
            detail: "Could not resolve the Antigravity CLI executable.",
            cause,
          }),
      ),
    );
    const fs = input.fileSystem;
    const tempDirectory =
      input.tempDirectory === undefined || fs === undefined
        ? undefined
        : yield* Effect.acquireRelease(
            fs.makeDirectory(input.tempDirectory, { recursive: true }).pipe(
              Effect.andThen(
                fs.makeTempDirectory({ directory: input.tempDirectory, prefix: "usage-" }),
              ),
              Effect.mapError(
                (cause) =>
                  new AntigravityCliUsageError({
                    detail:
                      "Could not prepare temporary directory for Antigravity CLI usage check.",
                    cause,
                  }),
              ),
            ),
            (directory) =>
              fs.remove(directory, { recursive: true, force: true }).pipe(Effect.ignore),
          );
    const child = yield* input.spawner
      .spawn(
        ChildProcess.make(command, ["usage", "--json"], {
          env:
            tempDirectory === undefined
              ? env
              : { ...env, TMPDIR: tempDirectory, TEMP: tempDirectory, TMP: tempDirectory },
          extendEnv: false,
          shell: false,
          stdin: "ignore",
        }),
      )
      .pipe(
        Effect.mapError(
          (cause) =>
            new AntigravityCliUsageError({
              detail: "Could not start the Antigravity CLI usage check.",
              cause,
            }),
        ),
      );
    const [stdout, stderr, exitCode] = yield* Effect.all(
      [
        collectUint8StreamText({ stream: child.stdout, maxBytes: 256 * 1024 }),
        collectUint8StreamText({ stream: child.stderr, maxBytes: 16 * 1024 }),
        child.exitCode,
      ],
      { concurrency: "unbounded" },
    ).pipe(
      Effect.mapError(
        (cause) =>
          new AntigravityCliUsageError({
            detail: "Could not read the Antigravity CLI usage output.",
            cause,
          }),
      ),
    );
    if (!stdout.truncated && Number(exitCode) === 0 && stdout.text.trim().length > 0) {
      return { _tag: "ok", stdout: stdout.text } satisfies AntigravityCliUsageResult;
    }
    const combined = `${stderr.text}\n${stdout.text}`;
    if (/please sign in|not signed in|sign in required|authentication required/i.test(combined)) {
      return { _tag: "signedOut" } satisfies AntigravityCliUsageResult;
    }
    return yield* new AntigravityCliUsageError({
      detail: "Antigravity CLI usage check returned a non-zero exit status.",
    });
  },
  Effect.scoped,
  Effect.timeoutOrElse({
    duration: "30 seconds",
    orElse: () =>
      Effect.fail(
        new AntigravityCliUsageError({
          detail: "Antigravity CLI usage check timed out.",
        }),
      ),
  }),
);

// A single-executable server resolves packages on disk only through `require`.
const requireExternal = NodeModule.createRequire(import.meta.url);

/**
 * go-keyring's Windows target is `gemini:antigravity`; @napi-rs/keyring reads `antigravity.gemini`,
 * and its `withTarget` overwrites the target with an empty secret before reading.
 */
export function readWindowsCliCredential(
  architecture: NodeJS.Architecture,
): Uint8Array | undefined {
  // CREDENTIALW offsets and the pointers below are 64-bit.
  if (architecture !== "x64" && architecture !== "arm64") {
    throw new Error(`no credential access on ${architecture}`);
  }
  const { DataType, load, open } = requireExternal("ffi-rs") as typeof import("ffi-rs");
  open({ library: "t3-advapi32", path: "advapi32.dll" });
  open({ library: "t3-kernel32", path: "kernel32.dll" });
  const copy = (into: Buffer, from: bigint) =>
    load({
      library: "t3-kernel32",
      funcName: "RtlMoveMemory",
      retType: DataType.Void,
      paramsType: [DataType.U8Array, DataType.BigInt, DataType.BigInt],
      paramsValue: [into, from, BigInt(into.length)],
    });
  const out = Buffer.alloc(8);
  const read = load({
    library: "t3-advapi32",
    funcName: "CredReadW",
    retType: DataType.I32,
    // CRED_TYPE_GENERIC
    paramsType: [DataType.WString, DataType.U32, DataType.U32, DataType.U8Array],
    paramsValue: ["gemini:antigravity", 1, 0, out],
    errno: true as const,
  });
  if (read.value === 0) {
    // ERROR_NOT_FOUND
    if (read.errnoCode === 1168) return undefined;
    throw new Error(`CredReadW failed with Windows error ${read.errnoCode}`);
  }
  const credential = out.readBigUInt64LE();
  try {
    // CredentialBlobSize is a DWORD at 32 and CredentialBlob a pointer at 40.
    const header = Buffer.alloc(48);
    copy(header, credential);
    const size = header.readUInt32LE(32);
    if (size === 0) return undefined;
    const blob = Buffer.alloc(size);
    copy(blob, header.readBigUInt64LE(40));
    return blob;
  } finally {
    load({
      library: "t3-advapi32",
      funcName: "CredFree",
      retType: DataType.Void,
      paramsType: [DataType.BigInt],
      paramsValue: [credential],
    });
  }
}

// go-keyring on macOS deletes and recreates its Keychain item on every OAuth refresh, dropping T3
// from the item ACL and raising a password modal. macOS uses the CLI's own `usage --json` instead.
const readCliKeyringSecret = (platform: NodeJS.Platform, architecture: NodeJS.Architecture) =>
  platform === "darwin"
    ? Effect.undefined
    : Effect.tryPromise({
        try: async () => {
          const secret =
            platform === "win32"
              ? readWindowsCliCredential(architecture)
              : await new (
                  requireExternal("@napi-rs/keyring") as {
                    readonly AsyncEntry: new (
                      service: string,
                      user: string,
                    ) => { getSecret(): Promise<Uint8Array | null | undefined> };
                  }
                ).AsyncEntry("gemini", "antigravity").getSecret();
          return secret ? decodeGoKeyringSecret(secret) : undefined;
        },
        catch: (cause) => new AntigravityKeyringError({ cause }),
      });

const makeMacKeyringCache = (
  readSecret: Effect.Effect<string | undefined, AntigravityKeyringError>,
) =>
  Cache.makeWith(
    (_key: "antigravity") =>
      Effect.gen(function* () {
        const stored = yield* readSecret;
        if (stored === undefined) return undefined;
        const { token } = yield* decodeCliToken(stored);
        const now = yield* Clock.currentTimeMillis;
        const expiresAt = token.expiry === undefined ? now + 15 * 60_000 : Date.parse(token.expiry);
        const refreshAt = token.expiry === undefined ? expiresAt : expiresAt - 2 * 60_000;
        return { token, expiresAt, ttl: Duration.millis(Math.max(0, refreshAt - now) || 0) };
      }),
    {
      capacity: 1,
      timeToLive: (exit) =>
        Exit.isSuccess(exit)
          ? (exit.value?.ttl ?? Duration.zero)
          : Exit.findErrorOption(exit).pipe(
                Option.exists((error) => error._tag === "AntigravityKeyringError"),
              )
            ? Duration.minutes(10)
            : Duration.zero,
    },
  );

/** Keys an account by its Google ID, which matches across machines and hubs; refresh tokens do not. */
const antigravityAccountFingerprint = (userInfo: unknown) =>
  decodeUserInfo(userInfo).pipe(Effect.flatMap((info) => sha256(`google-account\0${info.id}`)));

function isUntouchedSummaryWindow(window: ServerProviderUsageWindow): boolean {
  return window.usedPercent === 0 && window.resetsAt === undefined;
}

const isTransportError = (error: unknown) =>
  HttpClientError.isHttpClientError(error) && error.reason._tag === "TransportError";

/** Windows from a `retrieveUserQuotaSummary` answer requested at `requestedAt`. */
const antigravitySummaryWindows = (response: unknown, requestedAt: number) =>
  decodeSummary(response).pipe(Effect.map((summary) => summaryWindows(summary, requestedAt)));

function summaryWindows(summary: typeof Summary.Type, requestedAt: number) {
  const windows = new Map<string, ServerProviderUsageWindow>();
  const disabledIds = new Set<string>();
  const groups = summary.groups?.some((group) => group.buckets?.length)
    ? summary.groups
    : [{ buckets: summary.buckets }];
  for (const group of groups ?? []) {
    for (const bucket of group.buckets ?? []) {
      if (bucket.disabled) {
        disabledIds.add(bucket.bucketId);
        continue;
      }
      // Argon and Carbon are metered separately from the default Gemini buckets.
      const family = bucket.bucketId.startsWith("gemini-argon-")
        ? group.displayName?.trim() || "Gemini Argon"
        : bucket.bucketId.startsWith("gemini-carbon-")
          ? group.displayName?.trim() || "Gemini Carbon"
          : bucket.bucketId.startsWith("gemini-")
            ? "Gemini"
            : bucket.bucketId.startsWith("3p-")
              ? "Claude & GPT (shared)"
              : group.displayName?.trim() || bucket.bucketId;
      const weekly = bucket.window === "weekly";
      const session = bucket.window === "5h";
      const windowDurationMins = SUMMARY_WINDOW_MINS.get(bucket.window ?? "");
      const window = quotaWindow(
        bucket.bucketId,
        `${family} · ${weekly ? "Weekly" : session ? "5-hour" : bucket.displayName?.trim() || "Quota"}`,
        { ...bucket, resetTime: summaryResetTime(bucket, windowDurationMins, requestedAt) },
        weekly ? "weekly" : session ? "session" : "other",
        windowDurationMins,
      );
      if (window) windows.set(window.id, window);
    }
  }
  return { windows: [...windows.values()], disabledIds };
}

/** Older accounts expose model quotas without a window length. Do not invent a reset cadence. */
function modelWindows(models: typeof Models.Type) {
  const windows = new Map<string, ServerProviderUsageWindow>();
  for (const [modelId, model] of Object.entries(models.models)) {
    const family =
      model.modelProvider === "MODEL_PROVIDER_GOOGLE" || modelId.startsWith("gemini-")
        ? "Gemini"
        : model.modelProvider === "MODEL_PROVIDER_ANTHROPIC" || modelId.startsWith("claude-")
          ? "Claude"
          : model.modelProvider === "MODEL_PROVIDER_OPENAI" || modelId.startsWith("gpt-")
            ? "GPT"
            : undefined;
    if (!family) continue;
    for (const [suffix, quota] of [
      ["quota", model.quotaInfo],
      ["weekly", model.weeklyQuotaInfo],
    ] as const) {
      if (!quota) continue;
      const window = quotaWindow(
        `${family.toLowerCase()}-${suffix}`,
        `${family} · ${suffix === "weekly" ? "Weekly" : "Reported quota"}`,
        quota,
        suffix === "weekly" ? "weekly" : "other",
        suffix === "weekly" ? 7 * 24 * 60 : undefined,
      );
      if (!window) continue;
      const previous = windows.get(window.id);
      if (!previous || window.usedPercent > previous.usedPercent) windows.set(window.id, window);
    }
  }
  return [...windows.values()];
}

function normalizeCliUsageBucket(
  bucket: typeof CliUsageBucket.Type,
): typeof Bucket.Type | undefined {
  const bucketId = bucket.bucketId ?? bucket.id;
  if (!bucketId) return undefined;
  const remainingFraction = bucket.remainingFraction ?? bucket.remaining_fraction;
  const resetTime = bucket.resetTime ?? bucket.reset_time;
  const displayName = bucket.displayName ?? bucket.name;
  return {
    bucketId,
    ...(remainingFraction === undefined ? {} : { remainingFraction }),
    ...(resetTime === undefined ? {} : { resetTime }),
    ...(bucket.window === undefined ? {} : { window: bucket.window }),
    ...(displayName === undefined ? {} : { displayName }),
    ...(bucket.description === undefined ? {} : { description: bucket.description }),
    ...(bucket.disabled === undefined ? {} : { disabled: bucket.disabled }),
  };
}

const cliUsageWindows = (stdout: string, requestedAt: number) =>
  decodeCliUsageOutput(stdout).pipe(
    Effect.flatMap((output) => {
      if (output.status !== undefined && output.status !== "SUCCESS") {
        return Effect.fail(
          new AntigravityCliUsageError({
            detail: "Antigravity CLI usage check did not succeed.",
          }),
        );
      }
      const data = output.command?.data;
      const summary: typeof Summary.Type = {
        ...(data?.groups
          ? {
              groups: data.groups.map((group) => ({
                ...((group.displayName ?? group.name) === undefined
                  ? {}
                  : { displayName: group.displayName ?? group.name }),
                ...(group.buckets
                  ? {
                      buckets: group.buckets.flatMap((entry) => {
                        const normalized = normalizeCliUsageBucket(entry);
                        return normalized ? [normalized] : [];
                      }),
                    }
                  : {}),
              })),
            }
          : {}),
        ...(data?.buckets
          ? {
              buckets: data.buckets.flatMap((entry) => {
                const normalized = normalizeCliUsageBucket(entry);
                return normalized ? [normalized] : [];
              }),
            }
          : {}),
      };
      return Effect.succeed(summaryWindows(summary, requestedAt).windows);
    }),
  );

export const makeAntigravityUsageProbe = Effect.fn("makeAntigravityUsageProbe")(function* (input: {
  readonly profileDirectory: string;
  readonly authMethod: AntigravitySettings["authMethod"];
  readonly readKeyringSecret?: Effect.Effect<string | undefined, AntigravityKeyringError>;
  readonly runCliUsage?: Effect.Effect<AntigravityCliUsageResult, AntigravityCliUsageError>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const client = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
  const crypto = yield* Digest.Digest;
  const platform = yield* HostProcess.Platform;
  const architecture = yield* HostProcess.Architecture;
  const tokenPath = path.join(input.profileDirectory, "antigravity-acp", "acp_token.json");
  const cliTokenPath = path.join(
    input.profileDirectory,
    "antigravity-acp",
    "antigravity-oauth-token",
  );
  const acpAuthStatePath = path.join(
    input.profileDirectory,
    "antigravity-acp",
    "cache",
    "acp-auth-state.json",
  );
  const readKeyringSecret = input.readKeyringSecret ?? readCliKeyringSecret(platform, architecture);
  const macKeyring =
    platform !== "darwin" || input.readKeyringSecret === undefined
      ? undefined
      : yield* makeMacKeyringCache(input.readKeyringSecret);
  const readMacKeyring =
    macKeyring &&
    Cache.get(macKeyring, "antigravity").pipe(Effect.forkDetach, Effect.flatMap(Fiber.join));
  const cliUsageCache = input.runCliUsage
    ? yield* Cache.makeWith(
        (_key: "antigravity") =>
          Effect.gen(function* () {
            const requestedAt = yield* Clock.currentTimeMillis;
            const outcome = yield* input.runCliUsage!;
            if (outcome._tag === "signedOut") {
              return { _tag: "signedOut" as const };
            }
            const windows = yield* cliUsageWindows(outcome.stdout, requestedAt);
            return { _tag: "ok" as const, windows };
          }),
        {
          capacity: 1,
          timeToLive: (exit) =>
            Exit.isSuccess(exit) ? Duration.seconds(300) : Duration.seconds(60),
        },
      )
    : undefined;
  // On macOS, the 1.5 CLI still writes Google account sign-ins to the login keychain even when
  // SSH_CONNECTION is set. Require this profile's acp-auth-state.json to match oauth-personal so
  // signed-out Google profiles never inherit another app's keychain entry.
  const canFallbackToKeyring = Effect.gen(function* () {
    if (input.authMethod === "oauth-business") return true;
    if (platform !== "darwin" || input.authMethod !== "oauth-personal") return false;
    if (!(yield* fs.exists(acpAuthStatePath))) return false;
    const raw = yield* fs.readFileString(acpAuthStatePath).pipe(Effect.option);
    if (Option.isNone(raw)) return false;
    const parsed = yield* decodeAcpAuthState(raw.value).pipe(Effect.option);
    return Option.isSome(parsed) && parsed.value.methodId === "oauth-personal";
  });
  let cached:
    | { fingerprint: string; account: string; accessToken: string; expiresAt: number }
    | undefined;
  let cachedCli:
    | { fingerprint: string; expiresAt: number; account: Deferred.Deferred<Option.Option<string>> }
    | undefined;
  let generation = 0;

  const request = (request: HttpClientRequest.HttpClientRequest) =>
    client.execute(request).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, MANUAL_REDIRECT),
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap((response) => response.json),
      Effect.timeout("10 seconds"),
    );
  const requestAccount = (accessToken: string) =>
    request(
      HttpClientRequest.get("https://www.googleapis.com/oauth2/v2/userinfo").pipe(
        HttpClientRequest.setHeaders({ Authorization: `Bearer ${accessToken}` }),
      ),
    ).pipe(Effect.flatMap(antigravityAccountFingerprint));
  const lookupCliAccount = Effect.fn("AntigravityUsageProbe.lookupCliAccount")(function* (
    accessToken: string,
    expiresAt: number,
    validThrough: number,
    startedGeneration: number,
    onUnauthorized: (error: unknown) => Effect.Effect<void>,
  ) {
    const fingerprint = yield* sha256(accessToken);
    const account = yield* Effect.uninterruptible(
      Effect.gen(function* () {
        if (cachedCli?.fingerprint === fingerprint && cachedCli.expiresAt > validThrough) {
          return cachedCli.account;
        }
        const entry = {
          fingerprint,
          expiresAt,
          account: Deferred.makeUnsafe<Option.Option<string>>(),
        };
        if (generation === startedGeneration) cachedCli = entry;
        yield* requestAccount(accessToken).pipe(
          Effect.tapError(onUnauthorized),
          Effect.option,
          Effect.interruptible,
          Effect.onExit((exit) =>
            Effect.sync(() => {
              if (cachedCli === entry && (Exit.isFailure(exit) || Option.isNone(exit.value))) {
                cachedCli = undefined;
              }
            }).pipe(Effect.andThen(Deferred.done(entry.account, exit))),
          ),
          Effect.forkDetach,
        );
        return entry.account;
      }),
    );
    return yield* Deferred.await(account);
  });
  const read = Effect.gen(function* () {
    const startedGeneration = generation;
    const checkedAt = DateTime.formatIso(yield* DateTime.now);
    if (input.authMethod !== "oauth-personal" && input.authMethod !== "oauth-business") {
      return makeUnavailableUsageLimits({ checkedAt, reason: "unsupported" });
    }
    const now = yield* Clock.currentTimeMillis;
    let accessToken: string;
    let account: string;
    let projectId: string | undefined;
    let onUnauthorized: (error: unknown) => Effect.Effect<void> = () => Effect.void;
    if (!(yield* fs.exists(tokenPath))) {
      cached = undefined;
      // Google account instances bypass the keyring, whose one entry every profile shares.
      let signIn: { token: typeof CliToken.Type.token; expiresAt: number } | undefined;
      if (yield* fs.exists(cliTokenPath)) {
        const { token } = yield* fs
          .readFileString(cliTokenPath)
          .pipe(Effect.flatMap(decodeCliToken));
        signIn = { token, expiresAt: Date.parse(token.expiry ?? "") };
      } else if (yield* canFallbackToKeyring) {
        if (cliUsageCache) {
          const cliResult = yield* Cache.get(cliUsageCache, "antigravity");
          if (cliResult._tag === "signedOut") {
            cachedCli = undefined;
            return makeUnavailableUsageLimits({
              checkedAt,
              reason: "unsupported",
              message: "Sign in with Google to see Antigravity limits.",
            });
          }
          if (cliResult.windows.length === 0) {
            return makeUnavailableUsageLimits({
              checkedAt,
              reason: "probeFailed",
              message: "Antigravity did not return usable quota information.",
            });
          }
          return makeUsageLimits({ checkedAt, windows: cliResult.windows });
        }
        if (macKeyring && readMacKeyring) {
          const entry = yield* readMacKeyring;
          signIn = entry;
          if (entry !== undefined) {
            onUnauthorized = (error) =>
              HttpClientError.isHttpClientError(error) &&
              error.reason._tag === "StatusCodeError" &&
              error.reason.response.status === 401
                ? Cache.invalidateWhen(
                    macKeyring,
                    "antigravity",
                    (current) => current === entry,
                  ).pipe(Effect.asVoid)
                : Effect.void;
          }
        } else {
          const stored = yield* readKeyringSecret;
          if (stored !== undefined) {
            const { token } = yield* decodeCliToken(stored);
            signIn = { token, expiresAt: Date.parse(token.expiry ?? "") };
          }
        }
      }
      if (signIn === undefined) {
        cachedCli = undefined;
        return makeUnavailableUsageLimits({
          checkedAt,
          reason: "unsupported",
          message: "Sign in with Google to see Antigravity limits.",
        });
      }
      const { token, expiresAt } = signIn;
      const validThrough = token.expiry === undefined ? now : now + 60_000;
      if (!(expiresAt > validThrough)) {
        cachedCli = undefined;
        return makeUnavailableUsageLimits({
          checkedAt,
          reason: "probeFailed",
          message:
            "Antigravity's saved sign-in has expired. Start an Antigravity turn to renew it, then refresh limits.",
        });
      }
      accessToken = token.access_token;
      const result = yield* lookupCliAccount(
        accessToken,
        expiresAt,
        validThrough,
        startedGeneration,
        onUnauthorized,
      );
      account = Option.isSome(result)
        ? result.value
        : yield* sha256(`antigravity-cli\0${token.refresh_token || accessToken}`);
    } else {
      cachedCli = undefined;
      const token = yield* fs.readFileString(tokenPath).pipe(Effect.flatMap(decodeTokenFile));
      projectId = token.project_id;
      const fingerprint = yield* sha256(
        `${token.client_id}\0${token.refresh_token}\0${token.project_id ?? ""}`,
      );
      if (cached?.fingerprint !== fingerprint || cached.expiresAt <= now + 60_000) {
        cached = undefined;
        const refreshed = yield* request(
          HttpClientRequest.post("https://oauth2.googleapis.com/token").pipe(
            HttpClientRequest.bodyUrlParams({
              client_id: token.client_id,
              client_secret: token.client_secret,
              refresh_token: token.refresh_token,
              grant_type: "refresh_token",
            }),
          ),
        ).pipe(Effect.flatMap(decodeTokenResponse));
        accessToken = refreshed.access_token;
        // Use Google account IDs to merge accounts across environments; refresh tokens differ per machine.
        account = yield* requestAccount(accessToken).pipe(Effect.orElseSucceed(() => fingerprint));
        if (generation === startedGeneration) {
          cached = {
            fingerprint,
            account,
            accessToken,
            expiresAt: now + refreshed.expires_in * 1000,
          };
        }
      } else {
        accessToken = cached.accessToken;
        account = cached.account;
      }
    }
    const endpoints = ENDPOINTS[input.authMethod];
    // Merge endpoints because quota groups differ; the metered host's reading of a bucket wins.
    const fetchEndpoint = Effect.fn("AntigravityUsageProbe.fetchEndpoint")(function* <A, E>(
      endpoint: string,
      operation: string,
      parse: (response: unknown, requestedAt: number) => Effect.Effect<A, E>,
    ) {
      // Capture each request after auth, so refresh latency does not widen the tolerance.
      const requestedAt = yield* Clock.currentTimeMillis;
      return yield* request(
        HttpClientRequest.post(`${endpoint}/v1internal:${operation}`).pipe(
          HttpClientRequest.setHeaders({
            Authorization: `Bearer ${accessToken}`,
            "User-Agent": antigravityUserAgent(platform, architecture),
          }),
          HttpClientRequest.bodyJsonUnsafe(projectId ? { project: projectId } : {}),
        ),
      ).pipe(
        Effect.retry({ times: 1, while: isTransportError }),
        Effect.tapError(onUnauthorized),
        Effect.flatMap((response) => parse(response, requestedAt)),
      );
    });
    const summaryResponses = yield* Effect.forEach(
      endpoints,
      (endpoint) =>
        fetchEndpoint(endpoint, "retrieveUserQuotaSummary", antigravitySummaryWindows).pipe(
          Effect.map((parsed) => ({ ok: true as const, ...parsed })),
          Effect.orElseSucceed(() => ({
            ok: false as const,
            windows: [] as ServerProviderUsageWindow[],
            disabledIds: new Set<string>(),
          })),
        ),
      { concurrency: "unbounded" },
    );
    const primarySummaryOk = summaryResponses[0]?.ok === true;
    const summaryMap = new Map<string, ServerProviderUsageWindow>();
    const disabledBucketIds = new Set<string>();
    let discardedUntouchedFallback = false;
    for (const [index, result] of summaryResponses.entries()) {
      if (!result.ok) continue;
      for (const id of result.disabledIds) {
        if (!summaryMap.has(id)) disabledBucketIds.add(id);
      }
      for (const window of result.windows) {
        if (summaryMap.has(window.id) || disabledBucketIds.has(window.id)) continue;
        // Unmetered hosts report untouched 100% buckets with no reset clock; ignore them if the metered host failed.
        if (!primarySummaryOk && index > 0 && isUntouchedSummaryWindow(window)) {
          discardedUntouchedFallback = true;
          continue;
        }
        summaryMap.set(window.id, window);
      }
    }
    if (!primarySummaryOk && summaryMap.size === 0 && discardedUntouchedFallback) {
      return makeUnavailableUsageLimits({
        checkedAt,
        reason: "probeFailed",
        message: "Could not read Antigravity limits from the primary endpoint.",
      });
    }
    const summary = [...summaryMap.values()];
    const fetchModelWindows = Effect.fn("AntigravityUsageProbe.fetchModelWindows")(function* () {
      const responses = yield* Effect.forEach(
        endpoints,
        (endpoint) =>
          fetchEndpoint(endpoint, "fetchAvailableModels", (response) =>
            decodeModels(response).pipe(Effect.map(modelWindows)),
          ).pipe(Effect.orElseSucceed(() => [] as ServerProviderUsageWindow[])),
        { concurrency: "unbounded" },
      );
      const windows = new Map<string, ServerProviderUsageWindow>();
      for (const window of responses.flat()) {
        if (!windows.has(window.id)) windows.set(window.id, window);
      }
      return [...windows.values()];
    });
    const windows = summary.length ? summary : yield* fetchModelWindows();
    if (windows.length === 0) {
      return makeUnavailableUsageLimits({
        checkedAt,
        reason: "probeFailed",
        message: "Antigravity did not return usable quota information.",
      });
    }
    return { ...makeUsageLimits({ checkedAt, windows }), credentialFingerprint: account };
  });
  const probe = read.pipe(
    Effect.provideService(Digest.Digest, crypto),
    Effect.timeout("35 seconds"),
    Effect.catch((error) =>
      Effect.gen(function* () {
        yield* Effect.logWarning("Antigravity usage probe failed.", {
          errorType:
            typeof error === "object" && error !== null && "_tag" in error
              ? String(error._tag)
              : "unknown",
          reason: isAntigravityCliUsageError(error)
            ? error.detail
            : "The usage probe did not complete successfully.",
        });
        return makeUnavailableUsageLimits({
          checkedAt: DateTime.formatIso(yield* DateTime.now),
          reason: "probeFailed",
          message: "Could not read Antigravity limits. Refresh provider status to retry.",
        });
      }),
    ),
  );
  return {
    probe,
    hasSavedSignIn: Effect.gen(function* () {
      if ((yield* fs.exists(tokenPath)) || (yield* fs.exists(cliTokenPath))) return true;
      if (!(yield* canFallbackToKeyring)) return false;
      if (cliUsageCache) {
        return (yield* Cache.get(cliUsageCache, "antigravity"))._tag === "ok";
      }
      return (yield* readMacKeyring ?? readKeyringSecret) !== undefined;
    }).pipe(Effect.orElseSucceed(() => false)),
    clear: Effect.sync(() => {
      cached = undefined;
      cachedCli = undefined;
      generation++;
    }).pipe(Effect.andThen(cliUsageCache ? Cache.invalidateAll(cliUsageCache) : Effect.void)),
  };
});
