import "server-only";
import { createMCPServer } from "@tanstack/ai-mcp/server";

import type { InstanceRole } from "@/types/instance-role";
import type { Platform } from "@/workspace/policy";

import type { McpToolPrefs } from "../roster/keys";
import { mcpTools } from "./tools";

export function buildMcpServer(
  prefs: McpToolPrefs | null | undefined,
  viewer: { instanceRole: InstanceRole | null },
  platform: Platform,
) {
  return createMCPServer({
    name: "metis-suite",
    version: "0.1.0",
    tools: mcpTools(prefs, viewer, platform),
    onerror: (err) => console.error("[mcp]", err.message),
  });
}
