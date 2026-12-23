import "server-only";
import { type AuthenticationResults, authenticationResults } from "../authentication";
import { formatAddresses, headerValue, parseRaw } from "./source";

export const SHOWN_LIMIT = 1_000_000;

export interface OriginalSummary {
  messageId: string;
  date: string;
  from: string;
  to: string;
  subject: string;
  auth: AuthenticationResults;
}

export async function summarizeOriginal(raw: Buffer): Promise<OriginalSummary> {
  const email = await parseRaw(raw);
  return {
    messageId: email.messageId ?? "",
    date: headerValue(email, "date") ?? "",
    from: formatAddresses(email.from),
    to: formatAddresses(email.to),
    subject: email.subject ?? "",
    auth: authenticationResults(headerValue(email, "authentication-results")),
  };
}

function emlName(subject: string): string {
  const base = subject
    .replace(/[^\w .-]+/g, "_")
    .trim()
    .slice(0, 80);
  return `${base || "message"}.eml`;
}

export async function originalDownload(raw: Buffer): Promise<Response> {
  const { subject } = await summarizeOriginal(raw);
  return new Response(new Uint8Array(raw), {
    headers: {
      "Content-Type": "message/rfc822",
      "Content-Disposition": `attachment; filename="${emlName(subject)}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
