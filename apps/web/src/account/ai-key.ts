import "server-only";
import { eq } from "drizzle-orm";

import { type AuditActor, recordAuditEvent } from "@/audit";
import { checkLlm } from "@/dashboard/system-checks";
import { db } from "@/db";
import { userLlm } from "@/db/schema";
import type { AiKeyStatus } from "@/server/schema";
import { ownKeyRequired, userLlmConfig } from "@/services/llm";
import { USER_LLM_PROVIDER_INFO, type UserLlmProvider } from "@/types/user-llm";

const CHECK_TIMEOUT_MS = 10_000;
const HINT_LENGTH = 4;
const HINT_MIN_KEY_LENGTH = 12;

export interface AiKeyInput {
  provider: UserLlmProvider;
  apiKey?: string;
  model: string;
}

async function storedKey(userId: string) {
  const [row] = await db.select().from(userLlm).where(eq(userLlm.userId, userId)).limit(1);
  return row ?? null;
}

export async function aiKeyStatus(user: { id: string; email: string }): Promise<AiKeyStatus> {
  const row = await storedKey(user.id);
  return {
    key: row && {
      provider: row.provider,
      model: row.model,
      hint: row.apiKey.length >= HINT_MIN_KEY_LENGTH ? row.apiKey.slice(-HINT_LENGTH) : null,
    },
    required: ownKeyRequired(user.email),
  };
}

async function openRouterRejects(apiKey: string): Promise<boolean> {
  const res = await fetch("https://openrouter.ai/api/v1/key", {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
  });
  return res.status === 401 || res.status === 403;
}

export async function saveAiKey(
  userId: string,
  by: AuditActor,
  input: AiKeyInput,
): Promise<{ error: string } | null> {
  const { provider, model } = input;
  const { label } = USER_LLM_PROVIDER_INFO[provider];
  const stored = await storedKey(userId);
  const apiKey = input.apiKey ?? (stored?.provider === provider ? stored.apiKey : undefined);
  if (!apiKey) return { error: `Enter your ${label} API key` };

  const [check] = await checkLlm({ llm: userLlmConfig({ provider, apiKey, model }) });
  if (check?.status === "failed" || check?.status === "warning") {
    return { error: `${label}: ${check.message}` };
  }
  if (provider === "openrouter" && (await openRouterRejects(apiKey))) {
    return { error: `${label}: the API key was rejected` };
  }

  const values = { provider, apiKey, model, updatedAt: new Date() };
  await db
    .insert(userLlm)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: userLlm.userId, set: values });
  await recordAuditEvent(by, { action: "ai_key.saved", targetLabel: label });
  return null;
}

export async function removeAiKey(userId: string, by: AuditActor): Promise<void> {
  const removed = await db
    .delete(userLlm)
    .where(eq(userLlm.userId, userId))
    .returning({ userId: userLlm.userId });
  if (removed.length > 0) await recordAuditEvent(by, { action: "ai_key.removed" });
}
