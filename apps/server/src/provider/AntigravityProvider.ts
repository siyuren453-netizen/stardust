import { resolveProviderProbeTimeoutMs } from "@t3tools/provider-core/server/snapshotProbe";
import {
  ANTIGRAVITY_DEFAULT_MODEL,
  ProviderDriverKind,
  type AntigravitySettings,
  type ProviderSetupError,
  type RuntimeMode,
  type ServerProvider,
  type ServerProviderModel,
  type ServerProviderSlashCommand,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type * as EffectAcpErrors from "effect-acp/errors";
import type * as EffectAcpSchema from "effect-acp/compat";
import { SessionConfigSelectOptions } from "effect-acp/schema";

import type * as AcpSessionRuntime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import { parseSessionModeState } from "@t3tools/provider-acp/server/runtimeModel";
import { acpProviderOptionDescriptors } from "@t3tools/provider-acp/server/sessionConfig";
import {
  DeferringFailedCheck,
  makeManagedServerProvider,
} from "@t3tools/provider-core/server/managedProvider";
import {
  makeManualOnlyProviderMaintenanceCapabilities,
  type ProviderMaintenanceCapabilities,
} from "@t3tools/provider-core/server/maintenanceResolver";
import {
  buildServerProvider,
  isCommandMissingCause,
  type ServerProviderDraft,
} from "@t3tools/provider-core/server/snapshotProbe";
import { resolveUsageLimitsAfterProbe } from "@t3tools/provider-core/server/usageLimits";

import { antigravityThinkingConfig } from "./acp/AntigravityAcpSupport.ts";
import type { ProviderDriverError } from "./Errors.ts";

const EMPTY_MODEL_CAPABILITIES = createModelCapabilities({ optionDescriptors: [] });
const MAX_WORKSPACE_SNAPSHOTS = 32;
const HEALTH_CHECK_TIMEOUT_MS = 90_000;
const CATALOG_RETRY_MIN_MS = 60_000;
const CATALOG_RETRY_MAX_MS = 15 * 60_000;
const SIGN_IN_MESSAGE = "Sign in with Google to use Antigravity.";
const AUTH_UNCHECKED_MESSAGE =
  "Antigravity is installed. Google account access is not checked yet.";

type SessionSetupResult = Pick<
  AcpSessionRuntime.AcpSessionRuntimeStartResult["sessionSetupResult"],
  "configOptions" | "models"
>;

type ThinkingConfig = NonNullable<ReturnType<typeof antigravityThinkingConfig>>;

/** Thinking options each model reported when selected; `null` means it has none. */
export type AntigravityThinkingLevels = ReadonlyMap<string, ThinkingConfig | null>;

const SavedThinkingLevels = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.String,
    authType: Schema.String,
    models: Schema.Array(
      Schema.Struct({
        slug: Schema.String,
        name: Schema.String,
        isDefault: Schema.optional(Schema.Boolean),
      }),
    ),
    thinkingLevels: Schema.Record(
      Schema.String,
      Schema.NullOr(
        Schema.Struct({
          id: Schema.String,
          name: Schema.String,
          description: Schema.optionalKey(Schema.NullOr(Schema.String)),
          category: Schema.Literal("thought_level"),
          type: Schema.Literal("select"),
          currentValue: Schema.String,
          options: SessionConfigSelectOptions,
        }),
      ),
    ),
  }),
);

const openThinkingLevels = Effect.fn("AntigravityProvider.openThinkingLevels")(function* (
  profileDirectory: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const filePath = path.join(profileDirectory, "t3-thinking-levels.json");
  const saved = yield* fs.readFileString(filePath).pipe(
    Effect.flatMap(Schema.decodeEffect(SavedThinkingLevels)),
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "NotFound" ? Effect.undefined : Effect.fail(error),
    }),
    Effect.catch(() =>
      Effect.logWarning("Could not read Antigravity thinking levels.").pipe(Effect.as(undefined)),
    ),
  );
  return {
    saved,
    write: (input: {
      readonly version: string;
      readonly authType: string;
      readonly models: ReadonlyArray<Pick<ServerProviderModel, "slug" | "name" | "isDefault">>;
      readonly thinkingLevels: AntigravityThinkingLevels;
    }) =>
      writeFileStringAtomically({
        filePath,
        contents: JSON.stringify({
          ...input,
          thinkingLevels: Object.fromEntries(input.thinkingLevels),
        }),
      }).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.catch(() => Effect.logWarning("Could not save Antigravity thinking levels.")),
      ),
    clear: fs
      .remove(filePath, { force: true })
      .pipe(Effect.catch(() => Effect.logWarning("Could not clear Antigravity thinking levels."))),
  };
});

function thinkingCapabilities(config: ThinkingConfig | null | undefined) {
  if (config === undefined) return null;
  const descriptor = config
    ? acpProviderOptionDescriptors({ configOptions: [config], modeState: undefined })[0]
    : undefined;
  if (descriptor?.type !== "select") return EMPTY_MODEL_CAPABILITIES;
  return createModelCapabilities({ optionDescriptors: [descriptor] });
}

function selectOptionValues(config: ThinkingConfig): ReadonlyArray<string> {
  return config.options.flatMap((entry) =>
    "value" in entry ? [entry.value] : entry.options.map((option) => option.value),
  );
}

function sessionModelSlug(setup: SessionSetupResult): string | undefined {
  const config = setup.configOptions?.find(
    (option) => option.id === "model" || option.category === "model",
  );
  return config?.type === "select" ? config.currentValue : setup.models?.currentModelId;
}

export function buildAntigravityModelsFromSession(
  setup: SessionSetupResult,
  thinkingLevels: AntigravityThinkingLevels = new Map(),
  options?: {
    readonly defaultModel?: string | undefined;
    readonly authoritative?: boolean;
  },
): ReadonlyArray<ServerProviderModel> {
  const config = setup.configOptions?.find(
    (option) => option.id === "model" || option.category === "model",
  );
  const currentValue =
    config?.type === "select" ? config.currentValue : setup.models?.currentModelId;
  const entries =
    config?.type === "select"
      ? config.options.flatMap((entry) => ("value" in entry ? [entry] : entry.options))
      : config === undefined
        ? (setup.models?.availableModels.map((model) => ({
            value: model.modelId,
            name: model.name,
          })) ?? [])
        : [];
  const authoritative = options?.authoritative ?? true;
  const defaultModel =
    options?.defaultModel !== undefined
      ? entries.some((entry) => entry.value === options.defaultModel)
        ? options.defaultModel
        : currentValue
      : authoritative
        ? currentValue
        : undefined;
  const currentThinking = antigravityThinkingConfig(setup.configOptions);
  const seen = new Set<string>();
  // The agent can list two IDs under one name; label the later ones so the picker tells them apart.
  const names = new Set<string>();
  return entries.flatMap((entry): ServerProviderModel[] => {
    if (!entry.value.trim() || seen.has(entry.value)) return [];
    seen.add(entry.value);
    const baseName = entry.name.trim() ? entry.name : entry.value;
    const name = names.has(baseName) ? `${baseName} (${entry.value})` : baseName;
    names.add(baseName);
    const observed =
      authoritative && entry.value === currentValue
        ? (currentThinking ?? null)
        : thinkingLevels.get(entry.value);
    return [
      {
        slug: entry.value,
        name,
        isCustom: false,
        ...(entry.value === defaultModel
          ? { isDefault: true, aliases: [ANTIGRAVITY_DEFAULT_MODEL] }
          : {}),
        // Null leaves the cached options alone until this model has reported its own.
        capabilities: thinkingCapabilities(observed),
      },
    ];
  });
}

function nativeCommands(
  commands: ReadonlyArray<EffectAcpSchema.AvailableCommand>,
): ReadonlyArray<ServerProviderSlashCommand> {
  const seen = new Set<string>();
  return commands.flatMap((command): ServerProviderSlashCommand[] => {
    if (!command.name.trim() || seen.has(command.name)) return [];
    seen.add(command.name);
    const description = command.description.trim();
    const hint = command.input?.hint.trim();
    return [
      {
        name: command.name,
        ...(description ? { description } : {}),
        ...(hint ? { input: { hint } } : {}),
      },
    ];
  });
}

function isMissingInstallation(error: EffectAcpErrors.AcpError | ProviderSetupError): boolean {
  if (error._tag === "AcpSpawnError") {
    return (
      isCommandMissingCause(error.cause) ||
      (Predicate.isObject(error.cause) && error.cause.code === "ENOENT")
    );
  }
  return (
    error._tag === "ProviderSetupError" &&
    error.operation === "resolve" &&
    /not installed|missing|incomplete|changed on disk|does not publish/i.test(error.detail)
  );
}

interface AntigravityProviderState {
  readonly draft: ServerProviderDraft;
  readonly authRevision: number;
}

interface AntigravityProviderOptions {
  readonly environment?: NodeJS.ProcessEnv;
  readonly profileDirectory?: string | undefined;
  readonly stampIdentity: (snapshot: ServerProviderDraft) => Effect.Effect<ServerProvider>;
  readonly probe: Effect.Effect<
    EffectAcpSchema.InitializeResponse,
    EffectAcpErrors.AcpError | ProviderSetupError
  >;
  readonly supportsTextGeneration: Effect.Effect<boolean>;
  readonly catalogProbe?: {
    readonly isSignedIn: Effect.Effect<boolean>;
    readonly refresh: Effect.Effect<void, ProviderDriverError>;
  };
  readonly checkUsageLimits?: Effect.Effect<ServerProvider["usageLimits"]>;
  readonly clearUsageLimitsCache?: Effect.Effect<void>;
  readonly maintenanceCapabilities?: ProviderMaintenanceCapabilities;
  readonly auth?: { readonly type: string; readonly label: string };
  /** Modes the last session advertised, saved because initialize alone does not report them. */
  readonly rememberedRuntimeModes?: ReadonlyArray<RuntimeMode>;
  readonly rememberRuntimeModes?: (modes: ReadonlyArray<RuntimeMode>) => Effect.Effect<void>;
}

const RUNTIME_MODES_WITHOUT_AUTO = [
  "approval-required",
  "auto-accept-edits",
  "full-access",
] as const;

/** Auto is offered only where the session advertises agy's own Auto; elsewhere it runs Supervised. */
function antigravityRuntimeModes(
  sessionSetupResult: AcpSessionRuntime.AcpSessionRuntimeStartResult["sessionSetupResult"],
): ReadonlyArray<RuntimeMode> | undefined {
  const modeState = parseSessionModeState(sessionSetupResult);
  if (modeState === undefined) return undefined;
  return modeState.availableModes.some((mode) => mode.id === "auto")
    ? ["approval-required", "auto-accept-edits", "auto", "full-access"]
    : RUNTIME_MODES_WITHOUT_AUTO;
}

export const makeAntigravityProvider = Effect.fn("makeAntigravityProvider")(function* (
  settings: AntigravitySettings,
  options: AntigravityProviderOptions,
) {
  const authType = options.auth?.type ?? "oauth-personal";
  const usesCredentials =
    options.auth?.type === "gemini-api-key" || options.auth?.type === "agent-platform";
  const signInMessage = usesCredentials
    ? `Connect with ${options.auth.label} to use Antigravity and load models.`
    : SIGN_IN_MESSAGE;
  const authUncheckedMessage = usesCredentials
    ? `Antigravity is installed. Connect with ${options.auth.label} to load models.`
    : AUTH_UNCHECKED_MESSAGE;
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  const initialDraft = {
    ...buildServerProvider({
      presentation: {
        displayName: "Antigravity",
        showInteractionModeToggle: false,
        supportedRuntimeModes: options.rememberedRuntimeModes ?? RUNTIME_MODES_WITHOUT_AUTO,
      },
      enabled: settings.enabled,
      checkedAt,
      models: [],
      probe: {
        installed: false,
        version: null,
        status: "warning",
        auth: { status: "unknown", ...(options.auth ? { type: options.auth.type } : {}) },
        message: settings.enabled
          ? "Checking Antigravity availability."
          : "Antigravity is disabled in Stardust settings.",
      },
    }),
    setup: { canAuthenticate: true, canInstall: true },
    supportsConversationRollback: true,
    supportsTextGeneration: false,
    workspaceSnapshots: [],
  } satisfies ServerProviderDraft;
  const metadata = yield* SubscriptionRef.make<AntigravityProviderState>({
    draft: initialDraft,
    authRevision: 0,
  });
  // Skills from the registry's last scan of each folder. A folder without them stays pending so it is scanned.
  const discoveredSkills = new Map<string, ServerProvider["skills"]>();
  // Commands of folders whose draft entry a skill scan dropped, so later scans still report them.
  const workspaceCommands = new Map<string, ServerProvider["slashCommands"]>();
  const thinkingStore =
    settings.enabled && options.profileDirectory !== undefined
      ? yield* openThinkingLevels(options.profileDirectory)
      : undefined;
  let savedThinkingLevels = thinkingStore?.saved;
  const thinkingLevels = new Map<string, ThinkingConfig | null>();
  let thinkingVersion: string | undefined;
  let catalogProbeWindow: { retryAt: number; delay: number } | undefined;
  let defaultModelSlug: string | undefined;
  const setThinkingVersion = (version: string | null | undefined) => {
    if (!version || version === "unknown" || version === thinkingVersion) return undefined;
    thinkingLevels.clear();
    defaultModelSlug = undefined;
    thinkingVersion = version;
    catalogProbeWindow = undefined;
    const saved = savedThinkingLevels;
    savedThinkingLevels = undefined;
    if (saved?.version !== version || saved.authType !== authType) return undefined;
    for (const [slug, config] of Object.entries(saved.thinkingLevels)) {
      thinkingLevels.set(slug, config);
    }
    defaultModelSlug = saved.models.find((model) => model.isDefault)?.slug;
    return saved.models.map((model): ServerProviderModel => ({
      ...model,
      isCustom: false,
      ...(model.isDefault ? { aliases: [ANTIGRAVITY_DEFAULT_MODEL] } : {}),
      capabilities: thinkingCapabilities(thinkingLevels.get(model.slug)),
    }));
  };
  const saveThinkingLevels = Effect.fn("AntigravityProvider.saveThinkingLevels")(function* (
    models: ReadonlyArray<ServerProviderModel>,
  ) {
    if (!thinkingStore || !thinkingVersion) return;
    yield* thinkingStore.write({
      version: thinkingVersion,
      authType,
      models: models.map(({ slug, name, isDefault }) => ({
        slug,
        name,
        ...(isDefault ? { isDefault } : {}),
      })),
      thinkingLevels,
    });
  });
  const observeThinkingLevels = (
    configOptions: ReadonlyArray<EffectAcpSchema.SessionConfigOption> | null | undefined,
    authoritative: boolean,
  ) => {
    const model = configOptions?.find(
      (option) => option.id === "model" || option.category === "model",
    );
    if (model?.type !== "select" || !model.currentValue) return;
    const current = thinkingLevels.get(model.currentValue);
    const reported = antigravityThinkingConfig(configOptions);
    if (!authoritative && reported === undefined) return false;
    const next =
      !authoritative &&
      current &&
      reported &&
      selectOptionValues(reported).includes(current.currentValue)
        ? { ...reported, currentValue: current.currentValue }
        : (reported ?? null);
    if (Equal.equals(current, next)) return false;
    thinkingLevels.set(model.currentValue, next);
    return true;
  };
  const rememberRuntimeModes = Effect.fn("AntigravityProvider.rememberRuntimeModes")(function* (
    previous: ReadonlyArray<RuntimeMode> | undefined,
    next: ReadonlyArray<RuntimeMode>,
  ) {
    if (options.rememberRuntimeModes && previous?.join() !== next.join()) {
      yield* options.rememberRuntimeModes(next);
    }
  });
  const getSnapshot = SubscriptionRef.get(metadata).pipe(
    Effect.flatMap((state) => options.stampIdentity(state.draft)),
  );
  const scope = yield* Effect.scope;
  const hasCompleteThinkingLevels = (models: ReadonlyArray<ServerProviderModel>) =>
    models.length > 0 && models.every((model) => thinkingLevels.has(model.slug));
  const backfillThinkingLevels = Effect.fn("AntigravityProvider.backfillThinkingLevels")(function* (
    version: string,
  ) {
    const probe = options.catalogProbe;
    if (!probe || !thinkingStore) return;
    const now = yield* Clock.currentTimeMillis;
    if (catalogProbeWindow && now < catalogProbeWindow.retryAt) return;
    const eligible = (draft: ServerProviderDraft) =>
      thinkingVersion === version &&
      draft.supportsTextGeneration &&
      draft.auth.status !== "unauthenticated" &&
      !hasCompleteThinkingLevels(draft.models);
    const { draft } = yield* SubscriptionRef.get(metadata);
    if (!eligible(draft)) return;
    if (draft.auth.status !== "authenticated" && !(yield* probe.isSignedIn)) return;
    const { draft: current } = yield* SubscriptionRef.get(metadata);
    if (!eligible(current) || (catalogProbeWindow && now < catalogProbeWindow.retryAt)) return;
    // Incomplete catalogs retry on a later provider check. A slow probe occupies the
    // slot until it settles, even if several checks or sessions arrive in between.
    const attempt = {
      retryAt: Infinity,
      delay: catalogProbeWindow
        ? Math.min(catalogProbeWindow.delay * 2, CATALOG_RETRY_MAX_MS)
        : CATALOG_RETRY_MIN_MS,
    };
    catalogProbeWindow = attempt;
    const warn = Effect.logWarning("Could not backfill Antigravity thinking levels.");
    yield* probe.refresh.pipe(
      Effect.andThen(SubscriptionRef.get(metadata)),
      Effect.flatMap(({ draft: after }) =>
        thinkingVersion === version && !hasCompleteThinkingLevels(after.models)
          ? warn
          : Effect.void,
      ),
      Effect.catchCause((cause) => (Cause.hasInterruptsOnly(cause) ? Effect.void : warn)),
      Effect.ensuring(
        Clock.currentTimeMillis.pipe(
          Effect.map((finished) => {
            attempt.retryAt = finished + attempt.delay;
          }),
        ),
      ),
    );
  });

  const checkProvider = Effect.fn("checkAntigravityProvider")(function* () {
    if (!settings.enabled) return yield* getSnapshot;
    const before = yield* SubscriptionRef.get(metadata);
    const timeoutMs = resolveProviderProbeTimeoutMs(
      "antigravity",
      HEALTH_CHECK_TIMEOUT_MS,
      options.environment,
    );
    const result = yield* options.probe.pipe(Effect.timeoutOption(timeoutMs), Effect.result);
    const initialized =
      Result.isSuccess(result) && Option.isSome(result.success) ? result.success.value : undefined;
    const version = initialized?.agentInfo?.version;
    const failure = Result.isFailure(result) ? result.failure : undefined;
    const missingInstallation = failure !== undefined && isMissingInstallation(failure);
    const errorMessage =
      initialized !== undefined
        ? undefined
        : failure?._tag === "ProviderSetupError"
          ? failure.detail.trim() || "Antigravity could not complete its local health check."
          : missingInstallation
            ? "Antigravity ACP runtime is not installed or its executable could not be found."
            : failure
              ? "Antigravity could not complete its local health check."
              : `Antigravity did not respond to its local health check within ${timeoutMs / 1_000} seconds.`;
    const [supportsTextGeneration, probedUsageLimits] =
      initialized !== undefined
        ? yield* Effect.all(
            [
              options.supportsTextGeneration,
              options.checkUsageLimits && before.draft.auth.status !== "unauthenticated"
                ? options.checkUsageLimits
                : Effect.undefined,
            ],
            { concurrency: "unbounded" },
          )
        : ([false, undefined] as const);
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    const applyCheck = (state: AntigravityProviderState) => {
      if (state.authRevision !== before.authRevision) return state;
      const { message: _previousMessage, usageLimits: previousUsageLimits, ...draft } = state.draft;
      const previousThinkingVersion = thinkingVersion;
      const restoredModels = setThinkingVersion(version);
      const models =
        restoredModels ??
        (previousThinkingVersion === thinkingVersion
          ? draft.models
          : draft.models.map((model) => ({ ...model, capabilities: EMPTY_MODEL_CAPABILITIES })));
      const authenticated = draft.auth.status === "authenticated";
      const message =
        errorMessage ??
        (authenticated
          ? undefined
          : draft.auth.status === "unauthenticated"
            ? signInMessage
            : authUncheckedMessage);
      const usageLimits = missingInstallation
        ? undefined
        : probedUsageLimits !== undefined && draft.auth.status !== "unauthenticated"
          ? resolveUsageLimitsAfterProbe({
              published: previousUsageLimits,
              probed: probedUsageLimits,
            })
          : previousUsageLimits;
      return {
        ...state,
        draft: {
          ...draft,
          models,
          installed: !missingInstallation,
          // Lightweight custom-launcher probes lack versions; preserve the real handshake's version.
          version: version === "unknown" ? draft.version : version || draft.version,
          status: errorMessage ? "error" : authenticated ? "ready" : "warning",
          checkedAt: updatedAt,
          ...(missingInstallation
            ? {
                models: [],
                slashCommands: [],
                skills: [],
                workspaceSnapshots: [],
                supportsTextGeneration: false,
              }
            : {}),
          ...(initialized !== undefined
            ? {
                supportsTextGeneration:
                  supportsTextGeneration && draft.auth.status !== "unauthenticated",
              }
            : {}),
          ...(usageLimits ? { usageLimits } : {}),
          ...(message ? { message } : {}),
        },
      } satisfies AntigravityProviderState;
    };
    // This state is published as it changes, so a failure the managed provider discards stays out.
    const deferFailure = errorMessage !== undefined && (yield* DeferringFailedCheck);
    const next = yield* SubscriptionRef.modifySome(metadata, (state) => {
      const checked = applyCheck(state);
      const stored = deferFailure && state.draft.status === "ready" ? state : checked;
      return [checked, stored === state ? Option.none() : Option.some(stored)];
    });
    if (initialized && thinkingVersion) {
      yield* backfillThinkingLevels(thinkingVersion).pipe(
        Effect.forkIn(scope, { startImmediately: true }),
      );
    }
    return yield* options.stampIdentity(next.draft);
  });

  const probeUsageLimits = Effect.fn("AntigravityProvider.probeUsageLimits")(function* () {
    if (!options.checkUsageLimits) return undefined;
    const before = yield* SubscriptionRef.get(metadata);
    if (!settings.enabled || before.draft.auth.status === "unauthenticated") return undefined;
    const probed = yield* options.checkUsageLimits;
    const next = yield* SubscriptionRef.modifySome(metadata, (state) => {
      if (
        state.authRevision !== before.authRevision &&
        state.draft.auth.status === "unauthenticated"
      ) {
        return [state, Option.none()] as const;
      }
      const usageLimits = resolveUsageLimitsAfterProbe({
        published: state.draft.usageLimits,
        probed,
      });
      if (usageLimits === state.draft.usageLimits) return [state, Option.none()] as const;
      const { usageLimits: _previous, ...draft } = state.draft;
      const updated: AntigravityProviderState = {
        ...state,
        draft: usageLimits ? { ...draft, usageLimits } : draft,
      };
      return [updated, Option.some(updated)] as const;
    });
    return next.draft.usageLimits;
  });

  const maintenanceCapabilities =
    options.maintenanceCapabilities ??
    makeManualOnlyProviderMaintenanceCapabilities({
      provider: ProviderDriverKind.make("antigravity"),
      packageName: null,
    });
  const managed = yield* makeManagedServerProvider({
    resolveMaintenance: () => Effect.succeed(maintenanceCapabilities),
    getSettings: Effect.succeed(settings),
    streamSettings: Stream.empty,
    haveSettingsChanged: () => false,
    initialSnapshot: () => getSnapshot,
    checkProvider: checkProvider(),
    ...(options.checkUsageLimits ? { checkUsageLimits: probeUsageLimits() } : {}),
    ...(options.clearUsageLimitsCache
      ? { invalidateUsageCache: options.clearUsageLimitsCache }
      : {}),
    enrichSnapshot: ({ publishSnapshot }) =>
      SubscriptionRef.changes(metadata).pipe(
        Stream.runForEach((state) =>
          options.stampIdentity(state.draft).pipe(Effect.flatMap(publishSnapshot)),
        ),
      ),
  });

  const onSessionStarted = Effect.fn("AntigravityProvider.onSessionStarted")(function* (
    started: AcpSessionRuntime.AcpSessionRuntimeStartResult & {
      readonly executableVersion?: string | null;
    },
    cwd?: string,
    session?: { readonly resumed?: boolean; readonly fromCatalogProbe?: boolean },
  ) {
    if (!settings.enabled) return;
    const authoritative = session?.resumed !== true;
    const before = yield* SubscriptionRef.get(metadata);
    const supportsTextGeneration = yield* options.supportsTextGeneration;
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    const supportedRuntimeModes =
      antigravityRuntimeModes(started.sessionSetupResult) ?? RUNTIME_MODES_WITHOUT_AUTO;
    // Persist within the snapshot update so sign-out cannot race a pending save.
    const previousModes = yield* SubscriptionRef.modifyEffect(
      metadata,
      Effect.fnUntraced(function* (state) {
        if (
          state.authRevision !== before.authRevision &&
          state.draft.auth.status === "unauthenticated"
        ) {
          return [supportedRuntimeModes, state] as const;
        }
        const { message: _previousMessage, ...draft } = state.draft;
        const version = started.executableVersion ?? started.initializeResult.agentInfo?.version;
        const previousVersion = thinkingVersion;
        setThinkingVersion(version);
        if (session?.fromCatalogProbe && thinkingVersion && !catalogProbeWindow) {
          catalogProbeWindow = {
            retryAt: (yield* Clock.currentTimeMillis) + CATALOG_RETRY_MIN_MS,
            delay: CATALOG_RETRY_MIN_MS,
          };
        }
        if (authoritative) {
          const modelSlug = sessionModelSlug(started.sessionSetupResult);
          if (modelSlug) defaultModelSlug = modelSlug;
        }
        const changed = observeThinkingLevels(
          started.sessionSetupResult.configOptions,
          authoritative,
        );
        const models = buildAntigravityModelsFromSession(
          started.sessionSetupResult,
          thinkingLevels,
          {
            defaultModel: defaultModelSlug,
            authoritative,
          },
        );
        if (changed || previousVersion !== thinkingVersion || !Equal.equals(models, draft.models)) {
          yield* saveThinkingLevels(models);
        }
        const workspaces = draft.workspaceSnapshots ?? [];
        const workspace = cwd ? workspaces.find((entry) => entry.cwd === cwd) : undefined;
        const skills = cwd ? discoveredSkills.get(cwd) : undefined;
        const next = {
          authRevision: state.authRevision + 1,
          draft: {
            ...draft,
            installed: true,
            status: "ready",
            version: version || draft.version,
            auth: {
              status: "authenticated",
              type: authType,
              label: options.auth?.label ?? "Google account",
            },
            checkedAt: updatedAt,
            models,
            supportedRuntimeModes,
            supportsTextGeneration,
            ...(cwd
              ? {
                  workspaceSnapshots: [
                    ...workspaces.filter((entry) => entry.cwd !== cwd),
                    {
                      cwd,
                      checkedAt: updatedAt,
                      slashCommands:
                        workspace?.slashCommands ??
                        workspaceCommands.get(cwd) ??
                        draft.slashCommands,
                      skills: skills ?? workspace?.skills ?? [],
                      ...(skills ? {} : { slashCommandsPending: true }),
                    },
                  ].slice(-MAX_WORKSPACE_SNAPSHOTS),
                }
              : {}),
          },
        } satisfies AntigravityProviderState;
        return [draft.supportedRuntimeModes, next] as const;
      }),
    );
    yield* rememberRuntimeModes(previousModes, supportedRuntimeModes);
    if (!session?.fromCatalogProbe && thinkingVersion) {
      yield* backfillThinkingLevels(thinkingVersion).pipe(
        Effect.forkIn(scope, { startImmediately: true }),
      );
    }
    if (options.checkUsageLimits !== undefined) {
      const currentLimits = (yield* SubscriptionRef.get(metadata)).draft.usageLimits;
      const now = yield* Clock.currentTimeMillis;
      const shouldRefresh =
        currentLimits === undefined ||
        currentLimits.unavailable !== undefined ||
        currentLimits.windows.some(
          (window) =>
            window.usedPercent >= 100 ||
            (window.resetsAt !== undefined && Date.parse(window.resetsAt) <= now),
        );
      if (shouldRefresh) {
        yield* (managed.refreshUsage ?? managed.refresh).pipe(
          Effect.ignoreCause({ log: true }),
          Effect.forkIn(scope),
        );
      }
    }
  });

  const onConfigOptionsUpdated = Effect.fn("AntigravityProvider.onConfigOptionsUpdated")(function* (
    configOptions: ReadonlyArray<EffectAcpSchema.SessionConfigOption>,
    update?: { readonly fromCatalogProbe?: boolean },
  ) {
    // Only catalog probes report a model's default level; live sessions carry per-thread overrides.
    const authoritative = update?.fromCatalogProbe === true;
    const supportedRuntimeModes = antigravityRuntimeModes({ configOptions });
    const updated = yield* SubscriptionRef.modifyEffect(
      metadata,
      Effect.fnUntraced(function* (state) {
        if (state.draft.auth.status !== "authenticated") return [undefined, state] as const;
        const changed = observeThinkingLevels(configOptions, authoritative);
        const models = buildAntigravityModelsFromSession({ configOptions }, thinkingLevels, {
          defaultModel: defaultModelSlug,
          authoritative,
        });
        if (
          changed ||
          ((authoritative || models.length > 0) && !Equal.equals(models, state.draft.models))
        ) {
          yield* saveThinkingLevels(models);
        }
        return [
          { previousModes: state.draft.supportedRuntimeModes },
          {
            ...state,
            draft: {
              ...state.draft,
              models,
              ...(supportedRuntimeModes === undefined ? {} : { supportedRuntimeModes }),
            },
          },
        ] as const;
      }),
    );
    if (updated !== undefined && supportedRuntimeModes !== undefined) {
      yield* rememberRuntimeModes(updated.previousModes, supportedRuntimeModes);
    }
  });

  const onAvailableCommands = Effect.fn("AntigravityProvider.onAvailableCommands")(function* (
    commands: ReadonlyArray<EffectAcpSchema.AvailableCommand>,
    cwd?: string,
  ) {
    if (!settings.enabled) return;
    const slashCommands = nativeCommands(commands);
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    const skills = cwd ? discoveredSkills.get(cwd) : undefined;
    yield* SubscriptionRef.update(metadata, (state) => {
      if (state.draft.auth.status === "unauthenticated") return state;
      return {
        ...state,
        draft: {
          ...state.draft,
          slashCommands,
          ...(cwd
            ? {
                workspaceSnapshots: [
                  ...(state.draft.workspaceSnapshots ?? []).filter((entry) => entry.cwd !== cwd),
                  {
                    cwd,
                    checkedAt: updatedAt,
                    slashCommands,
                    skills:
                      skills ??
                      state.draft.workspaceSnapshots?.find((entry) => entry.cwd === cwd)?.skills ??
                      [],
                    ...(skills ? {} : { slashCommandsPending: true }),
                  },
                ].slice(-MAX_WORKSPACE_SNAPSHOTS),
              }
            : {}),
        },
      };
    });
  });

  const clearAccountMetadata = Effect.fn("AntigravityProvider.clearAccountMetadata")(function* () {
    if (!settings.enabled) return;
    if (options.clearUsageLimitsCache) {
      yield* options.clearUsageLimitsCache;
    }
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    const previousModes = yield* SubscriptionRef.modifyEffect(
      metadata,
      Effect.fnUntraced(function* (state) {
        const { usageLimits: _previousUsageLimits, ...draft } = state.draft;
        discoveredSkills.clear();
        workspaceCommands.clear();
        thinkingLevels.clear();
        catalogProbeWindow = undefined;
        savedThinkingLevels = undefined;
        defaultModelSlug = undefined;
        yield* thinkingStore?.clear ?? Effect.void;
        return [
          state.draft.supportedRuntimeModes,
          {
            authRevision: state.authRevision + 1,
            draft: {
              ...draft,
              auth: {
                status: "unauthenticated",
                ...(usesCredentials ? options.auth : {}),
              },
              status: "warning",
              message: signInMessage,
              checkedAt: updatedAt,
              models: [],
              slashCommands: [],
              skills: [],
              workspaceSnapshots: [],
              supportedRuntimeModes: RUNTIME_MODES_WITHOUT_AUTO,
              supportsTextGeneration: false,
            },
          } satisfies AntigravityProviderState,
        ] as const;
      }),
    );
    yield* rememberRuntimeModes(previousModes, RUNTIME_MODES_WITHOUT_AUTO);
  });

  const snapshotForCwd = Effect.fn("AntigravityProvider.snapshotForCwd")(function* (
    cwd: string,
    skills?: ServerProvider["skills"],
  ) {
    const snapshot = yield* getSnapshot;
    const workspace = snapshot.workspaceSnapshots?.find((entry) => entry.cwd === cwd);
    if (skills) {
      discoveredSkills.set(cwd, skills);
      if (workspace) workspaceCommands.set(cwd, workspace.slashCommands);
      // The registry keeps the folder it scans. Changing the entry mid-scan would discard the scan.
      yield* SubscriptionRef.updateSome(metadata, (state) =>
        state.draft.workspaceSnapshots?.some((entry) => entry.cwd === cwd)
          ? Option.some({
              ...state,
              draft: {
                ...state.draft,
                workspaceSnapshots: state.draft.workspaceSnapshots.filter(
                  (entry) => entry.cwd !== cwd,
                ),
              },
            })
          : Option.none(),
      );
    }
    const resolvedSkills = skills ?? workspace?.skills ?? discoveredSkills.get(cwd) ?? [];
    const slashCommands = workspace?.slashCommands ?? workspaceCommands.get(cwd);
    return slashCommands
      ? { ...snapshot, slashCommands, skills: resolvedSkills }
      : { ...snapshot, skills: resolvedSkills };
  });

  return {
    snapshot: { ...managed, getSnapshot },
    onSessionStarted,
    onConfigOptionsUpdated,
    onAvailableCommands,
    onSignedOut: clearAccountMetadata(),
    onAuthRequired: clearAccountMetadata(),
    snapshotForCwd,
  };
});
