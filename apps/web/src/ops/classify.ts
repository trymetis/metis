import "server-only";
import { classifyMessages } from "@/mail/classify";
import type { MailSession } from "@/mail/session";
import { RateLimitedError, rateLimit } from "@/services/rate-limit";
import { RATE_LIMITS } from "@/services/rate-limits";

export async function classifyLabels(
  mail: MailSession,
  items: Parameters<typeof classifyMessages>[1],
): ReturnType<typeof classifyMessages> {
  return classifyMessages(mail, items, async () => {
    const limited = await rateLimit(mail.userId, RATE_LIMITS.mailClassify);
    if (!limited.ok) throw new RateLimitedError(limited);
  });
}
