import "server-only";
import { chatParamsFromRequestBody, toServerSentEventsResponse } from "@tanstack/ai";
import type { z } from "zod";

import type { ChatStream, ChatTurn } from "./chat-streams";

export interface ChatRequest<T> {
  scope: T;
  turn: ChatTurn & { abortController: AbortController };
}

function invalid(error: string): Response {
  return Response.json({ error }, { status: 400 });
}

export async function readChatRequest<S extends z.ZodType>(
  request: Request,
  scopeSchema: S,
): Promise<ChatRequest<z.output<S>> | Response> {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return invalid("Invalid JSON");
  }
  let params: Awaited<ReturnType<typeof chatParamsFromRequestBody>>;
  try {
    params = await chatParamsFromRequestBody(json);
  } catch {
    return invalid("Invalid request body");
  }
  const scope = scopeSchema.safeParse(params.forwardedProps);
  if (!scope.success || !params.threadId || !params.runId) return invalid("Invalid request body");
  const { messages, threadId, runId, parentRunId, resume } = params;
  return {
    scope: scope.data,
    turn: {
      messages,
      threadId,
      runId,
      parentRunId,
      resume,
      abortController: new AbortController(),
    },
  };
}

export function chatResponse(stream: ChatStream, turn: { abortController: AbortController }) {
  return toServerSentEventsResponse(stream, {
    abortController: turn.abortController,
    headers: { "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" },
  });
}
