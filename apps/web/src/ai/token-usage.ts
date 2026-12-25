import type { ChatMiddleware, TokenUsage } from "@tanstack/ai";

function sum(a: number | undefined, b: number | undefined): number | undefined {
  return a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0);
}

export function addTokenUsage(a: TokenUsage | undefined, b: TokenUsage): TokenUsage {
  if (!a) return b;
  return {
    promptTokens: a.promptTokens + b.promptTokens,
    completionTokens: a.completionTokens + b.completionTokens,
    totalTokens: a.totalTokens + b.totalTokens,
    promptTokensDetails: {
      cachedTokens: sum(a.promptTokensDetails?.cachedTokens, b.promptTokensDetails?.cachedTokens),
      cacheWriteTokens: sum(
        a.promptTokensDetails?.cacheWriteTokens,
        b.promptTokensDetails?.cacheWriteTokens,
      ),
    },
    completionTokensDetails: {
      reasoningTokens: sum(
        a.completionTokensDetails?.reasoningTokens,
        b.completionTokensDetails?.reasoningTokens,
      ),
    },
  };
}

export interface RunMeter {
  usage?: TokenUsage;
  calls: number;
  finishReason?: string;
}

export function meterRun(meter: RunMeter, onEnd?: () => void) {
  return {
    name: "metis:usage",
    onIteration() {
      meter.calls += 1;
    },
    onUsage(_ctx, usage) {
      meter.usage = addTokenUsage(meter.usage, usage);
    },
    onFinish(_ctx, info) {
      meter.finishReason = info.finishReason ?? undefined;
      onEnd?.();
    },
    onAbort() {
      meter.finishReason = "aborted";
      onEnd?.();
    },
    onError() {
      meter.finishReason = "error";
      onEnd?.();
    },
  } satisfies ChatMiddleware;
}
