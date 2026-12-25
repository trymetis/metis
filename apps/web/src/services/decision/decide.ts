import "server-only";
import { EVALUATE_REFUSAL_CODE, isEvaluateError } from "@tanstack/ai";

import { statusOf } from "@/lib/errors/provider-error";

import { getDecision } from "./registry";

export function decisionUsageProvider(): string {
  return `decision:${getDecision().kind}`;
}

export function isDecisionRefusal(err: unknown): boolean {
  return isEvaluateError(err) && err.code === EVALUATE_REFUSAL_CODE;
}

export function decisionConfigProblem(err: unknown): string | null {
  const status = statusOf(err);
  return status === 401 || status === 403
    ? `the decision provider rejected the API key (${status})`
    : null;
}

export interface DecisionOption<KEY extends string> {
  key: KEY;
  name: string;
  description?: string | null;
}

export interface NeutralOptions<KEY extends string> {
  options: Record<string, string>;
  keyOf: Map<string, KEY>;
}

export function neutralOptions<KEY extends string>(
  choices: readonly DecisionOption<KEY>[],
  prefix = "o",
): NeutralOptions<KEY> {
  const options: Record<string, string> = {};
  const keyOf = new Map<string, KEY>();
  for (const [index, option] of choices.entries()) {
    const id = `${prefix}${index + 1}`;
    options[id] = option.description ? `${option.name}: ${option.description}` : option.name;
    keyOf.set(id, option.key);
  }
  return { options, keyOf };
}
