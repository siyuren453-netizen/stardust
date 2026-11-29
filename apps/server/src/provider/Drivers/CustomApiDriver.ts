import {
  type CustomApiProtocol,
  CustomApiSettings,
  type ModelCapabilities,
  type ProviderOptionDescriptor,
  type RuntimeMode,
  type ServerProviderModel,
  TextGenerationError,
  settingsSecretLiteral,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "@t3tools/provider-core/server/driver";
import { ProviderDriverError } from "@t3tools/provider-core/server/errors";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { withInstanceIdentity } from "@t3tools/provider-core/server/instanceIdentity";
import { makeManagedServerProvider } from "@t3tools/provider-core/server/managedProvider";
import {
  buildSelectOptionDescriptor,
  buildServerProvider,
  providerModelsFromSettings,
} from "@t3tools/provider-core/server/snapshotProbe";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
} from "@t3tools/provider-core/server/snapshotSettings";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";
import { getModelSelectionStringOptionValue } from "@t3tools/shared/model";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import { CUSTOM_API_DRIVER_KIND, makeCustomApiAdapterV2 } from "./CustomApiAdapterV2.ts";
import {
  generateCustomApiText,
  isCustomApiClientError,
  resolveEffectiveCustomApiBaseUrl,
  scanCustomApiModels,
  toCustomApiClientError,
  validateCustomApiBaseUrl,
  type CustomApiDnsLookup,
  type ScannedCustomApiModel,
} from "./CustomApiClient.ts";

const decodeCustomApiSettings = Schema.decodeSync(CustomApiSettings);

const CUSTOM_API_SUPPORTED_RUNTIME_MODES: ReadonlyArray<RuntimeMode> = [
  "approval-required",
  "auto-accept-edits",
  "full-access",
];

const PROTOCOL_LABELS: Record<CustomApiProtocol, string> = {
  "openai-compatible": "OpenAI-compatible",
  "anthropic-compatible": "Anthropic-compatible",
  ollama: "Ollama",
};

const CUSTOM_API_REASONING_DESCRIPTOR: ProviderOptionDescriptor = {
  ...buildSelectOptionDescriptor({
    id: "reasoningEffort",
    label: "Reasoning effort",
    description: "Controls thinking depth for models that support reasoning effort.",
    options: [
      { value: "off", label: "Off" },
      { value: "low", label: "Low" },
      { value: "medium", label: "Medium", isDefault: true },
      { value: "high", label: "High" },
      { value: "max", label: "Max" },
    ],
  }),
  role: "reasoning",
};

const CUSTOM_API_MODEL_CAPABILITIES: ModelCapabilities = {
  optionDescriptors: [CUSTOM_API_REASONING_DESCRIPTOR],
};

function resolveApiKey(settings: CustomApiSettings): string {
  return settingsSecretLiteral(settings.apiKey).trim();
}

function mergeCustomApiModels(
  scanned: ReadonlyArray<ScannedCustomApiModel>,
  settings: CustomApiSettings,
): ReadonlyArray<ServerProviderModel> {
  const scannedModels: ServerProviderModel[] = scanned.map((entry) => ({
    slug: entry.slug,
    name: entry.name,
    isCustom: false,
    capabilities: CUSTOM_API_MODEL_CAPABILITIES,
  }));
  const merged = providerModelsFromSettings(
    scannedModels,
    settings.customModels,
    CUSTOM_API_MODEL_CAPABILITIES,
  );
  if (merged.length === 0) return [];
  return merged.map((model, index) => (index === 0 ? { ...model, isDefault: true } : model));
}

export type CustomApiDriverEnv =
  | ProviderHost.ProviderHost
  | IdAllocator.IdAllocatorV2
  | McpProviderSessions.McpProviderSessions;

export function makeCustomApiDriver(driverOptions?: {
  readonly fetchImpl?: typeof fetch | undefined;
  readonly dnsLookup?: CustomApiDnsLookup | undefined;
}): ProviderDriver<CustomApiSettings, CustomApiDriverEnv> {
  return {
    driverKind: CUSTOM_API_DRIVER_KIND,
    metadata: {
      displayName: "Custom API",
      supportsMultipleInstances: true,
      hasDefaultInstance: false,
    },
    configSchema: CustomApiSettings,
    defaultConfig: () => decodeCustomApiSettings({}),
    create: Effect.fn("CustomApiDriver.create")(function* ({
      instanceId,
      displayName,
      accentColor,
      environment,
      enabled,
      config,
    }) {
      const settings: CustomApiSettings = { ...config, enabled };
      const processEnvironment = yield* mergeProviderInstanceEnvironment(environment);
      const effectiveBaseUrl = resolveEffectiveCustomApiBaseUrl(
        settings.protocol,
        settings.baseUrl,
      );
      const apiKey = resolveApiKey(settings);
      const protocolLabel = PROTOCOL_LABELS[settings.protocol];

      const scannedModelsRef = yield* Ref.make<ReadonlyArray<ScannedCustomApiModel>>([]);
      const lastScanErrorRef = yield* Ref.make<string | null>(null);

      const continuationIdentity = defaultProviderContinuationIdentity({
        driverKind: CUSTOM_API_DRIVER_KIND,
        instanceId,
      });
      const stampIdentity = withInstanceIdentity({
        instanceId,
        driverKind: CUSTOM_API_DRIVER_KIND,
        displayName,
        accentColor,
        continuationGroupKey: continuationIdentity.continuationKey,
      });

      const buildPassiveSnapshot = Effect.fn("CustomApiDriver.buildPassiveSnapshot")(function* (
        currentSettings: CustomApiSettings,
      ) {
        const scanned = yield* Ref.get(scannedModelsRef);
        const lastScanError = yield* Ref.get(lastScanErrorRef);
        const models = mergeCustomApiModels(scanned, currentSettings);
        const checkedAt = DateTime.formatIso(yield* DateTime.now);
        const validation = validateCustomApiBaseUrl(effectiveBaseUrl, currentSettings.protocol);

        let status: "ready" | "warning" | "error" = "ready";
        let authStatus: "authenticated" | "unauthenticated" | "unknown" = "unknown";
        let message: string | undefined;

        if (!validation.ok) {
          status = "warning";
          authStatus = "unauthenticated";
          message = validation.error;
        } else {
          const isKeylessAllowed = currentSettings.protocol === "ollama" || validation.isLoopback;
          authStatus = apiKey.length > 0 || isKeylessAllowed ? "authenticated" : "unknown";
          if (models.length === 0) {
            status = "warning";
            message =
              lastScanError ??
              "No models configured yet. Click Scan models or add a model ID in settings.";
          } else if (lastScanError) {
            message = `Last model scan failed: ${lastScanError}`;
          }
        }

        return stampIdentity(
          buildServerProvider({
            driver: CUSTOM_API_DRIVER_KIND,
            presentation: {
              displayName: displayName ?? "Custom API",
              badgeLabel: protocolLabel,
              showInteractionModeToggle: false,
              reportsContextWindow: false,
              supportedRuntimeModes: CUSTOM_API_SUPPORTED_RUNTIME_MODES,
              supportsConversationRollback: false,
            },
            enabled: currentSettings.enabled,
            checkedAt,
            models,
            probe: {
              installed: true,
              version: currentSettings.protocol,
              status,
              auth: {
                status: authStatus,
                type: currentSettings.protocol,
                label: protocolLabel,
                ...(validation.ok ? { endpoint: validation.origin } : {}),
              },
              ...(message ? { message } : {}),
            },
          }),
        );
      });

      const settingsSource = yield* makeProviderSnapshotSettingsSource(settings);
      const snapshot = yield* makeManagedServerProvider({
        resolveMaintenance: () =>
          Effect.succeed({
            provider: CUSTOM_API_DRIVER_KIND,
            packageName: null,
            update: null,
          }),
        getSettings: settingsSource.getSettings,
        streamSettings: settingsSource.streamSettings,
        haveSettingsChanged: haveProviderSnapshotSettingsChanged,
        initialSnapshot: (snapshotSettings) => buildPassiveSnapshot(snapshotSettings.provider),
        // Background status checks stay strictly passive and never issue outbound HTTP calls.
        checkProvider: buildPassiveSnapshot(settings),
        refreshOnInterval: false,
      }).pipe(
        Effect.mapError(
          (cause) =>
            new ProviderDriverError({
              driver: CUSTOM_API_DRIVER_KIND,
              instanceId,
              detail: "Could not prepare Custom API provider status.",
              cause,
            }),
        ),
      );

      const refreshModels = Effect.fn("CustomApiDriver.refreshModels")(function* () {
        const outcome = yield* Effect.tryPromise({
          try: () =>
            scanCustomApiModels({
              protocol: settings.protocol,
              baseUrl: effectiveBaseUrl,
              apiKey,
              fetchImpl: driverOptions?.fetchImpl,
              dnsLookup: driverOptions?.dnsLookup,
            }),
          catch: (cause) =>
            toCustomApiClientError(cause, "Failed to scan models from custom API endpoint."),
        }).pipe(
          Effect.matchEffect({
            onSuccess: (models) =>
              Ref.set(scannedModelsRef, models).pipe(
                Effect.andThen(Ref.set(lastScanErrorRef, null)),
                Effect.andThen(snapshot.refresh),
                Effect.as({ ok: true as const }),
              ),
            onFailure: (cause) =>
              Ref.set(lastScanErrorRef, cause.message).pipe(
                Effect.andThen(snapshot.refresh),
                Effect.as({ ok: false as const, detail: cause.message, cause }),
              ),
          }),
        );
        if (!outcome.ok) {
          return yield* new ProviderDriverError({
            driver: CUSTOM_API_DRIVER_KIND,
            instanceId,
            detail: outcome.detail,
            cause: outcome.cause,
          });
        }
      });

      const orchestrationAdapter = yield* makeCustomApiAdapterV2({
        instanceId,
        protocol: settings.protocol,
        baseUrl: effectiveBaseUrl,
        apiKey,
        environment: processEnvironment,
        fetchImpl: driverOptions?.fetchImpl,
        dnsLookup: driverOptions?.dnsLookup,
      });

      const textGenerationRunner: TextGenerationOperations.Runner = Effect.fn(
        "CustomApiDriver.textGenerationRunner",
      )(function* (request) {
        const text = yield* Effect.tryPromise({
          try: () =>
            generateCustomApiText({
              protocol: settings.protocol,
              baseUrl: effectiveBaseUrl,
              apiKey,
              model: request.modelSelection.model,
              prompt: request.prompt,
              reasoningEffort: getModelSelectionStringOptionValue(
                request.modelSelection,
                "reasoningEffort",
              ),
              fetchImpl: driverOptions?.fetchImpl,
              dnsLookup: driverOptions?.dnsLookup,
            }),
          catch: (cause) =>
            new TextGenerationError({
              operation: request.operation,
              detail: isCustomApiClientError(cause)
                ? cause.message
                : "Custom API text generation request failed.",
              cause,
            }),
        });
        return yield* TextGenerationOperations.decodeJsonReply(request, "Custom API", text);
      });

      const textGeneration = TextGenerationOperations.fromRunner(
        "CustomApiTextGeneration",
        TextGenerationOperations.withoutInvestigation("Custom API", textGenerationRunner),
      );

      return {
        instanceId,
        driverKind: CUSTOM_API_DRIVER_KIND,
        continuationIdentity,
        displayName,
        accentColor,
        enabled: settings.enabled,
        snapshot,
        refreshModels,
        orchestrationAdapter,
        textGeneration,
      } satisfies ProviderInstance;
    }),
  };
}

export const CustomApiDriver: ProviderDriver<CustomApiSettings, CustomApiDriverEnv> =
  makeCustomApiDriver();
