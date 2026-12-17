import { createUIMessageStreamResponse } from "ai";
import { headers as nextHeaders } from "next/headers";

import { parseUIMessages } from "@/ai/messages";
import { getAddressBookSession } from "@/contacts/session";
import { streamContactsChat } from "@/mastra/chat-streams";
import { contactsChatInputSchema } from "@/server/schema";
import { aiEnabled, withoutAiKey } from "@/services/llm";
import { rateLimit, tooManyRequests } from "@/services/rate-limit";
import { RATE_LIMITS } from "@/services/rate-limits";

export async function POST(request: Request) {
  if (!aiEnabled()) return new Response(null, { status: 404 });

  const h = await nextHeaders();

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = contactsChatInputSchema.safeParse(json);
  if (!parsed.success) {
    return Response.json({ error: "Invalid request body" }, { status: 400 });
  }

  const body = parsed.data;
  const messages = await parseUIMessages(body.messages);
  if (!messages) {
    return Response.json({ error: "Invalid request body" }, { status: 400 });
  }
  const session = await getAddressBookSession(h, body.workspaceSlug, body.addressBookSlug);
  if (!session) return new Response("Unauthorized", { status: 401 });

  const rl = await rateLimit(session.userId, RATE_LIMITS.aiChat);
  if (!rl.ok) return tooManyRequests(rl);

  const keyless = await withoutAiKey(session.userId);
  if (keyless) return keyless;

  const stream = await streamContactsChat(session, h, {
    messages,
    trigger: body.trigger,
  });
  if (!stream) {
    return Response.json({ error: "AI is turned off for this address book" }, { status: 403 });
  }

  return createUIMessageStreamResponse({ stream });
}
