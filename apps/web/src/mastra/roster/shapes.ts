import { DEFAULT_CONTACT_MAX } from "@/contacts/fields";
import { truncate } from "@/lib/utils";
import type { EventListing } from "@/ops/calendar";
import type { ContactListing } from "@/ops/contacts";
import { type FileListing, FileTextError, listDrives, NOT_PLAIN_TEXT } from "@/ops/drive";
import { type MailAcross, type MailHandle, type MailListing, messageText } from "@/ops/mail";
import type { MemberEvents, MemberFiles } from "@/ops/member";
import type { Failure, OrFailure, Output } from "@/ops/output";
import type {
  AttachmentValue,
  ContactValue,
  EventValue,
  FileValue,
  MailValue,
  ThreadValue,
} from "@/ops/records";
import type {
  aggregateInboxOutput,
  contactRowOutput,
  emailSummaryOutput,
  entrySummaryOutput,
  findMemberEventsOutput,
  findMemberFilesOutput,
  getBodyOutput,
  getContactOutput,
  getEventOutput,
  getFileOutput,
  getThreadOutput,
  listAttachmentsOutput,
  listEventsOutput,
  listFolderOutput,
  listMessagesOutput,
  markReadOutput,
  respondedEventOutput,
  searchContactsOutput,
  searchDrivesOutput,
  searchFilesOutput,
  searchHitOutput,
  searchMailOutput,
  starOutput,
} from "@/ops/schema";
import type { ContactDraft } from "@/server/schema";
import type { WritableAttendeeResponse } from "@/types/calendar";
import type { DriveSourceError } from "@/types/drive";

const DETAIL_LIMIT = 4000;

export const BODY_LIMIT = 8000;
export const PANEL_BODY_LIMIT = 6000;

export function toEmailSummary(v: MailValue): Output<typeof emailSummaryOutput> {
  return {
    id: v.id,
    threadId: v.threadId,
    from: v.fromName || (v.from ?? ""),
    subject: v.subject ?? "",
    date: v.date ?? "",
    isRead: v.isRead ?? false,
    isStarred: v.isStarred ?? false,
    snippet: (v.snippet ?? "").slice(0, 120),
  };
}

export function toSearchHit(v: MailValue): Output<typeof searchHitOutput> {
  return { mailboxId: v.mailboxId, mailbox: v.mailboxEmail, ...toEmailSummary(v) };
}

export function toMessageList(listing: MailListing): Output<typeof listMessagesOutput> {
  return {
    mailbox: listing.mailbox,
    count: listing.emails.length,
    nextPageToken: listing.nextPageToken,
    emails: listing.emails.map(toEmailSummary),
  };
}

export function toAggregateInbox(
  handles: MailHandle[],
  result: MailAcross,
): Output<typeof aggregateInboxOutput> {
  const emails = handles.flatMap((handle): Output<typeof aggregateInboxOutput>["emails"] => {
    const failed = result.errors.find((e) => e.mailboxId === handle.mailboxId);
    if (failed)
      return [{ mailboxId: handle.mailboxId, mailbox: handle.email, error: failed.error }];
    return result.emails.filter((e) => e.mailboxId === handle.mailboxId).map(toSearchHit);
  });
  return { mailboxes: handles.length, count: emails.length, emails };
}

export function toSearchResults(result: MailAcross): Output<typeof searchMailOutput> {
  const emails = result.emails.map(toSearchHit);
  return { count: emails.length, emails };
}

export function toEmailBody(v: MailValue, maxChars: number): Output<typeof getBodyOutput> {
  const text = messageText(v);
  return {
    id: v.id,
    from: v.fromName || v.from,
    to: v.to,
    subject: v.subject,
    date: v.date,
    hasContent: text.length > 0,
    body: truncate(text, maxChars),
  };
}

export function toThreadSummary(
  mailbox: string,
  thread: ThreadValue,
): Output<typeof getThreadOutput> {
  return {
    mailbox,
    threadId: thread.id,
    count: thread.messages.length,
    emails: thread.messages.map(toEmailSummary),
  };
}

export function toAttachmentList(
  mailboxId: string,
  id: string,
  attachments: AttachmentValue[],
): Output<typeof listAttachmentsOutput> {
  return {
    mailboxId,
    id,
    count: attachments.length,
    attachments: attachments.map((a) => ({
      attachmentId: a.id,
      filename: a.filename,
      mimeType: a.mimeType,
      size: a.size,
    })),
  };
}

export function toStarred(
  mailboxId: string,
  result: { id: string; starred: boolean },
): Output<typeof starOutput> {
  return { success: true, mailboxId, ...result };
}

export function toMarkedRead(
  mailboxId: string,
  result: { ids: string[]; read: boolean },
): Output<typeof markReadOutput> {
  return { success: true, mailboxId, ...result };
}

export function toEventList(listing: EventListing): Output<typeof listEventsOutput> {
  return {
    count: listing.events.length,
    events: listing.events.map((event) => ({
      eventId: event.id,
      calendarAccountId: event.accountId,
      accountEmail: event.accountEmail,
      calendarId: event.calendarId,
      calendarName: event.calendarName,
      title: event.title,
      start: event.start,
      end: event.end,
      allDay: event.allDay,
      location: event.location,
      status: event.status,
      attendees: event.attendees?.map((a) => a.email),
    })),
    errors: listing.errors.length > 0 ? listing.errors : undefined,
  };
}

export function toEventDetail(event: EventValue): Output<typeof getEventOutput> {
  const { accountId, accountSlug: _slug, accountEmail, ...rest } = event;
  return {
    ...rest,
    description: rest.description ? truncate(rest.description, DETAIL_LIMIT) : undefined,
    calendarAccountId: accountId,
    accountEmail: accountEmail ?? "",
  };
}

export function toEntrySummary(file: FileValue): Output<typeof entrySummaryOutput> {
  return {
    fileId: file.id,
    name: file.name,
    kind: file.kind,
    mimeType: file.mimeType,
    size: file.size,
    modifiedAt: file.modifiedAt,
    driveId: file.driveId,
  };
}

function driveErrors(errors: DriveSourceError[]): DriveSourceError[] | undefined {
  return errors.length > 0 ? errors : undefined;
}

export function toFolderListing(
  listing: FileListing,
  atRoot: boolean,
): Output<typeof listFolderOutput> {
  return {
    count: listing.files.length,
    atRoot,
    entries: listing.files.map(toEntrySummary),
    cursor: listing.cursor,
    errors: driveErrors(listing.errors),
  };
}

export function toFileSearch(listing: FileListing): Output<typeof searchFilesOutput> {
  return {
    count: listing.files.length,
    entries: listing.files.map(toEntrySummary),
    cursor: listing.cursor,
    errors: driveErrors(listing.errors),
  };
}

export function toDriveSearch(found: {
  files: FileValue[];
  errors: DriveSourceError[];
}): Output<typeof searchDrivesOutput> {
  return {
    count: found.files.length,
    entries: found.files.map(toEntrySummary),
    errors: driveErrors(found.errors),
  };
}

export function toAcrossSearch(found: {
  files: FileValue[];
  errors: DriveSourceError[];
}): Output<typeof searchFilesOutput> {
  return { ...toDriveSearch(found), cursor: null };
}

export function toFileDetail(file: FileValue): Output<typeof getFileOutput> {
  return {
    ...toEntrySummary(file),
    parentFolderId: file.parentId,
    providerUrl: file.webUrl,
    isProviderDocument: file.native,
  };
}

export function toContactRow(contact: ContactValue): Output<typeof contactRowOutput> {
  return {
    addressBookId: contact.addressBookId,
    bookId: contact.bookId,
    bookName: contact.bookName,
    contactId: contact.id,
    name: contact.name.display,
    email: contact.email,
    emails: contact.emails.map((e) => e.value),
    phones: contact.phones.map((p) => p.value),
    organization: contact.organization,
    title: contact.title,
  };
}

export function toContactSearch(listing: ContactListing): Output<typeof searchContactsOutput> {
  return {
    count: listing.contacts.length,
    contacts: listing.contacts.map(toContactRow),
    errors: listing.errors.length > 0 ? listing.errors : undefined,
  };
}

export function toContactDetail(contact: ContactValue): Output<typeof getContactOutput> {
  const { accountSlug: _slug, etag: _etag, photoUrl: _photo, email: _email, ...rest } = contact;
  return {
    ...rest,
    notes: rest.notes ? truncate(rest.notes, DETAIL_LIMIT) : undefined,
    contactId: contact.id,
  };
}

export interface EventInput {
  calendarId?: string;
  title?: string;
  description?: string;
  location?: string;
  start?: string;
  end?: string;
  allDay?: boolean;
  attendees?: string[];
  timeZone?: string;
}

export function toEventDraft(input: EventInput & { title: string; start: string; end: string }) {
  return {
    calendarId: input.calendarId,
    title: input.title,
    description: input.description,
    location: input.location,
    start: input.start,
    end: input.end,
    allDay: input.allDay,
    attendees: input.attendees,
    timeZone: input.timeZone,
  };
}

export function toEventPatch(input: EventInput) {
  return {
    title: input.title,
    description: input.description,
    location: input.location,
    start: input.start,
    end: input.end,
    allDay: input.allDay,
    attendees: input.attendees,
    timeZone: input.timeZone,
  };
}

export function toResponded(
  ref: { accountId: string; calendarId: string; eventId: string },
  response: WritableAttendeeResponse,
  event: EventValue | null,
): Output<typeof respondedEventOutput> {
  return (
    event ?? {
      id: ref.eventId,
      accountId: ref.accountId,
      calendarId: ref.calendarId,
      myResponse: response,
    }
  );
}

export interface ContactInput {
  name?: string;
  givenName?: string;
  familyName?: string;
  emails?: string[];
  phones?: string[];
  organization?: string;
  title?: string;
  department?: string;
  birthday?: string;
  address?: string;
  website?: string;
  notes?: string;
  groupIds?: string[];
}

export function contactEdit(input: ContactInput): (base: ContactDraft) => ContactDraft {
  return (base) => {
    const next: ContactDraft = { ...base, name: { ...base.name } };
    if (input.givenName !== undefined) next.name.given = input.givenName || undefined;
    if (input.familyName !== undefined) next.name.family = input.familyName || undefined;
    if (input.name !== undefined) next.name.display = input.name;
    else if (input.givenName !== undefined || input.familyName !== undefined) {
      next.name.display = "";
    }
    if (input.emails !== undefined) {
      next.emails = input.emails.map((value, index) => ({
        value,
        ...(index === 0 ? { primary: true } : {}),
      }));
    }
    if (input.phones !== undefined) next.phones = input.phones.map((value) => ({ value }));
    if (input.organization !== undefined) next.organization = input.organization || undefined;
    if (input.title !== undefined) next.title = input.title || undefined;
    if (input.department !== undefined) next.department = input.department || undefined;
    if (input.birthday !== undefined) next.birthday = input.birthday || undefined;
    if (input.address !== undefined) {
      next.addresses = input.address
        ? [{ street: input.address }, ...base.addresses.slice(1)]
        : base.addresses.slice(1);
    }
    if (input.website !== undefined) {
      next.urls = input.website
        ? [{ value: input.website }, ...base.urls.slice(1)]
        : base.urls.slice(1);
    }
    if (input.notes !== undefined) next.notes = input.notes || undefined;
    if (input.groupIds !== undefined) next.groupIds = input.groupIds;
    return next;
  };
}

export function toSent(result: { id: string | null; addedBcc: string[] }) {
  return { id: result.id, addedBcc: result.addedBcc };
}

export function signatureKind(signature: boolean | undefined): "new" | null {
  return (signature ?? true) ? "new" : null;
}

export const EVENT_LIMIT = 250;

export function fileTextFailure(err: unknown): Failure {
  if (!(err instanceof FileTextError)) throw err;
  const error =
    err.message === NOT_PLAIN_TEXT
      ? `${NOT_PLAIN_TEXT}. Use getFile for its details, or open it at the provider.`
      : err.message;
  return err.providerUrl ? { error: `${error} Provider link: ${err.providerUrl}` } : { error };
}

const CONTACT_SEARCH_LIMIT = 50;

export function contactLimit(limit: number | undefined): number {
  return Math.min(limit ?? CONTACT_SEARCH_LIMIT, DEFAULT_CONTACT_MAX);
}

export function toMemberFiles(found: MemberFiles): Output<typeof findMemberFilesOutput> {
  if (found.drives.length === 0) {
    return {
      member: found.member,
      drives: [],
      note: "This member has connected no drive that this workspace can see.",
    };
  }
  const listed = listDrives(found.drives);
  if (found.query === undefined) return { member: found.member, ...listed };
  return {
    member: found.member,
    drives: listed.drives,
    query: found.query,
    count: found.files.length,
    entries: found.files.map(toEntrySummary),
    errors: found.errors.length > 0 ? found.errors : undefined,
  };
}

export function toMemberEvents(
  found: MemberEvents | Failure,
): OrFailure<typeof findMemberEventsOutput> {
  if ("error" in found) return found;
  const address = found.member.email.toLowerCase();
  return {
    member: found.member,
    window: found.window,
    count: found.events.length,
    events: found.events.map((e) => ({
      eventId: e.id,
      calendarAccountId: e.accountId,
      calendarId: e.calendarId,
      calendarName: e.calendarName,
      title: e.title,
      start: e.start,
      end: e.end,
      allDay: e.allDay,
      response: (e.attendees ?? []).find((a) => a.email.toLowerCase() === address)?.response,
      organizer: e.organizer?.email.toLowerCase() === address,
    })),
    errors: found.errors.length ? found.errors : undefined,
  };
}
