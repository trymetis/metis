import "server-only";
import type { RequestContext } from "@mastra/core/request-context";
import { createTool, type ValidationError } from "@mastra/core/tools";
import { z } from "zod";

import { isOneOf } from "@/lib/guards";
import { failureOutput } from "@/ops/output";
import { type InstanceRole, meetsRequirement } from "@/types/instance-role";
import { platformPolicy } from "@/workspace/policy";

import { mcpAccountFromCall, mcpVisibleWorkspaces, mcpWorkspaceFromCall } from "../mcp/context";
import { findAgentScope, getAgentScope } from "../runtime-context";
import { ToolRefusal, withToolErrors } from "../toolkit/resolve";
import { type CtxIds, isToolCtx, resolveCtx, type Scope } from "./ctx";
import { type Agent, CHAT_AGENTS, CTX_KEYS, type CtxKey, type Platform } from "./entry";
import { describeTool, keysFor, type ToolKey, type Tools, toolEntry } from "./keys";
import { type Body, type Middleware, RUN } from "./run";
import { TOOLS } from "./tools";

export interface Surface {
  agent: Agent;
  supplied: readonly CtxKey[];
  failure: "result" | "isError";
  scope: (rc: RequestContext | undefined, modelIds: CtxIds, declares: CtxKey[]) => Promise<Scope>;
  ids: (rc: RequestContext | undefined, modelIds: CtxIds) => CtxIds;
}

export function agentSurface(agent: Exclude<Agent, "mcp">, supplied: readonly CtxKey[]): Surface {
  return {
    agent,
    supplied,
    failure: "result",
    scope: async (rc) => ({ ws: getAgentScope(rc).ws }),
    ids: (rc, modelIds) => ({ ...modelIds, ...getAgentScope(rc).ids }),
  };
}

export const mcpSurface: Surface = {
  agent: "mcp",
  supplied: [],
  failure: "isError",
  scope: async (rc, modelIds, declares) => {
    const account = mcpAccountFromCall(rc);
    const reachable = () => mcpVisibleWorkspaces(rc);
    if (!declares.includes("workspaceId")) return { account, reachable };
    const { workspace, ctx } = await mcpWorkspaceFromCall(rc, modelIds.workspaceId ?? "");
    return { ws: ctx, account, workspace, reachable };
  },
  ids: (_rc, modelIds) => modelIds,
};

function bodyFor<K extends ToolKey>(key: K, agent: Agent): Body<K> {
  const entry = RUN[key];
  if (typeof entry === "function") return entry;
  const byAgent: Partial<Record<Agent, Middleware<K>[]>> = entry.use;
  return (byAgent[agent] ?? []).reduceRight((next, wrap) => wrap(next), entry.run);
}

export function instanceRefusal(
  role: InstanceRole | null,
  requirement: "read" | "operate",
): string | null {
  if (!role) {
    return requirement === "read"
      ? "Only the instance owner, instance admins and observers can use this tool."
      : "Only the instance owner and instance admins can use this tool.";
  }
  if (!meetsRequirement(role, requirement)) {
    return "Observers can only read the instance; this tool needs the instance owner or an instance admin.";
  }
  return null;
}

function mcpError(message: string): ValidationError {
  return { error: true, message, validationErrors: { errors: [message], fields: {} } };
}

function failureOf(value: unknown): string | null {
  const parsed = failureOutput.safeParse(value);
  return parsed.success ? parsed.data.error : null;
}

export function buildTool<K extends ToolKey>(key: K, surface: Surface, platform: Platform) {
  const entry = toolEntry(key);
  const input = z.object<Tools[K]["input"]>(TOOLS[key].input);
  const declared = CTX_KEYS.filter((k) => entry.ctx[k] !== undefined);
  const modelCtx = declared.filter((k) => !surface.supplied.includes(k));
  const body = bodyFor(key, surface.agent);
  const outputHasError = "error" in entry.output.shape;

  const inputSchema = z.object({
    ...Object.fromEntries(modelCtx.map((k) => [k, entry.ctx[k] ?? z.string()])),
    ...entry.input,
  });

  const execute = (args: Record<string, unknown>, rc: RequestContext | undefined) =>
    withToolErrors(async () => {
      const modelIds: CtxIds = {};
      for (const k of modelCtx) {
        const value = args[k];
        if (typeof value === "string") modelIds[k] = value;
      }
      const scope = await surface.scope(rc, modelIds, declared);
      const requirement = entry.mcp?.instance;
      if (surface.agent === "mcp" && requirement) {
        const refusal = instanceRefusal(scope.account?.instanceRole ?? null, requirement);
        if (refusal) throw new ToolRefusal(refusal);
      }
      const ctx = await resolveCtx(entry.ctx, scope, surface.ids(rc, modelIds));
      if (!isToolCtx(key, ctx)) throw new Error(`[roster] ${key} ran without its context`);
      return body(
        ctx,
        input.parse(Object.fromEntries(Object.entries(args).filter(([k]) => k in entry.input))),
      );
    });

  if (surface.failure === "isError") {
    const outputSchema: z.ZodType = entry.output;
    return createTool({
      id: key,
      description: describeTool(key, platform),
      inputSchema,
      outputSchema,
      outputValidation: "warn",
      execute: async (args, { requestContext }) => {
        const result = await execute(args, requestContext);
        const failure = outputHasError ? null : failureOf(result);
        return failure === null ? result : mcpError(failure);
      },
    });
  }

  const outputSchema: z.ZodType = z.union([entry.output, failureOutput]);
  return createTool({
    id: key,
    description: describeTool(key, platform),
    inputSchema,
    outputSchema,
    requireApproval: entry.sensitive && isOneOf(CHAT_AGENTS, surface.agent),
    execute: async (args, { requestContext }) => execute(args, requestContext),
  });
}

export function buildTools(
  surface: Surface,
  options: {
    platform: Platform;
    instanceRole?: InstanceRole | null;
    only?: (key: ToolKey) => boolean;
  },
) {
  return Object.fromEntries(
    keysFor(surface.agent, options.platform)
      .filter((key) => {
        const requirement = toolEntry(key).mcp?.instance;
        if (surface.agent !== "mcp" || !requirement) return true;
        return instanceRefusal(options.instanceRole ?? null, requirement) === null;
      })
      .filter((key) => options.only?.(key) ?? true)
      .map((key) => [key, buildTool(key, surface, options.platform)]),
  );
}

export function agentTools(agent: Exclude<Agent, "mcp">) {
  return ({ requestContext }: { requestContext: RequestContext }) => {
    const ids = findAgentScope(requestContext)?.ids ?? {};
    const supplied = CTX_KEYS.filter((k) => ids[k] !== undefined);
    return buildTools(agentSurface(agent, supplied), { platform: platformPolicy() });
  };
}
