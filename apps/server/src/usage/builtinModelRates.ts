interface BuiltinLiteLlmRateEntry {
  readonly input_cost_per_token: number;
  readonly output_cost_per_token: number;
  readonly cache_read_input_token_cost?: number;
  readonly cache_creation_input_token_cost?: number;
  readonly cache_creation_input_token_cost_above_1hr?: number;
  readonly input_cost_per_token_priority?: number;
  readonly output_cost_per_token_priority?: number;
  readonly cache_read_input_token_cost_priority?: number;
  readonly cache_creation_input_token_cost_priority?: number;
  readonly input_cost_per_token_ultrafast?: number;
  readonly output_cost_per_token_ultrafast?: number;
  readonly cache_read_input_token_cost_ultrafast?: number;
  readonly cache_creation_input_token_cost_ultrafast?: number;
  readonly input_cost_per_token_above_100k_tokens?: number;
  readonly output_cost_per_token_above_100k_tokens?: number;
  readonly cache_read_input_token_cost_above_100k_tokens?: number;
  readonly cache_creation_input_token_cost_above_100k_tokens?: number;
  readonly cache_creation_input_token_cost_above_1hr_above_100k_tokens?: number;
  readonly cache_creation_input_token_cost_above_1hr_above_272k_tokens?: number;
  readonly input_cost_per_token_above_272k_tokens?: number;
  readonly output_cost_per_token_above_272k_tokens?: number;
  readonly cache_read_input_token_cost_above_272k_tokens?: number;
  readonly cache_creation_input_token_cost_above_272k_tokens?: number;
  readonly input_cost_per_token_above_272k_tokens_priority?: number;
  readonly output_cost_per_token_above_272k_tokens_priority?: number;
  readonly cache_read_input_token_cost_above_272k_tokens_priority?: number;
  readonly cache_creation_input_token_cost_above_272k_tokens_priority?: number;
  readonly input_cost_per_token_above_272k_tokens_ultrafast?: number;
  readonly output_cost_per_token_above_272k_tokens_ultrafast?: number;
  readonly cache_read_input_token_cost_above_272k_tokens_ultrafast?: number;
  readonly cache_creation_input_token_cost_above_272k_tokens_ultrafast?: number;
  readonly provider_specific_entry?: {
    readonly fast?: number;
  };
}

export const BUILTIN_FALLBACK_RATE_DOCUMENT: Readonly<Record<string, BuiltinLiteLlmRateEntry>> = {
  "claude-opus-5-5": {
    input_cost_per_token: 4e-6,
    output_cost_per_token: 2e-5,
    cache_read_input_token_cost: 2e-7,
    cache_creation_input_token_cost: 5e-6,
    cache_creation_input_token_cost_above_1hr: 8e-6,
    provider_specific_entry: { fast: 2 },
  },
  "claude-sonnet-5-5": {
    input_cost_per_token: 2e-6,
    output_cost_per_token: 1e-5,
    cache_read_input_token_cost: 1e-7,
    cache_creation_input_token_cost: 2.5e-6,
    cache_creation_input_token_cost_above_1hr: 4e-6,
  },
  "claude-sonnet-5": {
    input_cost_per_token: 2e-6,
    output_cost_per_token: 1e-5,
    cache_read_input_token_cost: 2e-7,
    cache_creation_input_token_cost: 2.5e-6,
    cache_creation_input_token_cost_above_1hr: 4e-6,
  },
  "claude-haiku-5-5": {
    input_cost_per_token: 1e-7,
    output_cost_per_token: 5e-7,
    cache_read_input_token_cost: 1e-8,
    cache_creation_input_token_cost: 1.25e-7,
    cache_creation_input_token_cost_above_1hr: 2e-7,
    input_cost_per_token_above_100k_tokens: 5e-7,
    output_cost_per_token_above_100k_tokens: 2.5e-6,
    cache_read_input_token_cost_above_100k_tokens: 5e-8,
    cache_creation_input_token_cost_above_100k_tokens: 6.25e-7,
    cache_creation_input_token_cost_above_1hr_above_100k_tokens: 1e-6,
  },
  "claude-fable-5-1": {
    input_cost_per_token: 1e-5,
    output_cost_per_token: 5e-5,
    cache_read_input_token_cost: 2.5e-7,
    cache_creation_input_token_cost: 1.25e-5,
    cache_creation_input_token_cost_above_1hr: 2e-5,
  },
  "claude-fable-5-2": {
    input_cost_per_token: 8e-6,
    output_cost_per_token: 4e-5,
    cache_read_input_token_cost: 2e-7,
    cache_creation_input_token_cost: 1e-5,
    cache_creation_input_token_cost_above_1hr: 1.6e-5,
    provider_specific_entry: { fast: 2 },
  },
  "claude-opus-4-8": {
    input_cost_per_token: 5e-6,
    output_cost_per_token: 2.5e-5,
    cache_read_input_token_cost: 5e-7,
    cache_creation_input_token_cost: 6.25e-6,
    cache_creation_input_token_cost_above_1hr: 1e-5,
  },
  "gpt-6.2-astra": {
    input_cost_per_token: 8e-6,
    output_cost_per_token: 4e-5,
    cache_read_input_token_cost: 4e-7,
    cache_creation_input_token_cost: 1e-5,
    input_cost_per_token_priority: 1.6e-5,
    output_cost_per_token_priority: 8e-5,
    cache_read_input_token_cost_priority: 8e-7,
    cache_creation_input_token_cost_priority: 2e-5,
    input_cost_per_token_ultrafast: 2.4e-5,
    output_cost_per_token_ultrafast: 1.2e-4,
    cache_read_input_token_cost_ultrafast: 1.2e-6,
    cache_creation_input_token_cost_ultrafast: 3e-5,
    input_cost_per_token_above_272k_tokens: 1.6e-5,
    output_cost_per_token_above_272k_tokens: 6e-5,
    cache_read_input_token_cost_above_272k_tokens: 8e-7,
    cache_creation_input_token_cost_above_272k_tokens: 2e-5,
    input_cost_per_token_above_272k_tokens_priority: 3.2e-5,
    output_cost_per_token_above_272k_tokens_priority: 1.2e-4,
    cache_read_input_token_cost_above_272k_tokens_priority: 1.6e-6,
    cache_creation_input_token_cost_above_272k_tokens_priority: 4e-5,
    input_cost_per_token_above_272k_tokens_ultrafast: 4.8e-5,
    output_cost_per_token_above_272k_tokens_ultrafast: 1.8e-4,
    cache_read_input_token_cost_above_272k_tokens_ultrafast: 2.4e-6,
    cache_creation_input_token_cost_above_272k_tokens_ultrafast: 6e-5,
  },
  // https://developers.openai.com/api/docs/models/gpt-6.3-astra
  "gpt-6.3-astra": {
    input_cost_per_token: 8e-6,
    output_cost_per_token: 4e-5,
    cache_read_input_token_cost: 4e-7,
    cache_creation_input_token_cost: 1e-5,
    cache_creation_input_token_cost_above_1hr: 2e-5,
    provider_specific_entry: { fast: 2 },
    input_cost_per_token_above_272k_tokens: 1.6e-5,
    output_cost_per_token_above_272k_tokens: 6e-5,
    cache_read_input_token_cost_above_272k_tokens: 8e-7,
    cache_creation_input_token_cost_above_272k_tokens: 2e-5,
    cache_creation_input_token_cost_above_1hr_above_272k_tokens: 4e-5,
  },
  "gpt-6.2-sol": {
    input_cost_per_token: 2e-6,
    output_cost_per_token: 1e-5,
    cache_read_input_token_cost: 1e-7,
    cache_creation_input_token_cost: 2.5e-6,
    input_cost_per_token_priority: 4e-6,
    output_cost_per_token_priority: 2e-5,
    cache_read_input_token_cost_priority: 2e-7,
    cache_creation_input_token_cost_priority: 5e-6,
    input_cost_per_token_ultrafast: 6e-6,
    output_cost_per_token_ultrafast: 3e-5,
    cache_read_input_token_cost_ultrafast: 3e-7,
    cache_creation_input_token_cost_ultrafast: 7.5e-6,
    input_cost_per_token_above_272k_tokens: 4e-6,
    output_cost_per_token_above_272k_tokens: 1.5e-5,
    cache_read_input_token_cost_above_272k_tokens: 2e-7,
    cache_creation_input_token_cost_above_272k_tokens: 5e-6,
    input_cost_per_token_above_272k_tokens_priority: 8e-6,
    output_cost_per_token_above_272k_tokens_priority: 3e-5,
    cache_read_input_token_cost_above_272k_tokens_priority: 4e-7,
    cache_creation_input_token_cost_above_272k_tokens_priority: 1e-5,
    input_cost_per_token_above_272k_tokens_ultrafast: 1.2e-5,
    output_cost_per_token_above_272k_tokens_ultrafast: 4.5e-5,
    cache_read_input_token_cost_above_272k_tokens_ultrafast: 6e-7,
    cache_creation_input_token_cost_above_272k_tokens_ultrafast: 1.5e-5,
  },
  "gpt-6.1-sol": {
    input_cost_per_token: 2e-6,
    output_cost_per_token: 1e-5,
    cache_read_input_token_cost: 1e-7,
    cache_creation_input_token_cost: 2.5e-6,
    input_cost_per_token_priority: 4e-6,
    output_cost_per_token_priority: 2e-5,
    cache_read_input_token_cost_priority: 2e-7,
    cache_creation_input_token_cost_priority: 5e-6,
    input_cost_per_token_ultrafast: 1.2e-5,
    output_cost_per_token_ultrafast: 6e-5,
    cache_read_input_token_cost_ultrafast: 6e-7,
    cache_creation_input_token_cost_ultrafast: 1.5e-5,
    input_cost_per_token_above_272k_tokens: 4e-6,
    output_cost_per_token_above_272k_tokens: 1.5e-5,
    cache_read_input_token_cost_above_272k_tokens: 2e-7,
    cache_creation_input_token_cost_above_272k_tokens: 5e-6,
    input_cost_per_token_above_272k_tokens_priority: 8e-6,
    output_cost_per_token_above_272k_tokens_priority: 3e-5,
    cache_read_input_token_cost_above_272k_tokens_priority: 4e-7,
    cache_creation_input_token_cost_above_272k_tokens_priority: 1e-5,
    input_cost_per_token_above_272k_tokens_ultrafast: 2.4e-5,
    output_cost_per_token_above_272k_tokens_ultrafast: 9e-5,
    cache_read_input_token_cost_above_272k_tokens_ultrafast: 1.2e-6,
    cache_creation_input_token_cost_above_272k_tokens_ultrafast: 3e-5,
  },
  "gpt-6.1-terra": {
    input_cost_per_token: 1e-6,
    output_cost_per_token: 5e-6,
    cache_read_input_token_cost: 5e-8,
    cache_creation_input_token_cost: 1.25e-6,
    input_cost_per_token_priority: 2e-6,
    output_cost_per_token_priority: 1e-5,
    cache_read_input_token_cost_priority: 1e-7,
    cache_creation_input_token_cost_priority: 2.5e-6,
    input_cost_per_token_above_272k_tokens: 2e-6,
    output_cost_per_token_above_272k_tokens: 7.5e-6,
    cache_read_input_token_cost_above_272k_tokens: 1e-7,
    cache_creation_input_token_cost_above_272k_tokens: 2.5e-6,
    input_cost_per_token_above_272k_tokens_priority: 4e-6,
    output_cost_per_token_above_272k_tokens_priority: 1.5e-5,
    cache_read_input_token_cost_above_272k_tokens_priority: 2e-7,
    cache_creation_input_token_cost_above_272k_tokens_priority: 5e-6,
  },
  "gpt-6-astra": {
    input_cost_per_token: 1e-5,
    output_cost_per_token: 5e-5,
    cache_read_input_token_cost: 1e-6,
    cache_creation_input_token_cost: 1.25e-5,
    input_cost_per_token_priority: 2e-5,
    output_cost_per_token_priority: 1e-4,
    cache_read_input_token_cost_priority: 2e-6,
    cache_creation_input_token_cost_priority: 2.5e-5,
    input_cost_per_token_ultrafast: 6e-5,
    output_cost_per_token_ultrafast: 3e-4,
    cache_read_input_token_cost_ultrafast: 6e-6,
    cache_creation_input_token_cost_ultrafast: 7.5e-5,
    input_cost_per_token_above_272k_tokens: 2e-5,
    output_cost_per_token_above_272k_tokens: 7.5e-5,
    cache_read_input_token_cost_above_272k_tokens: 2e-6,
    cache_creation_input_token_cost_above_272k_tokens: 2.5e-5,
    input_cost_per_token_above_272k_tokens_priority: 4e-5,
    output_cost_per_token_above_272k_tokens_priority: 1.5e-4,
    cache_read_input_token_cost_above_272k_tokens_priority: 4e-6,
    cache_creation_input_token_cost_above_272k_tokens_priority: 5e-5,
    input_cost_per_token_above_272k_tokens_ultrafast: 1.2e-4,
    output_cost_per_token_above_272k_tokens_ultrafast: 4.5e-4,
    cache_read_input_token_cost_above_272k_tokens_ultrafast: 1.2e-5,
    cache_creation_input_token_cost_above_272k_tokens_ultrafast: 1.5e-4,
  },
  "gpt-6-luna": {
    input_cost_per_token: 1e-7,
    output_cost_per_token: 5e-7,
    cache_read_input_token_cost: 1e-8,
    cache_creation_input_token_cost: 1.25e-7,
    input_cost_per_token_priority: 2e-7,
    output_cost_per_token_priority: 1e-6,
    cache_read_input_token_cost_priority: 2e-8,
    cache_creation_input_token_cost_priority: 2.5e-7,
    input_cost_per_token_above_272k_tokens: 2e-7,
    output_cost_per_token_above_272k_tokens: 7.5e-7,
    cache_read_input_token_cost_above_272k_tokens: 2e-8,
    cache_creation_input_token_cost_above_272k_tokens: 2.5e-7,
    input_cost_per_token_above_272k_tokens_priority: 4e-7,
    output_cost_per_token_above_272k_tokens_priority: 1.5e-6,
    cache_read_input_token_cost_above_272k_tokens_priority: 4e-8,
    cache_creation_input_token_cost_above_272k_tokens_priority: 5e-7,
  },
  "gpt-5.6-luna": {
    input_cost_per_token: 2e-7,
    output_cost_per_token: 1.2e-6,
    cache_read_input_token_cost: 2e-8,
    cache_creation_input_token_cost: 2.5e-7,
    input_cost_per_token_priority: 4e-7,
    output_cost_per_token_priority: 2.4e-6,
    cache_read_input_token_cost_priority: 4e-8,
    cache_creation_input_token_cost_priority: 5e-7,
    input_cost_per_token_above_272k_tokens: 4e-7,
    output_cost_per_token_above_272k_tokens: 1.8e-6,
    cache_read_input_token_cost_above_272k_tokens: 4e-8,
    cache_creation_input_token_cost_above_272k_tokens: 5e-7,
    input_cost_per_token_above_272k_tokens_priority: 8e-7,
    output_cost_per_token_above_272k_tokens_priority: 3.6e-6,
    cache_read_input_token_cost_above_272k_tokens_priority: 8e-8,
    cache_creation_input_token_cost_above_272k_tokens_priority: 1e-6,
  },
  "gemini/gemini-4-neon": {
    input_cost_per_token: 3e-6,
    output_cost_per_token: 1.5e-5,
    cache_read_input_token_cost: 1.5e-7,
    input_cost_per_token_priority: 5.4e-6,
    output_cost_per_token_priority: 2.7e-5,
    cache_read_input_token_cost_priority: 2.7e-7,
  },
  "gemini/gemini-4-carbon": {
    input_cost_per_token: 4e-6,
    output_cost_per_token: 2e-5,
    cache_read_input_token_cost: 2e-7,
    input_cost_per_token_priority: 7.2e-6,
    output_cost_per_token_priority: 3.6e-5,
    cache_read_input_token_cost_priority: 3.6e-7,
  },
  "gemini/gemini-4-hydrogen": {
    input_cost_per_token: 1.5e-6,
    output_cost_per_token: 7.5e-6,
    cache_read_input_token_cost: 7.5e-8,
    input_cost_per_token_priority: 2.7e-6,
    output_cost_per_token_priority: 1.35e-5,
    cache_read_input_token_cost_priority: 1.35e-7,
  },
  "deepseek/deepseek-v4-pro": {
    input_cost_per_token: 1.32e-6,
    output_cost_per_token: 3.96e-6,
    cache_read_input_token_cost: 4.4e-8,
    cache_creation_input_token_cost: 0,
  },
  "deepseek/deepseek-v4.1-flash": {
    input_cost_per_token: 3e-7,
    output_cost_per_token: 1.2e-6,
    cache_read_input_token_cost: 6e-9,
  },
  "moonshot/kimi-k3.1-pro": {
    input_cost_per_token: 2e-6,
    output_cost_per_token: 1e-5,
    cache_read_input_token_cost: 2e-7,
    cache_creation_input_token_cost: 2e-6,
    cache_creation_input_token_cost_above_1hr: 4e-6,
  },
  "volcengine/doubao-seed-2-1-pro-260915": {
    input_cost_per_token: 8.625e-7,
    output_cost_per_token: 4.3125e-6,
    cache_read_input_token_cost: 1.725e-7,
  },
};
