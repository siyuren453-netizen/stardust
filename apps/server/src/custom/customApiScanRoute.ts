import {
  AuthOrchestrationOperateScope,
  CustomApiProtocol,
  CustomApiSettings,
  ProviderInstanceId,
  SettingsSecretValue,
  isSecretReference,
} from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { authenticateRawRouteWithScope } from "../http.ts";
import {
  resolveEffectiveCustomApiBaseUrl,
  scanCustomApiModels,
  toCustomApiClientError,
  validateCustomApiBaseUrl,
  type CustomApiDnsLookup,
} from "../provider/Drivers/CustomApiClient.ts";
import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import * as ServerSettings from "../serverSettings.ts";
import { SECRET_REDACTED } from "../settingsSecrets.ts";

export const CUSTOM_API_SCAN_MODELS_PATH = "/api/custom/scan-models";

const CustomApiScanModelsBody = Schema.Struct({
  protocol: CustomApiProtocol,
  baseUrl: Schema.optionalKey(Schema.String),
  apiKey: Schema.optionalKey(SettingsSecretValue),
  instanceId: Schema.optionalKey(ProviderInstanceId),
});
type CustomApiScanModelsBody = typeof CustomApiScanModelsBody.Type;

const decodeBody = Schema.decodeUnknownEffect(CustomApiScanModelsBody);
const decodeCustomApiSettings = Schema.decodeUnknownOption(CustomApiSettings);

const JSON_HEADERS = { "cache-control": "no-store" } as const;

function jsonError(
  status: number,
  error: string,
  extra?: { readonly code?: string; readonly upstreamStatus?: number },
) {
  return HttpServerResponse.jsonUnsafe(
    {
      error,
      ...(extra?.code ? { code: extra.code } : {}),
      ...(extra?.upstreamStatus !== undefined ? { upstreamStatus: extra.upstreamStatus } : {}),
    },
    { status, headers: JSON_HEADERS },
  );
}

const resolveScanApiKey = Effect.fn("CustomApiScanRoute.resolveScanApiKey")(function* (input: {
  readonly body: CustomApiScanModelsBody;
  readonly requestedNormalizedUrl: string;
}) {
  const rawKey = input.body.apiKey;
  if (rawKey === undefined || rawKey === "") {
    return { ok: true as const, apiKey: "" };
  }

  const isRequestedSecretRef = isSecretReference(rawKey);
  if (!isRequestedSecretRef && rawKey !== SECRET_REDACTED) {
    return { ok: true as const, apiKey: rawKey.trim() };
  }

  // Reusing a stored secret reference or redacted credential is only allowed for the exact
  // saved Custom API instance and normalized Base URL that already owns it.
  const instanceId = input.body.instanceId;
  if (!instanceId) {
    return {
      ok: false as const,
      status: 400,
      code: isRequestedSecretRef ? "secret_reference_denied" : "missing_api_key",
      error: isRequestedSecretRef
        ? "A saved Custom API instanceId is required when scanning with a secret reference."
        : "Please enter an API key to scan models.",
    };
  }

  const settingsServiceOption = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  if (Option.isNone(settingsServiceOption)) {
    return {
      ok: false as const,
      status: isRequestedSecretRef ? 403 : 400,
      code: isRequestedSecretRef ? "secret_reference_denied" : "missing_api_key",
      error: isRequestedSecretRef
        ? "Saved Custom API settings are unavailable to verify this secret reference."
        : "Please re-enter the API key to scan models.",
    };
  }

  const settings = yield* settingsServiceOption.value.getSettings.pipe(
    Effect.orElseSucceed(() => undefined),
  );
  const savedInstance = settings?.providerInstances[instanceId];
  if (!savedInstance || savedInstance.driver !== "customApi") {
    return {
      ok: false as const,
      status: isRequestedSecretRef ? 403 : 400,
      code: isRequestedSecretRef ? "secret_reference_denied" : "missing_api_key",
      error: isRequestedSecretRef
        ? "Secret references can only be used with a saved Custom API instance."
        : "Saved Custom API instance was not found. Re-enter the API key.",
    };
  }

  const savedConfig = Option.getOrUndefined(decodeCustomApiSettings(savedInstance.config));
  if (!savedConfig) {
    return {
      ok: false as const,
      status: 400,
      code: isRequestedSecretRef ? "secret_reference_denied" : "missing_api_key",
      error: "Could not read saved Custom API settings. Re-enter the API key.",
    };
  }

  const savedUrl = resolveEffectiveCustomApiBaseUrl(savedConfig.protocol, savedConfig.baseUrl);
  const savedValidation = validateCustomApiBaseUrl(savedUrl);
  if (!savedValidation.ok || savedValidation.normalizedUrl !== input.requestedNormalizedUrl) {
    return {
      ok: false as const,
      status: isRequestedSecretRef ? 403 : 400,
      code: "base_url_changed",
      error: isRequestedSecretRef
        ? "Base URL does not match the saved Custom API instance for this secret reference."
        : "Endpoint Base URL changed. Re-enter the API key before scanning.",
    };
  }

  const storedKey = savedConfig.apiKey;
  if (isRequestedSecretRef) {
    if (
      !isSecretReference(storedKey) ||
      storedKey.provider !== rawKey.provider ||
      storedKey.reference !== rawKey.reference
    ) {
      return {
        ok: false as const,
        status: 403,
        code: "secret_reference_mismatch",
        error: "Secret reference does not match the saved credential for this Custom API instance.",
      };
    }
  }

  const secretResolverOption = yield* Effect.serviceOption(SecretResolver.SecretResolver);
  if (isSecretReference(storedKey)) {
    if (Option.isNone(secretResolverOption)) {
      return {
        ok: false as const,
        status: 400,
        code: "secret_unavailable",
        error: "Secret provider resolution is unavailable in this environment.",
      };
    }
    return yield* requireSettingsSecret(secretResolverOption.value, storedKey).pipe(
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
  }

  return { ok: true as const, apiKey: storedKey.trim() };
});

export function makeLayerCustomApiScanRoute(options?: {
  readonly fetchImpl?: typeof fetch | undefined;
  readonly dnsLookup?: CustomApiDnsLookup | undefined;
}) {
  return HttpRouter.add(
    "POST",
    CUSTOM_API_SCAN_MODELS_PATH,
    Effect.gen(function* () {
      yield* authenticateRawRouteWithScope(AuthOrchestrationOperateScope);

      const request = yield* HttpServerRequest.HttpServerRequest;
      const rawJson = yield* request.json.pipe(Effect.orElseSucceed(() => undefined));
      if (rawJson === undefined) {
        return jsonError(400, "Request body must be valid JSON.", { code: "invalid_json" });
      }

      const decoded = yield* decodeBody(rawJson).pipe(
        Effect.map((body) => ({ ok: true as const, body })),
        Effect.orElseSucceed(() => ({
          ok: false as const,
          error: "Invalid scan request. Provide a supported protocol and baseUrl.",
        })),
      );
      if (!decoded.ok) {
        return jsonError(400, decoded.error, { code: "invalid_body" });
      }

      const body = decoded.body;
      const effectiveBaseUrl = resolveEffectiveCustomApiBaseUrl(body.protocol, body.baseUrl);
      const urlValidation = validateCustomApiBaseUrl(effectiveBaseUrl);
      if (!urlValidation.ok) {
        return jsonError(400, urlValidation.error, { code: "invalid_url" });
      }

      const keyResolution = yield* resolveScanApiKey({
        body,
        requestedNormalizedUrl: urlValidation.normalizedUrl,
      });
      if (!keyResolution.ok) {
        return jsonError(keyResolution.status, keyResolution.error, { code: keyResolution.code });
      }

      const scanOutcome = yield* Effect.tryPromise({
        try: () =>
          scanCustomApiModels({
            protocol: body.protocol,
            baseUrl: urlValidation.normalizedUrl,
            apiKey: keyResolution.apiKey,
            fetchImpl: options?.fetchImpl,
            dnsLookup: options?.dnsLookup,
          }),
        catch: (cause) => toCustomApiClientError(cause, "Failed to scan models from API endpoint."),
      }).pipe(
        Effect.map((models) => ({ ok: true as const, models })),
        Effect.catch((cause) => Effect.succeed({ ok: false as const, cause })),
      );

      if (!scanOutcome.ok) {
        const cause = scanOutcome.cause;
        // Never forward upstream 401 as HTTP 401 so clients do not treat it as T3 session expiry.
        const httpStatus =
          cause.code === "invalid_url" ||
          cause.code === "ssrf_blocked" ||
          cause.code === "redirect_blocked"
            ? 400
            : cause.code === "timeout"
              ? 504
              : 502;
        return jsonError(httpStatus, cause.message, {
          code: cause.code,
          ...(cause.status !== undefined ? { upstreamStatus: cause.status } : {}),
        });
      }

      return HttpServerResponse.jsonUnsafe(
        {
          protocol: body.protocol,
          baseUrl: urlValidation.normalizedUrl,
          models: scanOutcome.models,
        },
        { status: 200, headers: JSON_HEADERS },
      );
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: () =>
          Effect.succeed(jsonError(401, "Authentication required.", { code: "unauthorized" })),
        EnvironmentScopeRequiredError: () =>
          Effect.succeed(
            jsonError(403, "Missing required orchestration:operate permission.", {
              code: "forbidden",
            }),
          ),
      }),
      Effect.orElseSucceed(() =>
        jsonError(500, "Unexpected error while scanning models.", { code: "internal_error" }),
      ),
    ),
  );
}

export const layerCustomApiScanRoute = makeLayerCustomApiScanRoute();
