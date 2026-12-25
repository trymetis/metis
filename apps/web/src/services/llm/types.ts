import type { AnyTextAdapter } from "@tanstack/ai";

export type LlmDriverKind = "openai" | "anthropic" | "openai-compatible" | "disabled";

export interface LlmDriver {
  chat: AnyTextAdapter;
  smartReply: AnyTextAdapter;
  classifier: AnyTextAdapter;
  summary: AnyTextAdapter;
  outputLimit: (tokens: number) => Record<string, number>;
}
