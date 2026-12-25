import "server-only";
import { createTypesafeDecider } from "@tanstack/ai-typesafe";

import type { SystemOneDecisionConfig } from "@/config/schema";

import type { DecisionDriver } from "../types";

const KEYLESS_PLACEHOLDER = "metis-keyless";

export function createSystemOneDriver(cfg: SystemOneDecisionConfig): DecisionDriver {
  const endpoint = `${cfg.baseURL.replace(/\/+$/, "")}/systemone`;
  return {
    kind: "systemone",
    adapter: createTypesafeDecider(cfg.model, cfg.apiKey ?? KEYLESS_PLACEHOLDER, {
      fetch: (_url, init) => fetch(endpoint, init),
    }),
  };
}
