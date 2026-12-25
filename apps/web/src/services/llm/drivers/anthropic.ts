import "server-only";
import { createModel, extendAdapter } from "@tanstack/ai";
import { createAnthropicChat } from "@tanstack/ai-anthropic";

import type { AnthropicLLMConfig } from "@/config/schema";

import type { LlmDriver } from "../types";

export function createAnthropicDriver(cfg: AnthropicLLMConfig): LlmDriver {
  const model = (name: string) =>
    extendAdapter(createAnthropicChat, [createModel(name, ["text", "image"])])(name, cfg.apiKey);
  return {
    chat: model(cfg.chatModel),
    smartReply: model(cfg.smartReplyModel),
    classifier: model(cfg.classifierModel),
    summary: model(cfg.summaryModel),
    outputLimit: (tokens) => ({ max_tokens: tokens }),
  };
}
