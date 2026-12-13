import "server-only";
import { ORPCError } from "@orpc/server";

import { getThread, mailHandleOf } from "@/ops/mail";
import { mailSession } from "@/server/middlewares/mail-session";
import { getThreadInputSchema, getThreadOutputSchema } from "@/server/schema";

import { toEmail } from "./shape";

export const threadRouter = {
  get: mailSession(getThreadInputSchema)
    .output(getThreadOutputSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;

      try {
        const thread = await getThread(mailHandleOf(mail), input.threadId);
        return { messages: thread.messages.map((v) => toEmail(v, mail)) };
      } catch (err) {
        throw new ORPCError("BAD_GATEWAY", { cause: err });
      }
    }),
};
