import "server-only";
import type { MailProvider } from "@/connections/types";
import type { MailFailure } from "@/ops/mail";
import type { MailValue } from "@/ops/records";
import type { Email, MailboxError } from "@/types/mail";

export function toPartialEmail(v: MailValue, aggregate: boolean): Partial<Email> & { id: string } {
  return {
    id: v.id,
    threadId: v.threadId,
    from: v.from,
    fromName: v.fromName,
    to: v.to,
    cc: v.cc,
    bcc: v.bcc,
    toRecipients: v.toRecipients,
    ccRecipients: v.ccRecipients,
    replyTo: v.replyTo,
    messageIdHeader: v.messageIdHeader,
    references: v.references,
    subject: v.subject,
    snippet: v.snippet,
    bodyHtml: v.bodyHtml,
    bodyText: v.bodyText,
    date: v.date,
    isRead: v.isRead,
    isStarred: v.isStarred,
    labels: v.labels,
    provider: v.provider,
    folder: v.folder,
    ...(aggregate && {
      mailboxId: v.mailboxId,
      mailboxSlug: v.mailboxSlug,
      mailboxEmail: v.mailboxEmail,
    }),
    attachments: v.attachments?.map((a) => ({
      id: a.id,
      filename: a.filename,
      mimeType: a.mimeType,
      size: a.size,
    })),
    hasAttachments: v.hasAttachments,
  };
}

export function toEmail(
  v: MailValue,
  scope: { isAggregate: boolean; mailboxes: { provider: MailProvider }[] },
): Email {
  const partial = toPartialEmail(v, scope.isAggregate);
  return {
    ...partial,
    from: v.from ?? "",
    to: v.to ?? [],
    subject: v.subject ?? "",
    snippet: v.snippet ?? "",
    date: v.date ?? "",
    isRead: v.isRead ?? false,
    isStarred: v.isStarred ?? false,
    provider: v.provider ?? scope.mailboxes[0]?.provider ?? "imap",
    folder: v.folder ?? "inbox",
  };
}

export function mailboxErrors(errors: MailFailure[]): MailboxError[] | undefined {
  if (errors.length === 0) return undefined;
  return errors.map(({ mailboxId, mailboxEmail, error }) => ({ mailboxId, mailboxEmail, error }));
}
