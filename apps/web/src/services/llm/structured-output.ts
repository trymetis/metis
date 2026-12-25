import "server-only";
import { getInstanceConfig } from "@/config/runtime";

export function takesJsonSchema(): boolean {
  const { llm } = getInstanceConfig();
  return llm.driver !== "openai-compatible" || llm.structuredOutputs;
}
