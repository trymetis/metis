export const USER_LLM_PROVIDERS = ["deepseek", "openai", "anthropic", "openrouter"] as const;
export type UserLlmProvider = (typeof USER_LLM_PROVIDERS)[number];

export const USER_LLM_PROVIDER_INFO: Record<
  UserLlmProvider,
  { label: string; modelHint: string; keysUrl: string }
> = {
  deepseek: {
    label: "DeepSeek",
    modelHint: "deepseek-flash",
    keysUrl: "https://platform.deepseek.com/api_keys",
  },
  openai: {
    label: "OpenAI",
    modelHint: "A model name from your OpenAI account",
    keysUrl: "https://platform.openai.com/api-keys",
  },
  anthropic: {
    label: "Anthropic",
    modelHint: "A model name from your Anthropic account",
    keysUrl: "https://platform.claude.com/settings/keys",
  },
  openrouter: {
    label: "OpenRouter",
    modelHint: "provider/model, as OpenRouter lists it",
    keysUrl: "https://openrouter.ai/keys",
  },
};
