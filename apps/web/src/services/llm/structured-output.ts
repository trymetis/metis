import type { LlmDriver } from "./types";

export function structuredOutput<S>(
  llm: Pick<LlmDriver, "injectsSchema">,
  schema: S,
): {
  schema: S;
  jsonPromptInjection?: true;
} {
  return llm.injectsSchema ? { schema, jsonPromptInjection: true } : { schema };
}
