import "server-only";
import { BaseEvaluateAdapter } from "@tanstack/ai/adapters";

import type { DecisionDriver } from "../types";

class DisabledEvaluateAdapter extends BaseEvaluateAdapter {
  readonly name = "disabled";
  override evaluate(): never {
    throw new Error(
      "Decision models are disabled (the decision driver is disabled) — this call should have been gated before reaching the model",
    );
  }
}

export function createDisabledDecisionDriver(): DecisionDriver {
  return { kind: "disabled", adapter: new DisabledEvaluateAdapter({}, "disabled-decision") };
}
