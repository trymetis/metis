import "server-only";
import type { MailScope } from "@/mail/session";
import {
  cachedSummaryCards,
  summarizeThread as summarizeConversation,
} from "@/mail/thread-summary";

import type { Output } from "./output";
import type { summarizeThreadOutput } from "./schema";
import { type AgentMailbox, mailScopeFor, type WorkspaceCtx } from "./scope";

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
): Promise<Output<typeof summarizeThreadOutput>> {
  const { cards } = await threadSummary(mailScopeFor(ctx, mailbox), args.id, args.threadId);
  return {
    mailboxId: mailbox.mailboxId,
    id: args.id,
    count: cards.length,
    cards,
    note: cards.length === 0 ? "Nothing in this conversation needed a summary card." : undefined,
  };
}
