import { headers as nextHeaders } from "next/headers";

import { chatResponse, readChatRequest } from "@/ai/chat-request";
import { streamContactsChat } from "@/ai/chat-streams";
import { getAddressBookSession } from "@/contacts/session";
import { addressBookScopeSchema } from "@/server/schema";
import { aiEnabled } from "@/services/llm";
import { rateLimit, tooManyRequests } from "@/services/rate-limit";
import { RATE_LIMITS } from "@/services/rate-limits";

export async function POST(request: Request) {
  if (!aiEnabled()) return new Response(null, { status: 404 });

  const h = await nextHeaders();
  const chat = await readChatRequest(request, addressBookScopeSchema);
  if (chat instanceof Response) return chat;

  const { scope, turn } = chat;
  const session = await getAddressBookSession(h, scope.workspaceSlug, scope.addressBookSlug);
  if (!session) return new Response("Unauthorized", { status: 401 });

  const rl = await rateLimit(session.userId, RATE_LIMITS.aiChat);
  if (!rl.ok) return tooManyRequests(rl);

  const stream = await streamContactsChat(session, h, turn);
  if (!stream) {
    return Response.json({ error: "AI is turned off for this address book" }, { status: 403 });
  }
  return chatResponse(stream, turn);
}
