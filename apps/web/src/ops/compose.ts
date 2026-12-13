import "server-only";
import { draftApology, draftStanceReply, rewriteText } from "@/mail/compose-ai";
import type { MailSession } from "@/mail/session";
import { generateSmartReplies } from "@/mail/smart-replies";
import { RateLimitedError, rateLimit } from "@/services/rate-limit";
import { RATE_LIMITS, type RateLimitRule } from "@/services/rate-limits";

async function limit(userId: string, rule: RateLimitRule): Promise<void> {
  const limited = await rateLimit(userId, rule);
  if (!limited.ok) throw new RateLimitedError(limited);
}

export async function smartReplies(
  mail: MailSession,
  request: Parameters<typeof generateSmartReplies>[1],
): ReturnType<typeof generateSmartReplies> {
  await limit(mail.userId, RATE_LIMITS.smartReplies);
  return generateSmartReplies(mail, request);
}

export async function apologyDraft(
  mail: MailSession,
  input: Parameters<typeof draftApology>[1],
): Promise<string> {
  await limit(mail.userId, RATE_LIMITS.draftApology);
  return draftApology(mail, input);
}

export async function stanceDraft(
  mail: MailSession,
  input: Parameters<typeof draftStanceReply>[1],
): Promise<string> {
  await limit(mail.userId, RATE_LIMITS.draftStance);
  return draftStanceReply(mail, input);
}

export async function rewrite(
  mail: MailSession,
  input: Parameters<typeof rewriteText>[1],
): Promise<string> {
  await limit(mail.userId, RATE_LIMITS.rewriteText);
  return rewriteText(mail, input);
}
