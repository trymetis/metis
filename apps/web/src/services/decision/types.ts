import type { AnyEvaluateAdapter } from "@tanstack/ai";

export type DecisionDriverKind = "systemone" | "openai" | "disabled";

export interface DecisionDriver {
  kind: DecisionDriverKind;
  adapter: AnyEvaluateAdapter;
}
