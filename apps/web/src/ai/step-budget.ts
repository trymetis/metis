import "server-only";
import {
  type AgentLoopStrategy,
  type ChatMiddleware,
  DISCOVERY_TOOL_NAME,
  type ModelMessage,
  type SystemPrompt,
} from "@tanstack/ai";

export const MAX_WORK_STEPS = 20;
export const MAX_SEARCH_CALLS = 5;
export const MAX_TOTAL_STEPS = 25;

const FINAL_STEP =
  "This is your final step for this message. Do not call any more tools. Answer the user now from what you have already found: say what you did, what you found, and what is still left to do.";
const NO_MORE_SEARCHES = `You have used all ${MAX_SEARCH_CALLS} tool searches for this message, so ${DISCOVERY_TOOL_NAME} is gone until the next message. Work with the tools already loaded, or tell the user what you cannot do.`;

const REMINDERS = new Set<unknown>([FINAL_STEP, NO_MORE_SEARCHES]);

function stepsOfTurn(messages: readonly ModelMessage[]): string[][] {
  const turn = messages.slice(messages.findLastIndex((message) => message.role === "user") + 1);
  const steps: { id: string | undefined; calls: string[] }[] = [];
  for (const message of turn) {
    if (message.role !== "assistant") continue;
    const id = message.id?.replace(/-segment-\d+$/, "");
    const calls = (message.toolCalls ?? []).map((call) => call.function.name);
    const last = steps.at(-1);
    if (last && id !== undefined && last.id === id) last.calls.push(...calls);
    else steps.push({ id, calls });
  }
  return steps.map((step) => step.calls);
}

function isSearch(name: string): boolean {
  return name === DISCOVERY_TOOL_NAME;
}

function budget(messages: readonly ModelMessage[]) {
  const steps = stepsOfTurn(messages);
  return {
    total: steps.length,
    work: steps.filter((calls) => calls.length === 0 || !calls.every(isSearch)).length,
    searches: steps.flat().filter(isSearch).length,
  };
}

export const withinStepBudget: AgentLoopStrategy = ({ messages, finishReason }) => {
  const { total, work } = budget(messages);
  return finishReason !== "length" && work < MAX_WORK_STEPS && total < MAX_TOTAL_STEPS;
};

export const stepBudget = {
  name: "metis:step-budget",
  onConfig(ctx, config) {
    if (ctx.phase !== "beforeModel") return;
    const { total, work, searches } = budget(config.messages);
    const isFinal = work >= MAX_WORK_STEPS - 1 || total >= MAX_TOTAL_STEPS - 1;
    const isSearchedOut =
      searches >= MAX_SEARCH_CALLS &&
      (config.tools.some((tool) => tool.name === DISCOVERY_TOOL_NAME) ||
        config.systemPrompts.includes(NO_MORE_SEARCHES));
    const systemPrompts: SystemPrompt[] = [
      ...config.systemPrompts.filter((prompt) => !REMINDERS.has(prompt)),
      ...(isSearchedOut ? [NO_MORE_SEARCHES] : []),
      ...(isFinal ? [FINAL_STEP] : []),
    ];
    return {
      systemPrompts,
      ...(isSearchedOut
        ? { tools: config.tools.filter((tool) => tool.name !== DISCOVERY_TOOL_NAME) }
        : {}),
      ...(isFinal ? { toolChoice: "none" as const } : {}),
    };
  },
} satisfies ChatMiddleware;

export const sortedTools = {
  name: "metis:sorted-tools",
  onConfig(ctx, config) {
    if (ctx.phase !== "beforeModel") return;
    return {
      tools: config.tools.toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    };
  },
} satisfies ChatMiddleware;
