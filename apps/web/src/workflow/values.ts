import { z } from "zod";

import { isRecord } from "@/lib/guards";
import {
  attachmentRecord,
  attendeeRecord,
  contactRecord,
  DATE_FIELD,
  eventRecord,
  fileRecord,
  mailRecord,
  personRecord,
  threadRecord,
} from "@/ops/records";

export const SCALAR_KINDS = ["text", "number", "integer", "boolean", "date", "json"] as const;
export type ScalarKind = (typeof SCALAR_KINDS)[number];

export const RECORD_KINDS = [
  "mail",
  "attachment",
  "thread",
  "draft",
  "event",
  "attendee",
  "file",
  "folder",
  "person",
  "contact",
  "blob",
  "answer",
] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

export type ValueType =
  | { kind: ScalarKind }
  | { kind: RecordKind }
  | { kind: "list"; of: ValueType }
  | { kind: "object"; fields: Record<string, ValueType> };

export const T = {
  text: { kind: "text" },
  number: { kind: "number" },
  integer: { kind: "integer" },
  boolean: { kind: "boolean" },
  date: { kind: "date" },
  json: { kind: "json" },
  mail: { kind: "mail" },
  attachment: { kind: "attachment" },
  thread: { kind: "thread" },
  draft: { kind: "draft" },
  event: { kind: "event" },
  attendee: { kind: "attendee" },
  file: { kind: "file" },
  folder: { kind: "folder" },
  person: { kind: "person" },
  contact: { kind: "contact" },
  blob: { kind: "blob" },
  answer: { kind: "answer" },
  list: (of: ValueType): ValueType => ({ kind: "list", of }),
  object: (fields: Record<string, ValueType>): ValueType => ({ kind: "object", fields }),
} as const satisfies Record<string, ValueType | ((...args: never[]) => ValueType)>;

const STEP_HIDDEN_FIELDS: Partial<Record<RecordKind, readonly string[]>> = {
  mail: ["bodyHtml", "bodyText"],
};

const RECORD_SCHEMAS = new Map<z.core.$ZodType, RecordKind>([
  [personRecord, "person"],
  [attachmentRecord, "attachment"],
  [mailRecord, "mail"],
  [threadRecord, "thread"],
  [attendeeRecord, "attendee"],
  [eventRecord, "event"],
  [fileRecord, "file"],
  [contactRecord, "contact"],
]);

function unwrapped(schema: z.core.$ZodType): z.core.$ZodType {
  let current = schema;
  while (current instanceof z.ZodOptional || current instanceof z.ZodNullable) {
    current = current.unwrap();
  }
  return current;
}

function schemaType(schema: z.core.$ZodType): ValueType {
  const inner = unwrapped(schema);
  const kind = RECORD_SCHEMAS.get(inner);
  if (kind) return { kind };
  if (z.globalRegistry.get(inner)?.description === DATE_FIELD) return T.date;
  if (inner instanceof z.ZodNumber) return inner.isInt ? T.integer : T.number;
  if (inner instanceof z.ZodBoolean) return T.boolean;
  if (inner instanceof z.ZodArray) return T.list(schemaType(inner.element));
  if (inner instanceof z.ZodObject) return T.object(schemaFields(inner));
  return T.text;
}

function schemaFields(
  schema: z.ZodObject,
  hidden: readonly string[] = [],
): Record<string, ValueType> {
  return Object.fromEntries(
    Object.entries(schema.shape)
      .filter(([name]) => !hidden.includes(name))
      .map(([name, field]) => [name, schemaType(field)]),
  );
}

function derived(kind: RecordKind, schema: z.ZodObject): Record<string, ValueType> {
  return schemaFields(schema, STEP_HIDDEN_FIELDS[kind]);
}

export const RECORD_FIELDS: Record<RecordKind, Record<string, ValueType>> = {
  mail: derived("mail", mailRecord),
  attachment: derived("attachment", attachmentRecord),
  thread: derived("thread", threadRecord),
  draft: {
    id: T.text,
    mailboxId: T.text,
    to: T.list(T.text),
    cc: T.list(T.text),
    bcc: T.list(T.text),
    subject: T.text,
    body: T.text,
    html: T.text,
    replyToMessageId: T.text,
    attachments: T.list(T.blob),
  },
  event: derived("event", eventRecord),
  attendee: derived("attendee", attendeeRecord),
  file: derived("file", fileRecord),
  folder: { id: T.text, driveId: T.text, name: T.text, webUrl: T.text },
  person: derived("person", personRecord),
  contact: derived("contact", contactRecord),
  blob: { id: T.text, name: T.text, mimeType: T.text, size: T.integer },
  answer: {
    value: T.text,
    label: T.text,
    probability: T.number,
    score: T.number,
    model: T.text,
  },
};

export function stepValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stepValue);
  if (!isRecord(value)) return value;
  const mail =
    typeof value.mailboxId === "string" &&
    typeof value.mailboxEmail === "string" &&
    typeof value.id === "string";
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !mail || !STEP_HIDDEN_FIELDS.mail?.includes(key))
      .map(([key, nested]) => [key, stepValue(nested)]),
  );
}

export const RECORD_LABELS: Record<RecordKind, string> = {
  mail: "Mail",
  attachment: "Attachment",
  thread: "Thread",
  draft: "Draft",
  event: "Event",
  attendee: "Attendee",
  file: "File",
  folder: "Folder",
  person: "Person",
  contact: "Contact",
  blob: "File contents",
  answer: "Answer",
};

const SCALAR_LABELS: Record<ScalarKind, string> = {
  text: "Text",
  number: "Number",
  integer: "Whole number",
  boolean: "Yes / no",
  date: "Date",
  json: "Any value",
};

export function isRecordKind(kind: string): kind is RecordKind {
  return (RECORD_KINDS as readonly string[]).includes(kind);
}

export function typeLabel(type: ValueType): string {
  if (type.kind === "list") return `List of ${typeLabel(type.of).toLowerCase()}`;
  if (type.kind === "object") return "Fields";
  if (isRecordKind(type.kind)) return RECORD_LABELS[type.kind];
  return SCALAR_LABELS[type.kind];
}

export function fieldsOf(type: ValueType): Record<string, ValueType> | null {
  if (type.kind === "object") return type.fields;
  if (isRecordKind(type.kind)) return RECORD_FIELDS[type.kind];
  return null;
}

export function sameType(a: ValueType, b: ValueType): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function isAssignable(from: ValueType, to: ValueType): boolean {
  if (to.kind === "json" || from.kind === "json") return true;
  if (to.kind === "text") return from.kind !== "list" && from.kind !== "object";
  if (to.kind === "number") return from.kind === "number" || from.kind === "integer";
  if (to.kind === "folder") return from.kind === "folder" || from.kind === "file";
  if (to.kind === "list") return from.kind === "list" && isAssignable(from.of, to.of);
  if (to.kind === "object") {
    if (from.kind !== "object") return false;
    return Object.entries(to.fields).every(([name, type]) => {
      const own = from.fields[name];
      return !!own && isAssignable(own, type);
    });
  }
  return from.kind === to.kind;
}

const timestamp = z.union([z.string(), z.date()]).transform((v) => new Date(v).toISOString());

export function valueSchema(type: ValueType): z.ZodType {
  switch (type.kind) {
    case "text":
      return z.string();
    case "number":
    case "integer":
      return z.number();
    case "boolean":
      return z.boolean();
    case "date":
      return timestamp;
    case "json":
      return z.unknown();
    case "list":
      return z.array(valueSchema(type.of));
    case "object":
      return z.object(
        Object.fromEntries(
          Object.entries(type.fields).map(([name, field]) => [name, valueSchema(field).optional()]),
        ),
      );
    default:
      return valueSchema(T.object(RECORD_FIELDS[type.kind]));
  }
}

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export function emptyValue(type: ValueType): Json {
  switch (type.kind) {
    case "text":
      return "";
    case "number":
    case "integer":
      return 0;
    case "boolean":
      return false;
    case "date":
      return new Date(0).toISOString();
    case "json":
      return null;
    case "list":
      return [];
    default: {
      const fields = fieldsOf(type) ?? {};
      return Object.fromEntries(
        Object.entries(fields).map(([name, field]) => [name, emptyValue(field)]),
      );
    }
  }
}

export function identityOf(value: unknown): string | null {
  if (!isRecord(value)) return null;
  const record = value;
  const id = typeof record.id === "string" ? record.id : null;
  if (!id) return null;
  const scope = [
    record.mailboxId,
    record.accountId,
    record.calendarId,
    record.driveId,
    record.addressBookId,
  ].find((part): part is string => typeof part === "string" && part.length > 0);
  return scope ? `${scope}:${id}` : id;
}
