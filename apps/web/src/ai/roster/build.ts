import "server-only";
import type { AnyServerTool, SchemaInput } from "@tanstack/ai";
import { z } from "zod";

import { isOneOf } from "@/lib/guards";
import { failureOutput } from "@/ops/output";
import { platformPolicy } from "@/workspace/policy";

import { declineSchema } from "../approval";
import type { AgentScope } from "../scope";
import { withToolErrors } from "../toolkit/resolve";
import { type CtxIds, isToolCtx, resolveCtx, type Scope } from "./ctx";
import { type Agent, CHAT_AGENTS, CTX_KEYS, type CtxKey, type Platform } from "./entry";
import { describeTool, keysFor, type ToolKey, type Tools, toolEntry } from "./keys";
import { type Body, type Middleware, RUN } from "./run";
import { TOOLS } from "./tools";

function bodyFor<K extends ToolKey>(key: K, agent: Agent): Body<K> {
  const entry = RUN[key];
  if (typeof entry === "function") return entry;
  const byAgent: Partial<Record<Agent, Middleware<K>[]>> = entry.use;
  return (byAgent[agent] ?? []).reduceRight((next, wrap) => wrap(next), entry.run);
}

interface ToolSpec {
  name: string;
  description: string;
  inputSchema: SchemaInput;
  outputSchema: SchemaInput;
  needsApproval?: boolean;
  approvalSchema?: { reject: z.ZodType };
}

interface ToolCallContext<C> {
  context: C;
  setResultMetadata?: (value: Record<string, unknown>) => void;
}

// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- C ties the context each caller types to the one its surface passes
export function serverTool<C>(
  spec: ToolSpec,
  execute: (
    args: Record<string, unknown>,
    context: C,
    setMetadata: (value: Record<string, unknown>) => void,
  ) => Promise<unknown>,
): AnyServerTool {
  return {
    __toolSide: "server",
    ...spec,
    execute: (args: Record<string, unknown>, call: ToolCallContext<C>) =>
      execute(args, call.context, (value) => call.setResultMetadata?.(value)),
  };
}

export function toolInput(key: ToolKey, supplied: readonly CtxKey[]): z.ZodObject {
  const entry = toolEntry(key);
  const asked = CTX_KEYS.filter((k) => entry.ctx[k] !== undefined && !supplied.includes(k));
  return z.object({
    ...Object.fromEntries(asked.map((k) => [k, entry.ctx[k] ?? z.string()])),
    ...entry.input,
  });
}

export function toolRunner<K extends ToolKey, C>(
  key: K,
  agent: Agent,
  resolve: (context: C, modelIds: CtxIds) => Promise<{ scope: Scope; ids: CtxIds }>,
) {
  const entry = toolEntry(key);
  const input = z.object<Tools[K]["input"]>(TOOLS[key].input);
  const declared = CTX_KEYS.filter((k) => entry.ctx[k] !== undefined);
  const body = bodyFor(key, agent);

  return (args: Record<string, unknown>, context: C) =>
    withToolErrors(async () => {
      const modelIds: CtxIds = {};
      for (const k of declared) {
        const value = args[k];
        if (typeof value === "string") modelIds[k] = value;
      }
      const { scope, ids } = await resolve(context, modelIds);
      const ctx = await resolveCtx(entry.ctx, scope, ids);
      if (!isToolCtx(key, ctx)) throw new Error(`[roster] ${key} ran without its context`);
      return body(
        ctx,
        input.parse(Object.fromEntries(Object.entries(args).filter(([k]) => k in entry.input))),
      );
    });
}

function buildAgentTool(
  key: ToolKey,
  agent: Exclude<Agent, "mcp">,
  supplied: readonly CtxKey[],
  platform: Platform,
): AnyServerTool {
  const entry = toolEntry(key);
  const run = toolRunner(key, agent, async (context: AgentScope, modelIds) => ({
    scope: { ws: context.ws },
    ids: { ...modelIds, ...context.ids },
  }));
  const gated = entry.sensitive && isOneOf(CHAT_AGENTS, agent);
  return serverTool<AgentScope>(
    {
      name: key,
      description: describeTool(key, platform),
      inputSchema: toolInput(key, supplied),
      outputSchema: z.union([entry.output, failureOutput]),
      ...(gated ? { needsApproval: true, approvalSchema: { reject: declineSchema } } : {}),
    },
    async (args, context, setMetadata) => {
      const started = performance.now();
      const result = await run(args, context);
      setMetadata({ durationMs: Math.round(performance.now() - started) });
      return result;
    },
  );
}

export function agentTools(agent: Exclude<Agent, "mcp">, scope: AgentScope): AnyServerTool[] {
  const supplied = CTX_KEYS.filter((k) => scope.ids[k] !== undefined);
  const platform = platformPolicy();
  return keysFor(agent, platform).map((key) => buildAgentTool(key, agent, supplied, platform));
}
