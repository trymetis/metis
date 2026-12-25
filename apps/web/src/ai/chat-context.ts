import type { CalendarSession } from "@/calendar/session";
import type { AddressBookSession } from "@/contacts/session";
import type { DriveSession } from "@/drive/session";
import type { MailSession } from "@/mail/session";
import { BUILT_IN_LABELS } from "@/server/schema";

export function mailboxLabelDirectory(customLabels: { key: string; name: string }[]): string {
  return (
    "AVAILABLE LABELS (use exactly these keys for setLabel):\n" +
    `- Built-in: ${BUILT_IN_LABELS.join(", ")}\n` +
    (customLabels.length
      ? `- Custom: ${customLabels.map((l) => `${l.key} (${l.name})`).join(", ")}`
      : "- Custom: (none)")
  );
}

function scopeLine(
  kind: { one: string; every: string; id: string },
  isAggregate: boolean,
  items: { id: string; name: string }[],
): string {
  const listed = items.map((item) => `${item.name} (${kind.id} ${item.id})`).join(", ");
  if (!isAggregate && items.length === 1) {
    return `Viewing the ${kind.one} ${listed}. Every tool already acts on it, so no tool takes a ${kind.id}.`;
  }
  return `Viewing every ${kind.every} in this workspace: ${listed}. Pass the ${kind.id} of the ${kind.one} each item belongs to.`;
}

export function mailboxScope(session: MailSession): string {
  return scopeLine(
    { one: "mailbox", every: "mailbox", id: "mailboxId" },
    session.isAggregate,
    session.mailboxes
      .filter((m) => m.policy.ai)
      .map((m) => ({ id: m.mailboxId, name: m.mailboxEmail })),
  );
}

export function calendarAccountScope(session: CalendarSession): string {
  return scopeLine(
    { one: "calendar account", every: "calendar account", id: "calendarAccountId" },
    session.isAggregate,
    session.accounts
      .filter((a) => a.policy.ai)
      .map((a) => ({ id: a.accountId, name: a.accountEmail })),
  );
}

export function driveViewScope(session: DriveSession): string {
  return scopeLine(
    { one: "drive", every: "drive", id: "driveId" },
    session.isAggregate,
    session.drives.filter((d) => d.policy.ai).map((d) => ({ id: d.driveId, name: d.email })),
  );
}

export function contactsViewScope(session: AddressBookSession): string {
  return scopeLine(
    { one: "address book", every: "address book", id: "addressBookId" },
    session.isAggregate,
    session.accounts
      .filter((a) => a.policy.ai)
      .map((a) => ({ id: a.accountId, name: a.accountEmail })),
  );
}
