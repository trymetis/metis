import "server-only";
import type { AnyServerTool } from "@tanstack/ai";

import { agentTools } from "./roster/build";
import type { ToolKey } from "./roster/keys";
import type { AgentScope } from "./scope";

export const RESIDENT_TOOL_KEYS = [
  "listMailboxes",
  "aggregateInbox",
  "searchMail",
  "listCalendars",
  "listDrives",
] as const satisfies readonly ToolKey[];

const residentKeys = new Set<string>(RESIDENT_TOOL_KEYS);

export function workspaceTools(scope: AgentScope): AnyServerTool[] {
  return agentTools("workspace", scope).map((tool) =>
    residentKeys.has(tool.name) ? tool : { ...tool, lazy: true },
  );
}
