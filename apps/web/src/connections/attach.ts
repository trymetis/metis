import "server-only";
import { type AuditActor, recordAuditEvent } from "@/audit";
import type { AuditDetail } from "@/types/audit";

import {
  attachAddressBook,
  getAddressBook,
  getAddressBookLink,
  upsertAddressBook,
} from "./address-book-store";
import { attachCalendar, getCalendar, getCalendarLink, upsertCalendar } from "./calendar-store";
import type { Connection } from "./connection-store";
import { attachDrive, getDrive, getDriveLink, upsertDrive } from "./drive-store";
import { attachMailbox, getMailbox, getMailboxLink, upsertMailbox } from "./mailbox-store";
import type { ConnectionResource } from "./types";

export type AttachResult =
  | { linkId: string; slug: string }
  | { error: string; reason: "not_found" | "conflict" };

type AttachArgs = { userId: string; workspaceId: string; by: AuditActor };

function serverDetail(server: string | null): AuditDetail {
  return server ? { server } : {};
}

async function attached(
  args: AttachArgs,
  resourceKind: ConnectionResource,
  target: { email: string; server: string | null },
  linked: AttachResult,
): Promise<AttachResult> {
  if ("error" in linked) return linked;
  await recordAuditEvent(args.by, {
    action: "resource.attached",
    resourceKind,
    workspaceId: args.workspaceId,
    targetUserId: args.userId,
    targetLabel: target.email,
    detail: serverDetail(target.server),
  });
  return linked;
}

export async function attachOwnedMailbox(
  args: AttachArgs & { mailboxId: string },
): Promise<AttachResult> {
  const target = await getMailbox(args.mailboxId, args.userId);
  if (!target || target.quarantinedAt) {
    return { error: "Mailbox not found", reason: "not_found" };
  }
  if (await getMailboxLink(target.id, args.workspaceId)) {
    return {
      error: "That mailbox is already in this workspace",
      reason: "conflict",
    };
  }
  return attached(
    args,
    "mailbox",
    target,
    await attachMailbox({
      mailboxId: target.id,
      email: target.email,
      workspaceId: args.workspaceId,
    }),
  );
}

export async function attachOwnedCalendar(
  args: AttachArgs & { calendarId: string },
): Promise<AttachResult> {
  const target = await getCalendar(args.calendarId, args.userId);
  if (!target || target.quarantinedAt) {
    return { error: "Calendar not found", reason: "not_found" };
  }
  if (await getCalendarLink(target.id, args.workspaceId)) {
    return {
      error: "That calendar is already in this workspace",
      reason: "conflict",
    };
  }
  return attached(
    args,
    "calendar",
    target,
    await attachCalendar({
      calendarId: target.id,
      email: target.email,
      workspaceId: args.workspaceId,
    }),
  );
}

export async function attachOwnedDrive(
  args: AttachArgs & { driveId: string },
): Promise<AttachResult> {
  const target = await getDrive(args.driveId, args.userId);
  if (!target || target.quarantinedAt) {
    return { error: "Drive not found", reason: "not_found" };
  }
  if (await getDriveLink(target.id, args.workspaceId)) {
    return {
      error: "That drive is already in this workspace",
      reason: "conflict",
    };
  }
  return attached(
    args,
    "drive",
    target,
    await attachDrive({ driveId: target.id, email: target.email, workspaceId: args.workspaceId }),
  );
}

export async function attachOwnedAddressBook(
  args: AttachArgs & { addressBookId: string },
): Promise<AttachResult> {
  const target = await getAddressBook(args.addressBookId, args.userId);
  if (!target || target.quarantinedAt) {
    return { error: "Address book not found", reason: "not_found" };
  }
  if (await getAddressBookLink(target.id, args.workspaceId)) {
    return {
      error: "That address book is already in this workspace",
      reason: "conflict",
    };
  }
  return attached(
    args,
    "addressbook",
    target,
    await attachAddressBook({
      addressBookId: target.id,
      email: target.email,
      workspaceId: args.workspaceId,
    }),
  );
}

export async function addConnectionResource(args: {
  account: Connection;
  resource: ConnectionResource;
  workspaceId: string | null;
  by: AuditActor;
}): Promise<{ resourceId: string; slug: string | null }> {
  const added = await addResource(args);
  const { provider, server, userId } = args.account;
  await recordAuditEvent(args.by, {
    action: "resource.connected",
    resourceKind: args.resource,
    targetUserId: userId,
    targetLabel: added.email,
    detail: { provider, ...serverDetail(server) },
  });
  if (added.attached && args.workspaceId) {
    await recordAuditEvent(args.by, {
      action: "resource.attached",
      resourceKind: args.resource,
      workspaceId: args.workspaceId,
      targetUserId: userId,
      targetLabel: added.email,
      detail: serverDetail(server),
    });
  }
  return { resourceId: added.resourceId, slug: added.slug };
}

type Added = { resourceId: string; email: string; slug: string | null; attached: boolean };

async function linkOnce(
  existing: { slug: string } | null | undefined,
  attach: () => Promise<{ slug: string }>,
): Promise<{ slug: string; attached: boolean }> {
  if (existing) return { slug: existing.slug, attached: false };
  return { slug: (await attach()).slug, attached: true };
}

async function addResource(args: {
  account: Connection;
  resource: ConnectionResource;
  workspaceId: string | null;
}): Promise<Added> {
  const { account, resource, workspaceId } = args;
  switch (resource) {
    case "mailbox": {
      const box = await upsertMailbox(account);
      const base = { resourceId: box.id, email: box.email };
      if (!workspaceId) return { ...base, slug: null, attached: false };
      const link = await linkOnce(await getMailboxLink(box.id, workspaceId), () =>
        attachMailbox({ mailboxId: box.id, email: box.email, workspaceId }),
      );
      return { ...base, ...link };
    }
    case "calendar": {
      const cal = await upsertCalendar(account);
      const base = { resourceId: cal.id, email: cal.email };
      if (!workspaceId) return { ...base, slug: null, attached: false };
      const link = await linkOnce(await getCalendarLink(cal.id, workspaceId), () =>
        attachCalendar({ calendarId: cal.id, email: cal.email, workspaceId }),
      );
      return { ...base, ...link };
    }
    case "drive": {
      const disk = await upsertDrive(account);
      const base = { resourceId: disk.id, email: disk.email };
      if (!workspaceId) return { ...base, slug: null, attached: false };
      const link = await linkOnce(await getDriveLink(disk.id, workspaceId), () =>
        attachDrive({ driveId: disk.id, email: disk.email, workspaceId }),
      );
      return { ...base, ...link };
    }
    case "addressbook": {
      const book = await upsertAddressBook(account);
      const base = { resourceId: book.id, email: book.email };
      if (!workspaceId) return { ...base, slug: null, attached: false };
      const link = await linkOnce(await getAddressBookLink(book.id, workspaceId), () =>
        attachAddressBook({ addressBookId: book.id, email: book.email, workspaceId }),
      );
      return { ...base, ...link };
    }
    default:
      return resource satisfies never;
  }
}
