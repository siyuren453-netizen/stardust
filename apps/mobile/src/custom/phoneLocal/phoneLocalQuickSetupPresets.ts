import {
  PHONE_LOCAL_ENV_ID,
  type PhoneLocalProviderProtocol,
  type ProviderInstanceConfig,
} from "@t3tools/contracts";

import { phoneControlText, type PhoneControlCopyKey } from "../phoneControl/phoneControlCopy";

export interface PhoneLocalQuickPreset {
  readonly id:
    | "deepseek"
    | "openai"
    | "claude"
    | "gemini"
    | "openrouter"
    | "ollama"
    | "custom-relay";
  readonly name: string;
  readonly copyKey: PhoneControlCopyKey;
  readonly protocol: PhoneLocalProviderProtocol;
  readonly baseUrl: string;
  readonly models: ReadonlyArray<string>;
  readonly requiresApiKey: boolean;
}

export const PHONE_LOCAL_QUICK_PRESETS: ReadonlyArray<PhoneLocalQuickPreset> = Object.freeze([
  {
    id: "deepseek",
    name: "DeepSeek",
    copyKey: "DeepSeek",
    protocol: "openai-compatible",
    baseUrl: "https://api.deepseek.com/v1",
    models: ["deepseek-v4-pro", "deepseek-flash"],
    requiresApiKey: true,
  },
  {
    id: "openai",
    name: "OpenAI",
    copyKey: "OpenAI",
    protocol: "openai-compatible",
    baseUrl: "https://api.openai.com/v1",
    models: ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6-luna"],
    requiresApiKey: true,
  },
  {
    id: "claude",
    name: "Anthropic",
    copyKey: "Anthropic",
    protocol: "anthropic-compatible",
    baseUrl: "https://api.anthropic.com",
    models: ["claude-sonnet-5-6", "claude-opus-5-6", "claude-sonnet-5-5", "claude-opus-5-5"],
    requiresApiKey: true,
  },
  {
    id: "gemini",
    name: "Gemini",
    copyKey: "Gemini",
    protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com",
    models: ["gemini-2.5-pro", "gemini-2.5-flash"],
    requiresApiKey: true,
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    copyKey: "OpenRouter",
    protocol: "openai-compatible",
    baseUrl: "https://openrouter.ai/api/v1",
    models: [
      "deepseek/deepseek-v4.1-flash",
      "anthropic/claude-sonnet-5.6",
      "anthropic/claude-opus-5.6",
    ],
    requiresApiKey: true,
  },
  {
    id: "ollama",
    name: "Ollama",
    copyKey: "Ollama",
    protocol: "ollama",
    baseUrl: "http://127.0.0.1:11434",
    models: [],
    requiresApiKey: false,
  },
  {
    id: "custom-relay",
    name: "",
    copyKey: "Custom Relay",
    protocol: "openai-compatible",
    baseUrl: "https://",
    models: [],
    requiresApiKey: true,
  },
]);

const NON_CHAT_MODEL_PATTERN =
  /(?:^|[-_/.:])(?:(?:text-)?embed(?:ding)?s?|tts|whisper|transcribe|moderation|dall-e|gpt-image|imagen|sora|veo|rerank(?:er)?|babbage|davinci|curie|ada|flux|stable-diffusion|sdxl)(?:[-_/.:\d]|$)/iu;

export function normalizeUniqueModelIds(models: ReadonlyArray<string>): ReadonlyArray<string> {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of models) {
    const cleaned = raw.trim();
    if (cleaned.length > 0 && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}

export function filterChatModelCandidates(models: ReadonlyArray<string>): ReadonlyArray<string> {
  return normalizeUniqueModelIds(models)
    .filter((modelId) => !NON_CHAT_MODEL_PATTERN.test(modelId))
    .sort((left, right) => left.localeCompare(right));
}

export interface ImportablePcProvider {
  readonly id: string;
  readonly sourceLabel: string;
  readonly name: string;
  readonly protocol: PhoneLocalProviderProtocol;
  readonly baseUrl: string;
  readonly models: ReadonlyArray<string>;
  readonly compatibilityNote?: string | undefined;
}

export interface PcEnvironmentProviderSource {
  readonly environmentId: string;
  readonly label: string;
  readonly connected?: boolean | undefined;
  readonly providerInstances?: Readonly<Record<string, unknown>> | null | undefined;
  readonly serverConfig?:
    | {
        readonly settings?:
          | {
              readonly providerInstances?:
                | Readonly<Record<string, ProviderInstanceConfig>>
                | null
                | undefined;
            }
          | null
          | undefined;
      }
    | null
    | undefined;
}

export type ProviderBaseUrlValidationResult =
  | { readonly ok: true; readonly normalizedUrl: string }
  | { readonly ok: false; readonly errorKey: PhoneControlCopyKey };

const CODEX_RESPONSES_NOTE_KEY: PhoneControlCopyKey =
  "This PC provider uses the Responses API. On-device direct mode connects via OpenAI-compatible chat; make sure your endpoint supports /chat/completions.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function collapseDuplicateVersionSegments(pathname: string): string {
  return pathname.replace(/(\/v\d+(?:alpha|beta)?)\1+(?=\/|$)/giu, "$1");
}

export function validateAndNormalizeProviderBaseUrl(
  protocol: PhoneLocalProviderProtocol,
  rawUrl: unknown,
): ProviderBaseUrlValidationResult {
  if (typeof rawUrl !== "string") {
    return { ok: false, errorKey: "Enter a full http:// or https:// Base URL first." };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, errorKey: "Enter a full http:// or https:// Base URL first." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, errorKey: "Enter a full http:// or https:// Base URL first." };
  }

  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    parsed.hostname.trim().length === 0
  ) {
    return { ok: false, errorKey: "Enter a full http:// or https:// Base URL first." };
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return { ok: false, errorKey: "Base URL cannot include embedded username or password." };
  }
  if (parsed.search.length > 0 || trimmed.includes("?")) {
    return { ok: false, errorKey: "Base URL cannot include query parameters (?...)." };
  }
  if (parsed.hash.length > 0 || trimmed.includes("#")) {
    return { ok: false, errorKey: "Base URL cannot include URL fragments (#...)." };
  }

  let pathname = collapseDuplicateVersionSegments(
    parsed.pathname.replace(/\/{2,}/gu, "/").replace(/\/+$/u, ""),
  );
  if (protocol === "openai-compatible") {
    pathname = pathname
      .replace(/\/(?:chat\/completions|completions|responses|models)$/iu, "")
      .replace(/\/+$/u, "");
  } else if (protocol === "anthropic-compatible") {
    pathname = pathname.replace(/\/(?:messages|models)$/iu, "").replace(/\/+$/u, "");
  } else if (protocol === "gemini") {
    pathname = pathname.replace(/\/models$/iu, "").replace(/\/+$/u, "");
  } else if (protocol === "ollama") {
    pathname = pathname
      .replace(
        /\/(?:api\/(?:chat|generate|tags|show)|api|v1\/(?:chat\/completions|models)|v1)$/iu,
        "",
      )
      .replace(/\/+$/u, "");
  }
  pathname = collapseDuplicateVersionSegments(pathname).replace(/\/+$/u, "");

  return {
    ok: true,
    normalizedUrl: `${parsed.origin}${pathname}`.replace(/\/+$/u, ""),
  };
}

export function isValidHttpBaseUrl(
  raw: string,
  protocol: PhoneLocalProviderProtocol = "openai-compatible",
): boolean {
  return validateAndNormalizeProviderBaseUrl(protocol, raw).ok;
}

export function normalizeImportBaseUrl(
  protocol: PhoneLocalProviderProtocol,
  raw: unknown,
): string | null {
  const validated = validateAndNormalizeProviderBaseUrl(protocol, raw);
  return validated.ok ? validated.normalizedUrl : null;
}

function readCustomApiProtocol(raw: unknown): PhoneLocalProviderProtocol {
  if (
    raw === "openai-compatible" ||
    raw === "anthropic-compatible" ||
    raw === "gemini" ||
    raw === "ollama"
  ) {
    return raw;
  }
  return "openai-compatible";
}

function readModelIds(...sources: ReadonlyArray<unknown>): ReadonlyArray<string> {
  const seen = new Set<string>();
  const models: string[] = [];
  for (const value of sources) {
    if (!Array.isArray(value)) continue;
    for (const item of value) {
      let candidate = "";
      if (typeof item === "string") {
        candidate = item.trim();
      } else if (isRecord(item)) {
        if (typeof item.slug === "string" && item.slug.trim()) candidate = item.slug.trim();
        else if (typeof item.id === "string" && item.id.trim()) candidate = item.id.trim();
        else if (typeof item.name === "string" && item.name.trim()) candidate = item.name.trim();
      }
      if (candidate && !seen.has(candidate)) {
        seen.add(candidate);
        models.push(candidate);
      }
    }
  }
  return models;
}

function resolveInstanceDisplayName(
  instanceId: string,
  rawDisplayName: unknown,
  fallbackDriver: string,
): string {
  if (typeof rawDisplayName === "string" && rawDisplayName.trim().length > 0) {
    return rawDisplayName.trim();
  }
  const trimmedId = instanceId.trim();
  return trimmedId.length > 0 ? trimmedId : fallbackDriver;
}

export function extractImportablePcProviders(
  environments: ReadonlyArray<PcEnvironmentProviderSource>,
  locale = "zh-CN",
): ReadonlyArray<ImportablePcProvider> {
  const seenKeys = new Set<string>();
  const results: ImportablePcProvider[] = [];

  for (const env of environments) {
    if (!env.environmentId || env.environmentId === PHONE_LOCAL_ENV_ID) continue;
    if (env.connected === false) continue;

    const instances = env.providerInstances ?? env.serverConfig?.settings?.providerInstances;
    if (!isRecord(instances)) continue;

    const sourceLabel = env.label.trim() || env.environmentId;

    for (const [instanceId, rawInstance] of Object.entries(instances)) {
      if (!isRecord(rawInstance)) continue;
      const driver = typeof rawInstance.driver === "string" ? rawInstance.driver : "";
      const config = isRecord(rawInstance.config) ? rawInstance.config : null;
      if (!config) continue;

      let protocol: PhoneLocalProviderProtocol | null = null;
      let rawBaseUrl: unknown = null;
      let models: ReadonlyArray<string> = [];
      let compatibilityNote: string | undefined;

      if (driver === "customApi") {
        protocol = readCustomApiProtocol(config.protocol);
        rawBaseUrl = config.baseUrl;
        models = readModelIds(config.models, config.customModels);
      } else if (driver === "claudeAgent") {
        protocol = "anthropic-compatible";
        rawBaseUrl = config.customApiBaseUrl;
        models = readModelIds(config.customModels, config.models);
      } else if (driver === "codex") {
        protocol = "openai-compatible";
        rawBaseUrl = config.customApiBaseUrl;
        models = readModelIds(config.customModels, config.models);
        const wireApi = typeof config.customApiWireApi === "string" ? config.customApiWireApi : "";
        const urlUsesResponses =
          typeof rawBaseUrl === "string" && /\/responses\/?$/iu.test(rawBaseUrl.trim());
        if (wireApi !== "chat" || urlUsesResponses) {
          compatibilityNote = phoneControlText(CODEX_RESPONSES_NOTE_KEY, undefined, locale);
        }
      } else {
        continue;
      }

      const normalizedBaseUrl = normalizeImportBaseUrl(protocol, rawBaseUrl);
      if (!normalizedBaseUrl) continue;

      const name = resolveInstanceDisplayName(instanceId, rawInstance.displayName, driver);
      const dedupeKey = `${protocol}|${normalizedBaseUrl.toLowerCase()}|${name.toLowerCase()}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      results.push({
        id: `${env.environmentId}:${instanceId}`,
        sourceLabel,
        name,
        protocol,
        baseUrl: normalizedBaseUrl,
        models,
        ...(compatibilityNote ? { compatibilityNote } : {}),
      });
    }
  }

  return results;
}
