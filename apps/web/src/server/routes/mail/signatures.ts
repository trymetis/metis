import "server-only";
import { ORPCError } from "@orpc/server";

import {
  deleteSignatureFor,
  mailboxSignatures,
  saveSignatureFor,
  signaturesForCompose,
} from "@/ops/mail";
import { mailSession } from "@/server/middlewares/mail-session";
import {
  composeSignaturesInputSchema,
  composeSignaturesOutputSchema,
  deleteMailboxSignatureInputSchema,
  listMailboxSignaturesInputSchema,
  listMailboxSignaturesOutputSchema,
  saveMailboxSignatureInputSchema,
  saveSignatureOutputSchema,
  successSchema,
} from "@/server/schema";

import { resolveSender } from "./sender";

export const signaturesRouter = {
  list: mailSession(listMailboxSignaturesInputSchema)
    .output(listMailboxSignaturesOutputSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;
      const from = await resolveSender(mail, input.fromMailboxSlug);
      const { mailbox, personal, canEdit } = await mailboxSignatures(mail.userId, from.mailboxId);
      return { mailbox, personal, canEditMailbox: canEdit };
    }),

  save: mailSession(saveMailboxSignatureInputSchema)
    .output(saveSignatureOutputSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;
      const from = await resolveSender(mail, input.fromMailboxSlug);
      const signature = await saveSignatureFor(mail, input.scope, from.mailboxId, input.signature);
      if (signature && "error" in signature) {
        throw new ORPCError("FORBIDDEN", { message: signature.error });
      }
      if (!signature) throw new ORPCError("NOT_FOUND", { message: "That signature is gone" });
      return { signature };
    }),

  delete: mailSession(deleteMailboxSignatureInputSchema)
    .output(successSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;
      const from = await resolveSender(mail, input.fromMailboxSlug);
      const deleted = await deleteSignatureFor(mail, input.scope, from.mailboxId, input.id);
      if (typeof deleted === "object") throw new ORPCError("FORBIDDEN", { message: deleted.error });
      if (!deleted) throw new ORPCError("NOT_FOUND", { message: "That signature is gone" });
      return { success: true as const };
    }),

  forCompose: mailSession(composeSignaturesInputSchema)
    .output(composeSignaturesOutputSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;
      const from = await resolveSender(mail, input.fromMailboxSlug);
      return signaturesForCompose({
        workspaceId: mail.workspaceId,
        mailboxId: from.mailboxId,
        mailboxEmail: from.mailboxEmail,
        userId: mail.userId,
      });
    }),
};
