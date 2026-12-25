import "server-only";
import { chat, type ChatMiddleware, maxIterations, type ModelMessage } from "@tanstack/ai";
import { z } from "zod";

import { getLlm } from "@/services/llm";

import type { AgentDefinition } from "./agents/define";
import type { AgentScope } from "./scope";
import { sortedTools } from "./step-budget";
import { meterRun, type RunMeter } from "./token-usage";

const messagesSchema = z.array(
  z.custom<ModelMessage>(
    (value) => z.object({ role: z.enum(["user", "assistant", "tool"]) }).safeParse(value).success,
  ),
);

export function readMessages(stored: unknown): ModelMessage[] {
  return messagesSchema.parse(stored);
}

export interface AgentRound extends RunMeter {
  messages: ModelMessage[];
  results: unknown[];
  text: string | null;
}

export async function runAgentRound(
  agent: AgentDefinition,
  scope: AgentScope,
  messages: ModelMessage[],
  signal: AbortSignal | undefined,
): Promise<AgentRound> {
  const meter: RunMeter = { calls: 0 };
  const results: unknown[] = [];
  let history = messages;
  const capture = {
    name: "metis:workflow-round",
    onToolPhaseComplete(_ctx, info) {
      results.push(...info.results.map((result) => result.result));
    },
    onFinish(ctx) {
      history = [...ctx.messages];
    },
  } satisfies ChatMiddleware;
  const abortController = new AbortController();
  signal?.throwIfAborted();
  signal?.addEventListener("abort", () => abortController.abort(signal.reason), { once: true });

  const { text } = await chat({
    adapter: getLlm().chat,
    threadId: agent.id,
    systemPrompts: [agent.instructions()],
    messages,
    tools: agent.tools(scope),
    context: scope,
    agentLoopStrategy: maxIterations(1),
    middleware: [sortedTools, capture, meterRun(meter)],
    abortController,
    debug: false,
    stream: false,
  });
  signal?.throwIfAborted();
  const called = history.slice(messages.length).some((message) => message.role === "tool");
  return { ...meter, messages: history, results, text: called ? null : text.trim() };
}
