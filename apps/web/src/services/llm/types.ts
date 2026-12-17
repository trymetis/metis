import type { LanguageModelV4 } from "@ai-sdk/provider";

export type LlmDriverKind = "openai" | "anthropic" | "openai-compatible" | "disabled";

export interface LlmModels {
  chat: LanguageModelV4;
  smartReply: LanguageModelV4;
  classifier: LanguageModelV4;
  summary: LanguageModelV4;
}

export interface LlmDriver extends LlmModels {
  provider: string;
  summaryVision: boolean;
  injectsSchema: boolean;
}
