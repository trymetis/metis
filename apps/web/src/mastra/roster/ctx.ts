import "server-only";
import type { Simplify } from "type-fest";
import type { z } from "zod";

import type { ResolvedCalendar } from "@/calendar/aggregate";
import type { ResolvedAddressBook } from "@/contacts/aggregate";
import { type DriveSurface, driveSurfaceFor } from "@/drive/aggregate";
import type { McpWorkspace } from "@/mcp/workspaces";
import type { AccountCtx } from "@/ops/account";
import type { AgentMailbox, WorkspaceCtx, WorkspaceMember } from "@/ops/scope";

import { ToolRefusal } from "../toolkit/resolve";
import { CTX_KEYS, type CtxKey } from "./entry";
import { type AgentsOf, type CtxOf, type ToolKey, toolEntry } from "./keys";

interface Targets {
  workspaceId: { ws: WorkspaceCtx };
  mailboxId: { mailbox: AgentMailbox };
  driveId: { drive: DriveSurface };
  calendarAccountId: { calendarAccount: ResolvedCalendar };
  addressBookId: { addressBook: ResolvedAddressBook };
  memberId: { member: WorkspaceMember };
}

type Partialize<T> = { [P in keyof T]: T[P] | undefined };

type CtxValue<S> = S extends z.ZodType<infer T> ? T : never;

type Part<C, K extends CtxKey> = K extends keyof C
  ? undefined extends CtxValue<C[K]>
    ? Partialize<Targets[K]>
    : Targets[K]
  : unknown;

export type ResolvedCtx<C> = Part<C, "workspaceId"> &
  Part<C, "mailboxId"> &
  Part<C, "driveId"> &
  Part<C, "calendarAccountId"> &
  Part<C, "addressBookId"> &
  Part<C, "memberId">;

type McpExtras<K extends ToolKey> = [AgentsOf<K>] extends ["mcp"]
  ? {
      account: AccountCtx;
      reachable: () => Promise<McpWorkspace[]>;
    } & ("workspaceId" extends keyof CtxOf<K> ? { workspace: McpWorkspace } : unknown)
  : unknown;

export type ToolCtx<K extends ToolKey> = Simplify<ResolvedCtx<CtxOf<K>> & McpExtras<K>>;

export interface Scope {
  ws?: WorkspaceCtx;
  account?: AccountCtx;
  workspace?: McpWorkspace;
  reachable?: () => Promise<McpWorkspace[]>;
}

export type CtxIds = Partial<Record<CtxKey, string>>;

function referenceHint(ws: WorkspaceCtx, type: string): string {
  return ws.actor.kind === "session"
    ? ` If it came from an inline <@${type}:…> reference, tell the user that reference is no longer available.`
    : "";
}

function mailboxIn(ws: WorkspaceCtx, mailboxId: string): AgentMailbox {
  const mailbox = ws.mailboxes.find((m) => m.mailboxId === mailboxId);
  if (mailbox) return mailbox;
  throw new ToolRefusal(
    `Unknown mailboxId "${mailboxId}" — not a mailbox you can reach in this workspace.${referenceHint(
      ws,
      "mailbox",
    )} Otherwise pick from these, which are all of them: ${
      ws.mailboxes.map((m) => `${m.mailboxId} (${m.email})`).join(", ") || "none"
    }`,
  );
}

function driveIn(ws: WorkspaceCtx, driveId: string): DriveSurface {
  const drive = ws.drives.find((d) => d.driveId === driveId);
  if (drive) return driveSurfaceFor(drive);
  throw new ToolRefusal(
    `Unknown driveId "${driveId}" — not a drive you can reach in this workspace.${referenceHint(
      ws,
      "file",
    )} Otherwise pick from these, which are all of them: ${
      ws.drives.map((d) => `${d.driveId} (${d.email})`).join(", ") || "none"
    }`,
  );
}

function calendarChoices(ws: WorkspaceCtx): string {
  return ws.calendars.map((c) => `${c.accountId} (${c.accountEmail})`).join(", ") || "none";
}

function calendarIn(ws: WorkspaceCtx, accountId: string): ResolvedCalendar {
  const account = ws.calendars.find((c) => c.accountId === accountId);
  if (account) return account;
  throw new ToolRefusal(
    `Unknown calendarAccountId "${accountId}" — not an account you can reach here.${referenceHint(
      ws,
      "calendar",
    )} These are all of them: ${calendarChoices(ws)}`,
  );
}

export function soleCalendar(
  ws: WorkspaceCtx,
  account: ResolvedCalendar | undefined,
): ResolvedCalendar {
  if (account) return account;
  const only = ws.calendars.length === 1 ? ws.calendars[0] : undefined;
  if (only) return only;
  throw new ToolRefusal(`Pass calendarAccountId. These are all of them: ${calendarChoices(ws)}`);
}

function addressBookChoices(ws: WorkspaceCtx): string {
  return ws.addressBooks.map((a) => `${a.accountId} (${a.accountEmail})`).join(", ");
}

function addressBookIn(ws: WorkspaceCtx, accountId: string): ResolvedAddressBook {
  const account = ws.addressBooks.find((a) => a.accountId === accountId);
  if (account) return account;
  if (ws.addressBooks.length === 0) {
    throw new ToolRefusal("No address book with AI turned on is reachable here.");
  }
  throw new ToolRefusal(
    `Unknown addressBookId "${accountId}" — not an address book you can reach here.${referenceHint(
      ws,
      "addressbook",
    )} These are all of them: ${addressBookChoices(ws)}`,
  );
}

export function soleAddressBook(
  ws: WorkspaceCtx,
  account: ResolvedAddressBook | undefined,
): ResolvedAddressBook {
  if (account) return account;
  if (ws.addressBooks.length === 0) {
    throw new ToolRefusal("No address book with AI turned on is reachable here.");
  }
  const only = ws.addressBooks.length === 1 ? ws.addressBooks[0] : undefined;
  if (only) return only;
  throw new ToolRefusal(`Pass addressBookId. These are all of them: ${addressBookChoices(ws)}`);
}

async function memberIn(ws: WorkspaceCtx, memberId: string): Promise<WorkspaceMember> {
  const members = await ws.members();
  const member = members.find((m) => m.userId === memberId);
  if (member) return member;
  throw new ToolRefusal(
    `Unknown memberId "${memberId}" — nobody with that id is in this workspace.${referenceHint(
      ws,
      "member",
    )} Otherwise pick from these, which are all of them: ${members
      .map((m) => `${m.userId} (${m.email})`)
      .join(", ")}`,
  );
}

function required(key: CtxKey, value: string | undefined): string {
  if (value) return value;
  throw new ToolRefusal(`Pass ${key}.`);
}

function inWorkspace(ws: WorkspaceCtx | undefined): WorkspaceCtx {
  if (!ws) throw new Error("A workspace-scoped tool ran without a workspace");
  return ws;
}

export async function resolveCtx(
  declared: Partial<Record<CtxKey, z.ZodType>>,
  scope: Scope,
  ids: CtxIds,
): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {
    account: scope.account,
    workspace: scope.workspace,
    reachable: scope.reachable,
  };
  const optional = (key: CtxKey) => declared[key]?.safeParse(undefined).success === true;

  for (const key of Object.keys(declared)) {
    switch (key) {
      case "workspaceId":
        out.ws = inWorkspace(scope.ws);
        break;
      case "mailboxId": {
        const id = optional(key) ? ids[key] : required(key, ids[key]);
        out.mailbox = id ? mailboxIn(inWorkspace(scope.ws), id) : undefined;
        break;
      }
      case "driveId": {
        const id = optional(key) ? ids[key] : required(key, ids[key]);
        out.drive = id ? driveIn(inWorkspace(scope.ws), id) : undefined;
        break;
      }
      case "calendarAccountId": {
        const id = optional(key) ? ids[key] : required(key, ids[key]);
        out.calendarAccount = id ? calendarIn(inWorkspace(scope.ws), id) : undefined;
        break;
      }
      case "addressBookId": {
        const id = optional(key) ? ids[key] : required(key, ids[key]);
        out.addressBook = id ? addressBookIn(inWorkspace(scope.ws), id) : undefined;
        break;
      }
      case "memberId":
        // oxlint-disable-next-line eslint/no-await-in-loop -- one member lookup per call, after the cheaper ids resolved
        out.member = await memberIn(inWorkspace(scope.ws), required(key, ids[key]));
        break;
    }
  }
  return out;
}

const TARGET_OF: Record<CtxKey, string> = {
  workspaceId: "ws",
  mailboxId: "mailbox",
  driveId: "drive",
  calendarAccountId: "calendarAccount",
  addressBookId: "addressBook",
  memberId: "member",
};

export function isToolCtx<K extends ToolKey>(key: K, value: object): value is ToolCtx<K> {
  const entry = toolEntry(key);
  const resolved = new Map(Object.entries(value));
  for (const ctxKey of CTX_KEYS) {
    const schema = entry.ctx[ctxKey];
    if (!schema) continue;
    const target = TARGET_OF[ctxKey];
    const optional = schema.safeParse(undefined).success;
    if (optional ? !resolved.has(target) : resolved.get(target) === undefined) return false;
  }
  const mcpOnly = entry.allowedAgents.every((agent) => agent === "mcp");
  if (!mcpOnly) return true;
  if (!resolved.get("account") || !resolved.get("reachable")) return false;
  return entry.ctx.workspaceId === undefined || resolved.get("workspace") !== undefined;
}
