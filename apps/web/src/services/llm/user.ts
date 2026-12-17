import "server-only";
import { eq } from "drizzle-orm";

import { isOwnerEmail } from "@/auth/owner";
import { getInstanceConfig } from "@/config/runtime";
import type { LlmConfig } from "@/config/schema";
import { db } from "@/db";
import { user, userLlm } from "@/db/schema";
import { NotVisibleError } from "@/lib/errors/not-visible";
import type { UserLlmProvider } from "@/types/user-llm";

import { buildDriver, getInstanceLlm } from "./registry";
import type { LlmDriver } from "./types";

const COMPATIBLE_BASE_URLS = {
  deepseek: "https://api.deepseek.com",
  openrouter: "https://openrouter.ai/api/v1",
} as const satisfies Partial<Record<UserLlmProvider, string>>;

export interface UserLlmKey {
  provider: UserLlmProvider;
  apiKey: string;
  model: string;
}

export class OwnAiKeyRequiredError extends NotVisibleError {
  constructor() {
    super("Add your own AI key in Settings, under AI key, to use AI here.");
    this.name = "OwnAiKeyRequiredError";
  }
}

export function userLlmConfig({ provider, apiKey, model }: UserLlmKey): LlmConfig {
  const shared = {
    apiKey,
    chatModel: model,
    smartReplyModel: model,
    classifierModel: model,
    summaryModel: model,
    summaryVision: false,
    requireOwnKey: false,
    enabled: true,
  };
  if (provider === "openai" || provider === "anthropic") return { driver: provider, ...shared };
  return {
    driver: "openai-compatible",
    name: provider,
    baseUrl: COMPATIBLE_BASE_URLS[provider],
    structuredOutputs: false,
    ...shared,
  };
}

export function ownKeyRequired(email: string | undefined): boolean {
  const { llm } = getInstanceConfig();
  return llm.driver !== "disabled" && llm.requireOwnKey && !(email && isOwnerEmail(email));
}

export async function getLlm(userId: string | null): Promise<LlmDriver> {
  const [row] = userId
    ? await db
        .select({
          email: user.email,
          provider: userLlm.provider,
          apiKey: userLlm.apiKey,
          model: userLlm.model,
        })
        .from(user)
        .leftJoin(userLlm, eq(userLlm.userId, user.id))
        .where(eq(user.id, userId))
        .limit(1)
    : [];
  if (row?.provider && row.apiKey && row.model) {
    const { provider, apiKey, model } = row;
    return buildDriver(userLlmConfig({ provider, apiKey, model }), provider);
  }
  if (ownKeyRequired(row?.email)) throw new OwnAiKeyRequiredError();
  return getInstanceLlm();
}

export async function withoutAiKey(userId: string): Promise<Response | null> {
  try {
    await getLlm(userId);
    return null;
  } catch (err) {
    if (!(err instanceof OwnAiKeyRequiredError)) throw err;
    return Response.json({ error: err.clientMessage }, { status: 403 });
  }
}
