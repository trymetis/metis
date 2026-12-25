import "server-only";
import type { TokenUsage } from "@tanstack/ai";

import { getInstanceConfig } from "@/config/runtime";
import { db } from "@/db";
import { aiUsage } from "@/db/schema";

import type { AiUsageFeature } from "./usage-features";

export interface AiUsageEvent {
  userId: string;
  workspaceId?: string | null;
  feature: AiUsageFeature;
  provider?: string;
  model: string;
  usage?: TokenUsage;
  steps?: number;
  finishReason?: string;
  runId?: string;
}

export function recordAiUsage(event: AiUsageEvent): void {
  const { usage } = event;
  const inputTokens = usage?.promptTokens ?? 0;
  const outputTokens = usage?.completionTokens ?? 0;

  void db
    .insert(aiUsage)
    .values({
      id: crypto.randomUUID(),
      userId: event.userId,
      workspaceId: event.workspaceId ?? null,
      feature: event.feature,
      provider: event.provider ?? getInstanceConfig().llm.driver,
      model: event.model,
      inputTokens,
      outputTokens,
      totalTokens: usage?.totalTokens || inputTokens + outputTokens,
      cacheReadTokens: usage?.promptTokensDetails?.cachedTokens ?? 0,
      cacheWriteTokens: usage?.promptTokensDetails?.cacheWriteTokens ?? 0,
      reasoningTokens: usage?.completionTokensDetails?.reasoningTokens ?? 0,
      steps: event.steps ?? 1,
      finishReason: event.finishReason ?? null,
      runId: event.runId ?? null,
    })
    .catch((err) => {
      console.error("[ai-usage]", err);
    });
}
