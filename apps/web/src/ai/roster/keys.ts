import type { z } from "zod";

import { keysOf } from "@/lib/guards";
import {
  type DashboardRequirement,
  type InstanceRole,
  meetsRequirement,
} from "@/types/instance-role";

import type { Agent, CtxKey, McpBlock, Platform, Presenter } from "./entry";
import { TOOLS } from "./tools";

export type Tools = typeof TOOLS;
export type ToolKey = keyof Tools;
export type ToolEntry = Tools[ToolKey];

export type AgentsOf<K extends ToolKey> = Tools[K]["allowedAgents"][number];
export type CtxOf<K extends ToolKey> = Tools[K]["ctx"];
export type In<K extends ToolKey> = z.output<z.ZodObject<Tools[K]["input"]>>;
export type Out<K extends ToolKey> = z.output<Tools[K]["output"]>;

export const TOOL_KEYS: ToolKey[] = keysOf(TOOLS);

export function isToolKey(value: string): value is ToolKey {
  return Object.hasOwn(TOOLS, value);
}

export function toolEntry(key: ToolKey) {
  const entry: {
    allowedAgents: readonly Agent[];
    sensitive: boolean;
    label: string;
    description: string | ((platform: Platform) => string);
    requires: keyof Platform | null;
    ctx: Partial<Record<CtxKey, z.ZodType>>;
    input: z.ZodRawShape;
    output: z.ZodObject;
    mcp?: McpBlock;
    present: Presenter | null;
  } = TOOLS[key];
  return entry;
}

export function allowedFor(key: ToolKey, agent: Agent, platform: Platform): boolean {
  const entry = toolEntry(key);
  if (!entry.allowedAgents.includes(agent)) return false;
  return entry.requires === null || platform[entry.requires];
}

export function keysFor(agent: Agent, platform: Platform): ToolKey[] {
  return TOOL_KEYS.filter((key) => allowedFor(key, agent, platform));
}

export function describeTool(key: ToolKey, platform: Platform): string {
  const { description } = toolEntry(key);
  return typeof description === "string" ? description : description(platform);
}

type McpKeyOf<K extends ToolKey> = "mcp" extends AgentsOf<K> ? K : never;
export type McpToolKey = { [K in ToolKey]: McpKeyOf<K> }[ToolKey];

export interface McpManifestEntry {
  key: McpToolKey;
  label: string;
  description: string;
  group: string;
  sensitive: boolean;
  instance: DashboardRequirement | null;
  requires: keyof Platform | null;
}

export function isMcpToolKey(value: string): value is McpToolKey {
  return isToolKey(value) && toolEntry(value).mcp !== undefined;
}

export const MCP_TOOL_MANIFEST: McpManifestEntry[] = TOOL_KEYS.filter(isMcpToolKey).map((key) => {
  const entry = toolEntry(key);
  return {
    key,
    label: entry.label,
    description: entry.mcp?.summary ?? entry.label,
    group: entry.mcp?.group ?? "",
    sensitive: entry.sensitive,
    instance: entry.mcp?.instance ?? null,
    requires: entry.requires,
  };
});

export const MCP_TOOL_KEYS: McpToolKey[] = MCP_TOOL_MANIFEST.map((t) => t.key);

export const TOOL_LABELS = new Map<string, string>(
  TOOL_KEYS.map((key) => [key, toolEntry(key).label]),
);

export function mcpToolAllowed(
  key: McpToolKey,
  instanceRole: InstanceRole | null,
  platform: Platform,
): boolean {
  const entry = toolEntry(key);
  if (entry.requires !== null && !platform[entry.requires]) return false;
  const requirement = entry.mcp?.instance;
  if (!requirement) return true;
  return instanceRole !== null && meetsRequirement(instanceRole, requirement);
}

export function mcpToolsFor(viewer: { instanceRole: InstanceRole | null }, platform: Platform) {
  return MCP_TOOL_MANIFEST.filter((t) => mcpToolAllowed(t.key, viewer.instanceRole, platform));
}

export function isSensitiveTool(key: McpToolKey): boolean {
  return toolEntry(key).sensitive;
}

export type McpToolPrefs = Partial<Record<McpToolKey, boolean>>;

export type McpCapabilityPrefs = {
  tools?: McpToolPrefs;
  resources?: Record<string, boolean>;
  prompts?: Record<string, boolean>;
};

export function isMcpToolEnabled(prefs: McpToolPrefs | null | undefined, key: McpToolKey): boolean {
  return prefs?.[key] ?? !isSensitiveTool(key);
}

export function sensitiveToolsTurnedOn(
  before: McpToolPrefs | null | undefined,
  after: McpToolPrefs,
): McpToolKey[] {
  return MCP_TOOL_KEYS.filter(
    (key) => isSensitiveTool(key) && !isMcpToolEnabled(before, key) && isMcpToolEnabled(after, key),
  );
}

export function knownMcpToolPrefs(prefs: Record<string, boolean>): McpToolPrefs {
  return Object.fromEntries(Object.entries(prefs).filter(([key]) => isMcpToolKey(key)));
}
