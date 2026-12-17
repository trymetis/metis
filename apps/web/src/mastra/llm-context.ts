import "server-only";
import { RequestContext } from "@mastra/core/request-context";

import { getLlm, type LlmDriver } from "@/services/llm";

import { findAgentScope } from "./runtime-context";

const LLM_USER = "llmUser";

export function llmRequestContext(userId: string | null): RequestContext {
  const rc = new RequestContext();
  rc.set(LLM_USER, userId);
  return rc;
}

export function modelFor(role: "chat" | "smartReply" | "classifier" | "summary") {
  return async ({ requestContext }: { requestContext: RequestContext }) => {
    const stored: unknown = requestContext.get(LLM_USER);
    const userId =
      typeof stored === "string" ? stored : (findAgentScope(requestContext)?.ws.userId ?? null);
    const llm: LlmDriver = await getLlm(userId);
    return llm[role];
  };
}
