import {
  ClaudeSettings,
  CodexSettings,
  CustomApiSettings,
  isSecretReference,
  type CustomApiProtocol,
  type ProviderInstanceId,
  type SettingsSecretValue,
} from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  resolveEffectiveCustomApiBaseUrl,
  validateCustomApiBaseUrl,
} from "../provider/Drivers/CustomApiClient.ts";
import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import * as ServerSettings from "../serverSettings.ts";

const decodeCustomApiSettings = Schema.decodeUnknownOption(CustomApiSettings);
const decodeClaudeSettings = Schema.decodeUnknownOption(ClaudeSettings);
const decodeCodexSettings = Schema.decodeUnknownOption(CodexSettings);

interface SavedCustomApiSource {
  readonly protocol: CustomApiProtocol;
  readonly baseUrl: string;
  readonly apiKey: SettingsSecretValue;
}

type SavedInstanceLookup =
  | { readonly status: "ok"; readonly source: SavedCustomApiSource }
  | { readonly status: "settings_unavailable" | "wrong_driver" | "unconfigured" };

export const lookupSavedCustomApiSource = Effect.fn("CustomApiCredentials.lookupSavedSource")(
  function* (instanceId: ProviderInstanceId): Effect.fn.Return<SavedInstanceLookup> {
    const settingsServiceOption = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
    if (Option.isNone(settingsServiceOption)) {
      return { status: "settings_unavailable" };
    }
    const settings = yield* settingsServiceOption.value.getSettings.pipe(
      Effect.orElseSucceed(() => undefined),
    );
    const savedInstance = settings?.providerInstances[instanceId];
    if (
      !savedInstance ||
      (savedInstance.driver !== "customApi" &&
        savedInstance.driver !== "claudeAgent" &&
        savedInstance.driver !== "codex")
    ) {
      return { status: "wrong_driver" };
    }

    if (savedInstance.driver === "customApi") {
      const cfg = Option.getOrUndefined(decodeCustomApiSettings(savedInstance.config));
      return cfg
        ? {
            status: "ok",
            source: { protocol: cfg.protocol, baseUrl: cfg.baseUrl, apiKey: cfg.apiKey },
          }
        : { status: "unconfigured" };
    }
    if (savedInstance.driver === "claudeAgent") {
      const cfg = Option.getOrUndefined(decodeClaudeSettings(savedInstance.config));
      return cfg && cfg.customApiBaseUrl.trim() !== ""
        ? {
            status: "ok",
            source: {
              protocol: "anthropic-compatible",
              baseUrl: cfg.customApiBaseUrl,
              apiKey: cfg.customApiKey,
            },
          }
        : { status: "unconfigured" };
    }
    const cfg = Option.getOrUndefined(decodeCodexSettings(savedInstance.config));
    return cfg && cfg.setupMode !== "managed" && cfg.customApiBaseUrl.trim() !== ""
      ? {
          status: "ok",
          source: {
            protocol: "openai-compatible",
            baseUrl: cfg.customApiBaseUrl,
            apiKey: cfg.customApiKey,
          },
        }
      : { status: "unconfigured" };
  },
);

export const validateSavedCustomApiUrl = (source: SavedCustomApiSource) =>
  validateCustomApiBaseUrl(
    resolveEffectiveCustomApiBaseUrl(source.protocol, source.baseUrl),
    source.protocol,
  );

export const resolveSavedCustomApiKey = Effect.fn("CustomApiCredentials.resolveSavedKey")(
  function* (
    storedKey: SettingsSecretValue,
    requestedReference: Exclude<SettingsSecretValue, string> | undefined,
  ) {
    if (
      requestedReference !== undefined &&
      (!isSecretReference(storedKey) ||
        storedKey.provider !== requestedReference.provider ||
        storedKey.reference !== requestedReference.reference)
    ) {
      return {
        ok: false as const,
        status: 403,
        code: "secret_reference_mismatch",
        error: "密钥引用与该第三方 API 实例已保存的凭据不匹配。",
      };
    }

    if (!isSecretReference(storedKey)) return { ok: true as const, apiKey: storedKey.trim() };

    const secretResolver = yield* Effect.serviceOption(SecretResolver.SecretResolver);
    if (Option.isNone(secretResolver)) {
      return {
        ok: false as const,
        status: 400,
        code: "secret_unavailable",
        error: "当前运行环境暂不支持解析密钥库引用。",
      };
    }
    return yield* requireSettingsSecret(secretResolver.value, storedKey).pipe(
      Effect.map((apiKey) => ({ ok: true as const, apiKey })),
      Effect.catch((cause) =>
        Effect.succeed({
          ok: false as const,
          status: 400,
          code: "secret_unavailable",
          error: cause.message,
        }),
      ),
    );
  },
);
