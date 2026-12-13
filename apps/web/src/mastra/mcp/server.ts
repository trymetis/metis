import "server-only";
import { MCPServer } from "@mastra/mcp";

import type { InstanceRole } from "@/types/instance-role";
import type { Platform } from "@/workspace/policy";

import { buildTools, mcpSurface } from "../roster/build";
import { isMcpToolEnabled, isMcpToolKey, type McpToolPrefs } from "../roster/keys";

export function buildMcpServer(
  prefs: McpToolPrefs | null | undefined,
  viewer: { instanceRole: InstanceRole | null },
  platform: Platform,
) {
  const tools = buildTools(mcpSurface, {
    platform,
    instanceRole: viewer.instanceRole,
    only: (key) => isMcpToolKey(key) && isMcpToolEnabled(prefs, key),
  });

  return new MCPServer({
    id: "metis-suite",
    name: "metis-suite",
    version: "0.1.0",
    tools,
    protocolVersion: "2026-07-28",
  });
}
