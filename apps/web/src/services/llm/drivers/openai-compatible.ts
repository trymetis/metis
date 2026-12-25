import "server-only";
import { openaiCompatibleText } from "@tanstack/ai-openai/compatible";

import type { OpenAICompatibleLLMConfig } from "@/config/schema";

import type { LlmDriver } from "../types";

const KEYLESS_PLACEHOLDER = "metis-keyless";

export function createOpenAiCompatibleDriver(cfg: OpenAICompatibleLLMConfig): LlmDriver {
  const model = (name: string) =>
    openaiCompatibleText(name, {
      name: cfg.name ?? "openai-compatible",
      baseURL: cfg.baseUrl,
      apiKey: cfg.apiKey || KEYLESS_PLACEHOLDER,
      ...(cfg.apiKey ? {} : { defaultHeaders: { Authorization: null } }),
      strictFallbackWarning: false,
    });
  return {
    chat: model(cfg.chatModel),
    smartReply: model(cfg.smartReplyModel),
    classifier: model(cfg.classifierModel),
    summary: model(cfg.summaryModel),
    outputLimit: (tokens) => ({ max_tokens: tokens }),
  };
}
