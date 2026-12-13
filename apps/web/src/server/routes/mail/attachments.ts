import "server-only";
import { ORPCError } from "@orpc/server";

import {
  downloadAttachment,
  listAttachments,
  mailHandleOf,
  MissingAttachmentError,
} from "@/ops/mail";
import { mailSession } from "@/server/middlewares/mail-session";
import {
  downloadAttachmentInputSchema,
  downloadAttachmentOutputSchema,
  listAttachmentsInputSchema,
  listAttachmentsOutputSchema,
} from "@/server/schema";

export const attachmentsRouter = {
  list: mailSession(listAttachmentsInputSchema)
    .output(listAttachmentsOutputSchema)
    .handler(async ({ input, context }) => {
      try {
        const attachments = await listAttachments(mailHandleOf(context.mail), input.id);
        return {
          attachments: attachments.map((a) => ({
            id: a.id,
            filename: a.filename,
            mimeType: a.mimeType,
            size: a.size,
          })),
        };
      } catch (err) {
        throw new ORPCError("BAD_GATEWAY", { cause: err });
      }
    }),

  download: mailSession(downloadAttachmentInputSchema)
    .output(downloadAttachmentOutputSchema)
    .handler(async ({ input, context }) => {
      let result: Awaited<ReturnType<typeof downloadAttachment>>;
      try {
        result = await downloadAttachment(mailHandleOf(context.mail), input.id, input.attachmentId);
      } catch (err) {
        if (err instanceof MissingAttachmentError) {
          throw new ORPCError("NOT_FOUND", { message: err.message });
        }
        throw new ORPCError("BAD_GATEWAY", { cause: err });
      }
      return {
        data: result.data.toString("base64"),
        mimeType: result.mimeType ?? input.mimeType,
        filename: input.filename,
        size: result.data.length,
      };
    }),
};
