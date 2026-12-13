"use client";

import { skipToken, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { addressBookName } from "@/connections/address-book-name";
import { calendarName } from "@/connections/calendar-name";
import { driveName } from "@/drive/name";
import { type MailboxEmailMap, useMailboxEmails } from "@/hooks/use-mailbox-emails";
import { useWorkspaceScope } from "@/hooks/use-workspace-path";
import { rpc } from "@/lib/orpc";
import type { Names } from "@/mastra/roster/entry";

export interface ResourceNames {
  mailboxes: MailboxEmailMap;
  drives: Record<string, string>;
  calendars: Record<string, string>;
  addressBooks: Record<string, string>;
  members: Record<string, string>;
}

const NO_NAMES: Record<string, string> = {};

export function useResourceNames(): ResourceNames {
  const mailboxes = useMailboxEmails();
  const { workspaceSlug } = useWorkspaceScope();
  const input = workspaceSlug ? { workspaceSlug } : skipToken;
  const drives =
    useQuery(
      rpc.workspaceDrives.list.queryOptions({
        input,
        staleTime: 60_000,
        select: (res) =>
          Object.fromEntries(res.drives.map((d) => [d.driveId, driveName(d, res.drives)])),
      }),
    ).data ?? NO_NAMES;
  const calendars =
    useQuery(
      rpc.workspaceCalendars.list.queryOptions({
        input,
        staleTime: 60_000,
        select: (res) =>
          Object.fromEntries(
            res.calendars.map((c) => [c.calendarId, calendarName(c, res.calendars)]),
          ),
      }),
    ).data ?? NO_NAMES;
  const addressBooks =
    useQuery(
      rpc.workspaceAddressBooks.list.queryOptions({
        input,
        staleTime: 60_000,
        select: (res) =>
          Object.fromEntries(
            res.addressBooks.map((b) => [b.addressBookId, addressBookName(b, res.addressBooks)]),
          ),
      }),
    ).data ?? NO_NAMES;
  const members =
    useQuery(
      rpc.workspaces.listMembers.queryOptions({
        input,
        staleTime: 60_000,
        select: (res) => Object.fromEntries(res.members.map((m) => [m.userId, m.name || m.email])),
      }),
    ).data ?? NO_NAMES;
  return useMemo(
    () => ({ mailboxes, drives, calendars, addressBooks, members }),
    [mailboxes, drives, calendars, addressBooks, members],
  );
}

function named(map: Record<string, string>, id: string | undefined, fallback: string): string {
  if (!id) return fallback;
  return map[id] ?? id;
}

export function namesOf(names: ResourceNames): Names {
  return {
    mailbox: (id) => named(names.mailboxes, id, "this mailbox"),
    drive: (id) => named(names.drives, id, "this drive"),
    calendarAccount: (id) => named(names.calendars, id, "this calendar"),
    addressBook: (id) => named(names.addressBooks, id, "this address book"),
    member: (id) => named(names.members, id, "this member"),
  };
}
