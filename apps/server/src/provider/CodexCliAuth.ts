// @effect-diagnostics-next-line nodeBuiltinImport:off - stripVTControlCharacters removes terminal escape sequences from login CLI output.
import * as NodeUtil from "node:util";
import {
  ProviderSetupError,
  type ProviderInstanceEnvironment,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import type { ProviderAuthController } from "@t3tools/provider-core/server/auth";
import * as ProviderAuthFlow from "@t3tools/provider-core/server/providerAuthFlow";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

const CODEX_CLI_AUTH_METHOD_ID = "codex-cli";
const CODEX_CLI_LOGIN_TIMEOUT_MS = 300_000;
const CODEX_CLI_LOGOUT_TIMEOUT = "30 seconds" as const;
const CODEX_CLI_FORCE_KILL_AFTER = "2 seconds" as const;
const MAX_OUTPUT_BUFFER_CHARS = 8_192;
const MAX_ERROR_DETAIL_CHARS = 300;

const STRIPPED_AMBIENT_LOGIN_ENV = new Set([
  "ELECTRON_RUN_AS_NODE",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "MISE_OFFLINE",
]);

const OPENAI_AUTH_HOSTS = new Set(["auth.openai.com", "chatgpt.com"]);
const URL_CANDIDATE_PATTERN = /https:\/\/[^\s<>"'`]+/giu;
const PORT_IN_USE_PATTERN = /\b(?:address already in use|eaddrinuse)\b|port\s+1455/iu;

function isOpenAiAuthHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    OPENAI_AUTH_HOSTS.has(normalized) ||
    normalized.endsWith(".openai.com") ||
    normalized.endsWith(".chatgpt.com")
  );
}

/**
 * Strips ambient proxy/Electron variables inherited from host launchers (unless explicitly
 * configured on the provider instance) and pins CODEX_HOME strictly to this account's home.
 */
export function buildCodexCliLoginEnvironment(input: {
  readonly processEnv: NodeJS.ProcessEnv;
  readonly explicitEnvironment?: ProviderInstanceEnvironment | undefined;
  readonly codexHomePath: string;
  readonly platform?: NodeJS.Platform;
}): NodeJS.ProcessEnv {
  const platform = input.platform ?? HostProcess.Platform.defaultValue();
  const explicitNames = new Set(
    (input.explicitEnvironment ?? [])
      .filter((variable) => typeof variable.value === "string")
      .map((variable) => variable.name.toUpperCase()),
  );
  const next: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(input.processEnv)) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    if (upper === "CODEX_HOME") continue;
    if (STRIPPED_AMBIENT_LOGIN_ENV.has(upper) && !explicitNames.has(upper)) continue;
    next[key] = value;
  }
  if (platform === "win32") {
    for (const key of Object.keys(next)) {
      if (key.toUpperCase() === "CODEX_HOME") delete next[key];
    }
  }
  next.CODEX_HOME = input.codexHomePath;
  return next;
}

export function extractCodexLoginAuthorizationUrl(text: string): string | null {
  const cleaned = NodeUtil.stripVTControlCharacters(text);
  for (const match of cleaned.matchAll(URL_CANDIDATE_PATTERN)) {
    const candidate = match[0].replace(/[),.;!?]+$/u, "");
    const parsed = URL.parse(candidate);
    if (parsed && parsed.protocol === "https:" && isOpenAiAuthHost(parsed.hostname)) {
      return parsed.toString();
    }
  }
  return null;
}

function sanitizeCodexCliOutput(output: string): string {
  const lines = NodeUtil.stripVTControlCharacters(output)
    .split("\n")
    .map((line) => line.trimEnd())
    .map((line) => line.slice(line.lastIndexOf("\r") + 1).trim())
    .filter((line) => line.length > 0)
    .slice(-4)
    .join(" ")
    .replace(/\bhttps?:\/\/[^\s<>"']+/giu, "[URL]")
    .replace(/\b(Bearer|Basic)\s+[^\s,;]+/giu, "$1 [REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/gu, "[REDACTED]")
    .trim();
  return lines.length > MAX_ERROR_DETAIL_CHARS
    ? `…${lines.slice(-MAX_ERROR_DETAIL_CHARS).trimStart()}`
    : lines;
}

function formatCodexCliFailure(prefix: string, output: string): string {
  const stripped = NodeUtil.stripVTControlCharacters(output);
  if (PORT_IN_USE_PATTERN.test(stripped)) {
    return "Codex could not start its local sign-in callback server (port 1455 is already in use). Close any other Codex sign-in window and try again.";
  }
  const summary = sanitizeCodexCliOutput(output);
  return summary.length > 0 ? `${prefix} ${summary}` : prefix;
}

export interface CodexCliAuthOptions {
  readonly instanceId: ProviderInstanceId;
  readonly enabled: boolean;
  readonly binaryPath: string;
  readonly codexHomePath: string;
  readonly processEnv: NodeJS.ProcessEnv;
  readonly explicitEnvironment?: ProviderInstanceEnvironment | undefined;
  readonly cwd: string;
  readonly onChanged: (signedIn: boolean) => Effect.Effect<void, ProviderSetupError>;
  readonly onCancelled?: Effect.Effect<void>;
  readonly timeoutMs?: number;
}

export const makeCodexCliAuth = Effect.fn("makeCodexCliAuth")(function* (
  options: CodexCliAuthOptions,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;

  const failure = (operation: string, detail: string, cause?: unknown) =>
    new ProviderSetupError({
      instanceId: options.instanceId,
      operation,
      detail,
      ...(cause === undefined ? {} : { cause }),
    });

  const runCliCommand = Effect.fn("CodexCliAuth.runCliCommand")(function* (input: {
    readonly args: ReadonlyArray<string>;
    readonly operation: "start" | "logout";
    readonly spawnErrorDetail: string;
    readonly onOutput?: (combinedTail: string) => Effect.Effect<void>;
  }) {
    const loginEnv = buildCodexCliLoginEnvironment({
      processEnv: options.processEnv,
      explicitEnvironment: options.explicitEnvironment,
      codexHomePath: options.codexHomePath,
      platform,
    });
    const spawnCommand = yield* resolveSpawnCommand(options.binaryPath, input.args, {
      env: loginEnv,
      extendEnv: false,
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HostProcess.Platform, platform),
    );
    const child = yield* spawner
      .spawn(
        ChildProcess.make(spawnCommand.command, spawnCommand.args, {
          cwd: options.cwd,
          env: loginEnv,
          extendEnv: false,
          forceKillAfter: CODEX_CLI_FORCE_KILL_AFTER,
          shell: spawnCommand.shell,
        }),
      )
      .pipe(Effect.mapError((cause) => failure(input.operation, input.spawnErrorDetail, cause)));

    let outputTail = "";
    const collectStream = (stream: Stream.Stream<Uint8Array, unknown>) =>
      stream.pipe(
        Stream.decodeText(),
        Stream.runForEach((chunk) =>
          Effect.suspend(() => {
            outputTail = (outputTail + chunk).slice(-MAX_OUTPUT_BUFFER_CHARS);
            return input.onOutput ? input.onOutput(outputTail) : Effect.void;
          }),
        ),
        Effect.ignore,
      );

    const [, , exitCode] = yield* Effect.all(
      [
        collectStream(child.stdout),
        collectStream(child.stderr),
        child.exitCode.pipe(
          Effect.map(Number),
          Effect.mapError((cause) =>
            failure(input.operation, "Codex CLI exited unexpectedly.", cause),
          ),
        ),
      ],
      { concurrency: "unbounded" },
    );

    return { exitCode, output: outputTail };
  });

  const authenticate = Effect.fn("CodexCliAuth.authenticate")(function* (
    _methodId: string,
    context: ProviderAuthFlow.ProviderAuthFlowContext,
  ) {
    if (!options.enabled) {
      return yield* failure("start", "Enable Codex before signing in.");
    }
    let publishedUrl = false;
    const { exitCode, output } = yield* runCliCommand({
      args: ["login"],
      operation: "start",
      spawnErrorDetail:
        "Could not start `codex login`. Check that Codex CLI is installed and runnable.",
      onOutput: (tail) => {
        if (publishedUrl) return Effect.void;
        const url = extractCodexLoginAuthorizationUrl(tail);
        if (!url) return Effect.void;
        publishedUrl = true;
        return context.setInteraction({
          type: "browser",
          id: context.flowId,
          url,
          requiresConsent: false,
        });
      },
    }).pipe(Effect.scoped);

    if (exitCode !== 0) {
      return yield* failure(
        "start",
        formatCodexCliFailure("Codex sign-in did not finish.", output),
      );
    }

    yield* context.verifying;
    yield* options.onChanged(true);
  });

  const logout = Effect.gen(function* () {
    const { exitCode, output } = yield* runCliCommand({
      args: ["logout"],
      operation: "logout",
      spawnErrorDetail: "Could not start `codex logout`. Check that Codex CLI is installed.",
    }).pipe(
      Effect.scoped,
      Effect.timeoutOrElse({
        duration: CODEX_CLI_LOGOUT_TIMEOUT,
        orElse: () => Effect.fail(failure("logout", "Codex sign-out timed out. Try again.")),
      }),
    );
    if (exitCode !== 0) {
      return yield* failure(
        "logout",
        formatCodexCliFailure("Codex sign-out did not finish.", output),
      );
    }
    yield* options.onChanged(false);
    return "Signed out of Codex.";
  });

  const baseController = yield* ProviderAuthFlow.make({
    instanceId: options.instanceId,
    credentialBinding: {
      owner: "provider",
      key: `codex-cli:${options.codexHomePath}`,
    },
    methods: Effect.succeed([
      {
        id: CODEX_CLI_AUTH_METHOD_ID,
        name: "Codex CLI",
        description: null,
        type: "browser" as const,
      },
    ]),
    defaultMethodId: CODEX_CLI_AUTH_METHOD_ID,
    authenticate,
    logout,
    timeoutMs: options.timeoutMs ?? CODEX_CLI_LOGIN_TIMEOUT_MS,
  });

  return {
    ...baseController,
    cancel: (owner, flowId) =>
      baseController
        .cancel(owner, flowId)
        .pipe(
          Effect.tap(() =>
            (options.onCancelled ?? Effect.void).pipe(Effect.ignoreCause({ log: true })),
          ),
        ),
  } satisfies ProviderAuthController;
});
