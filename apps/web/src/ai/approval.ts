import { z } from "zod";

const DECLINE_REASON_MAX = 2000;

export const declineSchema = z.object({
  declined: z.literal(true),
  reason: z.string().max(DECLINE_REASON_MAX).optional(),
});

export const ALREADY_ANSWERED =
  "This was already answered in another tab, or it waited too long. Reload the chat to see where it stands.";

export type Decline = z.infer<typeof declineSchema>;

export function decline(reason?: string): Decline {
  const text = reason?.trim().slice(0, DECLINE_REASON_MAX);
  return text ? { declined: true, reason: text } : { declined: true };
}
