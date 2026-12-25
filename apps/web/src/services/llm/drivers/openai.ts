import "server-only";
import { createModel, extendAdapter } from "@tanstack/ai";
import { createOpenaiChatCompletions } from "@tanstack/ai-openai";

import type { OpenAILLMConfig } from "@/config/schema";

import type { LlmDriver } from "../types";

export function createOpenAiDriver(cfg: OpenAILLMConfig): LlmDriver {
  const model = (name: string) =>
    extendAdapter(createOpenaiChatCompletions, [createModel(name, ["text", "image"])])(
      name,
      cfg.apiKey,
      { strictFallbackWarning: false },
    );
  return {
    chat: model(cfg.chatModel),
    smartReply: model(cfg.smartReplyModel),
    classifier: model(cfg.classifierModel),
    summary: model(cfg.summaryModel),
    outputLimit: (tokens) => ({ max_completion_tokens: tokens }),
  };
}
