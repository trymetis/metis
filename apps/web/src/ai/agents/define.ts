import type { AnyServerTool } from "@tanstack/ai";

import type { AgentScope } from "../scope";

export interface AgentDefinition {
  id: string;
  instructions: () => string;
  tools: (scope: AgentScope) => AnyServerTool[];
}
