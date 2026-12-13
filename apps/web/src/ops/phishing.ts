import "server-only";
import { sanitizeError } from "@/lib/errors/sanitize-error";
import { cacheAnalysis, getCachedAnalysis } from "@/mail/cache";
import { type MailScope, policyForMailbox, scopeMessage } from "@/mail/session";
import { getPhishingDetection, phishingDetectionEnabled } from "@/services/phishing-detection";
import { enforceRateLimit, RateLimitedError } from "@/services/rate-limit";
import { RATE_LIMITS } from "@/services/rate-limits";
import type { AnalysisResult } from "@/types/analysis";

import { getRaw, mailHandleOf } from "./mail";
import type { Output } from "./output";
import { analyzePhishingOutput } from "./schema";
import type { AgentMailbox } from "./scope";

export type PhishingRefusalKind = "disabled" | "off" | "empty";

export class PhishingRefusal extends Error {
  constructor(message: string, kind: PhishingRefusalKind) {
    super(message);
    this.kind = kind;
  }

  readonly kind: PhishingRefusalKind;
}

export async function analyzeMessage(args: {
  mail: Pick<MailScope, "adapter" | "mailboxes" | "isAggregate">;
  userId: string;
  id: string;
  headers?: Headers;
}): Promise<{ analysis: AnalysisResult; cached: boolean }> {
  if (!phishingDetectionEnabled()) {
    throw new PhishingRefusal("Phishing detection is disabled", "disabled");
  }
  const scoped = scopeMessage(args.mail, args.id);
  if (!policyForMailbox(args.mail, scoped.mailboxId).phishingDetection) {
    throw new PhishingRefusal("Phishing detection is turned off for this mailbox", "off");
  }
  const cached = await getCachedAnalysis(scoped);
  if (cached) return { analysis: cached, cached: true };
  await enforceRateLimit(args.userId, RATE_LIMITS.phishingAnalyze);
  const raw = await getRaw(mailHandleOf(args.mail), args.id);
  if (raw.length === 0) throw new PhishingRefusal("No content to analyze", "empty");
  const analysis = await getPhishingDetection().analyze({
    userId: args.userId,
    rawMimeBase64: raw.toString("base64"),
    headers: args.headers,
  });
  await cacheAnalysis(scoped, analysis);
  return { analysis, cached: false };
}

export async function analyzePhishing(args: {
  mailbox: AgentMailbox;
  userId: string;
  id: string;
  headers?: Headers;
}): Promise<Output<typeof analyzePhishingOutput>> {
  const { id } = args;
  try {
    const { analysis, cached } = await analyzeMessage({
      mail: args.mailbox,
      userId: args.userId,
      id,
      headers: args.headers,
    });
    return {
      id,
      classification: analysis.classification,
      risk_score: analysis.risk_score,
      confidence: analysis.confidence,
      action: analysis.action,
      reasons: analysis.reasons,
      cached,
    };
  } catch (err) {
    if (err instanceof PhishingRefusal || err instanceof RateLimitedError) {
      return { id, error: err.message };
    }
    console.error("[agent-tool]", err);
    return { id, error: sanitizeError(err) };
  }
}
