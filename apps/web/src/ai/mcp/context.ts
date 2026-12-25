import "server-only";
import { listMcpWorkspaces, type McpWorkspace, visibleMcpWorkspaces } from "@/mcp/workspaces";
import type { AccountCtx } from "@/ops/account";

import { resolveWorkspaceScope, type WorkspaceCtx } from "../scope";
import { ToolRefusal } from "../toolkit/resolve";

export type McpWorkspaceScope = { workspace: McpWorkspace; ctx: WorkspaceCtx };

export interface McpCall {
  account: AccountCtx;
  visible?: Promise<McpWorkspace[]>;
  workspaces: Map<string, Promise<McpWorkspaceScope>>;
}

export function mcpCall(account: AccountCtx): McpCall {
  return { account, workspaces: new Map() };
}

export function mcpVisibleWorkspaces(call: McpCall): Promise<McpWorkspace[]> {
  const { account } = call;
  call.visible ??= listMcpWorkspaces(account.userId).then((all) =>
    visibleMcpWorkspaces(all, account.hiddenWorkspaceIds),
  );
  return call.visible;
}

function unknownWorkspace(workspaceId: string, visible: McpWorkspace[]): ToolRefusal {
  const choices =
    visible.length === 0
      ? "This client can reach no workspace right now: every workspace is hidden from it or has AI turned off."
      : `Pick from these, which are all of them: ${visible
          .map((w) => `${w.id} (${w.name})`)
          .join(", ")}`;
  return new ToolRefusal(
    `Unknown workspaceId "${workspaceId}" — not a workspace this client can reach. ${choices}`,
  );
}

async function buildMcpWorkspaceScope(
  call: McpCall,
  workspaceId: string,
): Promise<McpWorkspaceScope> {
  const { account } = call;
  const visible = await mcpVisibleWorkspaces(call);
  const workspace = visible.find((w) => w.id === workspaceId);
  if (!workspace) throw unknownWorkspace(workspaceId, visible);

  const ctx = await resolveWorkspaceScope(
    {
      userId: account.userId,
      workspaceId: workspace.id,
      workspaceRole: workspace.role,
    },
    { kind: "mcp", clientId: account.clientId },
  );
  if (!ctx) {
    throw unknownWorkspace(
      workspaceId,
      visible.filter((w) => w.id !== workspaceId),
    );
  }
  return { workspace, ctx };
}

export function mcpWorkspace(call: McpCall, workspaceId: string): Promise<McpWorkspaceScope> {
  const hit = call.workspaces.get(workspaceId);
  if (hit) return hit;
  const pending = buildMcpWorkspaceScope(call, workspaceId);
  call.workspaces.set(workspaceId, pending);
  return pending;
}
