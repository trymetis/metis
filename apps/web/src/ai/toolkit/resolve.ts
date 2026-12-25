import "server-only";
import { sanitizeError } from "@/lib/errors/sanitize-error";
import { RateLimitedError } from "@/services/rate-limit";

export class ToolRefusal extends Error {}

export async function withToolErrors<R>(fn: () => Promise<R> | R): Promise<R | { error: string }> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ToolRefusal || err instanceof RateLimitedError)
      return { error: err.message };
    console.error("[agent-tool]", err);
    return { error: sanitizeError(err) };
  }
}
