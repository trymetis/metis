import "server-only";
import { and, eq } from "drizzle-orm";

import { db } from "@/db";
import { mailMute, mailUnsubscribe } from "@/db/schema";
import type { MailAdapter } from "@/mail/adapter";
import type { ResolvedMailbox } from "@/mail/aggregate";
import { listMutedThreads as mutedRows, unmuteThreads as unmuteRows } from "@/mail/mute";
import {
  addReadLater as addToReadLater,
  listReadLater as listReadLaterIds,
  listReadLaterEmails as listReadLaterMail,
  removeReadLater as removeFromReadLater,
} from "@/mail/read-later";
import { listMailInState } from "@/mail/search";
import { type MailScope, mailboxIds, scopeMessage, sendingMailbox } from "@/mail/session";
import {
  scanSubscriptions as scanSenders,
  unsubscribeSenders as unsubscribeFrom,
} from "@/mail/subscriptions";
import {
  extractEmailAddress,
  parseUnsubscribeHeader,
  unsubscribeMethods,
} from "@/mail/unsubscribe";
import { type MailListState, unsubscribeStatusSchema } from "@/server/schema";
import { RateLimitedError, rateLimit } from "@/services/rate-limit";
import { RATE_LIMITS } from "@/services/rate-limits";
import type { DraftPayload, MailFolder, UnsubscribeMethod, UnsubscribeStatus } from "@/types/mail";
import {
  cancelScheduledSend,
  cancelSnooze as cancelSnoozeRun,
  inspectUnconfirmedSend as inspectSend,
  listScheduledMail,
  listSnoozedEmails as snoozedMail,
  resolveScheduledSend,
  retryScheduledSend,
  scheduleOutgoing,
  snoozeMessage as startSnooze,
  unsnoozeMessage as endSnooze,
} from "@/workflow/builtins";
import type { SendDecision } from "@/workflow/reconcile";

import { type MailHandle, type MailListing, mailHandleOf, mailValue } from "./mail";
import { type Output, type OrFailure } from "./output";
import {
  cancelScheduledOutput,
  cancelSnoozeOutput,
  listMutedOutput,
  listReadLaterOutput,
  listScheduledOutput,
  listSnoozedOutput,
  listSubscriptionsOutput,
  muteOutput,
  readLaterOutput,
  retryScheduledOutput,
  scheduleEmailOutput,
  snoozeEmailOutput,
  unsnoozeEmailOutput,
  unsubscribeOutput,
} from "./schema";
import { type AgentMailbox, mailScopeFor, type WorkspaceCtx } from "./scope";

export async function snoozeMessage(
  mail: MailScope,
  args: { id: string; wakeAt: string; folder?: MailFolder },
) {
  const target = scopeMessage(mail, args.id);
  return startSnooze({
    userId: mail.userId,
    workspaceId: mail.workspaceId,
    linkId: target.linkId,
    target: { mailboxId: target.mailboxId, messageId: target.messageId, threadId: args.id },
    folder: args.folder,
    wakeAt: new Date(args.wakeAt),
  });
}

export async function cancelMessageSnooze(
  mail: Pick<MailScope, "mailboxes" | "isAggregate">,
  id: string,
) {
  const target = scopeMessage(mail, id);
  return cancelSnoozeRun({ mailboxId: target.mailboxId, messageId: target.messageId });
}

export async function unsnoozeMessage(
  mail: Pick<MailScope, "adapter" | "mailboxes" | "isAggregate">,
  id: string,
) {
  return endSnooze({ handle: mailHandleOf(mail), id, target: scopeMessage(mail, id) });
}

export async function listSnoozedEmails(
  mail: Pick<MailScope, "adapter" | "mailboxes" | "isAggregate">,
) {
  return snoozedMail(mail);
}

export async function scheduleMessage(
  mail: MailScope,
  from: ResolvedMailbox,
  args: { payload: DraftPayload; scheduledFor: string; signature?: "new" | null },
) {
  return scheduleOutgoing({
    mail,
    from,
    payload: args.payload,
    scheduledFor: args.scheduledFor,
    ...(args.signature !== undefined && { signature: args.signature }),
  });
}

export async function listScheduledMessages(mail: Pick<MailScope, "mailboxes" | "userId">) {
  return listScheduledMail(mailboxIds(mail), mail.userId);
}

export async function cancelScheduledMessage(
  mail: Pick<MailScope, "mailboxes">,
  scheduleId: string,
) {
  return cancelScheduledSend(scheduleId, mailboxIds(mail));
}

export async function retryScheduledMessage(
  mail: Pick<MailScope, "mailboxes">,
  scheduleId: string,
) {
  return retryScheduledSend(scheduleId, mailboxIds(mail));
}

export async function inspectUnconfirmedSend(mail: MailScope, scheduleId: string) {
  return inspectSend(scheduleId, mailboxIds(mail));
}

export async function resolveUnconfirmedSend(
  mail: MailScope,
  args: { scheduleId: string; stepRunId: string; decision: SendDecision },
) {
  return resolveScheduledSend({
    workflowId: args.scheduleId,
    mailboxIds: mailboxIds(mail),
    stepRunId: args.stepRunId,
    userId: mail.userId,
    decision: args.decision,
  });
}

export async function muteThreads(mail: MailScope, threadIds: string[]): Promise<string[]> {
  const muted = threadIds.filter(Boolean);
  await Promise.all(
    muted.map((threadId) => {
      const target = scopeMessage(mail, threadId);
      return muteThread({
        userId: mail.userId,
        mailboxId: target.mailboxId,
        threadId: target.messageId,
      });
    }),
  );
  return muted;
}

export async function unmuteThreads(mail: MailScope, threadIds: string[]): Promise<void> {
  await unmuteRows(mail, threadIds);
}

export async function listMutedThreads(mail: MailScope): Promise<string[]> {
  return mutedRows(mail);
}

export async function readLaterIds(mail: MailScope): Promise<string[]> {
  return listReadLaterIds(mail);
}

export async function readLaterEmails(mail: MailScope) {
  return listReadLaterMail(mail);
}

export async function saveForLater(mail: MailScope, id: string): Promise<void> {
  await addToReadLater(mail, id);
}

export async function unsaveForLater(mail: MailScope, id: string): Promise<void> {
  await removeFromReadLater(mail, id);
}

export async function scanSubscriptions(mail: MailScope, scanLimit: number) {
  return scanSenders(mail, scanLimit);
}

export async function unsubscribeSenders(
  mail: MailScope,
  items: { messageId: string; senderEmail: string }[],
) {
  return unsubscribeFrom(mail, items);
}

export async function snoozeEmail(
  ctx: WorkspaceCtx,
  mailbox: AgentMailbox,
  args: { id: string; wakeAt: string },
): Promise<OrFailure<typeof snoozeEmailOutput>> {
  const result = await snoozeMessage(mailScopeFor(ctx, mailbox), args);
  if (!result.ok || !result.wakeAt) {
    return { error: result.error ?? "Could not snooze that email" };
  }
  return {
    snoozed: true,
    mailboxId: mailbox.mailboxId,
    id: args.id,
    wakeAt: result.wakeAt,
  };
}

export async function cancelSnooze(
  mailbox: AgentMailbox,
  id: string,
): Promise<OrFailure<typeof cancelSnoozeOutput>> {
  const result = await cancelMessageSnooze(mailbox, id);
  if (!result.cancelled) {
    return { error: result.reason ?? "That snooze could not be cancelled" };
  }
  return {
    cancelled: true,
    mailboxId: mailbox.mailboxId,
    id,
    note: "The email stays archived; use unsnoozeEmail to bring it back now.",
  };
}

export async function unsnoozeEmail(
  mailbox: AgentMailbox,
  id: string,
): Promise<OrFailure<typeof unsnoozeEmailOutput>> {
  const result = await unsnoozeMessage(mailbox, id);
  if (!result.cancelled) {
    return { error: result.reason ?? "That snooze could not be cancelled" };
  }
  return { unsnoozed: true, mailboxId: mailbox.mailboxId, id };
}

export async function listSnoozed(
  mailbox: AgentMailbox,
): Promise<Output<typeof listSnoozedOutput>> {
  const emails = await listSnoozedEmails(mailbox);
  return {
    mailbox: mailbox.email,
    count: emails.length,
    emails: emails.map((e) => ({
      id: e.id,
      threadId: e.threadId,
      from: e.fromName || e.from,
      subject: e.subject,
      wakeAt: e.wakeAt,
      status: e.status,
      error: e.error,
    })),
  };
}

export async function scheduleEmail(
  ctx: WorkspaceCtx,
  mailbox: AgentMailbox,
  args: { payload: DraftPayload; scheduledFor: string; signature: boolean },
): Promise<OrFailure<typeof scheduleEmailOutput>> {
  const mail = mailScopeFor(ctx, mailbox);
  const from = await sendingMailbox(mail);
  const scheduled = await scheduleMessage(mail, from, {
    payload: args.payload,
    scheduledFor: args.scheduledFor,
    signature: args.signature ? "new" : null,
  });
  if ("error" in scheduled) return scheduled;
  return {
    scheduled: true,
    mailboxId: mailbox.mailboxId,
    scheduleId: scheduled.id,
    scheduledFor: scheduled.scheduledFor,
    addedBcc: scheduled.addedBcc,
    note: "Nothing is sent now; the workflow runner sends it at that time.",
  };
}

export async function listScheduled(
  ctx: WorkspaceCtx,
  mailbox: AgentMailbox,
): Promise<Output<typeof listScheduledOutput>> {
  const items = await listScheduledMessages({ mailboxes: mailbox.mailboxes, userId: ctx.userId });
  return {
    mailbox: mailbox.email,
    count: items.length,
    scheduled: items.map((item) => ({
      scheduleId: item.id,
      scheduledFor: item.scheduledFor.toISOString(),
      status: item.status,
      sent: item.sent,
      unconfirmed: item.unconfirmed,
      subject: item.subject,
      to: item.payload?.to ?? [],
      scheduledBy: item.scheduledByName,
      scheduledByYou: item.scheduledByMe,
      error: item.error,
    })),
  };
}

export async function cancelScheduled(
  mailbox: AgentMailbox,
  scheduleId: string,
): Promise<OrFailure<typeof cancelScheduledOutput>> {
  const result = await cancelScheduledMessage(mailbox, scheduleId);
  if (!result.cancelled) {
    return { error: result.reason ?? "That message could not be called back" };
  }
  return { cancelled: true, mailboxId: mailbox.mailboxId, scheduleId };
}

export async function retryScheduled(
  mailbox: AgentMailbox,
  scheduleId: string,
): Promise<OrFailure<typeof retryScheduledOutput>> {
  const result = await retryScheduledMessage(mailbox, scheduleId);
  if (!result) return { error: "That scheduled message is gone" };
  if (result.state === "refused") return { error: result.message };
  return {
    state: result.state,
    mailboxId: mailbox.mailboxId,
    scheduleId,
    message: result.message,
  };
}

export async function muteThread(args: {
  userId: string;
  mailboxId: string;
  threadId: string;
}): Promise<{ mailboxId: string; threadId: string }> {
  await db
    .insert(mailMute)
    .values({
      id: crypto.randomUUID(),
      userId: args.userId,
      mailboxId: args.mailboxId,
      threadId: args.threadId,
      createdAt: new Date(),
    })
    .onConflictDoNothing({ target: [mailMute.userId, mailMute.mailboxId, mailMute.threadId] });
  return { mailboxId: args.mailboxId, threadId: args.threadId };
}

export async function muteConversation(
  ctx: WorkspaceCtx,
  mailbox: AgentMailbox,
  threadId: string,
): Promise<Output<typeof muteOutput>> {
  await muteThreads(mailScopeFor(ctx, mailbox), [threadId]);
  return { muted: true, mailboxId: mailbox.mailboxId, threadId };
}

export async function unmuteThread(
  ctx: WorkspaceCtx,
  mailbox: AgentMailbox,
  threadId: string,
): Promise<Output<typeof muteOutput>> {
  await unmuteThreads(mailScopeFor(ctx, mailbox), [threadId]);
  return { muted: false, mailboxId: mailbox.mailboxId, threadId };
}

export async function listMuted(
  ctx: WorkspaceCtx,
  mailbox: AgentMailbox,
): Promise<Output<typeof listMutedOutput>> {
  const threadIds = await listMutedThreads(mailScopeFor(ctx, mailbox));
  return { mailbox: mailbox.email, count: threadIds.length, threadIds };
}

export async function addReadLater(
  ctx: WorkspaceCtx,
  mailbox: AgentMailbox,
  id: string,
): Promise<Output<typeof readLaterOutput>> {
  await saveForLater(mailScopeFor(ctx, mailbox), id);
  return { readLater: true, mailboxId: mailbox.mailboxId, id };
}

export async function removeReadLater(
  ctx: WorkspaceCtx,
  mailbox: AgentMailbox,
  id: string,
): Promise<Output<typeof readLaterOutput>> {
  await unsaveForLater(mailScopeFor(ctx, mailbox), id);
  return { readLater: false, mailboxId: mailbox.mailboxId, id };
}

export async function listReadLater(
  ctx: WorkspaceCtx,
  mailbox: AgentMailbox,
): Promise<Output<typeof listReadLaterOutput>> {
  const ids = await readLaterIds(mailScopeFor(ctx, mailbox));
  return { mailbox: mailbox.email, count: ids.length, ids };
}

export async function listSubscriptions(
  ctx: WorkspaceCtx,
  mailbox: AgentMailbox,
  scanLimit: number,
): Promise<Output<typeof listSubscriptionsOutput>> {
  const { senders, scanned } = await scanSubscriptions(mailScopeFor(ctx, mailbox), scanLimit);
  return {
    mailbox: mailbox.email,
    scanned,
    count: senders.length,
    senders: senders.map((s) => ({
      senderEmail: s.senderEmail,
      senderName: s.senderName,
      messageId: s.messageId,
      count: s.count,
      latestSubject: s.latestSubject,
      latestDate: s.latestDate,
      methods: s.methods,
      unsubscribed: s.unsubscribedStatus,
    })),
  };
}

export async function unsubscribe(
  ctx: WorkspaceCtx,
  mailbox: AgentMailbox,
  items: { messageId: string; senderEmail: string }[],
): Promise<Output<typeof unsubscribeOutput>> {
  const results = await unsubscribeSenders(mailScopeFor(ctx, mailbox), items);
  return { mailboxId: mailbox.mailboxId, results };
}

export async function unsubscribeInfo(args: {
  userId: string;
  mailboxId: string;
  adapter: MailAdapter;
  id: string;
  senderEmail: string;
}): Promise<{ methods: UnsubscribeMethod[]; unsubscribedStatus?: UnsubscribeStatus }> {
  const limited = await rateLimit(args.userId, RATE_LIMITS.mailUnsubscribeInfo);
  if (!limited.ok) throw new RateLimitedError(limited);

  const info = await args.adapter.getUnsubscribeInfo(args.id).catch(() => null);
  const methods = info ? unsubscribeMethods(parseUnsubscribeHeader(info)) : [];
  if (methods.length === 0) return { methods: [] };

  const senderEmail = extractEmailAddress(args.senderEmail) ?? args.senderEmail.toLowerCase();
  const [row] = await db
    .select({ status: mailUnsubscribe.status })
    .from(mailUnsubscribe)
    .where(
      and(
        eq(mailUnsubscribe.mailboxId, args.mailboxId),
        eq(mailUnsubscribe.senderEmail, senderEmail),
      ),
    )
    .limit(1);
  const status = row ? unsubscribeStatusSchema.safeParse(row.status) : null;
  return { methods, unsubscribedStatus: status?.success ? status.data : undefined };
}

export async function listMessagesInState(
  handle: MailHandle,
  userId: string,
  args: { folder: MailFolder; state: MailListState; pageToken?: string },
): Promise<MailListing> {
  const data = await listMailInState(
    { adapter: handle.adapter, userId },
    args.folder,
    args.state,
    args.pageToken,
  );
  return {
    mailbox: handle.email,
    emails: data.emails.map((email) => mailValue(handle, email)),
    nextPageToken: data.nextPageToken,
    total: data.total,
    errors: data.mailboxErrors ?? [],
  };
}
