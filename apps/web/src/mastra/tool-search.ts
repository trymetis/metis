import "server-only";
import {
  type ProcessInputStepArgs,
  type Processor,
  ToolSearchProcessor,
} from "@mastra/core/processors";

import { decisionEnabled } from "@/services/decision";
import { phishingDetectionEnabled } from "@/services/phishing-detection";

import { agentSurface, buildTools } from "./roster/build";
import type { ToolKey } from "./roster/keys";

export const RESIDENT_TOOL_KEYS = [
  "listMailboxes",
  "aggregateInbox",
  "searchMail",
  "listCalendars",
  "listDrives",
] as const satisfies readonly ToolKey[];

const residentKeys = new Set<string>(RESIDENT_TOOL_KEYS);

const workspaceSurface = agentSurface("workspace", ["workspaceId"]);

function platform(phishingDetection: boolean, decisionWorkflowNode: boolean) {
  return { ai: true, phishingDetection, decisionWorkflowNode };
}

export const workspaceResidentTools = buildTools(workspaceSurface, {
  platform: platform(true, true),
  only: (key) => residentKeys.has(key),
});

function toolSearch(phishingDetection: boolean, decisionWorkflowNode: boolean) {
  return new ToolSearchProcessor({
    tools: buildTools(workspaceSurface, {
      platform: platform(phishingDetection, decisionWorkflowNode),
      only: (key) => !residentKeys.has(key),
    }),
    storage: "context",
    search: {
      topK: 5,
      minScore: 2,
      autoLoad: true,
    },
  });
}

const searches = {
  withPhishingDetection: {
    withDecisionSteps: toolSearch(true, true),
    withoutDecisionSteps: toolSearch(true, false),
  },
  withoutPhishingDetection: {
    withDecisionSteps: toolSearch(false, true),
    withoutDecisionSteps: toolSearch(false, false),
  },
};

export function workspaceToolSearch(): ToolSearchProcessor {
  const byPhishing = phishingDetectionEnabled()
    ? searches.withPhishingDetection
    : searches.withoutPhishingDetection;
  return decisionEnabled("workflowNode")
    ? byPhishing.withDecisionSteps
    : byPhishing.withoutDecisionSteps;
}

export const sortedTools = {
  id: "sorted-tools",
  processInputStep: ({ tools }: ProcessInputStepArgs) => ({
    tools: Object.fromEntries(
      Object.entries(tools ?? {}).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
  }),
} satisfies Processor<"sorted-tools">;
