import "server-only";
import type { ResolvedDrive } from "@/drive/aggregate";
import type { CalendarSourceError } from "@/types/calendar";
import type { DriveSourceError } from "@/types/drive";

import { listEvents } from "./calendar";
import { searchAcross } from "./drive";
import { searchMessages } from "./mail";
import type { Output } from "./output";
import type { EventValue, FileValue } from "./records";
import { findMemberMailOutput, listMembersOutput } from "./schema";
import type { WorkspaceCtx, WorkspaceMember } from "./scope";

export type MailDirection = "from" | "to" | "either";

function addressed(addresses: string[] | undefined, email: string): boolean {
  const needle = email.toLowerCase();
  return (addresses ?? []).some((a) => a.toLowerCase().includes(needle));
}

export async function listMembers(ctx: WorkspaceCtx): Promise<Output<typeof listMembersOutput>> {
  const members = await ctx.members();
  return {
    count: members.length,
    members: members.map((m) => ({
      memberId: m.userId,
      name: m.name,
      email: m.email,
      role: m.role,
    })),
  };
}

export async function findMemberMail(
  ctx: WorkspaceCtx,
  member: WorkspaceMember,
  args: { direction: MailDirection; limit: number },
): Promise<Output<typeof findMemberMailOutput>> {
  const address = member.email;

  const found = await searchMessages(ctx.mailboxes, address);
  const matched = found.emails
    .map((e) => ({
      mailboxId: e.mailboxId,
      mailbox: e.mailboxEmail,
      id: e.id,
      from: e.from ?? "",
      fromName: e.fromName,
      to: e.to ?? [],
      cc: e.cc,
      subject: e.subject ?? "",
      date: e.date ?? "",
      isRead: e.isRead ?? false,
      snippet: (e.snippet ?? "").slice(0, 120),
    }))
    .filter((e) => {
      const sent = e.from.toLowerCase().includes(address.toLowerCase());
      const received = addressed(e.to, address) || addressed(e.cc, address);
      if (args.direction === "from") return sent;
      if (args.direction === "to") return received;
      return sent || received;
    })
    .toSorted((a, b) => b.date.localeCompare(a.date))
    .slice(0, args.limit);

  return {
    member: { memberId: member.userId, name: member.name, email: address },
    direction: args.direction,
    count: matched.length,
    emails: matched.map(({ cc: _cc, ...rest }) => rest),
  };
}

export interface MemberRef {
  memberId: string;
  name: string;
  email: string;
}

export interface MemberFiles {
  member: MemberRef;
  drives: ResolvedDrive[];
  query?: string;
  files: FileValue[];
  errors: DriveSourceError[];
}

export interface MemberEvents {
  member: MemberRef;
  window: { timeMin: string; timeMax: string };
  events: EventValue[];
  errors: CalendarSourceError[];
}

function refOf(member: WorkspaceMember): MemberRef {
  return { memberId: member.userId, name: member.name, email: member.email };
}

export async function findMemberFiles(
  ctx: WorkspaceCtx,
  member: WorkspaceMember,
  args: { query?: string; limit: number },
): Promise<MemberFiles> {
  const drives = ctx.drives.filter((d) => d.ownerUserId === member.userId);
  if (drives.length === 0 || !args.query) {
    return { member: refOf(member), drives, files: [], errors: [] };
  }
  const found = await searchAcross(drives, args.query);
  return {
    member: refOf(member),
    drives,
    query: args.query,
    files: found.files.slice(0, args.limit),
    errors: found.errors,
  };
}

export async function findMemberEvents(
  ctx: WorkspaceCtx,
  member: WorkspaceMember,
  args: { timeMin: string; timeMax: string; max: number },
): Promise<MemberEvents | { error: string }> {
  if (ctx.calendars.length === 0) {
    return { error: "No calendar is connected to this workspace" };
  }
  const address = member.email.toLowerCase();
  const { events, errors } = await listEvents(ctx.calendars, {
    from: args.timeMin,
    to: args.timeMax,
    limit: args.max,
  });
  return {
    member: refOf(member),
    window: { timeMin: args.timeMin, timeMax: args.timeMax },
    events: events.filter(
      (e) =>
        e.organizer?.email.toLowerCase() === address ||
        (e.attendees ?? []).some((a) => a.email.toLowerCase() === address),
    ),
    errors,
  };
}
