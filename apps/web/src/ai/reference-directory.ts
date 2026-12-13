import "server-only";
import type { WorkspaceUserSession } from "@/auth/session";
import {
  accountNameIn,
  isCalendarVisible,
  type ResolvedCalendar,
  resolvedCalendarName,
} from "@/calendar/aggregate";
import { workspaceCalendarAccounts } from "@/calendar/session";
import type { MailProvider } from "@/connections/types";
import {
  isBookVisible,
  type ResolvedAddressBook,
  resolvedAddressBookName,
} from "@/contacts/aggregate";
import { workspaceAddressBookAccounts } from "@/contacts/session";
import { driveSurfaceFor, type ResolvedDrive } from "@/drive/aggregate";
import { DRIVE_PROVIDER_LABELS, driveName } from "@/drive/name";
import { workspaceDrives } from "@/drive/session";
import { adapterForMailbox, type ResolvedMailbox } from "@/mail/aggregate";
import { type CustomLabel, LABEL_OPTIONS, resolveLabelName } from "@/mail/label-meta";
import { mailSessionFor } from "@/mail/session";
import { getEvent, listCalendars, listEvents } from "@/ops/calendar";
import { getContact, listAddressBooks, searchContacts } from "@/ops/contacts";
import { getFile, searchFiles } from "@/ops/drive";
import { customLabelsIn } from "@/ops/labels";
import { cachedSubjects, getMessage, type MailHandle, searchMessages } from "@/ops/mail";
import { MAIL_FOLDERS } from "@/types/mail";
import { listWorkspaceMembers } from "@/workspace";
import { aiEnabled } from "@/workspace/policy";

import {
  type AgentReference,
  packReferenceId,
  type ReferenceType,
  type ResolvedReference,
  unpackReferenceId,
} from "./references";

const SUGGEST_EVENT_WINDOW_BACK_DAYS = 30;
const SUGGEST_EVENT_WINDOW_FORWARD_DAYS = 120;
const MIN_REMOTE_QUERY = 3;
const MAX_HYDRATIONS = 24;

export interface ReferenceMailbox {
  mailboxId: string;
  email: string;
  provider: MailProvider;
  handle: () => Promise<MailHandle>;
}

export interface ReferenceScope {
  workspaceId: string;
  types: readonly ReferenceType[];
  mailboxes: ReferenceMailbox[];
  calendars: ResolvedCalendar[];
  drives: ResolvedDrive[];
  addressBooks: ResolvedAddressBook[];
}

function referenceMailbox(mailbox: ResolvedMailbox): ReferenceMailbox {
  return {
    mailboxId: mailbox.mailboxId,
    email: mailbox.mailboxEmail,
    provider: mailbox.provider,
    handle: async () => ({
      mailboxId: mailbox.mailboxId,
      email: mailbox.mailboxEmail,
      adapter: await adapterForMailbox(mailbox),
    }),
  };
}

export interface ReferenceDetail extends ResolvedReference {
  toolArgs: Record<string, string>;
}

export interface ReferenceGroup {
  type: ReferenceType;
  items: ResolvedReference[];
}

export interface ReferenceResolution {
  resolved: ReferenceDetail[];
  unresolved: AgentReference[];
}

export async function workspaceReferenceScope(
  appUser: WorkspaceUserSession,
  types: readonly ReferenceType[],
): Promise<ReferenceScope> {
  const [mail, calendars, drives, addressBooks] = await Promise.all([
    mailSessionFor(appUser, "all"),
    workspaceCalendarAccounts(appUser.workspaceId),
    workspaceDrives(appUser.userId, appUser.workspaceId),
    workspaceAddressBookAccounts(appUser.workspaceId),
  ]);

  return {
    workspaceId: appUser.workspaceId,
    types,
    mailboxes: mail ? mail.mailboxes.filter(aiEnabled).map(referenceMailbox) : [],
    calendars: calendars.filter(aiEnabled),
    drives: drives.filter(aiEnabled),
    addressBooks: addressBooks.filter(aiEnabled),
  };
}

function wants(scope: ReferenceScope, type: ReferenceType): boolean {
  return scope.types.includes(type);
}

function matches(query: string, ...fields: (string | undefined)[]): boolean {
  if (!query) return true;
  const needle = query.toLowerCase();
  return fields.some((f) => f?.toLowerCase().includes(needle));
}

function mailboxOf(scope: ReferenceScope, mailboxId: string) {
  return scope.mailboxes.find((m) => m.mailboxId === mailboxId) ?? null;
}

function calendarAccountOf(scope: ReferenceScope, accountId: string) {
  return scope.calendars.find((c) => c.accountId === accountId) ?? null;
}

async function customLabels(scope: ReferenceScope): Promise<CustomLabel[]> {
  const ids = scope.mailboxes.map((m) => m.mailboxId);
  if (ids.length === 0) return [];
  return customLabelsIn(ids);
}

function labelCandidates(custom: CustomLabel[]) {
  const seen = new Set<string>();
  const out: { key: string; name: string }[] = [];
  for (const { key, name } of [...LABEL_OPTIONS, ...custom]) {
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, name });
  }
  return out;
}

function eventWindow(): { from: string; to: string } {
  const now = Date.now();
  const day = 86_400_000;
  return {
    from: new Date(now - SUGGEST_EVENT_WINDOW_BACK_DAYS * day).toISOString(),
    to: new Date(now + SUGGEST_EVENT_WINDOW_FORWARD_DAYS * day).toISOString(),
  };
}

function suggestMailboxes(
  scope: ReferenceScope,
  query: string,
  limit: number,
): ResolvedReference[] {
  return scope.mailboxes
    .filter((m) => matches(query, m.email))
    .slice(0, limit)
    .map((m) => ({
      type: "mailbox" as const,
      id: m.mailboxId,
      label: m.email,
      detail: m.provider,
    }));
}

async function suggestCalendars(
  scope: ReferenceScope,
  query: string,
  limit: number,
): Promise<ResolvedReference[]> {
  if (scope.calendars.length === 0) return [];
  const { calendars } = await listCalendars(scope.calendars);
  return calendars
    .filter((c) => matches(query, c.name, c.accountEmail))
    .slice(0, limit)
    .map((c) => ({
      type: "calendar" as const,
      id: packReferenceId(c.calendarAccountId, c.calendarId),
      label: c.name,
      detail: accountNameIn(scope.calendars, c.calendarAccountId, c.accountEmail),
    }));
}

function suggestDrives(scope: ReferenceScope, query: string, limit: number): ResolvedReference[] {
  return scope.drives
    .filter((d) => matches(query, driveName(d, scope.drives), d.email, d.driveSlug))
    .slice(0, limit)
    .map((d) => ({
      type: "drive" as const,
      id: d.driveId,
      label: driveName(d, scope.drives),
      detail: DRIVE_PROVIDER_LABELS[d.provider],
    }));
}

async function suggestMembers(
  scope: ReferenceScope,
  query: string,
  limit: number,
): Promise<ResolvedReference[]> {
  const members = await listWorkspaceMembers(scope.workspaceId);
  return members
    .filter((m) => matches(query, m.name, m.email))
    .slice(0, limit)
    .map((m) => ({
      type: "member" as const,
      id: m.userId,
      label: m.name || m.email,
      detail: m.email,
    }));
}

async function suggestEmails(
  scope: ReferenceScope,
  query: string,
  limit: number,
): Promise<ResolvedReference[]> {
  if (query.length < MIN_REMOTE_QUERY || scope.mailboxes.length === 0) {
    return [];
  }
  const perMailbox = Math.max(2, Math.ceil(limit / scope.mailboxes.length));
  const groups = await Promise.all(
    scope.mailboxes.map(async (mailbox) => {
      try {
        const { emails } = await searchMessages([await mailbox.handle()], query);
        return emails.slice(0, perMailbox).map((email) => ({
          type: "email" as const,
          id: packReferenceId(mailbox.mailboxId, email.id),
          label: email.subject || "(no subject)",
          detail: `${email.fromName || email.from || ""} · ${mailbox.email}`,
          date: email.date ?? "",
        }));
      } catch {
        return [];
      }
    }),
  );

  return groups
    .flat()
    .toSorted((a, b) => b.date.localeCompare(a.date))
    .slice(0, limit)
    .map(({ date: _date, ...item }) => item);
}

async function suggestEvents(
  scope: ReferenceScope,
  query: string,
  limit: number,
): Promise<ResolvedReference[]> {
  if (query.length < MIN_REMOTE_QUERY || scope.calendars.length === 0) {
    return [];
  }
  const { events } = await listEvents(scope.calendars, {
    ...eventWindow(),
    query,
    limit: limit * 2,
  });

  return events
    .filter((e) => matches(query, e.title, e.location))
    .slice(0, limit)
    .map((e) => ({
      type: "event" as const,
      id: packReferenceId(e.accountId, e.calendarId, e.id),
      label: e.title || "(untitled event)",
      detail: `${e.start} · ${
        e.calendarName ?? accountNameIn(scope.calendars, e.accountId, e.accountEmail ?? "")
      }`.trim(),
    }));
}

async function suggestLabels(
  scope: ReferenceScope,
  query: string,
  limit: number,
): Promise<ResolvedReference[]> {
  const custom = await customLabels(scope);
  return labelCandidates(custom)
    .filter((l) => matches(query, l.name, l.key))
    .slice(0, limit)
    .map((l) => ({
      type: "label" as const,
      id: l.key,
      label: l.name,
      detail: l.key,
    }));
}

function suggestFolders(query: string, limit: number): ResolvedReference[] {
  return MAIL_FOLDERS.filter((f) => matches(query, f))
    .slice(0, limit)
    .map((f) => ({
      type: "folder" as const,
      id: f,
      label: f.charAt(0).toUpperCase() + f.slice(1),
    }));
}

async function suggestFiles(
  scope: ReferenceScope,
  query: string,
  limit: number,
): Promise<ResolvedReference[]> {
  if (scope.drives.length === 0 || !query) return [];

  const groups = await Promise.all(
    scope.drives.map((drive) =>
      searchFiles(driveSurfaceFor(drive), { query })
        .then((listing) => listing.files)
        .catch(() => []),
    ),
  );

  return groups
    .flat()
    .filter((entry) => entry.kind === "file")
    .slice(0, limit)
    .map((entry) => {
      const drive = scope.drives.find((d) => d.driveId === entry.driveId);
      return {
        type: "file" as const,
        id: packReferenceId(entry.driveId, entry.id),
        label: entry.name,
        detail: drive ? driveName(drive, scope.drives) : entry.driveSlug,
      };
    });
}

async function suggestAddressBooks(
  scope: ReferenceScope,
  query: string,
  limit: number,
): Promise<ResolvedReference[]> {
  if (scope.addressBooks.length === 0) return [];
  const { books } = await listAddressBooks(scope.addressBooks);
  return books
    .filter((b) => matches(query, b.name, b.accountEmail))
    .slice(0, limit)
    .map((b) => {
      const account = scope.addressBooks.find((a) => a.accountId === b.addressBookId);
      return {
        type: "addressbook" as const,
        id: packReferenceId(b.addressBookId, b.bookId),
        label: b.name,
        detail: account ? resolvedAddressBookName(account, scope.addressBooks) : b.accountEmail,
      };
    });
}

async function suggestContactRefs(
  scope: ReferenceScope,
  query: string,
  limit: number,
): Promise<ResolvedReference[]> {
  if (query.length < MIN_REMOTE_QUERY || scope.addressBooks.length === 0) return [];
  const { contacts } = await searchContacts(scope.addressBooks, { query, limit });
  return contacts.map((c) => ({
    type: "contact" as const,
    id: packReferenceId(c.addressBookId, c.bookId, c.id),
    label: c.name.display || c.emails[0]?.value || "Contact",
    detail: c.emails[0]?.value ?? c.bookName,
  }));
}

export async function suggestReferences(
  scope: ReferenceScope,
  query: string,
  limit: number,
): Promise<ReferenceGroup[]> {
  const trimmed = query.trim();

  const tasks = scope.types.map(async (type): Promise<ReferenceGroup> => {
    switch (type) {
      case "mailbox":
        return { type, items: suggestMailboxes(scope, trimmed, limit) };
      case "calendar":
        return { type, items: await suggestCalendars(scope, trimmed, limit) };
      case "drive":
        return { type, items: suggestDrives(scope, trimmed, limit) };
      case "member":
        return { type, items: await suggestMembers(scope, trimmed, limit) };
      case "email":
        return { type, items: await suggestEmails(scope, trimmed, limit) };
      case "event":
        return { type, items: await suggestEvents(scope, trimmed, limit) };
      case "label":
        return { type, items: await suggestLabels(scope, trimmed, limit) };
      case "folder":
        return { type, items: suggestFolders(trimmed, limit) };
      case "file":
        return { type, items: await suggestFiles(scope, trimmed, limit) };
      case "addressbook":
        return { type, items: await suggestAddressBooks(scope, trimmed, limit) };
      case "contact":
        return { type, items: await suggestContactRefs(scope, trimmed, limit) };
    }
  });

  const groups = await Promise.all(tasks);
  return groups.filter((g) => g.items.length > 0);
}

function resolveMailbox(scope: ReferenceScope, ref: AgentReference): ReferenceDetail | null {
  const mailbox = mailboxOf(scope, ref.id);
  if (!mailbox) return null;
  return {
    ...ref,
    label: mailbox.email,
    detail: mailbox.provider,
    toolArgs: { mailboxId: mailbox.mailboxId },
  };
}

function resolveDrive(scope: ReferenceScope, ref: AgentReference): ReferenceDetail | null {
  const drive = scope.drives.find((d) => d.driveId === ref.id);
  if (!drive) return null;
  return {
    ...ref,
    label: driveName(drive, scope.drives),
    detail: DRIVE_PROVIDER_LABELS[drive.provider],
    toolArgs: { driveId: drive.driveId },
  };
}

function resolveMember(
  ref: AgentReference,
  members: Awaited<ReturnType<typeof listWorkspaceMembers>>,
): ReferenceDetail | null {
  const member = members.find((m) => m.userId === ref.id);
  if (!member) return null;
  return {
    ...ref,
    label: member.name || member.email,
    detail: member.email,
    toolArgs: { memberId: member.userId, email: member.email },
  };
}

function resolveFolder(ref: AgentReference): ReferenceDetail | null {
  if (!(MAIL_FOLDERS as readonly string[]).includes(ref.id)) return null;
  return {
    ...ref,
    label: ref.id.charAt(0).toUpperCase() + ref.id.slice(1),
    toolArgs: { folder: ref.id },
  };
}

function resolveLabel(
  ref: AgentReference,
  keys: Set<string>,
  custom: CustomLabel[],
): ReferenceDetail | null {
  if (!keys.has(ref.id)) return null;
  return {
    ...ref,
    label: resolveLabelName(ref.id, custom),
    detail: ref.id,
    toolArgs: { label: ref.id },
  };
}

interface EmailRefEntry {
  detail: ReferenceDetail;
  mailbox: ReferenceMailbox;
  messageId: string;
}

interface EventRefEntry {
  detail: ReferenceDetail;
  account: ResolvedCalendar;
  calendarId: string;
  eventId: string;
}

interface CalendarRefEntry {
  detail: ReferenceDetail;
  calendarId: string;
}

function resolveEmailRef(scope: ReferenceScope, ref: AgentReference): EmailRefEntry | null {
  const parts = unpackReferenceId(ref.id, 2);
  if (!parts) return null;
  const [mailboxId, messageId] = parts;
  const mailbox = mailboxOf(scope, mailboxId);
  if (!mailbox) return null;
  return {
    mailbox,
    messageId,
    detail: {
      ...ref,
      label: "Email",
      detail: mailbox.email,
      toolArgs: { mailboxId, id: messageId },
    },
  };
}

function resolveEventRef(scope: ReferenceScope, ref: AgentReference): EventRefEntry | null {
  const parts = unpackReferenceId(ref.id, 3);
  if (!parts) return null;
  const [accountId, calendarId, eventId] = parts;
  const account = calendarAccountOf(scope, accountId);
  if (!account || !isCalendarVisible(account, calendarId)) return null;
  return {
    account,
    calendarId,
    eventId,
    detail: {
      ...ref,
      label: "Event",
      detail: resolvedCalendarName(account, scope.calendars),
      toolArgs: { calendarAccountId: accountId, calendarId, eventId },
    },
  };
}

function resolveCalendarRef(scope: ReferenceScope, ref: AgentReference): CalendarRefEntry | null {
  const parts = unpackReferenceId(ref.id, 2);
  if (!parts) return null;
  const [accountId, calendarId] = parts;
  const account = calendarAccountOf(scope, accountId);
  if (!account || !isCalendarVisible(account, calendarId)) return null;
  return {
    calendarId,
    detail: {
      ...ref,
      label: calendarId,
      detail: resolvedCalendarName(account, scope.calendars),
      toolArgs: { calendarAccountId: accountId, calendarId },
    },
  };
}

async function hydrateEmails(entries: EmailRefEntry[]): Promise<void> {
  if (entries.length === 0) return;

  const cached = await cachedSubjects(
    entries.map((e) => ({
      mailboxId: e.mailbox.mailboxId,
      providerMessageId: e.messageId,
    })),
  );

  const misses: typeof entries = [];
  for (const entry of entries) {
    const hit = cached.get(`${entry.mailbox.mailboxId}:${entry.messageId}`);
    if (hit) {
      entry.detail.label = hit.subject || "(no subject)";
      entry.detail.detail = `${hit.sender} · ${entry.mailbox.email}`;
    } else {
      misses.push(entry);
    }
  }

  await Promise.all(
    misses.slice(0, MAX_HYDRATIONS).map(async (entry) => {
      try {
        const message = await getMessage(await entry.mailbox.handle(), entry.messageId, {
          lookupAttachments: false,
        });
        entry.detail.label = message.subject || "(no subject)";
        entry.detail.detail = `${message.fromName || message.from || ""} · ${
          entry.mailbox.email
        }`.replace(/^ · /, "");
      } catch {
        entry.detail.label = "Email";
      }
    }),
  );
}

async function hydrateCalendars(scope: ReferenceScope, entries: CalendarRefEntry[]): Promise<void> {
  if (entries.length === 0) return;
  const { calendars } = await listCalendars(scope.calendars);
  for (const entry of entries) {
    const found = calendars.find((c) => c.calendarId === entry.calendarId);
    if (found) entry.detail.label = found.name;
  }
}

async function hydrateEvents(scope: ReferenceScope, entries: EventRefEntry[]): Promise<void> {
  await Promise.all(
    entries.slice(0, MAX_HYDRATIONS).map(async (entry) => {
      try {
        const event = await getEvent(entry.account, entry.calendarId, entry.eventId);
        entry.detail.label = event.title || "(untitled event)";
        entry.detail.detail = `${event.start} · ${
          event.calendarName ?? resolvedCalendarName(entry.account, scope.calendars)
        }`;
      } catch {
        entry.detail.label = "Event";
      }
    }),
  );
}

export async function resolveReferences(
  scope: ReferenceScope,
  refs: readonly AgentReference[],
  opts: { hydrate: boolean },
): Promise<ReferenceResolution> {
  const resolved: ReferenceDetail[] = [];
  const unresolved: AgentReference[] = [];

  const emails: EmailRefEntry[] = [];
  const events: EventRefEntry[] = [];
  const calendars: CalendarRefEntry[] = [];
  const files: AgentReference[] = [];
  const contactRefs: AgentReference[] = [];
  const bookDetails: ReferenceDetail[] = [];

  const needsLabels = refs.some((r) => r.type === "label");
  const needsMembers = refs.some((r) => r.type === "member");

  const [custom, members] = await Promise.all([
    needsLabels && wants(scope, "label") ? customLabels(scope) : [],
    needsMembers && wants(scope, "member") ? listWorkspaceMembers(scope.workspaceId) : [],
  ]);
  const labelKeys = new Set<string>([
    ...LABEL_OPTIONS.map((l) => l.key),
    ...custom.map((l) => l.key),
  ]);

  for (const ref of refs) {
    if (!wants(scope, ref.type)) {
      unresolved.push(ref);
      continue;
    }

    switch (ref.type) {
      case "mailbox": {
        const detail = resolveMailbox(scope, ref);
        if (detail) resolved.push(detail);
        else unresolved.push(ref);
        break;
      }
      case "drive": {
        const detail = resolveDrive(scope, ref);
        if (detail) resolved.push(detail);
        else unresolved.push(ref);
        break;
      }
      case "member": {
        const detail = resolveMember(ref, members);
        if (detail) resolved.push(detail);
        else unresolved.push(ref);
        break;
      }
      case "folder": {
        const detail = resolveFolder(ref);
        if (detail) resolved.push(detail);
        else unresolved.push(ref);
        break;
      }
      case "label": {
        const detail = resolveLabel(ref, labelKeys, custom);
        if (detail) resolved.push(detail);
        else unresolved.push(ref);
        break;
      }
      case "email": {
        const entry = resolveEmailRef(scope, ref);
        if (!entry) {
          unresolved.push(ref);
          break;
        }
        resolved.push(entry.detail);
        emails.push(entry);
        break;
      }
      case "event": {
        const entry = resolveEventRef(scope, ref);
        if (!entry) {
          unresolved.push(ref);
          break;
        }
        resolved.push(entry.detail);
        events.push(entry);
        break;
      }
      case "calendar": {
        const entry = resolveCalendarRef(scope, ref);
        if (!entry) {
          unresolved.push(ref);
          break;
        }
        resolved.push(entry.detail);
        calendars.push(entry);
        break;
      }
      case "file": {
        files.push(ref);
        break;
      }
      case "addressbook": {
        const parts = unpackReferenceId(ref.id, 2);
        const account = parts
          ? scope.addressBooks.find((a) => a.accountId === parts[0])
          : undefined;
        if (!parts || !account || !isBookVisible(account, parts[1])) {
          unresolved.push(ref);
          break;
        }
        const detail = {
          ...ref,
          label: parts[1],
          detail: resolvedAddressBookName(account, scope.addressBooks),
          toolArgs: { addressBookId: parts[0], bookId: parts[1] },
        };
        resolved.push(detail);
        bookDetails.push(detail);
        break;
      }
      case "contact": {
        contactRefs.push(ref);
        break;
      }
    }
  }

  if (contactRefs.length > 0) {
    await Promise.all(
      contactRefs.slice(0, MAX_HYDRATIONS).map(async (ref) => {
        const parts = unpackReferenceId(ref.id, 3);
        const account = parts
          ? scope.addressBooks.find((a) => a.accountId === parts[0])
          : undefined;
        if (!parts || !account || !isBookVisible(account, parts[1])) {
          unresolved.push(ref);
          return;
        }
        const [addressBookId, bookId, contactId] = parts;
        try {
          const contact = opts.hydrate
            ? await getContact([account], { accountId: addressBookId, bookId, contactId })
            : null;
          resolved.push({
            type: "contact",
            id: ref.id,
            label: contact?.name.display || contactId,
            detail:
              contact?.emails[0]?.value ?? resolvedAddressBookName(account, scope.addressBooks),
            toolArgs: { addressBookId, bookId, contactId },
          });
        } catch {
          unresolved.push(ref);
        }
      }),
    );
    for (const ref of contactRefs.slice(MAX_HYDRATIONS)) unresolved.push(ref);
  }

  if (files.length > 0) {
    await Promise.all(
      files.map(async (ref) => {
        const parts = unpackReferenceId(ref.id, 2);
        const drive = parts ? scope.drives.find((d) => d.driveId === parts[0]) : undefined;
        if (!parts || !drive) {
          unresolved.push(ref);
          return;
        }
        const [driveId, fileId] = parts;
        try {
          const entry = await getFile(driveSurfaceFor(drive), fileId);
          resolved.push({
            type: "file",
            id: ref.id,
            label: entry.name,
            detail: entry.driveSlug,
            toolArgs: { driveId, fileId },
          });
        } catch {
          unresolved.push(ref);
        }
      }),
    );
  }

  if (opts.hydrate && bookDetails.length > 0) {
    const accountIds = new Set(bookDetails.map((d) => d.toolArgs.addressBookId));
    const { books } = await listAddressBooks(
      scope.addressBooks.filter((a) => accountIds.has(a.accountId)),
    );
    for (const detail of bookDetails) {
      const found = books.find(
        (b) =>
          b.addressBookId === detail.toolArgs.addressBookId && b.bookId === detail.toolArgs.bookId,
      );
      if (found) detail.label = found.name;
    }
  }

  if (opts.hydrate) {
    await Promise.all([
      hydrateEmails(emails),
      hydrateEvents(scope, events),
      hydrateCalendars(scope, calendars),
    ]);
  }

  return { resolved, unresolved };
}
