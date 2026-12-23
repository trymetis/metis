import "server-only";
import { ORPCError } from "@orpc/server";

import { adapterForMailbox } from "@/mail/aggregate";
import {
  cacheMessage,
  deleteCachedMessage,
  getCachedMessage,
  touchCachedMessage,
} from "@/mail/cache";
import { seedProviderLabels } from "@/mail/labels";
import { rawText } from "@/mail/raw";
import { forSender, type MailSession, mailboxIds, scopeMessage } from "@/mail/session";
import {
  cancelMessageSnooze,
  listMessagesInState,
  listSnoozedEmails,
  snoozeMessage,
  unsnoozeMessage,
} from "@/ops/inbox";
import {
  archive,
  getMessage,
  getRaw,
  inboxUnread,
  listMessages,
  mailHandleOf,
  markRead,
  messageAuthentication,
  restore,
  searchMessages,
  send,
  star,
  suggestRecipients,
  trash,
  trashFolder,
} from "@/ops/mail";
import { mailSession } from "@/server/middlewares/mail-session";
import {
  bulkDeleteInputSchema,
  bulkDeleteOutputSchema,
  contactSuggestionsOutputSchema,
  deleteMessageInputSchema,
  getMessageInputSchema,
  listInStateInputSchema,
  getMessageOutputSchema,
  getRawOutputSchema,
  listMessagesInputSchema,
  listMessagesOutputSchema,
  listSnoozedOutputSchema,
  mailboxScopeSchema,
  markReadInputSchema,
  markReadOutputSchema,
  messageAuthenticationOutputSchema,
  messageIdInputSchema,
  searchMessagesInputSchema,
  searchMessagesOutputSchema,
  sendMessageInputSchema,
  sendMessageOutputSchema,
  snoozeMessageInputSchema,
  snoozeMessageOutputSchema,
  unreadCountOutputSchema,
  starMessageInputSchema,
  successSchema,
} from "@/server/schema";
import { RateLimitedError, rateLimit } from "@/services/rate-limit";
import { RATE_LIMITS } from "@/services/rate-limits";
import type { Email } from "@/types/mail";

import { resolveSender } from "./sender";
import { mailboxErrors, toEmail, toPartialEmail } from "./shape";

function adapterError(err: unknown): ORPCError<"BAD_GATEWAY", unknown> {
  return new ORPCError("BAD_GATEWAY", { cause: err });
}

function groupByMailbox(mail: MailSession, emails: Email[]): Map<string, Email[]> {
  const out = new Map<string, Email[]>();
  for (const email of emails) {
    const { mailboxId } = scopeMessage(mail, email.id);
    const bucket = out.get(mailboxId);
    if (bucket) bucket.push(email);
    else out.set(mailboxId, [email]);
  }
  return out;
}

export const messagesRouter = {
  list: mailSession(listMessagesInputSchema)
    .output(listMessagesOutputSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;

      try {
        const listed = await listMessages(mailHandleOf(mail), {
          folder: input.folder,
          pageToken: input.pageToken,
          limit: input.limit,
        });
        const emails = listed.emails.map((v) => toEmail(v, mail));

        const byMailbox = groupByMailbox(mail, emails);

        await Promise.all(
          [...byMailbox].map(([mailboxId, grouped]) =>
            seedProviderLabels({ mailboxId, emails: grouped }).catch((err: unknown) => {
              console.error("[mail/messages] provider label seed failed:", err);
            }),
          ),
        );

        return {
          emails,
          mailboxErrors: mailboxErrors(listed.errors),
          nextPageToken: listed.nextPageToken,
          total: listed.total,
        };
      } catch (err) {
        throw adapterError(err);
      }
    }),

  unreadCount: mailSession(mailboxScopeSchema)
    .output(unreadCountOutputSchema)
    .handler(async ({ context }) => {
      try {
        return { unread: await inboxUnread(mailHandleOf(context.mail)) };
      } catch (err) {
        throw adapterError(err);
      }
    }),

  listInState: mailSession(listInStateInputSchema)
    .output(listMessagesOutputSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;
      try {
        const listed = await listMessagesInState(mailHandleOf(mail), mail.userId, {
          folder: input.folder,
          state: input.state,
          pageToken: input.pageToken,
        });
        return {
          emails: listed.emails.map((v) => toEmail(v, mail)),
          mailboxErrors: mailboxErrors(listed.errors),
          nextPageToken: listed.nextPageToken,
          total: listed.total,
        };
      } catch (err) {
        throw adapterError(err);
      }
    }),

  get: mailSession(getMessageInputSchema)
    .output(getMessageOutputSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;
      const cacheable = input.folder !== "drafts";

      try {
        const scoped = scopeMessage(mail, input.id);
        if (cacheable) {
          const cached = await getCachedMessage(scoped);
          if (cached?.bodyHtml || cached?.bodyText) {
            await touchCachedMessage(scoped).catch((err: unknown) => {
              console.error("[mail/messages] body cache touch failed:", err);
            });
            return {
              bodyHtml: cached.bodyHtml ?? undefined,
              bodyText: cached.bodyText ?? undefined,
            };
          }
        }

        const body = toPartialEmail(
          await getMessage(mailHandleOf(mail), input.id, { lookupAttachments: false }),
          mail.isAggregate,
        );

        if (cacheable && (body.bodyHtml || body.bodyText)) {
          try {
            await cacheMessage(scoped, body);
          } catch (err) {
            console.error("[mail/messages] body cache write failed:", err);
          }
        }

        return body;
      } catch (err) {
        throw adapterError(err);
      }
    }),

  delete: mailSession(deleteMessageInputSchema)
    .output(successSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;

      try {
        await trash(mailHandleOf(mail), [input.id]);
        await deleteCachedMessage(scopeMessage(mail, input.id));
        return { success: true as const };
      } catch (err) {
        throw adapterError(err);
      }
    }),

  send: mailSession(sendMessageInputSchema)
    .output(sendMessageOutputSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;

      const rl = await rateLimit(mail.userId, RATE_LIMITS.mailSend);
      if (!rl.ok) {
        throw new RateLimitedError(rl);
      }

      const { workspaceSlug: _ws, mailboxSlug: _mb, fromMailboxSlug: _from, ...draft } = input;
      const from = await resolveSender(mail, input.fromMailboxSlug);

      try {
        const { addedBcc } = await send(
          {
            mailboxId: from.mailboxId,
            email: from.mailboxEmail,
            adapter: await adapterForMailbox(from),
          },
          {
            workspaceId: mail.workspaceId,
            mailboxId: from.mailboxId,
            mailboxEmail: from.mailboxEmail,
            userId: mail.userId,
          },
          forSender(mail, from, draft),
          { signature: null },
        );
        return { success: true as const, addedBcc };
      } catch (err) {
        throw adapterError(err);
      }
    }),

  search: mailSession(searchMessagesInputSchema)
    .output(searchMessagesOutputSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;

      if (!input.q.trim()) {
        return { emails: [] };
      }

      const found = await searchMessages([mailHandleOf(mail)], input.q);
      const [failed] = found.errors;
      if (failed?.cause !== undefined) throw adapterError(failed.cause);
      return {
        emails: found.emails.map((v) => toEmail(v, mail)),
        mailboxErrors: mailboxErrors(found.errors),
        nextPageToken: found.nextPageToken,
        total: found.total,
      };
    }),

  star: mailSession(starMessageInputSchema)
    .output(successSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;

      try {
        await star(mailHandleOf(mail), input.id, input.starred);
        return { success: true as const };
      } catch (err) {
        throw adapterError(err);
      }
    }),

  markRead: mailSession(markReadInputSchema)
    .output(markReadOutputSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;

      if (input.ids.length === 0) {
        return { success: true as const, updated: 0 };
      }

      try {
        await markRead(mailHandleOf(mail), input.ids, input.read);
        return { success: true as const, updated: input.ids.length };
      } catch (err) {
        throw adapterError(err);
      }
    }),

  contacts: mailSession(mailboxScopeSchema)
    .output(contactSuggestionsOutputSchema)
    .handler(async ({ context }) => {
      const { mail } = context;
      return {
        contacts: await suggestRecipients({
          userId: mail.userId,
          workspaceId: mail.workspaceId,
          mailboxIds: mailboxIds(mail),
          handle: mailHandleOf(mail),
          throwWhenLimited: true,
        }),
      };
    }),

  bulkDelete: mailSession(bulkDeleteInputSchema)
    .output(bulkDeleteOutputSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;

      try {
        const handle = mailHandleOf(mail);
        const { ids } =
          input.deleteAll && input.folder
            ? await trashFolder(handle, input.folder)
            : await trash(handle, input.ids ?? []);
        return { success: true as const, deleted: ids.length };
      } catch (err) {
        throw adapterError(err);
      }
    }),

  archive: mailSession(messageIdInputSchema)
    .output(successSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;

      try {
        await archive(mailHandleOf(mail), input.id);
        return { success: true as const };
      } catch (err) {
        throw adapterError(err);
      }
    }),

  restore: mailSession(messageIdInputSchema)
    .output(successSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;

      try {
        await restore(mailHandleOf(mail), input.id);
        return { success: true as const };
      } catch (err) {
        throw adapterError(err);
      }
    }),

  authentication: mailSession(messageIdInputSchema)
    .output(messageAuthenticationOutputSchema)
    .handler(async ({ input, context }) => {
      try {
        return await messageAuthentication(mailHandleOf(context.mail), input.id);
      } catch (err) {
        throw adapterError(err);
      }
    }),

  getRaw: mailSession(messageIdInputSchema)
    .output(getRawOutputSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;

      try {
        return { raw: rawText(await getRaw(mailHandleOf(mail), input.id)) };
      } catch (err) {
        console.error("[mail/raw]", err);
        throw new ORPCError("BAD_GATEWAY", { cause: err });
      }
    }),

  snooze: mailSession(snoozeMessageInputSchema)
    .output(snoozeMessageOutputSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;

      const result = await snoozeMessage(mail, {
        id: input.id,
        wakeAt: input.wakeAt,
        folder: input.folder,
      });

      if (!result.ok || !result.id || !result.wakeAt) {
        throw new ORPCError(result.invalid ? "BAD_REQUEST" : "BAD_GATEWAY", {
          message: result.error ?? "Could not snooze that message",
        });
      }

      return { id: result.id, wakeAt: result.wakeAt };
    }),

  cancelSnooze: mailSession(messageIdInputSchema)
    .output(successSchema)
    .handler(async ({ input, context }) => {
      const result = await cancelMessageSnooze(context.mail, input.id);
      if (!result.cancelled) {
        throw new ORPCError("CONFLICT", {
          message: result.reason ?? "That snooze could not be cancelled",
        });
      }
      return { success: true as const };
    }),

  unsnooze: mailSession(messageIdInputSchema)
    .output(successSchema)
    .handler(async ({ input, context }) => {
      let result: Awaited<ReturnType<typeof unsnoozeMessage>>;
      try {
        result = await unsnoozeMessage(context.mail, input.id);
      } catch (err) {
        throw adapterError(err);
      }
      if (!result.cancelled) {
        throw new ORPCError("CONFLICT", { message: result.reason });
      }
      return { success: true as const };
    }),

  listSnoozed: mailSession(mailboxScopeSchema)
    .output(listSnoozedOutputSchema)
    .handler(async ({ context }) => ({
      emails: await listSnoozedEmails(context.mail),
    })),
};
