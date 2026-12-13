import "server-only";
import { listWorkspaceInvites, revokeWorkspaceInvite } from "@/invites";
import { generatePalette } from "@/theme/generate";
import type { ThemeTint } from "@/theme/tokens";
import {
  setWorkspaceTheme as changeTheme,
  removeWorkspaceMember,
  saveWorkspaceTheme,
  workspaceThemes,
} from "@/workspace/admin";

import type { OrFailure } from "./output";
import {
  createWorkspaceThemeOutput,
  listInvitesOutput,
  listThemesOutput,
  removeMemberOutput,
  revokeInviteOutput,
  setWorkspaceThemeOutput,
} from "./schema";
import { auditedBy, type WorkspaceCtx, type WorkspaceMember } from "./scope";

function actor(ctx: WorkspaceCtx) {
  return { workspaceId: ctx.workspaceId, actorRole: ctx.workspaceRole };
}

export async function listInvites(ctx: WorkspaceCtx): Promise<OrFailure<typeof listInvitesOutput>> {
  const invites = await listWorkspaceInvites(actor(ctx));
  if ("error" in invites) return { error: invites.error };
  return {
    count: invites.length,
    invites: invites.map((i) => ({
      inviteId: i.id,
      email: i.email,
      role: i.workspaceRole ?? "member",
      expiresAt: i.expiresAt.toISOString(),
      createdAt: i.createdAt.toISOString(),
    })),
  };
}

export async function removeMember(
  ctx: WorkspaceCtx,
  member: WorkspaceMember,
): Promise<OrFailure<typeof removeMemberOutput>> {
  const result = await removeWorkspaceMember({
    ...actor(ctx),
    memberId: member.memberId,
    by: auditedBy(ctx),
  });
  if ("error" in result) return { error: result.error };
  return {
    removed: true,
    memberId: member.userId,
    email: member.email,
    note: "Their mailboxes, calendars, drives and address books were detached from this workspace.",
  };
}

export async function revokeInvite(
  ctx: WorkspaceCtx,
  inviteId: string,
): Promise<OrFailure<typeof revokeInviteOutput>> {
  const result = await revokeWorkspaceInvite({
    ...actor(ctx),
    inviteId,
    by: auditedBy(ctx),
  });
  if ("error" in result) return { error: result.error };
  return { revoked: true, inviteId };
}

export async function listThemes(ctx: WorkspaceCtx): Promise<OrFailure<typeof listThemesOutput>> {
  const { themes, selectedId } = await workspaceThemes(ctx.workspaceId);
  return {
    selectedThemeId: selectedId,
    themes: themes.map((t) => ({ themeId: t.id, name: t.name, source: t.source })),
  };
}

export async function setWorkspaceTheme(
  ctx: WorkspaceCtx,
  themeId: string,
): Promise<OrFailure<typeof setWorkspaceThemeOutput>> {
  const result = await changeTheme({ ...actor(ctx), themeId });
  if ("error" in result) return { error: result.error };
  return { updated: true, themeId: result.theme.id, name: result.theme.name };
}

export async function createWorkspaceTheme(
  ctx: WorkspaceCtx,
  args: { name: string; accent: string; tint: ThemeTint; select: boolean },
): Promise<OrFailure<typeof createWorkspaceThemeOutput>> {
  const result = await saveWorkspaceTheme({
    ...actor(ctx),
    name: args.name,
    palette: generatePalette({ accent: args.accent, tint: args.tint }),
    select: args.select,
  });
  if ("error" in result) return { error: result.error };
  return {
    created: true,
    themeId: result.theme.id,
    name: result.theme.name,
    selected: args.select,
  };
}
