import type { PhoneLocalProviderProtocol } from "@t3tools/contracts";

export type ReasoningParamTier = 0 | 1 | 2;

export const DEFAULT_ANTHROPIC_MAX_TOKENS = 8_192;
const ANTHROPIC_ADAPTIVE_MAX_TOKENS = 16_384;
const ANTHROPIC_LEGACY_MIN_MAX_TOKENS = 8_192;
const ANTHROPIC_LEGACY_MAX_TOKENS_CAP = 32_768;

const ENABLED_EFFORTS = new Set(["minimal", "low", "medium", "high", "xhigh", "max"]);

const OPENAI_EFFORT_MAP: Readonly<Record<string, string>> = {
  off: "none",
  minimal: "minimal",
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "high",
  max: "high",
};

const ANTHROPIC_ADAPTIVE_EFFORT_MAP: Readonly<Record<string, "low" | "medium" | "high" | "max">> = {
  minimal: "low",
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "max",
  max: "max",
};

const ANTHROPIC_LEGACY_BUDGET_MAP: Readonly<Record<string, number>> = {
  minimal: 1_024,
  low: 2_048,
  medium: 8_192,
  high: 16_384,
  xhigh: 24_576,
  max: 24_576,
};

const GEMINI_THINKING_LEVEL_MAP: Readonly<Record<string, "MINIMAL" | "LOW" | "MEDIUM" | "HIGH">> = {
  off: "MINIMAL",
  minimal: "MINIMAL",
  low: "LOW",
  medium: "MEDIUM",
  high: "HIGH",
  xhigh: "HIGH",
  max: "HIGH",
};

const GEMINI_LEGACY_BUDGET_MAP: Readonly<Record<string, number>> = {
  off: 0,
  minimal: 1_024,
  low: 2_048,
  medium: 8_192,
  high: 16_384,
  xhigh: 24_576,
  max: 24_576,
};

export interface ReasoningPayloadFields {
  readonly extraBody: Record<string, unknown>;
  readonly anthropicMaxTokens?: number | undefined;
  readonly hasReasoningParam: boolean;
  readonly nextFallbackTier: ReasoningParamTier | null;
}

export function normalizeReasoningEffort(effort: string | undefined): string | undefined {
  const trimmed = effort?.trim().toLowerCase();
  return trimmed && trimmed !== "default" ? trimmed : undefined;
}

function isDeepSeekEndpoint(baseUrl: string, model: string): boolean {
  return /deepseek/iu.test(baseUrl) || /deepseek/iu.test(model);
}

export function buildReasoningPayloadFields(input: {
  readonly protocol: PhoneLocalProviderProtocol;
  readonly baseUrl: string;
  readonly model: string;
  readonly normalizedEffort: string | undefined;
  readonly tier: ReasoningParamTier;
}): ReasoningPayloadFields {
  const { protocol, baseUrl, model, normalizedEffort, tier } = input;
  if (!normalizedEffort || tier === 2) {
    return {
      extraBody: {},
      ...(protocol === "anthropic-compatible"
        ? { anthropicMaxTokens: DEFAULT_ANTHROPIC_MAX_TOKENS }
        : {}),
      hasReasoningParam: false,
      nextFallbackTier: null,
    };
  }

  switch (protocol) {
    case "openai-compatible": {
      if (isDeepSeekEndpoint(baseUrl, model)) {
        if (tier === 0) {
          const thinking =
            normalizedEffort === "off"
              ? { type: "disabled" }
              : ENABLED_EFFORTS.has(normalizedEffort)
                ? { type: "enabled" }
                : undefined;
          if (thinking) {
            return {
              extraBody: { thinking },
              hasReasoningParam: true,
              nextFallbackTier: 2,
            };
          }
        }
        return { extraBody: {}, hasReasoningParam: false, nextFallbackTier: null };
      }

      if (tier === 0) {
        const mapped = OPENAI_EFFORT_MAP[normalizedEffort];
        if (!mapped) {
          return { extraBody: {}, hasReasoningParam: false, nextFallbackTier: null };
        }
        const canDegradeToLow = normalizedEffort === "off" || normalizedEffort === "minimal";
        return {
          extraBody: { reasoning_effort: mapped },
          hasReasoningParam: true,
          nextFallbackTier: canDegradeToLow ? 1 : 2,
        };
      }

      // Tier 1 for older OpenAI reasoning models that reject "none" / "minimal": fall back to "low".
      if (normalizedEffort === "off" || normalizedEffort === "minimal") {
        return {
          extraBody: { reasoning_effort: "low" },
          hasReasoningParam: true,
          nextFallbackTier: 2,
        };
      }
      return { extraBody: {}, hasReasoningParam: false, nextFallbackTier: null };
    }

    case "anthropic-compatible": {
      if (normalizedEffort === "off") {
        if (tier === 0) {
          return {
            extraBody: { thinking: { type: "disabled" } },
            anthropicMaxTokens: DEFAULT_ANTHROPIC_MAX_TOKENS,
            hasReasoningParam: true,
            nextFallbackTier: 2,
          };
        }
        return {
          extraBody: {},
          anthropicMaxTokens: DEFAULT_ANTHROPIC_MAX_TOKENS,
          hasReasoningParam: false,
          nextFallbackTier: null,
        };
      }

      if (tier === 0) {
        const adaptiveEffort = ANTHROPIC_ADAPTIVE_EFFORT_MAP[normalizedEffort];
        if (adaptiveEffort) {
          return {
            extraBody: {
              thinking: { type: "adaptive" },
              output_config: { effort: adaptiveEffort },
            },
            anthropicMaxTokens: ANTHROPIC_ADAPTIVE_MAX_TOKENS,
            hasReasoningParam: true,
            nextFallbackTier: 1,
          };
        }
      }

      const budget = ANTHROPIC_LEGACY_BUDGET_MAP[normalizedEffort];
      if (budget !== undefined) {
        const maxTokens = Math.min(
          ANTHROPIC_LEGACY_MAX_TOKENS_CAP,
          Math.max(ANTHROPIC_LEGACY_MIN_MAX_TOKENS, budget + 4_096),
        );
        return {
          extraBody: { thinking: { type: "enabled", budget_tokens: budget } },
          anthropicMaxTokens: maxTokens,
          hasReasoningParam: true,
          nextFallbackTier: 2,
        };
      }

      return {
        extraBody: {},
        anthropicMaxTokens: DEFAULT_ANTHROPIC_MAX_TOKENS,
        hasReasoningParam: false,
        nextFallbackTier: null,
      };
    }

    case "gemini": {
      if (tier === 0) {
        const thinkingLevel = GEMINI_THINKING_LEVEL_MAP[normalizedEffort];
        if (thinkingLevel) {
          return {
            extraBody: {
              generationConfig: {
                thinkingConfig: { thinkingLevel },
              },
            },
            hasReasoningParam: true,
            nextFallbackTier: 1,
          };
        }
      }

      const thinkingBudget = GEMINI_LEGACY_BUDGET_MAP[normalizedEffort];
      if (thinkingBudget !== undefined) {
        return {
          extraBody: {
            generationConfig: {
              thinkingConfig: { thinkingBudget },
            },
          },
          hasReasoningParam: true,
          nextFallbackTier: 2,
        };
      }

      return { extraBody: {}, hasReasoningParam: false, nextFallbackTier: null };
    }

    case "ollama": {
      if (tier === 0) {
        const think =
          normalizedEffort === "off"
            ? false
            : ENABLED_EFFORTS.has(normalizedEffort)
              ? true
              : undefined;
        if (think !== undefined) {
          return {
            extraBody: { think },
            hasReasoningParam: true,
            nextFallbackTier: 2,
          };
        }
      }
      return { extraBody: {}, hasReasoningParam: false, nextFallbackTier: null };
    }
  }
}
