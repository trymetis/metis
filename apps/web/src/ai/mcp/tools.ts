import "server-only";
import { type AnyServerTool, convertSchemaToJsonSchema } from "@tanstack/ai";
import type { z } from "zod";

import { failureOutput } from "@/ops/output";
import {
  type DashboardRequirement,
  type InstanceRole,
  meetsRequirement,
} from "@/types/instance-role";
import type { Platform } from "@/workspace/policy";

import { serverTool, toolInput, toolRunner } from "../roster/build";
import type { CtxIds, Scope } from "../roster/ctx";
import {
  describeTool,
  isMcpToolEnabled,
  MCP_TOOL_KEYS,
  type McpToolKey,
  type McpToolPrefs,
  mcpToolsFor,
  toolEntry,
} from "../roster/keys";
import { ToolRefusal } from "../toolkit/resolve";
import { type McpCall, mcpVisibleWorkspaces, mcpWorkspace } from "./context";

function jsonSchema(schema: z.ZodObject, io: "input" | "output") {
  const converted = convertSchemaToJsonSchema(schema, { io });
  if (!converted) throw new Error("[mcp] a tool schema has no JSON Schema");
  return converted;
}

const MCP_SCHEMAS = new Map(
  MCP_TOOL_KEYS.map((key) => {
    const input = toolInput(key, []);
    const { output } = toolEntry(key);
    return [
      key,
      {
        input,
        output,
        inputJson: jsonSchema(input, "input"),
        outputJson: jsonSchema(output, "output"),
      },
    ];
  }),
);

function schemasOf(key: McpToolKey) {
  const schemas = MCP_SCHEMAS.get(key);
  if (!schemas) throw new Error(`[mcp] ${key} has no schemas`);
  return schemas;
}

function checked(schema: z.ZodObject, value: unknown, problem: string): Record<string, unknown> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues.map((issue) =>
    issue.path.length === 0 ? issue.message : `${issue.path.join(".")}: ${issue.message}`,
  );
  throw new ToolRefusal(`${problem}: ${issues.join(", ")}`);
}

function instanceRefusal(
  role: InstanceRole | null,
  requirement: DashboardRequirement,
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

async function callScope(key: McpToolKey, call: McpCall, modelIds: CtxIds): Promise<Scope> {
  const { account } = call;
  const entry = toolEntry(key);
  const reachable = () => mcpVisibleWorkspaces(call);
  const requirement = entry.mcp?.instance;
  const refusal = requirement ? instanceRefusal(account.instanceRole, requirement) : null;
  if (refusal) throw new ToolRefusal(refusal);
  if (!entry.ctx.workspaceId) return { account, reachable };
  const { workspace, ctx } = await mcpWorkspace(call, modelIds.workspaceId ?? "");
  return { ws: ctx, account, workspace, reachable };
}

function buildMcpTool(key: McpToolKey, platform: Platform): AnyServerTool {
  const { input, output, inputJson, outputJson } = schemasOf(key);
  const reportsErrors = "error" in output.shape;
  const run = toolRunner(key, "mcp", async ({ mcp }: { mcp: McpCall }, modelIds) => ({
    scope: await callScope(key, mcp, modelIds),
    ids: modelIds,
  }));
  return serverTool<{ mcp: McpCall }>(
    {
      name: key,
      description: describeTool(key, platform),
      inputSchema: inputJson,
      outputSchema: outputJson,
    },
    async (args, context) => {
      const result = await run(
        checked(input, args, `Tool ${key} received input that does not match its inputSchema`),
        context,
      );
      const failure = reportsErrors ? null : failureOutput.safeParse(result);
      if (failure?.success) throw new ToolRefusal(failure.data.error);
      return checked(
        output,
        result,
        `Tool ${key} returned output that does not match its outputSchema`,
      );
    },
  );
}

export function mcpTools(
  prefs: McpToolPrefs | null | undefined,
  viewer: { instanceRole: InstanceRole | null },
  platform: Platform,
): AnyServerTool[] {
  return mcpToolsFor(viewer, platform)
    .filter(({ key }) => isMcpToolEnabled(prefs, key))
    .map(({ key }) => buildMcpTool(key, platform));
}
