import type { CodexSettings } from "@t3tools/contracts";

const API_KEY_ENV = "T3_CODEX_CUSTOM_API_KEY";
const CUSTOM_PROVIDER = "t3_custom_api";

export function normalizeCodexCustomApiBaseUrl(raw: string): string {
  const input = raw.trim();
  const invalidUrl = () =>
    new Error(
      "Codex Custom API requires an HTTP(S) base URL without credentials, query, or fragment.",
    );
  if (!/^https?:\/\//i.test(input) || /[?#]/.test(input)) throw invalidUrl();
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw invalidUrl();
  }
  if (url.username || url.password) throw invalidUrl();
  const path = url.pathname
    .replace(/\/+$/, "")
    .replace(/\/(?:chat\/completions|responses|models)$/i, "")
    .replace(/\/+$/, "");
  return `${url.origin}${path || "/v1"}`;
}

export function usesCodexCustomApi(config: CodexSettings): boolean {
  return config.setupMode !== "managed" && config.customApiBaseUrl.trim() !== "";
}

/** The provider registry resolves settings secret references before building the driver. */
export function applyCodexCustomApiRuntime(
  config: CodexSettings,
  launchArgs: string,
  environment: NodeJS.ProcessEnv,
) {
  if (!usesCodexCustomApi(config)) return { launchArgs, environment };

  const baseUrl = normalizeCodexCustomApiBaseUrl(config.customApiBaseUrl);
  const apiKey = config.customApiKey;
  if (typeof apiKey !== "string") throw new Error("Codex Custom API key was not resolved.");

  const childEnv = { ...environment };
  for (const key of Object.keys(childEnv)) {
    // Windows environment variable names are case-insensitive.
    if (["OPENAI_API_KEY", "OPENAI_BASE_URL", API_KEY_ENV].includes(key.toUpperCase())) {
      delete childEnv[key];
    }
  }
  if (apiKey.trim()) childEnv[API_KEY_ENV] = apiKey;

  const overrides = [
    `model_provider="${CUSTOM_PROVIDER}"`,
    `model_providers.${CUSTOM_PROVIDER}={name="Custom API",base_url=${JSON.stringify(baseUrl)},model_catalog_url=${JSON.stringify(`${baseUrl}/models`)},wire_api=${JSON.stringify(config.customApiWireApi)},env_key="${API_KEY_ENV}",requires_openai_auth=false,supports_websockets=false}`,
    "features.api_key_model_discovery=true",
  ].map((value) => `-c ${JSON.stringify(value)}`);
  return {
    launchArgs: [launchArgs, ...overrides].filter(Boolean).join(" "),
    environment: childEnv,
  };
}
