import "server-only";
import type { WorkspaceUserSession } from "@/auth/session";
import { accountNameIn, listCalendarsAcross } from "@/calendar/aggregate";
import { searchEvents as searchEventsAst } from "@/calendar/search";
import { workspaceCalendarAccounts } from "@/calendar/session";
import {
  listWorkspaceAddressBooks,
  listWorkspaceCalendars,
  listWorkspaceDrives,
  listWorkspaceMailboxes,
} from "@/connections";
import { ADDRESS_BOOK_PROVIDER_LABELS, addressBookName } from "@/connections/address-book-name";
import { workspaceBookList } from "@/contacts/lookup";
import { DRIVE_PROVIDER_LABELS, driveName } from "@/drive/name";
import { searchFiles as searchFilesAst } from "@/drive/search";
import { workspaceDrives } from "@/drive/session";
import { listCustomLabels } from "@/mail/custom-labels";
import { LABEL_OPTIONS } from "@/mail/label-meta";
import { searchMail as searchMailAst } from "@/mail/search";
import { mailSessionFor } from "@/mail/session";
import type { ParserAst } from "@/search/ast";
import type { SearchKind } from "@/search/fields";
import { searchLocal as searchLocalSources } from "@/search/sources";
import type { SearchSuggestion } from "@/server/schema";
import { listWorkspaceWorkflows } from "@/workflow";
import { workflowScopeFor } from "@/workflow/scope";
import { listWorkspaceMembers } from "@/workspace";
import { ALL_MAILBOXES_SLUG } from "@/workspace/path";

import { mailHandleOf, suggestRecipients } from "./mail";

export async function searchMail(
  appUser: WorkspaceUserSession,
  query: ParserAst | boolean,
  opts: { cursor?: string; timeZone: string },
) {
  const mail = await mailSessionFor(appUser, ALL_MAILBOXES_SLUG);
  if (!mail) return { emails: [] };
  return searchMailAst(mail, query, opts);
}

export async function searchEvents(
  appUser: WorkspaceUserSession,
  query: ParserAst | boolean,
  opts: { timeZone: string },
) {
  const accounts = await workspaceCalendarAccounts(appUser.workspaceId);
  const result = await searchEventsAst(accounts, query, opts);
  return {
    ...result,
    events: result.events.map((event) => ({
      ...event,
      accountName: accountNameIn(accounts, event.accountId, event.accountEmail ?? ""),
    })),
    calendarErrors: result.calendarErrors?.map((error) => ({
      ...error,
      accountName: accountNameIn(accounts, error.accountId, error.accountEmail),
    })),
  };
}

export async function searchFiles(
  appUser: WorkspaceUserSession,
  query: ParserAst | boolean,
  opts: { cursor?: string; timeZone: string },
) {
  const drives = await workspaceDrives(appUser.userId, appUser.workspaceId);
  return searchFilesAst(appUser.userId, drives, query, opts);
}

export async function searchLocal(
  appUser: WorkspaceUserSession,
  ast: ParserAst,
  timeZone: string,
  kinds: SearchKind[],
) {
  return searchLocalSources({ appUser, ast, timeZone }, kinds);
}

function contains(prefix: string, ...values: (string | null | undefined)[]) {
  const needle = prefix.toLowerCase();
  return values.some((v) => (v ?? "").toLowerCase().includes(needle));
}

export async function suggestSearchValues(
  appUser: WorkspaceUserSession,
  key: string,
  prefix: string,
): Promise<SearchSuggestion[]> {
  const { userId, workspaceId } = appUser;
  switch (key) {
    case "mailbox":
      return (await listWorkspaceMailboxes(workspaceId))
        .filter((m) => contains(prefix, m.slug, m.email))
        .map((m) => ({ value: m.slug, label: m.email, detail: m.provider }));
    case "calendar":
      return (await listWorkspaceCalendars(workspaceId))
        .filter((c) => contains(prefix, c.slug, c.email))
        .map((c) => ({ value: c.slug, label: c.email, detail: c.provider }));
    case "drive": {
      const drives = await listWorkspaceDrives(workspaceId);
      return drives
        .filter((d) => contains(prefix, d.slug, d.email, d.server))
        .map((d) => ({
          value: d.slug,
          label: driveName(d, drives),
          detail: DRIVE_PROVIDER_LABELS[d.provider],
        }));
    }
    case "addressbook": {
      const books = await listWorkspaceAddressBooks(workspaceId);
      return books
        .filter((b) => contains(prefix, b.slug, b.email, b.server))
        .map((b) => ({
          value: b.slug,
          label: addressBookName(b, books),
          detail: ADDRESS_BOOK_PROVIDER_LABELS[b.provider],
        }));
    }
    case "book": {
      const { books } = await workspaceBookList(workspaceId);
      return books
        .filter((b) => b.visible && contains(prefix, b.name))
        .map((b) => ({ value: b.name, label: b.name, detail: b.accountEmail }));
    }
    case "sub-calendar": {
      const accounts = await workspaceCalendarAccounts(workspaceId);
      const { calendars } = await listCalendarsAcross(accounts);
      return calendars
        .filter((c) => c.visible && contains(prefix, c.name))
        .map((c) => ({ value: c.name, label: c.name, detail: c.accountEmail }));
    }
    case "label": {
      const boxes = await listWorkspaceMailboxes(workspaceId);
      const custom = await listCustomLabels(boxes.map((b) => b.id));
      return [...LABEL_OPTIONS, ...custom]
        .filter((l) => contains(prefix, l.key, l.name))
        .map((l) => ({ value: l.key, label: l.name }));
    }
    case "workflow": {
      const scope = await workflowScopeFor(appUser);
      return (await listWorkspaceWorkflows(scope))
        .filter((w) => contains(prefix, w.name))
        .map((w) => ({ value: w.name, label: w.name }));
    }
    case "from":
    case "to":
    case "cc":
    case "attendee":
    case "organizer":
    case "email": {
      const [members, mail] = await Promise.all([
        listWorkspaceMembers(workspaceId),
        mailSessionFor(appUser, ALL_MAILBOXES_SLUG),
      ]);
      const people = await suggestRecipients({
        userId,
        workspaceId,
        mailboxIds: mail?.mailboxes.map((m) => m.mailboxId) ?? [],
        handle: mail ? mailHandleOf(mail) : null,
        between: members.map((m) => ({ email: m.email, name: m.name })),
      });
      return people
        .filter((p) => contains(prefix, p.email, p.name))
        .map((p) => ({
          value: p.email,
          label: p.name || p.email,
          detail: p.name ? p.email : undefined,
        }));
    }
    default:
      return [];
  }
}
