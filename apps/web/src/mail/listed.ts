import "server-only";
import { sanitizeError } from "@/lib/errors/sanitize-error";
import type { Email } from "@/types/mail";

import { type MailScope, scopeMessage } from "./session";

export type ListingScope = Pick<MailScope, "adapter" | "mailboxes" | "isAggregate">;

const NOT_FOUND = "We couldn't find that.";

function listedEmail(
  mail: ListingScope,
  id: string,
  meta: Partial<Email>,
  metaError: string | null,
): Email {
  const target = scopeMessage(mail, id);
  const box = mail.mailboxes.find((m) => m.mailboxId === target.mailboxId);
  return {
    id,
    threadId: meta.threadId,
    from: meta.from ?? "",
    fromName: meta.fromName,
    to: meta.to ?? [],
    cc: meta.cc,
    toRecipients: meta.toRecipients,
    ccRecipients: meta.ccRecipients,
    replyTo: meta.replyTo,
    messageIdHeader: meta.messageIdHeader,
    references: meta.references,
    subject: meta.subject ?? (metaError ? "(message details unavailable)" : "(no subject)"),
    snippet: meta.snippet ?? metaError ?? "",
    date: meta.date ?? new Date().toISOString(),
    isRead: meta.isRead ?? true,
    isStarred: meta.isStarred ?? false,
    labels: meta.labels ?? [],
    hasAttachments: meta.hasAttachments,
    provider: target.provider,
    folder: meta.folder ?? "inbox",
    ...(mail.isAggregate && box
      ? { mailboxId: box.mailboxId, mailboxSlug: box.mailboxSlug, mailboxEmail: box.mailboxEmail }
      : {}),
  };
}

export async function readListedEmails(
  mail: ListingScope,
  ids: string[],
): Promise<{ email: Email; readable: boolean }[]> {
  if (ids.length === 0) return [];
  const found = new Map<string, Partial<Email>>();
  let failure: string | null = null;
  try {
    for (const envelope of await mail.adapter.getEnvelopes(ids)) found.set(envelope.id, envelope);
  } catch (err) {
    console.error("[mail] reading message envelopes failed", err);
    failure = sanitizeError(err);
  }
  return ids.map((id) => {
    const meta = found.get(id);
    return meta
      ? { email: listedEmail(mail, id, meta, null), readable: true }
      : { email: listedEmail(mail, id, {}, failure ?? NOT_FOUND), readable: false };
  });
}
