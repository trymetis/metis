import "server-only";
import { ORPCError } from "@orpc/server";

import { scopeMessage } from "@/mail/session";
import { scanSubscriptions, unsubscribeInfo, unsubscribeSenders } from "@/ops/inbox";
import { mailSession } from "@/server/middlewares/mail-session";
import {
  bulkUnsubscribeInputSchema,
  bulkUnsubscribeOutputSchema,
  listSubscriptionsInputSchema,
  listSubscriptionsOutputSchema,
  unsubscribeInfoInputSchema,
  unsubscribeInfoOutputSchema,
} from "@/server/schema";
import { RateLimitedError } from "@/services/rate-limit";

export const subscriptionsRouter = {
  infoForMessage: mailSession(unsubscribeInfoInputSchema)
    .output(unsubscribeInfoOutputSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;

      return unsubscribeInfo({
        userId: mail.userId,
        mailboxId: scopeMessage(mail, input.id).mailboxId,
        adapter: mail.adapter,
        id: input.id,
        senderEmail: input.senderEmail,
      });
    }),

  list: mailSession(listSubscriptionsInputSchema)
    .output(listSubscriptionsOutputSchema)
    .handler(async ({ input, context }) => {
      try {
        return await scanSubscriptions(context.mail, input.scanLimit);
      } catch (err) {
        if (err instanceof RateLimitedError) throw err;
        throw new ORPCError("BAD_GATEWAY", { cause: err });
      }
    }),

  unsubscribe: mailSession(bulkUnsubscribeInputSchema)
    .output(bulkUnsubscribeOutputSchema)
    .handler(async ({ input, context }) => ({
      results: await unsubscribeSenders(context.mail, input.items),
    })),
};
