import { ProviderDriverKind, type CodexSettings } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as PlatformError from "effect/PlatformError";
import * as Semaphore from "effect/Semaphore";
// @effect-diagnostics-next-line nodeBuiltinImport:off - Effect FileSystem lacks junctions and lossless Windows file IDs.
import * as NodeFSP from "node:fs/promises";

import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { CODEX_LAUNCH_ARGS_ENV, resolveCodexLaunchArgs } from "../codexLaunchArgs.ts";
import { resolvePlanDefaultCodexServiceTier } from "../CodexProvider.ts";

export interface CodexHomeLayout {
  readonly mode: "direct" | "authOverlay";
  readonly sharedHomePath: string;
  readonly effectiveHomePath: string | undefined;
  readonly continuationKey: string;
}

const KNOWN_SHARED_DIRECTORIES = [
  "sessions",
  "archived_sessions",
  "sqlite",
  "shell_snapshots",
  "worktrees",
  "skills",
  "cache",
  "logs",
  "mcp-oauth-locks",
  "thread-writer-locks",
] as const;

const KNOWN_SHARED_DIRECTORY_SET: ReadonlySet<string> = new Set(KNOWN_SHARED_DIRECTORIES);

export function normalizeLinkTargetForComparison(
  path: Path.Path,
  linkPath: string,
  target: string,
  platform: NodeJS.Platform = HostProcess.Platform.defaultValue(),
): string {
  let cleaned = target;
  if (platform === "win32") {
    if (cleaned.startsWith("\\\\?\\UNC\\")) {
      cleaned = `\\\\${cleaned.slice(8)}`;
    } else if (cleaned.startsWith("\\\\?\\")) {
      cleaned = cleaned.slice(4);
    }
  }
  const resolved = path.resolve(path.dirname(linkPath), cleaned);
  if (platform === "win32") {
    const trimmed = resolved.length > 3 ? resolved.replace(/[\\/]+$/, "") : resolved;
    return trimmed.toLowerCase();
  }
  return resolved.length > 1 ? resolved.replace(/\/+$/, "") : resolved;
}

// auth.lock guards the shadow home's private auth.json.
const PRIVATE_ENTRY_NAMES = new Set(["auth.json", "auth.lock", "models_cache.json"]);
// Finder maintains metadata separately for each directory, including shadow homes.
// Codex syncs account-scoped remote plugins and `.remote-plugin-install-staging` bundles
// under `plugins/`, so sharing it across shadow homes causes concurrent accounts to delete
// each other's remote plugins and leak staging directories on Windows.
const SHADOW_LOCAL_ENTRY_NAMES = new Set(["log", "memories", "plugins", "tmp", ".DS_Store"]);
const BACKUP_OR_SANDBOX_LOG_PATTERN = /(?:\.bak(?:[.-].*)?$|^sandbox\..*\.log$)/iu;
const SQLITE_ENTRY_PATTERN = /\.sqlite(?:3)?(?:-wal|-shm|-journal)?$/iu;
const ORPHANED_ENTRY_PATTERN = /\.orphaned-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z(?:-\d+)?$/u;
const windowsSharedEntriesLock = Semaphore.makeUnsafe(1);
// Shadow homes may create local runtime locks first; replace them with shared links because they guard shared state.
const REPLACEABLE_SHARED_RUNTIME_ENTRIES = new Set([
  "mcp-oauth-locks",
  "thread-writer-locks",
  ".sqlite-maintenance.lock",
]);

function resolveHomePath(path: Path.Path, home: string, value: string | undefined): string {
  const expanded =
    value && value.trim().length > 0 ? expandHomePath(value, home) : path.join(home, ".codex");
  return path.resolve(expanded);
}

export const resolveCodexHomeLayout = Effect.fn("resolveCodexHomeLayout")(function* (
  config: CodexSettings,
): Effect.fn.Return<CodexHomeLayout, never, Path.Path> {
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const sharedHomePath = resolveHomePath(path, home, config.homePath);
  const shadowHomePath = config.shadowHomePath.trim();
  if (shadowHomePath.length === 0) {
    return {
      mode: "direct",
      sharedHomePath,
      effectiveHomePath: config.homePath.trim().length > 0 ? sharedHomePath : undefined,
      continuationKey: `codex:home:${sharedHomePath}`,
    };
  }

  const effectiveHomePath = path.resolve(expandHomePath(shadowHomePath, home));
  return {
    mode: "authOverlay",
    sharedHomePath,
    effectiveHomePath,
    continuationKey: `codex:home:${sharedHomePath}`,
  };
});

// Codex accepts bundled plugins only from this path under CODEX_HOME. The shared
// config names the original home, so shadow homes must override it through their .tmp link.
const BUNDLED_MARKETPLACE = "openai-bundled";

const quoteCliArg = (value: string) => `"${value.replace(/["\\$`]/g, "\\$&")}"`;

const SERVICE_TIER_CONFIG_ARG_PATTERN = /(?:^|[\s"'])service_tier\s*=/u;

const CodexAuthTokenFile = Schema.fromJsonString(
  Schema.Struct({
    tokens: Schema.optionalKey(
      Schema.NullOr(
        Schema.Struct({
          id_token: Schema.optionalKey(Schema.NullOr(Schema.String)),
        }),
      ),
    ),
  }),
);
const decodeCodexAuthTokenFile = Schema.decodeUnknownOption(CodexAuthTokenFile);

const CodexIdTokenClaims = Schema.fromJsonString(
  Schema.Struct({
    "https://api.openai.com/auth": Schema.optionalKey(
      Schema.NullOr(
        Schema.Struct({
          chatgpt_plan_type: Schema.optionalKey(Schema.NullOr(Schema.String)),
        }),
      ),
    ),
  }),
);
const decodeCodexIdTokenClaims = Schema.decodeUnknownOption(CodexIdTokenClaims);

export function parseCodexAuthPlanType(rawAuthJson: string): string | undefined {
  const authFile = decodeCodexAuthTokenFile(rawAuthJson);
  if (Option.isNone(authFile)) return undefined;
  const idToken = authFile.value.tokens?.id_token;
  if (!idToken) return undefined;
  const parts = idToken.split(".");
  if (parts.length < 2 || !parts[1]) return undefined;
  let payloadJson: string;
  try {
    payloadJson = Buffer.from(parts[1], "base64url").toString("utf8");
  } catch {
    return undefined;
  }
  const claims = decodeCodexIdTokenClaims(payloadJson);
  if (Option.isNone(claims)) return undefined;
  const plan = claims.value["https://api.openai.com/auth"]?.chatgpt_plan_type?.trim();
  return plan && plan.toLowerCase() !== "unknown" ? plan : undefined;
}

export const readCodexHomePlanType = Effect.fn("CodexHomeLayout.readCodexHomePlanType")(function* (
  codexHomePath: string,
): Effect.fn.Return<string | undefined, never, FileSystem.FileSystem | Path.Path> {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const raw = yield* fileSystem
    .readFileString(path.join(codexHomePath, "auth.json"))
    .pipe(Effect.option);
  return Option.match(raw, {
    onNone: () => undefined,
    onSome: parseCodexAuthPlanType,
  });
});

export function codexHomeLaunchArgs(
  path: Path.Path,
  layout: CodexHomeLayout,
  launchArgs: string,
  planType?: string | null | undefined,
) {
  const overrides: Array<string> = [];
  const homePath = layout.effectiveHomePath;
  if (layout.mode === "authOverlay" && homePath !== undefined) {
    const source = path.join(homePath, ".tmp", "bundled-marketplaces", BUNDLED_MARKETPLACE);
    const setting = `marketplaces.${BUNDLED_MARKETPLACE}.source=${JSON.stringify(source)}`;
    overrides.push(`-c ${quoteCliArg(setting)}`);
  }
  const planServiceTier = resolvePlanDefaultCodexServiceTier({
    planType,
    configuredServiceTier: undefined,
  });
  if (planServiceTier && !SERVICE_TIER_CONFIG_ARG_PATTERN.test(launchArgs)) {
    overrides.push(`-c service_tier=${planServiceTier}`);
  }
  if (launchArgs.length > 0) overrides.push(launchArgs);
  return appendCodexHomeSqliteArgs(layout, overrides.join(" "));
}

export function appendCodexHomeSqliteArgs(layout: CodexHomeLayout, launchArgs: string): string {
  if (layout.mode !== "authOverlay") return launchArgs;
  const sharedHome = JSON.stringify(layout.sharedHomePath);
  const prefix = launchArgs.length > 0 ? `${launchArgs} ` : "";
  // An explicit log_dir takes precedence over sqlite_home for logs_2.sqlite.
  return `${prefix}-c ${quoteCliArg(`log_dir=${sharedHome}`)} -c ${quoteCliArg(`sqlite_home=${sharedHome}`)}`;
}

export function codexHomeLaunchOptions(
  path: Path.Path,
  layout: CodexHomeLayout,
  launchArgs: string,
  environment: NodeJS.ProcessEnv,
  planType?: string | null | undefined,
) {
  if (layout.mode === "direct") {
    return { launchArgs: codexHomeLaunchArgs(path, layout, launchArgs, planType), environment };
  }
  const childEnvironment = { ...environment };
  delete childEnvironment[CODEX_LAUNCH_ARGS_ENV];
  return {
    launchArgs: codexHomeLaunchArgs(
      path,
      layout,
      resolveCodexLaunchArgs(launchArgs, environment),
      planType,
    ),
    environment: childEnvironment,
  };
}

const CodexShadowHomeContext = {
  sharedHomePath: Schema.String,
  effectiveHomePath: Schema.String,
};

export class CodexShadowHomeFileSystemError extends Schema.TaggedError<CodexShadowHomeFileSystemError>()(
  "CodexShadowHomeFileSystemError",
  {
    ...CodexShadowHomeContext,
    operation: Schema.Literals([
      "readLink",
      "realPath",
      "makeDirectory",
      "readDirectory",
      "remove",
      "symlink",
      "reconcileSharedFile",
      "retireSqliteEntry",
    ]),
    path: Schema.String,
    targetPath: Schema.optional(Schema.String),
    entryName: Schema.optional(Schema.String),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    const target = this.targetPath === undefined ? "" : ` to '${this.targetPath}'`;
    return `Codex shadow home filesystem operation '${this.operation}' failed for '${this.path}'${target}.`;
  }
}

export class CodexShadowHomePathConflictError extends Schema.TaggedError<CodexShadowHomePathConflictError>()(
  "CodexShadowHomePathConflictError",
  CodexShadowHomeContext,
) {
  override get message(): string {
    return `Codex shadow home path '${this.effectiveHomePath}' must be different from the shared home path '${this.sharedHomePath}'.`;
  }
}

export class CodexShadowHomeEntryConflictError extends Schema.TaggedError<CodexShadowHomeEntryConflictError>()(
  "CodexShadowHomeEntryConflictError",
  {
    ...CodexShadowHomeContext,
    entryName: Schema.String,
    linkPath: Schema.String,
    targetPath: Schema.String,
  },
) {
  override get message(): string {
    return `Cannot create Codex shadow home entry '${this.entryName}' because '${this.linkPath}' already exists and is not a symlink.`;
  }
}

export class CodexShadowHomePrivateEntrySymlinkError extends Schema.TaggedError<CodexShadowHomePrivateEntrySymlinkError>()(
  "CodexShadowHomePrivateEntrySymlinkError",
  {
    ...CodexShadowHomeContext,
    entryName: Schema.String,
    path: Schema.String,
  },
) {
  override get message(): string {
    return `Codex shadow home private entry '${this.entryName}' at '${this.path}' must be a real file, not a symlink.`;
  }
}

export const CodexShadowHomeError = Schema.Union([
  CodexShadowHomeFileSystemError,
  CodexShadowHomePathConflictError,
  CodexShadowHomeEntryConflictError,
  CodexShadowHomePrivateEntrySymlinkError,
]);
export type CodexShadowHomeError = typeof CodexShadowHomeError.Type;

type LinkState =
  | {
      readonly _tag: "Missing";
    }
  | {
      readonly _tag: "NotSymlink";
    }
  | {
      readonly _tag: "Symlink";
      readonly target: string;
    };

function hasErrorCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

function isNotSymlinkError(error: PlatformError.PlatformError): boolean {
  return error.reason._tag === "Unknown" && hasErrorCode(error.reason.cause, "EINVAL");
}

function isWindowsSymlinkPermissionError(error: PlatformError.PlatformError): boolean {
  return error.reason._tag === "PermissionDenied" || hasErrorCode(error.reason.cause, "EPERM");
}

const readLinkState = Effect.fn("CodexHomeLayout.readLinkState")(function* (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly sharedHomePath: string;
  readonly effectiveHomePath: string;
  readonly entryName: string;
  readonly linkPath: string;
}): Effect.fn.Return<LinkState, CodexShadowHomeError> {
  return yield* input.fileSystem.readLink(input.linkPath).pipe(
    Effect.map((target): LinkState => ({ _tag: "Symlink", target })),
    Effect.catchTags({
      PlatformError: (cause) => {
        if (cause.reason._tag === "NotFound") {
          return Effect.succeed<LinkState>({ _tag: "Missing" });
        }
        if (isNotSymlinkError(cause)) {
          return Effect.succeed<LinkState>({ _tag: "NotSymlink" });
        }
        return new CodexShadowHomeFileSystemError({
          sharedHomePath: input.sharedHomePath,
          effectiveHomePath: input.effectiveHomePath,
          operation: "readLink",
          path: input.linkPath,
          entryName: input.entryName,
          cause,
        });
      },
    }),
  );
});

const removePrivateSymlink = Effect.fn("CodexHomeLayout.removePrivateSymlink")(function* (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly sharedHomePath: string;
  readonly effectiveHomePath: string;
  readonly entryName: string;
}): Effect.fn.Return<void, CodexShadowHomeError, Path.Path> {
  const path = yield* Path.Path;
  const privatePath = path.join(input.effectiveHomePath, input.entryName);
  const state = yield* readLinkState({
    ...input,
    linkPath: privatePath,
  });
  if (state._tag === "Symlink") {
    yield* input.fileSystem.remove(privatePath).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          new CodexShadowHomeFileSystemError({
            sharedHomePath: input.sharedHomePath,
            effectiveHomePath: input.effectiveHomePath,
            operation: "remove",
            path: privatePath,
            entryName: input.entryName,
            cause,
          }),
      }),
    );
  }
});

const removeLegacyShadowLocalSymlink = Effect.fn("CodexHomeLayout.removeLegacyShadowLocalSymlink")(
  function* (input: {
    readonly fileSystem: FileSystem.FileSystem;
    readonly sharedHomePath: string;
    readonly effectiveHomePath: string;
    readonly entryName: string;
  }): Effect.fn.Return<void, CodexShadowHomeError, Path.Path> {
    const path = yield* Path.Path;
    const platform = yield* HostProcess.Platform;
    const linkPath = path.join(input.effectiveHomePath, input.entryName);
    const state = yield* readLinkState({
      ...input,
      linkPath,
    });
    if (state._tag !== "Symlink") return;
    const expectedTarget = path.join(input.sharedHomePath, input.entryName);
    const existingNormalized = normalizeLinkTargetForComparison(
      path,
      linkPath,
      state.target,
      platform,
    );
    const expectedNormalized = normalizeLinkTargetForComparison(
      path,
      linkPath,
      expectedTarget,
      platform,
    );
    if (existingNormalized !== expectedNormalized) return;
    // On Windows, `unlink` detaches directory junctions without touching target contents.
    if (platform === "win32") {
      yield* Effect.tryPromise({
        try: () => NodeFSP.unlink(linkPath),
        catch: (cause) =>
          new CodexShadowHomeFileSystemError({
            sharedHomePath: input.sharedHomePath,
            effectiveHomePath: input.effectiveHomePath,
            operation: "remove",
            path: linkPath,
            entryName: input.entryName,
            cause,
          }),
      });
      return;
    }
    yield* input.fileSystem.remove(linkPath).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          new CodexShadowHomeFileSystemError({
            sharedHomePath: input.sharedHomePath,
            effectiveHomePath: input.effectiveHomePath,
            operation: "remove",
            path: linkPath,
            entryName: input.entryName,
            cause,
          }),
      }),
    );
  },
);

function restoreFileTimes(path: string, stat: { atimeNs: bigint; mtimeNs: bigint }) {
  return NodeFSP.utimes(path, Number(stat.atimeNs) / 1e9, Number(stat.mtimeNs) / 1e9);
}

async function archiveSharedFile(path: string, timestamp: string, bytes: Buffer, move: boolean) {
  const prefix = `${path}.orphaned-${timestamp}`;
  for (let index = 0; ; index++) {
    const backup = index === 0 ? prefix : `${prefix}-${index}`;
    try {
      await NodeFSP.writeFile(backup, move ? "" : bytes, { flag: "wx" });
    } catch (cause) {
      if (hasErrorCode(cause, "EEXIST")) continue;
      throw cause;
    }
    if (move) {
      try {
        await NodeFSP.rename(path, backup);
      } catch (cause) {
        await NodeFSP.unlink(backup);
        throw cause;
      }
    }
    return;
  }
}

const reconcileWindowsSharedFile = Effect.fn("CodexHomeLayout.reconcileWindowsSharedFile")(
  function* (input: {
    readonly sharedHomePath: string;
    readonly effectiveHomePath: string;
    readonly entryName: string;
    readonly link: string;
    readonly target: string;
  }) {
    const { link, target } = input;
    const replaceable = REPLACEABLE_SHARED_RUNTIME_ENTRIES.has(input.entryName);
    const timestamp = DateTime.formatIso(yield* DateTime.now).replaceAll(":", "-");
    return yield* Effect.tryPromise({
      try: async () => {
        const stats = await Promise.all([
          NodeFSP.lstat(link, { bigint: true }),
          NodeFSP.lstat(target, { bigint: true }),
        ]).catch((cause: unknown) => {
          if (replaceable) return undefined;
          throw cause;
        });
        if (stats === undefined) return "conflict" as const;
        const [shadow, shared] = stats;
        if (!shadow.isFile() || !shared.isFile()) return "conflict" as const;
        if (shadow.ino !== 0n && shadow.dev === shared.dev && shadow.ino === shared.ino) {
          return "done" as const;
        }
        if (replaceable) return "conflict" as const;

        const [shadowBytes, sharedBytes] = await Promise.all([
          NodeFSP.readFile(link),
          NodeFSP.readFile(target),
        ]);
        const differentVolumes = shadow.dev !== shared.dev;
        const sameContent = shadowBytes.equals(sharedBytes);
        if (differentVolumes && sameContent) return "done" as const;
        if (!sameContent) {
          if (shadow.mtimeNs > shared.mtimeNs) {
            // Replacing the shared path would strand the hard links in other shadow homes.
            await archiveSharedFile(target, timestamp, sharedBytes, false);
            const file = await NodeFSP.open(target, "r+");
            try {
              await file.writeFile(shadowBytes);
              await file.truncate(shadowBytes.length);
              await file.utimes(Number(shared.atimeNs) / 1e9, Number(shadow.mtimeNs) / 1e9);
            } finally {
              await file.close();
            }
            if (differentVolumes) return "done" as const;
          } else {
            const move = shadow.nlink === 1n;
            await archiveSharedFile(link, timestamp, shadowBytes, move);
            if (move) return differentVolumes ? ("copy" as const) : ("relink" as const);
          }
        }
        await NodeFSP.unlink(link);
        return differentVolumes ? ("copy" as const) : ("relink" as const);
      },
      catch: (cause) =>
        new CodexShadowHomeFileSystemError({
          sharedHomePath: input.sharedHomePath,
          effectiveHomePath: input.effectiveHomePath,
          entryName: input.entryName,
          operation: "reconcileSharedFile",
          path: link,
          targetPath: target,
          cause,
        }),
    }).pipe(Effect.uninterruptible);
  },
);

const ensureSymlink = Effect.fn("CodexHomeLayout.ensureSymlink")(function* (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly sharedHomePath: string;
  readonly effectiveHomePath: string;
  readonly entryName: string;
}): Effect.fn.Return<void, CodexShadowHomeError, Path.Path> {
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const target = path.join(input.sharedHomePath, input.entryName);
  const link = path.join(input.effectiveHomePath, input.entryName);
  const state = yield* readLinkState({
    ...input,
    linkPath: link,
  });

  const isDirectoryTarget =
    KNOWN_SHARED_DIRECTORY_SET.has(input.entryName) ||
    Option.match(yield* input.fileSystem.stat(target).pipe(Effect.option), {
      onNone: () => false,
      onSome: (info) => info.type === "Directory",
    });

  const fileMaterializationError = (cause: unknown) =>
    new CodexShadowHomeFileSystemError({
      sharedHomePath: input.sharedHomePath,
      effectiveHomePath: input.effectiveHomePath,
      operation: "symlink",
      path: link,
      targetPath: target,
      entryName: input.entryName,
      cause,
    });
  const copySharedFile = Effect.tryPromise({
    try: async () => {
      const stat = await NodeFSP.stat(target, { bigint: true });
      await NodeFSP.copyFile(target, link, NodeFSP.constants.COPYFILE_EXCL);
      await restoreFileTimes(link, stat);
    },
    catch: fileMaterializationError,
  });
  const createWindowsFileFallback = Effect.gen(function* () {
    const [source, destination] = yield* Effect.tryPromise({
      try: () =>
        Promise.all([
          NodeFSP.stat(target, { bigint: true }),
          NodeFSP.stat(input.effectiveHomePath, { bigint: true }),
        ]),
      catch: fileMaterializationError,
    });
    if (source.dev !== destination.dev) return yield* copySharedFile;
    yield* input.fileSystem.link(target, link).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          copySharedFile.pipe(
            Effect.tap(() =>
              Effect.logWarning(
                "Codex shadow home fell back to copying a shared file because symlinks and hard links were unavailable.",
                { entryName: input.entryName, path: link, targetPath: target, cause },
              ),
            ),
          ),
      }),
    );
  });

  // Windows lets unprivileged users create directory junctions without Developer Mode or elevation.
  const createLink =
    platform === "win32" && isDirectoryTarget
      ? Effect.tryPromise({
          try: () => NodeFSP.symlink(target, link, "junction"),
          catch: (cause) =>
            new CodexShadowHomeFileSystemError({
              sharedHomePath: input.sharedHomePath,
              effectiveHomePath: input.effectiveHomePath,
              operation: "symlink",
              path: link,
              targetPath: target,
              entryName: input.entryName,
              cause,
            }),
        })
      : platform === "win32"
        ? input.fileSystem.symlink(target, link).pipe(
            Effect.catchTags({
              PlatformError: (cause) =>
                isWindowsSymlinkPermissionError(cause)
                  ? createWindowsFileFallback
                  : Effect.fail(
                      new CodexShadowHomeFileSystemError({
                        sharedHomePath: input.sharedHomePath,
                        effectiveHomePath: input.effectiveHomePath,
                        operation: "symlink",
                        path: link,
                        targetPath: target,
                        entryName: input.entryName,
                        cause,
                      }),
                    ),
            }),
          )
        : input.fileSystem.symlink(target, link).pipe(
            Effect.catchTags({
              PlatformError: (cause) =>
                new CodexShadowHomeFileSystemError({
                  sharedHomePath: input.sharedHomePath,
                  effectiveHomePath: input.effectiveHomePath,
                  operation: "symlink",
                  path: link,
                  targetPath: target,
                  entryName: input.entryName,
                  cause,
                }),
            }),
          );

  const removeExistingLink =
    platform === "win32" && isDirectoryTarget
      ? Effect.tryPromise({
          try: () => NodeFSP.unlink(link),
          catch: (cause) =>
            new CodexShadowHomeFileSystemError({
              sharedHomePath: input.sharedHomePath,
              effectiveHomePath: input.effectiveHomePath,
              operation: "remove",
              path: link,
              entryName: input.entryName,
              cause,
            }),
        })
      : input.fileSystem.remove(link).pipe(
          Effect.catchTags({
            PlatformError: (cause) =>
              new CodexShadowHomeFileSystemError({
                sharedHomePath: input.sharedHomePath,
                effectiveHomePath: input.effectiveHomePath,
                operation: "remove",
                path: link,
                entryName: input.entryName,
                cause,
              }),
          }),
        );

  if (state._tag === "NotSymlink") {
    if (platform === "win32" && !isDirectoryTarget) {
      const result = yield* reconcileWindowsSharedFile({ ...input, link, target });
      if (result === "done") return;
      if (result === "copy") return yield* copySharedFile;
      if (result === "relink") return yield* createLink;
    }

    if (!REPLACEABLE_SHARED_RUNTIME_ENTRIES.has(input.entryName)) {
      return yield* new CodexShadowHomeEntryConflictError({
        sharedHomePath: input.sharedHomePath,
        effectiveHomePath: input.effectiveHomePath,
        entryName: input.entryName,
        linkPath: link,
        targetPath: target,
      });
    }

    if (input.entryName === "thread-writer-locks") {
      const lockNames = yield* input.fileSystem.readDirectory(link).pipe(
        Effect.catchTags({
          PlatformError: (cause) =>
            new CodexShadowHomeFileSystemError({
              sharedHomePath: input.sharedHomePath,
              effectiveHomePath: input.effectiveHomePath,
              operation: "readDirectory",
              path: link,
              entryName: input.entryName,
              cause,
            }),
        }),
      );
      // Codex deletes a thread lock on release, so one that is left may still guard a live
      // writer. Keep the local directory until a later setup finds none.
      if (lockNames.some((name) => name.endsWith(".lock") && name !== ".coordination.lock")) {
        return yield* Effect.logWarning(
          "Codex shadow home still has thread writer locks; it will share them on a later setup.",
          { path: link },
        );
      }
    }

    yield* input.fileSystem.remove(link, { recursive: true }).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          new CodexShadowHomeFileSystemError({
            sharedHomePath: input.sharedHomePath,
            effectiveHomePath: input.effectiveHomePath,
            operation: "remove",
            path: link,
            entryName: input.entryName,
            cause,
          }),
      }),
    );
    return yield* createLink;
  }

  if (state._tag === "Missing") {
    return yield* createLink;
  }

  const existingNormalized = normalizeLinkTargetForComparison(path, link, state.target, platform);
  const expectedNormalized = normalizeLinkTargetForComparison(path, link, target, platform);
  if (existingNormalized !== expectedNormalized) {
    yield* removeExistingLink;
    yield* createLink;
  }
});

const ensureShadowAuthIsPrivate = Effect.fn("CodexHomeLayout.ensureShadowAuthIsPrivate")(
  function* (input: {
    readonly fileSystem: FileSystem.FileSystem;
    readonly sharedHomePath: string;
    readonly effectiveHomePath: string;
  }): Effect.fn.Return<void, CodexShadowHomeError, Path.Path> {
    const path = yield* Path.Path;
    const entryName = "auth.json";
    const authPath = path.join(input.effectiveHomePath, entryName);
    const state = yield* readLinkState({
      ...input,
      entryName,
      linkPath: authPath,
    });
    if (state._tag === "Symlink") {
      return yield* new CodexShadowHomePrivateEntrySymlinkError({
        sharedHomePath: input.sharedHomePath,
        effectiveHomePath: input.effectiveHomePath,
        entryName,
        path: authPath,
      });
    }
  },
);

const retireShadowSqliteEntry = Effect.fn("CodexHomeLayout.retireShadowSqliteEntry")(
  function* (input: {
    readonly sharedHomePath: string;
    readonly effectiveHomePath: string;
    readonly entryName: string;
    readonly backupSuffix: string;
  }) {
    const path = yield* Path.Path;
    const shadowFile = path.join(input.effectiveHomePath, input.entryName);
    const sharedFile = path.join(input.sharedHomePath, input.entryName);
    yield* Effect.tryPromise({
      try: async () => {
        try {
          const shadow = await NodeFSP.lstat(shadowFile, { bigint: true });
          if (shadow.isSymbolicLink()) {
            await NodeFSP.unlink(shadowFile);
            return;
          }
          if (!shadow.isFile()) return;

          if (shadow.nlink > 1n && shadow.ino !== 0n) {
            const shared = await NodeFSP.lstat(sharedFile, { bigint: true }).catch(
              (cause: unknown) => {
                if (hasErrorCode(cause, "ENOENT")) return undefined;
                throw cause;
              },
            );
            if (shared?.isFile() && shared.dev === shadow.dev && shared.ino === shadow.ino) {
              await NodeFSP.unlink(shadowFile);
              return;
            }
          }

          await NodeFSP.rename(shadowFile, `${shadowFile}${input.backupSuffix}`);
        } catch (cause) {
          if (!hasErrorCode(cause, "ENOENT")) throw cause;
        }
      },
      catch: (cause) =>
        new CodexShadowHomeFileSystemError({
          sharedHomePath: input.sharedHomePath,
          effectiveHomePath: input.effectiveHomePath,
          entryName: input.entryName,
          operation: "retireSqliteEntry",
          path: shadowFile,
          cause,
        }),
    });
  },
);

export const materializeCodexShadowHome = Effect.fn("materializeCodexShadowHome")(function* (
  layout: CodexHomeLayout,
) {
  if (layout.mode !== "authOverlay") return;
  const effectiveHomePath = layout.effectiveHomePath;
  if (!effectiveHomePath) return;
  if (layout.sharedHomePath === effectiveHomePath) {
    return yield* new CodexShadowHomePathConflictError({
      sharedHomePath: layout.sharedHomePath,
      effectiveHomePath,
    });
  }

  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;

  const makeDirectory = (directoryPath: string) =>
    fileSystem.makeDirectory(directoryPath, { recursive: true }).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          new CodexShadowHomeFileSystemError({
            sharedHomePath: layout.sharedHomePath,
            effectiveHomePath,
            operation: "makeDirectory",
            path: directoryPath,
            cause,
          }),
      }),
    );

  yield* Effect.all([makeDirectory(layout.sharedHomePath), makeDirectory(effectiveHomePath)], {
    concurrency: "unbounded",
  });

  const realPath = (directoryPath: string) =>
    fileSystem.realPath(directoryPath).pipe(
      Effect.map((target) =>
        normalizeLinkTargetForComparison(path, directoryPath, target, platform),
      ),
      Effect.mapError(
        (cause) =>
          new CodexShadowHomeFileSystemError({
            sharedHomePath: layout.sharedHomePath,
            effectiveHomePath,
            operation: "realPath",
            path: directoryPath,
            cause,
          }),
      ),
    );
  const [sharedRealPath, shadowRealPath] = yield* Effect.all([
    realPath(layout.sharedHomePath),
    realPath(effectiveHomePath),
  ]);
  if (sharedRealPath === shadowRealPath) {
    return yield* new CodexShadowHomePathConflictError({
      sharedHomePath: layout.sharedHomePath,
      effectiveHomePath,
    });
  }

  yield* Effect.forEach(
    KNOWN_SHARED_DIRECTORIES,
    (directory) => makeDirectory(path.join(layout.sharedHomePath, directory)),
    { concurrency: "unbounded", discard: true },
  );

  const readDirectory = (directoryPath: string) =>
    fileSystem.readDirectory(directoryPath).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          new CodexShadowHomeFileSystemError({
            sharedHomePath: layout.sharedHomePath,
            effectiveHomePath,
            operation: "readDirectory",
            path: directoryPath,
            cause,
          }),
      }),
    );
  const shadowEntryNames = yield* readDirectory(effectiveHomePath);
  const sqliteEntries = shadowEntryNames.filter((name) => SQLITE_ENTRY_PATTERN.test(name));
  if (sqliteEntries.length > 0) {
    const timestamp = DateTime.formatIso(yield* DateTime.now).replaceAll(":", "-");
    const backupPrefix = `.orphaned-${timestamp}`;
    let backupSuffix = backupPrefix;
    for (let index = 1; shadowEntryNames.some((name) => name.endsWith(backupSuffix)); index++) {
      backupSuffix = `${backupPrefix}-${index}`;
    }
    yield* Effect.forEach(
      sqliteEntries,
      (entryName) =>
        retireShadowSqliteEntry({
          sharedHomePath: layout.sharedHomePath,
          effectiveHomePath,
          entryName,
          backupSuffix,
        }),
      { discard: true },
    );
  }

  const sharedEntryNames = yield* readDirectory(layout.sharedHomePath);
  const entries = new Set<string>(KNOWN_SHARED_DIRECTORIES);
  for (const entryName of sharedEntryNames) {
    if (
      !PRIVATE_ENTRY_NAMES.has(entryName) &&
      !SHADOW_LOCAL_ENTRY_NAMES.has(entryName) &&
      !SQLITE_ENTRY_PATTERN.test(entryName) &&
      !ORPHANED_ENTRY_PATTERN.test(entryName) &&
      !BACKUP_OR_SANDBOX_LOG_PATTERN.test(entryName)
    ) {
      entries.add(entryName);
    }
  }

  yield* Effect.forEach(
    PRIVATE_ENTRY_NAMES,
    (entryName) =>
      entryName === "auth.json"
        ? Effect.void
        : removePrivateSymlink({
            fileSystem,
            sharedHomePath: layout.sharedHomePath,
            effectiveHomePath,
            entryName,
          }),
    { discard: true },
  );

  yield* Effect.forEach(
    SHADOW_LOCAL_ENTRY_NAMES,
    (entryName) =>
      removeLegacyShadowLocalSymlink({
        fileSystem,
        sharedHomePath: layout.sharedHomePath,
        effectiveHomePath,
        entryName,
      }),
    { discard: true },
  );

  const ensureEntries = Effect.forEach(
    entries,
    (entryName) => {
      if (PRIVATE_ENTRY_NAMES.has(entryName)) {
        return Effect.void;
      }
      return ensureSymlink({
        fileSystem,
        sharedHomePath: layout.sharedHomePath,
        effectiveHomePath,
        entryName,
      });
    },
    { discard: true },
  );
  yield* platform === "win32" ? windowsSharedEntriesLock.withPermit(ensureEntries) : ensureEntries;

  yield* ensureShadowAuthIsPrivate({
    fileSystem,
    sharedHomePath: layout.sharedHomePath,
    effectiveHomePath,
  });
});

export function codexContinuationIdentity(layout: CodexHomeLayout) {
  return {
    driverKind: ProviderDriverKind.make("codex"),
    continuationKey: layout.continuationKey,
  };
}
