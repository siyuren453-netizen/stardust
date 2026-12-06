import {
  ClaudeSettings,
  CodexSettings,
  CustomApiSettings,
  isSecretReference,
  resolveProviderInstanceEnabled,
  type ClaudeCustomApiAuthMode,
  type CustomApiProtocol,
  type CustomModelSetting,
  type ProviderInstanceConfig,
  type SettingsSecretValue,
} from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { classifyEndpointHost } from "../egress.ts";
import { resolveEffectiveCustomApiBaseUrl } from "../provider/Drivers/CustomApiClient.ts";
import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as PersonalSyncService from "./personalSyncService.ts";
import { resolveLlmEndpoint } from "./thoughtTranslateUpstream.ts";

const decodeCustomApiSettings = Schema.decodeUnknownOption(CustomApiSettings);
const decodeClaudeSettings = Schema.decodeUnknownOption(ClaudeSettings);
const decodeCodexSettings = Schema.decodeUnknownOption(CodexSettings);

interface SavedRelaySource {
  readonly protocol: CustomApiProtocol;
  readonly baseUrl: string;
  readonly apiKey: SettingsSecretValue;
  readonly authMode?: ClaudeCustomApiAuthMode | undefined;
  readonly defaultModel: string;
}

type SavedRelayExtraction =
  | { readonly status: "ok"; readonly source: SavedRelaySource }
  | { readonly status: "wrong_driver" | "unconfigured" };

function firstCustomModelSlug(customModels: ReadonlyArray<CustomModelSetting> | undefined): string {
  if (!customModels) return "";
  for (const entry of customModels) {
    const slug = typeof entry === "string" ? entry.trim() : entry.slug.trim();
    if (slug.length > 0) return slug;
  }
  return "";
}

function extractSavedRelaySource(savedInstance: ProviderInstanceConfig): SavedRelayExtraction {
  if (savedInstance.driver === "customApi") {
    const cfg = Option.getOrUndefined(decodeCustomApiSettings(savedInstance.config));
    if (!cfg) return { status: "unconfigured" };
    const effectiveBaseUrl = resolveEffectiveCustomApiBaseUrl(cfg.protocol, cfg.baseUrl).trim();
    if (effectiveBaseUrl.length === 0) return { status: "unconfigured" };
    return {
      status: "ok",
      source: {
        protocol: cfg.protocol,
        baseUrl: effectiveBaseUrl,
        apiKey: cfg.apiKey,
        defaultModel: firstCustomModelSlug(cfg.customModels),
      },
    };
  }
  if (savedInstance.driver === "codex") {
    const cfg = Option.getOrUndefined(decodeCodexSettings(savedInstance.config));
    if (!cfg || cfg.setupMode === "managed" || cfg.customApiBaseUrl.trim().length === 0) {
      return { status: "unconfigured" };
    }
    return {
      status: "ok",
      source: {
        protocol: "openai-compatible",
        baseUrl: cfg.customApiBaseUrl.trim(),
        apiKey: cfg.customApiKey,
        defaultModel: firstCustomModelSlug(cfg.customModels),
      },
    };
  }
  if (savedInstance.driver === "claudeAgent") {
    const cfg = Option.getOrUndefined(decodeClaudeSettings(savedInstance.config));
    if (!cfg || cfg.customApiBaseUrl.trim().length === 0) {
      return { status: "unconfigured" };
    }
    return {
      status: "ok",
      source: {
        protocol: "anthropic-compatible",
        authMode: cfg.customApiAuthMode,
        baseUrl: cfg.customApiBaseUrl.trim(),
        apiKey: cfg.customApiKey,
        defaultModel: firstCustomModelSlug(cfg.customModels),
      },
    };
  }
  return { status: "wrong_driver" };
}

function allowsEmptyRelayApiKey(baseUrl: string, protocol: CustomApiProtocol): boolean {
  if (protocol === "ollama") return true;
  try {
    return classifyEndpointHost(new URL(baseUrl)).kind === "loopback";
  } catch {
    return false;
  }
}

const resolveStoredRelayApiKey = Effect.fnUntraced(function* (storedKey: SettingsSecretValue) {
  if (!isSecretReference(storedKey)) {
    return { ok: true as const, apiKey: storedKey.trim() };
  }
  const secretResolverOption = yield* Effect.serviceOption(SecretResolver.SecretResolver);
  if (Option.isNone(secretResolverOption)) {
    return {
      ok: false as const,
      message: "Secret resolver is unavailable for the configured provider instance.",
    };
  }
  return yield* requireSettingsSecret(secretResolverOption.value, storedKey).pipe(
    Effect.map((apiKey) => ({ ok: true as const, apiKey: apiKey.trim() })),
    Effect.catch((cause) => Effect.succeed({ ok: false as const, message: cause.message })),
  );
});

export interface ResolvedLlmConfig {
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey: string;
  readonly protocol: CustomApiProtocol;
  readonly authMode?: ClaudeCustomApiAuthMode | undefined;
  readonly sourceInstanceId?: string | undefined;
}

type ResolveLlmConfigResult =
  | { readonly ok: true; readonly config: ResolvedLlmConfig }
  | {
      readonly ok: false;
      readonly status: number;
      readonly errorCode: "invalid_request";
      readonly message: string;
    };

function relayAutoDiscoveryPriority(driver: ProviderInstanceConfig["driver"]): number {
  if (driver === "customApi") return 0;
  if (driver === "codex") return 1;
  if (driver === "claudeAgent") return 2;
  return 3;
}

export const resolveLlmConfig = Effect.fnUntraced(function* (input: {
  readonly providerInstanceId?: string | undefined;
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey: string;
}): Effect.fn.Return<ResolveLlmConfigResult> {
  const trimmedBaseUrl = input.baseUrl.trim();
  const trimmedModel = input.model.trim();
  const trimmedApiKey = input.apiKey.trim();
  const needsApiKeyFallback =
    trimmedApiKey.length === 0 || PersonalSyncService.isRedactedSecretPlaceholder(trimmedApiKey);
  const needsBaseUrlFallback = trimmedBaseUrl.length === 0;
  const needsModelFallback = trimmedModel.length === 0;

  if (input.providerInstanceId !== undefined) {
    const settingsServiceOption = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
    if (Option.isNone(settingsServiceOption)) {
      return {
        ok: false,
        status: 400,
        errorCode: "invalid_request",
        message: "Provider settings are unavailable to resolve the specified provider instance.",
      };
    }
    const settings = yield* settingsServiceOption.value.getSettings.pipe(
      Effect.orElseSucceed(() => undefined),
    );
    const savedInstance = settings?.providerInstances[input.providerInstanceId as never];
    if (!savedInstance) {
      return {
        ok: false,
        status: 400,
        errorCode: "invalid_request",
        message: `Provider instance "${input.providerInstanceId}" was not found.`,
      };
    }
    if (!resolveProviderInstanceEnabled(savedInstance)) {
      return {
        ok: false,
        status: 400,
        errorCode: "invalid_request",
        message: `Provider instance "${input.providerInstanceId}" is disabled.`,
      };
    }
    const extracted = extractSavedRelaySource(savedInstance);
    if (extracted.status !== "ok") {
      return {
        ok: false,
        status: 400,
        errorCode: "invalid_request",
        message:
          extracted.status === "wrong_driver"
            ? `Provider instance "${input.providerInstanceId}" does not support custom API translation.`
            : `Provider instance "${input.providerInstanceId}" has no custom API endpoint configured.`,
      };
    }

    const source = extracted.source;
    if (trimmedBaseUrl.length > 0 && needsApiKeyFallback) {
      const requestedEndpoint = resolveLlmEndpoint(trimmedBaseUrl, source.protocol).endpointUrl;
      const savedEndpoint = resolveLlmEndpoint(source.baseUrl, source.protocol).endpointUrl;
      if (requestedEndpoint !== savedEndpoint) {
        return {
          ok: false,
          status: 400,
          errorCode: "invalid_request",
          message:
            "Cannot override baseUrl when reusing credentials from a saved provider instance.",
        };
      }
    }

    let resolvedKey: string;
    if (!needsApiKeyFallback) {
      resolvedKey = trimmedApiKey;
    } else {
      const secretResult = yield* resolveStoredRelayApiKey(source.apiKey);
      if (!secretResult.ok) {
        return {
          ok: false,
          status: 400,
          errorCode: "invalid_request",
          message: secretResult.message,
        };
      }
      resolvedKey = secretResult.apiKey;
      if (resolvedKey.length === 0 && !allowsEmptyRelayApiKey(source.baseUrl, source.protocol)) {
        return {
          ok: false,
          status: 400,
          errorCode: "invalid_request",
          message: `Provider instance "${input.providerInstanceId}" has no API key configured.`,
        };
      }
    }

    return {
      ok: true,
      config: {
        baseUrl:
          !needsApiKeyFallback && trimmedBaseUrl.length > 0 ? trimmedBaseUrl : source.baseUrl,
        model: trimmedModel.length > 0 ? trimmedModel : source.defaultModel,
        apiKey: resolvedKey,
        protocol: source.protocol,
        ...(source.authMode !== undefined ? { authMode: source.authMode } : {}),
        sourceInstanceId: input.providerInstanceId,
      },
    };
  }

  if (!needsApiKeyFallback && !needsBaseUrlFallback && !needsModelFallback) {
    return {
      ok: true,
      config: {
        baseUrl: trimmedBaseUrl,
        model: trimmedModel,
        apiKey: trimmedApiKey,
        protocol: "openai-compatible",
      },
    };
  }

  let personalSyncBaseUrl = "";
  let personalSyncModel = "";
  let personalSyncApiKey = "";
  const personalSyncOption = yield* Effect.serviceOption(PersonalSyncService.PersonalSyncService);
  if (Option.isSome(personalSyncOption)) {
    const stored = yield* personalSyncOption.value.getThoughtTranslatorCredentials;
    personalSyncBaseUrl = stored.baseUrl.trim();
    personalSyncModel = stored.model.trim();
    personalSyncApiKey = stored.apiKey.trim();
  }

  if (
    needsApiKeyFallback &&
    personalSyncApiKey.length > 0 &&
    (personalSyncBaseUrl.length === 0 ||
      (trimmedBaseUrl.length > 0 &&
        resolveLlmEndpoint(trimmedBaseUrl, "openai-compatible").endpointUrl !==
          resolveLlmEndpoint(personalSyncBaseUrl, "openai-compatible").endpointUrl))
  ) {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_request",
      message: "The saved translation API key requires its saved baseUrl.",
    };
  }

  const baseUrlAfterSync = needsBaseUrlFallback ? personalSyncBaseUrl : trimmedBaseUrl;
  const modelAfterSync = needsModelFallback ? personalSyncModel : trimmedModel;
  const apiKeyAfterSync = needsApiKeyFallback ? personalSyncApiKey : trimmedApiKey;

  if (baseUrlAfterSync.length > 0 || apiKeyAfterSync.length > 0) {
    return {
      ok: true,
      config: {
        baseUrl: baseUrlAfterSync,
        model: modelAfterSync,
        apiKey: apiKeyAfterSync,
        protocol: "openai-compatible",
      },
    };
  }

  const settingsServiceOption = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  if (Option.isSome(settingsServiceOption)) {
    const settings = yield* settingsServiceOption.value.getSettings.pipe(
      Effect.orElseSucceed(() => undefined),
    );
    if (settings) {
      const candidates = Object.entries(settings.providerInstances)
        .filter(([, instance]) => resolveProviderInstanceEnabled(instance))
        .toSorted(
          ([, left], [, right]) =>
            relayAutoDiscoveryPriority(left.driver) - relayAutoDiscoveryPriority(right.driver),
        );
      for (const [instanceId, instance] of candidates) {
        const extracted = extractSavedRelaySource(instance);
        if (extracted.status !== "ok") continue;
        const source = extracted.source;
        const secretResult = yield* resolveStoredRelayApiKey(source.apiKey);
        if (!secretResult.ok) continue;
        if (
          secretResult.apiKey.length === 0 &&
          !allowsEmptyRelayApiKey(source.baseUrl, source.protocol)
        ) {
          continue;
        }
        return {
          ok: true,
          config: {
            baseUrl: source.baseUrl,
            model: modelAfterSync.length > 0 ? modelAfterSync : source.defaultModel,
            apiKey: secretResult.apiKey,
            protocol: source.protocol,
            ...(source.authMode !== undefined ? { authMode: source.authMode } : {}),
            sourceInstanceId: instanceId,
          },
        };
      }
    }
  }

  return {
    ok: true,
    config: {
      baseUrl: baseUrlAfterSync,
      model: modelAfterSync,
      apiKey: apiKeyAfterSync,
      protocol: "openai-compatible",
    },
  };
});
