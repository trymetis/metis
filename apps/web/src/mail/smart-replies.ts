import "server-only";
import { generateObject } from "@/ai/generate";
import { recordAiUsage } from "@/ai/usage";
import { smartRepliesGenerationSchema } from "@/server/schema";
import { getLlm } from "@/services/llm";

import type { MailSession } from "./session";
import { SMART_REPLY_INSTRUCTIONS, smartReplyPrompt } from "./smart-reply-prompt";

export interface SmartReplyRequest {
  id: string;
  sender?: string;
  subject?: string;
  snippet?: string;
}

export async function generateSmartReplies(
  mail: MailSession,
  request: SmartReplyRequest,
): Promise<{ label: string; body: string }[]> {
  const body = await mail.adapter.getMessage(request.id);

  const { smartReply } = getLlm();
  const result = await generateObject({
    adapter: smartReply,
    feature: "smart-replies",
    instructions: SMART_REPLY_INSTRUCTIONS,
    prompt: smartReplyPrompt({
      sender: request.sender,
      subject: request.subject,
      snippet: request.snippet,
      body,
    }),
    schema: smartRepliesGenerationSchema,
  });

  recordAiUsage({
    userId: mail.userId,
    workspaceId: mail.workspaceId,
    feature: "smart-replies",
    model: smartReply.model,
    usage: result.usage,
    steps: result.calls || 1,
    finishReason: result.finishReason,
  });

  if (!result.ok) throw result.error;
  return result.object.replies;
}
