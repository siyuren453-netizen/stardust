import {
  SidebarCategorySuggestionInput,
  SidebarCategorySuggestionOutput,
  SidebarCategorySuggestionError,
} from "../sidebarCategories.ts";
import {
  StorageActionInput,
  StorageInspection,
  StorageInspectInput,
  StorageOperation,
  StorageManagementError,
} from "../storageManagement.ts";
import {
  StorageTidyActionInput,
  StorageTidyError,
  StorageTidyState,
  StorageTidyStateInput,
} from "../storageTidy.ts";
import { DiskSpaceInput, DiskSpaceReport } from "../diskSpace.ts";
import { UserMemoryMutation } from "../memory.ts";
import { IsoDateTime } from "../baseSchemas.ts";
import { SecretSourceCheckResult } from "../settingsSecretValue.ts";
import { SecretReference } from "../secretReference.ts";
import { EnvironmentAuthorizationError } from "../auth.ts";
import { ClientActivityReportInput } from "../background.ts";
import { KeybindingsConfigError } from "../keybindings.ts";
import { ProviderInstanceMutation } from "../providerInstance.ts";
import {
  ServerSafeMode,
  ServerConfigStreamEvent,
  DesktopUpdateCommitInput,
  OtlpEndpointCheckInput,
  ServerPrepareTriageError,
  ServerPrepareTriageInput,
  ServerPrepareTriageResult,
  OtlpEndpointCheckResult,
  ServerConfig,
  ServerLifecycleStreamEvent,
  ServerRemoveKeybindingInput,
  ServerRemoveKeybindingResult,
  ServerSelfUpdateError,
  ServerNpmRelease,
  ServerNpmReleaseError,
  ServerNpmReleaseInput,
  ServerSelfUpdateInput,
  ServerSelfUpdateProgressEvent,
  ServerSelfUpdateResult,
  ServerTraceDiagnosticsResult,
  ServerProcessDiagnosticsResult,
  ServerProcessResourceHistoryInput,
  ServerProcessResourceHistoryResult,
  ServerSignalProcessInput,
  ServerSignalProcessResult,
  ServerUpsertKeybindingInput,
  ServerUpsertKeybindingResult,
} from "../server.ts";
import {
  HostResourcesSnapshot,
  ResourceTelemetryHistory,
  ResourceTelemetryHistoryInput,
  ResourceTelemetryRetryResult,
  ResourceTelemetrySnapshot,
} from "../resourceTelemetry.ts";
import { UsagePricing, UsageReadError, UsageSummary, UsageSummaryInput } from "../usage.ts";
import {
  StorageCleanupReport,
  StorageCleanupUnavailableError,
  DatabaseReclaimError,
  DatabaseStorageStatus,
  ServerSettings,
  ServerSettingsError,
  ClientServerSettingsPatch,
  ListTextGeneratorModelsInput,
  ListTextGeneratorModelsResult,
  TextGeneratorError,
} from "../settings.ts";
import { WS_METHODS } from "./methods.ts";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

export const WsServerUpsertKeybindingRpc = Rpc.make(WS_METHODS.serverUpsertKeybinding, {
  payload: ServerUpsertKeybindingInput,
  success: ServerUpsertKeybindingResult,
  error: Schema.Union([KeybindingsConfigError, EnvironmentAuthorizationError]),
});

export const WsServerRemoveKeybindingRpc = Rpc.make(WS_METHODS.serverRemoveKeybinding, {
  payload: ServerRemoveKeybindingInput,
  success: ServerRemoveKeybindingResult,
  error: Schema.Union([KeybindingsConfigError, EnvironmentAuthorizationError]),
});

export const WsServerExitSafeModeRpc = Rpc.make(WS_METHODS.serverExitSafeMode, {
  payload: Schema.Struct({}),
  success: ServerSafeMode,
  error: EnvironmentAuthorizationError,
});

export const WsServerProbeRpc = Rpc.make(WS_METHODS.serverProbe, {
  payload: Schema.Struct({}),
  success: Schema.Struct({
    serverTime: Schema.optionalKey(IsoDateTime),
  }),
  error: EnvironmentAuthorizationError,
});

export const WsServerGetConfigRpc = Rpc.make(WS_METHODS.serverGetConfig, {
  payload: Schema.Struct({}),
  success: ServerConfig,
  error: Schema.Union([KeybindingsConfigError, ServerSettingsError, EnvironmentAuthorizationError]),
});

export const WsServerGetNpmReleaseRpc = Rpc.make(WS_METHODS.serverGetNpmRelease, {
  payload: ServerNpmReleaseInput,
  success: Schema.NullOr(ServerNpmRelease),
  error: Schema.Union([ServerNpmReleaseError, EnvironmentAuthorizationError]),
});

export const WsServerUpdateServerRpc = Rpc.make(WS_METHODS.serverUpdateServer, {
  payload: ServerSelfUpdateInput,
  success: ServerSelfUpdateResult,
  error: Schema.Union([ServerSelfUpdateError, EnvironmentAuthorizationError]),
});

export const WsServerUpdateServerWithProgressRpc = Rpc.make(
  WS_METHODS.serverUpdateServerWithProgress,
  {
    payload: ServerSelfUpdateInput,
    success: ServerSelfUpdateProgressEvent,
    error: Schema.Union([ServerSelfUpdateError, EnvironmentAuthorizationError]),
    stream: true,
  },
);

export const WsServerCommitDesktopUpdateRpc = Rpc.make(WS_METHODS.serverCommitDesktopUpdate, {
  payload: DesktopUpdateCommitInput,
  success: ServerSelfUpdateResult,
  error: Schema.Union([ServerSelfUpdateError, EnvironmentAuthorizationError]),
});

export const WsServerRunStorageCleanupRpc = Rpc.make(WS_METHODS.serverRunStorageCleanup, {
  payload: Schema.Struct({}),
  success: StorageCleanupReport,
  error: Schema.Union([
    StorageCleanupUnavailableError,
    ServerSettingsError,
    EnvironmentAuthorizationError,
  ]),
});

export const WsServerGetStorageCleanupReportRpc = Rpc.make(
  WS_METHODS.serverGetStorageCleanupReport,
  {
    payload: Schema.Struct({}),
    success: Schema.NullOr(StorageCleanupReport),
    stream: true,
    error: Schema.Union([StorageCleanupUnavailableError, EnvironmentAuthorizationError]),
  },
);

export const WsServerGetDatabaseStorageRpc = Rpc.make(WS_METHODS.serverGetDatabaseStorage, {
  payload: Schema.Struct({}),
  success: Schema.NullOr(DatabaseStorageStatus),
  stream: true,
  error: EnvironmentAuthorizationError,
});

export const WsServerReclaimDatabaseSpaceRpc = Rpc.make(WS_METHODS.serverReclaimDatabaseSpace, {
  payload: Schema.Struct({}),
  error: Schema.Union([DatabaseReclaimError, EnvironmentAuthorizationError]),
});

// No in-tree caller; installed Swift TestFlight builds still request it.
export const WsServerInspectStorageRpc = Rpc.make(WS_METHODS.serverInspectStorage, {
  payload: StorageInspectInput,
  success: StorageInspection,
  error: Schema.Union([StorageManagementError, EnvironmentAuthorizationError]),
});

export const WsServerManageStorageRpc = Rpc.make(WS_METHODS.serverManageStorage, {
  payload: StorageActionInput,
  success: StorageOperation,
  error: Schema.Union([StorageManagementError, EnvironmentAuthorizationError]),
});

export const WsServerStorageTidyStateRpc = Rpc.make(WS_METHODS.serverStorageTidyState, {
  payload: StorageTidyStateInput,
  success: StorageTidyState,
  error: Schema.Union([StorageTidyError, EnvironmentAuthorizationError]),
});

export const WsServerStorageTidyActRpc = Rpc.make(WS_METHODS.serverStorageTidyAct, {
  payload: StorageTidyActionInput,
  success: StorageTidyState,
  error: Schema.Union([StorageTidyError, EnvironmentAuthorizationError]),
});

export const WsServerGetDiskSpaceRpc = Rpc.make(WS_METHODS.serverGetDiskSpace, {
  payload: DiskSpaceInput,
  success: DiskSpaceReport,
  error: EnvironmentAuthorizationError,
});

export const WsServerGetSettingsRpc = Rpc.make(WS_METHODS.serverGetSettings, {
  payload: Schema.Struct({}),
  success: ServerSettings,
  error: Schema.Union([ServerSettingsError, EnvironmentAuthorizationError]),
});

export const WsServerUpdateSettingsRpc = Rpc.make(WS_METHODS.serverUpdateSettings, {
  payload: Schema.Struct({
    patch: ClientServerSettingsPatch,
    providerInstanceMutation: Schema.optionalKey(ProviderInstanceMutation),
    memoryMutation: Schema.optionalKey(UserMemoryMutation),
  }),
  success: ServerSettings,
  error: Schema.Union([ServerSettingsError, EnvironmentAuthorizationError]),
});

export const WsServerCheckSecretSourceRpc = Rpc.make(WS_METHODS.serverCheckSecretSource, {
  payload: Schema.Struct({ source: SecretReference }),
  success: SecretSourceCheckResult,
  error: EnvironmentAuthorizationError,
});

export const WsServerGetTraceDiagnosticsRpc = Rpc.make(WS_METHODS.serverGetTraceDiagnostics, {
  payload: Schema.Struct({}),
  success: ServerTraceDiagnosticsResult,
  error: EnvironmentAuthorizationError,
});

export const WsServerGetProcessDiagnosticsRpc = Rpc.make(WS_METHODS.serverGetProcessDiagnostics, {
  payload: Schema.Struct({}),
  success: ServerProcessDiagnosticsResult,
  error: EnvironmentAuthorizationError,
});

export const WsServerGetHostResourcesRpc = Rpc.make(WS_METHODS.serverGetHostResources, {
  payload: Schema.Struct({}),
  success: HostResourcesSnapshot,
  error: EnvironmentAuthorizationError,
});

export const WsServerGetProcessResourceHistoryRpc = Rpc.make(
  WS_METHODS.serverGetProcessResourceHistory,
  {
    payload: ServerProcessResourceHistoryInput,
    success: ServerProcessResourceHistoryResult,
    error: EnvironmentAuthorizationError,
  },
);

export const WsServerGetResourceTelemetryHistoryRpc = Rpc.make(
  WS_METHODS.serverGetResourceTelemetryHistory,
  {
    payload: ResourceTelemetryHistoryInput,
    success: ResourceTelemetryHistory,
    error: EnvironmentAuthorizationError,
  },
);

export const WsServerRetryResourceTelemetryRpc = Rpc.make(WS_METHODS.serverRetryResourceTelemetry, {
  payload: Schema.Struct({}),
  success: ResourceTelemetryRetryResult,
  error: EnvironmentAuthorizationError,
});

export const WsServerCheckOtlpEndpointRpc = Rpc.make(WS_METHODS.serverCheckOtlpEndpoint, {
  payload: OtlpEndpointCheckInput,
  success: OtlpEndpointCheckResult,
  error: EnvironmentAuthorizationError,
});

export const WsServerSuggestSidebarCategoriesRpc = Rpc.make(
  WS_METHODS.serverSuggestSidebarCategories,
  {
    payload: SidebarCategorySuggestionInput,
    success: SidebarCategorySuggestionOutput,
    error: Schema.Union([SidebarCategorySuggestionError, EnvironmentAuthorizationError]),
  },
);

export const WsServerListTextGeneratorModelsRpc = Rpc.make(
  WS_METHODS.serverListTextGeneratorModels,
  {
    payload: ListTextGeneratorModelsInput,
    success: ListTextGeneratorModelsResult,
    error: Schema.Union([TextGeneratorError, EnvironmentAuthorizationError]),
  },
);

export const WsServerPrepareTriageRpc = Rpc.make(WS_METHODS.serverPrepareTriage, {
  payload: ServerPrepareTriageInput,
  success: ServerPrepareTriageResult,
  error: Schema.Union([ServerPrepareTriageError, EnvironmentAuthorizationError]),
});

export const WsServerGetUsageSummaryRpc = Rpc.make(WS_METHODS.serverGetUsageSummary, {
  payload: UsageSummaryInput,
  success: UsageSummary,
  error: Schema.Union([EnvironmentAuthorizationError, UsageReadError]),
});

export const WsServerRefreshUsageRatesRpc = Rpc.make(WS_METHODS.serverRefreshUsageRates, {
  payload: Schema.Struct({}),
  success: UsagePricing,
  error: EnvironmentAuthorizationError,
});

export const WsServerRefreshUsageLimitsRpc = Rpc.make(WS_METHODS.serverRefreshUsageLimits, {
  payload: Schema.Struct({}),
  success: Schema.Struct({}),
  error: EnvironmentAuthorizationError,
});

export const WsServerSignalProcessRpc = Rpc.make(WS_METHODS.serverSignalProcess, {
  payload: ServerSignalProcessInput,
  success: ServerSignalProcessResult,
  error: EnvironmentAuthorizationError,
});

export const WsServerReportClientActivityRpc = Rpc.make(WS_METHODS.serverReportClientActivity, {
  payload: ClientActivityReportInput,
  error: EnvironmentAuthorizationError,
});

export const WsSubscribeServerConfigRpc = Rpc.make(WS_METHODS.subscribeServerConfig, {
  payload: Schema.Struct({
    /** Opt-in protects older clients that reject unknown theme event types. */
    environmentThemes: Schema.optional(Schema.Boolean),
    usageLimitSources: Schema.optional(Schema.Boolean),
    /** Advertise client handling before the server offers /usage-limits, or older clients send it as a prompt. */
    usageLimitsCommand: Schema.optional(Schema.Boolean),
    /** Omit per-cwd provider snapshots; the client fetches its cwd through `server.refreshProviders`. */
    workspaceSnapshotsOnDemand: Schema.optional(Schema.Boolean),
    /** With on-demand snapshots, also omit machine slash commands and skills a cwd snapshot replaces. */
    providerCatalogsOnDemand: Schema.optional(Schema.Boolean),
    /**
     * With on-demand catalogs, send a `catalogDigest` in place of the machine slash command names
     * and skills. The client keeps the lists it holds and loads new ones with a cwd snapshot.
     */
    providerCatalogDigests: Schema.optional(Schema.Boolean),
    /** Send provider changes as `providerStatusDeltas`; older clients reject the event type. */
    providerStatusDeltas: Schema.optional(Schema.Boolean),
  }),
  success: ServerConfigStreamEvent,
  error: Schema.Union([KeybindingsConfigError, ServerSettingsError, EnvironmentAuthorizationError]),
  stream: true,
});

export const WsSubscribeServerLifecycleRpc = Rpc.make(WS_METHODS.subscribeServerLifecycle, {
  payload: Schema.Struct({}),
  success: ServerLifecycleStreamEvent,
  error: EnvironmentAuthorizationError,
  stream: true,
});

export const WsSubscribeResourceTelemetryRpc = Rpc.make(WS_METHODS.subscribeResourceTelemetry, {
  payload: Schema.Struct({}),
  success: ResourceTelemetrySnapshot,
  error: EnvironmentAuthorizationError,
  stream: true,
});
