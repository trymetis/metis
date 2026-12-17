import "server-only";
import { createOpenAI } from "@ai-sdk/openai";

import type { OpenAILLMConfig } from "@/config/schema";

import type { LlmModels } from "../types";

export function createOpenAiDriver(cfg: OpenAILLMConfig): LlmModels {
  const provider = createOpenAI({ apiKey: cfg.apiKey });
  return {
    chat: provider.chat(cfg.chatModel),
    smartReply: provider.chat(cfg.smartReplyModel),
    classifier: provider.chat(cfg.classifierModel),
    summary: provider.chat(cfg.summaryModel),
  };
}
