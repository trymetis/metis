import "server-only";
import { RequestContext } from "@mastra/core/request-context";

import type { ReferenceScope } from "@/ai/reference-directory";
import type { ReferenceType } from "@/ai/references";
import type { ResolvedCalendar } from "@/calendar/aggregate";
import { type CalendarSession, workspaceCalendarAccounts } from "@/calendar/session";
import {
  listWorkspaceMailboxes,
  resolveConnectionAuth,
  type WorkspaceMailboxRow,
} from "@/connections";
import { type AddressBookSession, workspaceAddressBookAccounts } from "@/contacts/session";
import type { ResolvedDrive } from "@/drive/aggregate";
import { type DriveSession, workspaceDrives } from "@/drive/session";
import { getMailAdapter } from "@/mail/adapter";
import { type ResolvedMailbox, scopedForMailbox } from "@/mail/aggregate";
import type { MailSession } from "@/mail/session";
import {
  type AgentActor,
  type AgentMailbox,
  actorHeaders,
  mailScopeFor,
  type WorkspaceCtx,
  type WorkspaceMember,
} from "@/ops/scope";
import type { WorkspaceRole } from "@/types/workspace";
import { getWorkspacePolicy, listWorkspaceMembers } from "@/workspace";
import { aiEnabled, workspaceAllowsAi } from "@/workspace/policy";

import type { CtxIds } from "./roster/ctx";

const AGENT_SCOPE = "agentScope";

export interface AgentScope {
  ws: WorkspaceCtx;
  ids: CtxIds;
}

class AgentScopeSlot {
  readonly scope: AgentScope;
  constructor(scope: AgentScope) {
    this.scope = scope;
  }
}

export function agentRequestContext(scope: AgentScope): RequestContext {
  const rc = new RequestContext();
  rc.set(AGENT_SCOPE, new AgentScopeSlot(scope));
  return rc;
}

export function findAgentScope(rc: RequestContext | undefined): AgentScope | null {
  const slot = rc?.get(AGENT_SCOPE);
  return slot instanceof AgentScopeSlot ? slot.scope : null;
}

export function getAgentScope(rc: RequestContext | undefined): AgentScope {
  const scope = findAgentScope(rc);
  if (!scope) throw new Error("agent scope missing from request context");
  return scope;
}

interface Principal {
  userId: string;
  workspaceId: string;
  workspaceRole: WorkspaceRole;
}

function workspaceMembersLoader(workspaceId: string): () => Promise<WorkspaceMember[]> {
  let rows: Promise<WorkspaceMember[]> | null = null;
  return () => {
    rows ??= listWorkspaceMembers(workspaceId);
    return rows;
  };
}

function narrowedCtx(
  principal: Principal,
  actor: AgentActor,
  resources: Partial<Pick<WorkspaceCtx, "mailboxes" | "calendars" | "drives" | "addressBooks">>,
): WorkspaceCtx {
  return {
    userId: principal.userId,
    workspaceId: principal.workspaceId,
    workspaceRole: principal.workspaceRole,
    mailboxes: [],
    calendars: [],
    drives: [],
    addressBooks: [],
    ...resources,
    members: workspaceMembersLoader(principal.workspaceId),
    actor,
  };
}

async function agentMailboxOf(mailbox: ResolvedMailbox): Promise<AgentMailbox | null> {
  try {
    const auth = await mailbox.auth();
    return {
      mailboxId: mailbox.mailboxId,
      linkId: mailbox.linkId,
      provider: mailbox.provider,
      email: mailbox.mailboxEmail,
      adapter: getMailAdapter(mailbox.provider, auth, mailbox.mailboxId),
      scope: (id: string) => scopedForMailbox(mailbox, id),
      mailboxes: [mailbox],
      isAggregate: false,
    };
  } catch (err) {
    console.error("[agent-scope]", err);
    return null;
  }
}

export async function toAgentMailbox(stored: WorkspaceMailboxRow): Promise<AgentMailbox | null> {
  const auth = await resolveConnectionAuth(stored);
  if (!auth) return null;
  return agentMailboxOf({
    mailboxId: stored.id,
    linkId: stored.linkId,
    mailboxSlug: stored.slug,
    mailboxEmail: stored.email,
    provider: stored.provider,
    policy: stored.policy,
    auth: async () => auth,
  });
}

function present<T>(value: T | null): value is T {
  return value !== null;
}

export async function resolveWorkspaceScope(
  session: Principal,
  actor: AgentActor,
): Promise<WorkspaceCtx | null> {
  const policy = await getWorkspacePolicy(session.workspaceId);
  if (!policy) {
    throw new Error(`Workspace ${session.workspaceId} no longer exists`);
  }
  if (!workspaceAllowsAi(policy)) return null;

  const [stored, calendars, drives, addressBooks] = await Promise.all([
    listWorkspaceMailboxes(session.workspaceId),
    workspaceCalendarAccounts(session.workspaceId),
    workspaceDrives(session.userId, session.workspaceId),
    workspaceAddressBookAccounts(session.workspaceId),
  ]);
  const mailboxes = (await Promise.all(stored.filter(aiEnabled).map(toAgentMailbox))).filter(
    present,
  );
  return narrowedCtx(session, actor, {
    mailboxes,
    calendars: calendars.filter(aiEnabled),
    drives: drives.filter(aiEnabled),
    addressBooks: addressBooks.filter(aiEnabled),
  });
}

export async function workspaceRequestContext(
  session: Principal,
  headers: Headers,
): Promise<RequestContext | null> {
  const ws = await resolveWorkspaceScope(session, { kind: "session", headers });
  if (!ws) return null;
  return agentRequestContext({ ws, ids: { workspaceId: ws.workspaceId } });
}

export type PanelSession =
  | { kind: "mailbox"; session: MailSession }
  | { kind: "calendar"; session: CalendarSession }
  | { kind: "drive"; session: DriveSession }
  | { kind: "contacts"; session: AddressBookSession };

function only<T>(isAggregate: boolean, list: T[]): T | undefined {
  return isAggregate ? undefined : list[0];
}

export async function panelRequestContext(
  panel: PanelSession,
  headers: Headers,
): Promise<RequestContext | null> {
  const actor: AgentActor = { kind: "session", headers };
  const { session } = panel;
  const ids: CtxIds = { workspaceId: session.workspaceId };

  if (panel.kind === "mailbox") {
    const mailboxes = (
      await Promise.all(panel.session.mailboxes.filter(aiEnabled).map(agentMailboxOf))
    ).filter(present);
    if (mailboxes.length === 0) return null;
    ids.mailboxId = only(panel.session.isAggregate, mailboxes)?.mailboxId;
    return agentRequestContext({ ws: narrowedCtx(session, actor, { mailboxes }), ids });
  }
  if (panel.kind === "calendar") {
    const calendars = panel.session.accounts.filter(aiEnabled);
    if (calendars.length === 0) return null;
    ids.calendarAccountId = only(panel.session.isAggregate, calendars)?.accountId;
    return agentRequestContext({ ws: narrowedCtx(session, actor, { calendars }), ids });
  }
  if (panel.kind === "drive") {
    const drives = panel.session.drives.filter(aiEnabled);
    if (drives.length === 0) return null;
    ids.driveId = only(panel.session.isAggregate, drives)?.driveId;
    return agentRequestContext({ ws: narrowedCtx(session, actor, { drives }), ids });
  }
  const addressBooks = panel.session.accounts.filter(aiEnabled);
  if (addressBooks.length === 0) return null;
  ids.addressBookId = only(panel.session.isAggregate, addressBooks)?.accountId;
  return agentRequestContext({ ws: narrowedCtx(session, actor, { addressBooks }), ids });
}

export function workspaceCtxReferenceScope(
  ctx: WorkspaceCtx,
  types: readonly ReferenceType[],
): ReferenceScope {
  return {
    workspaceId: ctx.workspaceId,
    types,
    mailboxes: ctx.mailboxes.map((m) => ({
      mailboxId: m.mailboxId,
      email: m.email,
      provider: m.provider,
      handle: async () => ({ mailboxId: m.mailboxId, email: m.email, adapter: m.adapter }),
    })),
    calendars: ctx.calendars,
    drives: ctx.drives,
    addressBooks: ctx.addressBooks,
  };
}

export { actorHeaders, mailScopeFor };
export type { AgentActor, AgentMailbox, WorkspaceCtx, WorkspaceMember };

export type BackgroundAgent = "mailbox" | "calendar" | "drive" | "workspace";

export interface BackgroundScope extends Principal {
  runId: string | null;
}

export async function principalRequestContext(
  agent: BackgroundAgent,
  scope: BackgroundScope,
  resource: { mailboxId?: string; calendar?: ResolvedCalendar; drive?: ResolvedDrive },
): Promise<RequestContext | null> {
  const actor: AgentActor = { kind: "workflow", runId: scope.runId };
  const ids: CtxIds = { workspaceId: scope.workspaceId };
  if (agent === "workspace") {
    const ws = await resolveWorkspaceScope(scope, actor);
    if (!ws) return null;
    return agentRequestContext({ ws, ids });
  }
  if (agent === "calendar") {
    const calendar = resource.calendar;
    if (!calendar?.policy.ai) return null;
    ids.calendarAccountId = calendar.accountId;
    return agentRequestContext({ ws: narrowedCtx(scope, actor, { calendars: [calendar] }), ids });
  }
  if (agent === "drive") {
    const drive = resource.drive;
    if (!drive?.policy.ai) return null;
    ids.driveId = drive.driveId;
    return agentRequestContext({ ws: narrowedCtx(scope, actor, { drives: [drive] }), ids });
  }
  const stored = (await listWorkspaceMailboxes(scope.workspaceId)).find(
    (row) => row.id === resource.mailboxId,
  );
  if (!stored || !aiEnabled(stored)) return null;
  const mailbox = await toAgentMailbox(stored);
  if (!mailbox) return null;
  ids.mailboxId = mailbox.mailboxId;
  return agentRequestContext({ ws: narrowedCtx(scope, actor, { mailboxes: [mailbox] }), ids });
}
