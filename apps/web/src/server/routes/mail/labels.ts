import "server-only";
import { classifyLabels } from "@/ops/classify";
import {
  labelMap,
  labelMessages,
  listLabelledMessages,
  restoreLabels,
  setMessageLabel,
} from "@/ops/labels";
import { mailSession } from "@/server/middlewares/mail-session";
import {
  classifyInputSchema,
  classifyOutputSchema,
  clearOnMessageInputSchema,
  clearOnMessageOutputSchema,
  getMapOutputSchema,
  listLabelledInputSchema,
  listMessagesOutputSchema,
  mailboxScopeSchema,
  restoreLabelsInputSchema,
  restoreLabelsOutputSchema,
  setOnMessageInputSchema,
  setOnMessageOutputSchema,
  setOnMessagesInputSchema,
  setOnMessagesOutputSchema,
} from "@/server/schema";

import { mailboxErrors, toEmail } from "./shape";

export const labelsRouter = {
  listEmails: mailSession(listLabelledInputSchema)
    .output(listMessagesOutputSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;
      const listed = await listLabelledMessages(mail, input.label, input.pageToken);
      return {
        emails: listed.emails.map((v) => toEmail(v, mail)),
        mailboxErrors: mailboxErrors(listed.errors),
        nextPageToken: listed.nextPageToken,
        total: listed.total,
      };
    }),

  getMap: mailSession(mailboxScopeSchema)
    .output(getMapOutputSchema)
    .handler(async ({ context }) => ({ labels: await labelMap(context.mail) })),

  classify: mailSession(classifyInputSchema)
    .output(classifyOutputSchema)
    .handler(async ({ input, context }) => ({
      labels: await classifyLabels(context.mail, input.items),
    })),

  setOnMessage: mailSession(setOnMessageInputSchema)
    .output(setOnMessageOutputSchema)
    .handler(async ({ input, context }) => {
      await setMessageLabel(context.mail, input.id, input.label, { validate: false });
      return { success: true as const, messageId: input.id, label: input.label };
    }),

  clearOnMessage: mailSession(clearOnMessageInputSchema)
    .output(clearOnMessageOutputSchema)
    .handler(async ({ input, context }) => {
      await setMessageLabel(context.mail, input.id, null);
      return { success: true as const };
    }),

  setOnMessages: mailSession(setOnMessagesInputSchema)
    .output(setOnMessagesOutputSchema)
    .handler(async ({ input, context }) => ({
      success: true as const,
      previous: await labelMessages(context.mail, input.ids, input.label),
    })),

  restoreLabels: mailSession(restoreLabelsInputSchema)
    .output(restoreLabelsOutputSchema)
    .handler(async ({ input, context }) => {
      await restoreLabels(context.mail, input.entries);
      return { success: true as const };
    }),
};
