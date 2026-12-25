import "server-only";
import type { MailScope } from "@/mail/session";
import {
  cachedSummaryCards,
  summarizeThread as summarizeConversation,
} from "@/mail/thread-summary";

import type { OrFailure } from "./output";
import type { summarizeThreadOutput } from "./schema";
import { type AgentMailbox, mailScopeFor, type WorkspaceCtx } from "./scope";

const SUMMARY_FAILED =
  "could not be summarized. It is tried again when it is opened an hour or more after the failure; read the messages instead.";

export async function threadSummary(mail: MailScope, messageId: string, threadId?: string) {
  return summarizeConversation(mail, messageId, threadId);
}

export async function summaryPreviews(
  mail: MailScope,
  threads: Parameters<typeof cachedSummaryCards>[1],
): ReturnType<typeof cachedSummaryCards> {
  return cachedSummaryCards(mail, threads);
}

export async function summarizeThread(
  ctx: WorkspaceCtx,
  mailbox: AgentMailbox,
  args: { id: string; threadId?: string },
): Promise<OrFailure<typeof summarizeThreadOutput>> {
  const { cards, failed } = await threadSummary(mailScopeFor(ctx, mailbox), args.id, args.threadId);
  if (failed && cards.length === 0) return { error: `This conversation ${SUMMARY_FAILED}` };
  let note: string | undefined;
  if (failed) note = `These cards are from before the newest messages, which ${SUMMARY_FAILED}`;
  else if (cards.length === 0) note = "Nothing in this conversation needed a summary card.";
  return {
    mailboxId: mailbox.mailboxId,
    id: args.id,
    count: cards.length,
    cards,
    note,
  };
}
