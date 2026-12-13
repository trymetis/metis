import "server-only";
import { ORPCError } from "@orpc/server";

import { sanitizeError } from "@/lib/errors/sanitize-error";
import { type MailSession, policyForMailbox, scopeMessage } from "@/mail/session";
import { apologyDraft, rewrite, smartReplies, stanceDraft } from "@/ops/compose";
import { analyzeMessage, PhishingRefusal, type PhishingRefusalKind } from "@/ops/phishing";
import { summaryPreviews, threadSummary } from "@/ops/summaries";
import { RateLimitedError } from "@/services/rate-limit";
import type { AnalysisResult } from "@/types/analysis";

import { mailSession } from "../middlewares/mail-session";
import {
  analysisResultSchema,
  analyzePhishingInputSchema,
  draftApologyInputSchema,
  draftReplyOutputSchema,
  draftStanceInputSchema,
  rewriteTextInputSchema,
  rewriteTextOutputSchema,
  smartRepliesInputSchema,
  smartRepliesOutputSchema,
  summaryPreviewsInputSchema,
  summaryPreviewsOutputSchema,
  threadSummaryInputSchema,
  threadSummaryOutputSchema,
} from "../schema";

function requireAi(mail: MailSession, messageId: string) {
  const scoped = scopeMessage(mail, messageId);
  if (!policyForMailbox(mail, scoped.mailboxId).ai) {
    throw new ORPCError("FORBIDDEN", {
      message: "AI is turned off for this mailbox",
    });
  }
  return scoped;
}

function requireMailboxAi(mail: MailSession) {
  if (!mail.mailboxes.every((m) => policyForMailbox(mail, m.mailboxId).ai)) {
    throw new ORPCError("FORBIDDEN", {
      message: "AI is turned off for this mailbox",
    });
  }
}

function forViewer(analysis: AnalysisResult) {
  return {
    classification: analysis.classification,
    action: analysis.action,
    confidence: analysis.confidence,
    reasons: analysis.reasons,
  };
}

const REFUSAL_CODES = {
  disabled: "PRECONDITION_FAILED",
  off: "FORBIDDEN",
  empty: "BAD_REQUEST",
} as const satisfies Record<PhishingRefusalKind, string>;

export const aiRouter = {
  analyzePhishing: mailSession(analyzePhishingInputSchema)
    .output(analysisResultSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;
      try {
        const { analysis } = await analyzeMessage({
          mail,
          userId: mail.userId,
          id: input.id,
          headers: context.headers,
        });
        return forViewer(analysis);
      } catch (err) {
        if (err instanceof PhishingRefusal) {
          throw new ORPCError(REFUSAL_CODES[err.kind], { message: err.message });
        }
        if (err instanceof ORPCError || err instanceof RateLimitedError) throw err;
        throw new ORPCError("BAD_GATEWAY", { cause: err });
      }
    }),

  smartReplies: mailSession(smartRepliesInputSchema)
    .output(smartRepliesOutputSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;
      requireAi(mail, input.id);

      try {
        return { replies: await smartReplies(mail, input) };
      } catch (err) {
        if (err instanceof RateLimitedError) throw err;
        return {
          replies: [],
          error: sanitizeError(err),
        };
      }
    }),

  draftApology: mailSession(draftApologyInputSchema)
    .output(draftReplyOutputSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;
      requireAi(mail, input.messageId);

      return { bodyHtml: await apologyDraft(mail, input) };
    }),

  draftStance: mailSession(draftStanceInputSchema)
    .output(draftReplyOutputSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;
      requireAi(mail, input.messageId);

      return { bodyHtml: await stanceDraft(mail, input) };
    }),

  threadSummary: mailSession(threadSummaryInputSchema)
    .output(threadSummaryOutputSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;
      requireAi(mail, input.messageId);

      try {
        const { spec, failed } = await threadSummary(mail, input.messageId, input.threadId);
        return { spec, failed };
      } catch (err) {
        if (err instanceof RateLimitedError) throw err;
        throw new ORPCError("BAD_GATEWAY", { cause: err });
      }
    }),

  summaryPreviews: mailSession(summaryPreviewsInputSchema)
    .output(summaryPreviewsOutputSchema)
    .handler(async ({ input, context }) => ({
      cards: await summaryPreviews(context.mail, input.threads),
    })),

  rewriteText: mailSession(rewriteTextInputSchema)
    .output(rewriteTextOutputSchema)
    .handler(async ({ input, context }) => {
      const { mail } = context;
      requireMailboxAi(mail);

      return { text: await rewrite(mail, input) };
    }),
};
