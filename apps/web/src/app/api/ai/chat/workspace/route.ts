import { chatResponse, readChatRequest } from "@/ai/chat-request";
import { streamWorkspaceChat } from "@/ai/chat-streams";
import { createAssistantThread, findThread } from "@/ai/threads";
import { getAppUser } from "@/auth/session";
import { workspaceScopeSchema } from "@/server/schema";
import { aiEnabled } from "@/services/llm";
import { rateLimit, tooManyRequests } from "@/services/rate-limit";
import { RATE_LIMITS } from "@/services/rate-limits";

export async function POST(request: Request) {
  if (!aiEnabled()) return new Response(null, { status: 404 });

  const chat = await readChatRequest(request, workspaceScopeSchema);
  if (chat instanceof Response) return chat;

  const { scope, turn } = chat;
  const session = await getAppUser(request.headers, scope.workspaceSlug);
  if (!session?.workspaceId || !session.workspaceRole) {
    return new Response("Unauthorized", { status: 401 });
  }
  const { userId, workspaceId, workspaceRole } = session;
  const owner = { userId, workspaceId };

  const found = await findThread(turn.threadId, owner);
  if (found === "foreign") return new Response("Not found", { status: 404 });

  const rl = await rateLimit(userId, RATE_LIMITS.aiWorkspaceChat);
  if (!rl.ok) return tooManyRequests(rl);

  const thread =
    found === "missing" ? await createAssistantThread(owner, undefined, turn.threadId) : found;
  const stream = await streamWorkspaceChat(
    { ...owner, workspaceRole },
    request.headers,
    thread,
    turn,
  );
  if (!stream) {
    return Response.json({ error: "AI is turned off for this workspace" }, { status: 403 });
  }
  return chatResponse(stream, turn);
}
