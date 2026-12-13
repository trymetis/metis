import { z } from "zod";

import { MAIL_PROVIDERS } from "@/connections/types";
import { ATTENDEE_RESPONSES, EVENT_STATUSES } from "@/types/calendar";
import { DRIVE_ENTRY_KINDS } from "@/types/drive";
import { MAIL_FOLDERS } from "@/types/mail";

export const DATE_FIELD = "date";

const date = () => z.string().describe(DATE_FIELD);

export const personRecord = z.object({
  email: z.string(),
  name: z.string().optional(),
});

export const attachmentRecord = z.object({
  id: z.string(),
  mailboxId: z.string(),
  messageId: z.string(),
  filename: z.string(),
  mimeType: z.string(),
  size: z.number().int(),
});

export const mailRecord = z.object({
  id: z.string(),
  mailboxId: z.string(),
  mailboxEmail: z.string(),
  mailboxSlug: z.string().optional(),
  provider: z.enum(MAIL_PROVIDERS).optional(),
  threadId: z.string().optional(),
  from: z.string().optional(),
  fromName: z.string().optional(),
  to: z.array(z.string()).optional(),
  cc: z.array(z.string()).optional(),
  bcc: z.array(z.string()).optional(),
  toRecipients: z.array(personRecord).optional(),
  ccRecipients: z.array(personRecord).optional(),
  replyTo: z.array(personRecord).optional(),
  messageIdHeader: z.string().optional(),
  references: z.string().optional(),
  subject: z.string().optional(),
  snippet: z.string().optional(),
  body: z.string().optional(),
  bodyHtml: z.string().optional(),
  bodyText: z.string().optional(),
  date: date().optional(),
  isRead: z.boolean().optional(),
  isStarred: z.boolean().optional(),
  labels: z.array(z.string()).optional(),
  folder: z.enum(MAIL_FOLDERS).optional(),
  hasAttachments: z.boolean().optional(),
  attachments: z.array(attachmentRecord).optional(),
});

export const threadRecord = z.object({
  id: z.string(),
  mailboxId: z.string(),
  subject: z.string(),
  count: z.number().int(),
  participants: z.array(z.string()),
  lastDate: date().optional(),
  messages: z.array(mailRecord),
});

export const attendeeRecord = z.object({
  email: z.string(),
  name: z.string().optional(),
  response: z.enum(ATTENDEE_RESPONSES).optional(),
  optional: z.boolean().optional(),
  organizer: z.boolean().optional(),
  self: z.boolean().optional(),
});

export const eventRecord = z.object({
  id: z.string(),
  accountId: z.string(),
  accountSlug: z.string().optional(),
  accountEmail: z.string().optional(),
  calendarId: z.string(),
  calendarName: z.string().optional(),
  title: z.string(),
  description: z.string().optional(),
  location: z.string().optional(),
  start: date(),
  end: date(),
  allDay: z.boolean(),
  status: z.enum(EVENT_STATUSES).optional(),
  recurring: z.boolean().optional(),
  organizer: attendeeRecord.optional(),
  attendees: z.array(attendeeRecord).optional(),
  myResponse: z.enum(ATTENDEE_RESPONSES).optional(),
  meetingUrl: z.string().optional(),
  conference: z
    .object({
      name: z.string().optional(),
      meetingId: z.string().optional(),
      passcode: z.string().optional(),
      phones: z
        .array(
          z.object({
            number: z.string(),
            label: z.string().optional(),
            pin: z.string().optional(),
          }),
        )
        .optional(),
    })
    .optional(),
  timeZone: z.string().nullable().optional(),
  updatedAt: date().optional(),
});

export const fileRecord = z.object({
  id: z.string(),
  driveId: z.string(),
  driveSlug: z.string(),
  name: z.string(),
  kind: z.enum(DRIVE_ENTRY_KINDS),
  mimeType: z.string().nullable(),
  size: z.number().int().nullable(),
  modifiedAt: date().nullable(),
  parentId: z.string().nullable(),
  webUrl: z.string().nullable(),
  native: z.boolean(),
});

export const fileChangeRecord = z.object({
  id: z.string(),
  driveId: z.string(),
  name: z.string(),
  parentId: z.string().nullable(),
});

const contactEntry = z.object({
  value: z.string(),
  label: z.string().optional(),
  primary: z.boolean().optional(),
});

export const contactRecord = z.object({
  id: z.string(),
  addressBookId: z.string(),
  accountSlug: z.string().optional(),
  accountEmail: z.string().optional(),
  accountName: z.string().optional(),
  bookId: z.string(),
  bookName: z.string().optional(),
  etag: z.string().optional(),
  photoUrl: z.string().optional(),
  updatedAt: date().optional(),
  name: z.object({
    display: z.string(),
    given: z.string().optional(),
    middle: z.string().optional(),
    family: z.string().optional(),
    prefix: z.string().optional(),
    suffix: z.string().optional(),
  }),
  nickname: z.string().optional(),
  email: z.string().optional(),
  emails: z.array(contactEntry),
  phones: z.array(contactEntry),
  addresses: z.array(
    z.object({
      street: z.string().optional(),
      city: z.string().optional(),
      region: z.string().optional(),
      postalCode: z.string().optional(),
      country: z.string().optional(),
      label: z.string().optional(),
    }),
  ),
  organization: z.string().optional(),
  department: z.string().optional(),
  title: z.string().optional(),
  birthday: z.string().optional(),
  urls: z.array(contactEntry),
  notes: z.string().optional(),
  groupIds: z.array(z.string()),
});

export type PersonValue = z.infer<typeof personRecord>;
export type AttachmentValue = z.infer<typeof attachmentRecord>;
export type MailValue = z.infer<typeof mailRecord>;
export type ThreadValue = z.infer<typeof threadRecord>;
export type AttendeeValue = z.infer<typeof attendeeRecord>;
export type EventValue = z.infer<typeof eventRecord>;
export type FileValue = z.infer<typeof fileRecord>;
export type FileChange = z.infer<typeof fileChangeRecord>;
export type ContactValue = z.infer<typeof contactRecord>;
