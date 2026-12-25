import "server-only";
import { createOpenaiDecider } from "@tanstack/ai-openai";

import type { OpenAIDecisionConfig } from "@/config/schema";

import type { DecisionDriver } from "../types";

export function createOpenAiDecisionDriver(cfg: OpenAIDecisionConfig): DecisionDriver {
  return {
    kind: "openai",
    adapter: createOpenaiDecider(cfg.model, cfg.apiKey, { maxRetries: 0 }),
  };
}
