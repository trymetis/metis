import "server-only";
import { sectionCached } from "@/config/runtime";
import type { LlmConfig } from "@/config/schema";

import { createAnthropicDriver } from "./drivers/anthropic";
import { createDisabledDriver } from "./drivers/disabled";
import { createOpenAiDriver } from "./drivers/openai";
import { createOpenAiCompatibleDriver } from "./drivers/openai-compatible";
import type { LlmDriver, LlmModels } from "./types";

function buildModels(cfg: LlmConfig): LlmModels {
  switch (cfg.driver) {
    case "openai":
      return createOpenAiDriver(cfg);
    case "anthropic":
      return createAnthropicDriver(cfg);
    case "openai-compatible":
      return createOpenAiCompatibleDriver(cfg);
    case "disabled":
      return createDisabledDriver();
  }
}

export function buildDriver(cfg: LlmConfig, provider: string = cfg.driver): LlmDriver {
  return {
    ...buildModels(cfg),
    provider,
    summaryVision: cfg.driver !== "disabled" && cfg.summaryVision,
    injectsSchema: cfg.driver === "openai-compatible" && !cfg.structuredOutputs,
  };
}

export const getInstanceLlm: () => LlmDriver = sectionCached(["llm"], (cfg) =>
  buildDriver(cfg.llm),
);
