import "server-only";
import { readLaterEmails, readLaterIds, saveForLater, unsaveForLater } from "@/ops/inbox";
import { mailSession } from "@/server/middlewares/mail-session";
import {
  listReadLaterEmailsOutputSchema,
  listReadLaterOutputSchema,
  mailboxScopeSchema,
  readLaterAddInputSchema,
  readLaterMutationOutputSchema,
  readLaterRemoveInputSchema,
} from "@/server/schema";

export const readLaterRouter = {
  list: mailSession(mailboxScopeSchema)
    .output(listReadLaterOutputSchema)
    .handler(async ({ context }) => ({
      messageIds: await readLaterIds(context.mail),
    })),

  listEmails: mailSession(mailboxScopeSchema)
    .output(listReadLaterEmailsOutputSchema)
    .handler(async ({ context }) => ({
      emails: await readLaterEmails(context.mail),
    })),

  add: mailSession(readLaterAddInputSchema)
    .output(readLaterMutationOutputSchema)
    .handler(async ({ input, context }) => {
      await saveForLater(context.mail, input.messageId);
      return { success: true as const, messageId: input.messageId };
    }),

  remove: mailSession(readLaterRemoveInputSchema)
    .output(readLaterMutationOutputSchema)
    .handler(async ({ input, context }) => {
      await unsaveForLater(context.mail, input.messageId);
      return { success: true as const, messageId: input.messageId };
    }),
};
